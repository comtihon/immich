import { WorkflowTrigger } from '@immich/plugin-sdk';
import { BadRequestException, Injectable } from '@nestjs/common';
import { isEqual } from 'lodash-es';
import z from 'zod';
import { serverVersion } from 'src/constants.js';
import { DummyValue, OnEvent } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import {
  CarrierConnectDto,
  CarrierConnectKeyDto,
  CarrierPhotoOutputSchema,
  CarrierStatusResponseDto,
  CarrierTestDto,
  CarrierTestResponseDto,
  type CarrierPhotoOutput,
} from 'src/dtos/carrier.dto.js';
import {
  AssetFileType,
  AssetVisibility,
  CarrierConnectionState,
  CarrierExecutor,
  DatabaseLock,
  JobName,
  JobStatus,
  SystemMetadataKey,
} from 'src/enum.js';
import {
  CarrierError,
  type CarrierApp,
  type CarrierCredential,
  type CarrierOrder,
} from 'src/repositories/carrier.repository.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { Resource } from 'src/resource-paths.js';
import { AssetService } from 'src/services/asset.service.js';
import { BaseService } from 'src/services/base.service.js';
import { OcrService } from 'src/services/ocr.service.js';
import { TagService } from 'src/services/tag.service.js';
import type { CarrierConnection, JobItem } from 'src/types.js';
import { carrierPhotoQueues, getCarrierJob, type CarrierQueue } from 'src/utils/carrier.js';
import { mimeTypes } from 'src/utils/mime-types.js';

const STATUS_TIMEOUT_MS = 8000;
const TEST_TIMEOUT_MS = 90_000;

const ConnectionKeySchema = z.object({ url: z.url({ protocol: /^https?$/ }), key: z.string().min(1) });

type CarrierAsset = NonNullable<Awaited<ReturnType<CarrierService['getAsset']>>>;

const getAssetId = (job: JobItem): string | undefined => {
  switch (job.name) {
    case JobName.WorkflowAssetTrigger: {
      return job.data.assetId;
    }
    case JobName.DatabaseBackup: {
      return undefined;
    }
    default: {
      return (job.data as { id: string }).id;
    }
  }
};

const decodeKey = (key: string) => {
  try {
    const text = Buffer.from(key.slice('carrier_'.length), 'base64url').toString();
    return ConnectionKeySchema.parse(JSON.parse(text));
  } catch {
    throw new BadRequestException('This is not a connection key of carrier');
  }
};

const isRefused = (error: unknown) => error instanceof CarrierError && [401, 404].includes(error.status ?? 0);

@Injectable()
export class CarrierService extends BaseService {
  @OnEvent({ name: 'ConfigValidate' })
  async onConfigValidate({ newConfig: { carrier }, oldConfig }: ArgOf<'ConfigValidate'>) {
    if (isEqual(carrier.jobs, oldConfig.carrier.jobs)) {
      return;
    }

    const jobs = Object.entries(carrier.jobs).filter(([, { executor }]) => executor === CarrierExecutor.Carrier);
    if (jobs.length === 0) {
      return;
    }

    if (!(await this.getConnection())) {
      throw new Error('Connect Immich with carrier before it runs jobs');
    }

    for (const [queue, { workflowId }] of jobs) {
      if (!workflowId && !carrierPhotoQueues.has(queue as CarrierQueue)) {
        throw new Error(`Select a carrier workflow for ${queue}`);
      }
    }
  }

  async getStatus(): Promise<CarrierStatusResponseDto> {
    if (await this.getConnection()) {
      return this.readStatus();
    }

    return this.databaseRepository.withLock(DatabaseLock.CarrierConnection, () => this.readStatus());
  }

  connect({ url }: CarrierConnectDto): Promise<CarrierStatusResponseDto> {
    return this.withConnectionLock(async () => {
      await this.requireDisconnected();
      const request = await this.carrierRepository.connect(url, await this.getApp());
      await this.systemMetadataRepository.set(SystemMetadataKey.CarrierConnectionRequest, {
        url: request.url,
        connectionId: request.connection_id,
        pollToken: request.poll_token,
        code: request.code,
        approveUrl: request.approve_url,
        expiresAt: request.expires_at,
      });
      return this.readStatus();
    });
  }

  connectWithKey({ key }: CarrierConnectKeyDto): Promise<CarrierStatusResponseDto> {
    const { url, key: secret } = decodeKey(key);
    return this.withConnectionLock(async () => {
      await this.requireDisconnected();
      const address = url.replace(/\/+$/, '');
      await this.saveConnection(address, await this.carrierRepository.redeem(address, secret, await this.getApp()));
      return this.readStatus();
    });
  }

