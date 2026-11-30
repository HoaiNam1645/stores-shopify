import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { KeywordsService } from './keywords.service.js';

/** Chỉ Admin quản lý danh sách; User gặp từ khoá cấm ở bước kiểm tra trước khi đăng. */
@Roles('ADMIN')
@Controller('keywords')
export class KeywordsController {
  constructor(private readonly keywords: KeywordsService) {}

  @Get()
  list() {
    return this.keywords.list();
  }

  /** Body: { text: "mỗi dòng một từ khoá", group, level }. */
  @Post()
  create(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.keywords.createMany(body, me.id);
  }

  @Post('check')
  @HttpCode(200)
  async check(@Body() body: unknown) {
    return { hits: await this.keywords.checkText(body) };
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return { keyword: await this.keywords.update(id, body, me.id) };
  }

  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    await this.keywords.remove(id, me.id);
    return { ok: true };
  }
}
