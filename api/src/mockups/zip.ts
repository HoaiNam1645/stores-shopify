import { crc32 } from 'node:zlib';

/** Giờ kiểu DOS dùng trong ZIP (độ chính xác 2 giây, giờ địa phương). */
function dosTime(d: Date) {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * Ghi ZIP kiểu "store" (không nén: ảnh JPG/PNG/WebP vốn đã nén) theo luồng, mỗi lần một file trong bộ nhớ.
 * Không hỗ trợ ZIP64: tổng dung lượng phải dưới 4 GB (người gọi tự giới hạn).
 */
export class ZipStore {
  private offset = 0;
  private readonly entries: { name: Buffer; crc: number; size: number; offset: number; time: number; date: number }[] = [];

  constructor(private readonly write: (chunk: Buffer) => Promise<void>) {}

  async add(name: string, data: Buffer, when = new Date()) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const { time, date } = dosTime(when);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6); // tên file UTF-8
    h.writeUInt16LE(0, 8); // store
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(nameBuf.length, 26);
    h.writeUInt16LE(0, 28);
    await this.write(Buffer.concat([h, nameBuf]));
    await this.write(data);
    this.entries.push({ name: nameBuf, crc, size: data.length, offset: this.offset, time, date });
    this.offset += 30 + nameBuf.length + data.length;
  }

  async finish() {
    const start = this.offset;
    const parts: Buffer[] = [];
    for (const e of this.entries) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4);
      c.writeUInt16LE(20, 6);
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(0, 10);
      c.writeUInt16LE(e.time, 12);
      c.writeUInt16LE(e.date, 14);
      c.writeUInt32LE(e.crc, 16);
      c.writeUInt32LE(e.size, 20);
      c.writeUInt32LE(e.size, 24);
      c.writeUInt16LE(e.name.length, 28);
      c.writeUInt32LE(e.offset, 42);
      parts.push(c, e.name);
    }
    const dir = Buffer.concat(parts);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(dir.length, 12);
    end.writeUInt32LE(start, 16);
    await this.write(Buffer.concat([dir, end]));
  }
}

/** Tên trùng trong một file ZIP: thêm -2, -3… trước phần đuôi. */
export function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i++) {
    const n = `${stem}-${i}${ext}`;
    if (!used.has(n)) {
      used.add(n);
      return n;
    }
  }
}
