import request from 'supertest';
import { CarrierAdminController } from 'src/controllers/carrier-admin.controller.js';
import { CarrierService } from 'src/services/carrier.service.js';
import { ControllerContext, controllerSetup, mockBaseService } from 'test/utils.js';

describe(CarrierAdminController.name, () => {
  let ctx: ControllerContext;
  const service = mockBaseService(CarrierService);

  beforeAll(async () => {
    ctx = await controllerSetup(CarrierAdminController, [{ provide: CarrierService, useValue: service }]);
    return () => ctx.close();
  });

  beforeEach(() => {
    service.resetAllMocks();
    ctx.reset();
  });

  it.each([
    { path: '/admin/carrier/connect', body: { url: 'javascript:alert(1)' } },
    { path: '/admin/carrier/connect', body: { url: 'carrier.test' } },
    { path: '/admin/carrier/connect/key', body: { key: 'something' } },
  ])('should reject $body for POST $path', async ({ path, body }) => {
    const { status } = await request(ctx.getHttpServer()).post(path).send(body);
    expect(status).toBe(400);
    expect(service.connect).not.toHaveBeenCalled();
    expect(service.connectWithKey).not.toHaveBeenCalled();
  });

  it('should accept an address', async () => {
    const { status } = await request(ctx.getHttpServer())
      .post('/admin/carrier/connect')
      .send({ url: 'http://carrier:8000' });
    expect(status).toBe(200);
    expect(service.connect).toHaveBeenCalledWith({ url: 'http://carrier:8000' });
  });
});
