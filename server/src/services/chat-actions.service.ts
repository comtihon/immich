import { BadRequestException, Injectable } from '@nestjs/common';
import z from 'zod';
import type { AlbumResponseDto } from 'src/dtos/album.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import type { ChatActionSummary } from 'src/dtos/chat.dto.js';
import { AlbumUserRole, ChatActionType, Permission } from 'src/enum.js';
import { AlbumService } from 'src/services/album.service.js';
import { BaseService } from 'src/services/base.service.js';
import { UserService } from 'src/services/user.service.js';

const ASSET_CHUNK_SIZE = 5000;
const SAMPLE_SIZE = 6;

const album = z.uuidv4();
const albumName = z.string().trim().min(1).max(200);
const description = z.string().trim().max(2000);
const role = z.enum([AlbumUserRole.Viewer, AlbumUserRole.Editor]);
const users = z.array(z.uuidv4()).min(1).max(50);

export const chatActionSchemas = {
  [ChatActionType.CreateAlbum]: z.strictObject({
    name: albumName,
    description: description.optional(),
    photos: z.array(z.string()).max(1000).default([]),
    shareWith: z.strictObject({ userIds: users, role: role.default(AlbumUserRole.Viewer) }).optional(),
  }),
  [ChatActionType.UpdateAlbum]: z
    .strictObject({ albumId: album, name: albumName.optional(), description: description.optional() })
    .refine((args) => args.name !== undefined || args.description !== undefined, 'Give a name or a description'),
  [ChatActionType.DeleteAlbum]: z.strictObject({ albumId: album }),
  [ChatActionType.MergeAlbums]: z
    .strictObject({
      sourceAlbumIds: z.array(album).min(1).max(20),
      targetAlbumId: album.optional(),
      newAlbumName: albumName.optional(),
    })
    .refine(
      (args) => (args.targetAlbumId === undefined) === (args.newAlbumName !== undefined),
      'Give either targetAlbumId or newAlbumName, not both',
    ),
  [ChatActionType.AddAssets]: z.strictObject({ albumId: album, photos: z.array(z.string()).min(1).max(1000) }),
  [ChatActionType.RemoveAssets]: z.strictObject({ albumId: album, photos: z.array(z.string()).min(1).max(1000) }),
  [ChatActionType.ShareAlbum]: z.strictObject({
    albumId: album,
    userIds: users,
    role: role.default(AlbumUserRole.Viewer),
  }),
  [ChatActionType.UnshareAlbum]: z.strictObject({ albumId: album, userIds: users }),
};

type Schemas = typeof chatActionSchemas;
export type ChatActionRequest = { [K in ChatActionType]: { type: K; args: z.infer<Schemas[K]> } }[ChatActionType];

const emptySummary: ChatActionSummary = {
  sourceAlbumNames: [],
  isNewAlbum: false,
  assetCount: 0,
  assetIds: [],
  userNames: [],
  gainsAccess: [],
  losesAccess: [],
  hasSharedLink: false,
};

const getLabel = ({ name, email }: { name: string | null; email: string }) => (name ? `${name} (${email})` : email);

const chunk = <T>(items: T[]) =>
  Array.from({ length: Math.ceil(items.length / ASSET_CHUNK_SIZE) }, (_, index) =>
    items.slice(index * ASSET_CHUNK_SIZE, (index + 1) * ASSET_CHUNK_SIZE),
  );

const sample = (assetIds: string[]) => ({ assetCount: assetIds.length, assetIds: assetIds.slice(0, SAMPLE_SIZE) });

