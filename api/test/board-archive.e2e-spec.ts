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
const runImport = async (a: Awaited<ReturnType<typeof admin>>, body: object = {}) => {
  await a.post('/api/board-archive/import').send(body).expect(201);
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

  it('xoá và xoá hàng loạt: xoá file, không cào lại; người dùng thường cũng xoá được, chỉ Admin cào', async () => {
    const a = await admin();
    await runImport(a);
    const u = await user();
    expect((await u.get('/api/board-archive/cards').expect(200)).body.total).toBe(2);
    await u.post('/api/board-archive/import').expect(403);

    const img = await ctx.prisma.archiveImage.findUniqueOrThrow({ where: { id: 'a2' } });
    const storage = ctx.app.get(StorageService);
    expect(await storage.exists(img.storageKey)).toBe(true);

    await a.post('/api/board-archive/cards/delete').send({ ids: [] }).expect(400);
    expect((await u.post('/api/board-archive/cards/delete').send({ ids: ['c1', 'c2', 'nope'] }).expect(200)).body).toEqual({ deleted: 2 });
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

  it('nhiều board: thêm bằng link, mã riêng từng board; cào một board hoặc tất cả; lọc theo board', async () => {
    const a = await admin();
    // Board mặc định tự có trong danh sách.
    const first = (await a.get('/api/board-archive/boards').expect(200)).body;
    expect(first.boards).toMatchObject([{ id: 'B0', shortLink: 'testboard', name: 'Kho 2021', prefixes: ['FMP', 'SPT', 'CRT'], cards: 0 }]);

    const png = ctx.board.files.values().next().value!;
    const att = (id: string) => ({ id, name: `${id}.png`, bytes: 1, mimeType: 'image/png', isUpload: true, url: `https://trello.com/1/cards/y/attachments/${id}/download/${id}.png` });
    ctx.board.others.set('6F18Kip0', {
      board: { id: 'B1', name: 'Kho 2021 (Fmp-Spt)', shortLink: '6F18Kip0', url: 'https://trello.com/b/6F18Kip0/kho', closed: false },
      cards: [
        { id: 'n1', name: 'FMP900 hoa', idList: 'L1', closed: false, idAttachmentCover: null, shortUrl: 'https://trello.com/c/n1', labels: [], attachments: [att('x1')] },
        { id: 'n2', name: 'SPT12 bóng đá', idList: 'L1', closed: false, idAttachmentCover: null, shortUrl: 'https://trello.com/c/n2', labels: [], attachments: [att('x2')] },
        { id: 'n3', name: 'CRT5 mèo', idList: 'L1', closed: false, idAttachmentCover: null, shortUrl: 'https://trello.com/c/n3', labels: [], attachments: [att('x3')] },
      ],
    });
    for (const id of ['x1', 'x2', 'x3']) ctx.board.files.set(att(id).url, png);

    const u = await user();
    await u.post('/api/board-archive/boards').send({ url: 'https://trello.com/b/6F18Kip0', prefixes: 'FMP' }).expect(403);
    await a.post('/api/board-archive/boards').send({ url: 'https://example.com/b/6F18Kip0', prefixes: 'FMP' }).expect(400);
    await a.post('/api/board-archive/boards').send({ url: 'https://trello.com/b/6F18Kip0', prefixes: '12, !' }).expect(400);
    await a.post('/api/board-archive/boards').send({ url: 'https://trello.com/b/nope1234', prefixes: 'FMP' }).expect(400);
    const added = (await a.post('/api/board-archive/boards').send({ url: 'https://trello.com/b/6F18Kip0/kho-luu-tru', prefixes: 'fmp, spt' }).expect(201)).body.board;
    expect(added).toMatchObject({ id: 'B1', name: 'Kho 2021 (Fmp-Spt)', prefixes: ['FMP', 'SPT'] });
    await a.post('/api/board-archive/boards').send({ url: '6F18Kip0', prefixes: 'FMP' }).expect(409);

    // Chỉ board mới: CRT không thuộc mã của board này.
    await runImport(a, { boardId: 'B1' });
    expect((await a.get('/api/board-archive/import').expect(200)).body.run).toMatchObject({ status: 'DONE', boardId: 'B1', totalCards: 2 });
    expect((await a.get('/api/board-archive/cards').expect(200)).body.cards.map((c: { code: string }) => c.code)).toEqual(['FMP900', 'SPT12']);
    await a.post('/api/board-archive/import').send({ boardId: 'zzz' }).expect(404);

    // Mọi board.
    await runImport(a);
    expect((await a.get('/api/board-archive/cards').expect(200)).body.total).toBe(4);
    expect((await a.get('/api/board-archive/cards?board=B1').expect(200)).body.total).toBe(2);
    const facets = (await a.get('/api/board-archive/facets').expect(200)).body;
    expect(facets.boards).toEqual([{ id: 'B0', name: 'Kho 2021', count: 2 }, { id: 'B1', name: 'Kho 2021 (Fmp-Spt)', count: 2 }]);
    expect((await a.get('/api/board-archive/cards/n1').expect(200)).body.card.boardName).toBe('Kho 2021 (Fmp-Spt)');

    // Sửa mã: thêm CRT rồi cào lại lấy thêm n3.
    await a.patch('/api/board-archive/boards/B1').send({ prefixes: ['FMP', 'SPT', 'CRT'] }).expect(200);
    await runImport(a, { boardId: 'B1' });
    expect((await a.get('/api/board-archive/cards?board=B1').expect(200)).body.total).toBe(3);
    expect((await a.get('/api/board-archive/boards').expect(200)).body.boards[1]).toMatchObject({ cards: 3, images: 3 });

    // Bỏ board: mẫu vẫn còn.
    await a.delete('/api/board-archive/boards/B1').expect(200);
    expect((await a.get('/api/board-archive/boards').expect(200)).body.boards).toHaveLength(1);
    expect((await a.get('/api/board-archive/cards').expect(200)).body.total).toBe(5);
  });

  it('xác nhận mẫu để làm lại mockup: mọi người dùng; lọc đã / chưa xác nhận; bỏ xác nhận', async () => {
    const a = await admin();
    await runImport(a);
    const u = await user();
    await u.post('/api/board-archive/cards/active').send({ ids: [] }).expect(400);
    await u.post('/api/board-archive/cards/active').send({ ids: ['nope'] }).expect(404);
    expect((await u.post('/api/board-archive/cards/active').send({ ids: ['c1', 'nope'] }).expect(200)).body).toEqual({ updated: 1, active: true });

    const on = (await u.get('/api/board-archive/cards?active=1').expect(200)).body;
    expect(on.cards.map((c: { code: string; active: boolean }) => [c.code, c.active])).toEqual([['FMP125', true]]);
    expect((await u.get('/api/board-archive/cards?active=0').expect(200)).body.cards.map((c: { code: string }) => c.code)).toEqual(['SPT7']);
    expect((await u.get('/api/board-archive/facets').expect(200)).body.active).toBe(1);
    expect((await u.get('/api/board-archive/cards/c1').expect(200)).body.card.active).toBe(true);

    await u.post('/api/board-archive/cards/active').send({ ids: ['c1'], active: false }).expect(200);
    expect((await u.get('/api/board-archive/cards?active=1').expect(200)).body.total).toBe(0);
    // Cào lại không đổi trạng thái đã xác nhận.
    await u.post('/api/board-archive/cards/active').send({ ids: ['c2'] }).expect(200);
    await runImport(a);
    expect((await u.get('/api/board-archive/cards?active=1').expect(200)).body.total).toBe(1);
  });
});
