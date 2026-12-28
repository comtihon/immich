<script lang="ts">
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import {
    CarrierExecutor,
    ChatBackend,
    type AdminConfigCarrierJobsDto,
    type CarrierStatusResponseDto,
  } from '@immich/sdk';
  import { Alert, Card, CardBody, CardDescription, CardHeader, CardTitle } from '@immich/ui';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import SettingSelect from '../system-settings/SettingSelect.svelte';
  import CarrierTarget from './CarrierTarget.svelte';

  type Props = {
    status: CarrierStatusResponseDto;
  };

  type Job = { name: keyof AdminConfigCarrierJobsDto; label: string; description?: string };

  const { status }: Props = $props();

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));

  const photoJobs = $derived<Job[]>([
    { name: 'ocr', label: $t('admin.machine_learning_ocr'), description: $t('admin.carrier_job_ocr_description') },
    { name: 'workflow', label: $t('workflows'), description: $t('admin.carrier_job_workflow_description') },
  ]);

  const backgroundJobs = $derived<Job[]>([
    { name: 'metadataExtraction', label: $t('admin.metadata_extraction_job') },
    { name: 'thumbnailGeneration', label: $t('admin.thumbnail_generation_job') },
    { name: 'videoConversion', label: $t('admin.video_conversion_job') },
    { name: 'backupDatabase', label: $t('admin.backup_database') },
  ]);
</script>

{#snippet jobFields({ name, label, description }: Job, hasDefaultWorkflow: boolean)}
  <fieldset class="rounded-2xl border border-subtle p-4">
    <legend class="px-2 font-medium">{label}</legend>
    <SettingSelect
      label={$t('admin.carrier_job_executor')}
      desc={description}
      name="carrier.jobs.{name}-executor"
      key="carrier.jobs.{name}.executor"
      bind:value={configToEdit.carrier.jobs[name].executor}
      options={[
        { value: CarrierExecutor.BuiltIn, text: $t('admin.carrier_executor_built_in') },
        { value: CarrierExecutor.Carrier, text: $t('admin.carrier_executor_carrier') },
      ]}
      isEdited={configToEdit.carrier.jobs[name].executor !== config.carrier.jobs[name].executor}
    />
    {#if configToEdit.carrier.jobs[name].executor === CarrierExecutor.Carrier}
      <CarrierTarget
        {status}
        bind:target={configToEdit.carrier.jobs[name]}
        saved={config.carrier.jobs[name]}
        key="carrier.jobs.{name}"
        {hasDefaultWorkflow}
      />
    {/if}
  </fieldset>
{/snippet}

<form autocomplete="off" class="flex flex-col gap-8" onsubmit={(event) => event.preventDefault()}>
  <Card>
    <CardHeader>
      <CardTitle>{$t('admin.carrier_jobs')}</CardTitle>
      <CardDescription>{$t('admin.carrier_jobs_description')}</CardDescription>
    </CardHeader>
    <CardBody>
      <div class="flex flex-col gap-4">
        <Alert color="info" size="small" title={$t('admin.carrier_jobs_note')} />

        {#each photoJobs as job (job.name)}
          {@render jobFields(job, true)}
        {/each}

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.carrier_timeout')}
          description={$t('admin.carrier_timeout_description')}
          key="carrier.timeout"
          bind:value={configToEdit.carrier.timeout}
          min={10}
          max={604_800}
          required
          isEdited={configToEdit.carrier.timeout !== config.carrier.timeout}
        />

        <SettingAccordion
          key="carrier-background-jobs"
          title={$t('admin.carrier_jobs_background')}
          subtitle={$t('admin.carrier_jobs_background_description')}
        >
          <div class="mt-4 flex flex-col gap-4">
            <Alert color="warning" size="small" title={$t('admin.carrier_jobs_background_warning')} />
            {#each backgroundJobs as job (job.name)}
              {@render jobFields(job, false)}
            {/each}
          </div>
        </SettingAccordion>
      </div>
    </CardBody>
  </Card>

  <Card>
    <CardHeader>
      <CardTitle>{$t('admin.carrier_chat')}</CardTitle>
      <CardDescription>{$t('admin.carrier_chat_description')}</CardDescription>
    </CardHeader>
    <CardBody>
      <div class="flex flex-col gap-4">
        <Alert color="info" size="small" title={$t('admin.carrier_chat_privacy')} />

        <SettingSwitch
          title={$t('admin.carrier_chat_enabled')}
          key="chat.enabled"
          bind:checked={configToEdit.chat.enabled}
          isEdited={configToEdit.chat.enabled !== config.chat.enabled}
        />
        <SettingSelect
          label={$t('admin.carrier_chat_backend')}
          name="chat-backend"
          key="chat.backend"
          bind:value={configToEdit.chat.backend}
          options={[{ value: ChatBackend.Carrier, text: $t('admin.carrier_chat_backend_carrier') }]}
          disabled={!configToEdit.chat.enabled}
          isEdited={configToEdit.chat.backend !== config.chat.backend}
        />
        <CarrierTarget
          {status}
          bind:target={configToEdit.chat}
          saved={config.chat}
          key="chat"
          hasDefaultWorkflow
          disabled={!configToEdit.chat.enabled}
        />
      </div>
    </CardBody>
  </Card>

  <SystemConfigButtonRow bind:configToEdit keys={['carrier', 'chat']} />
</form>
