import { asMutation, queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import {
  clearChat,
  confirmChatAction,
  declineChatAction,
  getChat,
  sendChatMessage,
  type ChatResponseDto,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

const busyInterval = 3000;
const availableInterval = 60_000;
const unavailableInterval = 300_000;

const getInterval = (chat?: ChatResponseDto) => {
  if (chat?.isBusy) {
    return busyInterval;
  }

  return chat?.isAvailable ? availableInterval : unavailableInterval;
};

export const getChatQuery = () =>
  queryOptions({
    queryKey: QueryKeys.chat(),
    queryFn: ({ signal }) => getChat({ signal }),
    refetchInterval: ({ state }) => getInterval(state.data),
  });

const onSuccess = async (chat: ChatResponseDto) => {
  await queryClient.cancelQueries({ queryKey: QueryKeys.chat() });
  queryClient.setQueryData(getChatQuery().queryKey, chat);
};

const onError = () => queryClient.invalidateQueries({ queryKey: QueryKeys.chat() });

export const sendChatMessageMutation = () =>
  asMutation(sendChatMessage, {
    onSuccess,
    onError,
    meta: { error: { toast: 'errors.unable_to_send_message' } },
  });

export const clearChatMutation = () => asMutation(clearChat, { onSuccess });

export const confirmChatActionMutation = () =>
  asMutation(confirmChatAction, {
    onSuccess,
    onError,
    meta: { error: { toast: 'errors.unable_to_change_chat_action' } },
  });

export const declineChatActionMutation = () =>
  asMutation(declineChatAction, {
    onSuccess,
    onError,
    meta: { error: { toast: 'errors.unable_to_change_chat_action' } },
  });
