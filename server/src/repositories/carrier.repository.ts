import { Injectable } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import z from 'zod';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import type { CarrierConnection } from 'src/types.js';

const REQUEST_TIMEOUT_MS = 30_000;
const RUN_WAIT_SECONDS = 25;
const RETRY_DELAY_MS = 2000;
const MAX_RETRIES = 5;
const API_PATH = '/api/v1/apps';

const webUrl = z.url({ protocol: /^https?$/ });

const RequestSchema = z.object({
  connection_id: z.string().min(1),
  poll_token: z.string().min(1),
  code: z.string().min(1),
  expires_at: z.string().min(1),
  approve_url: webUrl,
});

const CredentialSchema = z.object({ app_id: z.string().min(1), token: z.string().min(1) });

const PollSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('denied') }),
  CredentialSchema.extend({ status: z.literal('approved') }),
]);

const SelfSchema = z.object({
  name: z.string(),
  owner_name: z.string().nullish(),
  ui_url: webUrl.nullish().catch(null),
  workflows: z.array(
    z.object({ id: z.string(), name: z.string(), description: z.string().nullish(), enabled: z.boolean() }),
  ),
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      model: z.string().nullish(),
      models: z.array(z.object({ value: z.string(), name: z.string() })),
      online: z.boolean().nullish(),
    }),
  ),
});

const RunSchema = z.object({
  finished: z.boolean(),
  output: z.record(z.string(), z.unknown()).nullish(),
  error: z.string().nullish(),
});

export type CarrierApp = { kind: 'immich'; name: string; url: string; version: string };
export type CarrierSelf = z.infer<typeof SelfSchema>;
export type CarrierCredential = z.infer<typeof CredentialSchema>;
export type CarrierTarget = { workflowId: string; agentId: string; model: string };
export type CarrierImage = { mime: string; data: string };
export type CarrierOrder = {
  target: CarrierTarget;
  title: string;
  input: object;
  images?: CarrierImage[];
  timeoutMs: number;
  signal?: AbortSignal;
};

type RequestOptions = { method?: string; token?: string; body?: object; timeoutMs?: number };

export class CarrierError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'CarrierError';
  }
}

const getReason = (text: string) => {
  try {
    const { detail, error } = JSON.parse(text);
    return String(detail ?? error ?? '').slice(0, 300);
  } catch {
    return '';
  }
};

@Injectable()
export class CarrierRepository {
  constructor(private logger: LoggingRepository) {
    this.logger.setContext(CarrierRepository.name);
  }

  async connect(address: string, app: CarrierApp) {
    const url = await this.findBackend(address);
    const response = await this.request(url, '/connections', { method: 'POST', body: app }, RequestSchema);
    return { url, ...response };
  }

  poll(url: string, connectionId: string, token: string) {
    return this.request(url, `/connections/${encodeURIComponent(connectionId)}/poll`, { token }, PollSchema);
  }

  redeem(url: string, key: string, app: CarrierApp): Promise<CarrierCredential> {
    return this.request(url, '/connections/redeem', { method: 'POST', body: { ...app, key } }, CredentialSchema);
  }

  getSelf({ url, token }: CarrierConnection, timeoutMs?: number): Promise<CarrierSelf> {
    return this.request(url, '/self', { token, timeoutMs }, SelfSchema);
  }

  async rotate({ url, token }: CarrierConnection): Promise<string> {
    const response = await this.request(
      url,
      '/self/rotate',
      { method: 'POST', token },
      CredentialSchema.pick({ token: true }),
    );
    return response.token;
  }

  async disconnect({ url, token }: CarrierConnection): Promise<void> {
    await this.request(url, '/self', { method: 'DELETE', token });
  }

  async run(connection: CarrierConnection, order: CarrierOrder): Promise<Record<string, unknown>> {
    const { url, token } = connection;
    const { target, title, input, images = [], timeoutMs, signal } = order;
    const deadline = Date.now() + timeoutMs;
    const { run_id: runId } = await this.request(
      url,
      '/self/runs',
      {
        method: 'POST',
        token,
        body: {
          workflow_id: target.workflowId,
          agent_id: target.agentId || undefined,
          model: target.model || undefined,
          title,
          input,
          images,
        },
      },
      z.object({ run_id: z.string().min(1) }),
    );
    this.logger.debug(`Started carrier run ${runId}`);

    const path = `/self/runs/${encodeURIComponent(runId)}`;
    let failures = 0;
    while (Date.now() < deadline && !signal?.aborted) {
      const wait = Math.min(RUN_WAIT_SECONDS, Math.ceil((deadline - Date.now()) / 1000));
      try {
        const run = await this.request(url, `${path}?wait=${wait}`, { token }, RunSchema);
        failures = 0;
        if (!run.finished) {
          continue;
        }

        if (run.error || !run.output) {
          throw new CarrierError(`The carrier workflow failed: ${(run.error ?? 'no output').slice(0, 1000)}`, 200);
        }

        return run.output;
      } catch (error) {
        const isTemporary = error instanceof CarrierError && (!error.status || error.status >= 500);
        if (!isTemporary || ++failures > MAX_RETRIES) {
          throw error;
        }

        await sleep(RETRY_DELAY_MS);
      }
    }

    await this.request(url, path, { method: 'DELETE', token }).catch((error) =>
      this.logger.warn(`Unable to stop carrier run ${runId}: ${error}`),
    );
    throw new CarrierError(
      signal?.aborted
        ? 'The carrier workflow was stopped'
        : `The carrier workflow did not finish within ${timeoutMs / 1000} seconds`,
      200,
    );
  }

  private async findBackend(address: string) {
    const url = address.replace(/\/+$/, '');
    if (await this.isBackend(url)) {
      return url;
    }

    const script = await this.fetch(`${url}/config.js`).catch(() => {});
    const text = script?.ok ? await script.text() : '';
    const backendUrl = /BACKEND_URL["']?\s*:\s*["'](https?:\/\/[^"'\s]+)["']/.exec(text)?.[1]?.replace(/\/+$/, '');
    if (backendUrl && (await this.isBackend(backendUrl))) {
      return backendUrl;
    }

    throw new CarrierError(`No carrier with support for connected apps answers at ${url}`);
  }

  private async isBackend(url: string) {
    try {
      const response = await this.fetch(`${url}${API_PATH}/self`);
      return response.status === 401 && !!response.headers.get('content-type')?.includes('json');
    } catch {
      return false;
    }
  }

  private async request(url: string, path: string, options: RequestOptions): Promise<void>;
  private async request<T>(url: string, path: string, options: RequestOptions, schema: z.ZodType<T>): Promise<T>;
  private async request<T>(url: string, path: string, options: RequestOptions, schema?: z.ZodType<T>) {
    let response: Response;
    try {
      response = await this.fetch(`${url}${API_PATH}${path}`, options);
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : error;
      throw new CarrierError(`Carrier does not answer: ${cause}`);
    }

    const text = await response.text().catch(() => '');
    if (!response.ok) {
      const reason = getReason(text);
      throw new CarrierError(
        `Carrier answered with status ${response.status}${reason && `: ${reason}`}`,
        response.status,
      );
    }

    if (!schema) {
      return;
    }

    try {
      return schema.parse(JSON.parse(text));
    } catch {
      throw new CarrierError('Carrier gave an answer that Immich does not understand', response.status);
    }
  }

  private fetch(url: string, { method = 'GET', token, body, timeoutMs = REQUEST_TIMEOUT_MS }: RequestOptions = {}) {
    return fetch(url, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
}
