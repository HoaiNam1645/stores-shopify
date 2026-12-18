import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, type PipeTransform } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { CollectionsService } from './collections.service.js';

/** Phần số trong gid://shopify/Collection/123. */
class CollectionIdPipe implements PipeTransform<string, string> {
  transform(v: string) {
    if (!/^\d{1,20}$/.test(v)) throw new BadRequestException('Mã collection không hợp lệ');
    return v;
  }
}

/** Đọc: ai được dùng store cũng xem được (để chọn khi đăng). Ghi lên store: chỉ Admin. */
@Controller('collections/:storeId')
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  list(@Param('storeId', ParseUUIDPipe) storeId: string, @Query() query: Record<string, string>, @CurrentUser() me: AuthUser) {
    return this.collections.list(storeId, query, me);
  }

  @Get('product-search')
  search(@Param('storeId', ParseUUIDPipe) storeId: string, @Query('q') q: string | undefined, @CurrentUser() me: AuthUser) {
    return this.collections.searchProducts(storeId, q, me);
  }

  @Get(':id')
  get(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', CollectionIdPipe) id: string, @CurrentUser() me: AuthUser) {
    return this.collections.get(storeId, id, me);
  }

  @Get(':id/products')
  products(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', CollectionIdPipe) id: string, @Query('after') after: string | undefined, @CurrentUser() me: AuthUser) {
    return this.collections.products(storeId, id, after, me);
  }

  @Roles('ADMIN')
  @Post()
  create(@Param('storeId', ParseUUIDPipe) storeId: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.collections.create(storeId, body, me);
  }

  @Roles('ADMIN')
  @Patch(':id')
  update(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', CollectionIdPipe) id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.collections.update(storeId, id, body, me);
  }

  @Roles('ADMIN')
  @Delete(':id')
  remove(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', CollectionIdPipe) id: string, @CurrentUser() me: AuthUser) {
    return this.collections.remove(storeId, id, me);
  }

  @Roles('ADMIN')
  @Post(':id/products')
  @HttpCode(200)
  addProducts(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', CollectionIdPipe) id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.collections.addProducts(storeId, id, body, me);
  }

  @Roles('ADMIN')
  @Post(':id/products/remove')
  @HttpCode(200)
  removeProducts(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', CollectionIdPipe) id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.collections.removeProducts(storeId, id, body, me);
  }
}
