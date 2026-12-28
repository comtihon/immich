import { WorkflowTrigger } from '@immich/plugin-sdk';
import { SystemConfig, defaults } from 'src/dtos/config.dto.js';
import {
  AssetFileType,
  AssetVisibility,
  CarrierConnectionState,
  CarrierExecutor,
  JobName,
  JobStatus,
  SystemMetadataKey,
} from 'src/enum.js';
import { CarrierError } from 'src/repositories/carrier.repository.js';
import { CarrierService } from 'src/services/carrier.service.js';
import type { CarrierConnection, CarrierConnectionRequest, DeepPartial, JobItem } from 'src/types.js';
import { clearConfigCache } from 'src/utils/config.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

const connection: CarrierConnection = {
  url: 'https://carrier.test',
  appId: 'app-1',
  token: 'app-1.secret',
  connectedAt: '2026-12-25T12:00:00.000Z',
};
const request: CarrierConnectionRequest = {
  url: 'https://carrier.test',
  connectionId: 'c1',
  pollToken: 'poll-secret',
  code: '123456',
  approveUrl: 'https://ui.test/#connect-app=c1.123456',
  expiresAt: '2026-12-25T12:10:00Z',
};
const self = {
  name: 'Immich',
  owner_name: 'Admin',
  ui_url: 'https://ui.test',
  workflows: [{ id: 'app-1-chat', name: 'Chat', description: null, enabled: true }],
  agents: [{ id: 'a', name: 'Claude', model: null, models: [{ value: 'opus', name: 'Opus' }], online: true }],
};
const onCarrier = { executor: CarrierExecutor.Carrier };
const ocrJob: JobItem = { name: JobName.Ocr, data: { id: 'asset-1' } };
const videoJob: JobItem = { name: JobName.AssetEncodeVideo, data: { id: 'asset-1' } };

