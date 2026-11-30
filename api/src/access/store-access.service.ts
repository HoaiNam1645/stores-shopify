import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Quyền dùng store: Admin dùng mọi store; User chỉ dùng store được Admin gán.
 * Mọi module làm việc với một store cụ thể (đăng sản phẩm, lịch sử, thống kê…) phải đi qua đây.
 */
@Injectable()
export class StoreAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Điều kiện lọc store theo người dùng. */
  storeFilter(user: Pick<AuthUser, 'id' | 'role'>): Prisma.StoreWhereInput {
    return user.role === 'ADMIN' ? {} : { members: { some: { userId: user.id } } };
  }

  async canAccess(user: Pick<AuthUser, 'id' | 'role'>, storeId: string): Promise<boolean> {
    if (user.role === 'ADMIN') return (await this.prisma.store.count({ where: { id: storeId } })) > 0;
    return (await this.prisma.storeMember.count({ where: { storeId, userId: user.id } })) > 0;
  }

  /** 404 thay vì 403 để User không dò được store của người khác. */
  async assertAccess(user: Pick<AuthUser, 'id' | 'role'>, storeId: string): Promise<void> {
    if (!(await this.canAccess(user, storeId))) throw new NotFoundException('Không tìm thấy store');
  }

  async storeIdsByUser(userIds: string[]): Promise<Map<string, string[]>> {
    const rows = await this.prisma.storeMember.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, storeId: true },
    });
    const map = new Map<string, string[]>();
    for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), r.storeId]);
    return map;
  }

  async membersOf(storeId: string) {
    await this.storeOrThrow(storeId);
    const rows = await this.prisma.storeMember.findMany({
      where: { storeId },
      include: { user: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => r.user);
  }

  /** Đặt lại toàn bộ danh sách User được dùng một store. */
  async setStoreMembers(storeId: string, userIds: string[], actorId: string) {
    await this.storeOrThrow(storeId);
    const ids = [...new Set(userIds)];
    await this.assertAssignableUsers(ids);
    const current = (await this.prisma.storeMember.findMany({ where: { storeId }, select: { userId: true } })).map((m) => m.userId);
    const added = ids.filter((id) => !current.includes(id));
    const removed = current.filter((id) => !ids.includes(id));
    await this.prisma.$transaction([
      this.prisma.storeMember.deleteMany({ where: { storeId, userId: { in: removed } } }),
      this.prisma.storeMember.createMany({
        data: added.map((userId) => ({ storeId, userId, assignedById: actorId })),
        skipDuplicates: true,
      }),
    ]);
    if (added.length || removed.length) {
      await this.audit.record({ actorId, action: 'store.members_updated', targetType: 'store', targetId: storeId, meta: { added, removed } });
    }
    return this.membersOf(storeId);
  }

  /** Đặt lại toàn bộ danh sách store một User được dùng. */
  async setUserStores(userId: string, storeIds: string[], actorId: string): Promise<string[]> {
    const ids = [...new Set(storeIds)];
    await this.assertAssignableUsers([userId], true);
    const found = await this.prisma.store.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException('Có store không tồn tại');
    const current = (await this.prisma.storeMember.findMany({ where: { userId }, select: { storeId: true } })).map((m) => m.storeId);
    const added = ids.filter((id) => !current.includes(id));
    const removed = current.filter((id) => !ids.includes(id));
    await this.prisma.$transaction([
      this.prisma.storeMember.deleteMany({ where: { userId, storeId: { in: removed } } }),
      this.prisma.storeMember.createMany({
        data: added.map((storeId) => ({ storeId, userId, assignedById: actorId })),
        skipDuplicates: true,
      }),
    ]);
    if (added.length || removed.length) {
      await this.audit.record({ actorId, action: 'user.stores_updated', targetType: 'user', targetId: userId, meta: { added, removed } });
    }
    return ids;
  }

  private async storeOrThrow(storeId: string): Promise<void> {
    if (!(await this.prisma.store.count({ where: { id: storeId } }))) throw new NotFoundException('Không tìm thấy store');
  }

  /** `fromPath`: ID nằm trên đường dẫn (/users/:id/stores) thì thiếu là 404; nằm trong body thì là 400. */
  private async assertAssignableUsers(ids: string[], fromPath = false): Promise<void> {
    if (!ids.length) return;
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true } });
    if (users.length !== ids.length) {
      throw fromPath ? new NotFoundException('Không tìm thấy tài khoản') : new BadRequestException('Có tài khoản không tồn tại');
    }
    if (users.some((u) => u.role === 'ADMIN')) {
      throw new BadRequestException('Admin đã dùng được mọi store, không cần gán');
    }
  }
}
