import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { BatchesService } from './batches.service.js';

/** Lô đăng hàng loạt từ Ideas. Admin và User (User chỉ đăng lên store được gán, chỉ thấy lô của mình). */
@Controller('listing-batches')
export class BatchesController {
  constructor(private readonly batches: BatchesService) {}

  @Get()
  async list(@CurrentUser() me: AuthUser) {
    return { batches: await this.batches.list(me) };
  }

  /** Xem lại một sản phẩm theo cấu hình lô (chưa tải ảnh, chưa tạo gì). */
  @Post('review')
  @HttpCode(200)
  review(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    return this.batches.review(body, me);
  }

  @Post()
  create(@CurrentUser() me: AuthUser, @Body() body: unknown) {
    return this.batches.create(body, me);
  }

  @Get(':id')
  view(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.batches.view(id, me);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.batches.retry(id, me);
  }
}
