import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import type { AuthDto } from 'src/dtos/auth.dto.js';
import { ChatMessageCreateDto, ChatResponseDto } from 'src/dtos/chat.dto.js';
import { ApiTag } from 'src/enum.js';
import { Auth, Authenticated } from 'src/middleware/auth.guard.js';
import { ChatService } from 'src/services/chat.service.js';
import { UUIDParamDto } from 'src/validation.js';

@ApiTags(ApiTag.Chat)
@Controller('chat')
export class ChatController {
  constructor(private service: ChatService) {}

  @Get()
  @Authenticated()
  @Endpoint({
    summary: 'Get the chat',
    description: 'Retrieve the conversation of the user and whether the chat is available.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  getChat(@Auth() auth: AuthDto): Promise<ChatResponseDto> {
    return this.service.get(auth);
  }

  @Delete()
  @Authenticated()
  @Endpoint({
    summary: 'Clear the chat',
    description: 'Forget the conversation of the user, stop an answer that is on its way and drop open actions.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  clearChat(@Auth() auth: AuthDto): Promise<ChatResponseDto> {
    return this.service.clear(auth);
  }

  @Post('messages')
  @HttpCode(HttpStatus.ACCEPTED)
  @Authenticated()
  @Endpoint({
    summary: 'Send a chat message',
    description: 'Send a message. The answer is added to the conversation later.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  sendChatMessage(@Auth() auth: AuthDto, @Body() dto: ChatMessageCreateDto): Promise<ChatResponseDto> {
    return this.service.send(auth, dto);
  }

  @Post('actions/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  @Endpoint({
    summary: 'Confirm a chat action',
    description: 'Carry out a change that the agent proposed. It stays open if its effect changed in the meantime.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  confirmChatAction(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<ChatResponseDto> {
    return this.service.confirm(auth, id);
  }

  @Post('actions/:id/decline')
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  @Endpoint({
    summary: 'Decline a chat action',
    description: 'Drop a change that the agent proposed.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  declineChatAction(@Auth() auth: AuthDto, @Param() { id }: UUIDParamDto): Promise<ChatResponseDto> {
    return this.service.decline(auth, id);
  }
}
