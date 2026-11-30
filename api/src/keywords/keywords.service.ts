import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type BannedKeyword } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findKeywordHits, normalizeKeyword, type KeywordHit, type KeywordRule, type TextField } from './keyword-matcher.js';

export const MAX_PHRASE_LENGTH = 100;
export const MAX_BULK_LINES = 1000;
export const DEFAULT_GROUPS = ['Thương hiệu', 'Bản quyền nhân vật', 'Khác'];

const level = z.enum(['BLOCK', 'WARN'], { message: 'Mức phải là BLOCK (chặn đăng) hoặc WARN (chỉ cảnh báo)' });
const group = z.string().trim().min(1, 'Nhập nhóm').max(50, 'Tên nhóm tối đa 50 ký tự');

export const createKeywordsSchema = z.object({
  /** Mỗi dòng một từ khoá (dán từ Excel/Sheets được). */
  text: z.string().max(200_000, 'Nội dung quá dài'),
  group,
  level,
});

export const updateKeywordSchema = z
  .object({
    phrase: z.string().trim().min(1, 'Nhập từ khoá').max(MAX_PHRASE_LENGTH, `Từ khoá tối đa ${MAX_PHRASE_LENGTH} ký tự`).optional(),
    group: group.optional(),
    level: level.optional(),
  })
  .refine((v) => v.phrase !== undefined || v.group !== undefined || v.level !== undefined, 'Không có gì để sửa');

export const checkTextSchema = z.object({ text: z.string().max(100_000, 'Văn bản quá dài') });

export type SkipReason = 'empty' | 'too_long' | 'duplicate_in_input' | 'exists';

export interface CreateResult {
  created: KeywordView[];
  skipped: { phrase: string; reason: SkipReason; existing?: string }[];
}

