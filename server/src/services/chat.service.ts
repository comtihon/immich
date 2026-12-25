import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isEqual } from 'lodash-es';
import z from 'zod';
import type { AssetResponseDto } from 'src/dtos/asset-response.dto.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { ChatMessageCreateDto, ChatResponseDto, type ChatAction, type ChatMessage } from 'src/dtos/chat.dto.js';
import { MetadataSearchDto, SmartSearchDto } from 'src/dtos/search.dto.js';
import { AssetType, ChatActionStatus, ChatActionType, ChatRole } from 'src/enum.js';
import { Resource } from 'src/resource-paths.js';
import { AlbumService } from 'src/services/album.service.js';
import { BaseService } from 'src/services/base.service.js';
import { CarrierService } from 'src/services/carrier.service.js';
import { ChatActionsService, chatActionSchemas, type ChatActionRequest } from 'src/services/chat-actions.service.js';
import { SearchService } from 'src/services/search.service.js';
import { UserService } from 'src/services/user.service.js';
import { getChatPrompt, type ChatToolResult } from 'src/utils/chat.js';

const MAX_ROUNDS = 6;
const MAX_MESSAGES = 200;
const MAX_ACTIONS = 10;
const SAMPLE_SIZE = 25;
const ALBUM_LIMIT = 200;
const ROUND_TIMEOUT_MS = 180_000;
const AVAILABILITY_TTL_MS = 30_000;
const CONVERSATION_TTL_MS = 60 * 60 * 1000;

const OutputSchema = z.object({
  reply: z.preprocess((value) => (typeof value === 'number' ? String(value) : value), z.string().catch('')),
  actions: z
    .array(z.object({ tool: z.string(), args: z.record(z.string(), z.unknown()).nullish() }))
    .nullish()
    .catch([]),
});

const day = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).transform((value) => new Date(value));

const readSchemas = {
  list_albums: z.strictObject({ query: z.string().optional() }),
  get_album: z.strictObject({ albumId: z.uuidv4() }),
  search_photos: z.strictObject({
    query: z.string().trim().min(1).optional(),
    text: z.string().trim().min(1).optional(),
    fileName: z.string().trim().min(1).optional(),
    city: z.string().optional(),
    country: z.string().optional(),
    takenAfter: day.optional(),
    takenBefore: day.optional(),
    type: z.enum([AssetType.Image, AssetType.Video]).optional(),
    albumId: z.uuidv4().optional(),
    isFavorite: z.boolean().optional(),
    isNotInAlbum: z.boolean().optional(),
    limit: z.int().min(1).max(500).default(100),
  }),
  list_users: z.strictObject({}),
};

type ReadTool = keyof typeof readSchemas;
type SearchArgs = z.infer<typeof readSchemas.search_photos>;

type Conversation = {
  messages: ChatMessage[];
  requests: Map<string, ChatActionRequest>;
  searches: Map<string, string[]>;
  turn?: AbortController;
  usedAt: number;
};

const getMessage = (error: unknown) => {
  if (error instanceof z.ZodError) {
    return z.prettifyError(error);
  }

  return error instanceof Error ? error.message : String(error);
};

const isReadTool = (tool: string): tool is ReadTool => Object.hasOwn(readSchemas, tool);
const isActionType = (tool: string): tool is ChatActionType => Object.hasOwn(chatActionSchemas, tool);

const mapPhoto = (asset: AssetResponseDto) => ({
  id: asset.id,
  fileName: asset.originalFileName,
  type: asset.type,
  takenAt: asset.localDateTime,
  city: asset.exifInfo?.city ?? undefined,
  country: asset.exifInfo?.country ?? undefined,
  description: asset.exifInfo?.description?.slice(0, 200) || undefined,
});

@Injectable()
export class ChatService extends BaseService {
  private conversations = new Map<string, Conversation>();
  private availability?: { checkedAt: number; isReachable: Promise<boolean> };

  async get({ user }: AuthDto): Promise<ChatResponseDto> {
    const conversation = this.find(user.id);
    return {
      isAvailable: await this.isAvailable(),
      isBusy: !!conversation?.turn,
      messages: conversation?.messages ?? [],
    };
  }

  async clear(auth: AuthDto): Promise<ChatResponseDto> {
    this.conversations.get(auth.user.id)?.turn?.abort();
    this.conversations.delete(auth.user.id);
    this.sendChange(auth);
    return this.get(auth);
  }

  async send(auth: AuthDto, { text }: ChatMessageCreateDto): Promise<ChatResponseDto> {
    if (!(await this.isAvailable())) {
      throw new BadRequestException('The chat is not available');
    }

    const conversation: Conversation = this.find(auth.user.id) ?? {
      messages: [],
      requests: new Map(),
      searches: new Map(),
      usedAt: Date.now(),
    };
    if (conversation.turn) {
      throw new ConflictException('The last message is not answered yet');
    }

    const turn = new AbortController();
    conversation.turn = turn;
    this.conversations.set(auth.user.id, conversation);
    this.addMessage(conversation, ChatRole.User, text);
    void this.resourceRepository.sendToAllTabs(() => this.answer(this.getChatAuth(auth), conversation, turn));
    this.sendChange(auth);
    return this.get(auth);
  }

