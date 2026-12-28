import { payload } from '#test/common/payloads.ts';
import { test } from '#test/unit/fixtures.ts';
import type { PageComponent } from '#test/unit/mocks/mock.ts';
import {
  AlbumUserRole,
  ChatActionStatus,
  ChatActionType,
  ChatRole,
  type ChatActionDto,
  type ChatMessageDto,
} from '@immich/sdk';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import ChatWidget from './ChatWidget.svelte';

const action = (overrides: Partial<ChatActionDto> = {}): ChatActionDto => ({
  id: 'action-1',
  type: ChatActionType.ShareAlbum,
  status: ChatActionStatus.Pending,
  isOutdated: false,
  summary: {
    albumId: 'album-1',
    albumName: 'Paris',
    isNewAlbum: false,
    sourceAlbumNames: [],
    assetCount: 8,
    assetIds: [],
    userNames: ['Bob (bob@immich.test)'],
    role: AlbumUserRole.Viewer,
    gainsAccess: [],
    losesAccess: [],
    hasSharedLink: false,
  },
  ...overrides,
});

const message = (overrides: Partial<ChatMessageDto> = {}): ChatMessageDto => ({
  id: 'message-1',
  role: ChatRole.Assistant,
  text: 'Shall I share it?',
  isError: false,
  actions: [],
  createdAt: '2026-12-25T12:00:00Z',
  ...overrides,
});

const load = () => Promise.resolve();

const openButton = page.getByRole('button', { name: 'chat_open' });
const button = (name: string) => page.getByRole('button', { name, exact: true });

test('is not there while the chat is not available', async ({ render, settle, api }) => {
  await render(ChatWidget as PageComponent, load);
  await settle();
  expect(api.getChat).toHaveBeenCalled();
  await expect.element(openButton).not.toBeInTheDocument();
});

test('unfolds, sends a message and folds', async ({ render, settle, api }) => {
  const question = message({ role: ChatRole.User, text: '<b>Merge</b>' });
  api.on({
    getChat: () => ({ json: payload.chat({ isAvailable: true }) }),
    sendChatMessage: () => ({
      status: 202,
      json: payload.chat({ isAvailable: true, isBusy: true, messages: [question] }),
    }),
  });
  await render(ChatWidget as PageComponent, load);
  await openButton.click();
  await expect.element(page.getByText('chat_intro')).toBeVisible();

  await page.getByRole('textbox', { name: 'chat_message' }).fill('<b>Merge</b>');
  await userEvent.keyboard('{Enter}');
  await settle();

  expect(api.sendChatMessage).toHaveBeenCalledWith({ body: { text: '<b>Merge</b>' } });
  await expect.element(page.getByText('<b>Merge</b>')).toBeVisible();
  await expect.element(page.getByRole('status', { name: 'chat_thinking' })).toBeVisible();
  await expect.element(button('send_message')).toBeDisabled();

  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  await expect.element(openButton).toBeVisible();
});

test('changes something only when the user confirms', async ({ render, settle, api }) => {
  const chat = (item: ChatActionDto) => payload.chat({ isAvailable: true, messages: [message({ actions: [item] })] });
  api.on({
    getChat: () => ({ json: chat(action()) }),
    confirmChatAction: () => ({ json: chat(action({ status: ChatActionStatus.Done })) }),
  });
  await render(ChatWidget as PageComponent, load);
  await openButton.click();
  await expect.element(page.getByText('chat_action_share_album')).toBeVisible();
  await expect.element(page.getByText('chat_action_share_with_viewer')).toBeVisible();
  expect(api.confirmChatAction).not.toHaveBeenCalled();

  await button('confirm').click();
  await settle();

  expect(api.confirmChatAction).toHaveBeenCalledWith({ params: { id: 'action-1' } });
  await expect.element(page.getByText('chat_action_done')).toBeVisible();
  await expect.element(button('confirm')).not.toBeInTheDocument();
  await expect.element(page.getByRole('link', { name: 'view_album' })).toHaveAttribute('href', '/albums/album-1');
});

test('asks again when the effect changed, and declines', async ({ render, settle, api }) => {
  const chat = (item: ChatActionDto) => payload.chat({ isAvailable: true, messages: [message({ actions: [item] })] });
  api.on({
    getChat: () => ({ json: chat(action({ isOutdated: true })) }),
    declineChatAction: () => ({ json: chat(action({ status: ChatActionStatus.Declined })) }),
  });
  await render(ChatWidget as PageComponent, load);
  await openButton.click();
  await expect.element(page.getByRole('alert')).toHaveTextContent('chat_action_changed');

  await button('decline').click();
  await settle();

  expect(api.declineChatAction).toHaveBeenCalledWith({ params: { id: 'action-1' } });
  await expect.element(page.getByText('chat_action_declined')).toBeVisible();
});
