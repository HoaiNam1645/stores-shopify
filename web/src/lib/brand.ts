/** Tên hệ thống hiển thị (NEXT_PUBLIC_BRAND_NAME lúc build, mặc định "Macor"). */
export const BRAND = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Macor";
/** Dạng viết thường cho khoá kỹ thuật trong trình duyệt. */
export const BRAND_SLUG = BRAND.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "macor";
