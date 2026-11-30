import type { Store } from "@/lib/types";

export function StoreStatusChip({ store }: { store: Pick<Store, "status" | "missingScopes"> }) {
  if (store.status === "TOKEN_ERROR") return <span className="chip chip-warning">Token lỗi</span>;
  if (store.status === "UNINSTALLED") return <span className="chip chip-danger">Đã gỡ app</span>;
  if (store.missingScopes.length > 0) {
    return <span className="chip chip-warning">Thiếu {store.missingScopes.length} scope</span>;
  }
  return <span className="chip chip-success">Đã kết nối</span>;
}
