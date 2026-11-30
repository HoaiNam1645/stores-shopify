import zlib from 'node:zlib';
import { probeImage } from './image-probe.js';

function png(w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(13);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), len, Buffer.from('IHDR'), ihdr, Buffer.alloc(4), zlib.deflateSync(Buffer.alloc(1))]);
}

describe('probeImage', () => {
  it('PNG: loại và kích thước', () => {
    expect(probeImage(png(640, 480))).toEqual({ mimeType: 'image/png', ext: 'png', width: 640, height: 480 });
  });

  it('JPEG: tìm khung SOF qua các đoạn APP', () => {
    // SOI, APP0 (độ dài 16), SOF0 với cao 300, rộng 200
    const app0 = Buffer.concat([Buffer.from([0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14)]);
    const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x00, 0xc8, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(probeImage(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]))).toEqual({ mimeType: 'image/jpeg', ext: 'jpg', width: 200, height: 300 });
  });

  it('GIF và WebP (VP8X)', () => {
    const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0x10, 0x00, 0x20, 0x00])]);
    expect(probeImage(gif)).toMatchObject({ ext: 'gif', width: 16, height: 32 });
    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'ascii');
    webp.write('WEBP', 8, 'ascii');
    webp.write('VP8X', 12, 'ascii');
    webp.writeUIntLE(1023, 24, 3);
    webp.writeUIntLE(767, 27, 3);
    expect(probeImage(webp)).toMatchObject({ ext: 'webp', width: 1024, height: 768 });
  });

  it('không phải ảnh (PDF, văn bản đổi đuôi .jpg) thì từ chối', () => {
    expect(probeImage(Buffer.from('%PDF-1.7 ...'))).toBeNull();
    expect(probeImage(Buffer.from('hello world, not an image'))).toBeNull();
  });
});
