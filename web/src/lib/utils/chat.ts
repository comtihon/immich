import { AlbumUserRole, ChatActionType, type ChatActionDto } from '@immich/sdk';
import type { MessageFormatter } from 'svelte-i18n';

const invisibleCharacters = /[\p{Cc}\p{Cf}]+/gu;

const toPlainName = (name = '') => name.replaceAll(invisibleCharacters, ' ').trim();

const toList = (names: string[]) => names.map((name) => toPlainName(name)).join(', ');

const getTitle = ($t: MessageFormatter, { type, summary }: ChatActionDto) => {
  const { assetCount: count, isNewAlbum } = summary;
  const album = toPlainName(summary.albumName);
  switch (type) {
    case ChatActionType.CreateAlbum: {
      return count > 0
        ? $t('chat_action_create_album_with_assets', { values: { album, count } })
        : $t('chat_action_create_album', { values: { album } });
    }
    case ChatActionType.UpdateAlbum: {
      return summary.newName === undefined
        ? $t('chat_action_update_album', { values: { album } })
        : $t('chat_action_rename_album', { values: { album, name: toPlainName(summary.newName) } });
    }
    case ChatActionType.DeleteAlbum: {
      return $t('chat_action_delete_album', { values: { album } });
    }
    case ChatActionType.MergeAlbums: {
      const albums = summary.sourceAlbumNames.map((name) => `“${toPlainName(name)}”`).join(', ');
      return $t(isNewAlbum ? 'chat_action_merge_albums_new' : 'chat_action_merge_albums', {
        values: { albums, album },
      });
    }
    case ChatActionType.AddAssets: {
      return $t('chat_action_add_assets', { values: { album, count } });
    }
    case ChatActionType.RemoveAssets: {
      return $t('chat_action_remove_assets', { values: { album, count } });
    }
    case ChatActionType.ShareAlbum: {
      return $t('chat_action_share_album', { values: { album, count } });
    }
    case ChatActionType.UnshareAlbum: {
      return $t('chat_action_unshare_album', { values: { album, names: toList(summary.userNames) } });
    }
  }
};

export const describeChatAction = ($t: MessageFormatter, action: ChatActionDto) => {
  const { type, summary } = action;
  const details: string[] = [];

  if (summary.description !== undefined) {
    details.push($t('chat_action_new_description', { values: { description: toPlainName(summary.description) } }));
  }

  if (type === ChatActionType.MergeAlbums) {
    details.push($t('chat_action_merge_albums_details', { values: { count: summary.assetCount } }));
  }

  if (summary.role && summary.userNames.length > 0) {
    const key =
      summary.role === AlbumUserRole.Editor ? 'chat_action_share_with_editor' : 'chat_action_share_with_viewer';
    details.push($t(key, { values: { names: toList(summary.userNames) } }));
  }

  if (summary.gainsAccess.length > 0) {
    details.push($t('chat_action_gains_access', { values: { names: toList(summary.gainsAccess) } }));
  }

  if (summary.losesAccess.length > 0) {
    details.push($t('chat_action_loses_access', { values: { names: toList(summary.losesAccess) } }));
  }

  if (summary.hasSharedLink) {
    details.push($t('chat_action_shared_link'));
  }

  if ([ChatActionType.DeleteAlbum, ChatActionType.RemoveAssets, ChatActionType.MergeAlbums].includes(type)) {
    details.push($t('chat_action_keeps_assets'));
  }

  return { title: getTitle($t, action), details };
};
