import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@prisma/client';
import type { AuthUser, AuthedRequest } from './auth.types.js';

export const IS_PUBLIC = 'mc:isPublic';
export const ROLES = 'mc:roles';
export const ALLOW_PENDING_PASSWORD = 'mc:allowPendingPassword';

/** Không cần đăng nhập. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Chỉ các role được liệt kê. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

/** Cho phép gọi cả khi người dùng còn phải đổi mật khẩu tạm. */
export const AllowPendingPassword = () => SetMetadata(ALLOW_PENDING_PASSWORD, true);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.user) throw new Error('CurrentUser dùng trên route không có AuthGuard');
  return req.user;
});
