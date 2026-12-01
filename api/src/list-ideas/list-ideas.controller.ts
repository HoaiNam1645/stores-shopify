import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { ListIdeasService } from './list-ideas.service.js';

/**
 * List Ideas: tra cứu sản phẩm tham khảo (chỉ xem) theo từ khoá, link sản phẩm hoặc link shop;
 * cào khi người dùng xác nhận và xem lại sản phẩm đã cào. Admin và User.
 */
@Controller('list-ideas')
export class ListIdeasController {
  constructor(private readonly ideas: ListIdeasService) {}

  /** Chỉ xem, không lưu. { q: từ khoá | link | mã, offset?, sort?, minPrice?, maxPrice? } */
  @Post('lookup')
  @HttpCode(200)
  lookup(@Body() body: unknown) {
    return this.ideas.lookup(body);
  }

  /** Xác nhận cào: { q, limit?, sort?, withReviews? } */
  @Post('crawls')
  crawl(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.ideas.crawl(body, me);
  }

  @Get('crawls')
  async crawls() {
    return { crawls: await this.ideas.crawls() };
  }

  @Get('crawls/:id')
  crawlItems(@Param('id', ParseUUIDPipe) id: string) {
    return this.ideas.crawlItems(id);
  }

  @Delete('crawls/:id')
  @HttpCode(204)
  async deleteCrawl(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    await this.ideas.deleteCrawl(id, me);
  }

  @Get('products/:id')
  async detail(@Param('id') id: string) {
    return { product: await this.ideas.detail(id) };
  }
}
