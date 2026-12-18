import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Template } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShopifyClient } from '../stores/shopify.client.js';
import { StoresService } from '../stores/stores.service.js';
import {
  createTemplateSchema,
  previewSchema,
  templateConfigSchema,
  updateTemplateSchema,
  type TemplateConfig,
} from './template-config.js';
import { toShopifyCsv } from './template-csv.js';
import { ImportError, importTemplates } from './template-import.js';
import { analyze, contentTokens, renderContent, skuTokens, slugify, type Analysis } from './template-engine.js';
import { TEMPLATE_PRESETS } from './template-presets.js';

export { parseOrThrow } from '../common/zod.js';
import { parseOrThrow } from '../common/zod.js';

const SAMPLE_PRODUCT_CODE = '0001';

export interface TemplateSummary {
  id: string;
  name: string;
  code: string;
  kind: string;
  status: Template['status'];
  version: number;
  updatedAt: Date;
  optionNames: string[];
  groupCount: number;
  variantCount: number;
  priceMin: number | null;
  priceMax: number | null;
  personalizationFields: number;
  errorCount: number;
  /** Sản phẩm đã đăng còn trên store (hoặc đang chờ đăng); > 0 thì không xoá được template. */
  listingCount: number;
}

/**
 * Lượt đăng còn cần template: đang chờ đăng, hoặc đã có sản phẩm trên store chưa bị xoá.
 * Mất template thì không sửa lại được sản phẩm đó. Đăng lỗi chưa tạo sản phẩm, hoặc đã xoá trên store, thì không tính.
 */
