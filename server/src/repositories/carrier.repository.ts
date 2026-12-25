import { Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { CarrierJobResult } from 'src/dtos/carrier.dto.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';

const START_TIMEOUT_MS = 30_000;

export type CarrierRunOptions = {
  id: string;
  url: string;
  workflowId: string;
  webhookSecret: string;
  timeoutMs: number;
  payload: object;
};

@Injectable()
export class CarrierRepository {
  private pending = new Map<string, (result: CarrierJobResult) => void>();

  constructor(private logger: LoggingRepository) {
    this.logger.setContext(CarrierRepository.name);
  }

  async run(options: CarrierRunOptions): Promise<CarrierJobResult> {
    const { id, workflowId, timeoutMs } = options;
    const { promise, resolve, reject } = Promise.withResolvers<CarrierJobResult>();
    const timer = setTimeout(
      () => reject(new Error(`Carrier workflow ${workflowId} returned no result within ${timeoutMs / 1000} seconds`)),
      timeoutMs,
    );
    this.pending.set(id, resolve);

    try {
      const [result] = await Promise.all([promise, this.start(options)]);
      return result;
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }

  complete(id: string, result: CarrierJobResult) {
    this.pending.get(id)?.(result);
  }

  private async start({ id, url, workflowId, webhookSecret, payload }: CarrierRunOptions) {
    const body = JSON.stringify(payload);
    const signature = createHmac('sha256', webhookSecret).update(body).digest('hex');
    const baseUrl = url.replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/api/v1/webhooks/${encodeURIComponent(workflowId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': signature },
      body,
      signal: AbortSignal.timeout(START_TIMEOUT_MS),
    });

    if (!response.ok) {
      const reason = await response.text();
      throw new Error(`Carrier refused workflow ${workflowId} with status ${response.status}: ${reason.slice(0, 500)}`);
    }

    this.logger.debug(`Started carrier workflow ${workflowId} for job ${id}`);
  }
}
