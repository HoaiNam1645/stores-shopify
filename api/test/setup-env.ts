import { randomBytes } from 'node:crypto';
import { TEST_DATABASE_URL } from './global-setup.js';

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.JWT_SECRET = randomBytes(48).toString('base64url');
process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.COOKIE_SECURE = 'false';
process.env.SESSION_HOURS = '12';
process.env.STORE_SYNC_MINUTES = '0';
process.env.PRODUCT_SYNC_MINUTES = '0';
// Test tự chạy hàng đợi bằng runner.drain(); ảnh lưu vào thư mục tạm.
process.env.PUBLISH_WORKER = 'false';
process.env.UPLOAD_DIR = `${(await import('node:os')).tmpdir()}/macor-test-uploads-${process.pid}`;
// Test không bao giờ ghi lên Spaces thật.
for (const k of Object.keys(process.env)) if (k.startsWith('SPACES_')) delete process.env[k];