  disconnect(): Promise<CarrierStatusResponseDto> {
    return this.withConnectionLock(async () => {
      const connection = await this.getConnection();
      let error: string | undefined;
      if (connection) {
        try {
          await this.carrierRepository.disconnect(connection);
        } catch (disconnectError) {
          if (!isRefused(disconnectError)) {
            error = `Immich forgot the connection, but carrier still has it. Remove it there as well. ${disconnectError}`;
            this.logger.warn(error);
          }
        }
      }

      await this.systemMetadataRepository.delete(SystemMetadataKey.CarrierConnection);
      await this.systemMetadataRepository.delete(SystemMetadataKey.CarrierConnectionRequest);
      return { ...(await this.readStatus()), error };
    });
  }

  rotate(): Promise<CarrierStatusResponseDto> {
    return this.withConnectionLock(async () => {
      const connection = await this.requireConnection();
      const token = await this.carrierRepository.rotate(connection);
      await this.systemMetadataRepository.set(SystemMetadataKey.CarrierConnection, { ...connection, token });
      return this.readStatus();
    });
  }

  async test({ agentId, model }: CarrierTestDto): Promise<CarrierTestResponseDto> {
    const startedAt = Date.now();
    try {
      await this.runWorkflow('chat', {
        target: { workflowId: '', agentId, model },
        title: 'Connection test',
        input: { prompt: 'This is a connection test. Reply with "ok" and an empty list of actions.' },
        timeoutMs: TEST_TIMEOUT_MS,
      });
      return { isSuccessful: true, durationMs: Date.now() - startedAt };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { isSuccessful: false, error: message, durationMs: Date.now() - startedAt };
    }
  }

  async isReachable(): Promise<boolean> {
    const connection = await this.getConnection();
    if (!connection) {
      return false;
    }

    try {
      await this.carrierRepository.getSelf(connection, STATUS_TIMEOUT_MS);
      return true;
    } catch (error) {
      this.logger.warn(`Carrier is not reachable: ${error}`);
      return false;
    }
  }

  async runWorkflow(kind: 'photo' | 'chat', order: CarrierOrder): Promise<Record<string, unknown>> {
    const connection = await this.requireConnection();
    const workflowId = order.target.workflowId || `${connection.appId}-${kind}`;
    return this.carrierRepository.run(connection, { ...order, target: { ...order.target, workflowId } });
  }

  async run(job: JobItem): Promise<JobStatus | undefined> {
    const config = await this.getConfig({ withCache: true });
    const carrierJob = getCarrierJob(config, job.name);
    if (!carrierJob) {
      return;
    }

    const assetId = getAssetId(job);
    const asset = assetId ? await this.getAsset(assetId) : undefined;
    if (assetId && (!asset || [AssetVisibility.Hidden, AssetVisibility.Locked].includes(asset.visibility))) {
      return;
    }

    const { queue, target } = carrierJob;
    if (queue === 'ocr' && !asset?.previewPath) {
      throw new Error('The asset has no preview');
    }

    const output = await this.runWorkflow('photo', {
      target,
      title: `Immich ${job.name}`,
      input: {
        job: job.name,
        queue,
        asset: asset && { id: asset.id, type: asset.type, originalFileName: asset.originalFileName },
        workflow: job.name === JobName.WorkflowAssetTrigger ? await this.getWorkflow(job.data) : undefined,
      },
      images: asset?.previewPath ? [await this.getImage(asset.previewPath)] : [],
      timeoutMs: config.carrier.timeout * 1000,
    });

    const result = CarrierPhotoOutputSchema.safeParse(output);
    if (!result.success) {
      throw new Error(`Carrier gave an unexpected result: ${z.prettifyError(result.error)}`);
    }

    if (asset) {
      await this.apply(job, queue, asset, result.data);
    }

    return JobStatus.Success;
  }