  async confirm(auth: AuthDto, id: string): Promise<ChatResponseDto> {
    const { action, request } = this.getPending(auth, id);
    action.status = ChatActionStatus.Running;
    const chatAuth = this.getChatAuth(auth);
    const service = BaseService.create(ChatActionsService, this);
    try {
      const summary = await service.describe(chatAuth, request);
      if (!isEqual(summary, action.summary)) {
        action.summary = summary;
        action.isOutdated = true;
        action.status = ChatActionStatus.Pending;
        return await this.get(auth);
      }

      const { albumId } = await this.resourceRepository.sendToAllTabs(() => service.execute(chatAuth, request));
      action.summary = { ...summary, albumId };
      action.isOutdated = false;
      action.status = ChatActionStatus.Done;
      this.logger.log(`User ${auth.user.id} confirmed the chat action ${action.type}`);
    } catch (error) {
      action.status = ChatActionStatus.Failed;
      action.error = getMessage(error);
      this.logger.warn(`The chat action ${action.type} of user ${auth.user.id} failed: ${action.error}`);
    } finally {
      this.sendChange(auth);
    }

    return this.get(auth);
  }

  async decline(auth: AuthDto, id: string): Promise<ChatResponseDto> {
    const { action } = this.getPending(auth, id);
    action.status = ChatActionStatus.Declined;
    this.sendChange(auth);
    return this.get(auth);
  }

  private async answer(auth: AuthDto, conversation: Conversation, turn: AbortController) {
    let message: Parameters<ChatService['addMessage']> | undefined;
    try {
      const { reply, actions } = await this.think(auth, conversation, turn.signal);
      message = [conversation, ChatRole.Assistant, reply, { actions }];
    } catch (error) {
      if (!turn.signal.aborted) {
        this.logger.error(`Unable to answer a chat message: ${getMessage(error)}`);
        message = [conversation, ChatRole.Assistant, '', { isError: true }];
      }
    }

    if (turn.signal.aborted) {
      return;
    }

    if (message) {
      this.addMessage(...message);
    }

    conversation.turn = undefined;
    this.sendChange(auth);
  }

  private async think(auth: AuthDto, conversation: Conversation, signal: AbortSignal) {
    const results: ChatToolResult[] = [];
    const proposals: Array<{ action: ChatAction; request: ChatActionRequest }> = [];
    conversation.searches.clear();

    for (let round = 1; ; round++) {
      const isLastRound = round === MAX_ROUNDS;
      const { reply, actions } = await this.ask(conversation, results, isLastRound, signal);
      signal.throwIfAborted();

      let isReplyFinal = true;
      for (const { tool, args } of isLastRound ? actions.filter(({ tool }) => isActionType(tool)) : actions) {
        try {
          if (isReadTool(tool)) {
            isReplyFinal = false;
            results.push({ tool, args, result: await this.read(auth, conversation, tool, args) });
            continue;
          }

          const proposal = await this.propose(auth, conversation, tool, args);
          if (proposals.every(({ request }) => !isEqual(request, proposal.request))) {
            proposals.push(proposal);
          }

          results.push({ tool, args, result: { status: 'waits for confirmation', effect: proposal.action.summary } });
        } catch (error) {
          isReplyFinal = false;
          results.push({ tool, args, error: getMessage(error) });
        }

        signal.throwIfAborted();
      }

      if (!isReplyFinal && !isLastRound) {
        continue;
      }

      if (!reply && proposals.length === 0) {
        throw new Error('The agent gave no answer');
      }

      for (const { action, request } of proposals) {
        conversation.requests.set(action.id, request);
      }

      return { reply, actions: proposals.map(({ action }) => action) };
    }
  }

  private async ask({ messages }: Conversation, results: ChatToolResult[], isLastRound: boolean, signal: AbortSignal) {
    const { chat } = await this.getConfig({ withCache: true });
    const output = await BaseService.create(CarrierService, this).runWorkflow('chat', {
      target: chat,
      title: 'Immich chat',
      input: { prompt: getChatPrompt({ messages, results, isLastRound, now: new Date() }) },
      timeoutMs: ROUND_TIMEOUT_MS,
      signal,
    });
    const { reply, actions } = OutputSchema.parse(output);
    return {
      reply: reply.trim().slice(0, 10_000),
      actions: (actions ?? []).slice(0, MAX_ACTIONS).map(({ tool, args }) => ({ tool, args: args ?? {} })),
    };
  }

