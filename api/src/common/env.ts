import { BRAND_SLUG } from './brand.js';

export interface AppEnv {
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  encryptionKey: Buffer;
  cookieSecure: boolean;
  sessionHours: number;
  shopifyApiVersion: string;
  /** Chu kỳ job làm mới store, phút. 0 = tắt. */
  storeSyncMinutes: number;
  /** Phút giữa hai lần đồng bộ trạng thái sản phẩm từ Shopify về Lịch sử; 0 = tắt. */
  productSyncMinutes: number;
  /** Thư mục lưu ảnh tải lên (tương đối với thư mục chạy). */
  uploadDir: string;
  /** Bật bộ chạy hàng đợi đăng sản phẩm trong tiến trình này. */
  publishWorker: boolean;
  /** Số store đăng song song. */
  publishConcurrency: number;
  /** API Ideas của Feline (sản phẩm TikTok). Thiếu URL/token = tính năng Ideas tắt. */
  felineIdeas: { url: string; token: string; team: string } | null;
  /** List Ideas: nguồn sản phẩm tham khảo (API công khai, khoá app). null = chưa cấu hình. */
  listIdeas: { url: string; key: string; secret: string; imageHosts: string[] } | null;
  /** Kho ảnh mẫu từ board lưu trữ (Trello, chỉ đọc). null = chưa cấu hình. */
  /** Khoá đọc board lưu trữ; board/prefixes: board mặc định (thêm vào danh sách khi danh sách còn trống). */
  boardSource: { key: string; token: string; board: string | null; prefixes: string[] } | null;
  /** AI sửa ảnh (OpenAI Images) để làm mới mẫu. null = chưa cấu hình (tính năng tắt). */
  aiImage: { key: string; baseUrl: string; model: string; quality: string; concurrency: number } | null;
  /** DigitalOcean Spaces (S3) cho ảnh. null = lưu ổ đĩa (uploadDir). */
  spaces: { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; prefix: string } | null;
}

function spacesFromEnv(): AppEnv['spaces'] {
  const e = process.env;
  if (!e.SPACES_BUCKET || !e.SPACES_KEY || !e.SPACES_SECRET) return null;
  const prefix = (e.SPACES_PREFIX ?? BRAND_SLUG).replace(/^\/+|\/+$/g, '');
  // Bucket dùng chung với hệ thống khác: bắt buộc có thư mục riêng.
  if (!prefix) throw new Error('SPACES_PREFIX không được để trống (bucket dùng chung)');
  return {
    endpoint: e.SPACES_ENDPOINT ?? `https://${e.SPACES_REGION ?? 'nyc3'}.digitaloceanspaces.com`,
    region: e.SPACES_REGION ?? 'nyc3',
    bucket: e.SPACES_BUCKET,
    accessKeyId: e.SPACES_KEY,
    secretAccessKey: e.SPACES_SECRET,
    prefix,
  };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}`);
  return value;
}

export function loadEnv(): AppEnv {
  const key = Buffer.from(required('ENCRYPTION_KEY'), 'base64');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY phải là 32 byte, mã hoá base64');
  }
  const jwtSecret = required('JWT_SECRET');
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET quá ngắn (tối thiểu 32 ký tự)');
  return {
    port: Number(process.env.PORT ?? 4000),
    databaseUrl: required('DATABASE_URL'),
    jwtSecret,
    encryptionKey: key,
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    sessionHours: Number(process.env.SESSION_HOURS ?? 12),
    shopifyApiVersion: process.env.SHOPIFY_API_VERSION ?? '2026-10',
    storeSyncMinutes: Number(process.env.STORE_SYNC_MINUTES ?? 10),
    productSyncMinutes: Number(process.env.PRODUCT_SYNC_MINUTES ?? 5),
    uploadDir: process.env.UPLOAD_DIR ?? 'storage/uploads',
    publishWorker: process.env.PUBLISH_WORKER !== 'false',
    publishConcurrency: Math.max(1, Number(process.env.PUBLISH_CONCURRENCY ?? 2)),
    felineIdeas:
      process.env.FELINE_IDEAS_URL && process.env.FELINE_IDEAS_TOKEN
        ? { url: process.env.FELINE_IDEAS_URL.replace(/\/+$/, ''), token: process.env.FELINE_IDEAS_TOKEN, team: process.env.FELINE_IDEAS_TEAM ?? 'G024' }
        : null,
    listIdeas:
      process.env.LIST_IDEAS_API_URL && process.env.LIST_IDEAS_KEY && process.env.LIST_IDEAS_SECRET
        ? {
            url: process.env.LIST_IDEAS_API_URL.replace(/\/+$/, ''),
            key: process.env.LIST_IDEAS_KEY,
            secret: process.env.LIST_IDEAS_SECRET,
            imageHosts: (process.env.LIST_IDEAS_IMAGE_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
          }
        : null,
    boardSource:
      process.env.BOARD_SOURCE_KEY && process.env.BOARD_SOURCE_TOKEN
        ? {
            key: process.env.BOARD_SOURCE_KEY,
            token: process.env.BOARD_SOURCE_TOKEN,
            board: process.env.BOARD_SOURCE_BOARD || null,
            prefixes: (process.env.BOARD_SOURCE_PREFIXES ?? 'FMP,SPT,CRT').split(',').map((p) => p.trim().toUpperCase()).filter(Boolean),
          }
        : null,
    aiImage: process.env.OPENAI_API_KEY
      ? {
          key: process.env.OPENAI_API_KEY,
          baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
          model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-sunburst',
          quality: process.env.OPENAI_IMAGE_QUALITY || 'high',
          concurrency: Math.min(8, Math.max(1, Number(process.env.OPENAI_IMAGE_CONCURRENCY ?? 2))),
        }
      : null,
    spaces: spacesFromEnv(),
  };
}

export const APP_ENV = Symbol('APP_ENV');
