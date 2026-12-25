import { WorkflowTrigger } from '@immich/plugin-sdk';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { SystemConfig, defaults } from 'src/dtos/config.dto.js';
import { AssetFileType, AssetVisibility, CarrierJobResultStatus, CarrierMode, JobName, JobStatus } from 'src/enum.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { CarrierService } from 'src/services/carrier.service.js';
import type { DeepPartial, JobItem } from 'src/types.js';
import { clearConfigCache } from 'src/utils/config.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

const webhookSecret = 'unit-test-secret-with-32-characters';
const ocrJob: JobItem = { name: JobName.Ocr, data: { id: 'asset-1' } };
const faceJob: JobItem = { name: JobName.AssetDetectFaces, data: { id: 'asset-1' } };
const searchJob: JobItem = { name: JobName.SmartSearch, data: { id: 'asset-1' } };
const videoJob: JobItem = { name: JobName.AssetEncodeVideo, data: { id: 'asset-1' } };
const box = [0, 0, 1, 0, 1, 1, 0, 1];
const { Success, Skipped, Failed } = CarrierJobResultStatus;

describe(CarrierService.name, () => {
  let sut: CarrierService;
  let mocks: ServiceMocks;

  const setConfig = (carrier: DeepPartial<SystemConfig['carrier']>, rest: DeepPartial<SystemConfig> = {}) => {
    clearConfigCache();
    mocks.systemMetadata.get.mockResolvedValue({
      carrier: { url: 'http://carrier:8000', callbackUrl: 'http://immich:2283/', webhookSecret, ...carrier },
      ...rest,
    });
  };

  const setAsset = (overrides: object = {}) =>
    mocks.asset.getById.mockResolvedValue({
      id: 'asset-1',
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
    const crypto = new CryptoRepository();
    mocks.crypto.signJwt.mockImplementation((...args) => crypto.signJwt(...args));
    mocks.crypto.verifyJwt.mockImplementation((...args) => crypto.verifyJwt(...args));
    mocks.crypto.hashSha256.mockImplementation((value) => crypto.hashSha256(value));
    setAsset();
  });

  afterEach(() => clearConfigCache());

  const getPayload = () => mocks.carrier.run.mock.calls[0][0].payload as any;

  const getTickets = async () => {
    setConfig({ mode: CarrierMode.Ai });
    mocks.carrier.run.mockResolvedValue({ status: Skipped });
    await sut.run(ocrJob);
    const { id, preview, callback } = getPayload();
    return { id, preview: preview.ticket as string, result: callback.url.split('/').at(-1) as string };
  };

  const validate = (carrier: Partial<SystemConfig['carrier']>) =>
    sut.onConfigValidate({
      oldConfig: defaults,
      newConfig: { ...defaults, carrier: { ...defaults.carrier, ...carrier } },
    });

  describe('run', () => {
    it.each([
      { mode: CarrierMode.BuiltIn, job: ocrJob, isCarrier: false },
      { mode: CarrierMode.Ai, job: ocrJob, isCarrier: true },
      { mode: CarrierMode.Ai, job: videoJob, isCarrier: false },
      { mode: CarrierMode.All, job: ocrJob, isCarrier: true },
      { mode: CarrierMode.All, job: videoJob, isCarrier: true },
    ])('should respect mode $mode for $job.name', async ({ mode, job, isCarrier }) => {
      setConfig({ mode, workflows: { videoConversion: 'encode' } });
      mocks.carrier.run.mockResolvedValue({ status: Skipped });

      await expect(sut.run(job)).resolves.toBe(isCarrier ? JobStatus.Skipped : undefined);
      expect(mocks.carrier.run).toHaveBeenCalledTimes(isCarrier ? 1 : 0);
    });

    it.each([
      { name: 'the queue has no workflow', config: { workflows: { ocr: '' } }, job: ocrJob },
      { name: 'the job only queues other jobs', config: {}, job: { name: JobName.OcrQueueAll, data: {} } as JobItem },
    ])('should use the built-in job when $name', async ({ config, job }) => {
      setConfig({ mode: CarrierMode.All, ...config });
      await expect(sut.run(job)).resolves.toBeUndefined();
      expect(mocks.carrier.run).not.toHaveBeenCalled();
    });

    it('should not start a workflow for a disabled feature', async () => {
      setConfig({ mode: CarrierMode.Ai }, { machineLearning: { ocr: { enabled: false } } });
      await expect(sut.run(ocrJob)).resolves.toBeUndefined();
      expect(mocks.carrier.run).not.toHaveBeenCalled();
    });

    it.each([AssetVisibility.Hidden, AssetVisibility.Locked])('should not send %s assets', async (visibility) => {
      setConfig({ mode: CarrierMode.All });
      setAsset({ visibility });
      await expect(sut.run(ocrJob)).resolves.toBeUndefined();
      expect(mocks.carrier.run).not.toHaveBeenCalled();
    });

    it('should store ocr results', async () => {
      setConfig({ mode: CarrierMode.Ai });
      mocks.carrier.run.mockResolvedValue({
        status: Success,
        ocr: [{ text: 'Hello', box, boxScore: 1, textScore: 0.5 }],
      });

      await expect(sut.run(ocrJob)).resolves.toBe(JobStatus.Success);

      expect(mocks.ocr.upsert).toHaveBeenCalledWith(
        'asset-1',
        [expect.objectContaining({ text: 'Hello', x1: 0, y3: 1, textScore: 0.5 })],
        expect.any(String),
      );
      expect(mocks.event.emit).toHaveBeenCalledWith('AssetOcrExtracted', { userId: 'user-1', assetId: 'asset-1' });
      expect(mocks.carrier.run).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://carrier:8000', workflowId: 'immich-ocr', timeoutMs: 1_800_000 }),
      );
    });

    it('should store an embedding with the dimensions of the model', async () => {
      setConfig({ mode: CarrierMode.Ai, workflows: { smartSearch: 'clip' } });
      mocks.carrier.run.mockResolvedValue({ status: Success, embedding: Array.from({ length: 768 }, () => 0.5) });

      await expect(sut.run(searchJob)).resolves.toBe(JobStatus.Success);
      expect(mocks.search.upsert).toHaveBeenCalledWith('asset-1', expect.stringMatching(/^\[0\.5,/));
    });

    it.each([
      { job: ocrJob, result: { status: Success }, error: 'no "ocr"' },
      { job: searchJob, result: { status: Success, embedding: [1, 2] }, error: '768 dimensions' },
      { job: faceJob, result: { status: Success }, error: '512 dimensions' },
      { job: ocrJob, result: { status: Failed, error: 'agent gave up' }, error: 'agent gave up' },
    ])('should fail $job.name with "$error"', async ({ job, result, error }) => {
      const workflows = { smartSearch: 'clip', faceDetection: 'faces' };
      mocks.carrier.run.mockResolvedValue(result);

      setConfig({ mode: CarrierMode.Ai, workflows });
      await expect(sut.run(job)).rejects.toThrow(error);
    });

    it('should fail when carrier cannot be reached', async () => {
      setConfig({ mode: CarrierMode.Ai });
      mocks.carrier.run.mockRejectedValue(new Error('connection refused'));
      await expect(sut.run(ocrJob)).rejects.toThrow('connection refused');
    });

    it('should not replace an existing description', async () => {
      setConfig({ mode: CarrierMode.Ai });
      setAsset({ exifInfo: { description: 'Written by a person' } });
      mocks.carrier.run.mockResolvedValue({ status: Success, ocr: [], asset: { description: 'Generated' } });

      await expect(sut.run(ocrJob)).resolves.toBe(JobStatus.Success);
      expect(mocks.asset.upsertExif).not.toHaveBeenCalled();
    });

    it('should not tag assets for a workflow that is triggered by tags', async () => {
      setConfig({ mode: CarrierMode.All, workflows: { workflow: 'triage' } });
      mocks.workflow.getForWorkflowRun.mockResolvedValue({ name: 'My workflow' } as any);
      mocks.carrier.run.mockResolvedValue({ status: Success, asset: { tags: ['cat'] } });

      const data = { workflowId: 'workflow-1', assetId: 'asset-1', trigger: WorkflowTrigger.AssetTagged };
      await expect(sut.run({ name: JobName.WorkflowAssetTrigger, data })).resolves.toBe(JobStatus.Success);

      expect(mocks.tag.upsertValue).not.toHaveBeenCalled();
      expect(getPayload().workflow).toEqual({ id: 'workflow-1', name: 'My workflow', trigger: data.trigger });
    });
  });

  describe('tickets', () => {
    it('should build urls below the callback url', async () => {
      await getTickets();
      const { preview, callback } = getPayload();
      expect(preview.url).toBe(`http://immich:2283/api/carrier/previews/${preview.ticket}`);
      expect(callback.url).toMatch(/^http:\/\/immich:2283\/api\/carrier\/results\//);
    });

    it('should serve the edited preview', async () => {
      const { preview } = await getTickets();
      await expect(sut.getPreview(preview)).resolves.toMatchObject({ path: '/preview_edited.jpg' });
    });

    it('should not serve an asset that was locked in the meantime', async () => {
      const { preview } = await getTickets();
      setAsset({ visibility: AssetVisibility.Locked });
      await expect(sut.getPreview(preview)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('should pass a result to the other workers', async () => {
      const { id, result } = await getTickets();
      await sut.submitResult(result, { status: Success });
      expect(mocks.websocket.serverSend).toHaveBeenCalledWith('CarrierJobResult', { id, result: { status: Success } });
    });

    it('should only accept a ticket for its purpose', async () => {
      const { preview, result } = await getTickets();
      await expect(sut.submitResult(preview, { status: Success })).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(sut.getPreview(result)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(mocks.websocket.serverSend).not.toHaveBeenCalled();
    });

    it('should reject tickets after the secret changed or carrier was turned off', async () => {
      const { result } = await getTickets();
      setConfig({ mode: CarrierMode.Ai, webhookSecret: 'another-unit-test-secret-32-characters' });
      await expect(sut.submitResult(result, { status: Success })).rejects.toBeInstanceOf(UnauthorizedException);
      setConfig({ mode: CarrierMode.BuiltIn });
      await expect(sut.submitResult(result, { status: Success })).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('onConfigValidate', () => {
    it('should accept the defaults', () => {
      expect(() => validate({})).not.toThrow();
    });

    it('should require urls and a long secret once carrier is used', () => {
      const urls = { url: 'http://carrier', callbackUrl: 'http://immich' };
      expect(() => validate({ mode: CarrierMode.Ai, webhookSecret })).toThrow('callback URL');
      expect(() => validate({ mode: CarrierMode.Ai, ...urls, webhookSecret: 'short' })).toThrow('32 characters');
      expect(() => validate({ mode: CarrierMode.Ai, ...urls, webhookSecret })).not.toThrow();
    });
  });
});
