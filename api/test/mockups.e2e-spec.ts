import sharp from 'sharp';
import type { Response } from 'supertest';
import { BoardArchiveService } from '../src/board-archive/board-archive.service.js';
import { createTestApp, createUser, loginAs, resetDb, type TestContext } from './helpers.js';

/** Dựng thật bằng Python + OpenCV (api/render/.venv), kiểm tra màu điểm ảnh ở vị trí biết trước. */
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

type Agent = Awaited<ReturnType<typeof loginAs>>;
const binary = (res: Response & NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
const getBinary = async (a: Agent, url: string) => (await a.get(url).buffer(true).parse(binary as never).expect(200)).body as Buffer;

/** Ảnh nền 1200×800 xám 200, tờ giấy trắng 250 ở (300..900, 200..600). */
async function basePng() {
  const W = 1200;
  const H = 800;
  const px = Buffer.alloc(W * H * 3, 200);
  for (let y = 200; y < 600; y++) for (let x = 300; x < 900; x++) px.fill(250, (y * W + x) * 3, (y * W + x) * 3 + 3);
  return sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}
/** Thiết kế 600×400: nửa trái đỏ, nửa phải xanh dương. */
async function designPng() {
  const W = 600;
  const H = 400;
  const px = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) px.set(i % W < W / 2 ? [255, 0, 0] : [0, 0, 255], i * 3);
  return sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}
async function pixel(img: Buffer, x: number, y: number) {
  const { data, info } = await sharp(img).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * 3;
  return [data[i], data[i + 1], data[i + 2]];
}
const near = (got: number[], want: number[], tol = 3) => got.every((v, i) => Math.abs(v - want[i]!) <= tol);

const slot = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  name: 'Trang lịch',
  corners: [[300, 200], [900, 200], [900, 600], [300, 600]],
  grid: null,
  aspect: 1.5,
  fit: 'fill',
  shading: 0,
  whitePoint: null,
  design: 0,
  ...over,
});

async function setup() {
  await createUser(ctx.prisma, { email: 'a@x.com', role: 'ADMIN' });
  await createUser(ctx.prisma, { email: 'u@x.com' });
  const a = await loginAs(ctx.app, 'a@x.com');
  const u = await loginAs(ctx.app, 'u@x.com');
  const scene = (await a.post('/api/mockups/scenes').attach('file', await basePng(), 'nen.png').field('name', 'Treo tường').expect(201)).body.scene;
  return { a, u, scene };
}

