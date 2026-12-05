import { ArchiveRefreshService } from '../src/board-archive/archive-refresh.service.js';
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
  ctx.ai.reset();
});

/** Admin cào kho mẫu; trả phiên người dùng thường. */
async function setup() {
  await createUser(ctx.prisma, { email: 'a@x.com', role: 'ADMIN' });
  const a = await loginAs(ctx.app, 'a@x.com');
  await a.post('/api/board-archive/import').send({}).expect(201);
  await ctx.app.get(BoardArchiveService).waitImport();
  await createUser(ctx.prisma, { email: 'u@x.com' });
  return loginAs(ctx.app, 'u@x.com');
}
const idle = () => ctx.app.get(ArchiveRefreshService).waitIdle();

describe('Làm mới mẫu Trello bằng AI', () => {
  it('đổi năm: chạy nền trên ảnh bìa, giữ tỉ lệ; duyệt giữ / bỏ; lọc mẫu đã làm mới', async () => {
    const u = await setup();
    expect((await u.get('/api/board-archive/refresh/summary').expect(200)).body).toMatchObject({ configured: true, counts: { queued: 0, pending: 0 } });

    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'year' }).expect(400);
    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'custom' }).expect(400);
    await u.post('/api/board-archive/refresh').send({ ids: ['nope'], scope: 'cover', mode: 'year', year: 2027 }).expect(404);
    const r = (await u.post('/api/board-archive/refresh').send({ ids: ['c1', 'c2', 'nope'], scope: 'cover', mode: 'year', year: 2027, note: 'chữ năm màu vàng' }).expect(201)).body;
    expect(r).toEqual({ queued: 2, skipped: 0 });
    // Đang có bản chờ / chạy: bỏ qua.
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'clean' }).expect(201)).body).toEqual({ queued: 0, skipped: 1 });
    await idle();

    expect(ctx.ai.calls).toHaveLength(2);
    const c1 = ctx.ai.calls.find((c) => c.size.startsWith('1200'))!; // ảnh bìa c1 là 1200×900: giữ kích thước gốc
    expect(c1.size).toBe('1200x896');
    expect(c1.prompt).toContain('2027');
    expect(c1.prompt).toContain('chữ năm màu vàng');

    const pending = (await u.get('/api/board-archive/refresh?state=pending').expect(200)).body;
    expect(pending.total).toBe(2);
    const item = pending.items.find((i: { code: string }) => i.code === 'FMP125');
    expect(item).toMatchObject({ status: 'DONE', mode: 'year', year: 2027, kept: null, source: '/api/board-archive/images/a2?size=thumb', width: 1200, height: 896, costUsd: expect.closeTo(0.111, 6) });
    const full = await u.get(item.resultFull).expect(200);
    expect(full.headers['content-type']).toBe('image/png');
    expect((await u.get(item.result).expect(200)).headers['content-type']).toBe('image/webp');

    const other = pending.items.find((i: { code: string }) => i.code === 'SPT7');
    await u.post('/api/board-archive/refresh/decide').send({ ids: [item.id], kept: true }).expect(200);
    await u.post('/api/board-archive/refresh/decide').send({ ids: [other.id], kept: false }).expect(200);
    const sum = (await u.get('/api/board-archive/refresh/summary').expect(200)).body;
    expect(sum.counts).toMatchObject({ pending: 0, kept: 1, rejected: 1 });
    expect(sum.cost).toMatchObject({ images: 2, measured: true, totalUsd: expect.closeTo(0.222, 6), perImageUsd: expect.closeTo(0.111, 6) });
    expect(sum.paused).toBeNull();

    // Mẫu đã có bản AI (giữ / bỏ chưa tính): mặc định bỏ qua, chọn làm lại thì làm.
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'clean' }).expect(201)).body).toEqual({ queued: 0, skipped: 1 });
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c2'], scope: 'cover', mode: 'clean' }).expect(201)).body).toEqual({ queued: 1, skipped: 0 }); // bản c2 đã bỏ
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'clean', again: true }).expect(201)).body).toEqual({ queued: 1, skipped: 0 });
    await idle();
    await ctx.prisma.archiveRefresh.deleteMany({ where: { mode: 'clean' } });

    const done = (await u.get('/api/board-archive/cards?refreshed=1').expect(200)).body;
    expect(done.cards.map((c: { code: string; refreshed: string }) => [c.code, c.refreshed])).toEqual([['FMP125', `/api/board-archive/refresh/images/${item.id}?size=thumb`]]);
    expect((await u.get('/api/board-archive/cards?refreshed=0').expect(200)).body.cards.map((c: { code: string }) => c.code)).toEqual(['SPT7']);
    // Mỗi mẫu kèm số bản AI theo trạng thái.
    const zero = { queued: 0, running: 0, pending: 0, kept: 0, rejected: 0, failed: 0 };
    const all = (await u.get('/api/board-archive/cards').expect(200)).body.cards;
    expect(Object.fromEntries(all.map((c: { code: string; ai: unknown }) => [c.code, c.ai]))).toEqual({ FMP125: { ...zero, kept: 1 }, SPT7: { ...zero, rejected: 1 } });
    expect((await u.get('/api/board-archive/facets').expect(200)).body.refreshed).toBe(1);
    expect((await u.get('/api/board-archive/cards/c1').expect(200)).body.card.refreshes).toHaveLength(1);
  });

  it('lỗi thì làm lại kèm ghi chú; giữ bản mới thì bản giữ cũ chuyển thành bỏ; huỷ bản chờ; xoá mẫu xoá luôn ảnh', async () => {
    const u = await setup();
    ctx.ai.failNext = 'rate limit';
    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'clean' }).expect(201);
    await idle();
    const failed = (await u.get('/api/board-archive/refresh?state=failed').expect(200)).body.items[0];
    expect(failed.error).toContain('rate limit');

    const again = (await u.post(`/api/board-archive/refresh/${failed.id}/retry`).send({ note: 'giữ nền giấy' }).expect(201)).body.item;
    await u.post(`/api/board-archive/refresh/${failed.id}/retry`).send({}).expect(404); // bản lỗi đã được thay bằng bản mới
    await u.post(`/api/board-archive/refresh/${again.id}/retry`).send({}).expect(400); // đang có bản chờ
    await idle();
    expect(ctx.ai.calls.at(-1)!.prompt).toContain('giữ nền giấy');
    expect(ctx.ai.calls.at(-1)!.prompt).toContain('Remove every date-related element');
    await u.post('/api/board-archive/refresh/decide').send({ ids: [again.id], kept: true }).expect(200);

    // Làm lại bản đã giữ rồi giữ bản mới: chỉ một bản được giữ.
    const third = (await u.post(`/api/board-archive/refresh/${again.id}/retry`).send({}).expect(201)).body.item;
    await idle();
    await u.post('/api/board-archive/refresh/decide').send({ ids: [third.id], kept: true }).expect(200);
    const kept = (await u.get('/api/board-archive/refresh?state=kept').expect(200)).body.items;
    expect(kept.map((i: { id: string }) => i.id)).toEqual([third.id]);

    // Huỷ bản còn chờ: AI tắt nên không chạy.
    ctx.ai.configured = false;
    await u.post('/api/board-archive/refresh').send({ ids: ['c2'], scope: 'cover', mode: 'clean' }).expect(503);
    ctx.ai.configured = true;
    const svc = ctx.app.get(ArchiveRefreshService);
    await ctx.prisma.archiveRefresh.create({ data: { cardId: 'c2', sourceId: 'b1', status: 'QUEUED', mode: 'clean', prompt: 'x' } });
    const q = (await u.get('/api/board-archive/refresh?state=queue').expect(200)).body.items;
    expect((await u.post('/api/board-archive/refresh/cancel').send({ ids: q.map((i: { id: string }) => i.id) }).expect(200)).body).toEqual({ cancelled: 1 });
    await svc.waitIdle();

    const row = await ctx.prisma.archiveRefresh.findUniqueOrThrow({ where: { id: third.id } });
    const storage = ctx.app.get(StorageService);
    expect(await storage.exists(row.storageKey!)).toBe(true);
    await u.post('/api/board-archive/cards/delete').send({ ids: ['c1'] }).expect(200);
    expect(await storage.exists(row.storageKey!)).toBe(false);
    expect(await ctx.prisma.archiveRefresh.count({ where: { cardId: 'c1' } })).toBe(0);
    await u.get(`/api/board-archive/refresh/images/${third.id}`).expect(404);
  });

  it('giới hạn tốc độ: chờ rồi tự chạy lại; hết tiền: tạm dừng cả hàng đợi tới khi chạy tiếp; làm lại hàng loạt bản lỗi', async () => {
    const u = await setup();
    ctx.ai.failures = [{ message: 'Rate limit reached', kind: 'rate', retryAfter: 0.05 }];
    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'clean' }).expect(201);
    await idle();
    expect(ctx.ai.calls).toHaveLength(2);
    expect((await u.get('/api/board-archive/refresh/summary').expect(200)).body.counts).toMatchObject({ pending: 1, failed: 0 });

    // Hết tiền: bản quay về hàng đợi, không chạy bản nào nữa.
    ctx.ai.calls = [];
    ctx.ai.failures = [{ message: 'You exceeded your current quota', kind: 'stop' }];
    await u.post('/api/board-archive/refresh').send({ ids: ['c2'], scope: 'cover', mode: 'clean' }).expect(201);
    await idle();
    let sum = (await u.get('/api/board-archive/refresh/summary').expect(200)).body;
    expect(sum.paused.reason).toContain('quota');
    expect(sum.counts).toMatchObject({ queued: 1, failed: 0 });
    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'year', year: 2027, again: true }).expect(201);
    await idle();
    expect(ctx.ai.calls).toHaveLength(1);
    expect((await u.post('/api/board-archive/refresh/resume').expect(200)).body).toEqual({ resumed: true });
    await idle();
    sum = (await u.get('/api/board-archive/refresh/summary').expect(200)).body;
    expect(sum.paused).toBeNull();
    expect(sum.counts).toMatchObject({ queued: 0, running: 0, pending: 3 });

    // Lỗi riêng từng ảnh: làm lại hàng loạt, bản lỗi cũ biến mất khỏi mục “Lỗi”.
    await ctx.prisma.archiveRefresh.deleteMany({});
    ctx.ai.failures = [{ message: 'moderation_blocked' }, { message: 'moderation_blocked' }];
    await u.post('/api/board-archive/refresh').send({ ids: ['c1', 'c2'], scope: 'cover', mode: 'year', year: 2027, note: 'giữ màu' }).expect(201);
    await idle();
    expect((await u.get('/api/board-archive/refresh?state=failed').expect(200)).body.total).toBe(2);
    ctx.ai.calls = [];
    expect((await u.post('/api/board-archive/refresh/retry-failed').send({}).expect(201)).body).toEqual({ queued: 2, skipped: 0 });
    await idle();
    expect(ctx.ai.calls).toHaveLength(2);
    expect(ctx.ai.calls.every((c) => c.prompt.includes('giữ màu') && c.prompt.includes('2027'))).toBe(true);
    expect((await u.get('/api/board-archive/refresh?state=failed').expect(200)).body.total).toBe(0);
    expect((await u.get('/api/board-archive/refresh?state=pending').expect(200)).body.total).toBe(2);
    expect((await u.post('/api/board-archive/refresh/retry-failed').send({}).expect(201)).body).toEqual({ queued: 0, skipped: 0 });
  });

  it('một mẫu nhiều ảnh: chọn ảnh để làm; mỗi ảnh giữ một bản; tên tải về theo thứ tự ảnh', async () => {
    const u = await setup();
    await u.post('/api/board-archive/refresh').send({ ids: ['c1', 'c2'], mode: 'clean', images: ['a1'] }).expect(400);
    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], mode: 'clean', images: [] }).expect(400);
    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], mode: 'clean', images: ['b1'] }).expect(400); // ảnh của mẫu khác
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1'], mode: 'year', year: 2027, images: ['a1', 'a2', 'b1'] }).expect(201)).body).toEqual({ queued: 2, skipped: 1 });
    // Ảnh đang chờ: bỏ qua.
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1'], mode: 'clean', images: ['a1'] }).expect(201)).body).toEqual({ queued: 0, skipped: 1 });
    await idle();
    const list = (await u.get('/api/board-archive/refresh?state=pending').expect(200)).body;
    const items = list.items as { id: string; sourceId: string }[];
    // Gom theo mẫu: một mẫu, các bản xếp theo thứ tự ảnh (ảnh bìa a2 ở vị trí 0 lên trước).
    expect(list).toMatchObject({ total: 2, cards: 1, pages: 1 });
    expect(list.items.map((i: { sourceId: string; position: number; isCover: boolean }) => [i.sourceId, i.position, i.isCover])).toEqual([
      ['a2', 0, true],
      ['a1', 1, false],
    ]);

    // Giữ cả hai: mỗi ảnh gốc một bản giữ.
    await u.post('/api/board-archive/refresh/decide').send({ ids: items.map((i) => i.id), kept: true }).expect(200);
    expect((await u.get('/api/board-archive/refresh/summary').expect(200)).body.counts).toMatchObject({ kept: 2 });
    const d1 = (await u.get(`/api/board-archive/refresh/images/${items.find((i) => i.sourceId === 'a2')!.id}`).expect(200)).headers['content-disposition']; // ảnh bìa a2 đứng đầu
    expect(decodeURIComponent(d1)).toContain('FMP125-1-2027.png');

    // Chọn đích danh ảnh đã có bản AI: vẫn làm; giữ bản mới thì chỉ bản cũ của cùng ảnh chuyển thành bỏ.
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1'], mode: 'year', year: 2028, images: ['a1'] }).expect(201)).body).toEqual({ queued: 1, skipped: 0 });
    await idle();
    const fresh = (await u.get('/api/board-archive/refresh?state=pending').expect(200)).body.items[0];
    expect(fresh.sourceId).toBe('a1');
    await u.post('/api/board-archive/refresh/decide').send({ ids: [fresh.id], kept: true }).expect(200);
    const kept = (await u.get('/api/board-archive/refresh?state=kept').expect(200)).body.items as { id: string; sourceId: string }[];
    expect(kept.map((i) => i.sourceId).sort()).toEqual(['a1', 'a2']);
    expect(kept.some((i) => i.id === fresh.id)).toBe(true);
    // Nhiều mẫu (không chọn ảnh): ảnh bìa a2 đã có bản giữ → bỏ qua.
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'clean' }).expect(201)).body).toEqual({ queued: 0, skipped: 1 });
  });

  it('chọn hàng loạt: mặc định làm mọi ảnh của từng mẫu, bỏ qua ảnh đã có bản AI', async () => {
    const u = await setup();
    // Ảnh bìa a2 của c1 đã có bản giữ.
    await u.post('/api/board-archive/refresh').send({ ids: ['c1'], scope: 'cover', mode: 'clean' }).expect(201);
    await idle();
    const first = (await u.get('/api/board-archive/refresh?state=pending').expect(200)).body.items[0];
    await u.post('/api/board-archive/refresh/decide').send({ ids: [first.id], kept: true }).expect(200);
    ctx.ai.calls = [];

    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1', 'c2'], mode: 'year', year: 2027 }).expect(201)).body).toEqual({ queued: 2, skipped: 1 });
    await idle();
    const pending = (await u.get('/api/board-archive/refresh?state=pending').expect(200)).body.items as { sourceId: string }[];
    expect(pending.map((i) => i.sourceId).sort()).toEqual(['a1', 'b1']);
    expect(ctx.ai.calls).toHaveLength(2);
    // Chọn làm lại cả ảnh đã có bản AI: chỉ còn ảnh không đang chờ.
    expect((await u.post('/api/board-archive/refresh').send({ ids: ['c1', 'c2'], mode: 'year', year: 2027, again: true }).expect(201)).body).toEqual({ queued: 3, skipped: 0 });
    await idle();
  });
});
