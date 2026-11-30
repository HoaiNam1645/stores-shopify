import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import type { Upload } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { probeImage } from './image-probe.js';
import { StorageService } from './storage.service.js';

/** Giới hạn của Shopify cho ảnh sản phẩm. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 5000;

export interface UploadView {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  url: string;
}

export function uploadView(u: Upload): UploadView {
  return { id: u.id, filename: u.filename, mimeType: u.mimeType, size: u.size, width: u.width, height: u.height, url: `/api/uploads/${u.id}` };
}

@Injectable()
export class UploadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async create(file: { originalname: string; buffer: Buffer; size: number } | undefined, actor: AuthUser): Promise<Upload> {
    if (!file?.buffer?.length) throw new BadRequestException(['Chưa chọn file ảnh']);
    return this.createFromBuffer(file.buffer, decodeMultipartName(file.originalname), actor);
  }

  /**
   * Lưu ảnh từ bytes (upload tay hoặc tải từ TikTok). Cùng nội dung thì dùng lại file đã lưu.
   * reuseOwn: người này đã có bản ghi cùng nội dung thì trả luôn bản ghi đó (mở lại form không sinh bản ghi mới).
   */
  async createFromBuffer(buffer: Buffer, name: string, actor: AuthUser, opts: { reuseOwn?: boolean } = {}): Promise<Upload> {
    if (buffer.length > MAX_IMAGE_BYTES) throw new PayloadTooLargeException(`Ảnh ${name} lớn hơn 20 MB (giới hạn của Shopify)`);
    const info = probeImage(buffer);
    if (!info) throw new BadRequestException([`${name} không phải ảnh JPG, PNG, WebP hoặc GIF`]);
    if ((info.width ?? 0) > MAX_IMAGE_SIDE || (info.height ?? 0) > MAX_IMAGE_SIDE) {
      throw new BadRequestException([`Ảnh ${name} ${info.width}×${info.height} px, Shopify nhận tối đa ${MAX_IMAGE_SIDE}×${MAX_IMAGE_SIDE} px`]);
    }
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    if (opts.reuseOwn) {
      const mine = await this.prisma.upload.findFirst({ where: { sha256, createdById: actor.id }, orderBy: { createdAt: 'desc' } });
      if (mine) return mine;
    }
    // Cùng nội dung thì dùng lại file đã lưu (mỗi người dùng một bản ghi để kiểm soát quyền).
    const same = await this.prisma.upload.findFirst({ where: { sha256 } });
    const storageKey = same?.storageKey ?? `${sha256.slice(0, 2)}/${sha256}.${info.ext}`;
    if (!same) await this.storage.put(storageKey, buffer, info.mimeType);
    const filename = sanitizeFilename(name, info.ext);
    return this.prisma.upload.create({
      data: { sha256, filename, mimeType: info.mimeType, size: buffer.length, width: info.width, height: info.height, storageKey, createdById: actor.id },
    });
  }

  /**
   * Bản ghi ảnh cho người dùng từ file đã có trong storage (không đọc lại bytes).
   * Người này đã có bản ghi cùng nội dung thì trả bản ghi đó.
   */
  async createFromStored(f: { sha256: string; storageKey: string; mimeType: string; size: number; width: number | null; height: number | null }, name: string, actor: AuthUser): Promise<Upload> {
    const mine = await this.prisma.upload.findFirst({ where: { sha256: f.sha256, createdById: actor.id }, orderBy: { createdAt: 'desc' } });
    if (mine) return mine;
    const ext = f.storageKey.split('.').pop() ?? 'jpg';
    return this.prisma.upload.create({
      data: { sha256: f.sha256, filename: sanitizeFilename(name, ext), mimeType: f.mimeType, size: f.size, width: f.width, height: f.height, storageKey: f.storageKey, createdById: actor.id },
    });
  }

  /** User chỉ dùng được ảnh mình tải lên; Admin dùng được mọi ảnh. */
  async getFor(id: string, actor: AuthUser): Promise<Upload> {
    const u = await this.prisma.upload.findUnique({ where: { id } });
    if (!u || (actor.role !== 'ADMIN' && u.createdById !== actor.id)) throw new NotFoundException('Không tìm thấy ảnh');
    return u;
  }

  /** Kiểm tra cả lô; lỗi liệt kê đúng ảnh không dùng được. */
  async assertUsable(ids: string[], actor: AuthUser): Promise<Map<string, Upload>> {
    const rows = await this.prisma.upload.findMany({ where: { id: { in: ids } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const bad = ids.filter((id) => {
      const u = byId.get(id);
      return !u || (actor.role !== 'ADMIN' && u.createdById !== actor.id);
    });
    if (bad.length) throw new BadRequestException([`${bad.length} ảnh không tồn tại hoặc không thuộc về bạn; tải lại ảnh`]);
    return byId;
  }

  read(u: Upload): Promise<Buffer> {
    return this.storage.get(u.storageKey);
  }
}

/**
 * multer (busboy) đọc tên file theo latin1, nên tên UTF-8 như "Ảnh.png" thành chuỗi méo.
 * Giải mã lại; nếu không phải UTF-8 hợp lệ thì giữ nguyên.
 */
export function decodeMultipartName(name: string): string {
  const codes = Array.from({ length: name.length }, (_, i) => name.charCodeAt(i));
  // Chỉ giải mã khi mọi ký tự nằm trong latin1 và có ít nhất một byte ≥ 0x80.
  if (!codes.some((c) => c >= 0x80) || codes.some((c) => c > 0xff)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? name : decoded;
}

/** Tên file an toàn để gửi Shopify: bỏ đường dẫn, ký tự lạ; đúng phần mở rộng thật. */
export function sanitizeFilename(name: string, ext: string): string {
  const base = (name.split(/[\\/]/).pop() ?? 'image')
    .replace(/\.[^.]*$/, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'image'}.${ext}`;
}
