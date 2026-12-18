import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, type PipeTransform } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { MenusService } from './menus.service.js';

/** Phần số trong gid://shopify/Menu/123. */
class MenuIdPipe implements PipeTransform<string, string> {
  transform(v: string) {
    if (!/^\d{1,20}$/.test(v)) throw new BadRequestException('Mã menu không hợp lệ');
    return v;
  }
}

/** Đọc: ai được dùng store cũng xem được. Ghi lên store: chỉ Admin. */
@Controller('menus/:storeId')
export class MenusController {
  constructor(private readonly menus: MenusService) {}

  @Get()
  list(@Param('storeId', ParseUUIDPipe) storeId: string, @CurrentUser() me: AuthUser) {
    return this.menus.list(storeId, me);
  }

  @Get(':id')
  get(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', MenuIdPipe) id: string, @CurrentUser() me: AuthUser) {
    return this.menus.get(storeId, id, me);
  }

  @Roles('ADMIN')
  @Post()
  create(@Param('storeId', ParseUUIDPipe) storeId: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.menus.create(storeId, body, me);
  }

  @Roles('ADMIN')
  @Patch(':id')
  update(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', MenuIdPipe) id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.menus.update(storeId, id, body, me);
  }

  @Roles('ADMIN')
  @Delete(':id')
  remove(@Param('storeId', ParseUUIDPipe) storeId: string, @Param('id', MenuIdPipe) id: string, @CurrentUser() me: AuthUser) {
    return this.menus.remove(storeId, id, me);
  }
}
