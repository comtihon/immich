<script lang="ts">
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { CarrierMode, type AdminConfigCarrierWorkflowsDto } from '@immich/sdk';
  import { cloneDeep } from 'lodash-es';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';
  import SettingSelect from './SettingSelect.svelte';

  type WorkflowField = { name: keyof AdminConfigCarrierWorkflowsDto; label: string };

  const query = createPreloadedQuery(getAdminConfigQuery);
  const config = $derived(query.data);

  let configToEdit = $state(cloneDeep(config));

  const isBuiltIn = $derived(configToEdit.carrier.mode === CarrierMode.BuiltIn);

  const aiWorkflows = $derived<WorkflowField[]>([
    { name: 'ocr', label: $t('admin.machine_learning_ocr') },
    { name: 'smartSearch', label: $t('admin.machine_learning_smart_search') },
    { name: 'faceDetection', label: $t('admin.face_detection') },
  ]);

  const otherWorkflows = $derived<WorkflowField[]>([
    { name: 'workflow', label: $t('workflows') },
    { name: 'duplicateDetection', label: $t('admin.machine_learning_duplicate_detection') },
    { name: 'metadataExtraction', label: $t('admin.metadata_extraction_job') },
    { name: 'thumbnailGeneration', label: $t('admin.thumbnail_generation_job') },
    { name: 'videoConversion', label: $t('admin.video_conversion_job') },
    { name: 'backupDatabase', label: $t('admin.backup_database') },
  ]);
</script>

{#snippet workflowFields(fields: WorkflowField[], disabled: boolean)}
  <div class="ms-4 mt-4 flex flex-col gap-4">
    {#each fields as { name, label } (name)}
      <SettingInputField
        inputType={SettingInputFieldType.TEXT}
        {label}
        key="carrier.workflows.{name}"
        bind:value={configToEdit.carrier.workflows[name]}
        {disabled}
        isEdited={configToEdit.carrier.workflows[name] !== config.carrier.workflows[name]}
      />
    {/each}
  </div>
{/snippet}

<div class="mt-2">
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" class="mx-4 mt-4" onsubmit={(event) => event.preventDefault()}>
      <div class="flex flex-col gap-4">
        <SettingSelect
          label={$t('admin.carrier_mode')}
          desc={$t('admin.carrier_mode_description')}
          name="carrier-mode"
          key="carrier.mode"
          bind:value={configToEdit.carrier.mode}
          options={[
            { value: CarrierMode.BuiltIn, text: $t('admin.carrier_mode_built_in') },
            { value: CarrierMode.Ai, text: $t('admin.carrier_mode_ai') },
            { value: CarrierMode.All, text: $t('admin.carrier_mode_all') },
          ]}
          isEdited={configToEdit.carrier.mode !== config.carrier.mode}
        />

        <SettingInputField
          inputType={SettingInputFieldType.TEXT}
          label={$t('url')}
          description={$t('admin.carrier_url_description')}
          key="carrier.url"
          bind:value={configToEdit.carrier.url}
          required={!isBuiltIn}
          disabled={isBuiltIn}
          isEdited={configToEdit.carrier.url !== config.carrier.url}
        />

        <SettingInputField
          inputType={SettingInputFieldType.TEXT}
          label={$t('admin.carrier_callback_url')}
          description={$t('admin.carrier_callback_url_description')}
          key="carrier.callbackUrl"
          bind:value={configToEdit.carrier.callbackUrl}
          required={!isBuiltIn}
          disabled={isBuiltIn}
          isEdited={configToEdit.carrier.callbackUrl !== config.carrier.callbackUrl}
        />

        <SettingInputField
          inputType={SettingInputFieldType.PASSWORD}
          label={$t('admin.carrier_webhook_secret')}
          description={$t('admin.carrier_webhook_secret_description')}
          key="carrier.webhookSecret"
          passwordAutocomplete="new-password"
          bind:value={configToEdit.carrier.webhookSecret}
          required={!isBuiltIn}
          disabled={isBuiltIn}
          isEdited={configToEdit.carrier.webhookSecret !== config.carrier.webhookSecret}
        />

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('admin.carrier_timeout')}
          description={$t('admin.carrier_timeout_description')}
          key="carrier.timeout"
          bind:value={configToEdit.carrier.timeout}
          min={10}
          max={604_800}
          required
          disabled={isBuiltIn}
          isEdited={configToEdit.carrier.timeout !== config.carrier.timeout}
        />
      </div>

      <SettingAccordion
        key="carrier-ai-workflows"
        title={$t('admin.carrier_ai_workflows')}
        subtitle={$t('admin.carrier_workflows_description')}
      >
        {@render workflowFields(aiWorkflows, isBuiltIn)}
      </SettingAccordion>

      <SettingAccordion
        key="carrier-other-workflows"
        title={$t('admin.carrier_other_workflows')}
        subtitle={$t('admin.carrier_other_workflows_description')}
      >
        {@render workflowFields(otherWorkflows, configToEdit.carrier.mode !== CarrierMode.All)}
      </SettingAccordion>

      <SystemConfigButtonRow bind:configToEdit keys={['carrier']} />
    </form>
  </div>
</div>
