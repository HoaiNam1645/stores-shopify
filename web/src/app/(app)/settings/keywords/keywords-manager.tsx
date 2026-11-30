"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { DataTable } from "@/components/data-table";
import { ConfirmDialog, Modal } from "@/components/dialogs";
import { KeywordHits } from "@/components/keyword-hits";
import { RowMenu } from "@/components/row-menu";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { fold, LEVEL_LABEL, SKIP_LABEL, type Keyword, type KeywordHit, type KeywordLevel, type SkipReason } from "@/lib/keywords";

type Notice = { kind: "success" | "danger"; text: string } | null;
type AddResult = { created: number; skipped: { phrase: string; reason: SkipReason; existing?: string }[] } | null;

const PAGE = 200;
const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export function KeywordsManager() {
  const [keywords, setKeywords] = useState<Keyword[] | null>(null);
  const [groups, setGroups] = useState<string[]>(["Thương hiệu", "Bản quyền nhân vật", "Khác"]);
  const [notice, setNotice] = useState<Notice>(null);

  const [form, setForm] = useState({ text: "", group: "Thương hiệu", level: "BLOCK" as KeywordLevel });
  const [adding, setAdding] = useState(false);
  const [addResult, setAddResult] = useState<AddResult>(null);

  const [tryText, setTryText] = useState("");
  const [tryHits, setTryHits] = useState<KeywordHit[] | null>(null);
  const [trying, setTrying] = useState(false);

  const [q, setQ] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [levelFilter, setLevelFilter] = useState<"" | KeywordLevel>("");
  const [limit, setLimit] = useState(PAGE);

  const [editing, setEditing] = useState<Keyword | null>(null);
  const [editForm, setEditForm] = useState({ phrase: "", group: "", level: "BLOCK" as KeywordLevel });
  const [editError, setEditError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Keyword | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ keywords: Keyword[]; groups: string[] }>("/keywords")
      .then((r) => {
        setKeywords(r.keywords);
        setGroups(r.groups);
      })
      .catch((err) => setNotice({ kind: "danger", text: errText(err, "Không tải được danh sách từ khoá") }));
  }, []);

  const lineCount = form.text.split(/\r?\n/).filter((l) => l.trim()).length;

  const filtered = useMemo(() => {
    const needle = fold(q);
    return (keywords ?? []).filter(
      (k) => (!needle || fold(k.phrase).includes(needle)) && (!groupFilter || k.group === groupFilter) && (!levelFilter || k.level === levelFilter),
    );
  }, [keywords, q, groupFilter, levelFilter]);

  function addGroup(g: string) {
    setGroups((prev) => (prev.includes(g) ? prev : [...prev, g]));
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setAdding(true);
    setNotice(null);
    setAddResult(null);
    try {
      const r = await api<{ created: Keyword[]; skipped: NonNullable<AddResult>["skipped"] }>("/keywords", { body: form });
      setKeywords((prev) => [...r.created, ...(prev ?? [])]);
      addGroup(form.group.trim());
      setAddResult({ created: r.created.length, skipped: r.skipped });
      // Giữ lại các dòng bị bỏ qua để sửa nếu cần; dòng đã thêm thì xoá khỏi ô nhập.
      setForm((f) => ({ ...f, text: r.skipped.filter((s) => s.reason === "too_long").map((s) => s.phrase).join("\n") }));
      if (tryText.trim()) void runCheck(tryText);
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không thêm được từ khoá") });
    } finally {
      setAdding(false);
    }
  }

  async function runCheck(text: string) {
    if (!text.trim()) {
      setTryHits(null);
      return;
    }
    setTrying(true);
    try {
      const r = await api<{ hits: KeywordHit[] }>("/keywords/check", { body: { text } });
      setTryHits(r.hits);
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không kiểm tra được") });
    } finally {
      setTrying(false);
    }
  }

  async function patch(k: Keyword, body: Partial<Pick<Keyword, "phrase" | "group" | "level">>) {
    const { keyword } = await api<{ keyword: Keyword }>(`/keywords/${k.id}`, { method: "PATCH", body });
    setKeywords((prev) => prev?.map((x) => (x.id === keyword.id ? keyword : x)) ?? null);
    addGroup(keyword.group);
    return keyword;
  }

  async function changeLevel(k: Keyword, level: KeywordLevel) {
    setNotice(null);
    // Đổi ngay trên màn, lỗi thì trả lại như cũ.
    setKeywords((prev) => prev?.map((x) => (x.id === k.id ? { ...x, level } : x)) ?? null);
    try {
      await patch(k, { level });
      setNotice({ kind: "success", text: `"${k.phrase}" giờ ${level === "BLOCK" ? "chặn đăng" : "chỉ cảnh báo"}.` });
    } catch (err) {
      setKeywords((prev) => prev?.map((x) => (x.id === k.id ? { ...x, level: k.level } : x)) ?? null);
      setNotice({ kind: "danger", text: errText(err, "Không đổi được mức") });
    }
  }

  function openEdit(k: Keyword) {
    setEditing(k);
    setEditForm({ phrase: k.phrase, group: k.group, level: k.level });
    setEditError(null);
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    setEditError(null);
    try {
      const body: Partial<Pick<Keyword, "phrase" | "group" | "level">> = {};
      if (editForm.phrase.trim() !== editing.phrase) body.phrase = editForm.phrase;
      if (editForm.group.trim() !== editing.group) body.group = editForm.group;
      if (editForm.level !== editing.level) body.level = editForm.level;
      if (Object.keys(body).length) await patch(editing, body);
      setEditing(null);
      setNotice({ kind: "success", text: "Đã lưu từ khoá." });
    } catch (err) {
      setEditError(errText(err, "Không lưu được"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/keywords/${deleting.id}`, { method: "DELETE" });
      setKeywords((prev) => prev?.filter((x) => x.id !== deleting.id) ?? null);
      setNotice({ kind: "success", text: `Đã xoá "${deleting.phrase}".` });
      setDeleting(null);
      if (tryText.trim()) void runCheck(tryText);
    } catch (err) {
      setNotice({ kind: "danger", text: errText(err, "Không xoá được") });
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  }

  const filtering = q || groupFilter || levelFilter;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Từ khoá cấm</h1>
          <p className="sub">
            Kiểm tra tên, mô tả, tags, SEO và giá trị option trước khi đăng. Không phân biệt hoa thường và dấu; chỉ khớp nguyên từ
            (“dior” không bắt “diorama”).
          </p>
        </div>
      </div>

      {notice && <div role={notice.kind === "danger" ? "alert" : "status"} className={`alert alert-${notice.kind}`}>{notice.text}</div>}

      <form className="card" onSubmit={add} aria-labelledby="kw-add-title" style={{ gap: 14 }}>
        <h2 id="kw-add-title">Thêm từ khoá</h2>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div className="field" style={{ flex: "2 1 320px" }}>
            <label htmlFor="kw-text">Từ khoá hoặc cụm từ</label>
            <textarea
              id="kw-text"
              className="input"
              rows={3}
              placeholder={"Mỗi dòng một từ khoá; dán được nhiều dòng từ Excel/Sheets"}
              value={form.text}
              onChange={(e) => setForm({ ...form, text: e.target.value })}
              style={{ height: "auto", minHeight: 84, padding: "10px 12px", resize: "vertical" }}
              required
            />
            <span className="hint">{lineCount ? `${lineCount} dòng sẽ được thêm` : "Tối đa 1.000 dòng mỗi lần, mỗi dòng tối đa 100 ký tự"}</span>
          </div>
          <div className="field" style={{ flex: "1 1 180px" }}>
            <label htmlFor="kw-group">Nhóm</label>
            <input id="kw-group" className="input" list="kw-groups" value={form.group} maxLength={50} required onChange={(e) => setForm({ ...form, group: e.target.value })} />
            <datalist id="kw-groups">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
            <span className="hint">Chọn có sẵn hoặc gõ nhóm mới</span>
          </div>
          <div className="field" style={{ flex: "1 1 160px" }}>
            <label htmlFor="kw-level">Khi gặp</label>
            <select id="kw-level" className="input" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value as KeywordLevel })}>
              <option value="BLOCK">{LEVEL_LABEL.BLOCK}</option>
              <option value="WARN">{LEVEL_LABEL.WARN}</option>
            </select>
            <span className="hint">{form.level === "BLOCK" ? "Không cho đăng tới khi sửa" : "Được đăng sau khi xác nhận"}</span>
          </div>
          <div className="field">
            <span className="label" aria-hidden="true">&nbsp;</span>
            <button type="submit" className="btn btn-primary" disabled={adding || !lineCount}>
              {adding ? "Đang thêm…" : "Thêm"}
            </button>
          </div>
        </div>
        {addResult && (
          <div role="status" className={`alert ${addResult.skipped.length ? "alert-warning" : "alert-success"}`} style={{ flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
            <span>
              Đã thêm {addResult.created} từ khoá{addResult.skipped.length ? `, bỏ qua ${addResult.skipped.length}:` : "."}
            </span>
            {addResult.skipped.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {addResult.skipped.slice(0, 20).map((s, i) => (
                  <li key={i}>
                    <strong style={{ overflowWrap: "anywhere" }}>{s.phrase.length > 60 ? `${s.phrase.slice(0, 60)}…` : s.phrase}</strong>: {SKIP_LABEL[s.reason]}
                    {s.existing && s.existing !== s.phrase ? ` (“${s.existing}”)` : ""}
                  </li>
                ))}
                {addResult.skipped.length > 20 && <li>và {addResult.skipped.length - 20} dòng khác</li>}
              </ul>
            )}
          </div>
        )}
      </form>

      <section className="card" aria-labelledby="kw-try-title" style={{ gap: 12 }}>
        <h2 id="kw-try-title">Thử kiểm tra</h2>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void runCheck(tryText);
          }}
        >
          <label htmlFor="kw-try" className="sr-only">Văn bản thử</label>
          <input
            id="kw-try"
            className="input"
            style={{ flex: "1 1 320px" }}
            placeholder="Dán tên hoặc mô tả sản phẩm để xem có khớp từ khoá nào"
            value={tryText}
            onChange={(e) => setTryText(e.target.value)}
          />
          <button type="submit" className="btn" disabled={trying || !tryText.trim()}>{trying ? "Đang kiểm tra…" : "Kiểm tra"}</button>
        </form>
        {tryHits !== null && (
          <div aria-live="polite">
            {tryHits.length === 0 ? (
              <p className="small" style={{ color: "var(--success)" }}>✓ Không khớp từ khoá nào.</p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                <p className="small">
                  Khớp {tryHits.length} từ khoá
                  {tryHits.some((h) => h.level === "BLOCK") ? " — sản phẩm này sẽ bị chặn đăng." : " — chỉ cảnh báo, vẫn đăng được."}
                </p>
                <KeywordHits hits={tryHits} showField={false} />
              </div>
            )}
          </div>
        )}
      </section>

      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="row" style={{ flex: "1 1 auto" }}>
          <label htmlFor="kw-q" className="sr-only">Tìm từ khoá</label>
          <input id="kw-q" type="search" className="input" placeholder="Tìm từ khoá" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} style={{ flex: "1 1 220px", maxWidth: 320 }} />
          <label htmlFor="kw-fg" className="sr-only">Lọc theo nhóm</label>
          <select id="kw-fg" className="input" style={{ width: "auto" }} value={groupFilter} onChange={(e) => { setGroupFilter(e.target.value); setLimit(PAGE); }}>
            <option value="">Mọi nhóm</option>
            {groups.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
          <label htmlFor="kw-fl" className="sr-only">Lọc theo mức</label>
          <select id="kw-fl" className="input" style={{ width: "auto" }} value={levelFilter} onChange={(e) => { setLevelFilter(e.target.value as "" | KeywordLevel); setLimit(PAGE); }}>
            <option value="">Mọi mức</option>
            <option value="BLOCK">{LEVEL_LABEL.BLOCK}</option>
            <option value="WARN">{LEVEL_LABEL.WARN}</option>
          </select>
        </div>
        <span className="small muted" aria-live="polite">
          {keywords === null ? "" : filtering ? `${filtered.length} / ${keywords.length} từ khoá` : `${keywords.length} từ khoá`}
        </span>
      </div>

      {keywords === null ? (
        !notice && <p className="muted">Đang tải…</p>
      ) : keywords.length === 0 ? (
        <div className="card empty">
          <div className="title">Chưa có từ khoá nào</div>
          <p className="muted">Thêm tên thương hiệu, nhân vật có bản quyền… để hệ thống chặn trước khi đăng.</p>
        </div>
      ) : (
        <>
          <DataTable
            label="Danh sách từ khoá cấm"
            rows={filtered.slice(0, limit)}
            rowKey={(k) => k.id}
            empty="Không có từ khoá khớp bộ lọc"
            columns={[
              { key: "phrase", header: "Từ khoá", render: (k) => <span style={{ fontWeight: 600 }} title={k.phrase}>{k.phrase}</span> },
              { key: "group", header: "Nhóm", width: 180, render: (k) => <span title={k.group}>{k.group}</span> },
              {
                key: "level",
                header: "Khi gặp",
                width: 180,
                render: (k) => (
                  <>
                    <label className="sr-only" htmlFor={`kw-l-${k.id}`}>Mức của {k.phrase}</label>
                    <select
                      id={`kw-l-${k.id}`}
                      className={`input level-select level-${k.level.toLowerCase()}`}
                      value={k.level}
                      onChange={(e) => void changeLevel(k, e.target.value as KeywordLevel)}
                    >
                      <option value="BLOCK">{LEVEL_LABEL.BLOCK}</option>
                      <option value="WARN">{LEVEL_LABEL.WARN}</option>
                    </select>
                  </>
                ),
              },
              { key: "by", header: "Người thêm", width: 160, muted: true, render: (k) => k.createdBy?.name ?? "—" },
              { key: "at", header: "Ngày thêm", width: 130, muted: true, render: (k) => <span title={formatDateTime(k.createdAt)}>{new Date(k.createdAt).toLocaleDateString("vi-VN")}</span> },
              {
                key: "actions",
                header: "Thao tác",
                width: 72,
                actions: true,
                render: (k) => (
                  <RowMenu
                    label={`Thao tác cho ${k.phrase}`}
                    items={[
                      { label: "Sửa", onSelect: () => openEdit(k) },
                      { label: "Xoá", onSelect: () => setDeleting(k), danger: true },
                    ]}
                  />
                ),
              },
            ]}
          />
          {filtered.length > limit && (
            <div className="row" style={{ justifyContent: "center" }}>
              <button type="button" className="btn" onClick={() => setLimit((l) => l + PAGE)}>
                Hiện thêm ({filtered.length - limit} từ khoá nữa)
              </button>
            </div>
          )}
        </>
      )}

      <Modal open={editing !== null} title="Sửa từ khoá" onClose={() => setEditing(null)}>
        <form onSubmit={saveEdit} className="stack" style={{ gap: 14 }}>
          {editError && <div role="alert" className="alert alert-danger">{editError}</div>}
          <div className="field">
            <label htmlFor="kw-e-phrase">Từ khoá</label>
            <input id="kw-e-phrase" className="input" value={editForm.phrase} maxLength={100} required onChange={(e) => setEditForm({ ...editForm, phrase: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="kw-e-group">Nhóm</label>
            <input id="kw-e-group" className="input" list="kw-groups" value={editForm.group} maxLength={50} required onChange={(e) => setEditForm({ ...editForm, group: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="kw-e-level">Khi gặp</label>
            <select id="kw-e-level" className="input" value={editForm.level} onChange={(e) => setEditForm({ ...editForm, level: e.target.value as KeywordLevel })}>
              <option value="BLOCK">{LEVEL_LABEL.BLOCK}</option>
              <option value="WARN">{LEVEL_LABEL.WARN}</option>
            </select>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setEditing(null)} disabled={busy}>Huỷ</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Đang lưu…" : "Lưu"}</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={`Xoá từ khoá “${deleting?.phrase ?? ""}”?`}
        confirmLabel="Xoá"
        danger
        pending={busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      >
        Sản phẩm chứa từ này sẽ không còn bị {deleting?.level === "WARN" ? "cảnh báo" : "chặn"} khi đăng.
      </ConfirmDialog>
    </>
  );
}
