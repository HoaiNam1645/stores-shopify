import type { Role, User } from '@prisma/client';
import type { Request } from 'express';

export const SESSION_COOKIE = 'mc_session';

export interface SessionPayload {
  sub: string;
  ver: number;
}

/** Người dùng đã xác thực, gắn vào request bởi AuthGuard. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
}

export type AuthedRequest = Request & { user?: AuthUser };

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: User['status'];
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export function toPublicUser(u: User): PublicUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    status: u.status,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}
