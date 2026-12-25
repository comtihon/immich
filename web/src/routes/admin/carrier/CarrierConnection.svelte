<script lang="ts">
  import SettingAccordion from '#lib/components/shared-components/settings/SettingAccordion.svelte';
  import {
    connectCarrierMutation,
    connectCarrierWithKeyMutation,
    disconnectCarrierMutation,
    rotateCarrierCredentialMutation,
    testCarrierMutation,
  } from '#lib/queries/carrier-admin.query.ts';
  import { createMutation, executeMutation } from '#lib/queries/client.ts';
  import { CarrierConnectionState, type CarrierStatusResponseDto } from '@immich/sdk';
  import {
    Alert,
    Badge,
    Button,
    Card,
    CardBody,
    CardHeader,
    CardTitle,
    Field,
    HelperText,
    Input,
    LoadingSpinner,
    PasswordInput,
    Text,
  } from '@immich/ui';
  import { mdiOpenInNew } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    status: CarrierStatusResponseDto;
  };

  const { status }: Props = $props();

  let url = $state('');
  let key = $state('');

  const connect = createMutation(connectCarrierMutation);
  const connectWithKey = createMutation(connectCarrierWithKeyMutation);
  const disconnect = createMutation(disconnectCarrierMutation);
  const rotate = createMutation(rotateCarrierCredentialMutation);
  const test = createMutation(testCarrierMutation);

  const isConnecting = $derived(connect.isPending || connectWithKey.isPending);
  const testedAgentId = $derived(test.variables?.[0].carrierTestDto.agentId);

  const getWebUrl = (value?: string) => (value && /^https?:\/\//.test(value) ? value : undefined);

  const handleConnect = (event: SubmitEvent) => {
    event.preventDefault();
    connect.mutate([{ carrierConnectDto: { url: url.trim() } }]);
  };

  const handleConnectWithKey = (event: SubmitEvent) => {
    event.preventDefault();
    connectWithKey.mutate([{ carrierConnectKeyDto: { key: key.trim() } }], { onSuccess: () => (key = '') });
  };

  const handleDisconnect = () =>
    executeMutation(disconnectCarrierMutation, [], {
      confirm: {
        title: $t('admin.carrier_disconnect'),
        prompt: $t('admin.carrier_disconnect_confirmation'),
        confirmText: $t('admin.carrier_disconnect'),
      },
    });
</script>

<Card>
  <CardHeader>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <CardTitle>{$t('admin.carrier_connection')}</CardTitle>
      {#if status.state === CarrierConnectionState.Connected}
        <Badge color={status.isReachable ? 'success' : 'danger'} size="small">
          {status.isReachable ? $t('admin.carrier_connected') : $t('admin.carrier_unreachable')}
        </Badge>
      {:else if status.state === CarrierConnectionState.Pending}
        <Badge color="warning" size="small">{$t('admin.carrier_connecting')}</Badge>
      {/if}
    </div>
  </CardHeader>

  <CardBody>
    <div class="flex flex-col gap-4">
      {#if status.error}
        <Alert color="danger" size="small" title={status.error} />
      {/if}

      {#if status.state === CarrierConnectionState.Disconnected}
        <Text>{$t('admin.carrier_connect_description')}</Text>
        <form class="flex flex-col gap-2" autocomplete="off" onsubmit={handleConnect}>
          <Field label={$t('admin.carrier_url')} required>
            <Input type="url" bind:value={url} placeholder="https://carrier.example.com" />
            <HelperText>{$t('admin.carrier_url_description')}</HelperText>
          </Field>
          <Button type="submit" class="self-start" disabled={!url.trim() || isConnecting} loading={connect.isPending}>
            {$t('admin.carrier_connect')}
          </Button>
        </form>

        <SettingAccordion
          key="carrier-connect-key"
          title={$t('admin.carrier_connect_key')}
          subtitle={$t('admin.carrier_connect_key_description')}
        >
          <form class="mt-4 flex flex-col gap-2" autocomplete="off" onsubmit={handleConnectWithKey}>
            <Field label={$t('admin.carrier_connection_key')} required>
              <PasswordInput bind:value={key} autocomplete="off" />
            </Field>
            <Button
              type="submit"
              class="self-start"
              color="secondary"
              disabled={!key.trim() || isConnecting}
              loading={connectWithKey.isPending}
            >
              {$t('admin.carrier_connect_key')}
            </Button>
          </form>
        </SettingAccordion>
      {:else if status.state === CarrierConnectionState.Pending && status.request}
        <Text>{$t('admin.carrier_approve_description')}</Text>
        <p class="text-4xl font-semibold tracking-widest" data-testid="carrier-code">{status.request.code}</p>
        <div class="flex flex-wrap items-center gap-2">
          <Button href={getWebUrl(status.request.approveUrl)} target="_blank" trailingIcon={mdiOpenInNew}>
            {$t('admin.carrier_approve')}
          </Button>
          <Button
            color="secondary"
            variant="ghost"
            onclick={() => disconnect.mutate([])}
            disabled={disconnect.isPending}
          >
            {$t('cancel')}
          </Button>
          <LoadingSpinner />
        </div>
      {:else}
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="font-medium">{$t('url')}</dt>
          <dd class="break-all">{status.url}</dd>
          {#if status.name}
            <dt class="font-medium">{$t('name')}</dt>
            <dd class="break-all">{status.name}</dd>
          {/if}
        </dl>
        {#if status.ownerName}
          <Text size="small" color="muted">
            {$t('admin.carrier_connected_as', { values: { name: status.ownerName } })}
          </Text>
        {/if}

        {#if status.isReachable}
          <section class="flex flex-col gap-2" aria-label={$t('admin.carrier_agents')}>
            <Text fontWeight="medium">{$t('admin.carrier_agents')}</Text>
            {#each status.agents as agent (agent.id)}
              {const isTested = $derived(testedAgentId === agent.id)}
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-subtle px-4 py-2">
                <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <span class="break-all">{agent.name}</span>
                  <Badge size="tiny" color={agent.isOnline ? 'success' : 'secondary'}>
                    {agent.isOnline ? $t('online') : $t('offline')}
                  </Badge>
                </div>
                <Button
                  size="small"
                  variant="outline"
                  color="secondary"
                  aria-label="{$t('admin.carrier_test')} {agent.name}"
                  disabled={test.isPending}
                  loading={test.isPending && isTested}
                  onclick={() => test.mutate([{ carrierTestDto: { agentId: agent.id, model: '' } }])}
                >
                  {$t('admin.carrier_test')}
                </Button>
                {#if isTested}
                  <p class="w-full text-sm" role="status">
                    {#if test.isPending}
                      {$t('admin.carrier_test_running')}
                    {:else if test.data?.isSuccessful}
                      <span class="text-success">
                        {$t('admin.carrier_test_success', {
                          values: { seconds: Math.max(1, Math.round(test.data.durationMs / 1000)) },
                        })}
                      </span>
                    {:else if test.data}
                      <span class="text-danger">
                        {$t('admin.carrier_test_failed', { values: { error: test.data.error ?? '' } })}
                      </span>
                    {/if}
                  </p>
                {/if}
              </div>
            {:else}
              <Text size="small" color="muted">{$t('admin.carrier_agents_empty')}</Text>
            {/each}
          </section>
        {/if}

        <div class="flex flex-wrap gap-2">
          {#if getWebUrl(status.uiUrl)}
            <Button
              size="small"
              variant="outline"
              color="secondary"
              href={getWebUrl(status.uiUrl)}
              target="_blank"
              trailingIcon={mdiOpenInNew}
            >
              {$t('admin.carrier_open')}
            </Button>
          {/if}
          <Button
            size="small"
            variant="outline"
            color="secondary"
            disabled={rotate.isPending || !status.isReachable}
            onclick={() => rotate.mutate([])}
          >
            {$t('admin.carrier_rotate')}
          </Button>
          <Button size="small" variant="outline" color="danger" onclick={handleDisconnect}>
            {$t('admin.carrier_disconnect')}
          </Button>
        </div>
      {/if}
    </div>
  </CardBody>
</Card>
