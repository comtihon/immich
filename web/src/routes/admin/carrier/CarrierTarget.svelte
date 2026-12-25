<script lang="ts">
  import type { AdminConfigKey } from '#lib/queries/config-admin.query.ts';
  import type { AdminConfigCarrierJobDto, CarrierStatusResponseDto } from '@immich/sdk';
  import { t } from 'svelte-i18n';
  import SettingSelect from '../system-settings/SettingSelect.svelte';

  type Target = Pick<AdminConfigCarrierJobDto, 'workflowId' | 'agentId' | 'model'>;
  type TargetKey =
    Extract<AdminConfigKey, `${string}.workflowId`> extends `${infer Prefix}.workflowId` ? Prefix : never;

  type Props = {
    status: CarrierStatusResponseDto;
    target: Target;
    saved: Target;
    key: TargetKey;
    hasDefaultWorkflow: boolean;
    disabled?: boolean;
  };

  let { status, target = $bindable(), saved, key, hasDefaultWorkflow, disabled = false }: Props = $props();

  const agent = $derived(status.agents.find(({ id }) => id === target.agentId));

  const withCurrent = (value: string, options: { value: string; text: string }[]) =>
    options.some((option) => option.value === value)
      ? options
      : [...options, { value, text: $t('admin.carrier_not_available', { values: { name: value } }) }];

  const workflows = $derived(
    withCurrent(target.workflowId, [
      {
        value: '',
        text: hasDefaultWorkflow ? $t('admin.carrier_workflow_default') : $t('admin.carrier_workflow_required'),
      },
      ...status.workflows.filter(({ isEnabled }) => isEnabled).map(({ id, name }) => ({ value: id, text: name })),
    ]),
  );

  const agents = $derived(
    withCurrent(target.agentId, [
      { value: '', text: $t('admin.carrier_agent_default') },
      ...status.agents.map(({ id, name, isOnline }) => ({
        value: id,
        text: isOnline ? name : $t('admin.carrier_agent_offline', { values: { name } }),
      })),
    ]),
  );

  const models = $derived(
    withCurrent(target.model, [
      { value: '', text: $t('admin.carrier_model_default') },
      ...(agent?.models ?? []).map(({ value, name }) => ({ value, text: name })),
    ]),
  );
</script>

<div class="grid gap-x-4 md:grid-cols-3">
  <SettingSelect
    label={$t('admin.carrier_workflow')}
    name="{key}-workflow"
    key={`${key}.workflowId` as AdminConfigKey}
    bind:value={target.workflowId}
    options={workflows}
    {disabled}
    isEdited={target.workflowId !== saved.workflowId}
  />
  <SettingSelect
    label={$t('admin.carrier_agent')}
    name="{key}-agent"
    key={`${key}.agentId` as AdminConfigKey}
    bind:value={target.agentId}
    options={agents}
    {disabled}
    isEdited={target.agentId !== saved.agentId}
    onSelect={() => (target.model = '')}
  />
  <SettingSelect
    label={$t('admin.carrier_model')}
    name="{key}-model"
    key={`${key}.model` as AdminConfigKey}
    bind:value={target.model}
    options={models}
    disabled={disabled || (!target.agentId && !target.model)}
    isEdited={target.model !== saved.model}
  />
</div>
{#if agent && agent.models.length === 0}
  <p class="text-sm immich-form-label">{$t('admin.carrier_model_description')}</p>
{/if}
