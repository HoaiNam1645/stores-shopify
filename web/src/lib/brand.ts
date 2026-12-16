/** Tên hệ thống hiển thị (NEXT_PUBLIC_BRAND_NAME lúc build, mặc định "Macor"). */
// Viết dạng a ? a : b để khi build có tên thì trình biên dịch bỏ hẳn giá trị mặc định khỏi mã gửi cho trình duyệt.
export const BRAND = process.env.NEXT_PUBLIC_BRAND_NAME ? process.env.NEXT_PUBLIC_BRAND_NAME : "Macor";
/** Dạng viết thường cho khoá kỹ thuật trong trình duyệt. */
export const BRAND_SLUG = BRAND.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "macor";