describe(CarrierService.name, () => {
  let sut: CarrierService;
  let mocks: ServiceMocks;
  let store: Map<string, any>;

  const setConfig = (jobs: DeepPartial<SystemConfig['carrier']['jobs']>, rest: DeepPartial<SystemConfig> = {}) => {
    clearConfigCache();
    store.set(SystemMetadataKey.SystemConfig, { carrier: { jobs }, ...rest });
  };

  const validate = (jobs: Partial<SystemConfig['carrier']['jobs']>) =>
    sut.onConfigValidate({
      oldConfig: defaults,
      newConfig: {
        ...defaults,
        carrier: { ...defaults.carrier, jobs: { ...defaults.carrier.jobs, ...jobs } },
      },
    });

  const setAsset = (overrides: object = {}) =>
    mocks.asset.getById.mockResolvedValue({
      ...AssetFactory.create({ id: 'asset-1' }),
      ownerId: 'user-1',
      type: 'IMAGE',
      visibility: AssetVisibility.Timeline,
      originalFileName: 'photo.jpg',
      exifInfo: { description: '' },
      files: [
        { type: AssetFileType.Thumbnail, path: '/thumb.webp', isEdited: false },
        { type: AssetFileType.Preview, path: '/preview.jpg', isEdited: false },
        { type: AssetFileType.Preview, path: '/preview_edited.jpg', isEdited: true },
      ],
      ...overrides,
    } as any);

  beforeEach(() => {
    ({ sut, mocks } = newTestService(CarrierService));
    clearConfigCache();
    store = new Map();
    mocks.systemMetadata.get.mockImplementation((key) => Promise.resolve(store.get(key) ?? null));
    mocks.systemMetadata.set.mockImplementation((key, value) => Promise.resolve(void store.set(key, value)));
    mocks.systemMetadata.delete.mockImplementation((key) => Promise.resolve(void store.delete(key)));
    mocks.user.getAdminIds.mockResolvedValue(['admin']);
    mocks.storage.readFile.mockResolvedValue(Buffer.from('picture'));
    setAsset();
  });

  afterEach(() => clearConfigCache());

  describe('connect', () => {
    it('should wait for the approval and never show the poll token', async () => {
      mocks.carrier.connect.mockResolvedValue({
        url: request.url,
        connection_id: 'c1',
        poll_token: 'poll-secret',
        code: '123456',
        expires_at: request.expiresAt,
        approve_url: request.approveUrl,
      });
      mocks.carrier.poll.mockResolvedValue({ status: 'pending' });

      const status = await sut.connect({ url: 'https://ui.test' });

      expect(status).toMatchObject({ state: CarrierConnectionState.Pending, request: { code: '123456' } });
      expect(JSON.stringify(status)).not.toContain('poll-secret');
      expect(store.get(SystemMetadataKey.CarrierConnectionRequest)).toEqual(request);
    });

    it('should store the credential when the request is approved and never show it', async () => {
      store.set(SystemMetadataKey.CarrierConnectionRequest, request);
      mocks.carrier.poll.mockResolvedValue({ status: 'approved', app_id: 'app-1', token: 'app-1.secret' });
      mocks.carrier.getSelf.mockResolvedValue(self);

      const status = await sut.getStatus();

      expect(mocks.carrier.poll).toHaveBeenCalledWith(request.url, 'c1', 'poll-secret');
      expect(status).toMatchObject({
        state: CarrierConnectionState.Connected,
        isReachable: true,
        ownerName: 'Admin',
        agents: [{ id: 'a', model: '', isOnline: true }],
      });
      expect(JSON.stringify(status)).not.toContain('secret');
      expect(store.get(SystemMetadataKey.CarrierConnection)).toMatchObject({ appId: 'app-1', token: 'app-1.secret' });
      expect(store.has(SystemMetadataKey.CarrierConnectionRequest)).toBe(false);
    });

    it.each([
      { name: 'denied', poll: () => Promise.resolve({ status: 'denied' as const }), error: 'denied' },
      { name: 'expired', poll: () => Promise.reject(new CarrierError('gone', 404)), error: 'not approved in time' },
    ])('should forget a request that was $name', async ({ poll, error }) => {
      store.set(SystemMetadataKey.CarrierConnectionRequest, request);
      mocks.carrier.poll.mockImplementation(poll);
      await expect(sut.getStatus()).resolves.toMatchObject({
        state: CarrierConnectionState.Disconnected,
        error: expect.stringContaining(error),
      });
      expect(store.has(SystemMetadataKey.CarrierConnectionRequest)).toBe(false);
    });

    it('should keep a request while carrier does not answer', async () => {
      store.set(SystemMetadataKey.CarrierConnectionRequest, request);
      mocks.carrier.poll.mockRejectedValue(new CarrierError('Carrier does not answer'));
      await expect(sut.getStatus()).resolves.toMatchObject({ state: CarrierConnectionState.Pending });
      expect(store.has(SystemMetadataKey.CarrierConnectionRequest)).toBe(true);
    });

    it('should refuse a second connection', async () => {
      store.set(SystemMetadataKey.CarrierConnection, connection);
      await expect(sut.connect({ url: 'https://other.test' })).rejects.toThrow('already connected');
      expect(mocks.carrier.connect).not.toHaveBeenCalled();
    });

    it('should connect with a key', async () => {
      const key = Buffer.from(JSON.stringify({ url: 'https://carrier.test/', key: 'app-1.once' })).toString(
        'base64url',
      );
      mocks.carrier.redeem.mockResolvedValue({ app_id: 'app-1', token: 'app-1.secret' });
      mocks.carrier.getSelf.mockResolvedValue(self);

      await expect(sut.connectWithKey({ key: `carrier_${key}` })).resolves.toMatchObject({ isReachable: true });
      expect(mocks.carrier.redeem).toHaveBeenCalledWith('https://carrier.test', 'app-1.once', expect.anything());
    });

    it('should refuse something that is not a key', async () => {
      await expect(async () => sut.connectWithKey({ key: 'carrier_nonsense' })).rejects.toThrow('not a connection key');
    });
  });

  describe('disconnect', () => {
    it('should forget the connection even if carrier does not answer', async () => {
      store.set(SystemMetadataKey.CarrierConnection, connection);
      mocks.carrier.disconnect.mockRejectedValue(new CarrierError('Carrier does not answer'));
      await expect(sut.disconnect()).resolves.toMatchObject({
        state: CarrierConnectionState.Disconnected,
        error: expect.stringContaining('Remove it there as well'),
      });
      expect(store.has(SystemMetadataKey.CarrierConnection)).toBe(false);
    });
  });

  it('should store a new credential', async () => {
    store.set(SystemMetadataKey.CarrierConnection, connection);
    mocks.carrier.rotate.mockResolvedValue('app-1.new');
    mocks.carrier.getSelf.mockResolvedValue(self);
    await sut.rotate();
    expect(store.get(SystemMetadataKey.CarrierConnection)).toEqual({ ...connection, token: 'app-1.new' });
    expect(mocks.carrier.getSelf).toHaveBeenCalledWith(expect.objectContaining({ token: 'app-1.new' }), 8000);
  });

  describe('onConfigValidate', () => {
    const job = { ...onCarrier, workflowId: '', agentId: '', model: '' };

    it('should need a connection for jobs on carrier', async () => {
      await expect(validate({ ocr: job })).rejects.toThrow('Connect Immich');
      store.set(SystemMetadataKey.CarrierConnection, connection);
      await expect(validate({ ocr: job })).resolves.toBeUndefined();
    });

    it('should need a workflow for jobs that carrier has none for', async () => {
      store.set(SystemMetadataKey.CarrierConnection, connection);
      await expect(validate({ videoConversion: job })).rejects.toThrow('Select a carrier workflow');
      await expect(validate({ videoConversion: { ...job, workflowId: 'encode' } })).resolves.toBeUndefined();
    });

    it('should not get in the way of other settings', async () => {
      await expect(validate({})).resolves.toBeUndefined();
    });
  });

  describe('run', () => {
    beforeEach(() => void store.set(SystemMetadataKey.CarrierConnection, connection));

    it.each([
      { name: 'the job is built-in', jobs: {}, job: ocrJob, rest: {} },
      { name: 'another job is on carrier', jobs: { ocr: onCarrier }, job: videoJob, rest: {} },
      {
        name: 'the job only queues jobs',
        jobs: { ocr: onCarrier },
        job: { name: JobName.OcrQueueAll, data: {} },
        rest: {},
      },
      {
        name: 'the feature is off',
        jobs: { ocr: onCarrier },
        job: ocrJob,
        rest: { machineLearning: { ocr: { enabled: false } } },
      },
    ])('should leave the job to Immich when $name', async ({ jobs, job, rest }) => {
      setConfig(jobs, rest);
      await expect(sut.run(job as JobItem)).resolves.toBeUndefined();
      expect(mocks.carrier.run).not.toHaveBeenCalled();
    });

    it.each([AssetVisibility.Hidden, AssetVisibility.Locked])('should not send %s assets', async (visibility) => {
      setConfig({ ocr: onCarrier });
      setAsset({ visibility });
      await expect(sut.run(ocrJob)).resolves.toBeUndefined();
      expect(mocks.carrier.run).not.toHaveBeenCalled();
    });

    it('should send the edited preview and store the result', async () => {
      setConfig({ ocr: { ...onCarrier, agentId: 'a', model: 'opus' } });
      mocks.carrier.run.mockResolvedValue({
        lines: [{ text: 'Hello', box: [0.1, 0.2, 0.5, 1.2] }],
        description: 'A sign',
        tags: [],
      });
      mocks.access.asset.checkOwnerAccess.mockResolvedValue(new Set(['asset-1']));
      mocks.asset.update.mockResolvedValue({ id: 'asset-1' } as any);

      await expect(sut.run(ocrJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.storage.readFile).toHaveBeenCalledWith('/preview_edited.jpg');
      expect(mocks.carrier.run).toHaveBeenCalledWith(
        connection,
        expect.objectContaining({
          target: expect.objectContaining({ workflowId: 'app-1-photo', agentId: 'a', model: 'opus' }),
          images: [{ mime: 'image/jpeg', data: Buffer.from('picture').toString('base64') }],
          timeoutMs: 1_800_000,
        }),
      );
      expect(mocks.ocr.upsert).toHaveBeenCalledWith(
        'asset-1',
        [
          expect.objectContaining({
            text: 'Hello',
            x1: 0.1,
            y1: 0.2,
            x2: 0.5,
            y2: 0.2,
            x3: 0.5,
            y3: 1,
            x4: 0.1,
            y4: 1,
          }),
        ],
        expect.any(String),
      );
      expect(mocks.asset.upsertExif).toHaveBeenCalled();
    });

    it('should keep a description that is there already', async () => {
      setConfig({ ocr: onCarrier });
      setAsset({ exifInfo: { description: 'Mine' } });
      mocks.carrier.run.mockResolvedValue({ lines: [], description: 'A sign' });
      await expect(sut.run(ocrJob)).resolves.toBe(JobStatus.Success);
      expect(mocks.asset.upsertExif).not.toHaveBeenCalled();
    });

    it('should not fall back to the built-in job', async () => {
      setConfig({ ocr: onCarrier });
      mocks.carrier.run.mockRejectedValue(new CarrierError('The carrier workflow failed'));
      await expect(sut.run(ocrJob)).rejects.toThrow('The carrier workflow failed');

      mocks.carrier.run.mockResolvedValue({ lines: 'none' });
      await expect(sut.run(ocrJob)).rejects.toThrow('unexpected result');

      store.delete(SystemMetadataKey.CarrierConnection);
      await expect(sut.run(ocrJob)).rejects.toThrow('not connected');
    });

    it('should not add tags in a workflow that a new tag started', async () => {
      setConfig({ workflow: onCarrier });
      mocks.workflow.getForWorkflowRun.mockResolvedValue(undefined);
      mocks.carrier.run.mockResolvedValue({ tags: ['cat'] });
      const data = { workflowId: 'w', assetId: 'asset-1', trigger: WorkflowTrigger.AssetTagged };
      await expect(sut.run({ name: JobName.WorkflowAssetTrigger, data } as JobItem)).resolves.toBe(JobStatus.Success);
      expect(mocks.tag.upsertValue).not.toHaveBeenCalled();
    });
  });
});
