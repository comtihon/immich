import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { AlbumUserRoleSchema, ChatActionStatusSchema, ChatActionTypeSchema, ChatRoleSchema } from 'src/enum.js';

const ChatActionSummarySchema = z
  .object({
    albumId: z.uuidv4().optional().describe('Album that is changed'),
    albumName: z.string().optional().describe('Current name of the album, or the name of a new album'),
    newName: z.string().optional().describe('New name of the album'),
    description: z.string().optional().describe('New description of the album'),
    sourceAlbumNames: z.array(z.string()).describe('Albums that are merged and then removed'),
    isNewAlbum: z.boolean().describe('Whether the album is created'),
    assetCount: z.int().min(0).describe('Number of assets that are added or removed, or that a deleted album has'),
    assetIds: z.array(z.uuidv4()).describe('Some of these assets'),
    userNames: z.array(z.string()).describe('Users with whom the album is shared or no longer shared'),
    role: AlbumUserRoleSchema.optional().describe('Role of these users'),
    gainsAccess: z.array(z.string()).describe('Other users who can see more assets afterwards'),
    losesAccess: z.array(z.string()).describe('Other users who lose access to an album'),
    hasSharedLink: z.boolean().describe('Whether people without an account are affected through a shared link'),
  })
  .meta({ id: 'ChatActionSummaryDto' });

const ChatActionSchema = z
  .object({
    id: z.uuidv4().describe('Action ID'),
    type: ChatActionTypeSchema,
    status: ChatActionStatusSchema,
    summary: ChatActionSummarySchema,
    isOutdated: z.boolean().describe('Whether the summary changed since the action was last confirmed'),
    error: z.string().optional().describe('Why the action failed'),
  })
  .meta({ id: 'ChatActionDto' });

const ChatMessageSchema = z
  .object({
    id: z.uuidv4().describe('Message ID'),
    role: ChatRoleSchema,
    text: z.string().describe('Plain text'),
    isError: z.boolean().describe('Whether no answer could be given'),
    actions: z.array(ChatActionSchema).describe('Changes that the user has to confirm'),
    createdAt: z.string().describe('When the message was written'),
  })
  .meta({ id: 'ChatMessageDto' });

export class ChatResponseDto extends createZodDto({
  isAvailable: z.boolean().describe('Whether the chat is enabled and its backend is reachable'),
  isBusy: z.boolean().describe('Whether an answer is on its way'),
  messages: z.array(ChatMessageSchema).describe('Messages of the conversation'),
}) {}

export class ChatMessageCreateDto extends createZodDto({
  text: z.string().trim().min(1).max(4000).describe('What the user writes'),
}) {}

export type ChatActionSummary = z.infer<typeof ChatActionSummarySchema>;
export type ChatAction = z.infer<typeof ChatActionSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
