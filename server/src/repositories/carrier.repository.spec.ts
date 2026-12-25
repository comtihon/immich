import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CarrierJobResultStatus } from 'src/enum.js';
import { CarrierRepository } from 'src/repositories/carrier.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { automock } from 'test/utils.js';

type ReceivedRequest = { url?: string; signature?: string | string[]; body: string };

describe(CarrierRepository.name, () => {
  let sut: CarrierRepository;
  let server: Server;
  let url: string;
  let status: number;
  let received: ReceivedRequest[];
  let onRequest: () => void;

  beforeEach(async () => {
    sut = new CarrierRepository(
      automock(LoggingRepository, {
        args: [undefined, { getEnv: () => ({}) }],
        strict: false,
      }) as unknown as LoggingRepository,
    );
    status = 202;
    received = [];
    onRequest = () => {};
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => void chunks.push(chunk));
      request.on('end', () => {
        const body = Buffer.concat(chunks).toString();
        received.push({ url: request.url, signature: request.headers['x-webhook-signature'], body });
        onRequest();
        response.writeHead(status).end(status === 202 ? '{}' : 'nope');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const run = (timeoutMs = 5000) =>
    sut.run({ id: 'job-1', url, workflowId: 'immich ocr', webhookSecret: 'secret', timeoutMs, payload: { a: 'ü' } });

  it('should sign the request and return the result, even when it arrives before the response', async () => {
    const result = { status: CarrierJobResultStatus.Success };
    onRequest = () => sut.complete('job-1', result);

    await expect(run()).resolves.toEqual(result);

    expect(received).toEqual([
      {
        url: '/api/v1/webhooks/immich%20ocr',
        body: '{"a":"ü"}',
        signature: createHmac('sha256', 'secret').update('{"a":"ü"}').digest('hex'),
      },
    ]);
  });

  it('should fail when carrier refuses the workflow', async () => {
    status = 403;
    await expect(run()).rejects.toThrow('Carrier refused workflow immich ocr with status 403: nope');
  });

  it('should fail when no result arrives in time', async () => {
    await expect(run(50)).rejects.toThrow('returned no result within 0.05 seconds');
  });

  it('should ignore results of unknown jobs', () => {
    expect(() => sut.complete('unknown', { status: CarrierJobResultStatus.Success })).not.toThrow();
  });
});
