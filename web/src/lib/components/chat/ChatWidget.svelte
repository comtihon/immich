<script lang="ts">
  import { clearChatMutation, getChatQuery, sendChatMessageMutation } from '#lib/queries/chat.query.ts';
  import { createMutation, createQuery } from '#lib/queries/client.ts';
  import { uploadAssetsStore } from '#lib/stores/upload.ts';
  import { ChatRole } from '@immich/sdk';
  import { Heading, IconButton, LoadingSpinner } from '@immich/ui';
  import { mdiChatProcessingOutline, mdiChevronDown, mdiDeleteSweepOutline, mdiSend } from '@mdi/js';
  import { tick } from 'svelte';
  import { t } from 'svelte-i18n';
  import ChatAction from './ChatAction.svelte';

  const maxLength = 4000;

  const query = createQuery(getChatQuery);
  const send = createMutation(sendChatMessageMutation);
  const clear = createMutation(clearChatMutation);
  const { isUploading } = uploadAssetsStore;

  let isOpen = $state(false);
  let text = $state('');
  let input: HTMLTextAreaElement | undefined = $state();
  let list: HTMLDivElement | undefined = $state();

  const chat = $derived(query.data);
  const messages = $derived(chat?.messages ?? []);
  const isBusy = $derived(!!chat?.isBusy || send.isPending);
  const canSend = $derived(text.trim().length > 0 && !isBusy);

  $effect(() => {
    if (list && (messages.length > 0 || isBusy)) {
      list.scrollTo({ top: list.scrollHeight });
    }
  });

  const open = async () => {
    isOpen = true;
    await tick();
    input?.focus();
  };

  const handleSend = () => {
    if (!canSend) {
      return;
    }

    const message = text.trim();
    text = '';
    send.mutate([{ chatMessageCreateDto: { text: message } }], {
      onError: () => (text ||= message),
    });
  };

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    handleSend();
  };

  const handleInputKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      handleSend();
    }
  };

  const handlePanelKey = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      isOpen = false;
    }
  };
</script>

{#if chat?.isAvailable}
  {#if isOpen}
    <div
      role="dialog"
      aria-label={$t('chat')}
      tabindex="-1"
      onkeydown={handlePanelKey}
      class="fixed inset-0 z-50 flex flex-col bg-light text-dark sm:inset-auto sm:inset-e-16 sm:bottom-6 sm:h-[min(38rem,80dvh)] sm:w-96 sm:rounded-2xl sm:border sm:border-subtle sm:shadow-xl"
    >
      <header class="flex items-center gap-1 border-b border-subtle py-2 ps-4 pe-2">
        <Heading size="tiny" tag="h2" class="flex-1">{$t('chat')}</Heading>
        <IconButton
          icon={mdiDeleteSweepOutline}
          aria-label={$t('chat_clear')}
          variant="ghost"
          color="secondary"
          shape="round"
          size="small"
          disabled={(messages.length === 0 && !isBusy) || clear.isPending}
          onclick={() => clear.mutate([])}
        />
        <IconButton
          icon={mdiChevronDown}
          aria-label={$t('chat_close')}
          variant="ghost"
          color="secondary"
          shape="round"
          size="small"
          onclick={() => (isOpen = false)}
        />
      </header>

      <div bind:this={list} role="log" aria-label={$t('chat')} class="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        {#if messages.length === 0}
          <p class="m-auto max-w-72 text-center text-sm immich-form-label">{$t('chat_intro')}</p>
        {/if}
        {#each messages as message (message.id)}
          {const isUser = $derived(message.role === ChatRole.User)}
          <div class="flex flex-col gap-2 {isUser ? 'items-end' : 'items-stretch'}">
            {#if message.isError}
              <p class="self-start rounded-2xl bg-subtle px-3 py-2 text-sm text-danger">{$t('chat_error')}</p>
            {:else if message.text}
              <p
                class="max-w-[90%] rounded-2xl px-3 py-2 text-sm wrap-anywhere whitespace-pre-wrap {isUser
                  ? 'bg-primary text-light'
                  : 'self-start bg-subtle'}"
              >
                {message.text}
              </p>
            {/if}
            {#each message.actions as action (action.id)}
              <ChatAction {action} />
            {/each}
          </div>
        {/each}
        {#if isBusy}
          <div class="self-start rounded-2xl bg-subtle px-3 py-2" role="status" aria-label={$t('chat_thinking')}>
            <LoadingSpinner size="small" />
          </div>
        {/if}
      </div>

      <form class="border-t border-subtle p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" onsubmit={handleSubmit}>
        <div class="flex items-end gap-2">
          <textarea
            bind:this={input}
            bind:value={text}
            onkeydown={handleInputKey}
            rows="2"
            maxlength={maxLength}
            aria-label={$t('chat_message')}
            placeholder={$t('chat_message')}
            class="immich-form-input flex-1 resize-none text-sm!"></textarea>
          <IconButton
            type="submit"
            icon={mdiSend}
            aria-label={$t('send_message')}
            shape="round"
            size="medium"
            disabled={!canSend}
          />
        </div>
        <p class="pt-2 text-xs immich-form-label">{$t('chat_disclaimer')}</p>
      </form>
    </div>
  {:else}
    <div class="fixed inset-e-16 z-50 {$isUploading ? 'bottom-24' : 'bottom-6'}">
      <IconButton
        icon={mdiChatProcessingOutline}
        aria-label={$t('chat_open')}
        shape="round"
        size="large"
        class="shadow-lg"
        onclick={open}
      />
    </div>
  {/if}
{/if}
