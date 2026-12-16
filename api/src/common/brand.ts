/**
 * Tên hệ thống hiển thị cho người dùng và trên Shopify (BRAND_NAME, mặc định "Macor").
 * BRAND_SLUG: dạng viết thường cho khoá kỹ thuật (namespace metafield Shopify, thư mục Spaces mặc định, thư mục tạm).
 * Đổi BRAND_SLUG trên hệ thống đã đăng sản phẩm thì metafield cũ không còn được nhận ra: chỉ đặt khi dựng hệ thống mới.
 */
export const BRAND_NAME = (process.env.BRAND_NAME ?? '').trim() || 'Macor';
export const BRAND_SLUG =
  BRAND_NAME.toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'macor';
