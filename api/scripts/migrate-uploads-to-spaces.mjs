// Chuyển ảnh đã lưu ổ đĩa (UPLOAD_DIR) lên DigitalOcean Spaces (<SPACES_PREFIX>/uploads/).
// Chạy một lần sau khi điền SPACES_SECRET: npm run storage:migrate
// An toàn khi chạy lại: file đã có trên Spaces thì bỏ qua. Không xoá file ổ đĩa.
import path from 'node:path';
import { LocalDisk, S3Disk } from '@nestjs/storage';

process.loadEnvFile();
const e = process.env;
if (!e.SPACES_BUCKET || !e.SPACES_KEY || !e.SPACES_SECRET) {
  console.error('Thiếu SPACES_BUCKET / SPACES_KEY / SPACES_SECRET trong .env');
  process.exit(1);
}
const prefix = (e.SPACES_PREFIX ?? 'macor').replace(/^\/+|\/+$/g, '');
if (!prefix) {
  console.error('SPACES_PREFIX không được để trống (bucket dùng chung)');
  process.exit(1);
}
const local = new LocalDisk({ root: path.resolve(e.UPLOAD_DIR ?? 'storage/uploads') });
const remote = new S3Disk({
  bucket: e.SPACES_BUCKET,
  region: e.SPACES_REGION ?? 'nyc3',
  endpoint: e.SPACES_ENDPOINT ?? `https://${e.SPACES_REGION ?? 'nyc3'}.digitaloceanspaces.com`,
  credentials: { accessKeyId: e.SPACES_KEY, secretAccessKey: e.SPACES_SECRET },
  prefix: `${prefix}/uploads/`,
});

let copied = 0;
let skipped = 0;
for await (const f of local.listAll()) {
  if (f.key.endsWith('.tmp')) continue;
  if (await remote.exists(f.key)) {
    skipped++;
    continue;
  }
  const buf = await local.getBuffer(f.key);
  await remote.put(f.key, buf, { cacheControl: 'private, max-age=31536000, immutable' });
  copied++;
  if (copied % 20 === 0) console.log(`Đã chép ${copied}…`);
}
console.log(`Xong: chép ${copied} file, bỏ qua ${skipped} file đã có trên ${e.SPACES_BUCKET}/${prefix}/uploads/`);
