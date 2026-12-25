<script lang="ts">
  import { confirmChatActionMutation, declineChatActionMutation } from '#lib/queries/chat.query.ts';
  import { createMutation } from '#lib/queries/client.ts';
  import { Route } from '#lib/route.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { describeChatAction } from '#lib/utils/chat.ts';
  import { AssetMediaSize, ChatActionStatus, ChatActionType, type ChatActionDto } from '@immich/sdk';
  import { Button, Icon, Link, Text } from '@immich/ui';
  import { mdiAlertCircleOutline, mdiCancel, mdiCheckCircleOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  type Props = {
    action: ChatActionDto;
  };

  const { action }: Props = $props();

  const confirm = createMutation(confirmChatActionMutation);
  const decline = createMutation(declineChatActionMutation);

  const { title, details } = $derived(describeChatAction($t, action));
  const isRunning = $derived(confirm.isPending || action.status === ChatActionStatus.Running);
  const hiddenCount = $derived(action.summary.assetCount - action.summary.assetIds.length);
  const isDestructive = $derived(
    [
      ChatActionType.DeleteAlbum,
      ChatActionType.MergeAlbums,
      ChatActionType.RemoveAssets,
      ChatActionType.UnshareAlbum,
    ].includes(action.type),
  );
</script>

<section class="flex flex-col gap-2 rounded-xl border border-primary/30 bg-light p-3 text-sm" aria-label={title}>
  {#if action.isOutdated && action.status === ChatActionStatus.Pending}
    <p class="text-warning" role="alert">{$t('chat_action_changed')}</p>
  {/if}

  <Text fontWeight="medium" class="wrap-anywhere">{title}</Text>
  {#each details as detail, index (index)}
    <p class="wrap-anywhere">{detail}</p>
  {/each}

  {#if action.summary.assetIds.length > 0}
    <div class="flex items-center gap-1">
      {#each action.summary.assetIds as id (id)}
        <img
          src={getAssetMediaUrl({ id, size: AssetMediaSize.Thumbnail })}
          alt=""
          class="size-10 rounded-md bg-subtle object-cover"
          loading="lazy"
        />
      {/each}
      {#if hiddenCount > 0}
        <span class="ps-1 text-xs">+{hiddenCount}</span>
      {/if}
    </div>
  {/if}

  {#if action.status === ChatActionStatus.Pending || isRunning}
    <div class="flex justify-end gap-2">
      <Button
        size="small"
        variant="ghost"
        color="secondary"
        disabled={isRunning || decline.isPending}
        onclick={() => decline.mutate([{ id: action.id }])}
      >
        {$t('decline')}
      </Button>
      <Button
        size="small"
        color={isDestructive ? 'danger' : 'primary'}
        disabled={isRunning || decline.isPending}
        loading={isRunning}
        onclick={() => confirm.mutate([{ id: action.id }])}
      >
        {$t('confirm')}
      </Button>
    </div>
  {:else if action.status === ChatActionStatus.Done}
    <div class="flex items-center gap-1 text-success">
      <Icon icon={mdiCheckCircleOutline} size="1.25em" aria-hidden />
      <span>{$t('chat_action_done')}</span>
      {#if action.summary.albumId}
        <Link href={Route.viewAlbum({ id: action.summary.albumId })} class="ms-auto">{$t('view_album')}</Link>
      {/if}
    </div>
  {:else if action.status === ChatActionStatus.Failed}
    <div class="flex items-start gap-1 text-danger">
      <Icon icon={mdiAlertCircleOutline} size="1.25em" class="shrink-0" aria-hidden />
      <span class="wrap-anywhere">{$t('chat_action_failed', { values: { error: action.error ?? '' } })}</span>
    </div>
  {:else}
    <div class="flex items-center gap-1 immich-form-label">
      <Icon icon={mdiCancel} size="1.25em" aria-hidden />
      <span>{$t('chat_action_declined')}</span>
    </div>
  {/if}
</section>
