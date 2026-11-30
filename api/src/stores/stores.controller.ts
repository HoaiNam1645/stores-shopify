import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { SetStoreMembersDto } from '../access/access.dto.js';
import { StoreAccessService } from '../access/store-access.service.js';
import { toPublicUser, type AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { CreateStoreDto, UpdateStoreDto, VerifyStoreDto } from './stores.dto.js';
import { StoresService } from './stores.service.js';

@Controller('stores')
export class StoresController {
  constructor(
    private readonly stores: StoresService,
    private readonly access: StoreAccessService,
  ) {}

  /** Admin: mọi store. User: chỉ store được gán, không thấy Client ID và scope. */
  @Get()
  async list(@CurrentUser() me: AuthUser) {
    return { stores: await this.stores.listFor(me) };
  }

  @Roles('ADMIN')
  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return { store: this.stores.toView(await this.stores.get(id), true) };
  }

  @Roles('ADMIN')
  @Post('verify')
  @HttpCode(200)
  async verify(@Body() dto: VerifyStoreDto) {
    return { result: await this.stores.verify(dto) };
  }

  @Roles('ADMIN')
  @Post()
  async create(@Body() dto: CreateStoreDto, @CurrentUser() me: AuthUser) {
    return { store: this.stores.toView(await this.stores.create(dto, me.id), true) };
  }

  @Roles('ADMIN')
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStoreDto, @CurrentUser() me: AuthUser) {
    return { store: this.stores.toView(await this.stores.update(id, dto, me.id), true) };
  }

  @Roles('ADMIN')
  @Delete(':id')
  @HttpCode(200)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    await this.stores.remove(id, me.id);
    return { ok: true };
  }

  @Roles('ADMIN')
  @Post(':id/check')
  @HttpCode(200)
  async recheck(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return { store: this.stores.toView(await this.stores.recheck(id, me.id), true) };
  }

  /** Bản rõ Client ID/Secret. Mỗi lần xem được ghi audit. */
  @Roles('ADMIN')
  @Post(':id/credentials')
  @HttpCode(200)
  async credentials(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return { credentials: await this.stores.revealCredentials(id, me.id) };
  }

  /** User được dùng store này. */
  @Roles('ADMIN')
  @Get(':id/members')
  async members(@Param('id', ParseUUIDPipe) id: string) {
    return { users: (await this.access.membersOf(id)).map(toPublicUser) };
  }

  /** Đặt lại toàn bộ danh sách User được dùng store. */
  @Roles('ADMIN')
  @Put(':id/members')
  async setMembers(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetStoreMembersDto, @CurrentUser() me: AuthUser) {
    return { users: (await this.access.setStoreMembers(id, dto.userIds, me.id)).map(toPublicUser) };
  }
}
