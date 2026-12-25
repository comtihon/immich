import { WorkflowTrigger } from '@immich/plugin-sdk';
import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { DummyValue, OnEvent } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import type { CarrierJobResult } from 'src/dtos/carrier.dto.js';
import { SystemConfig } from 'src/dtos/config.dto.js';
import {
  AssetFileType,
  AssetVisibility,
  CacheControl,
  CarrierJobResultStatus,
  CarrierMode,
  JobName,
  JobStatus,
} from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { AssetService } from 'src/services/asset.service.js';
import { BaseService } from 'src/services/base.service.js';
import { OcrService } from 'src/services/ocr.service.js';
import { PersonService } from 'src/services/person.service.js';
import { SmartInfoService } from 'src/services/smart-info.service.js';
import { TagService } from 'src/services/tag.service.js';
import type { JobItem } from 'src/types.js';
import { getCarrierQueue, getCarrierWorkflowId, type CarrierQueue } from 'src/utils/carrier.js';
import { ImmichFileResponse } from 'src/utils/file.js';
import { mimeTypes } from 'src/utils/mime-types.js';
import { getCLIPModelInfo } from 'src/utils/misc.js';

const MIN_SECRET_LENGTH = 32;
const FACE_EMBEDDING_SIZE = 512;

enum TicketPurpose {
  Preview = 'preview',
  Result = 'result',
}

type Ticket = { purpose: TicketPurpose; jobId: string; assetId?: string };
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

@Injectable()
export class CarrierService extends BaseService {
  @OnEvent({ name: 'ConfigValidate' })
  onConfigValidate({ newConfig: { carrier } }: ArgOf<'ConfigValidate'>) {
    if (carrier.mode === CarrierMode.BuiltIn) {
      return;
    }

    if (!carrier.url || !carrier.callbackUrl) {
      throw new Error('Carrier needs a URL and a callback URL');
    }

    if (carrier.webhookSecret.length < MIN_SECRET_LENGTH) {
      throw new Error(`The carrier webhook secret needs at least ${MIN_SECRET_LENGTH} characters`);
    }
  }

  @OnEvent({ name: 'CarrierJobResult', server: true })
  onCarrierJobResult({ id, result }: ArgOf<'CarrierJobResult'>) {
    this.carrierRepository.complete(id, result);
  }

  async run(job: JobItem): Promise<JobStatus | undefined> {
    const queue = getCarrierQueue(job.name);
    if (!queue) {
      return;
    }

    const config = await this.getConfig({ withCache: true });
    const workflowId = getCarrierWorkflowId(config, queue);
    if (!workflowId) {
      return;
    }

    const assetId = getAssetId(job);
    const asset = assetId ? await this.getAsset(assetId) : undefined;
    if (assetId && (!asset || [AssetVisibility.Hidden, AssetVisibility.Locked].includes(asset.visibility))) {
      return;
    }

    const result = await this.dispatch(config, { job, queue, workflowId, asset });
    return this.apply(config, { job, queue, asset, result });
  }

  async getPreview(ticket: string): Promise<ImmichFileResponse> {
    const { assetId } = await this.verifyTicket(ticket, TicketPurpose.Preview);
    const asset = assetId ? await this.getAsset(assetId) : undefined;
    if (!asset?.previewPath || asset.visibility === AssetVisibility.Locked) {
      throw new NotFoundException('Preview not found');
    }

    return new ImmichFileResponse({
      path: asset.previewPath,
      contentType: mimeTypes.lookup(asset.previewPath),
      cacheControl: CacheControl.None,
    });
  }

