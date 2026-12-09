import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { CheckoutDiagnosticDto } from './dto/checkout-diagnostic.dto';

/**
 * Receives storefront checkout failures and writes them to the log — nothing is stored.
 *
 * The database records no browser details, so a customer who gets stuck at checkout otherwise
 * leaves no trace. Public because the failing customer may have no valid session, and rate
 * limited because of that.
 */
@ApiTags('diagnostics')
@Controller('diagnostics')
export class DiagnosticsController {
  private readonly logger = new Logger('CheckoutDiag');

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @Post('checkout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Log a storefront checkout failure' })
  checkout(@Body() dto: CheckoutDiagnosticDto): void {
    // JSON-encode the free-text fields so a crafted value cannot forge extra log lines.
    this.logger.warn(
      `[checkout-diag] stage=${dto.stage} status=${dto.status ?? '-'} ` +
        `loggedIn=${dto.loggedInBelief ?? '-'} path=${JSON.stringify(dto.path ?? '')} ` +
        `msg=${JSON.stringify(dto.message ?? '')} ua=${JSON.stringify(dto.userAgent ?? '')}`,
    );
  }
}
