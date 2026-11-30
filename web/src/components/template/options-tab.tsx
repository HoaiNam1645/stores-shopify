"use client";

import { useState } from "react";
import {
  moveItem,
  removeOption,
  removeValue,
  renameOptionKey,
  renameValue,
  suggestOptionKey,
} from "@/lib/template-ops";
import { MAX_OPTIONS, RESERVED_KEYS, type OptionValue, type TemplateConfig, type TemplateOption } from "@/lib/template-types";

interface Props {
  config: TemplateConfig;
  onChange: (c: TemplateConfig) => void;
  readOnly: boolean;
}

/** "Black | BLK | #000000" → giá trị, mã, màu mẫu. */
function parseLine(line: string): OptionValue | null {
  const [value, code, swatch] = line.split("|").map((s) => s.trim());
  if (!value) return null;
  return {
    value,
    code: (code ?? "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 20),
    swatch: swatch && /^#[0-9a-fA-F]{6}$/.test(swatch) ? swatch : null,
  };
}

export function OptionsTab({ config, onChange, readOnly }: Props) {
  function setOption(index: number, option: TemplateOption) {
    onChange({ ...config, options: config.options.map((o, i) => (i === index ? option : o)) });
  }

  function addOption() {
    const name = `Option ${config.options.length + 1}`;
    const key = suggestOptionKey(name, config.options.map((o) => o.key));
    onChange({
      ...config,
      options: [...config.options, { key, name, values: [{ value: "Mặc định", code: "", swatch: null }] }],
      overrides: [],
    });
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card-head">
        <div>
          <h3>Option ({config.options.length}/{MAX_OPTIONS})</h3>
          <p>Đặt tên tự do: Style, Màu, Size, Dung tích, Khổ… Đổi tên giá trị hay mã option thì nhóm giá, phụ phí, SKU và form tự cập nhật theo.</p>
        </div>
        {!readOnly && (
          <button type="button" className="btn" onClick={addOption} disabled={config.options.length >= MAX_OPTIONS}>
            + Thêm option
          </button>
        )}
      </div>
      {config.options.map((o, i) => (
        <OptionCard
          key={`${i}-${o.key}`}
          option={o}
          index={i}
          count={config.options.length}
          readOnly={readOnly}
          takenKeys={config.options.filter((_, j) => j !== i).map((x) => x.key)}
          onRename={(name) => setOption(i, { ...o, name })}
          onRenameKey={(key) => onChange(renameOptionKey(config, o.key, key))}
          onMove={(d) => onChange({ ...config, options: moveItem(config.options, i, d), overrides: [] })}
          onRemove={() => onChange(removeOption(config, o.key))}
          onValues={(values) => setOption(i, { ...o, values })}
          onRenameValue={(from, to) => onChange(renameValue(config, o.key, from, to))}
          onRemoveValue={(v) => onChange(removeValue(config, o.key, v))}
        />
      ))}
    </div>
  );
}

function OptionCard(props: {
  option: TemplateOption;
  index: number;
  count: number;
  readOnly: boolean;
  takenKeys: string[];
  onRename: (name: string) => void;
  onRenameKey: (key: string) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
  onValues: (values: OptionValue[]) => void;
  onRenameValue: (from: string, to: string) => void;
  onRemoveValue: (value: string) => void;
}) {
  const { option: o, readOnly } = props;
  const [keyDraft, setKeyDraft] = useState(o.key);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [bulk, setBulk] = useState("");
  const [showBulk, setShowBulk] = useState(false);

  function commitKey() {
    const k = keyDraft.trim();
    if (k === o.key) return setKeyError(null);
    if (!/^[a-z][a-z0-9_]{0,29}$/.test(k)) return setKeyError("Chữ thường, số, dấu _, bắt đầu bằng chữ");
    if (RESERVED_KEYS.includes(k)) return setKeyError("Trùng biến hệ thống");
    if (props.takenKeys.includes(k)) return setKeyError("Trùng mã option khác");
    setKeyError(null);
    props.onRenameKey(k);
  }

  function addBulk() {
    const existing = new Set(o.values.map((v) => v.value.toLowerCase()));
    const added = bulk
      .split("\n")
      .map(parseLine)
      .filter((v): v is OptionValue => v !== null && !existing.has(v.value.toLowerCase()));
    if (added.length) props.onValues([...o.values, ...added]);
    setBulk("");
    setShowBulk(false);
  }

  const setValue = (i: number, patch: Partial<OptionValue>) =>
    props.onValues(o.values.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  return (
    <section className="card" style={{ padding: 20, gap: 14 }} aria-label={`Option ${o.name}`}>
      <div className="panel-head">
        <div className="row" style={{ gap: 12, flex: "1 1 420px", alignItems: "flex-end" }}>
          <span className="chip chip-info" style={{ marginBottom: 6 }}>Option {props.index + 1}</span>
          <div>
            <label className="mini-label" htmlFor={`opt-name-${props.index}`}>Tên hiển thị</label>
            <input id={`opt-name-${props.index}`} className="input" style={{ width: 220, fontWeight: 600 }} value={o.name} onChange={(e) => props.onRename(e.target.value)} disabled={readOnly} />
          </div>
          <div>
            <label className="mini-label" htmlFor={`opt-key-${props.index}`}>Mã biến</label>
          <input
            id={`opt-key-${props.index}`}
            className="input mono"
            style={{ width: 160 }}
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value.toLowerCase())}
            onBlur={commitKey}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), commitKey())}
            aria-invalid={keyError ? true : undefined}
            disabled={readOnly}
          />
          </div>
          {keyError && <span className="xs" style={{ color: "var(--danger)", marginBottom: 10 }}>{keyError}</span>}
        </div>
        {!readOnly && (
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="icon-btn" aria-label="Đưa option lên" onClick={() => props.onMove(-1)} disabled={props.index === 0}>↑</button>
            <button type="button" className="icon-btn" aria-label="Đưa option xuống" onClick={() => props.onMove(1)} disabled={props.index === props.count - 1}>↓</button>
            {props.count > 1 && <button type="button" className="btn btn-sm btn-danger" onClick={props.onRemove}>Xoá option</button>}
          </div>
        )}
      </div>

      <div style={{ overflowX: "auto", border: "1px solid var(--border)", borderRadius: 8 }}>
        <table className="table compact" style={{ fontSize: 13, minWidth: 560, tableLayout: "fixed" }}>
          <colgroup>
            <col style={{ width: "44%" }} />
            <col style={{ width: "20%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "18%" }} />
          </colgroup>
          <thead style={{ background: "var(--bg)" }}>
            <tr>
              <th>Giá trị ({o.values.length})</th>
              <th>Mã SKU</th>
              <th>Màu mẫu</th>
              <th><span className="sr-only">Thao tác</span></th>
            </tr>
          </thead>
          <tbody>
            {o.values.map((v, i) => (
              <ValueRow
                key={`${i}-${v.value}`}
                value={v}
                index={i}
                count={o.values.length}
                readOnly={readOnly}
                siblings={o.values.filter((_, j) => j !== i).map((x) => x.value.toLowerCase())}
                onRename={(to) => props.onRenameValue(v.value, to)}
                onPatch={(patch) => setValue(i, patch)}
                onMove={(d) => props.onValues(moveFn(o.values, i, d))}
                onRemove={() => props.onRemoveValue(v.value)}
              />
            ))}
          </tbody>
        </table>
      </div>

      {!readOnly &&
        (showBulk ? (
          <div className="stack" style={{ gap: 8 }}>
            <label className="small" htmlFor={`bulk-${props.index}`}>
              Mỗi dòng một giá trị. Có thể thêm mã và màu: <code>Black | BLK | #1a1a1a</code>
            </label>
            <textarea id={`bulk-${props.index}`} className="input mono" rows={5} value={bulk} onChange={(e) => setBulk(e.target.value)} autoFocus />
            <div className="row">
              <button type="button" className="btn btn-primary btn-sm" onClick={addBulk} disabled={!bulk.trim()}>Thêm các giá trị</button>
              <button type="button" className="btn btn-sm" onClick={() => setShowBulk(false)}>Huỷ</button>
            </div>
          </div>
        ) : (
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => props.onValues([...o.values, { value: nextName(o.values), code: "", swatch: null }])}>+ Thêm giá trị</button>
            <button type="button" className="btn btn-sm" onClick={() => setShowBulk(true)}>Dán nhiều giá trị</button>

          </div>
        ))}
    </section>
  );
}

