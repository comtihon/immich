import { Route } from '#lib/route.ts';
import { payload } from '#test/common/payloads.ts';
import { test } from '#test/unit/fixtures.ts';
import { CarrierConnectionState, CarrierExecutor } from '@immich/sdk';
import { describe, expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

const connected = payload.carrierStatus({
  state: CarrierConnectionState.Connected,
  isReachable: true,
  url: 'https://carrier.test',
  uiUrl: 'https://ui.test',
  name: 'Immich',
  ownerName: 'Someone',
  workflows: [
    { id: 'app-1-photo', name: 'Photo', description: '', isEnabled: true },
    { id: 'old', name: 'Switched off', description: '', isEnabled: false },
  ],
  agents: [
    { id: 'claude', name: 'Claude', model: '', models: [{ value: 'opus', name: 'Opus' }], isOnline: true },
    { id: 'codex', name: 'Codex', model: '', models: [], isOnline: false },
  ],
});

const pending = payload.carrierStatus({
  state: CarrierConnectionState.Pending,
  request: {
    url: 'https://carrier.test',
    code: '482913',
    approveUrl: 'https://ui.test/#connect-app=c1.482913',
    expiresAt: '2026-12-25T12:00:00Z',
  },
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const select = (group: string, name: string) =>
  page.getByRole('group', { name: group }).getByRole('combobox', { name: `admin.carrier_${name}` });

describe('connection', () => {
  test.beforeEach(({ router }) => router.goto(Route.carrier()));

  test('connects with the address and shows the number to compare', async ({ render, settle, api }) => {
    api.on({ connectCarrier: () => ({ json: pending }) });
    await render(Page, load);
    await page.getByRole('textbox', { name: 'admin.carrier_url' }).fill('https://carrier.test');
    await button('admin.carrier_connect').click();
    await settle();

    expect(api.connectCarrier).toHaveBeenCalledWith({ body: { url: 'https://carrier.test' } });
    await expect.element(page.getByTestId('carrier-code')).toHaveTextContent('482913');
    await expect
      .element(page.getByRole('link', { name: 'admin.carrier_approve' }))
      .toHaveAttribute('href', 'https://ui.test/#connect-app=c1.482913');
  });

  test('does not link to an address that is no web page', async ({ render, api }) => {
    api.on({
      getCarrierStatus: () => ({
        json: { ...pending, request: { ...pending.request!, approveUrl: 'javascript:alert(1)' } },
      }),
    });
    await render(Page, load);
    await expect.element(page.getByTestId('carrier-code')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'admin.carrier_approve' })).not.toBeInTheDocument();
  });

  test('connects with a key', async ({ render, settle, api }) => {
    api.on({ connectCarrierWithKey: () => ({ json: connected }) });
    await render(Page, load);
    await page.getByRole('button', { name: /^admin.carrier_connect_key/ }).click();
    await page.getByLabelText('admin.carrier_connection_key').fill('carrier_abc');
    await button('admin.carrier_connect_key').click();
    await settle();

    expect(api.connectCarrierWithKey).toHaveBeenCalledWith({ body: { key: 'carrier_abc' } });
    await expect.element(page.getByText('admin.carrier_connected', { exact: true })).toBeVisible();
  });

  test('tests an agent and shows why it failed', async ({ render, api }) => {
    api.on({
      getCarrierStatus: () => ({ json: connected }),
      testCarrier: () => ({ json: { isSuccessful: false, error: 'no', durationMs: 5 } }),
    });
    await render(Page, load);
    await button('admin.carrier_test Claude').click();

    await expect.element(page.getByText('admin.carrier_test_failed')).toBeVisible();
    expect(api.testCarrier).toHaveBeenCalledWith({ body: { agentId: 'claude', model: '' } });
  });

  test('disconnects after a confirmation', async ({ render, settle, api, app }) => {
    api.on({
      getCarrierStatus: () => ({ json: connected }),
      disconnectCarrier: () => ({ json: payload.carrierStatus() }),
    });
    await render(Page, load);
    await button('admin.carrier_disconnect').click();
    await app.cancelButton.click();
    await settle();
    expect(api.disconnectCarrier).not.toHaveBeenCalled();

    await button('admin.carrier_disconnect').click();
    await app.dialogButton('admin.carrier_disconnect').click();
    await settle();
    expect(api.disconnectCarrier).toHaveBeenCalled();
  });
});

describe('settings', () => {
  test.beforeEach(({ router }) => router.goto(Route.carrier()));

  test('are hidden without a connection', async ({ render }) => {
    await render(Page, load);
    await expect.element(page.getByText('admin.carrier_connect_description')).toBeVisible();
    await expect.element(page.getByText('admin.carrier_jobs', { exact: true })).not.toBeInTheDocument();
  });

  test('stay reachable without a connection while a job is on carrier', async ({ data, render }) => {
    data.adminConfig.carrier.jobs.ocr = { ...data.adminConfig.carrier.jobs.ocr, executor: CarrierExecutor.Carrier };
    await render(Page, load);
    await expect.element(select('admin.machine_learning_ocr', 'job_executor')).toHaveValue(CarrierExecutor.Carrier);
  });

  test('offer what carrier has and save the choice', async ({ render, settle, api, app }) => {
    api.on({ getCarrierStatus: () => ({ json: connected }) });
    await render(Page, load);
    const ocr = 'admin.machine_learning_ocr';
    await expect.element(select(ocr, 'agent')).not.toBeInTheDocument();

    await select(ocr, 'job_executor').selectOptions('admin.carrier_executor_carrier');
    await expect.element(select(ocr, 'model')).toBeDisabled();
    await expect.element(select(ocr, 'workflow').getByRole('option', { name: 'Switched off' })).not.toBeInTheDocument();
    await select(ocr, 'agent').selectOptions('Claude');
    await select(ocr, 'model').selectOptions('Opus');
    await page.getByRole('switch', { name: 'admin.carrier_chat_enabled' }).click();
    await app.admin.settings.saveButton.click();
    await settle();

    expect(api.updateAdminConfig).toHaveBeenCalledWith({
      body: expect.objectContaining({
        carrier: expect.objectContaining({
          jobs: expect.objectContaining({
            ocr: { executor: CarrierExecutor.Carrier, workflowId: '', agentId: 'claude', model: 'opus' },
          }),
        }),
        chat: expect.objectContaining({ enabled: true }),
      }),
    });
  });

  test('another agent starts with its default model', async ({ data, render, api }) => {
    data.adminConfig.carrier.jobs.ocr = {
      executor: CarrierExecutor.Carrier,
      workflowId: '',
      agentId: 'claude',
      model: 'opus',
    };
    api.on({ getCarrierStatus: () => ({ json: connected }) });
    await render(Page, load);
    const ocr = 'admin.machine_learning_ocr';
    await expect.element(select(ocr, 'model')).toHaveValue('opus');
    await select(ocr, 'agent').selectOptions('codex');
    await expect.element(select(ocr, 'model')).toHaveValue('');
  });
});
