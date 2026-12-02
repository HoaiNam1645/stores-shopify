import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { BoardArchiveService } from './board-archive.service.js';

/** Kho mẫu cũ (tab Trello của List Ideas): xem, chọn và xoá mẫu cho mọi người dùng; quản lý board và cào chỉ Admin. */
@Controller('board-archive')
export class BoardArchiveController {
  constructor(private readonly archive: BoardArchiveService) {}

  /** ?q=&prefix=&list=&board=&active=1|0&page= */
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

  /** Xác nhận mẫu dùng để làm lại mockup: { ids: [...], active: true | false } */
  @Post('cards/active')
  @HttpCode(200)
  setActive(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.archive.setActive(body, me);
  }

  /** Xoá một hoặc nhiều mẫu: { ids: [...] } */
  @Post('cards/delete')
  @HttpCode(200)
  remove(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.archive.removeMany(body, me);
  }

  @Get('boards')
  boards() {
    return this.archive.boards();
  }

  /** Thêm board: { url, prefixes: "FMP, SPT" } */
  @Post('boards')
  @Roles('ADMIN')
  addBoard(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.archive.addBoard(body, me);
  }

  @Patch('boards/:id')
  @Roles('ADMIN')
  updateBoard(@Param('id') id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.archive.updateBoard(id, body, me);
  }

  @Delete('boards/:id')
  @Roles('ADMIN')
  removeBoard(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    return this.archive.removeBoard(id, me);
  }

  @Get('import')
  lastRun() {
    return this.archive.lastRun();
  }

  @Post('import')
  @Roles('ADMIN')
  /** { boardId? }: một board, bỏ trống = mọi board. */
  start(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.archive.startImport(me, body);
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
