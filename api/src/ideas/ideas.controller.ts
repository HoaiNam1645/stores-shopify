import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { IdeasPublishService } from './ideas-publish.service.js';
import { IdeasService } from './ideas.service.js';

/** Ideas: sản phẩm TikTok bán chạy (đọc từ bản lưu trong DB). Ai đăng nhập cũng xem được; chỉ Admin đồng bộ. */
@Controller('ideas')
export class IdeasController {
  constructor(
    private readonly ideas: IdeasService,
    private readonly publish: IdeasPublishService,
  ) {}

  @Get('summary')
  summary() {
    return this.ideas.summary();
  }

  @Get('stores')
  async stores() {
    return { stores: await this.ideas.stores() };
  }

  @Get('products')
  async list(@Query() query: Record<string, string>, @CurrentUser() me: AuthUser) {
    const r = await this.ideas.list(query);
    const published = await this.publish.publishedFor(r.data, me);
    return { ...r, data: r.data.map((p) => ({ ...p, published: published.get(`${p.storeId}:${p.productId}`) ?? null })) };
  }

  @Get('products/:storeId/:productId')
  async detail(@CurrentUser() me: AuthUser, @Param('storeId', ParseIntPipe) storeId: number, @Param('productId') productId: string) {
    return { product: await this.ideas.detail(storeId, productId), listings: await this.publish.listingsOf(storeId, productId, me) };
  }

  /** Điền sẵn form đăng: tên, mô tả, ảnh (tải từ TikTok về storage Macor). */
  @Post('products/:storeId/:productId/prepare')
  @HttpCode(200)
  prepare(@CurrentUser() me: AuthUser, @Param('storeId', ParseIntPipe) storeId: number, @Param('productId') productId: string) {
    return this.publish.prepare(storeId, productId, me);
  }

  /** Tự nhận diện template: template chọn sẵn, độ chắc chắn, các lựa chọn khác kèm lý do. */
  @Get('products/:storeId/:productId/suggest')
  suggest(@Param('storeId', ParseIntPipe) storeId: number, @Param('productId') productId: string) {
    return this.publish.suggest(storeId, productId);
  }

  /** Khớp option TikTok với template đã chọn. */
  @Post('products/:storeId/:productId/match')
  @HttpCode(200)
  match(@CurrentUser() me: AuthUser, @Param('storeId', ParseIntPipe) storeId: number, @Param('productId') productId: string, @Body() body: unknown) {
    return this.publish.match(storeId, productId, body, me);
  }

  /** Lấy lại chi tiết mới nhất từ TikTok (qua Feline) cho một sản phẩm. */
  @Post('products/:storeId/:productId/refresh')
  @HttpCode(200)
  async refresh(@Param('storeId', ParseIntPipe) storeId: number, @Param('productId') productId: string) {
    return { product: await this.ideas.detail(storeId, productId, true) };
  }

  @Get('sync')
  async sync() {
    return { run: await this.ideas.latestRun() };
  }

  @Roles('ADMIN')
  @Post('sync')
  @HttpCode(202)
  async startSync(@CurrentUser() me: AuthUser) {
    return { run: await this.ideas.startSync(me) };
  }
}
