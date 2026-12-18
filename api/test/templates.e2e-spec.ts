import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SuperAgentTest } from 'supertest';
import { SHOPIFY_CSV_COLUMNS } from '../src/templates/template-csv.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;

/** Đọc CSV có trường trong ngoặc kép (dấu phẩy, xuống dòng, "" bên trong). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetDb(ctx.prisma);
  ctx.shopify.reset();
});

async function admin(): Promise<SuperAgentTest> {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
  return loginAs(ctx.app, 'admin@x.com') as unknown as Promise<SuperAgentTest>;
}

async function createFromPreset(agent: SuperAgentTest, preset = 'shirt', code = 'TS') {
  const { body } = await agent.get(`/api/templates/presets/${preset}`).expect(200);
  const res = await agent.post('/api/templates').send({ name: 'Áo thun cơ bản', code, kind: 'Áo', config: body.config }).expect(201);
  return res.body.template;
}

describe('Template: tạo và đọc', () => {
  it('có các mẫu khởi đầu; tạo từ mẫu áo thun ra đúng số biến thể', async () => {
    const a = await admin();
    const presets = await a.get('/api/templates/presets').expect(200);
    expect(presets.body.presets.map((p: { id: string }) => p.id)).toEqual(['shirt', 'mug', 'calendar', 'blank']);

    const t = await createFromPreset(a);
    expect(t).toMatchObject({ code: 'TS', status: 'ACTIVE', version: 1 });
    const detail = await a.get(`/api/templates/${t.id}`).expect(200);
    // Unisex 4 màu × 6 size + Women 4 × 5 + Hoodie 4 × 6
    expect(detail.body.summary.variantCount).toBe(24 + 20 + 24);
    expect(detail.body.summary.errors).toEqual([]);
  });

  it('mọi mẫu khởi đầu đều hợp lệ', async () => {
    const a = await admin();
    for (const [preset, code] of [['shirt', 'A'], ['mug', 'B'], ['calendar', 'C'], ['blank', 'D']]) {
      const t = await createFromPreset(a, preset, code);
      const d = await a.get(`/api/templates/${t.id}`).expect(200);
      expect({ preset, errors: d.body.summary.errors }).toEqual({ preset, errors: [] });
    }
  });

  it('dữ liệu sai trả 400 kèm vị trí lỗi; mã trùng 409', async () => {
    const a = await admin();
    const t = await createFromPreset(a);
    const bad = structuredClone(t.config);
    bad.groups[0].price = -1;
    bad.options[0].key = 'title';
    const res = await a.post('/api/templates').send({ name: 'X', code: 'X1', config: bad }).expect(400);
    expect(res.body.message).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^config\.options\.0\.key: Mã option không được trùng biến hệ thống/),
        'config.groups.0.price: Giá không được âm',
      ]),
    );
    await a.post('/api/templates').send({ name: 'X', code: 'ts', config: t.config }).expect(409);
  });

  it('User chỉ xem template đang dùng, không tạo/sửa được; xem trước được', async () => {
    const a = await admin();
    const t1 = await createFromPreset(a, 'shirt', 'A');
    const t2 = await createFromPreset(a, 'mug', 'B');
    await a.post(`/api/templates/${t2.id}/archive`).expect(200);
    await createUser(ctx.prisma, { email: 'u@x.com' });
    const u = await loginAs(ctx.app, 'u@x.com');

    const list = await u.get('/api/templates?archived=1').expect(200);
    expect(list.body.templates.map((t: { code: string }) => t.code)).toEqual(['A']);
    await u.get(`/api/templates/${t1.id}`).expect(200);
    await u.get(`/api/templates/${t2.id}`).expect(404);
    await u.post('/api/templates').send({ name: 'X', code: 'X', config: t1.config }).expect(403);
    await u.put(`/api/templates/${t1.id}`).send({}).expect(403);
    await u.post('/api/templates/preview').send({ config: t1.config }).expect(200);
  });
});

describe('Template: sửa', () => {
  it('lưu tăng version; lưu bằng version cũ bị từ chối (hai người cùng sửa)', async () => {
    const a = await admin();
    const t = await createFromPreset(a);
    const body = { name: 'Áo thun v2', code: t.code, kind: t.kind, notes: '', config: t.config, version: 1 };
    const r1 = await a.put(`/api/templates/${t.id}`).send(body).expect(200);
    expect(r1.body.template).toMatchObject({ name: 'Áo thun v2', version: 2 });
    const stale = await a.put(`/api/templates/${t.id}`).send({ ...body, name: 'Ghi đè' }).expect(409);
    expect(stale.body.message).toContain('người khác sửa');
    expect((await a.get(`/api/templates/${t.id}`)).body.template.name).toBe('Áo thun v2');
  });

  it('nhân bản tạo mã mới không trùng', async () => {
    const a = await admin();
    const t = await createFromPreset(a);
    const d1 = await a.post(`/api/templates/${t.id}/duplicate`).expect(201);
    const d2 = await a.post(`/api/templates/${t.id}/duplicate`).expect(201);
    expect([d1.body.template.code, d2.body.template.code]).toEqual(['TS-2', 'TS-3']);
    expect(d1.body.template.name).toBe('Áo thun cơ bản (bản sao)');
  });

  it('xoá thẳng được template không dùng; User không xoá được', async () => {
    const a = await admin();
    const t = await createFromPreset(a);
    await createUser(ctx.prisma, { email: 'u@x.com' });
    const u = await loginAs(ctx.app, 'u@x.com');
    await u.delete(`/api/templates/${t.id}`).expect(403);
    await a.delete(`/api/templates/${t.id}`).expect(200);
    await a.get(`/api/templates/${t.id}`).expect(404);
  });

  it('còn sản phẩm trên store hoặc đang chờ đăng thì không xoá được; xoá trên store rồi hoặc đăng lỗi thì xoá được', async () => {
    const a = await admin();
    const t = await createFromPreset(a);
    const l = await ctx.prisma.listing.create({
      data: {
        title: 'Áo', productCode: '0001', handle: 'ao', status: 'DRAFT', templateId: t.id, templateCode: t.code, templateName: t.name, templateVersion: 1, config: {}, input: {}, variantCount: 1,
        targets: { create: { storeName: 'A', storeDomain: 'a.myshopify.com', steps: [] } },
      },
      include: { targets: true },
    });
    const set = (data: object) => ctx.prisma.listingTarget.update({ where: { id: l.targets[0]!.id }, data });
    const count = async () => (await a.get('/api/templates')).body.templates[0].listingCount;

    expect(await count()).toBe(1);
    await a.delete(`/api/templates/${t.id}`).expect(409); // đang chờ đăng
    await set({ status: 'SUCCEEDED', productId: 'gid://shopify/Product/1' });
    const r = await a.delete(`/api/templates/${t.id}`).expect(409); // shopStatus chưa đồng bộ
    expect(r.body.message).toContain('1 sản phẩm');
    await set({ shopStatus: 'ACTIVE' });
    await a.delete(`/api/templates/${t.id}`).expect(409);
    await set({ status: 'FAILED', productId: null, shopStatus: null });
    expect(await count()).toBe(0);
    await set({ status: 'SUCCEEDED', productId: 'gid://shopify/Product/1', shopStatus: 'DELETED' });
    expect(await count()).toBe(0);
    await a.delete(`/api/templates/${t.id}`).expect(200);
    expect((await ctx.prisma.listing.findUniqueOrThrow({ where: { id: l.id } })).templateName).toBe(t.name);
  });

  it('lô đăng hàng loạt đang chuẩn bị còn dùng thì không xoá được', async () => {
    const a = await admin();
    const t = await createFromPreset(a);
    const batch = await ctx.prisma.listingBatch.create({
      data: {
        templateId: t.id, templateName: t.name, status: 'DRAFT', descriptionSource: 'TIKTOK', total: 1,
        items: { create: { position: 0, ideaStoreId: 1, ideaProductId: 'p', title: 'Áo' } }, // dùng template chung của lô
      },
    });
    await a.delete(`/api/templates/${t.id}`).expect(409);
    await ctx.prisma.listingBatchItem.updateMany({ where: { batchId: batch.id }, data: { status: 'FAILED' } });
    await a.delete(`/api/templates/${t.id}`).expect(200);
  });

  it('lưu trữ, khôi phục, xoá template đã lưu trữ', async () => {
    const a = await admin();
    const t = await createFromPreset(a);
    await a.post(`/api/templates/${t.id}/archive`).expect(200);
    expect((await a.get('/api/templates')).body.templates).toHaveLength(0);
    expect((await a.get('/api/templates?archived=1')).body.templates).toHaveLength(1);
    await a.post(`/api/templates/${t.id}/restore`).expect(200);
    await a.post(`/api/templates/${t.id}/archive`).expect(200);
    await a.delete(`/api/templates/${t.id}`).expect(200);
    await a.get(`/api/templates/${t.id}`).expect(404);
  });
});

describe('Template: xem trước và CSV', () => {
  it('xem trước khi chưa lưu: biến thể, lỗi, nội dung đã điền biến', async () => {
    const a = await admin();
    const { body } = await a.get('/api/templates/presets/shirt').expect(200);
    body.config.sku.pattern = '{{template}}-{{style}}';
    const res = await a
      .post('/api/templates/preview')
      .send({ name: 'Áo', code: 'ts', sampleTitle: 'Áo Gia đình', config: body.config })
      .expect(200);
    expect(res.body.analysis.variantCount).toBe(68);
    expect(res.body.analysis.errors.some((e: { area: string }) => e.area === 'sku')).toBe(true);
    expect(res.body.content.handle).toBe('ao-gia-dinh');
    expect(res.body.tokens.sku).toEqual(['template', 'product', 'prefix', 'style', 'color', 'size']);
  });

  it('xuất CSV đúng cột của product_template.csv, mỗi biến thể một dòng', async () => {
    const a = await admin();
    const t = await createFromPreset(a, 'mug', 'MUG');
    const res = await a.get(`/api/templates/${t.id}/export.csv?title=Cốc tên riêng`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('template-mug.csv');
    const rows = parseCsv(res.text.replace(/^﻿/, ''));
    expect(rows[0]).toEqual([...SHOPIFY_CSV_COLUMNS]);
    expect(rows).toHaveLength(1 + 4);
    expect(rows.every((r) => r.length === SHOPIFY_CSV_COLUMNS.length)).toBe(true);
    const header = rows[0]!;
    const first = rows[1]!;
    const col = (name: string) => first[header.indexOf(name)];
    expect(col('Description')).toContain('Cốc tên riêng');
    expect(col('Title')).toBe('Cốc tên riêng');
    expect(col('URL handle')).toBe('coc-ten-rieng');
    expect(col('Option1 name')).toBe('Dung tích');
    expect(col('SKU')).toBe('MUG-0001-11-WHT');
    expect(col('Price')).toBe('14.99');
    expect(col('Inventory tracker')).toBe('');
  });

  it('template còn lỗi thì không xuất CSV', async () => {
    const a = await admin();
    const t = await createFromPreset(a, 'mug', 'MUG');
    const config = structuredClone(t.config);
    config.sku.pattern = '{{template}}';
    await a.put(`/api/templates/${t.id}`).send({ name: t.name, code: t.code, config, version: 1 }).expect(200);
    const res = await a.get(`/api/templates/${t.id}/export.csv`).expect(400);
    expect(res.body.message[0]).toBe('Template còn lỗi, sửa trước khi xuất CSV');
  });

  it('tìm danh mục cần ít nhất một store đang kết nối', async () => {
    const a = await admin();
    const res = await a.get('/api/templates/taxonomy?q=shirt').expect(400);
    expect(res.body.message).toContain('store đang kết nối');
  });
});

describe('Template: nhập từ JSON', () => {
  const fixture = () => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/team-thai-lich.json'), 'utf8'));

  it('Admin xem bản nháp, tạo template từ bản nháp; mã trùng thì gợi ý mã khác', async () => {
    const a = await admin();
    const r = await a.post('/api/templates/import/preview').send({ json: JSON.stringify(fixture()) }).expect(200);
    const t = r.body.templates[0];
    expect(t).toMatchObject({ name: 'Team Thái - Lịch', code: 'CAL', kind: 'Lịch', codeChanged: null, summary: { variantCount: 5, groups: 2, errors: 0 } });
    expect(t.report.verify).toMatchObject({ matched: 5, mismatches: [] });
    const created = await a.post('/api/templates').send({ name: t.name, code: t.code, kind: t.kind, config: t.config }).expect(201);
    expect((await a.get(`/api/templates/${created.body.template.id}`)).body.summary.variantCount).toBe(5);

    const again = await a.post('/api/templates/import/preview').send({ json: fixture() }).expect(200);
    expect(again.body.templates[0]).toMatchObject({ code: 'CAL-2', codeChanged: 'CAL' });
  });

  it('JSON hỏng hoặc trống: 400 kèm lý do; User không dùng được', async () => {
    const a = await admin();
    const r = await a.post('/api/templates/import/preview').send({ json: '{ "options": [' }).expect(400);
    expect(r.body.message[0]).toMatch(/^JSON không hợp lệ/);
    await a.post('/api/templates/import/preview').send({ json: '' }).expect(400);
    await createUser(ctx.prisma, { email: 'u@x.com' });
    const u = await loginAs(ctx.app, 'u@x.com');
    await u.post('/api/templates/import/preview').send({ json: fixture() }).expect(403);
  });
});
