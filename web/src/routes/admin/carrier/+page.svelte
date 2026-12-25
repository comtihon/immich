<script lang="ts">
  import AdminPageLayout from '#lib/components/layouts/AdminPageLayout.svelte';
  import { getCarrierStatusQuery } from '#lib/queries/carrier-admin.query.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { CarrierConnectionState, CarrierExecutor } from '@immich/sdk';
  import { Container } from '@immich/ui';
  import type { PageData } from './$types';
  import CarrierConnection from './CarrierConnection.svelte';
  import CarrierSettings from './CarrierSettings.svelte';

  type Props = {
    data: PageData;
  };

  const { data }: Props = $props();

  const status = createPreloadedQuery(getCarrierStatusQuery);
  const config = createPreloadedQuery(getAdminConfigQuery);

  const isInUse = $derived(
    config.data.chat.enabled ||
      Object.values(config.data.carrier.jobs).some(({ executor }) => executor === CarrierExecutor.Carrier),
  );
</script>

<AdminPageLayout breadcrumbs={[{ title: data.meta.title }]}>
  <Container size="medium" center class="my-4 flex flex-col gap-8 pb-28">
    <CarrierConnection status={status.data} />

    {#if status.data.state === CarrierConnectionState.Connected || isInUse}
      <CarrierSettings status={status.data} />
    {/if}
  </Container>
</AdminPageLayout>
