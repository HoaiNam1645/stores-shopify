import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SessionPayload } from './auth.types.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.js';

export const MAX_FAILED_LOGINS = 5;
export const LOGIN_LOCK_MINUTES = 15;
const INVALID = 'Email hoặc mật khẩu không đúng';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(email: string, password: string, now = new Date()): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await verifyPassword(password, DUMMY_HASH);
      throw new UnauthorizedException(INVALID);
    }
    if (user.status === 'LOCKED') {
      throw new HttpException('Tài khoản đã bị khoá. Liên hệ Admin.', HttpStatus.FORBIDDEN);
    }
    if (user.loginLockedUntil && user.loginLockedUntil > now) {
      const minutes = Math.ceil((user.loginLockedUntil.getTime() - now.getTime()) / 60000);
      throw new HttpException(
        `Đăng nhập sai quá ${MAX_FAILED_LOGINS} lần. Thử lại sau ${minutes} phút.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const ok = await verifyPassword(password, user.passwordHash);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: lock ? 0 : failed,
          loginLockedUntil: lock ? new Date(now.getTime() + LOGIN_LOCK_MINUTES * 60000) : null,
        },
      });
      if (lock) {
        await this.audit.record({ actorId: null, action: 'auth.login_locked', targetType: 'user', targetId: user.id });
      }
      throw new UnauthorizedException(INVALID);
    }

    return this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, loginLockedUntil: null, lastLoginAt: now },
    });
  }

  signSession(user: Pick<User, 'id' | 'tokenVersion'>): Promise<string> {
    const payload: SessionPayload = { sub: user.id, ver: user.tokenVersion };
    return this.jwt.signAsync(payload);
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<User> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new BadRequestException('Mật khẩu hiện tại không đúng');
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại');
    }
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: await hashPassword(newPassword),
        mustChangePassword: false,
        tokenVersion: { increment: 1 },
      },
    });
    await this.audit.record({ actorId: userId, action: 'auth.password_changed', targetType: 'user', targetId: userId });
    return updated;
  }
}
