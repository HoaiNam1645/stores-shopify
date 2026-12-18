"use client";

import { NumberInput } from "@/components/template/inputs";
import type { ListingInventory, Preview } from "@/lib/listing-types";

/** Kho của sản phẩm: theo template hoặc đặt riêng. Số lượng từng biến thể nhập ở bảng bên dưới. */
export function InventoryControl({
  value,
  template,
  editing,
  restock,
  onChange,
  onRestock,
  disabled,
}: {
  value: ListingInventory | null;
  template: Preview["inventory"]["template"];
  /** Đang sửa sản phẩm đã đăng. */
  editing: boolean;
  restock: boolean;
  onChange: (v: ListingInventory | null) => void;
  onRestock: (v: boolean) => void;
  disabled?: boolean;
}) {
  const cur = value ?? { track: template.track, oversell: template.oversell, quantity: null };
  function set(patch: Partial<ListingInventory>) {
    const next = { ...cur, ...patch };
    const same = next.track === template.track && next.oversell === template.oversell && next.quantity === null;
    onChange(same ? null : next);
  }
  return (
    <fieldset className="panel" style={{ gap: 12, margin: 0 }} disabled={disabled}>
      <div className="card-head">
        <div>
          <h3>Kho</h3>
          <p>Số lượng ghi vào kho mặc định của store khi đăng, không cần vào Shopify sửa.</p>
        </div>
        {value && (
          <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>Theo template</button>
        )}
      </div>
      <label className="check">
        <input type="checkbox" checked={cur.track} onChange={(e) => set({ track: e.target.checked })} />
        Theo dõi kho
      </label>
      {cur.track ? (
        <>
          <div className="row" style={{ gap: 12 }}>
            <label htmlFor="inv-qty" className="small">Số lượng mỗi biến thể</label>
            <NumberInput id="inv-qty" value={cur.quantity} nullable step={1} min={0} placeholder={String(template.quantity)} onChange={(n) => set({ quantity: n === null ? null : Math.max(0, n) })} />
            <span className="xs muted">Biến thể cần số khác thì nhập ở cột Kho bên dưới.</span>
          </div>
          <label className="check">
            <input type="checkbox" checked={cur.oversell} onChange={(e) => set({ oversell: e.target.checked })} />
            Vẫn bán khi hết hàng
          </label>
          {editing && (
            <label className="check" style={{ alignItems: "flex-start" }}>
              <input type="checkbox" checked={restock} onChange={(e) => onRestock(e.target.checked)} style={{ marginTop: 3 }} />
              <span>
                Ghi lại toàn bộ số lượng lên store
                <span className="xs muted" style={{ display: "block" }}>Không chọn thì chỉ ghi biến thể có số vừa đổi; các biến thể khác giữ số đang có trên Shopify (đã trừ hàng bán).</span>
              </span>
            </label>
          )}
        </>
      ) : (
        <p className="xs muted">Đang tắt: khách luôn mua được, Shopify không đếm hàng.</p>
      )}
    </fieldset>
  );
}
