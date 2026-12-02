import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MockupDesign, MockupRender, MockupScene, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../uploads/storage.service.js';
import { decodeMultipartName } from '../uploads/uploads.service.js';
import { MockupEngine, type RawImage } from './mockup-engine.js';
import { designSizeFor, scaleSlots, type Slot, slotsOutOfBounds, slotsSchema, slug } from './mockup-slots.js';
import { uniqueName, ZipStore } from './zip.js';

export const MAX_FILE_BYTES = 60 * 1024 * 1024;
const MAX_PIXELS = 120_000_000;
const BASE_MAX_SIDE = 6000;
const THUMB_PX = 480;
export const PAGE = 48;

export type Layer = 'base' | 'mask' | 'overlay';
export interface UploadedFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}
type DesignRef = { source: 'archive' | 'upload'; id: string };

const sceneBody = z.object({
  name: z.string().trim().min(1, 'Nhập tên cảnh').max(120).optional(),
  slots: slotsSchema.optional(),
});
const idsBody = (what: string) => z.object({ ids: z.array(z.string().min(1).max(64)).min(1, `Chọn ít nhất một ${what}`).max(300, 'Tối đa 300 mục mỗi lần') });
const designRef = z.object({ source: z.enum(['archive', 'upload']), id: z.string().min(1).max(64) });
const renderBody = z.object({
  sceneId: z.uuid('Cảnh không hợp lệ'),
  designs: z.array(designRef).min(1, 'Chọn ít nhất một thiết kế').max(10, 'Tối đa 10 thiết kế mỗi mockup'),
  format: z.enum(['jpg', 'png', 'webp']).default('jpg'),
  quality: z.number().int().min(50).max(100).default(90),
  width: z.number().int().min(200).max(8000).nullable().default(null),
});
const listBody = z.object({
  q: z.string().trim().max(200).default(''),
  sceneId: z.string().trim().max(64).default(''),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;


function sceneUrl(s: Pick<MockupScene, 'id' | 'version'>, layer: Layer | 'thumb') {
  return `/api/mockups/scenes/${s.id}/files/${layer}?v=${s.version}`;
}

function sceneView(s: MockupScene & { _count?: { renders: number } }) {
  return {
    id: s.id,
    name: s.name,
    width: s.width,
    height: s.height,
    version: s.version,
    slots: s.slots as unknown as Slot[],
    baseUrl: sceneUrl(s, 'base'),
    thumbUrl: sceneUrl(s, 'thumb'),
    maskUrl: s.maskKey ? sceneUrl(s, 'mask') : null,
    overlayUrl: s.overlayKey ? sceneUrl(s, 'overlay') : null,
    renders: s._count?.renders ?? 0,
    updatedAt: s.updatedAt,
  };
}

function designView(d: MockupDesign) {
  return { id: d.id, name: d.name, width: d.width, height: d.height, bytes: d.bytes, url: `/api/mockups/designs/${d.id}/file`, thumbUrl: `/api/mockups/designs/${d.id}/file?size=thumb`, createdAt: d.createdAt, createdById: d.createdById };
}

function renderView(r: MockupRender) {
  const url = `/api/mockups/renders/${r.id}/file`;
  return {
    id: r.id,
    sceneId: r.sceneId,
    sceneName: r.sceneName,
    designs: r.designs,
    filename: r.filename,
    format: r.format,
    width: r.width,
    height: r.height,
    bytes: r.bytes,
    ms: r.ms,
    url,
    thumbUrl: `${url}?size=thumb`,
    downloadUrl: `${url}?download=1`,
    createdAt: r.createdAt,
    createdById: r.createdById,
  };
}

async function thumbOf(buf: Buffer): Promise<Buffer> {
  return sharp(buf, { limitInputPixels: MAX_PIXELS }).rotate().resize(THUMB_PX, THUMB_PX, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toBuffer();
}

/** Đọc thông tin ảnh; file hỏng hoặc không phải ảnh → 400. */
async function probe(file: UploadedFile | undefined, label: string) {
  if (!file?.buffer?.length) throw new BadRequestException([`Chưa chọn ${label}`]);
  try {
    const m = await sharp(file.buffer, { limitInputPixels: MAX_PIXELS }).metadata();
    if (!m.width || !m.height || !['jpeg', 'png', 'webp', 'gif', 'tiff'].includes(m.format ?? '')) throw new Error('format');
    const swap = (m.orientation ?? 1) >= 5;
    return { width: swap ? m.height : m.width, height: swap ? m.width : m.height, format: m.format! };
  } catch {
    throw new BadRequestException([`${decodeMultipartName(file.originalname)} không phải ảnh JPG, PNG, WebP, GIF hoặc TIFF (tối đa ${MAX_PIXELS / 1e6} triệu điểm ảnh)`]);
  }
}

/**
 * Mockup: cảnh (ảnh nền + vùng đặt thiết kế), thiết kế tải lên, ảnh đã dựng.
 * Phần hình học và ghép lớp chạy trong Python + OpenCV (MockupEngine); sharp chuẩn hoá ảnh vào/ra.
 */
@Injectable()
export class MockupsService {
  private readonly raws = new Map<string, Promise<RawImage>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly engine: MockupEngine,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ cảnh

  async listScenes() {
    const rows = await this.prisma.mockupScene.findMany({ orderBy: { updatedAt: 'desc' }, include: { _count: { select: { renders: true } } } });
    return { scenes: rows.map(sceneView) };
  }

  private async sceneRow(id: string): Promise<MockupScene> {
    const s = z.uuid().safeParse(id).success ? await this.prisma.mockupScene.findUnique({ where: { id } }) : null;
    if (!s) throw new NotFoundException('Không tìm thấy cảnh mockup');
    return s;
  }

  async getScene(id: string) {
    const s = await this.prisma.mockupScene.findUnique({ where: { id: (await this.sceneRow(id)).id }, include: { _count: { select: { renders: true } } } });
    return { scene: sceneView(s!) };
  }

  /** Ảnh nền: xoay theo EXIF, về sRGB, nền trắng nếu có trong suốt, cạnh dài tối đa 6000 px. */
  private async normalizeBase(file: UploadedFile | undefined) {
    await probe(file, 'ảnh nền');
    const { data, info } = await sharp(file!.buffer, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize(BASE_MAX_SIDE, BASE_MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .jpeg({ quality: 94, chromaSubsampling: '4:4:4', mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  }

  async createScene(file: UploadedFile | undefined, rawName: unknown, actor: AuthUser) {
    const base = await this.normalizeBase(file);
    const name = (typeof rawName === 'string' && rawName.trim()) || decodeMultipartName(file!.originalname).replace(/\.[^.]+$/, '') || 'Cảnh mới';
    const id = randomUUID();
    const baseKey = `mockup/scenes/${id}/base-v1.jpg`;
    const thumbKey = `mockup/scenes/${id}/thumb-v1.webp`;
    await this.storage.put(baseKey, base.data, 'image/jpeg');
    await this.storage.put(thumbKey, await thumbOf(base.data), 'image/webp');
    const s = await this.prisma.mockupScene.create({ data: { id, name: name.slice(0, 120), width: base.width, height: base.height, baseKey, thumbKey, createdById: actor.id } });
    await this.audit.record({ actorId: actor.id, action: 'mockup.scene.create', targetType: 'mockup_scene', targetId: id, meta: { name: s.name } });
    return { scene: sceneView(s) };
  }

  async updateScene(id: string, body: unknown, actor: AuthUser) {
    const s = await this.sceneRow(id);
    const b = parseOrThrow(sceneBody, body);
    if (b.slots) {
      const bad = slotsOutOfBounds(b.slots, s.width, s.height);
      if (bad) throw new BadRequestException([bad]);
      if (new Set(b.slots.map((x) => x.id)).size !== b.slots.length) throw new BadRequestException(['Mã vùng bị trùng']);
    }
    const u = await this.prisma.mockupScene.update({
      where: { id: s.id },
      data: { ...(b.name ? { name: b.name } : {}), ...(b.slots ? { slots: b.slots as unknown as Prisma.InputJsonValue } : {}) },
    });
    await this.audit.record({ actorId: actor.id, action: 'mockup.scene.update', targetType: 'mockup_scene', targetId: s.id, meta: { name: u.name, slots: (u.slots as unknown[]).length } });
    return { scene: sceneView(u) };
  }

  /** Thay ảnh nền (co giãn toạ độ vùng theo cỡ mới), hoặc đặt mặt nạ / lớp phủ (đưa về đúng cỡ ảnh nền). */
  async setLayer(id: string, layer: string, file: UploadedFile | undefined, actor: AuthUser) {
    const s = await this.sceneRow(id);
    const v = s.version + 1;
    const data: Prisma.MockupSceneUpdateInput = { version: v };
    const old: string[] = [];
    if (layer === 'base') {
      const base = await this.normalizeBase(file);
      data.baseKey = `mockup/scenes/${s.id}/base-v${v}.jpg`;
      data.thumbKey = `mockup/scenes/${s.id}/thumb-v${v}.webp`;
      data.width = base.width;
      data.height = base.height;
      if (base.width !== s.width || base.height !== s.height) {
        data.slots = scaleSlots(s.slots as unknown as Slot[], base.width / s.width, base.height / s.height) as unknown as Prisma.InputJsonValue;
      }
      await this.storage.put(data.baseKey, base.data, 'image/jpeg');
      await this.storage.put(data.thumbKey, await thumbOf(base.data), 'image/webp');
      old.push(s.baseKey, s.thumbKey);
    } else if (layer === 'mask' || layer === 'overlay') {
      await probe(file, layer === 'mask' ? 'ảnh mặt nạ' : 'ảnh lớp phủ');
      let img = sharp(file!.buffer, { limitInputPixels: MAX_PIXELS }).rotate().resize(s.width, s.height, { fit: 'fill' });
      // Mặt nạ: trắng = hiện thiết kế, đen hoặc trong suốt = che.
      img = layer === 'mask' ? img.flatten({ background: '#000000' }).toColourspace('b-w') : img.ensureAlpha().toColourspace('srgb');
      const png = await img.png({ compressionLevel: 6 }).toBuffer();
      const key = `mockup/scenes/${s.id}/${layer}-v${v}.png`;
      await this.storage.put(key, png, 'image/png');
      if (layer === 'mask') {
        data.maskKey = key;
        if (s.maskKey) old.push(s.maskKey);
      } else {
        data.overlayKey = key;
        if (s.overlayKey) old.push(s.overlayKey);
      }
    } else {
      throw new BadRequestException(['Lớp phải là base, mask hoặc overlay']);
    }
    const u = await this.prisma.mockupScene.update({ where: { id: s.id }, data });
    await this.storage.delete(old);
    await this.forgetRaws(s);
    await this.audit.record({ actorId: actor.id, action: `mockup.scene.${layer}`, targetType: 'mockup_scene', targetId: s.id });
    return { scene: sceneView(u) };
  }

  async clearLayer(id: string, layer: string, actor: AuthUser) {
    const s = await this.sceneRow(id);
    if (layer !== 'mask' && layer !== 'overlay') throw new BadRequestException(['Chỉ gỡ được mặt nạ hoặc lớp phủ']);
    const key = layer === 'mask' ? s.maskKey : s.overlayKey;
    const u = await this.prisma.mockupScene.update({ where: { id: s.id }, data: { version: s.version + 1, ...(layer === 'mask' ? { maskKey: null } : { overlayKey: null }) } });
    if (key) await this.storage.delete([key]);
    await this.forgetRaws(s);
    await this.audit.record({ actorId: actor.id, action: `mockup.scene.${layer}.remove`, targetType: 'mockup_scene', targetId: s.id });
    return { scene: sceneView(u) };
  }

  async removeScenes(body: unknown, actor: AuthUser) {
    const { ids } = parseOrThrow(idsBody('cảnh'), body);
    const rows = await this.prisma.mockupScene.findMany({ where: { id: { in: ids.filter((i) => z.uuid().safeParse(i).success) } } });
    if (!rows.length) return { deleted: 0 };
    await this.prisma.mockupScene.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await this.storage.delete(rows.flatMap((r) => [r.baseKey, r.thumbKey, r.maskKey, r.overlayKey].filter((k): k is string => !!k)));
    for (const r of rows) await this.forgetRaws(r);
    await this.audit.record({ actorId: actor.id, action: 'mockup.scene.delete', targetType: 'mockup_scene', targetId: rows[0]!.id, meta: { count: rows.length, names: rows.map((r) => r.name).slice(0, 20) } });
    return { deleted: rows.length };
  }

  async sceneFile(id: string, layer: string) {
    const s = await this.sceneRow(id);
    const key = { base: s.baseKey, thumb: s.thumbKey, mask: s.maskKey, overlay: s.overlayKey }[layer];
    if (!key) throw new NotFoundException('Cảnh chưa có lớp này');
    const ext = key.split('.').pop()!;
    return { body: await this.storage.get(key), mimeType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`, name: `${slug(s.name)}-${layer}.${ext}` };
  }

  // ------------------------------------------------------------------ ảnh thô cho bộ dựng

  private rawName(s: Pick<MockupScene, 'id' | 'version'>, layer: Layer) {
    return `scene-${s.id}-v${s.version}-${layer}.raw`;
  }

  private async forgetRaws(s: Pick<MockupScene, 'id' | 'version'>) {
    const names = (['base', 'mask', 'overlay'] as const).map((l) => this.rawName(s, l));
    for (const n of names) this.raws.delete(n);
    await this.engine.removeFiles(names.map((n) => `${this.engine.cacheDir}/${n}`));
  }

  /** Lớp của cảnh ở dạng RGBA (mặt nạ: 1 kênh), đúng cỡ ảnh nền; lưu tạm trên đĩa, dùng lại giữa các lần dựng. */
  private async raw(s: MockupScene, layer: Layer): Promise<RawImage> {
    const name = this.rawName(s, layer);
    const cached = this.raws.get(name);
    if (cached) {
      const r = await cached;
      if (existsSync(r.path)) return r;
    }
    const p = (async () => {
      const key = layer === 'base' ? s.baseKey : layer === 'mask' ? s.maskKey! : s.overlayKey!;
      let img = sharp(await this.storage.get(key), { limitInputPixels: MAX_PIXELS }).resize(s.width, s.height, { fit: 'fill' });
      img = layer === 'mask' ? img.removeAlpha().extractChannel(0) : img.ensureAlpha();
      const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
      const expected = layer === 'mask' ? 1 : 4;
      if (info.channels !== expected) throw new Error(`Lớp ${layer} có ${info.channels} kênh`);
      return { path: await this.engine.writeTemp(name, data), w: info.width, h: info.height, cache: true };
    })();
    this.raws.set(name, p);
    p.catch(() => this.raws.delete(name));
    return p;
  }

  /** Thiết kế cho một vùng: cắt/đệm theo tỉ lệ vùng (giữa ảnh), rồi về đúng cỡ cần dựng, RGBA thô. */
  private async prepareDesign(buf: Buffer, slot: Slot): Promise<{ data: Buffer; w: number; h: number }> {
    const { width, height } = designSizeFor(slot);
    const src = sharp(buf, { limitInputPixels: MAX_PIXELS }).rotate().toColourspace('srgb');
    let staged: Buffer;
    let sw = width;
    let sh = height;
    if (slot.fit === 'fill') {
      staged = await src.resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
    } else {
      sh = height;
      sw = Math.max(1, Math.round(height * slot.aspect));
      const r = await src
        .resize(sw, sh, { fit: slot.fit, position: 'centre', background: { r: 255, g: 255, b: 255, alpha: 1 } })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      staged = r.data;
      if (r.info.width !== width || r.info.height !== height) {
        staged = await sharp(r.data, { raw: { width: r.info.width, height: r.info.height, channels: 4 } }).resize(width, height, { fit: 'fill' }).raw().toBuffer();
      }
      sw = width;
      sh = height;
    }
    return { data: staged, w: sw, h: sh };
  }

  /** Dựng một ảnh: mỗi vùng lấy thiết kế thứ slot.design trong bộ (thiếu thì lấy thiết kế đầu). */
  private async compose(s: MockupScene, slots: Slot[], designs: Buffer[], out: { format: 'jpg' | 'png' | 'webp'; quality: number; width: number | null }) {
    if (!slots.length) throw new BadRequestException(['Cảnh chưa có vùng đặt thiết kế: mở trình sửa cảnh để thêm vùng']);
    const temps: string[] = [];
    try {
      const [base, mask, overlay] = await Promise.all([this.raw(s, 'base'), s.maskKey ? this.raw(s, 'mask') : null, s.overlayKey ? this.raw(s, 'overlay') : null]);
      const prepared = new Map<string, RawImage>();
      const slotDesigns: RawImage[] = [];
      for (const slot of slots) {
        const idx = slot.design < designs.length ? slot.design : 0;
        const size = designSizeFor(slot);
        const key = `${idx}|${size.width}x${size.height}|${slot.fit}|${slot.fit === 'fill' ? '' : slot.aspect}`;
        let r = prepared.get(key);
        if (!r) {
          let d: { data: Buffer; w: number; h: number };
          try {
            d = await this.prepareDesign(designs[idx]!, slot);
          } catch {
            throw new BadRequestException(['Không đọc được ảnh thiết kế']);
          }
          const file = await this.engine.writeTemp(`job-${randomUUID()}.rgba`, d.data);
          temps.push(file);
          r = { path: file, w: d.w, h: d.h };
          prepared.set(key, r);
        }
        slotDesigns.push(r);
      }
      const outPath = this.engine.tempPath(out.format);
      temps.push(outPath);
      const res = await this.engine.render({ base, mask, overlay, slots, designs: slotDesigns, out: { path: outPath, ...out, width: out.width && out.width < s.width ? out.width : null } });
      return { buffer: await readFile(outPath), ...res };
    } finally {
      await this.engine.removeFiles(temps);
    }
  }

  /** Dựng thử trên máy chủ với vùng đang sửa (chưa lưu) và một ảnh thiết kế gửi kèm; không lưu kết quả. */
  async preview(id: string, files: UploadedFile[], rawSlots: unknown, rawWidth: unknown) {
    const s = await this.sceneRow(id);
    if (!files.length) await probe(undefined, 'ảnh thiết kế');
    for (const f of files) await probe(f, 'ảnh thiết kế');
    let slotsInput: unknown = s.slots;
    if (typeof rawSlots === 'string' && rawSlots) {
      try {
        slotsInput = JSON.parse(rawSlots);
      } catch {
        throw new BadRequestException(['Danh sách vùng không hợp lệ']);
      }
    }
    const slots = parseOrThrow(slotsSchema, slotsInput);
    const bad = slotsOutOfBounds(slots, s.width, s.height);
    if (bad) throw new BadRequestException([bad]);
    const width = Math.min(4000, Math.max(200, Number(rawWidth) || 1600));
    const r = await this.compose(s, slots, files.map((f) => f.buffer), { format: 'jpg', quality: 88, width });
    return { body: r.buffer, ms: r.ms };
  }

  // ------------------------------------------------------------------ thiết kế tải lên

  async listDesigns(query: unknown) {
    const q = parseOrThrow(listBody, query);
    const where: Prisma.MockupDesignWhereInput = q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {};
    const [rows, total] = await Promise.all([
      this.prisma.mockupDesign.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * PAGE, take: PAGE }),
      this.prisma.mockupDesign.count({ where }),
    ]);
    return { designs: rows.map(designView), total, page: q.page, pages: Math.max(1, Math.ceil(total / PAGE)) };
  }

  async createDesign(file: UploadedFile | undefined, actor: AuthUser) {
    const info = await probe(file, 'ảnh thiết kế');
    const id = randomUUID();
    const ext = info.format === 'jpeg' ? 'jpg' : info.format === 'tiff' ? 'tif' : info.format;
    const storageKey = `mockup/designs/${id}.${ext}`;
    const thumbKey = `mockup/designs/${id}.thumb.webp`;
    await this.storage.put(storageKey, file!.buffer, info.format === 'jpeg' ? 'image/jpeg' : `image/${info.format}`);
    await this.storage.put(thumbKey, await thumbOf(file!.buffer), 'image/webp');
    const name = decodeMultipartName(file!.originalname).replace(/\.[^.]+$/, '').slice(0, 160) || 'Thiết kế';
    const d = await this.prisma.mockupDesign.create({
      data: { id, name, mimeType: info.format === 'jpeg' ? 'image/jpeg' : `image/${info.format}`, bytes: file!.size, width: info.width, height: info.height, storageKey, thumbKey, createdById: actor.id },
    });
    return { design: designView(d) };
  }

  async designFile(id: string, thumb: boolean) {
    const d = z.uuid().safeParse(id).success ? await this.prisma.mockupDesign.findUnique({ where: { id } }) : null;
    if (!d) throw new NotFoundException('Không tìm thấy thiết kế');
    const key = thumb ? d.thumbKey : d.storageKey;
    return { body: await this.storage.get(key), mimeType: thumb ? 'image/webp' : d.mimeType, name: `${slug(d.name)}.${key.split('.').pop()}` };
  }

  async removeDesigns(body: unknown, actor: AuthUser) {
    const { ids } = parseOrThrow(idsBody('thiết kế'), body);
    const rows = await this.prisma.mockupDesign.findMany({ where: { id: { in: ids.filter((i) => z.uuid().safeParse(i).success) } } });
    if (actor.role !== 'ADMIN' && rows.some((r) => r.createdById !== actor.id)) throw new ForbiddenException('Chỉ xoá được thiết kế mình tải lên');
    await this.prisma.mockupDesign.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await this.storage.delete(rows.flatMap((r) => [r.storageKey, r.thumbKey]));
    return { deleted: rows.length };
  }

  // ------------------------------------------------------------------ dựng mockup

  private async loadDesign(ref: DesignRef): Promise<{ buffer: Buffer; source: DesignRef['source']; id: string; name: string; code: string | null }> {
    if (ref.source === 'archive') {
      const img = await this.prisma.archiveImage.findUnique({ where: { id: ref.id }, include: { card: { select: { code: true, deletedAt: true } } } });
      if (!img || img.card.deletedAt) throw new NotFoundException('Không tìm thấy ảnh thiết kế trong kho Trello');
      return { buffer: await this.storage.get(img.storageKey), source: 'archive', id: img.id, name: img.name, code: img.card.code };
    }
    const d = z.uuid().safeParse(ref.id).success ? await this.prisma.mockupDesign.findUnique({ where: { id: ref.id } }) : null;
    if (!d) throw new NotFoundException('Không tìm thấy thiết kế đã tải lên');
    return { buffer: await this.storage.get(d.storageKey), source: 'upload', id: d.id, name: d.name, code: null };
  }

  async render(body: unknown, actor: AuthUser) {
    const b = parseOrThrow(renderBody, body);
    const s = await this.sceneRow(b.sceneId);
    const slots = parseOrThrow(slotsSchema, s.slots);
    const designs = await Promise.all(b.designs.map((d) => this.loadDesign(d)));
    const out = await this.compose(
      s,
      slots,
      designs.map((d) => d.buffer),
      { format: b.format, quality: b.quality, width: b.width },
    );
    const id = randomUUID();
    const storageKey = `mockup/renders/${id}.${b.format}`;
    const thumbKey = `mockup/renders/${id}.thumb.webp`;
    await this.storage.put(storageKey, out.buffer, MIME[b.format]);
    await this.storage.put(thumbKey, await thumbOf(out.buffer), 'image/webp');
    const label = [...new Set(designs.map((d) => d.code ?? d.name))].join('+');
    const r = await this.prisma.mockupRender.create({
      data: {
        id,
        sceneId: s.id,
        sceneName: s.name,
        designs: designs.map(({ source, id: did, name, code }) => ({ source, id: did, name, code })),
        filename: `${slug(label)}-${slug(s.name, 40)}.${b.format}`,
        format: b.format,
        width: out.width,
        height: out.height,
        bytes: out.buffer.length,
        ms: out.ms,
        storageKey,
        thumbKey,
        createdById: actor.id,
      },
    });
    return { render: renderView(r) };
  }

  async listRenders(query: unknown) {
    const q = parseOrThrow(listBody, query);
    const where: Prisma.MockupRenderWhereInput = {
      ...(q.q ? { filename: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(q.sceneId ? { sceneId: q.sceneId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.mockupRender.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * PAGE, take: PAGE }),
      this.prisma.mockupRender.count({ where }),
    ]);
    return { renders: rows.map(renderView), total, page: q.page, pages: Math.max(1, Math.ceil(total / PAGE)) };
  }

  private async renderRow(id: string) {
    const r = z.uuid().safeParse(id).success ? await this.prisma.mockupRender.findUnique({ where: { id } }) : null;
    if (!r) throw new NotFoundException('Không tìm thấy ảnh mockup');
    return r;
  }

  async renderFile(id: string, thumb: boolean) {
    const r = await this.renderRow(id);
    return { body: await this.storage.get(thumb ? r.thumbKey : r.storageKey), mimeType: thumb ? 'image/webp' : MIME[r.format as keyof typeof MIME], name: r.filename };
  }

  async removeRenders(body: unknown, actor: AuthUser) {
    const { ids } = parseOrThrow(idsBody('ảnh'), body);
    const rows = await this.prisma.mockupRender.findMany({ where: { id: { in: ids.filter((i) => z.uuid().safeParse(i).success) } } });
    if (actor.role !== 'ADMIN' && rows.some((r) => r.createdById !== actor.id)) throw new ForbiddenException('Chỉ xoá được ảnh mockup mình tạo');
    await this.prisma.mockupRender.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await this.storage.delete(rows.flatMap((r) => [r.storageKey, r.thumbKey]));
    if (rows.length) await this.audit.record({ actorId: actor.id, action: 'mockup.render.delete', targetType: 'mockup_render', targetId: rows[0]!.id, meta: { count: rows.length } });
    return { deleted: rows.length };
  }

  /** Các ảnh đã chọn, theo thứ tự chọn; tổng dưới 3,5 GB (ZIP không dùng ZIP64). */
  async zipRows(body: unknown) {
    const { ids } = parseOrThrow(idsBody('ảnh'), body);
    const rows = await this.prisma.mockupRender.findMany({ where: { id: { in: ids.filter((i) => z.uuid().safeParse(i).success) } } });
    if (!rows.length) throw new NotFoundException('Không tìm thấy ảnh mockup');
    if (rows.reduce((n, r) => n + r.bytes, 0) > 3.5 * 1024 ** 3) throw new BadRequestException(['Quá 3,5 GB: chọn ít ảnh hơn']);
    const order = new Map(ids.map((id, i) => [id, i]));
    return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }

  async writeZip(rows: MockupRender[], write: (b: Buffer) => Promise<void>) {
    const zip = new ZipStore(write);
    const used = new Set<string>();
    for (const r of rows) await zip.add(uniqueName(r.filename, used), await this.storage.get(r.storageKey), r.createdAt);
    await zip.finish();
  }
}
