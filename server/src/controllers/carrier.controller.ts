import { Body, Controller, Get, HttpCode, HttpStatus, Next, Param, Post, Res } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { NextFunction, Response } from 'express';
import { Endpoint, HistoryBuilder } from 'src/decorators.js';
import { CarrierJobResultDto, CarrierTicketParamDto } from 'src/dtos/carrier.dto.js';
import { ApiTag } from 'src/enum.js';
import { Authenticated, FileResponse } from 'src/middleware/auth.guard.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { CarrierService } from 'src/services/carrier.service.js';
import { sendFile } from 'src/utils/file.js';

@ApiTags(ApiTag.Carrier)
@Controller('carrier')
export class CarrierController {
  constructor(
    private service: CarrierService,
    private logger: LoggingRepository,
  ) {}

  @Get('previews/:ticket')
  @FileResponse()
  @Authenticated({ public: true })
  @ApiExcludeEndpoint()
  @Endpoint({
    summary: 'Retrieve the preview for a carrier job',
    description: 'Retrieve the preview of the asset a carrier job was started for, using the ticket of that job.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  async getCarrierPreview(
    @Param() { ticket }: CarrierTicketParamDto,
    @Res() res: Response,
    @Next() next: NextFunction,
  ) {
    await sendFile(res, next, () => this.service.getPreview(ticket), this.logger);
  }

  @Post('results/:ticket')
  @Authenticated({ public: true })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiExcludeEndpoint()
  @Endpoint({
    summary: 'Submit the result of a carrier job',
    description: 'Submit the result of a carrier job, using the ticket of that job.',
    history: new HistoryBuilder().added('v4').alpha('v4'),
  })
  submitCarrierResult(@Param() { ticket }: CarrierTicketParamDto, @Body() dto: CarrierJobResultDto): Promise<void> {
    return this.service.submitResult(ticket, dto);
  }
}
