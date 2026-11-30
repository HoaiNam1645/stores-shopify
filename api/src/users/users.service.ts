import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Role, type User } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { hashPassword } from '../auth/password.js';
import { generateTempPassword } from '../common/crypto.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateUserDto, UpdateUserDto } from './users.dto.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<User[]> {
    return this.prisma.user.findMany({ orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] });
  }

  async create(dto: CreateUserDto, actorId: string): Promise<{ user: User; tempPassword: string }> {
    const tempPassword = generateTempPassword();
    try {
      const user = await this.prisma.user.create({
        data: {
          name: dto.name,
          email: dto.email,
          role: dto.role,
          passwordHash: await hashPassword(tempPassword),
          mustChangePassword: true,
        },
      });
      await this.audit.record({ actorId, action: 'user.created', targetType: 'user', targetId: user.id, meta: { role: user.role } });
      return { user, tempPassword };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Email này đã có tài khoản');
      }
      throw err;
    }
  }

  async update(id: string, dto: UpdateUserDto, actorId: string): Promise<User> {
    const target = await this.get(id);
    const data: Prisma.UserUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.role !== undefined && dto.role !== target.role) {
      if (id === actorId) throw new BadRequestException('Không thể tự đổi role của chính mình');
      if (target.role === 'ADMIN') await this.assertAnotherActiveAdmin(id);
      data.role = dto.role;
      data.tokenVersion = { increment: 1 };
    }
    const user = await this.prisma.user.update({ where: { id }, data });
    if (data.role === 'ADMIN') {
      // Admin dùng mọi store; bỏ gán cũ để nếu hạ quyền sau này không âm thầm có lại quyền cũ.
      await this.prisma.storeMember.deleteMany({ where: { userId: id } });
    }
    await this.audit.record({
      actorId,
      action: 'user.updated',
      targetType: 'user',
      targetId: id,
      meta: { name: dto.name ?? null, role: dto.role ?? null, previousRole: target.role },
    });
    return user;
  }

  async lock(id: string, actorId: string): Promise<User> {
    if (id === actorId) throw new BadRequestException('Không thể tự khoá tài khoản của mình');
    const target = await this.get(id);
    if (target.status === 'LOCKED') return target;
    if (target.role === 'ADMIN') await this.assertAnotherActiveAdmin(id);
    const user = await this.prisma.user.update({
      where: { id },
      data: { status: 'LOCKED', tokenVersion: { increment: 1 } },
    });
    await this.audit.record({ actorId, action: 'user.locked', targetType: 'user', targetId: id });
    return user;
  }

  async unlock(id: string, actorId: string): Promise<User> {
    await this.get(id);
    const user = await this.prisma.user.update({
      where: { id },
      data: { status: 'ACTIVE', failedLoginCount: 0, loginLockedUntil: null },
    });
    await this.audit.record({ actorId, action: 'user.unlocked', targetType: 'user', targetId: id });
    return user;
  }

  async resetPassword(id: string, actorId: string): Promise<{ user: User; tempPassword: string }> {
    if (id === actorId) throw new BadRequestException('Dùng chức năng Đổi mật khẩu cho tài khoản của mình');
    await this.get(id);
    const tempPassword = generateTempPassword();
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash: await hashPassword(tempPassword),
        mustChangePassword: true,
        tokenVersion: { increment: 1 },
        failedLoginCount: 0,
        loginLockedUntil: null,
      },
    });
    await this.audit.record({ actorId, action: 'user.password_reset', targetType: 'user', targetId: id });
    return { user, tempPassword };
  }

  private async get(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
    return user;
  }

  /** Hệ thống luôn phải còn ít nhất một Admin đang hoạt động. */
  private async assertAnotherActiveAdmin(exceptId: string): Promise<void> {
    const others = await this.prisma.user.count({
      where: { role: 'ADMIN' satisfies Role, status: 'ACTIVE', id: { not: exceptId } },
    });
    if (others === 0) throw new BadRequestException('Phải còn ít nhất một Admin đang hoạt động');
  }
}
