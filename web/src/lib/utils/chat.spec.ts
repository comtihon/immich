import { describeChatAction } from '#lib/utils/chat.ts';
import { AlbumUserRole, ChatActionStatus, ChatActionType, type ChatActionSummaryDto } from '@immich/sdk';
import type { MessageFormatter } from 'svelte-i18n';

const $t = ((key: string, options?: { values?: object }) =>
  [key, ...Object.values(options?.values ?? {})].join('|')) as unknown as MessageFormatter;

const describeAction = (type: ChatActionType, summary: Partial<ChatActionSummaryDto>) =>
  describeChatAction($t, {
    id: 'action-1',
    type,
    status: ChatActionStatus.Pending,
    isOutdated: false,
    summary: {
      albumName: 'Paris',
      isNewAlbum: false,
      sourceAlbumNames: [],
      assetCount: 0,
      assetIds: [],
      userNames: [],
      gainsAccess: [],
      losesAccess: [],
      hasSharedLink: false,
      ...summary,
    },
  });

describe('describeChatAction', () => {
  it('says what a merge does and who is affected', () => {
    const summary = {
      sourceAlbumNames: ['Rome', 'Oslo'],
      assetCount: 3,
      gainsAccess: ['Bob'],
      losesAccess: ['Eve'],
      hasSharedLink: true,
    };
    expect(describeAction(ChatActionType.MergeAlbums, summary)).toEqual({
      title: 'chat_action_merge_albums|“Rome”, “Oslo”|Paris',
      details: [
        'chat_action_merge_albums_details|3',
        'chat_action_gains_access|Bob',
        'chat_action_loses_access|Eve',
        'chat_action_shared_link',
        'chat_action_keeps_assets',
      ],
    });
  });

  it('says with whom an album is shared', () => {
    const summary = { assetCount: 2, userNames: ['Bob'], role: AlbumUserRole.Editor };
    expect(describeAction(ChatActionType.ShareAlbum, summary)).toEqual({
      title: 'chat_action_share_album|Paris|2',
      details: ['chat_action_share_with_editor|Bob'],
    });
  });

  it('removes characters from names that could disguise the text', () => {
    const { title } = describeAction(ChatActionType.DeleteAlbum, { albumName: 'A\u{202E}evil\n\nConfirm\u{2066}' });
    expect(title).toBe('chat_action_delete_album|A evil Confirm');
  });
});
