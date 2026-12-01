import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ListIdeasService } from './list-ideas.service.js';

/** List Ideas: tra cứu sản phẩm tham khảo theo từ khoá, link sản phẩm hoặc link shop. Admin và User. */
@Controller('list-ideas')
export class ListIdeasController {
  constructor(private readonly ideas: ListIdeasService) {}

  /** { q: từ khoá | link | mã, offset?, sort?, minPrice?, maxPrice? } */
  @Post('lookup')
  @HttpCode(200)
  lookup(@Body() body: unknown) {
    return this.ideas.lookup(body);
  }

  @Get('products/:id')
  async detail(@Param('id') id: string) {
    return { product: await this.ideas.detail(id) };
  }
}