@Injectable()
export class ChatActionsService extends BaseService {
  async describe(auth: AuthDto, { type, args }: ChatActionRequest): Promise<ChatActionSummary> {
    switch (type) {
      case ChatActionType.CreateAlbum: {
        const assetIds = await this.getAllowedAssets(auth, args.photos);
        const members = args.shareWith ? await this.getUserNames(auth, args.shareWith.userIds) : [];
        return {
          ...emptySummary,
          ...sample(assetIds),
          albumName: args.name,
          description: args.description,
          isNewAlbum: true,
          userNames: members,
          role: args.shareWith?.role,
        };
      }

      case ChatActionType.UpdateAlbum: {
        const album = await this.getAlbum(auth, args.albumId, Permission.AlbumUpdate);
        return {
          ...emptySummary,
          albumId: album.id,
          albumName: album.albumName,
          newName: args.name,
          description: args.description,
        };
      }

      case ChatActionType.DeleteAlbum: {
        const album = await this.getAlbum(auth, args.albumId, Permission.AlbumDelete);
        return {
          ...emptySummary,
          ...sample(await this.albumRepository.getAllAssetIds(album.id)),
          albumId: album.id,
          albumName: album.albumName,
          losesAccess: this.getOthers(auth, album),
          hasSharedLink: album.hasSharedLink,
        };
      }

      case ChatActionType.MergeAlbums: {
        return this.describeMerge(auth, args);
      }

      case ChatActionType.AddAssets: {
        const album = await this.getAlbum(auth, args.albumId, Permission.AlbumAssetCreate);
        const allowed = await this.getAllowedAssets(auth, args.photos);
        const present = await this.albumRepository.getAssetIds(album.id, allowed);
        const assetIds = allowed.filter((id) => !present.has(id));
        if (assetIds.length === 0) {
          throw new BadRequestException('The album already has all of these photos');
        }

        return {
          ...emptySummary,
          ...sample(assetIds),
          albumId: album.id,
          albumName: album.albumName,
          gainsAccess: this.getOthers(auth, album),
          hasSharedLink: album.hasSharedLink,
        };
      }

      case ChatActionType.RemoveAssets: {
        const album = await this.getAlbum(auth, args.albumId, Permission.AlbumAssetDelete);
        const present = await this.albumRepository.getAssetIds(album.id, this.getUuids(args.photos));
        if (present.size === 0) {
          throw new BadRequestException('The album has none of these photos');
        }

        return {
          ...emptySummary,
          ...sample(args.photos.filter((id) => present.has(id))),
          albumId: album.id,
          albumName: album.albumName,
          losesAccess: this.getOthers(auth, album),
        };
      }

      case ChatActionType.ShareAlbum: {
        const album = await this.getAlbum(auth, args.albumId, Permission.AlbumShare);
        const memberIds = new Set(album.albumUsers.map(({ user }) => user.id));
        const userIds = args.userIds.filter((id) => !memberIds.has(id));
        if (userIds.length === 0) {
          throw new BadRequestException('The album is already shared with these users');
        }

        return {
          ...emptySummary,
          ...sample(await this.albumRepository.getAllAssetIds(album.id)),
          albumId: album.id,
          albumName: album.albumName,
          userNames: await this.getUserNames(auth, userIds),
          role: args.role,
        };
      }

      case ChatActionType.UnshareAlbum: {
        const album = await this.getAlbum(auth, args.albumId, Permission.AlbumShare);
        const members = album.albumUsers.filter(({ user }) => args.userIds.includes(user.id));
        if (members.length !== args.userIds.length) {
          throw new BadRequestException('The album is not shared with all of these users');
        }

        if (members.some(({ role }) => role === AlbumUserRole.Owner)) {
          throw new BadRequestException('The owner of an album cannot be removed');
        }

        return {
          ...emptySummary,
          albumId: album.id,
          albumName: album.albumName,
          userNames: members.map(({ user }) => getLabel(user)),
        };
      }
    }
  }

  async execute(auth: AuthDto, { type, args }: ChatActionRequest): Promise<{ albumId?: string }> {
    const albumService = BaseService.create(AlbumService, this);
    switch (type) {
      case ChatActionType.CreateAlbum: {
        const album = await albumService.create(auth, {
          albumName: args.name,
          description: args.description,
          assetIds: args.photos,
          albumUsers: args.shareWith?.userIds.map((userId) => ({ userId, role: args.shareWith!.role })),
        });
        return { albumId: album.id };
      }

      case ChatActionType.UpdateAlbum: {
        await albumService.update(auth, args.albumId, { albumName: args.name, description: args.description });
        return { albumId: args.albumId };
      }

      case ChatActionType.DeleteAlbum: {
        await albumService.delete(auth, args.albumId);
        return {};
      }

      case ChatActionType.MergeAlbums: {
        return this.merge(auth, args);
      }

      case ChatActionType.AddAssets: {
        await albumService.addAssets(auth, args.albumId, { ids: args.photos });
        return { albumId: args.albumId };
      }

      case ChatActionType.RemoveAssets: {
        await albumService.removeAssets(auth, args.albumId, { ids: args.photos });
        return { albumId: args.albumId };
      }

      case ChatActionType.ShareAlbum: {
        const albumUsers = args.userIds.map((userId) => ({ userId, role: args.role }));
        await albumService.addUsers(auth, args.albumId, { albumUsers });
        return { albumId: args.albumId };
      }

      case ChatActionType.UnshareAlbum: {
        for (const userId of args.userIds) {
          await albumService.removeUser(auth, args.albumId, userId);
        }

        return { albumId: args.albumId };
      }
    }
  }

