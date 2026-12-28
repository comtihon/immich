import { Server, createServer, type IncomingMessage } from 'node:http';
import { AddressInfo } from 'node:net';
import { CarrierRepository } from 'src/repositories/carrier.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { automock } from 'test/utils.js';

type Answer = { status?: number; body?: unknown; type?: string };
type Handler = (request: IncomingMessage, body: any) => Answer;

const app = { kind: 'immich' as const, name: 'Immich', url: '', version: 'v4' };
const target = { workflowId: 'app-chat', agentId: '', model: '' };

describe(CarrierRepository.name, () => {
  let sut: CarrierRepository;
  let server: Server;
  let url: string;
  let requests: Array<{ method: string; path: string; token?: string; body: any }>;
  let handler: Handler;

  beforeEach(async () => {
    requests = [];
    handler = () => ({ status: 404 });
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => void chunks.push(chunk));
      request.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        const body = text ? JSON.parse(text) : undefined;
        requests.push({
          method: request.method!,
          path: request.url!,
          token: request.headers.authorization,
          body,
        });
        const { status = 200, body: answer = {}, type = 'application/json' } = handler(request, body);
        response.writeHead(status, { 'Content-Type': type });
        response.end(typeof answer === 'string' ? answer : JSON.stringify(answer));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    sut = new CarrierRepository(
      automock(LoggingRepository, { args: [undefined, { getEnv: () => ({}) }], strict: false }),
    );
  });

  afterEach(() => new Promise((resolve) => server.close(resolve)));

  const getConnection = () => ({ url, appId: 'app', token: 'app.secret', connectedAt: '' });

  describe('connect', () => {
    const request = {
      connection_id: 'c1',
      poll_token: 'poll',
      code: '123456',
      expires_at: '2026-12-25T12:00:00Z',
      approve_url: 'https://carrier.test/#connect-app=c1.123456',
    };

    it('should ask the backend behind the address of the user interface', async () => {
      handler = ({ url: path }) => {
        if (path === '/config.js') {
          return { body: `window.__ENV__ = { BACKEND_URL: "${url}/backend" };`, type: 'text/javascript' };
        }
        if (path === '/backend/api/v1/apps/self') {
          return { status: 401 };
        }
        return path === '/backend/api/v1/apps/connections'
          ? { status: 201, body: request }
          : { body: '<html></html>', type: 'text/html' };
      };

      await expect(sut.connect(`${url}/`, app)).resolves.toEqual({ url: `${url}/backend`, ...request });
      expect(requests.at(-1)).toMatchObject({ method: 'POST', body: app });
    });

    it('should not accept an approval link that is not a web page', async () => {
      handler = ({ url: path }) =>
        path?.endsWith('/self') ? { status: 401 } : { body: { ...request, approve_url: 'javascript:alert(1)' } };
      await expect(sut.connect(url, app)).rejects.toThrow('does not understand');
    });

    it('should say that no carrier answers', async () => {
      await expect(sut.connect(url, app)).rejects.toThrow('No carrier');
    });
  });

  describe('run', () => {
    it('should wait for the output of the run', async () => {
      let looks = 0;
      handler = ({ method }) => {
        if (method === 'POST') {
          return { status: 202, body: { run_id: 'app-1' } };
        }
        return { body: ++looks < 3 ? { finished: false } : { finished: true, output: { reply: 'Hi' }, error: null } };
      };

      const order = { target: { ...target, model: 'opus' }, title: 'Chat', input: { prompt: 'x' }, timeoutMs: 5000 };
      await expect(sut.run(getConnection(), order)).resolves.toEqual({ reply: 'Hi' });

      expect(requests[0]).toEqual({
        method: 'POST',
        path: '/api/v1/apps/self/runs',
        token: 'Bearer app.secret',
        body: { workflow_id: 'app-chat', model: 'opus', title: 'Chat', input: { prompt: 'x' }, images: [] },
      });
      expect(requests).toHaveLength(4);
    });

    it('should fail with the error of the run', async () => {
      handler = ({ method }) =>
        method === 'POST'
          ? { status: 202, body: { run_id: 'app-1' } }
          : { body: { finished: true, output: null, error: 'no agent' } };
      await expect(sut.run(getConnection(), { target, title: '', input: {}, timeoutMs: 5000 })).rejects.toThrow(
        'The carrier workflow failed: no agent',
      );
    });

    it.each(['timeout', 'abort'])('should stop the run on %s', async (reason) => {
      const controller = new AbortController();
      handler = ({ method }) => {
        if (method === 'GET' && reason === 'abort') {
          controller.abort();
        }
        return method === 'POST' ? { status: 202, body: { run_id: 'app-1' } } : { body: { finished: false } };
      };

      const timeoutMs = reason === 'timeout' ? 200 : 5000;
      await expect(
        sut.run(getConnection(), { target, title: '', input: {}, timeoutMs, signal: controller.signal }),
      ).rejects.toThrow(reason === 'timeout' ? 'did not finish within' : 'was stopped');
      expect(requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/v1/apps/self/runs/app-1' });
    });

    it('should not repeat the token when carrier refuses it', async () => {
      handler = () => ({ status: 403, body: { detail: 'This app may not start workflow' } });
      const error = await sut
        .run(getConnection(), { target, title: '', input: {}, timeoutMs: 1000 })
        .catch((error: Error) => error);
      expect(String(error)).toContain('status 403: This app may not start workflow');
      expect(String(error)).not.toContain('secret');
    });
  });
});