const LIVE_LISTING: Prisma.ListingWhereInput = {
  targets: {
    some: {
      OR: [
        { status: { in: ['QUEUED', 'RUNNING'] } },
        { productId: { not: null }, OR: [{ shopStatus: null }, { shopStatus: { not: 'DELETED' } }] },
      ],
    },
  },
};

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly stores: StoresService,
    private readonly shopify: ShopifyClient,
  ) {}

  /** Cấu hình đã lưu, chạy lại qua schema để có đủ giá trị mặc định nếu schema thêm trường mới. */
  config(t: Template): TemplateConfig {
    const r = templateConfigSchema.safeParse(t.config);
    if (!r.success) throw new BadRequestException(`Cấu hình template ${t.code} không hợp lệ, cần sửa lại`);
    return r.data;
  }

  analyzeTemplate(t: Template, productCode = SAMPLE_PRODUCT_CODE): Analysis {
    return analyze(this.config(t), { templateCode: t.code, productCode });
  }

  async list(user: AuthUser, includeArchived: boolean): Promise<TemplateSummary[]> {
    const where: Prisma.TemplateWhereInput =
      user.role === 'ADMIN' && includeArchived ? {} : { status: 'ACTIVE' };
    const rows = await this.prisma.template.findMany({ where, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }] });
    const used = await this.prisma.listing.groupBy({ by: ['templateId'], where: { templateId: { in: rows.map((t) => t.id) }, ...LIVE_LISTING }, _count: { _all: true } });
    const listingCounts = new Map(used.map((u) => [u.templateId, u._count._all]));
    return rows.map((t) => {
      const config = this.config(t);
      const a = analyze(config, { templateCode: t.code, productCode: SAMPLE_PRODUCT_CODE });
      return {
        id: t.id,
        name: t.name,
        code: t.code,
        kind: t.kind,
        status: t.status,
        version: t.version,
        updatedAt: t.updatedAt,
        optionNames: config.options.map((o) => o.name),
        groupCount: config.groups.length,
        variantCount: a.variantCount,
        priceMin: a.priceMin,
        priceMax: a.priceMax,
        personalizationFields: config.personalization.enabled ? config.personalization.fields.length : 0,
        errorCount: a.errors.length,
        listingCount: listingCounts.get(t.id) ?? 0,
      };
    });
  }

  async get(id: string, user: AuthUser): Promise<Template> {
    const t = await this.prisma.template.findUnique({ where: { id } });
    if (!t || (user.role !== 'ADMIN' && t.status !== 'ACTIVE')) throw new NotFoundException('Không tìm thấy template');
    return t;
  }

  async kinds(): Promise<string[]> {
    const rows = await this.prisma.template.findMany({ distinct: ['kind'], select: { kind: true }, where: { kind: { not: '' } } });
    return rows.map((r) => r.kind).sort((a, b) => a.localeCompare(b, 'vi'));
  }

  presets() {
    return TEMPLATE_PRESETS.map((p) => ({ id: p.id, name: p.name, kind: p.kind, code: p.code, description: p.description }));
  }

  presetConfig(id: string): TemplateConfig {
    const p = TEMPLATE_PRESETS.find((x) => x.id === id);
    if (!p) throw new NotFoundException('Không có mẫu này');
    return templateConfigSchema.parse(p.config);
  }

  async create(body: unknown, actor: AuthUser): Promise<Template> {
    const input = parseOrThrow(createTemplateSchema, body);
    try {
      const t = await this.prisma.template.create({
        data: {
          name: input.name,
          code: input.code.toUpperCase(),
          kind: input.kind,
          notes: input.notes,
          config: input.config as Prisma.InputJsonValue,
          createdById: actor.id,
          updatedById: actor.id,
        },
      });
      await this.audit.record({ actorId: actor.id, action: 'template.created', targetType: 'template', targetId: t.id, meta: { code: t.code } });
      return t;
    } catch (err) {
      throw this.mapUnique(err);
    }
  }

  async update(id: string, body: unknown, actor: AuthUser): Promise<Template> {
    const input = parseOrThrow(updateTemplateSchema, body);
    await this.get(id, actor);
    try {
      // Chỉ ghi khi version khớp: hai Admin cùng sửa thì người lưu sau được báo, không ghi đè lặng lẽ.
      const res = await this.prisma.template.updateMany({
        where: { id, version: input.version },
        data: {
          name: input.name,
          code: input.code.toUpperCase(),
          kind: input.kind,
          notes: input.notes,
          config: input.config as Prisma.InputJsonValue,
          version: { increment: 1 },
          updatedById: actor.id,
        },
      });
      if (res.count === 0) {
        throw new ConflictException('Template vừa được người khác sửa. Tải lại để xem bản mới rồi sửa tiếp.');
      }
    } catch (err) {
      throw this.mapUnique(err);
    }
    await this.audit.record({ actorId: actor.id, action: 'template.updated', targetType: 'template', targetId: id, meta: { version: input.version + 1 } });
    return this.prisma.template.findUniqueOrThrow({ where: { id } });
  }

  async duplicate(id: string, actor: AuthUser): Promise<Template> {
    const src = await this.get(id, actor);
    const base = src.code.replace(/-\d+$/, '');
    let code = `${base}-2`;
    for (let n = 2; await this.prisma.template.findUnique({ where: { code } }); n++) code = `${base}-${n}`;
    const t = await this.prisma.template.create({
      data: {
        name: `${src.name} (bản sao)`,
        code,
        kind: src.kind,
        notes: src.notes,
        config: src.config as Prisma.InputJsonValue,
        createdById: actor.id,
        updatedById: actor.id,
      },
    });
    await this.audit.record({ actorId: actor.id, action: 'template.duplicated', targetType: 'template', targetId: t.id, meta: { from: src.id } });
    return t;
  }

  async setStatus(id: string, status: 'ACTIVE' | 'ARCHIVED', actor: AuthUser): Promise<Template> {
    await this.get(id, actor);
    const t = await this.prisma.template.update({ where: { id }, data: { status, updatedById: actor.id } });
    await this.audit.record({ actorId: actor.id, action: status === 'ARCHIVED' ? 'template.archived' : 'template.restored', targetType: 'template', targetId: id });
    return t;
  }

  /** Xoá hẳn template không còn dùng (đang dùng hay đã lưu trữ đều được). Còn sản phẩm trên store thì chỉ lưu trữ được. */
  async remove(id: string, actor: AuthUser): Promise<void> {
    const t = await this.get(id, actor);
    const listings = await this.prisma.listing.count({ where: { templateId: id, ...LIVE_LISTING } });
    if (listings) {
      throw new ConflictException(`Không xoá được ${t.code}: còn ${listings} sản phẩm đăng từ template này, xoá thì không sửa lại được. Hãy lưu trữ thay vì xoá.`);
    }
    const preparing = await this.prisma.listingBatchItem.count({
      where: { status: { in: ['PENDING', 'PREPARING'] }, OR: [{ templateId: id }, { templateId: null, batch: { templateId: id } }] },
    });
    if (preparing) throw new ConflictException(`Không xoá được ${t.code}: lô đăng hàng loạt đang chạy còn ${preparing} sản phẩm dùng template này.`);
    await this.prisma.template.delete({ where: { id } });
    await this.audit.record({ actorId: actor.id, action: 'template.deleted', targetType: 'template', targetId: id, meta: { code: t.code } });
  }

  /** Xem trước khi đang sửa (chưa lưu): toàn bộ biến thể, lỗi, cảnh báo, nội dung đã điền biến. */
  preview(body: unknown) {
    const input = parseOrThrow(previewSchema, body);
    const templateCode = input.code.toUpperCase() || 'CODE';
    const analysis = analyze(input.config, { templateCode, productCode: SAMPLE_PRODUCT_CODE });
    const content = renderContent(input.config, analysis, {
      title: input.sampleTitle || input.name || 'Tên sản phẩm',
      templateName: input.name,
      templateCode,
      storeName: 'Tên store',
    });
    return {
      analysis,
      content,
      tokens: { sku: skuTokens(input.config), content: contentTokens(input.config) },
      sampleProductCode: SAMPLE_PRODUCT_CODE,
    };
  }

  async exportCsv(id: string, title: string, actor: AuthUser): Promise<{ filename: string; csv: string }> {
    const t = await this.get(id, actor);
    const config = this.config(t);
    const analysis = analyze(config, { templateCode: t.code, productCode: SAMPLE_PRODUCT_CODE });
    if (analysis.errors.length) throw new BadRequestException(['Template còn lỗi, sửa trước khi xuất CSV', ...analysis.errors.map((e) => e.message)]);
    const productTitle = title.trim() || `${t.name} – sản phẩm mẫu`;
    const content = renderContent(config, analysis, { title: productTitle, templateName: t.name, templateCode: t.code });
    return { filename: `template-${slugify(t.code)}.csv`, csv: toShopifyCsv(config, analysis, content, productTitle) };
  }

  /**
   * Nhập template từ JSON (xem template-import.ts): trả bản nháp để Admin xem lại rồi mới tạo.
   * Tra tên danh mục Shopify thật nếu có store đang kết nối; gợi ý mã template còn trống.
   */
  async importPreview(body: unknown) {
    const json = body && typeof body === 'object' && 'json' in body ? (body as { json: unknown }).json : body;
    if (json === undefined || json === null || json === '') throw new BadRequestException(['Dán JSON hoặc chọn file .json']);
    let items;
    try {
      items = importTemplates(json);
    } catch (err) {
      if (err instanceof ImportError) throw new BadRequestException([err.message]);
      throw err;
    }
    const names = await this.categoryNames(items.map((t) => t.report.categoryId).filter((x): x is string => !!x));
    const existing = new Set((await this.prisma.template.findMany({ select: { code: true } })).map((t) => t.code));
    const reserved = new Set<string>();
    return {
      templates: items.map((t) => {
        let code = t.code;
        for (let n = 2; existing.has(code) || reserved.has(code); n++) code = `${t.code.replace(/-\d+$/, '').slice(0, 16)}-${n}`;
        reserved.add(code);
        const cat = t.config.defaults.category;
        const fullName = cat ? names.get(cat.id) : undefined;
        const config = cat && fullName ? { ...t.config, defaults: { ...t.config.defaults, category: { id: cat.id, name: fullName } } } : t.config;
        const warnings = [...t.report.warnings];
        if (cat && names.size && !fullName) warnings.push(`Không tìm thấy danh mục ${cat.id} trong taxonomy Shopify`);
        const a = analyze(config, { templateCode: code, productCode: SAMPLE_PRODUCT_CODE });
        return {
          ...t,
          code,
          codeChanged: code !== t.code ? t.code : null,
          config,
          report: { ...t.report, warnings, categoryName: fullName ?? null },
          summary: { variantCount: a.variantCount, priceMin: a.priceMin, priceMax: a.priceMax, groups: config.groups.length, errors: a.errors.length },
          variants: a.variants.filter((v) => !v.disabled).slice(0, 200).map((v) => ({ key: v.key, sku: v.sku, price: v.price, compareAtPrice: v.compareAtPrice, groupName: v.groupName })),
        };
      }),
    };
  }

  /** Tên đầy đủ của danh mục theo id (bỏ qua nếu chưa có store kết nối). */
  private async categoryNames(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!ids.length) return out;
    const store = await this.prisma.store.findFirst({ where: { status: 'CONNECTED' }, orderBy: { createdAt: 'asc' } });
    if (!store) return out;
    try {
      const { domain, token } = await this.stores.getAccessToken(store.id);
      const r = await this.shopify.graphql<{ nodes: ({ id: string; fullName: string } | null)[] }>(
        domain,
        token,
        'query($ids: [ID!]!) { nodes(ids: $ids) { ... on TaxonomyCategory { id fullName } } }',
        { ids: [...new Set(ids)] },
      );
      for (const n of r.data?.nodes ?? []) if (n?.id) out.set(n.id, n.fullName);
    } catch {
      // Không tra được thì giữ id; Admin chọn lại danh mục trong trình sửa.
    }
    return out;
  }

  /** Tìm danh mục chuẩn Shopify qua một store đang kết nối (taxonomy giống nhau ở mọi store). */
  async searchTaxonomy(q: string): Promise<{ id: string; name: string; fullName: string; isLeaf: boolean }[]> {
    const store = await this.prisma.store.findFirst({ where: { status: 'CONNECTED' }, orderBy: { createdAt: 'asc' } });
    if (!store) throw new BadRequestException('Cần ít nhất một store đang kết nối để tìm danh mục Shopify');
    const { domain, token } = await this.stores.getAccessToken(store.id);
    const r = await this.shopify.graphql<{ taxonomy: { categories: { nodes: { id: string; name: string; fullName: string; isLeaf: boolean }[] } } }>(
      domain,
      token,
      'query($q: String!) { taxonomy { categories(first: 20, search: $q) { nodes { id name fullName isLeaf } } } }',
      { q },
    );
    return r.data?.taxonomy.categories.nodes ?? [];
  }

  private mapUnique(err: unknown): unknown {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return new ConflictException('Mã template đã được dùng');
    }
    return err;
  }
}