  private async readStatus(): Promise<CarrierStatusResponseDto> {
    const empty = { isReachable: false, workflows: [], agents: [] };
    let connection = await this.getConnection();
    if (!connection) {
      const { request, error } = await this.pollRequest();
      connection = await this.getConnection();
      if (!connection) {
        const state = request ? CarrierConnectionState.Pending : CarrierConnectionState.Disconnected;
        return { ...empty, state, request, error };
      }
    }

    const { url, connectedAt } = connection;
    const status = { state: CarrierConnectionState.Connected, url, connectedAt };
    try {
      const self = await this.carrierRepository.getSelf(connection, STATUS_TIMEOUT_MS);
      return {
        ...status,
        isReachable: true,
        name: self.name,
        ownerName: self.owner_name ?? undefined,
        uiUrl: self.ui_url ?? undefined,
        workflows: self.workflows.map(({ id, name, description, enabled }) => ({
          id,
          name,
          description: description ?? '',
          isEnabled: enabled,
        })),
        agents: self.agents.map(({ id, name, model, models, online }) => ({
          id,
          name,
          model: model ?? '',
          models,
          isOnline: online ?? true,
        })),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isRevoked = error instanceof CarrierError && error.status === 401;
      return {
        ...empty,
        ...status,
        error: isRevoked ? 'Carrier no longer accepts this connection. Disconnect it and connect again.' : message,
      };
    }
  }

  private async pollRequest() {
    const pending = await this.systemMetadataRepository.get(SystemMetadataKey.CarrierConnectionRequest);
    if (!pending) {
      return {};
    }

    const { url, connectionId, pollToken, code, approveUrl, expiresAt } = pending;
    const request = { url, code, approveUrl, expiresAt };
    let answer;
    try {
      answer = await this.carrierRepository.poll(url, connectionId, pollToken);
    } catch (error) {
      if (!isRefused(error)) {
        return { request, error: error instanceof Error ? error.message : String(error) };
      }
    }

    if (answer?.status === 'pending') {
      return { request };
    }

    if (answer?.status === 'approved') {
      await this.saveConnection(url, answer);
      return {};
    }

    await this.systemMetadataRepository.delete(SystemMetadataKey.CarrierConnectionRequest);
    return {
      error: answer ? 'The connection was denied in carrier' : 'The connection was not approved in time',
    };
  }

  private async saveConnection(url: string, { app_id: appId, token }: CarrierCredential) {
    await this.systemMetadataRepository.set(SystemMetadataKey.CarrierConnection, {
      url,
      appId,
      token,
      connectedAt: new Date().toISOString(),
    });
    await this.systemMetadataRepository.delete(SystemMetadataKey.CarrierConnectionRequest);
    await this.sendStatusChange();
  }

  private async withConnectionLock<T>(callback: () => Promise<T>): Promise<T> {
    try {
      const result = await this.databaseRepository.withLock(DatabaseLock.CarrierConnection, callback);
      await this.sendStatusChange();
      return result;
    } catch (error) {
      throw error instanceof CarrierError ? new BadRequestException(error.message) : error;
    }
  }

  private async sendStatusChange() {
    this.resourceRepository.send({
      userIds: await this.userRepository.getAdminIds(),
      changed: [Resource.adminCarrier()],
    });
  }

  private async getApp(): Promise<CarrierApp> {
    const { server } = await this.getConfig({ withCache: true });
    return { kind: 'immich', name: 'Immich', url: server.externalDomain, version: `v${serverVersion}` };
  }

  private getConnection(): Promise<CarrierConnection | null> {
    return this.systemMetadataRepository.get(SystemMetadataKey.CarrierConnection);
  }

  private async requireConnection() {
    const connection = await this.getConnection();
    if (!connection) {
      throw new BadRequestException('Immich is not connected with carrier');
    }

    return connection;
  }

  private async requireDisconnected() {
    if (await this.getConnection()) {
      throw new BadRequestException('Immich is already connected with carrier');
    }
  }

  private async getAsset(id: string) {
    const asset = await this.assetRepository.getById(id, { exifInfo: true, files: true });
    if (!asset) {
      return;
    }

    const previews = (asset.files ?? []).filter(({ type }) => type === AssetFileType.Preview);
    return {
      id: asset.id,
      ownerId: asset.ownerId,
      type: asset.type,
      visibility: asset.visibility,
      originalFileName: asset.originalFileName,
      description: asset.exifInfo?.description ?? '',
      previewPath: (previews.find(({ isEdited }) => isEdited) ?? previews[0])?.path,
    };
  }

  private async getImage(path: string) {
    const data = await this.storageRepository.readFile(path);
    return { mime: mimeTypes.lookup(path), data: data.toString('base64') };
  }

  private async getWorkflow({ workflowId, trigger }: { workflowId: string; trigger: WorkflowTrigger }) {
    const workflow = await this.workflowRepository.getForWorkflowRun(workflowId);
    return { id: workflowId, name: workflow?.name ?? null, trigger };
  }

  private async apply(
    job: JobItem,
    queue: CarrierQueue,
    { id, ownerId }: CarrierAsset,
    { description, tags, lines }: CarrierPhotoOutput,
  ) {
    if (queue === 'ocr') {
      const texts = (lines ?? []).filter(({ text }) => text.trim());
      await BaseService.create(OcrService, this).saveOcrResults(
        { id, ownerId },
        {
          text: texts.map(({ text }) => text),
          box: texts.flatMap(({ box: [left, top, right, bottom] }) => [
            left,
            top,
            right,
            top,
            right,
            bottom,
            left,
            bottom,
          ]),
          boxScore: texts.map(() => 1),
          textScore: texts.map(() => 1),
        },
      );
    }

    const auth = { user: { id: ownerId }, session: { id: DummyValue.UUID, hasElevatedPermission: true } } as AuthDto;
    const current = await this.getAsset(id);
    if (description && !current?.description) {
      await BaseService.create(AssetService, this).update(auth, id, { description });
    }

    const isTagTrigger = job.name === JobName.WorkflowAssetTrigger && job.data.trigger === WorkflowTrigger.AssetTagged;
    if (!tags?.length || isTagTrigger) {
      return;
    }

    const tagService = BaseService.create(TagService, this);
    const saved = await tagService.upsert(auth, { tags });
    await tagService.bulkTagAssets(auth, { tagIds: saved.map((tag) => tag.id), assetIds: [id] });
  }
}
