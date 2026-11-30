import request from 'supertest';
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
  ctx.shopify.reset();
});

const http = () => request(ctx.app.getHttpServer());

describe('Đăng nhập', () => {
  it('sai mật khẩu trả 401 với thông báo chung', async () => {
    await createUser(ctx.prisma, { email: 'a@x.com' });
    const res = await http().post('/api/auth/login').send({ email: 'a@x.com', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Email hoặc mật khẩu không đúng');
  });

  it('email không tồn tại trả cùng thông báo', async () => {
    const res = await http().post('/api/auth/login').send({ email: 'none@x.com', password: 'x' });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Email hoặc mật khẩu không đúng');
  });

  it('sai 5 lần thì tạm khoá 15 phút, kể cả khi nhập đúng', async () => {
    await createUser(ctx.prisma, { email: 'a@x.com' });
    for (let i = 0; i < 5; i++) {
      await http().post('/api/auth/login').send({ email: 'a@x.com', password: 'wrong' }).expect(401);
    }
    const res = await http().post('/api/auth/login').send({ email: 'a@x.com', password: 'Password-123' });
    expect(res.status).toBe(429);
    expect(res.body.message).toContain('15 phút');
  });

  it('cookie phiên là httpOnly và không có mật khẩu trong phản hồi', async () => {
    await createUser(ctx.prisma, { email: 'A@X.com'.toLowerCase() });
    const res = await http().post('/api/auth/login').send({ email: ' A@X.com ', password: 'Password-123' });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']?.[0]).toMatch(/mc_session=.+HttpOnly/i);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('chưa đăng nhập thì API trả 401', async () => {
    await http().get('/api/stores').expect(401);
    await http().get('/api/auth/me').expect(401);
  });

  it('mật khẩu tạm: chỉ gọi được me và đổi mật khẩu cho tới khi đổi xong', async () => {
    await createUser(ctx.prisma, { email: 'a@x.com', role: 'ADMIN', mustChangePassword: true });
    const agent = await loginAs(ctx.app, 'a@x.com');
    await agent.get('/api/auth/me').expect(200);
    const blocked = await agent.get('/api/users');
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    await agent.post('/api/auth/change-password').send({ currentPassword: 'Password-123', newPassword: 'short' }).expect(400);
    await agent.post('/api/auth/change-password').send({ currentPassword: 'nope', newPassword: 'New-password-1' }).expect(400);
    await agent.post('/api/auth/change-password').send({ currentPassword: 'Password-123', newPassword: 'New-password-1' }).expect(200);
    await agent.get('/api/users').expect(200);
  });
});

describe('Quản lý tài khoản', () => {
  it('Admin tạo tài khoản: nhận mật khẩu tạm một lần, người mới phải đổi mật khẩu', async () => {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const admin = await loginAs(ctx.app, 'admin@x.com');
    const res = await admin.post('/api/users').send({ name: 'Nhân viên', email: 'NV@x.com', role: 'USER' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'nv@x.com', role: 'USER', status: 'ACTIVE', mustChangePassword: true });
    expect(res.body.tempPassword).toHaveLength(14);

    const list = await admin.get('/api/users').expect(200);
    expect(JSON.stringify(list.body)).not.toContain(res.body.tempPassword);

    const nv = await loginAs(ctx.app, 'nv@x.com', res.body.tempPassword);
    const me = await nv.get('/api/auth/me').expect(200);
    expect(me.body.user.mustChangePassword).toBe(true);
  });

  it('email trùng trả 409; dữ liệu sai trả 400', async () => {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const admin = await loginAs(ctx.app, 'admin@x.com');
    await admin.post('/api/users').send({ name: 'A', email: 'admin@x.com', role: 'USER' }).expect(409);
    await admin.post('/api/users').send({ name: 'A', email: 'not-an-email', role: 'USER' }).expect(400);
    await admin.post('/api/users').send({ name: 'A', email: 'b@x.com', role: 'OWNER' }).expect(400);
    await admin.post('/api/users').send({ name: 'A', email: 'b@x.com', role: 'USER', isAdmin: true }).expect(400);
  });

  it('User không vào được quản lý tài khoản', async () => {
    await createUser(ctx.prisma, { email: 'u@x.com' });
    const user = await loginAs(ctx.app, 'u@x.com');
    await user.get('/api/users').expect(403);
    await user.post('/api/users').send({ name: 'A', email: 'b@x.com', role: 'ADMIN' }).expect(403);
  });

  it('khoá tài khoản: phiên đang mở bị đăng xuất, không đăng nhập lại được; mở khoá thì được', async () => {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const target = await createUser(ctx.prisma, { email: 'u@x.com' });
    const admin = await loginAs(ctx.app, 'admin@x.com');
    const user = await loginAs(ctx.app, 'u@x.com');

    await admin.post(`/api/users/${target.id}/lock`).expect(200);
    await user.get('/api/stores').expect(401);
    const relogin = await http().post('/api/auth/login').send({ email: 'u@x.com', password: 'Password-123' });
    expect(relogin.status).toBe(403);
    expect(relogin.body.message).toContain('bị khoá');

    await admin.post(`/api/users/${target.id}/unlock`).expect(200);
    await loginAs(ctx.app, 'u@x.com');
  });

  it('đặt lại mật khẩu: phiên cũ mất hiệu lực, mật khẩu cũ không dùng được', async () => {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const target = await createUser(ctx.prisma, { email: 'u@x.com' });
    const admin = await loginAs(ctx.app, 'admin@x.com');
    const user = await loginAs(ctx.app, 'u@x.com');

    const res = await admin.post(`/api/users/${target.id}/reset-password`).expect(200);
    await user.get('/api/stores').expect(401);
    await http().post('/api/auth/login').send({ email: 'u@x.com', password: 'Password-123' }).expect(401);
    const again = await loginAs(ctx.app, 'u@x.com', res.body.tempPassword);
    await again.get('/api/stores').expect(403);
  });

  it('gán role: User thành Admin thì vào được quản lý tài khoản', async () => {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const target = await createUser(ctx.prisma, { email: 'u@x.com' });
    const admin = await loginAs(ctx.app, 'admin@x.com');
    await admin.patch(`/api/users/${target.id}`).send({ role: 'ADMIN' }).expect(200);
    const promoted = await loginAs(ctx.app, 'u@x.com');
    await promoted.get('/api/users').expect(200);
  });

  it('không tự khoá, tự đổi role, tự đặt lại mật khẩu (nên luôn còn Admin đang hoạt động)', async () => {
    const me = await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const other = await createUser(ctx.prisma, { email: 'admin2@x.com', role: 'ADMIN' });
    const admin = await loginAs(ctx.app, 'admin@x.com');

    const lockSelf = await admin.post(`/api/users/${me.id}/lock`);
    expect(lockSelf.status).toBe(400);
    expect(lockSelf.body.message).toContain('Không thể tự khoá');
    await admin.patch(`/api/users/${me.id}`).send({ role: 'USER' }).expect(400);
    await admin.post(`/api/users/${me.id}/reset-password`).expect(400);

    // Hạ quyền hoặc khoá Admin khác thì được, vì người thao tác vẫn là Admin đang hoạt động.
    await admin.patch(`/api/users/${other.id}`).send({ role: 'USER' }).expect(200);
    await admin.post(`/api/users/${other.id}/lock`).expect(200);
  });

  it('ghi audit cho các thao tác quản trị', async () => {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const admin = await loginAs(ctx.app, 'admin@x.com');
    const created = await admin.post('/api/users').send({ name: 'A', email: 'b@x.com', role: 'USER' }).expect(201);
    await admin.post(`/api/users/${created.body.user.id}/lock`).expect(200);
    const actions = (await ctx.prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['user.created', 'user.locked']);
  });
});

describe('Gán store cho User', () => {
  const storeBody = (d: string) => ({ name: d, domain: d, clientId: `id-${d}`, clientSecret: 'secret' });

  async function setup() {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    const admin = await loginAs(ctx.app, 'admin@x.com');
    const a = (await admin.post('/api/stores').send(storeBody('store-a')).expect(201)).body.store;
    const b = (await admin.post('/api/stores').send(storeBody('store-b')).expect(201)).body.store;
    const c = (await admin.post('/api/stores').send(storeBody('store-c')).expect(201)).body.store;
    const u1 = await createUser(ctx.prisma, { email: 'u1@x.com' });
    const u2 = await createUser(ctx.prisma, { email: 'u2@x.com' });
    return { admin, a, b, c, u1, u2 };
  }

  const names = (res: request.Response) => res.body.stores.map((s: { name: string }) => s.name).sort();

  it('User chưa được gán thì không thấy store nào; Admin thấy tất cả', async () => {
    const { admin } = await setup();
    const user = await loginAs(ctx.app, 'u1@x.com');
    expect((await user.get('/api/stores').expect(200)).body.stores).toEqual([]);
    expect(names(await admin.get('/api/stores').expect(200))).toEqual(['store-a', 'store-b', 'store-c']);
  });

  it('gán theo store: mỗi User chỉ thấy store của mình', async () => {
    const { admin, a, b, u1, u2 } = await setup();
    await admin.put(`/api/stores/${a.id}/members`).send({ userIds: [u1.id, u2.id] }).expect(200);
    await admin.put(`/api/stores/${b.id}/members`).send({ userIds: [u2.id] }).expect(200);

    expect(names(await (await loginAs(ctx.app, 'u1@x.com')).get('/api/stores'))).toEqual(['store-a']);
    expect(names(await (await loginAs(ctx.app, 'u2@x.com')).get('/api/stores'))).toEqual(['store-a', 'store-b']);

    const members = await admin.get(`/api/stores/${a.id}/members`).expect(200);
    expect(members.body.users.map((u: { email: string }) => u.email).sort()).toEqual(['u1@x.com', 'u2@x.com']);
    const list = await admin.get('/api/stores').expect(200);
    expect(list.body.stores.find((s: { id: string }) => s.id === a.id).memberCount).toBe(2);
  });

  it('gán theo User: đặt lại toàn bộ danh sách, bỏ chọn là mất quyền', async () => {
    const { admin, a, b, c, u1 } = await setup();
    await admin.put(`/api/users/${u1.id}/stores`).send({ storeIds: [a.id, b.id] }).expect(200);
    const user = await loginAs(ctx.app, 'u1@x.com');
    expect(names(await user.get('/api/stores'))).toEqual(['store-a', 'store-b']);

    await admin.put(`/api/users/${u1.id}/stores`).send({ storeIds: [c.id] }).expect(200);
    expect(names(await user.get('/api/stores'))).toEqual(['store-c']);

    const users = await admin.get('/api/users').expect(200);
    const row = users.body.users.find((u: { id: string }) => u.id === u1.id);
    expect(row.storeIds).toEqual([c.id]);
    expect(users.body.users.find((u: { role: string }) => u.role === 'ADMIN').storeIds).toBeUndefined();

    const audit = await ctx.prisma.auditLog.findMany({ where: { action: 'user.stores_updated' } });
    expect(audit).toHaveLength(2);
  });

  it('không gán Admin, không gán ID không tồn tại; User không tự gán được', async () => {
    const { admin, a, u1 } = await setup();
    const adminRow = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'admin@x.com' } });
    const res = await admin.put(`/api/stores/${a.id}/members`).send({ userIds: [adminRow.id] });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Admin');
    await admin.put(`/api/stores/${a.id}/members`).send({ userIds: ['00000000-0000-4000-8000-000000000000'] }).expect(400);
    await admin.put(`/api/users/${u1.id}/stores`).send({ storeIds: ['00000000-0000-4000-8000-000000000000'] }).expect(400);
    await admin.put(`/api/stores/${a.id}/members`).send({ userIds: ['not-a-uuid'] }).expect(400);

    const user = await loginAs(ctx.app, 'u1@x.com');
    await user.put(`/api/users/${u1.id}/stores`).send({ storeIds: [a.id] }).expect(403);
    await user.put(`/api/stores/${a.id}/members`).send({ userIds: [u1.id] }).expect(403);
  });

  it('nâng User lên Admin thì bỏ các gán cũ', async () => {
    const { admin, a, u1 } = await setup();
    await admin.put(`/api/stores/${a.id}/members`).send({ userIds: [u1.id] }).expect(200);
    await admin.patch(`/api/users/${u1.id}`).send({ role: 'ADMIN' }).expect(200);
    expect(await ctx.prisma.storeMember.count({ where: { userId: u1.id } })).toBe(0);
  });
});

