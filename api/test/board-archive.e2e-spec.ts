import { BoardArchiveService } from '../src/board-archive/board-archive.service.js';
import { StorageService } from '../src/uploads/storage.service.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetDb(ctx.prisma);
  await ctx.board.reset();
});

async function admin() {
  await createUser(ctx.prisma, { email: 'a@x.com', role: 'ADMIN' });
  return loginAs(ctx.app, 'a@x.com');
}
async function user() {
  await createUser(ctx.prisma, { email: 'u@x.com' });
  return loginAs(ctx.app, 'u@x.com');
}
const runImport = async (a: Awaited<ReturnType<typeof admin>>) => {
  await a.post('/api/board-archive/import').expect(201);
  await ctx.app.get(BoardArchiveService).waitImport();
};

describe('Kho mẫu (board lưu trữ)', () => {
  it('cào: chỉ mã đã cấu hình, chỉ ảnh, ảnh bìa đầu tiên; có ảnh nhỏ; chạy lại không tải lại', async () => {
    const a = await admin();
    await runImport(a);
    const run = (await a.get('/api/board-archive/import').expect(200)).body;
    expect(run).toMatchObject({ running: false, run: { status: 'DONE', totalCards: 2, doneCards: 2, images: 3, failed: 0 } });

    const list = (await a.get('/api/board-archive/cards').expect(200)).body;
    expect(list.total).toBe(2);
    expect(list.cards.map((c: { code: string }) => c.code)).toEqual(['FMP125', 'SPT7']);
    expect(list.cards[0]).toMatchObject({ prefix: 'FMP', listName: 'Lịch 2021', imageCount: 2, cover: '/api/board-archive/images/a2?size=thumb' });
    // Không tải PDF, link, mã ngoài cấu hình.
    expect(ctx.board.downloads.some((u) => /pdf|tv\.png|link/.test(u))).toBe(false);

    const d = (await a.get('/api/board-archive/cards/c1').expect(200)).body.card;
    expect(d.images.map((i: { id: string; isCover: boolean }) => [i.id, i.isCover])).toEqual([['a2', true], ['a1', false]]);
    expect(d.images[0]).toMatchObject({ width: 1200, height: 900, mimeType: 'image/png' });

    const thumb = await a.get('/api/board-archive/images/a2?size=thumb').expect(200);
    expect(thumb.headers['content-type']).toBe('image/webp');
    const orig = await a.get('/api/board-archive/images/a2').expect(200);
    expect(orig.headers['content-type']).toBe('image/png');

    const facets = (await a.get('/api/board-archive/facets').expect(200)).body;
    expect(facets.prefixes).toEqual([{ prefix: 'FMP', count: 1 }, { prefix: 'SPT', count: 1 }]);
    expect(facets.totals).toMatchObject({ cards: 2, images: 3 });

    expect((await a.get('/api/board-archive/cards?q=madonna').expect(200)).body.total).toBe(1);
    expect((await a.get('/api/board-archive/cards?prefix=spt').expect(200)).body.total).toBe(1);
    expect((await a.get('/api/board-archive/cards?list=Th%E1%BB%83%20thao').expect(200)).body.cards[0].code).toBe('SPT7');

    ctx.board.downloads = [];
    await runImport(a);
    expect(ctx.board.downloads).toEqual([]);
  });

  it('ảnh lỗi: đếm lỗi, lần sau cào bù', async () => {
    const a = await admin();
    ctx.board.failUrls.add(ctx.board.data[1]!.attachments[0]!.url);
    await runImport(a);
    expect((await a.get('/api/board-archive/import').expect(200)).body.run).toMatchObject({ status: 'DONE', failed: 1 });
    ctx.board.failUrls.clear();
    await runImport(a);
    expect((await a.get('/api/board-archive/cards/c2').expect(200)).body.card.imageCount).toBe(1);
  });

  it('xoá và xoá hàng loạt: xoá file, không cào lại; chỉ Admin', async () => {
    const a = await admin();
    await runImport(a);
    const u = await user();
    expect((await u.get('/api/board-archive/cards').expect(200)).body.total).toBe(2);
    await u.post('/api/board-archive/cards/delete').send({ ids: ['c1'] }).expect(403);
    await u.post('/api/board-archive/import').expect(403);

    const img = await ctx.prisma.archiveImage.findUniqueOrThrow({ where: { id: 'a2' } });
    const storage = ctx.app.get(StorageService);
    expect(await storage.exists(img.storageKey)).toBe(true);

    await a.post('/api/board-archive/cards/delete').send({ ids: [] }).expect(400);
    expect((await a.post('/api/board-archive/cards/delete').send({ ids: ['c1', 'c2', 'nope'] }).expect(200)).body).toEqual({ deleted: 2 });
    expect(await storage.exists(img.storageKey)).toBe(false);
    expect(await storage.exists(img.thumbKey!)).toBe(false);
    expect((await a.get('/api/board-archive/cards').expect(200)).body.total).toBe(0);
    await a.get('/api/board-archive/cards/c1').expect(404);
    await a.get('/api/board-archive/images/a2').expect(404);
    await a.post('/api/board-archive/cards/delete').send({ ids: ['c1'] }).expect(404);

    ctx.board.downloads = [];
    await runImport(a);
    expect(ctx.board.downloads).toEqual([]);
    expect((await a.get('/api/board-archive/facets').expect(200)).body.totals).toMatchObject({ cards: 0, images: 0 });
  });
});
