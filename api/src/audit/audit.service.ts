import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

export interface AuditEntry {
  actorId: string | null;
  action: string;
  targetType: 'user' | 'store' | 'auth' | 'template' | 'keyword' | 'listing_batch' | 'listing' | 'archive_run' | 'archive_card' | 'archive_board' | 'mockup_scene' | 'mockup_render' | 'collection' | 'menu';
  targetId?: string | null;
  meta?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: entry.actorId,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId ?? null,
          meta: entry.meta,
        },
      });
    } catch (err) {
      // Audit không được làm hỏng thao tác chính.
      this.logger.error(`Không ghi được audit ${entry.action}`, err as Error);
    }
  }
}
