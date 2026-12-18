/** Các bước đăng lên một store, theo thứ tự chạy. */
export const STEP_KEYS = ['prepare', 'images', 'product', 'media', 'personalize', 'reviews', 'collections', 'publish'] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export type StepState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface Step {
  key: StepKey;
  label: string;
  state: StepState;
  note: string | null;
  at: string | null;
}

export function initialSteps(ctx: { variantCount: number; imageCount: number; update: boolean }): Step[] {
  const labels: Record<StepKey, string> = {
    prepare: 'Chuẩn bị store',
    images: `Tải ${ctx.imageCount} ảnh lên Shopify`,
    product: `${ctx.update ? 'Cập nhật' : 'Tạo'} sản phẩm và ${ctx.variantCount} biến thể`,
    media: 'Shopify xử lý ảnh',
    personalize: 'Ghi cấu hình form cá nhân hoá',
    reviews: 'Gắn đánh giá khách hàng',
    collections: 'Gắn collection',
    publish: 'Đưa lên Online Store',
  };
  return STEP_KEYS.map((key) => ({ key, label: labels[key], state: 'pending', note: null, at: null }));
}
