import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import {
  CarrierConnectDto,
  CarrierConnectKeyDto,
  CarrierStatusResponseDto,
  CarrierTestDto,
  CarrierTestResponseDto,
} from 'src/dtos/carrier.dto.js';
import { ApiTag, Permission } from 'src/enum.js';
import { Authenticated } from 'src/middleware/auth.guard.js';
import { CarrierService } from 'src/services/carrier.service.js';

@ApiTags(ApiTag.CarrierAdmin)
@Controller('admin/carrier')
export class CarrierAdminController {
  constructor(private service: CarrierService) {}

  @Get()
  @Authenticated({ permission: Permission.AdminConfigRead, admin: true })
  @Endpoint({
    summary: 'Get the connection to carrier',
    description: 'Retrieve the state of the connection to carrier and the workflows and agents that Immich may use.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  getCarrierStatus(): Promise<CarrierStatusResponseDto> {
    return this.service.getStatus();
  }

  @Post('connect')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Ask carrier for a connection',
    description: 'Ask carrier for a connection, which a user of carrier then approves.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  connectCarrier(@Body() dto: CarrierConnectDto): Promise<CarrierStatusResponseDto> {
    return this.service.connect(dto);
  }

  @Post('connect/key')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Connect carrier with a key',
    description: 'Connect Immich with carrier using a connection key that was made in carrier.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  connectCarrierWithKey(@Body() dto: CarrierConnectKeyDto): Promise<CarrierStatusResponseDto> {
    return this.service.connectWithKey(dto);
  }

  @Post('rotate')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Replace the carrier credential',
    description: 'Replace the credential that Immich uses for carrier.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  rotateCarrierCredential(): Promise<CarrierStatusResponseDto> {
    return this.service.rotate();
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Test an agent of carrier',
    description: 'Ask an agent of carrier for a short answer.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  testCarrier(@Body() dto: CarrierTestDto): Promise<CarrierTestResponseDto> {
    return this.service.test(dto);
  }

  @Delete()
  @Authenticated({ permission: Permission.AdminConfigUpdate, admin: true })
  @Endpoint({
    summary: 'Disconnect carrier',
    description: 'Remove the connection to carrier, or cancel a request for one.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  disconnectCarrier(): Promise<CarrierStatusResponseDto> {
    return this.service.disconnect();
  }
}