describe('Quản lý store', () => {
  async function adminAgent() {
    await createUser(ctx.prisma, { email: 'admin@x.com', role: 'ADMIN' });
    return loginAs(ctx.app, 'admin@x.com');
  }

  const body = { name: 'Store A', domain: 'https://Store-A.myshopify.com/admin', clientId: 'client-id-1234', clientSecret: 'secret-abcd' };

  it('kiểm tra kết nối không lưu gì', async () => {
    const admin = await adminAgent();
    const res = await admin.post('/api/stores/verify').send({ domain: 'store-a', clientId: 'id', clientSecret: 's' }).expect(200);
    expect(res.body.result).toMatchObject({ domain: 'store-a.myshopify.com', missingScopes: [], currency: 'USD' });
    expect(res.body.result.token).toBeUndefined();
    expect(await ctx.prisma.store.count()).toBe(0);
  });

  it('thêm store: chuẩn hoá domain, mã hoá secret và token', async () => {
    const admin = await adminAgent();
    const res = await admin.post('/api/stores').send(body).expect(201);
    expect(res.body.store).toMatchObject({
      name: 'Store A',
      domain: 'store-a.myshopify.com',
      status: 'CONNECTED',
      clientIdPreview: '••••1234',
      productsCount: 12,
      ordersToday: 3,
    });
    expect(JSON.stringify(res.body)).not.toContain('secret-abcd');
    const row = await ctx.prisma.store.findUniqueOrThrow({ where: { domain: 'store-a.myshopify.com' } });
    expect(row.clientSecretEnc).not.toContain('secret-abcd');
    expect(row.accessTokenEnc).not.toContain('shpat_');
  });

  it('domain sai 400, trùng 409, sai secret 422', async () => {
    const admin = await adminAgent();
    await admin.post('/api/stores').send({ ...body, domain: 'maconor.com' }).expect(400);
    await admin.post('/api/stores').send(body).expect(201);
    await admin.post('/api/stores').send({ ...body, domain: 'store-a' }).expect(409);
    const bad = await admin.post('/api/stores').send({ ...body, domain: 'store-b', clientSecret: 'bad' });
    expect(bad.status).toBe(422);
    expect(bad.body.message).toContain('Client Secret');
    expect(await ctx.prisma.store.count()).toBe(1);
  });

  it('store thiếu scope vẫn lưu, kèm danh sách scope thiếu', async () => {
    const admin = await adminAgent();
    const res = await admin.post('/api/stores').send({ ...body, domain: 'store-partial' }).expect(201);
    expect(res.body.store.missingScopes).toContain('write_publications');
  });

  it('User xem store được gán nhưng không thấy Client ID, không thêm/sửa/xoá/xem secret', async () => {
    const admin = await adminAgent();
    const { body: created } = await admin.post('/api/stores').send(body).expect(201);
    const u = await createUser(ctx.prisma, { email: 'u@x.com' });
    await admin.put(`/api/stores/${created.store.id}/members`).send({ userIds: [u.id] }).expect(200);
    const user = await loginAs(ctx.app, 'u@x.com');

    const list = await user.get('/api/stores').expect(200);
    expect(list.body.stores).toHaveLength(1);
    expect(list.body.stores[0].clientIdPreview).toBeUndefined();
    expect(list.body.stores[0].grantedScopes).toBeUndefined();

    const id = created.store.id;
    await user.post('/api/stores').send(body).expect(403);
    await user.patch(`/api/stores/${id}`).send({ name: 'X' }).expect(403);
    await user.delete(`/api/stores/${id}`).expect(403);
    await user.post(`/api/stores/${id}/credentials`).expect(403);
  });

  it('Admin xem Client ID/Secret bản rõ, có ghi audit', async () => {
    const admin = await adminAgent();
    const { body: created } = await admin.post('/api/stores').send(body).expect(201);
    const res = await admin.post(`/api/stores/${created.store.id}/credentials`).expect(200);
    expect(res.body.credentials).toEqual({ clientId: 'client-id-1234', clientSecret: 'secret-abcd' });
    const audit = await ctx.prisma.auditLog.findFirst({ where: { action: 'store.credentials_viewed' } });
    expect(audit?.targetId).toBe(created.store.id);
  });

  it('sửa tên không gọi Shopify; đổi secret thì kiểm tra lại và lưu secret mới', async () => {
    const admin = await adminAgent();
    const { body: created } = await admin.post('/api/stores').send(body).expect(201);
    const id = created.store.id;

    ctx.shopify.calls = [];
    await admin.patch(`/api/stores/${id}`).send({ name: 'Store A mới' }).expect(200);
    expect(ctx.shopify.calls).toEqual([]);

    await admin.patch(`/api/stores/${id}`).send({ clientSecret: 'bad' }).expect(422);
    const unchanged = await admin.post(`/api/stores/${id}/credentials`).expect(200);
    expect(unchanged.body.credentials.clientSecret).toBe('secret-abcd');

    await admin.patch(`/api/stores/${id}`).send({ clientSecret: 'secret-new' }).expect(200);
    const changed = await admin.post(`/api/stores/${id}/credentials`).expect(200);
    expect(changed.body.credentials.clientSecret).toBe('secret-new');
  });

  it('kiểm tra lại: app bị gỡ hoặc đổi secret trên Shopify thì chuyển Token lỗi', async () => {
    const admin = await adminAgent();
    const { body: created } = await admin.post('/api/stores').send(body).expect(201);
    ctx.shopify.failAuthFor.add('store-a.myshopify.com');
    const res = await admin.post(`/api/stores/${created.store.id}/check`).expect(200);
    expect(res.body.store.status).toBe('TOKEN_ERROR');
    expect(res.body.store.lastError).toContain('Client Secret');

    ctx.shopify.failAuthFor.clear();
    const ok = await admin.post(`/api/stores/${created.store.id}/check`).expect(200);
    expect(ok.body.store.status).toBe('CONNECTED');
    expect(ok.body.store.lastError).toBeNull();
  });

  it('xoá store thì bỏ luôn các gán quyền của store đó', async () => {
    const admin = await adminAgent();
    const { body: created } = await admin.post('/api/stores').send(body).expect(201);
    const u = await createUser(ctx.prisma, { email: 'u@x.com' });
    await admin.put(`/api/stores/${created.store.id}/members`).send({ userIds: [u.id] }).expect(200);
    await admin.delete(`/api/stores/${created.store.id}`).expect(200);
    expect(await ctx.prisma.storeMember.count()).toBe(0);
  });

  it('xoá store', async () => {
    const admin = await adminAgent();
    const { body: created } = await admin.post('/api/stores').send(body).expect(201);
    await admin.delete(`/api/stores/${created.store.id}`).expect(200);
    await admin.get(`/api/stores/${created.store.id}`).expect(404);
    expect(await ctx.prisma.store.count()).toBe(0);
  });
});
