import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { SetUserStoresDto } from '../access/access.dto.js';
import { StoreAccessService } from '../access/store-access.service.js';
import { toPublicUser, type AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { CreateUserDto, UpdateUserDto } from './users.dto.js';
import { UsersService } from './users.service.js';

@Roles('ADMIN')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly access: StoreAccessService,
  ) {}

  /** Mỗi User kèm storeIds được gán; Admin dùng mọi store nên không có trường này. */
  @Get()
  async list() {
    const users = await this.users.list();
    const byUser = await this.access.storeIdsByUser(users.filter((u) => u.role === 'USER').map((u) => u.id));
    return {
      users: users.map((u) => ({ ...toPublicUser(u), ...(u.role === 'USER' ? { storeIds: byUser.get(u.id) ?? [] } : {}) })),
    };
  }

  /** Trả mật khẩu tạm đúng một lần; hệ thống không lưu bản rõ. */
  @Post()
  async create(@Body() dto: CreateUserDto, @CurrentUser() me: AuthUser) {
    const { user, tempPassword } = await this.users.create(dto, me.id);
    return { user: toPublicUser(user), tempPassword };
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto, @CurrentUser() me: AuthUser) {
    return { user: toPublicUser(await this.users.update(id, dto, me.id)) };
  }

  @Post(':id/lock')
  @HttpCode(200)
  async lock(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return { user: toPublicUser(await this.users.lock(id, me.id)) };
  }

  @Post(':id/unlock')
  @HttpCode(200)
  async unlock(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return { user: toPublicUser(await this.users.unlock(id, me.id)) };
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  async resetPassword(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    const { user, tempPassword } = await this.users.resetPassword(id, me.id);
    return { user: toPublicUser(user), tempPassword };
  }

  /** Đặt lại toàn bộ danh sách store User được dùng. */
  @Put(':id/stores')
  async setStores(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetUserStoresDto, @CurrentUser() me: AuthUser) {
    return { storeIds: await this.access.setUserStores(id, dto.storeIds, me.id) };
  }
}
