"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/dialogs";
import { DataTable } from "@/components/data-table";
import { RowMenu } from "@/components/row-menu";
import { useUser } from "@/components/user-context";
import { api, ApiError } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { priceRange } from "@/lib/template-ops";
import type { TemplateDetail, TemplateSummary } from "@/lib/template-types";

export function TemplatesList() {
  const router = useRouter();
  const isAdmin = useUser().role === "ADMIN";
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [archived, setArchived] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** Các template đang hỏi xoá; null = hộp thoại đóng. */
  const [toDelete, setToDelete] = useState<TemplateSummary[] | null>(null);

  useEffect(() => {
    api<{ templates: TemplateSummary[] }>(`/templates${archived ? "?archived=1" : ""}`)
      .then((r) => setTemplates(r.templates))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được template"));
  }, [archived, reload]);

  const kinds = useMemo(() => [...new Set((templates ?? []).map((t) => t.kind).filter(Boolean))].sort(), [templates]);
  const visible = (templates ?? []).filter((t) => {
    const n = q.trim().toLowerCase();
    return (!n || t.name.toLowerCase().includes(n) || t.code.toLowerCase().includes(n)) && (!kind || t.kind === kind);
  });

  async function act(t: TemplateSummary, action: "duplicate" | "archive" | "restore") {
    setBusy(t.id);
    setError(null);
    try {
      if (action === "duplicate") {
        const { template } = await api<{ template: TemplateDetail }>(`/templates/${t.id}/duplicate`, { method: "POST" });
        router.push(`/templates/${template.id}`);
        return;
      }
      await api(`/templates/${t.id}/${action}`, { method: "POST" });
      setReload((n) => n + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Thao tác thất bại");
    } finally {
      setBusy(null);
    }
  }

  // Chỉ tính dòng đang hiện: lọc đi rồi thì không xoá nhầm template không nhìn thấy.
  const chosen = visible.filter((t) => selected.has(t.id));
  const allSelected = visible.length > 0 && chosen.length === visible.length;
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // Template còn sản phẩm trên store không xoá được (server cũng chặn): để lại, hoặc lưu trữ nếu chỉ có loại này.
  const removable = (toDelete ?? []).filter((t) => t.listingCount === 0);
  const inUse = (toDelete ?? []).filter((t) => t.listingCount > 0);
  const archiveInstead = removable.length === 0;

  async function confirmDelete() {
    const list = archiveInstead ? inUse.filter((t) => t.status === "ACTIVE") : removable;
    setBusy("delete");
    setError(null);
    const failed: string[] = [];
    for (const t of list) {
      try {
        if (archiveInstead) await api(`/templates/${t.id}/archive`, { method: "POST" });
        else await api(`/templates/${t.id}`, { method: "DELETE" });
      } catch (err) {
        failed.push(err instanceof ApiError ? err.message : `${t.code}: thao tác thất bại`);
      }
    }
    if (failed.length) setError(failed.join(" "));
    setSelected(new Set());
    setToDelete(null);
    setBusy(null);
    setReload((n) => n + 1);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Template</h1>
          <p className="sub">
            {isAdmin
              ? "Mỗi template giữ option, nhóm giá, SKU, mô tả, mặc định và form cá nhân hoá cho một loại sản phẩm."
              : "Các template có thể dùng để đăng sản phẩm."}
          </p>
        </div>
        {isAdmin && (
          <div className="row">
            <Link href="/templates/import" className="btn">Nhập từ JSON</Link>
            <Link href="/templates/new" className="btn btn-primary">+ Tạo template</Link>
          </div>
        )}
      </div>

      {error && <div role="alert" className="alert alert-danger">{error}</div>}

      <div className="row">
        <label className="sr-only" htmlFor="t-q">Tìm template</label>
        <input id="t-q" type="search" className="input" placeholder="Tìm theo tên hoặc mã" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: "1 1 240px", maxWidth: 360 }} />
        <label className="sr-only" htmlFor="t-kind">Loại</label>
        <select id="t-kind" className="input" style={{ width: "auto" }} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Mọi loại</option>
          {kinds.map((k) => <option key={k}>{k}</option>)}
        </select>
        {isAdmin && (
          <label className="check small">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            Hiện cả template đã lưu trữ
          </label>
        )}
        {isAdmin && chosen.length > 0 && (
          <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={() => setToDelete(chosen)}>
            Xoá {chosen.length} template
          </button>
        )}
      </div>

      {templates === null && !error && <p className="muted">Đang tải…</p>}
      {templates?.length === 0 && (
        <div className="card empty">
          <div className="title">Chưa có template</div>
          {isAdmin ? (
            <>
              <p className="muted">Tạo template cho từng loại sản phẩm: áo, cốc, lịch…</p>
              <Link href="/templates/new" className="btn btn-primary">Tạo template</Link>
            </>
          ) : (
            <p className="muted">Admin chưa tạo template nào.</p>
          )}
        </div>
      )}

      {templates && templates.length > 0 && (
        <DataTable
          label="Danh sách template"
          rows={visible}
          rowKey={(t) => t.id}
          onRowClick={(t) => router.push(`/templates/${t.id}`)}
          rowStyle={(t) => (t.status === "ARCHIVED" ? { opacity: 0.6 } : undefined)}
          empty="Không có template khớp bộ lọc"
          columns={[
            ...(isAdmin
              ? [
                  {
                    key: "select",
                    header: <input type="checkbox" aria-label="Chọn tất cả" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((t) => t.id)))} />,
                    width: 48,
                    render: (t: TemplateSummary) => (
                      <input type="checkbox" aria-label={`Chọn ${t.name}`} checked={selected.has(t.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(t.id)} />
                    ),
                  },
                ]
              : []),
            {
              key: "name",
              header: "Template",
              render: (t) => (
                <>
                  <Link href={`/templates/${t.id}`} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 600, color: "var(--text)", textDecoration: "none" }}>
                    {t.name}
                  </Link>
                  <div className="row" style={{ gap: 6, marginTop: 4 }}>
                    <span className="chip chip-neutral mono" style={{ height: 20, fontSize: 11 }}>{t.code}</span>
                    {t.status === "ARCHIVED" && <span className="chip chip-warning" style={{ height: 20, fontSize: 11 }}>Lưu trữ</span>}
                    {t.personalizationFields > 0 && <span className="chip chip-info" style={{ height: 20, fontSize: 11 }}>Form {t.personalizationFields} trường</span>}
                    {t.errorCount > 0 && <span className="chip chip-danger" style={{ height: 20, fontSize: 11 }}>{t.errorCount} lỗi</span>}
                  </div>
                </>
              ),
            },
            { key: "kind", header: "Loại", width: 110, render: (t) => t.kind || <span className="muted">—</span> },
            { key: "options", header: "Option", width: 150, render: (t) => <span title={t.optionNames.join(" · ")}>{t.optionNames.join(" · ")}</span> },
            { key: "variants", header: "Biến thể", width: 90, render: (t) => t.variantCount },
            { key: "price", header: "Giá", width: 120, render: (t) => priceRange(t.priceMin, t.priceMax) },
            { key: "updated", header: "Cập nhật", width: 110, muted: true, render: (t) => timeAgo(t.updatedAt) },
            {
              key: "actions",
              header: "Thao tác",
              width: 130,
              actions: true,
              render: (t) => (
                <>
                  <Link href={`/templates/${t.id}`} className="btn btn-sm">{isAdmin ? "Sửa" : "Xem"}</Link>
                  <RowMenu
                    label={`Thao tác khác cho ${t.name}`}
                    items={[
                      ...(t.status === "ACTIVE" ? [{ label: "Đăng sản phẩm", onSelect: () => router.push(`/publish?template=${t.id}`), disabled: t.errorCount > 0 }] : []),
                      ...(isAdmin
                        ? [
                            { label: "Nhân bản", onSelect: () => act(t, "duplicate"), disabled: busy !== null },
                            ...(t.status === "ACTIVE"
                              ? [{ label: "Lưu trữ", onSelect: () => act(t, "archive"), disabled: busy !== null }]
                              : [{ label: "Khôi phục", onSelect: () => act(t, "restore"), disabled: busy !== null }]),
                            { label: "Xoá", onSelect: () => setToDelete([t]), danger: true, disabled: busy !== null },
                          ]
                        : []),
                    ]}
                  />
                </>
              ),
            },
          ]}
        />
      )}

      <ConfirmDialog
        open={toDelete !== null && (removable.length > 0 || inUse.some((t) => t.status === "ACTIVE"))}
        title={archiveInstead ? "Template đang được dùng, lưu trữ thay vì xoá?" : removable.length === 1 ? `Xoá ${removable[0]!.name}?` : `Xoá ${removable.length} template?`}
        confirmLabel={archiveInstead ? "Lưu trữ" : "Xoá hẳn"}
        danger={!archiveInstead}
        pending={busy !== null}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      >
        {removable.length > 1 && <NameList items={removable} />}
        {!archiveInstead && <p>Không khôi phục được.</p>}
        {inUse.length > 0 && (
          <>
            <p>{archiveInstead ? "Còn sản phẩm đăng từ template này, xoá thì không sửa lại được sản phẩm. Lưu trữ sẽ ẩn template khỏi danh sách và form đăng." : "Giữ lại vì còn sản phẩm đã đăng:"}</p>
            <NameList items={inUse} />
          </>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={toDelete !== null && removable.length === 0 && !inUse.some((t) => t.status === "ACTIVE")}
        title="Chưa xoá được"
        confirmLabel="Đã hiểu"
        onConfirm={() => setToDelete(null)}
        onCancel={() => setToDelete(null)}
      >
        <p>Template đã lưu trữ nhưng còn sản phẩm trên store. Xoá các sản phẩm đó trên Shopify trước, rồi xoá template.</p>
        <NameList items={inUse} />
      </ConfirmDialog>
    </>
  );
}

function NameList({ items }: { items: TemplateSummary[] }) {
  return (
    <ul style={{ margin: "8px 0", paddingLeft: 20, maxHeight: 220, overflowY: "auto" }}>
      {items.map((t) => (
        <li key={t.id}>
          {t.name} <span className="mono">({t.code})</span>
          {t.listingCount > 0 && `: ${t.listingCount} sản phẩm`}
        </li>
      ))}
    </ul>
  );
}