function moveFn<T>(list: T[], i: number, d: number) {
  return moveItem(list, i, d);
}

function nextName(values: OptionValue[]): string {
  let n = values.length + 1;
  while (values.some((v) => v.value === `Giá trị ${n}`)) n++;
  return `Giá trị ${n}`;
}

function ValueRow(props: {
  value: OptionValue;
  index: number;
  count: number;
  readOnly: boolean;
  siblings: string[];
  onRename: (to: string) => void;
  onPatch: (p: Partial<OptionValue>) => void;
  onMove: (d: number) => void;
  onRemove: () => void;
}) {
  const v = props.value;
  const [draft, setDraft] = useState(v.value);
  const [error, setError] = useState<string | null>(null);
  function commit() {
    const t = draft.trim();
    if (t === v.value) return setError(null);
    if (!t) return setError("Không được trống");
    if (props.siblings.includes(t.toLowerCase())) return setError("Trùng giá trị khác");
    setError(null);
    props.onRename(t);
  }
  return (
    <tr>
      <td>
        <input
          aria-label="Giá trị"
          className="input input-sm"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), commit())}
          aria-invalid={error ? true : undefined}
          disabled={props.readOnly}
        />
        {error && <div className="xs" style={{ color: "var(--danger)" }}>{error}</div>}
      </td>
      <td>
        <input
          aria-label="Mã SKU"
          className="input input-sm mono"
          value={v.code}
          placeholder="tự sinh"
          onChange={(e) => props.onPatch({ code: e.target.value.replace(/[^A-Za-z0-9-]/g, "").slice(0, 20) })}
          disabled={props.readOnly}
        />
      </td>
      <td>
        {v.swatch ? (
          <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
            <input
              type="color"
              aria-label={`Màu mẫu của ${v.value}`}
              value={v.swatch}
              onChange={(e) => props.onPatch({ swatch: e.target.value })}
              style={{ width: 32, height: 28, padding: 0, border: "1px solid var(--border-input)", borderRadius: 6, background: "none" }}
            />
            {!props.readOnly && (
              <button type="button" className="btn-link xs" onClick={() => props.onPatch({ swatch: null })} style={{ border: 0, background: "none", cursor: "pointer", color: "var(--text-muted)" }}>
                Bỏ
              </button>
            )}
          </div>
        ) : (
          !props.readOnly && (
            <button type="button" className="btn-link xs" onClick={() => props.onPatch({ swatch: "#888888" })} style={{ border: 0, background: "none", cursor: "pointer", color: "var(--accent)" }}>
              + Màu
            </button>
          )
        )}
      </td>
      <td className="actions">
        {!props.readOnly && (
          <>
            <button type="button" className="icon-btn" aria-label="Lên" onClick={() => props.onMove(-1)} disabled={props.index === 0}>↑</button>
            <button type="button" className="icon-btn" aria-label="Xuống" onClick={() => props.onMove(1)} disabled={props.index === props.count - 1}>↓</button>
            <button type="button" className="icon-btn" aria-label={`Xoá ${v.value}`} onClick={props.onRemove} disabled={props.count === 1} style={{ color: "var(--danger)" }}>✕</button>
          </>
        )}
      </td>
    </tr>
  );
}
