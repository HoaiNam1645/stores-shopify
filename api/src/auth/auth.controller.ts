import { Body, Controller, Get, HttpCode, Inject, Post, Res } from '@nestjs/common';
import type { User } from '@prisma/client';
import type { Response } from 'express';
import { APP_ENV, type AppEnv } from '../common/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ChangePasswordDto, LoginDto } from './auth.dto.js';
import { AuthService } from './auth.service.js';
import { SESSION_COOKIE, toPublicUser, type AuthUser } from './auth.types.js';
import { AllowPendingPassword, CurrentUser, Public } from './decorators.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.login(dto.email, dto.password);
    await this.setSession(res, user);
    return { user: toPublicUser(user) };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @AllowPendingPassword()
  @Get('me')
  async me(@CurrentUser() current: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.id } });
    return { user: toPublicUser(user) };
  }

  @AllowPendingPassword()
  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() current: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.auth.changePassword(current.id, dto.currentPassword, dto.newPassword);
    // tokenVersion vừa tăng: cấp phiên mới cho thiết bị đang dùng, các phiên khác bị đăng xuất.
    await this.setSession(res, user);
    return { user: toPublicUser(user) };
  }

  private async setSession(res: Response, user: User) {
    const token = await this.auth.signSession(user);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.cookieSecure,
      path: '/',
      maxAge: this.env.sessionHours * 3600 * 1000,
    });
  }
}
