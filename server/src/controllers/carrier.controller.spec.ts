import request from 'supertest';
import { CarrierController } from 'src/controllers/carrier.controller.js';
import { CryptoRepository } from 'src/repositories/crypto.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { CarrierService } from 'src/services/carrier.service.js';
import { ControllerContext, automock, controllerSetup, mockBaseService } from 'test/utils.js';

describe(CarrierController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(CarrierService);
  const ticket = new CryptoRepository().signJwt({ jobId: 'job-1' }, 'unit-test-key');

  beforeAll(async () => {
    ctx = await controllerSetup(CarrierController, [
      { provide: LoggingRepository, useValue: automock(LoggingRepository, { strict: false }) },
      { provide: CarrierService, useValue: service },
    ]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  describe('POST /carrier/results/:ticket', () => {
    const url = `/carrier/results/${ticket}`;

    it('should accept a result without a login', async () => {
      const { status } = await request(ctx.getHttpServer()).post(url).send({ status: 'success', ocr: [] });
      expect(status).toBe(204);
      expect(service.submitResult).toHaveBeenCalledWith(ticket, { status: 'success', ocr: [] });
    });

    it.each([
      { name: 'an unknown status', body: { status: 'done' } },
      { name: 'an incomplete box', body: { status: 'success', ocr: [{ text: 'a', box: [0, 1] }] } },
      { name: 'an absolute box', body: { status: 'success', ocr: [{ text: 'a', box: [0, 0, 90, 0, 90, 9, 0, 9] }] } },
    ])('should reject $name', async ({ body }) => {
      const { status } = await request(ctx.getHttpServer()).post(url).send(body);
      expect(status).toBe(400);
      expect(service.submitResult).not.toHaveBeenCalled();
    });

    it('should reject a malformed ticket', async () => {
      const { status } = await request(ctx.getHttpServer()).post('/carrier/results/nope').send({ status: 'success' });
      expect(status).toBe(400);
    });
  });
});
