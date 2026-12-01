import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { BoardArchiveService } from './board-archive.service.js';

/** Kho mẫu cũ (tab Trello của List Ideas): xem cho mọi người dùng; cào và xoá chỉ Admin. */
@Controller('board-archive')
export class BoardArchiveController {
  constructor(private readonly archive: BoardArchiveService) {}

  /** ?q=&prefix=&list=&page= */
  @Get('cards')
  list(@Query() q: Record<string, string>) {
    return this.archive.list(q);
  }

  @Get('facets')
  facets() {
    return this.archive.facets();
  }

  @Get('cards/:id')
  detail(@Param('id') id: string) {
    return this.archive.detail(id);
  }

  /** Xoá một hoặc nhiều mẫu: { ids: [...] } */
  @Post('cards/delete')
  @HttpCode(200)
  @Roles('ADMIN')
  remove(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.archive.removeMany(body, me);
  }

  @Get('import')
  lastRun() {
    return this.archive.lastRun();
  }

  @Post('import')
  @Roles('ADMIN')
  start(@CurrentUser() me: AuthUser) {
    return this.archive.startImport(me);
  }

  @Post('import/stop')
  @HttpCode(200)
  @Roles('ADMIN')
  stop() {
    return this.archive.stopImport();
  }

  /** ?size=thumb: ảnh nhỏ cho lưới. */
  @Get('images/:id')
  async image(@Param('id') id: string, @Query('size') size: string | undefined, @Res() res: Response) {
    const f = await this.archive.image(id, size === 'thumb');
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.send(f.body);
  }
}
