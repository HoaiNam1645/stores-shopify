import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { ListingsHistoryService } from './listings-history.service.js';
import { ListingsService } from './listings.service.js';
import { ProductSyncService } from './product-sync.service.js';
import { PublishRunner } from './publish-runner.js';

/** Admin và User đều đăng được; User chỉ lên store được gán và chỉ thấy lượt đăng của mình. */
@Controller('listings')
export class ListingsController {
  constructor(
    private readonly listings: ListingsService,
    private readonly history: ListingsHistoryService,
    private readonly runner: PublishRunner,
    private readonly productSync: ProductSyncService,
  ) {}

  /** Lấy trạng thái thật trên Shopify (Active/Draft/Archived/đã xoá, tên) của các store người này thấy. */
  @Post('sync-shop')
  @HttpCode(200)
  syncShop(@CurrentUser() me: AuthUser) {
    return this.productSync.syncAll(me);
  }

  /** Lịch sử đăng: Admin thấy mọi lượt, User thấy lượt của mình. Phân trang theo con trỏ. */
  @Get()
  list(@Query() query: Record<string, string>, @CurrentUser() me: AuthUser) {
    return this.history.list(query, me);
  }

  @Get('facets')
  facets(@CurrentUser() me: AuthUser) {
    return this.history.facets(me);
  }

  /** ?ids=a,b,c hoặc cùng bộ lọc với danh sách. */
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(@Query() query: Record<string, string>, @CurrentUser() me: AuthUser, @Res({ passthrough: true }) res: Response) {
    const { filename, csv } = await this.history.exportCsv(query, me);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    return '\uFEFF' + csv;
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.listings.preview(body, me);
  }

  @Post('store-checks')
  @HttpCode(200)
  storeChecks(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.listings.storeChecks(body, me);
  }

  @Post()
  async create(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    const l = await this.listings.create(body, me);
    return this.listings.view(l.id, me);
  }

  @Get(':id')
  view(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return this.listings.view(id, me);
  }

  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    await this.listings.update(id, body, me);
    return this.listings.view(id, me);
  }

  @Post(':id/targets/:targetId/retry')
  @HttpCode(200)
  async retry(@Param('id', ParseUUIDPipe) id: string, @Param('targetId', ParseUUIDPipe) targetId: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    await this.listings.retry(id, targetId, body, me);
    return this.listings.view(id, me);
  }
}
