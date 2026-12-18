"use client";

import { useEffect, useRef, useState } from "react";
import { add, can, countItems, flatten, indent, move, outdent, remove, update, newNode, type FlatNode, type MenuNode } from "@/lib/menu-tree";
import { nodeWarnings, TYPE_LABEL, type CollectionStatuses } from "@/lib/menus";
import { ConfirmDialog } from "@/components/dialogs";
import { ItemDialog } from "./item-dialog";

type Dialog = { mode: "add"; parent: MenuNode | null } | { mode: "edit"; item: MenuNode };

/** Cây mục của menu. Mọi thao tác chỉ đổi bản đang sửa, chưa ghi lên Shopify. */
export function MenuTreeView({ storeId, items, statuses, disabled, onChange, onStatuses }: { storeId: string; items: MenuNode[]; statuses: CollectionStatuses; disabled: boolean; onChange: (items: MenuNode[]) => void; onStatuses: (s: CollectionStatuses) => void }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [removing, setRemoving] = useState<MenuNode | null>(null);
  const [said, setSaid] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  /** Nút cần nhận lại tiêu điểm sau khi dòng đổi chỗ, để bấm tiếp bằng bàn phím. */
  const focus = useRef<{ key: string; act: string } | null>(null);

  useEffect(() => {
    const f = focus.current;
    if (!f) return;
    focus.current = null;
    const row = [...(listRef.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.key === f.key);
    const btn = row?.querySelector<HTMLButtonElement>(`[data-act="${f.act}"]:not(:disabled)`) ?? row?.querySelector<HTMLButtonElement>('[data-act="edit"]');
    btn?.focus();
  }, [items]);

  function apply(next: MenuNode[], f: FlatNode, act: string, text: string) {
    focus.current = { key: f.node.key, act };
    setSaid(text);
    onChange(next);
  }

  function askRemove(n: MenuNode) {
    if (n.items.length) setRemoving(n);
    else drop(n);
  }
  function drop(n: MenuNode) {
    setRemoving(null);
    setSaid(`Đã bỏ ${n.title}`);
    const rows = flatten(items);
    const i = rows.findIndex((r) => r.node.key === n.key);
    const near = rows[i + 1 + countItems(n.items)] ?? rows[i - 1];
    if (near) focus.current = { key: near.node.key, act: "edit" };
    onChange(remove(items, n.key));
  }

  const rows = flatten(items);
  return (
    <>
      {rows.length ? (
        <ul ref={listRef} className="menu-tree" aria-label="Các mục trong menu">
          {rows.map((f) => {
            const { node: n } = f;
            const act = (name: string, label: string, icon: string, on: boolean, run: () => void) => (
              <button type="button" className="icon-btn" data-act={name} aria-label={`${label}: ${n.title}`} title={label} disabled={disabled || !on} onClick={run}>{icon}</button>
            );
            return (
              <li key={n.key} data-key={n.key} className="menu-row" data-depth={f.depth}>
                <div className="menu-text">
                  <span className="menu-title">
                    {n.title}
                    {!n.id && <span className="chip chip-info">Mới</span>}
                    {nodeWarnings(n, statuses).map((w) => <span key={w} className="chip chip-warning">{w}</span>)}
                  </span>
                  <span className="xs muted menu-target">
                    <span className="sr-only">Cấp {f.depth}{f.parent ? `, mục con của ${f.parent.title}` : ""}. </span>
                    {TYPE_LABEL[n.type] ?? n.type}{n.url ? <> · <span className="mono">{n.url}</span></> : null}
                  </span>
                </div>
                <div className="menu-acts">
                  {act("up", "Đưa lên", "↑", can.up(f), () => apply(move(items, n.key, "up"), f, "up", `Đã đưa ${n.title} lên`))}
                  {act("down", "Đưa xuống", "↓", can.down(f), () => apply(move(items, n.key, "down"), f, "down", `Đã đưa ${n.title} xuống`))}
                  {act("outdent", "Đưa ra ngoài", "←", can.outdent(f), () => apply(outdent(items, n.key), f, "outdent", `Đã đưa ${n.title} ra khỏi ${f.parent!.title}`))}
                  {act("indent", "Thụt vào, thành mục con của mục trên", "→", can.indent(f), () => apply(indent(items, n.key), f, "indent", `${n.title} là mục con của ${f.siblings[f.index - 1].title}`))}
                  {act("add", "Thêm mục con", "+", can.addChild(f), () => setDialog({ mode: "add", parent: n }))}
                  {act("edit", "Sửa", "✎", true, () => setDialog({ mode: "edit", item: n }))}
                  {act("remove", "Xoá", "✕", true, () => askRemove(n))}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">Menu chưa có mục nào.</p>
      )}
      {!disabled && <div><button type="button" className="btn" onClick={() => setDialog({ mode: "add", parent: null })}>+ Thêm mục</button></div>}
      <p className="sr-only" role="status">{said}</p>

      <ItemDialog
        open={!!dialog}
        storeId={storeId}
        item={dialog?.mode === "edit" ? dialog.item : null}
        parentTitle={dialog?.mode === "add" ? (dialog.parent?.title ?? null) : null}
        onClose={() => setDialog(null)}
        onSubmit={(list, found) => {
          if (!dialog) return;
          onStatuses(found);
          onChange(dialog.mode === "edit" ? update(items, dialog.item.key, list[0]) : add(items, dialog.parent?.key ?? null, list.map(newNode)));
          setDialog(null);
        }}
      />
      <ConfirmDialog open={!!removing} title={`Xoá “${removing?.title ?? ""}”?`} confirmLabel="Xoá" danger onConfirm={() => removing && drop(removing)} onCancel={() => setRemoving(null)}>
        {removing && countItems(removing.items)} mục con bên trong cũng bị xoá theo. Store chỉ thay đổi khi bạn bấm Lưu.
      </ConfirmDialog>
    </>
  );
}