  private async describeMerge(
    auth: AuthDto,
    { sourceAlbumIds, targetAlbumId, newAlbumName }: z.infer<Schemas[ChatActionType.MergeAlbums]>,
  ): Promise<ChatActionSummary> {
    if (targetAlbumId && sourceAlbumIds.includes(targetAlbumId)) {
      throw new BadRequestException('An album cannot be merged into itself');
    }

    const target = targetAlbumId ? await this.getAlbum(auth, targetAlbumId, Permission.AlbumAssetCreate) : undefined;
    const targetUserIds = new Set([auth.user.id, ...(target?.albumUsers ?? []).map(({ user }) => user.id)]);
    const moved = new Set<string>();
    const losesAccess = new Map<string, string>();
    const sourceAlbumNames: string[] = [];
    let hasSharedLink = !!target?.hasSharedLink;
    for (const id of new Set(sourceAlbumIds)) {
      const source = await this.getAlbum(auth, id, Permission.AlbumDelete);
      sourceAlbumNames.push(source.albumName);
      hasSharedLink ||= source.hasSharedLink;
      for (const { user } of source.albumUsers) {
        if (!targetUserIds.has(user.id)) {
          losesAccess.set(user.id, getLabel(user));
        }
      }

      for (const assetId of await this.albumRepository.getAllAssetIds(id)) {
        moved.add(assetId);
      }
    }

    const present = target ? await this.albumRepository.getAssetIds(target.id, [...moved]) : new Set<string>();
    const added = [...moved].filter((id) => !present.has(id));
    return {
      ...emptySummary,
      ...sample(added),
      albumId: target?.id,
      albumName: target?.albumName ?? newAlbumName,
      isNewAlbum: !target,
      sourceAlbumNames,
      gainsAccess: target && added.length > 0 ? this.getOthers(auth, target) : [],
      losesAccess: losesAccess.values().toArray(),
      hasSharedLink,
    };
  }

  private async merge(
    auth: AuthDto,
    { sourceAlbumIds, targetAlbumId, newAlbumName }: z.infer<Schemas[ChatActionType.MergeAlbums]>,
  ) {
    const albumService = BaseService.create(AlbumService, this);
    const sources = [...new Set(sourceAlbumIds)];
    await this.requireAccess({ auth, permission: Permission.AlbumDelete, ids: sources });
    const target = targetAlbumId
      ? { id: targetAlbumId }
      : await albumService.create(auth, { albumName: newAlbumName! });
    const albumId = target.id;

    for (const sourceId of sources) {
      for (const ids of chunk(await this.albumRepository.getAllAssetIds(sourceId))) {
        await albumService.addAssets(auth, albumId, { ids });
      }
    }

    for (const sourceId of sources) {
      const assetIds = await this.albumRepository.getAllAssetIds(sourceId);
      const present = await this.albumRepository.getAssetIds(albumId, assetIds);
      const missing = assetIds.filter((id) => !present.has(id)).length;
      if (missing > 0) {
        throw new BadRequestException(
          `${missing} of ${assetIds.length} photos could not be added to the other album. No photo was removed, and albums that were not merged completely were kept.`,
        );
      }

      await albumService.delete(auth, sourceId);
    }

    return { albumId };
  }

  private async getAlbum(auth: AuthDto, id: string, permission: Permission): Promise<AlbumResponseDto> {
    await this.requireAccess({ auth, permission, ids: [id] });
    return BaseService.create(AlbumService, this).get(auth, id);
  }

  private getOthers(auth: AuthDto, { albumUsers }: AlbumResponseDto) {
    return albumUsers.filter(({ user }) => user.id !== auth.user.id).map(({ user }) => getLabel(user));
  }

  private getUuids(photos: string[]) {
    const result = z.array(z.uuidv4()).safeParse(photos);
    if (!result.success) {
      throw new BadRequestException('Give a resultId of a search in this answer, or the ids of photos');
    }

    return result.data;
  }

  private async getAllowedAssets(auth: AuthDto, photos: string[]) {
    const ids = this.getUuids(photos);
    const allowed = await this.checkAccess({ auth, permission: Permission.AssetShare, ids });
    if (allowed.size !== new Set(ids).size) {
      throw new BadRequestException('Some of these photos do not exist or cannot be shared by the user');
    }

    return [...allowed];
  }

  private async getUserNames(auth: AuthDto, userIds: string[]) {
    const visible = await BaseService.create(UserService, this).search(auth);
    return userIds.map((id) => {
      const user = visible.find((user) => user.id === id);
      if (!user || id === auth.user.id) {
        throw new BadRequestException(`There is no other user with the id ${id}`);
      }

      return getLabel(user);
    });
  }
}
