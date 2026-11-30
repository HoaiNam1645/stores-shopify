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
});

async function admin() {
  await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN', name: 'Quản trị' });
  return loginAs(ctx.app, 'admin@x.com');
}

describe('Từ khoá cấm', () => {
  it('chỉ Admin vào được; User bị 403 ở mọi thao tác', async () => {
    await createUser(ctx.prisma, { email: 'u@x.com' });
    const u = await loginAs(ctx.app, 'u@x.com');
    await u.get('/api/keywords').expect(403);
    await u.post('/api/keywords').send({ text: 'nike', group: 'Khác', level: 'BLOCK' }).expect(403);
    await u.post('/api/keywords/check').send({ text: 'nike' }).expect(403);
  });

  it('thêm nhiều dòng một lần; bỏ qua dòng rỗng, quá dài, trùng trong lô, đã có — kèm lý do', async () => {
    const a = await admin();
    await a.post('/api/keywords').send({ text: 'Disney', group: 'Thương hiệu', level: 'BLOCK' }).expect(201);

    const res = await a
      .post('/api/keywords')
      .send({
        text: ['Hello Kitty', '', '   ', 'hello-kitty', 'DISNEY', '???', 'x'.repeat(101), 'Marvel', 'Pokémon'].join('\r\n'),
        group: 'Bản quyền nhân vật',
        level: 'WARN',
      })
      .expect(201);

    expect(res.body.created.map((k: { phrase: string }) => k.phrase)).toEqual(['Hello Kitty', 'Marvel', 'Pokémon']);
    expect(res.body.created[0]).toMatchObject({ group: 'Bản quyền nhân vật', level: 'WARN', createdBy: { name: 'Quản trị' } });
    expect(res.body.skipped).toEqual(
      expect.arrayContaining([
        { phrase: 'hello-kitty', reason: 'duplicate_in_input', existing: 'Hello Kitty' },
        { phrase: 'DISNEY', reason: 'exists', existing: 'Disney' },
        { phrase: '???', reason: 'empty' },
        { phrase: 'x'.repeat(101), reason: 'too_long' },
      ]),
    );
    expect(res.body.skipped).toHaveLength(4);

    const list = await a.get('/api/keywords').expect(200);
    expect(list.body.keywords).toHaveLength(4);
    expect(list.body.groups).toEqual(['Thương hiệu', 'Bản quyền nhân vật', 'Khác']);
  });

  it('dữ liệu sai trả 400 có thông báo tiếng Việt', async () => {
    const a = await admin();
    const r1 = await a.post('/api/keywords').send({ text: '\n \n', group: 'Khác', level: 'BLOCK' }).expect(400);
    expect(r1.body.message).toEqual(['Nhập ít nhất một từ khoá']);
    const r2 = await a.post('/api/keywords').send({ text: 'a', group: '', level: 'STOP' }).expect(400);
    expect(r2.body.message).toEqual(expect.arrayContaining(['group: Nhập nhóm', expect.stringMatching(/^level: Mức phải là/)]));
    const many = Array.from({ length: 1001 }, (_, i) => `kw${i}`).join('\n');
    const r3 = await a.post('/api/keywords').send({ text: many, group: 'Khác', level: 'BLOCK' }).expect(400);
    expect(r3.body.message[0]).toContain('tối đa 1000');
  });

  it('sửa mức, nhóm, chữ; đổi thành chữ trùng thì 409; xoá; mọi thao tác ghi nhật ký', async () => {
    const a = await admin();
    const { body } = await a.post('/api/keywords').send({ text: 'Nike\nAdidas', group: 'Thương hiệu', level: 'BLOCK' }).expect(201);
    const [adidas, nike] = body.created as { id: string; phrase: string }[];
    expect(nike!.phrase).toBe('Nike');

    const r1 = await a.patch(`/api/keywords/${nike!.id}`).send({ level: 'WARN', group: 'Khác' }).expect(200);
    expect(r1.body.keyword).toMatchObject({ phrase: 'Nike', level: 'WARN', group: 'Khác' });
    await a.patch(`/api/keywords/${nike!.id}`).send({ phrase: 'ADIDAS' }).expect(409);
    await a.patch(`/api/keywords/${nike!.id}`).send({}).expect(400);
    const r2 = await a.patch(`/api/keywords/${nike!.id}`).send({ phrase: 'Nike Air' }).expect(200);
    expect(r2.body.keyword.phrase).toBe('Nike Air');

    await a.delete(`/api/keywords/${adidas!.id}`).expect(200);
    await a.delete(`/api/keywords/${adidas!.id}`).expect(404);
    await a.patch('/api/keywords/00000000-0000-0000-0000-000000000000').send({ level: 'WARN' }).expect(404);

    const logs = await ctx.prisma.auditLog.findMany({ where: { targetType: 'keyword' }, orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => l.action)).toEqual(['keyword.create', 'keyword.update', 'keyword.update', 'keyword.delete']);
  });

  it('thử kiểm tra: khớp không dấu, nguyên từ, trả đoạn trích; chặn xếp trước cảnh báo', async () => {
    const a = await admin();
    await a.post('/api/keywords').send({ text: 'Hello Kitty\nDior', group: 'Thương hiệu', level: 'BLOCK' }).expect(201);
    await a.post('/api/keywords').send({ text: 'official', group: 'Khác', level: 'WARN' }).expect(201);

    const res = await a.post('/api/keywords/check').send({ text: 'Official HELLO-KITTY tee, diorama print' }).expect(200);
    expect(res.body.hits.map((h: { phrase: string; level: string }) => `${h.level}:${h.phrase}`)).toEqual(['BLOCK:Hello Kitty', 'WARN:official']);
    const hit = res.body.hits[0];
    expect(hit.excerpt.slice(hit.excerptStart, hit.excerptEnd)).toBe('HELLO-KITTY');
  });

  it('xoá người thêm thì từ khoá vẫn còn, chỉ mất tên người thêm', async () => {
    const a = await admin();
    const other = await createUser(ctx.prisma, { email: 'a2@x.com', role: 'ADMIN' });
    const a2 = await loginAs(ctx.app, 'a2@x.com');
    await a2.post('/api/keywords').send({ text: 'Marvel', group: 'Khác', level: 'BLOCK' }).expect(201);
    await ctx.prisma.user.delete({ where: { id: other.id } });
    const list = await a.get('/api/keywords').expect(200);
    expect(list.body.keywords[0]).toMatchObject({ phrase: 'Marvel', createdBy: null });
  });
});
