import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { ArchiveRefreshService } from './archive-refresh.service.js';
import { BoardArchiveService } from './board-archive.service.js';

/** Kho mẫu cũ (tab Trello của List Ideas): xem, chọn và xoá mẫu cho mọi người dùng; quản lý board và cào chỉ Admin. */
@Controller('board-archive')
export class BoardArchiveController {
  constructor(
    private readonly archive: BoardArchiveService,
    private readonly refresh: ArchiveRefreshService,
  ) {}

  /** ?q=&prefix=&list=&board=&active=1|0&refreshed=1|0&page= */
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

  // ------------------------------------------------------------------ làm mới bằng AI (mọi người dùng)

  @Get('refresh/summary')
  refreshSummary() {
    return this.refresh.summary();
  }

  /** ?state=queue|pending|kept|rejected|failed&q=&page= */
  @Get('refresh')
  refreshList(@Query() q: Record<string, string>) {
    return this.refresh.list(q);
  }

  /** Làm mới ảnh bìa các mẫu: { ids, mode: year|clean|custom, year?, note? } */
  @Post('refresh')
  refreshCreate(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.refresh.create(body, me);
  }

  /** Giữ / bỏ: { ids, kept } */
  @Post('refresh/decide')
  @HttpCode(200)
  refreshDecide(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.refresh.decide(body, me);
  }

  /** Huỷ bản còn chờ: { ids } */
  @Post('refresh/cancel')
  @HttpCode(200)
  refreshCancel(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.refresh.cancel(body, me);
  }

  /** Làm lại hàng loạt các bản lỗi: { ids? } (bỏ trống = tất cả) */
  @Post('refresh/retry-failed')
  refreshRetryFailed(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.refresh.retryFailed(body, me);
  }

  /** Chạy tiếp hàng đợi sau khi tạm dừng (key sai / hết tiền). */
  @Post('refresh/resume')
  @HttpCode(200)
  refreshResume(@CurrentUser() me: AuthUser) {
    return this.refresh.resume(me);
  }

  /** Làm lại: { note? } */
  @Post('refresh/:id/retry')
  refreshRetry(@Param('id') id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.refresh.retry(id, body, me);
  }

  @Get('refresh/images/:id')
  async refreshImage(@Param('id') id: string, @Query('size') size: string | undefined, @Res() res: Response) {
    const f = await this.refresh.image(id, size === 'thumb');
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.send(f.body);
  }
}
