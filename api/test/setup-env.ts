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
// Test không gọi nguồn List Ideas thật (client được thay bằng bản giả).
process.env.LIST_IDEAS_API_URL = 'https://list-ideas.test/v1';
process.env.LIST_IDEAS_KEY = 'test-key';
process.env.LIST_IDEAS_SECRET = 'test-secret';
process.env.LIST_IDEAS_IMAGE_HOSTS = '.img.test';
process.env.BOARD_SOURCE_KEY = 'test-key';
process.env.BOARD_SOURCE_TOKEN = 'test-token';
process.env.BOARD_SOURCE_BOARD = 'testboard';
process.env.BOARD_SOURCE_PREFIXES = 'FMP,SPT,CRT';
