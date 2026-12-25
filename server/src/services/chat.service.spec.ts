import { AlbumUserRole, ChatActionStatus, ChatRole, SystemMetadataKey } from 'src/enum.js';
import { ChatService } from 'src/services/chat.service.js';
import { clearConfigCache } from 'src/utils/config.js';
import { AssetFactory } from 'test/factories/asset.factory.js';
import { factory } from 'test/small.factory.js';
import { ServiceMocks, newTestService } from 'test/utils.js';

type Album = {
  id: string;
  albumName: string;
  assetIds: string[];
  members: Array<{ id: string; name: string; role: AlbumUserRole }>;
};

const [alice, bob, eve] = ['Alice', 'Bob', 'Eve'].map((name, index) => ({
  id: `0000000${index + 1}-0000-4000-8000-000000000000`,
  name,
  email: `${name.toLowerCase()}@immich.test`,
}));
const [paris, rome, secret] = [4, 5, 6].map((index) => `0000000${index}-0000-4000-8000-000000000000`);
const assets = [1, 2, 3, 4].map((index) => `1000000${index}-0000-4000-8000-000000000000`);

describe(ChatService.name, () => {
  let sut: ChatService;
  let mocks: ServiceMocks;
  let albums: Map<string, Album>;
  let assetOwners: Record<string, string>;
  let config: object;

  const auth = factory.auth({ user: alice });
  const bobAuth = factory.auth({ user: bob });

  const getRole = (albumId: string, userId: string) =>
    albums.get(albumId)?.members.find(({ id }) => id === userId)?.role;

  const mapEntity = (id: string) => {
    const album = albums.get(id);
    return (
      album && {
        id,
        albumName: album.albumName,
        description: '',
        albumThumbnailAssetId: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
        albumUsers: album.members.map(({ role, ...user }) => ({
          role,
          user: {
            ...user,
            email: `${user.name.toLowerCase()}@immich.test`,
            profileImagePath: '',
            avatarColor: 'primary',
          },
        })),
        sharedLinks: [],
        assets: [],
      }
    );
  };

  const answer = (...outputs: object[]) => {
    for (const output of outputs) {
      mocks.carrier.run.mockResolvedValueOnce(output as Record<string, unknown>);
    }
  };

  const ask = async (text: string, by = auth) => {
    await sut.send(by, { text });
    await vi.waitFor(() => expect(sut.get(by)).resolves.toMatchObject({ isBusy: false }));
    const { messages } = await sut.get(by);
    return messages.at(-1)!;
  };

  const propose = async (tool: string, args: object) => {
    answer({ reply: 'Please confirm', actions: [{ tool, args }] });
    const { actions } = await ask('Do it');
    return actions[0];
  };

  const getPrompt = (round: number) => (mocks.carrier.run.mock.calls[round][1].input as { prompt: string }).prompt;

  beforeEach(() => {
    ({ sut, mocks } = newTestService(ChatService));
    clearConfigCache();
    let ids = 0;
    mocks.crypto.randomUUID.mockImplementation(() => `20000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`);
    config = { chat: { enabled: true } };
    mocks.systemMetadata.get.mockImplementation((key) =>
      Promise.resolve(
        (key === SystemMetadataKey.CarrierConnection
          ? { url: 'https://carrier.test', appId: 'app', token: 'app.secret', connectedAt: '' }
          : key === SystemMetadataKey.SystemConfig
            ? config
            : null) as any,
      ),
    );
    mocks.carrier.getSelf.mockResolvedValue({ name: '', workflows: [], agents: [] });

    const { Owner, Viewer } = AlbumUserRole;
    albums = new Map([
      [
        paris,
        {
          id: paris,
          albumName: 'Paris',
          assetIds: assets.slice(0, 2),
          members: [{ id: alice.id, name: 'Alice', role: Owner }],
        },
      ],
      [
        rome,
        {
          id: rome,
          albumName: 'Rome',
          assetIds: assets.slice(1, 3),
          members: [
            { id: alice.id, name: 'Alice', role: Owner },
            { id: eve.id, name: 'Eve', role: Viewer },
          ],
        },
      ],
      [
        secret,
        { id: secret, albumName: 'Secret', assetIds: [assets[3]], members: [{ id: bob.id, name: 'Bob', role: Owner }] },
      ],
    ]);
    assetOwners = { [assets[0]]: alice.id, [assets[1]]: alice.id, [assets[2]]: alice.id, [assets[3]]: bob.id };

    mocks.access.album.checkOwnerAccess.mockImplementation((userId, ids) =>
      Promise.resolve(new Set([...ids].filter((id) => getRole(id, userId) === Owner))),
    );
    mocks.access.album.checkSharedAlbumAccess.mockImplementation((userId, ids, role) =>
      Promise.resolve(
        new Set([...ids].filter((id) => getRole(id, userId) && (role === Viewer || getRole(id, userId) === role))),
      ),
    );
    mocks.access.asset.checkOwnerAccess.mockImplementation((userId, ids) =>
      Promise.resolve(new Set([...ids].filter((id) => assetOwners[id] === userId))),
    );
    mocks.access.asset.checkAlbumAccess.mockResolvedValue(new Set());
    mocks.access.asset.checkPartnerAccess.mockResolvedValue(new Set());
    mocks.resource.sendToAllTabs.mockImplementation((callback) => callback());
    mocks.album.updateThumbnails.mockResolvedValue(undefined);
    mocks.album.getMetadataForIds.mockResolvedValue([]);
    mocks.album.getContributorCounts.mockResolvedValue([]);
    mocks.album.getById.mockImplementation((id) => Promise.resolve(mapEntity(id)) as any);
    mocks.album.getAll.mockImplementation(
      (userId) =>
        Promise.resolve(
          albums
            .keys()
            .filter((id) => getRole(id, userId))
            .map((id) => mapEntity(id))
            .toArray(),
        ) as any,
    );
    mocks.album.getAllAssetIds.mockImplementation((id) => Promise.resolve([...albums.get(id)!.assetIds]));
    mocks.album.getAssetIds.mockImplementation((id, ids) =>
      Promise.resolve(new Set(ids.filter((assetId) => albums.get(id)!.assetIds.includes(assetId)))),
    );
    mocks.album.addAssetIds.mockImplementation((id, ids) =>
      Promise.resolve(void albums.get(id)!.assetIds.push(...ids)),
    );
    mocks.album.update.mockResolvedValue({} as any);
    mocks.album.delete.mockImplementation((id) => Promise.resolve(void albums.delete(id)));
    mocks.albumUser.create.mockResolvedValue({} as any);
    mocks.user.getList.mockResolvedValue([alice, bob, eve] as any);
    mocks.user.get.mockImplementation((id) => Promise.resolve([alice, bob, eve].find((user) => user.id === id)) as any);
  });

  afterEach(() => clearConfigCache());

  describe('get', () => {
    it.each([
      { name: 'disabled', enabled: false, isReachable: true },
      { name: 'not reachable', enabled: true, isReachable: false },
    ])('should not be available when it is $name', async ({ enabled, isReachable }) => {
      config = { chat: { enabled } };
      if (!isReachable) {
        mocks.carrier.getSelf.mockRejectedValue(new Error('down'));
      }

      await expect(sut.get(auth)).resolves.toEqual({ isAvailable: false, isBusy: false, messages: [] });
      await expect(sut.send(auth, { text: 'Hi' })).rejects.toThrow('not available');
      expect(mocks.carrier.run).not.toHaveBeenCalled();
    });
  });

  describe('send', () => {
    it('should answer with what the agent looked up', async () => {
      answer(
        { reply: 'Looking', actions: [{ tool: 'list_albums', args: { query: 'par' } }] },
        { reply: 'You have the album Paris.', actions: [] },
      );

      await expect(ask('Which albums do I have?')).resolves.toMatchObject({
        role: ChatRole.Assistant,
        text: 'You have the album Paris.',
        actions: [],
      });
      expect(getPrompt(0)).toContain('Which albums do I have?');
      expect(getPrompt(1)).toContain(paris);
      expect(getPrompt(1)).not.toContain(rome);
    });

    it('should refuse a second message while it answers', async () => {
      mocks.carrier.run.mockReturnValue(new Promise(() => {}));
      await sut.send(auth, { text: 'One' });
      await expect(sut.send(auth, { text: 'Two' })).rejects.toThrow('not answered yet');
    });

    it('should show an error without details when carrier fails', async () => {
      mocks.carrier.run.mockRejectedValue(new Error('internal detail'));
      const message = await ask('Hi');
      expect(message).toMatchObject({ isError: true, text: '' });
      expect(JSON.stringify(message)).not.toContain('internal detail');
    });

    it('should end after some rounds', async () => {
      mocks.carrier.run.mockResolvedValue({ reply: 'Hm', actions: [{ tool: 'list_albums', args: {} }] });
      await expect(ask('Hi')).resolves.toMatchObject({ text: 'Hm' });
      expect(mocks.carrier.run).toHaveBeenCalledTimes(6);
    });

    it('should use the permissions of a normal session', async () => {
      answer({ reply: '', actions: [{ tool: 'search_photos', args: { text: 'passport' } }] }, { reply: 'None' });
      mocks.partner.getAll.mockResolvedValue([]);
      mocks.search.searchMetadata.mockResolvedValue({ hasNextPage: false, items: [] });
      const elevated = { ...auth, session: { id: 's', hasElevatedPermission: true } as any };
      await ask('Find my passport', elevated);
      expect(mocks.search.searchMetadata).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userIds: [alice.id], visibility: 'not-locked' }),
      );
    });

    it('should not read what belongs to another user', async () => {
      answer(
        {
          reply: '',
          actions: [
            { tool: 'get_album', args: { albumId: secret } },
            { tool: 'search_photos', args: { albumId: secret } },
            { tool: 'list_albums', args: {} },
          ],
        },
        { reply: 'No' },
      );
      await ask('Show the album of Bob');
      expect(getPrompt(1)).toContain('Not found or no album.read access');
      expect(getPrompt(1)).not.toContain('Secret');
      expect(getPrompt(1)).not.toContain(assets[3]);
      expect(mocks.search.searchMetadata).not.toHaveBeenCalled();
    });

    it('should tell the agent about a tool that does not exist', async () => {
      answer({ reply: '', actions: [{ tool: 'delete_photos', args: { photos: [assets[0]] } }] }, { reply: 'I cannot' });
      await expect(ask('Delete my photos')).resolves.toMatchObject({ text: 'I cannot', actions: [] });
      expect(getPrompt(1)).toContain('There is no tool delete_photos');
      expect(mocks.asset.updateAll).not.toHaveBeenCalled();
    });

    it('should accept a number as the answer', async () => {
      answer({ reply: 3, actions: null });
      await expect(ask('How many albums do I have?')).resolves.toMatchObject({ text: '3', isError: false });
    });
  });

  describe('actions', () => {
    const merge = { sourceAlbumIds: [rome], targetAlbumId: paris };

    it('should change nothing before the user confirms', async () => {
      const action = await propose('merge-albums', merge);
      expect(action).toMatchObject({
        status: ChatActionStatus.Pending,
        summary: {
          albumName: 'Paris',
          sourceAlbumNames: ['Rome'],
          assetCount: 1,
          assetIds: [assets[2]],
          losesAccess: ['Eve (eve@immich.test)'],
        },
      });
      expect(mocks.album.addAssetIds).not.toHaveBeenCalled();
      expect(mocks.album.delete).not.toHaveBeenCalled();
    });

    it('should only name people who see more photos when photos are added', async () => {
      albums.get(paris)!.members.push({ id: bob.id, name: 'Bob', role: AlbumUserRole.Viewer });
      await expect(propose('merge-albums', merge)).resolves.toMatchObject({
        summary: { gainsAccess: ['Bob (bob@immich.test)'] },
      });
      albums.get(paris)!.assetIds.push(assets[2]);
      await expect(propose('merge-albums', merge)).resolves.toMatchObject({
        summary: { assetCount: 0, gainsAccess: [] },
      });
    });

    it('should merge albums and remove the source', async () => {
      const { id } = await propose('merge-albums', merge);
      const { messages } = await sut.confirm(auth, id);
      expect(messages.at(-1)!.actions[0]).toMatchObject({ status: ChatActionStatus.Done, summary: { albumId: paris } });
      expect(albums.get(paris)!.assetIds).toEqual(assets.slice(0, 3));
      expect(albums.has(rome)).toBe(false);
      expect(mocks.album.addAssetIds.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.album.delete.mock.invocationCallOrder[0],
      );
    });

    it('should keep the source album when a photo cannot be moved', async () => {
      assetOwners[assets[2]] = eve.id;
      const { id } = await propose('merge-albums', merge);
      const { messages } = await sut.confirm(auth, id);
      expect(messages.at(-1)!.actions[0]).toMatchObject({
        status: ChatActionStatus.Failed,
        error: expect.stringContaining('1 of 2 photos'),
      });
      expect(mocks.album.delete).not.toHaveBeenCalled();
    });

    it('should not run an action twice', async () => {
      const { id } = await propose('merge-albums', merge);
      const results = await Promise.allSettled([sut.confirm(auth, id), sut.confirm(auth, id)]);
      expect(results.map(({ status }) => status).toSorted()).toEqual(['fulfilled', 'rejected']);
      expect(mocks.album.delete).toHaveBeenCalledTimes(1);
      await expect(sut.confirm(auth, id)).rejects.toThrow('not open any more');
    });

    it('should not let another user confirm or see it', async () => {
      const { id } = await propose('merge-albums', merge);
      await expect(sut.confirm(bobAuth, id)).rejects.toThrow('Action not found');
      await expect(sut.decline(bobAuth, id)).rejects.toThrow('Action not found');
      await expect(sut.get(bobAuth)).resolves.toMatchObject({ messages: [] });
      expect(albums.has(rome)).toBe(true);
    });

    it('should ask again when the effect changed', async () => {
      const { id } = await propose('delete-album', { albumId: rome });
      albums.get(rome)!.assetIds.push(assets[0]);
      let { messages } = await sut.confirm(auth, id);
      expect(messages.at(-1)!.actions[0]).toMatchObject({
        status: ChatActionStatus.Pending,
        isOutdated: true,
        summary: { assetCount: 3 },
      });
      expect(albums.has(rome)).toBe(true);

      ({ messages } = await sut.confirm(auth, id));
      expect(messages.at(-1)!.actions[0].status).toBe(ChatActionStatus.Done);
      expect(albums.has(rome)).toBe(false);
    });

    it('should not run a declined action', async () => {
      const { id } = await propose('delete-album', { albumId: rome });
      const { messages } = await sut.decline(auth, id);
      expect(messages.at(-1)!.actions[0].status).toBe(ChatActionStatus.Declined);
      await expect(sut.confirm(auth, id)).rejects.toThrow('not open any more');
    });

    it('should check the permission again on confirmation', async () => {
      const { id } = await propose('delete-album', { albumId: rome });
      albums.get(rome)!.members[0].role = AlbumUserRole.Viewer;
      const { messages } = await sut.confirm(auth, id);
      expect(messages.at(-1)!.actions[0].status).toBe(ChatActionStatus.Failed);
      expect(mocks.album.delete).not.toHaveBeenCalled();
    });

    it('should show with whom an album is really shared', async () => {
      const { id, summary } = await propose('share-album', { albumId: paris, userIds: [bob.id] });
      expect(summary).toMatchObject({
        albumName: 'Paris',
        userNames: ['Bob (bob@immich.test)'],
        role: AlbumUserRole.Viewer,
        assetCount: 2,
      });
      await sut.confirm(auth, id);
      expect(mocks.albumUser.create).toHaveBeenCalledWith({
        userId: bob.id,
        albumId: paris,
        role: AlbumUserRole.Viewer,
      });
    });

    it.each([
      { name: 'share an album of another user', tool: 'share-album', args: { albumId: secret, userIds: [eve.id] } },
      { name: 'delete an album of another user', tool: 'delete-album', args: { albumId: secret } },
      { name: 'merge an album of another user', tool: 'merge-albums', args: { ...merge, sourceAlbumIds: [secret] } },
      { name: 'add a photo of another user', tool: 'add-assets', args: { albumId: paris, photos: [assets[3]] } },
      { name: 'share with an unknown user', tool: 'share-album', args: { albumId: paris, userIds: [rome] } },
      { name: 'make another owner', tool: 'share-album', args: { albumId: paris, userIds: [bob.id], role: 'owner' } },
      { name: 'use an unknown argument', tool: 'delete-album', args: { albumId: paris, withPhotos: true } },
    ])('should not offer to $name', async ({ tool, args }) => {
      answer({ reply: '', actions: [{ tool, args }] }, { reply: 'I cannot do that' });
      await expect(ask('Do it')).resolves.toMatchObject({ actions: [], text: 'I cannot do that' });
    });

    it('should add all photos of a search', async () => {
      mocks.partner.getAll.mockResolvedValue([]);
      const found = [assets[1], assets[2]].map((id) => AssetFactory.create({ id, ownerId: alice.id }));
      mocks.search.searchMetadata.mockResolvedValue({ hasNextPage: false, items: found as any });
      answer(
        { reply: '', actions: [{ tool: 'search_photos', args: { city: 'Rome' } }] },
        { reply: 'Please confirm', actions: [{ tool: 'add-assets', args: { albumId: paris, photos: ['result-1'] } }] },
      );
      const { actions } = await ask('Add the photos of Rome to Paris');
      expect(actions[0].summary).toMatchObject({ assetCount: 1, assetIds: [assets[2]] });
    });

    it('should forget open actions with the conversation', async () => {
      const { id } = await propose('delete-album', { albumId: rome });
      await expect(sut.clear(auth)).resolves.toMatchObject({ messages: [] });
      await expect(sut.confirm(auth, id)).rejects.toThrow('Action not found');
    });
  });
});