describe('Mockup', () => {
  it('cảnh: chỉ Admin tạo / sửa; kiểm tra vùng; ảnh nền và ảnh nhỏ', async () => {
    const { a, u, scene } = await setup();
    expect(scene).toMatchObject({ name: 'Treo tường', width: 1200, height: 800, version: 1, slots: [], maskUrl: null });
    await u.post('/api/mockups/scenes').attach('file', await basePng(), 'x.png').expect(403);
    await u.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot()] }).expect(403);
    await a.post('/api/mockups/scenes').attach('file', Buffer.from('not an image'), 'x.png').expect(400);

    const bad = await a.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot({ corners: [[0, 0], [1, 1], [2, 2]] })] }).expect(400);
    expect(bad.body.message.join(' ')).toContain('4 góc');
    await a.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot({ corners: [[-5000, 0], [900, 200], [900, 600], [300, 600]] })] }).expect(400);
    await a.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot(), slot()] }).expect(400);
    const ok = (await a.patch(`/api/mockups/scenes/${scene.id}`).send({ name: 'Treo tường gỗ', slots: [slot()] }).expect(200)).body.scene;
    expect(ok).toMatchObject({ name: 'Treo tường gỗ', slots: [{ id: 's1', fit: 'fill' }] });

    const list = (await u.get('/api/mockups/scenes').expect(200)).body.scenes;
    expect(list).toHaveLength(1);
    const base = await getBinary(u, list[0].baseUrl.replace(/^\/api/, '/api'));
    expect((await sharp(base).metadata()).format).toBe('jpeg');
    const thumb = await getBinary(u, list[0].thumbUrl);
    expect((await sharp(thumb).metadata()).width).toBeLessThanOrEqual(480);
  });

  it('dựng: thiết kế đúng vị trí, mặt nạ che, lớp phủ, dựng thử; ảnh nền giữ nguyên ngoài vùng', async () => {
    const { a, u, scene } = await setup();
    await a.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot()] }).expect(200);
    const design = (await u.post('/api/mockups/designs').attach('file', await designPng(), 'Lịch tháng 1.png').expect(201)).body.design;
    expect(design).toMatchObject({ name: 'Lịch tháng 1', width: 600, height: 400 });

    const r = (await u.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [{ source: 'upload', id: design.id }], format: 'png' }).expect(201)).body.render;
    expect(r).toMatchObject({ sceneName: 'Treo tường', format: 'png', width: 1200, height: 800, filename: 'Lich-thang-1-Treo-tuong.png' });
    let img = await getBinary(u, r.url);
    expect(near(await pixel(img, 450, 400), [255, 0, 0])).toBe(true);
    expect(near(await pixel(img, 750, 400), [0, 0, 255])).toBe(true);
    expect(near(await pixel(img, 100, 100), [200, 200, 200])).toBe(true);

    // Mặt nạ che nửa phải tờ giấy → thấy lại giấy trắng; lớp phủ đỏ đặc ở góc trên trái.
    const maskPx = Buffer.alloc(1200 * 800, 0);
    for (let y = 0; y < 800; y++) maskPx.fill(255, y * 1200, y * 1200 + 600);
    const mask = await sharp(maskPx, { raw: { width: 1200, height: 800, channels: 1 } }).png().toBuffer();
    const ovPx = Buffer.alloc(1200 * 800 * 4, 0);
    for (let y = 0; y < 50; y++) for (let x = 0; x < 50; x++) ovPx.set([0, 255, 0, 255], (y * 1200 + x) * 4);
    const overlay = await sharp(ovPx, { raw: { width: 1200, height: 800, channels: 4 } }).png().toBuffer();
    await u.put(`/api/mockups/scenes/${scene.id}/layers/mask`).attach('file', mask, 'mask.png').expect(403);
    await a.put(`/api/mockups/scenes/${scene.id}/layers/mask`).attach('file', mask, 'mask.png').expect(200);
    const sc = (await a.put(`/api/mockups/scenes/${scene.id}/layers/overlay`).attach('file', overlay, 'ov.png').expect(200)).body.scene;
    expect(sc.version).toBe(3);
    expect(sc.maskUrl).toContain('v=3');

    const r2 = (await u.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [{ source: 'upload', id: design.id }], format: 'png', width: 600 }).expect(201)).body.render;
    expect(r2).toMatchObject({ width: 600, height: 400 });
    img = await getBinary(u, r2.url);
    expect(near(await pixel(img, 225, 200), [255, 0, 0], 6)).toBe(true);
    expect(near(await pixel(img, 375, 200), [250, 250, 250], 6)).toBe(true);
    expect(near(await pixel(img, 10, 10), [0, 255, 0], 6)).toBe(true);

    await a.delete(`/api/mockups/scenes/${scene.id}/layers/mask`).expect(200);
    // Dựng thử: vùng chưa lưu (dời sang trái 200 px), ảnh gửi kèm.
    const prev = await a
      .post(`/api/mockups/scenes/${scene.id}/preview`)
      .attach('file', await designPng(), 'd.png')
      .field('slots', JSON.stringify([slot({ corners: [[100, 200], [700, 200], [700, 600], [100, 600]] })]))
      .field('width', '1200')
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect(prev.headers['content-type']).toBe('image/jpeg');
    expect(near(await pixel(prev.body as Buffer, 250, 400), [255, 0, 0], 12)).toBe(true);
    expect(near(await pixel(prev.body as Buffer, 550, 400), [0, 0, 255], 12)).toBe(true);
    // Chưa lưu: cảnh vẫn ở vị trí cũ.
    expect((await a.get(`/api/mockups/scenes/${scene.id}`).expect(200)).body.scene.slots[0].corners[0]).toEqual([300, 200]);
  });

  it('cover cắt giữa ảnh theo tỉ lệ vùng; đổ bóng làm tối theo nền; lưới uốn chạy được', async () => {
    const { a, u, scene } = await setup();
    // Vùng tỉ lệ 1:1 nhưng thiết kế 3:2 → cover cắt hai bên, giữa ảnh là ranh giới đỏ/xanh.
    await a.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot({ fit: 'cover', aspect: 1, shading: 1, whitePoint: 0.98 })] }).expect(200);
    const design = (await u.post('/api/mockups/designs').attach('file', await designPng(), 'd.png').expect(201)).body.design;
    const r = (await u.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [{ source: 'upload', id: design.id }], format: 'png' }).expect(201)).body.render;
    const img = await getBinary(u, r.url);
    expect(near(await pixel(img, 590, 400), [255, 0, 0], 4)).toBe(true);
    expect(near(await pixel(img, 610, 400), [0, 0, 255], 4)).toBe(true);
    expect(near(await pixel(img, 310, 400), [255, 0, 0], 4)).toBe(true);

    const offsets = Array.from({ length: 9 }, () => [0, 0]);
    offsets[1] = [0, 30]; // nút giữa mép trên: mép trên võng xuống 30 px ở giữa
    await a.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot({ grid: { cols: 2, rows: 2, offsets } })] }).expect(200);
    const r2 = (await u.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [{ source: 'upload', id: design.id }], format: 'png' }).expect(201)).body.render;
    const curved = await getBinary(u, r2.url);
    expect(near(await pixel(curved, 620, 215), [250, 250, 250], 6)).toBe(true); // lộ giấy trên mép võng
    expect(near(await pixel(curved, 620, 245), [0, 0, 255], 6)).toBe(true);
    expect(near(await pixel(curved, 305, 203), [255, 0, 0], 6)).toBe(true); // góc giữ nguyên
  });

  it('thiết kế từ kho Trello; danh sách; ZIP; quyền xoá; xoá cảnh giữ ảnh đã dựng', async () => {
    const { a, u, scene } = await setup();
    await a.patch(`/api/mockups/scenes/${scene.id}`).send({ slots: [slot()] }).expect(200);
    await a.post('/api/board-archive/import').expect(201);
    await ctx.app.get(BoardArchiveService).waitImport();
    const r1 = (await a.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [{ source: 'archive', id: 'a1' }] }).expect(201)).body.render;
    expect(r1).toMatchObject({ format: 'jpg', filename: 'FMP125-Treo-tuong.jpg', designs: [{ source: 'archive', id: 'a1', code: 'FMP125' }] });
    await a.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [{ source: 'archive', id: 'nope' }] }).expect(404);
    await a.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [] }).expect(400);
    const r2 = (await a.post('/api/mockups/renders').send({ sceneId: scene.id, designs: [{ source: 'archive', id: 'a1' }], format: 'webp' }).expect(201)).body.render;

    const list = (await u.get('/api/mockups/renders').expect(200)).body;
    expect(list.total).toBe(2);
    expect((await u.get('/api/mockups/renders?q=fmp125').expect(200)).body.total).toBe(2);

    const zip = (await u.post('/api/mockups/renders/zip').send({ ids: [r1.id, r2.id] }).buffer(true).parse(binary as never).expect(200)).body as Buffer;
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const eocd = zip.length - 22;
    expect(zip.readUInt32LE(eocd)).toBe(0x06054b50);
    expect(zip.readUInt16LE(eocd + 10)).toBe(2);
    const nameLen = zip.readUInt16LE(26);
    expect(zip.subarray(30, 30 + nameLen).toString()).toBe('FMP125-Treo-tuong.jpg');
    const size = zip.readUInt32LE(18);
    expect(zip.subarray(30 + nameLen, 30 + nameLen + size).equals(await getBinary(u, r1.url))).toBe(true);

    await u.post('/api/mockups/renders/delete').send({ ids: [r1.id] }).expect(403);
    await a.post('/api/mockups/scenes/delete').send({ ids: [scene.id] }).expect(200);
    const kept = (await a.get('/api/mockups/renders').expect(200)).body.renders;
    expect(kept.map((r: { sceneId: string | null; sceneName: string }) => [r.sceneId, r.sceneName])).toEqual([[null, 'Treo tường'], [null, 'Treo tường']]);
    expect((await a.post('/api/mockups/renders/delete').send({ ids: [r1.id, r2.id] }).expect(200)).body.deleted).toBe(2);
    await a.get(r1.url).expect(404);
  });
});