export interface KeywordView {
  id: string;
  phrase: string;
  group: string;
  level: BannedKeyword['level'];
  createdBy: { id: string; name: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

const withCreator = { createdBy: { select: { id: true, name: true } } } satisfies Prisma.BannedKeywordInclude;
type Row = Prisma.BannedKeywordGetPayload<{ include: typeof withCreator }>;

function view(k: Row): KeywordView {
  return {
    id: k.id,
    phrase: k.phrase,
    group: k.group,
    level: k.level,
    createdBy: k.createdBy,
    createdAt: k.createdAt,
    updatedAt: k.updatedAt,
  };
}

@Injectable()
export class KeywordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<{ keywords: KeywordView[]; groups: string[] }> {
    const rows = await this.prisma.bannedKeyword.findMany({ include: withCreator, orderBy: [{ createdAt: 'desc' }, { phrase: 'asc' }] });
    const groups = [...new Set([...DEFAULT_GROUPS, ...rows.map((r) => r.group)])];
    return { keywords: rows.map(view), groups };
  }

  /**
   * Thêm nhiều từ khoá một lần. Không lỗi cả lô vì một dòng hỏng: dòng rỗng, quá dài,
   * trùng trong lô hoặc đã có thì bỏ qua và báo lý do.
   */
  async createMany(input: unknown, actorId: string): Promise<CreateResult> {
    const dto = parseOrThrow(createKeywordsSchema, input);
    const lines = dto.text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
    if (lines.length > MAX_BULK_LINES) {
      throw new BadRequestException([`Mỗi lần thêm tối đa ${MAX_BULK_LINES} từ khoá (đang có ${lines.length})`]);
    }
    if (!lines.length) throw new BadRequestException(['Nhập ít nhất một từ khoá']);

    const skipped: CreateResult['skipped'] = [];
    const candidates = new Map<string, string>();
    for (const phrase of lines) {
      const normalized = normalizeKeyword(phrase);
      if (phrase.length > MAX_PHRASE_LENGTH) skipped.push({ phrase, reason: 'too_long' });
      else if (!normalized) skipped.push({ phrase, reason: 'empty' });
      else if (candidates.has(normalized)) skipped.push({ phrase, reason: 'duplicate_in_input', existing: candidates.get(normalized) });
      else candidates.set(normalized, phrase);
    }

    const existing = await this.prisma.bannedKeyword.findMany({
      where: { normalized: { in: [...candidates.keys()] } },
      select: { normalized: true, phrase: true },
    });
    for (const e of existing) {
      skipped.push({ phrase: candidates.get(e.normalized)!, reason: 'exists', existing: e.phrase });
      candidates.delete(e.normalized);
    }

    // skipDuplicates chống trường hợp hai Admin thêm cùng lúc.
    await this.prisma.bannedKeyword.createMany({
      data: [...candidates].map(([normalized, phrase]) => ({ phrase, normalized, group: dto.group, level: dto.level, createdById: actorId })),
      skipDuplicates: true,
    });
    const created = await this.prisma.bannedKeyword.findMany({
      where: { normalized: { in: [...candidates.keys()] }, createdById: actorId },
      include: withCreator,
      orderBy: { phrase: 'asc' },
    });
    const createdSet = new Set(created.map((c) => c.normalized));
    for (const [normalized, phrase] of candidates) if (!createdSet.has(normalized)) skipped.push({ phrase, reason: 'exists' });

    if (created.length) {
      await this.audit.record({
        actorId,
        action: 'keyword.create',
        targetType: 'keyword',
        meta: { count: created.length, group: dto.group, level: dto.level, phrases: created.slice(0, 50).map((c) => c.phrase) },
      });
    }
    return { created: created.map(view), skipped };
  }

  async update(id: string, input: unknown, actorId: string): Promise<KeywordView> {
    const dto = parseOrThrow(updateKeywordSchema, input);
    const before = await this.prisma.bannedKeyword.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Không tìm thấy từ khoá');

    const data: Prisma.BannedKeywordUpdateInput = {};
    if (dto.phrase !== undefined && dto.phrase !== before.phrase) {
      const normalized = normalizeKeyword(dto.phrase);
      if (!normalized) throw new BadRequestException(['phrase: Từ khoá phải có chữ hoặc số']);
      data.phrase = dto.phrase;
      data.normalized = normalized;
    }
    if (dto.group !== undefined) data.group = dto.group;
    if (dto.level !== undefined) data.level = dto.level;

    try {
      const k = await this.prisma.bannedKeyword.update({ where: { id }, data, include: withCreator });
      await this.audit.record({
        actorId,
        action: 'keyword.update',
        targetType: 'keyword',
        targetId: id,
        meta: { before: { phrase: before.phrase, group: before.group, level: before.level }, after: { phrase: k.phrase, group: k.group, level: k.level } },
      });
      return view(k);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Từ khoá này đã có trong danh sách');
      }
      throw err;
    }
  }

  async remove(id: string, actorId: string): Promise<void> {
    const k = await this.prisma.bannedKeyword.findUnique({ where: { id } });
    if (!k) throw new NotFoundException('Không tìm thấy từ khoá');
    await this.prisma.bannedKeyword.delete({ where: { id } });
    await this.audit.record({ actorId, action: 'keyword.delete', targetType: 'keyword', targetId: id, meta: { phrase: k.phrase, group: k.group, level: k.level } });
  }

  async rules(): Promise<KeywordRule[]> {
    return this.prisma.bannedKeyword.findMany({ select: { id: true, phrase: true, normalized: true, level: true, group: true } });
  }

  /** Dùng ở bước kiểm tra trước khi đăng: trả mọi chỗ khớp trong các trường. */
  async check(fields: TextField[]): Promise<KeywordHit[]> {
    return findKeywordHits(await this.rules(), fields);
  }

  async checkText(input: unknown): Promise<KeywordHit[]> {
    const { text } = parseOrThrow(checkTextSchema, input);
    return this.check([{ field: 'text', label: 'Văn bản thử', text }]);
  }
}