  async submitResult(ticket: string, result: CarrierJobResult): Promise<void> {
    const { jobId } = await this.verifyTicket(ticket, TicketPurpose.Result);
    this.websocketRepository.serverSend('CarrierJobResult', { id: jobId, result });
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

  private async dispatch(
    { carrier }: SystemConfig,
    { job, queue, workflowId, asset }: { job: JobItem; queue: CarrierQueue; workflowId: string; asset?: CarrierAsset },
  ) {
    const { url, webhookSecret, timeout } = carrier;
    const id = this.cryptoRepository.randomUUID();
    const baseUrl = `${carrier.callbackUrl.replace(/\/+$/, '')}/api/carrier`;
    const sign = (ticket: Ticket) =>
      this.cryptoRepository.signJwt(ticket, this.getTicketKey(webhookSecret), { expiresIn: timeout });
    const previewTicket = asset?.previewPath && sign({ purpose: TicketPurpose.Preview, jobId: id, assetId: asset.id });

    return this.carrierRepository.run({
      id,
      url,
      workflowId,
      webhookSecret,
      timeoutMs: timeout * 1000,
      payload: {
        request: `Immich job ${job.name}`,
        id,
        name: job.name,
        queue,
        asset: asset && { id: asset.id, type: asset.type, originalFileName: asset.originalFileName },
        workflow: job.name === JobName.WorkflowAssetTrigger ? await this.getWorkflow(job.data) : undefined,
        preview: previewTicket ? { ticket: previewTicket, url: `${baseUrl}/previews/${previewTicket}` } : undefined,
        callback: { url: `${baseUrl}/results/${sign({ purpose: TicketPurpose.Result, jobId: id })}` },
      },
    });
  }

  private async getWorkflow({ workflowId, trigger }: { workflowId: string; trigger: WorkflowTrigger }) {
    const workflow = await this.workflowRepository.getForWorkflowRun(workflowId);
    return { id: workflowId, name: workflow?.name ?? null, trigger };
  }

  private async apply(
    { machineLearning }: SystemConfig,
    {
      job,
      queue,
      asset,
      result,
    }: { job: JobItem; queue: CarrierQueue; asset?: CarrierAsset; result: CarrierJobResult },
  ): Promise<JobStatus> {
    if (result.status === CarrierJobResultStatus.Failed) {
      throw new Error(result.error ?? 'The carrier workflow failed');
    }

    if (result.status === CarrierJobResultStatus.Skipped) {
      return JobStatus.Skipped;
    }

    if (asset && result.asset) {
      await this.updateAsset(job, asset, result.asset);
    }

    if (asset && queue === 'ocr') {
      await this.saveOcr(asset, result);
    }

    if (asset && queue === 'smartSearch') {
      return this.saveEmbedding(asset, result, machineLearning.clip.modelName);
    }

    if (asset && queue === 'faceDetection') {
      return this.saveFaces(asset, result);
    }

    return JobStatus.Success;
  }

  private async updateAsset(job: JobItem, { id, ownerId }: CarrierAsset, changes: CarrierJobResult['asset'] & object) {
    const auth = { user: { id: ownerId }, session: { id: DummyValue.UUID, hasElevatedPermission: true } } as AuthDto;
    const current = await this.getAsset(id);
    if (changes.description && !current?.description) {
      await BaseService.create(AssetService, this).update(auth, id, { description: changes.description });
    }

    const isTagTrigger = job.name === JobName.WorkflowAssetTrigger && job.data.trigger === WorkflowTrigger.AssetTagged;
    if (!changes.tags?.length || isTagTrigger) {
      return;
    }

    const tagService = BaseService.create(TagService, this);
    const tags = await tagService.upsert(auth, { tags: changes.tags });
    await tagService.bulkTagAssets(auth, { tagIds: tags.map((tag) => tag.id), assetIds: [id] });
  }

  private async saveOcr({ id, ownerId }: CarrierAsset, { ocr }: CarrierJobResult) {
    if (!ocr) {
      throw new Error('The carrier result has no "ocr"');
    }

    await BaseService.create(OcrService, this).saveOcrResults(
      { id, ownerId },
      {
        text: ocr.map(({ text }) => text),
        box: ocr.flatMap(({ box }) => box),
        boxScore: ocr.map(({ boxScore }) => boxScore),
        textScore: ocr.map(({ textScore }) => textScore),
      },
    );
  }

  private saveEmbedding({ id }: CarrierAsset, { embedding }: CarrierJobResult, modelName: string) {
    const { dimSize } = getCLIPModelInfo(modelName);
    if (embedding?.length !== dimSize) {
      throw new Error(`The carrier result needs an "embedding" with ${dimSize} dimensions`);
    }

    return BaseService.create(SmartInfoService, this).saveEmbedding(id, JSON.stringify(embedding), modelName);
  }

  private async saveFaces({ id }: CarrierAsset, { faces }: CarrierJobResult) {
    if (!faces || faces.items.some(({ embedding }) => embedding.length !== FACE_EMBEDDING_SIZE)) {
      throw new Error(`The carrier result needs "faces" with embeddings of ${FACE_EMBEDDING_SIZE} dimensions`);
    }

    const asset = await this.assetJobRepository.getForDetectFacesJob(id);
    if (!asset?.previewFile) {
      return JobStatus.Failed;
    }

    return BaseService.create(PersonService, this).saveDetectedFaces(
      { ...asset, previewFile: asset.previewFile },
      {
        imageWidth: faces.imageWidth,
        imageHeight: faces.imageHeight,
        faces: faces.items.map((face) => ({ ...face, embedding: JSON.stringify(face.embedding) })),
      },
    );
  }

  private getTicketKey(webhookSecret: string) {
    return this.cryptoRepository.hashSha256(`immich-carrier-ticket:${webhookSecret}`).toString('hex');
  }

  private async verifyTicket(ticket: string, purpose: TicketPurpose): Promise<Ticket> {
    const { carrier } = await this.getConfig({ withCache: true });
    if (carrier.mode === CarrierMode.BuiltIn || carrier.webhookSecret.length < MIN_SECRET_LENGTH) {
      throw new UnauthorizedException('Carrier is not enabled');
    }

    let claims: Ticket;
    try {
      claims = this.cryptoRepository.verifyJwt<Ticket>(ticket, this.getTicketKey(carrier.webhookSecret));
    } catch {
      throw new UnauthorizedException('Invalid ticket');
    }

    if (claims.purpose !== purpose) {
      throw new UnauthorizedException('Invalid ticket');
    }

    return claims;
  }
}