  private async propose(
    auth: AuthDto,
    { searches }: Conversation,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<{ action: ChatAction; request: ChatActionRequest }> {
    if (!isActionType(tool)) {
      throw new BadRequestException(`There is no tool ${tool}`);
    }

    const request = { type: tool, args: chatActionSchemas[tool].parse(args) } as ChatActionRequest;
    if ('photos' in request.args) {
      request.args.photos = [...new Set(request.args.photos.flatMap((id) => searches.get(id) ?? id))];
    }

    const summary = await BaseService.create(ChatActionsService, this).describe(auth, request);
    return {
      request,
      action: {
        id: this.cryptoRepository.randomUUID(),
        type: tool,
        status: ChatActionStatus.Pending,
        summary,
        isOutdated: false,
      },
    };
  }

  private async read(auth: AuthDto, conversation: Conversation, tool: ReadTool, args: Record<string, unknown>) {
    switch (tool) {
      case 'list_albums': {
        const { query } = readSchemas[tool].parse(args);
        const albums = await BaseService.create(AlbumService, this).getAll(auth, {});
        const matches = albums.filter(({ albumName }) => albumName.toLowerCase().includes((query ?? '').toLowerCase()));
        return {
          total: matches.length,
          albums: matches
            .slice(0, ALBUM_LIMIT)
            .map(({ id, albumName, assetCount, startDate, endDate, albumUsers }) => ({
              id,
              name: albumName,
              photos: assetCount,
              from: startDate,
              to: endDate,
              isOwn: albumUsers.some(({ user, role }) => user.id === auth.user.id && role === 'owner'),
              sharedWith: albumUsers.filter(({ user }) => user.id !== auth.user.id).map(({ user }) => user.name),
            })),
        };
      }

      case 'get_album': {
        const { albumId } = readSchemas[tool].parse(args);
        const album = await BaseService.create(AlbumService, this).get(auth, albumId);
        return {
          id: album.id,
          name: album.albumName,
          description: album.description,
          members: album.albumUsers.map(({ user, role }) => ({ id: user.id, name: user.name, role })),
          hasSharedLink: album.hasSharedLink,
          total: album.assetCount,
          photos: await this.search(auth, conversation, { albumId, limit: 500 }),
        };
      }

      case 'search_photos': {
        return this.search(auth, conversation, readSchemas[tool].parse(args));
      }

      case 'list_users': {
        const users = await BaseService.create(UserService, this).search(auth);
        return users.filter(({ id }) => id !== auth.user.id).map(({ id, name, email }) => ({ id, name, email }));
      }
    }
  }

  private async search(auth: AuthDto, { searches }: Conversation, args: SearchArgs) {
    const { query, text, fileName, albumId, limit, ...filter } = args;
    const dto = { ...filter, albumIds: albumId ? [albumId] : undefined, size: limit, withExif: true };
    const searchService = BaseService.create(SearchService, this);
    if (query && (text || fileName)) {
      throw new BadRequestException('Use either "query" or "text" and "fileName"');
    }

    const { assets } = query
      ? await searchService.searchSmart(auth, { ...dto, query } as SmartSearchDto)
      : await searchService.searchMetadata(auth, {
          ...dto,
          description: text,
          originalFileName: fileName,
        } as MetadataSearchDto);
    const resultId = `result-${searches.size + 1}`;
    searches.set(
      resultId,
      assets.items.map(({ id }) => id),
    );
    return {
      resultId,
      found: assets.items.length,
      hasMore: !!assets.nextPage,
      photos: assets.items.slice(0, SAMPLE_SIZE).map((asset) => mapPhoto(asset)),
    };
  }

  private getPending({ user }: AuthDto, id: string) {
    const conversation = this.find(user.id);
    const request = conversation?.requests.get(id);
    const action = conversation?.messages.flatMap(({ actions }) => actions).find((action) => action.id === id);
    if (!request || !action) {
      throw new NotFoundException('Action not found');
    }

    if (action.status !== ChatActionStatus.Pending) {
      throw new ConflictException('This action is not open any more');
    }

    return { action, request };
  }

  private getChatAuth({ user, session }: AuthDto): AuthDto {
    return { user, session: session && { ...session, hasElevatedPermission: false } };
  }

  private find(userId: string) {
    const expired = Date.now() - CONVERSATION_TTL_MS;
    for (const [id, { usedAt, turn }] of this.conversations) {
      if (usedAt < expired && !turn) {
        this.conversations.delete(id);
      }
    }

    return this.conversations.get(userId);
  }

  private addMessage(
    conversation: Conversation,
    role: ChatRole,
    text: string,
    { isError = false, actions = [] }: { isError?: boolean; actions?: ChatAction[] } = {},
  ) {
    const now = new Date();
    conversation.usedAt = now.getTime();
    conversation.messages.push({
      id: this.cryptoRepository.randomUUID(),
      role,
      text,
      isError,
      actions,
      createdAt: now.toISOString(),
    });
    for (const { actions } of conversation.messages.splice(0, conversation.messages.length - MAX_MESSAGES)) {
      for (const { id } of actions) {
        conversation.requests.delete(id);
      }
    }
  }

  private async isAvailable() {
    const { chat } = await this.getConfig({ withCache: true });
    if (!chat.enabled) {
      return false;
    }

    if (!this.availability || Date.now() - this.availability.checkedAt > AVAILABILITY_TTL_MS) {
      this.availability = {
        checkedAt: Date.now(),
        isReachable: BaseService.create(CarrierService, this).isReachable(),
      };
    }

    return this.availability.isReachable;
  }

  private sendChange({ user }: AuthDto) {
    this.resourceRepository.send({ userIds: [user.id], changed: [Resource.chat()] });
  }
}
