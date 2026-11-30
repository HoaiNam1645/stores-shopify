"use client";

import { describeMatch, moveItem, newGroup, newId } from "@/lib/template-ops";
import type { Analysis, Match, Surcharge, TemplateConfig, VariantGroup } from "@/lib/template-types";
import { MatchEditor, NumberInput } from "./inputs";

interface Props {
  config: TemplateConfig;
  analysis: Analysis | null;
  onChange: (c: TemplateConfig) => void;
  readOnly: boolean;
}

function matchesValues(config: TemplateConfig, match: Match, values: string[]) {
  return config.options.every((o, i) => !match[o.key]?.length || match[o.key]!.includes(values[i]!));
}

export function PricingTab({ config, analysis, onChange, readOnly }: Props) {
  const setGroup = (i: number, g: VariantGroup) => onChange({ ...config, groups: config.groups.map((x, j) => (j === i ? g : x)) });
  const setSurcharge = (i: number, s: Surcharge) =>
    onChange({ ...config, surcharges: config.surcharges.map((x, j) => (j === i ? s : x)) });

  const ownCount = (id: string) => analysis?.variants.filter((v) => v.groupId === id && !v.disabled).length ?? 0;
  const surchargeCount = (s: Surcharge) =>
    analysis?.variants.filter((v) => !v.disabled && matchesValues(config, s.match, v.values)).length ?? 0;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="card" style={{ padding: 20, gap: 14 }} aria-labelledby="groups-title">
        <div className="card-head">
          <div>
            <h3 id="groups-title">Nhóm biến thể ({config.groups.length})</h3>
            <p>
              Mỗi nhóm chọn giá trị option áp dụng và đặt giá. Biến thể thuộc nhiều nhóm thì lấy theo <strong>nhóm đứng sau</strong>:
              nhóm chung để trước, nhóm ngoại lệ (ví dụ size lớn) để sau.
            </p>
          </div>
          {!readOnly && (
            <button type="button" className="btn" onClick={() => onChange({ ...config, groups: [...config.groups, newGroup(config)] })}>
              + Thêm nhóm
            </button>
          )}
        </div>
        {config.groups.map((g, i) => (
          <section key={g.id} className={`panel${g.enabled ? "" : " off"}`} aria-label={`Nhóm ${g.name}`}>
            <div className="panel-head">
              <div className="row" style={{ gap: 10, flex: "1 1 300px" }}>
                <span className="chip chip-neutral">#{i + 1}</span>
                <label className="sr-only" htmlFor={`g-name-${g.id}`}>Tên nhóm</label>
                <input id={`g-name-${g.id}`} className="input input-sm" style={{ maxWidth: 240, fontWeight: 600 }} value={g.name} onChange={(e) => setGroup(i, { ...g, name: e.target.value })} disabled={readOnly} />
                <label className="check small">
                  <input type="checkbox" checked={g.enabled} onChange={(e) => setGroup(i, { ...g, enabled: e.target.checked })} disabled={readOnly} />
                  Bật
                </label>
                <span className="xs muted">{g.enabled ? `quyết định giá của ${ownCount(g.id)} biến thể` : "đang tắt"}</span>
              </div>
              {!readOnly && (
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="icon-btn" aria-label="Lên" onClick={() => onChange({ ...config, groups: moveItem(config.groups, i, -1) })} disabled={i === 0}>↑</button>
                  <button type="button" className="icon-btn" aria-label="Xuống" onClick={() => onChange({ ...config, groups: moveItem(config.groups, i, 1) })} disabled={i === config.groups.length - 1}>↓</button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const copy = { ...g, id: newId(), name: `${g.name} (bản sao)` };
                      onChange({ ...config, groups: [...config.groups.slice(0, i + 1), copy, ...config.groups.slice(i + 1)] });
                    }}
                  >
                    Nhân bản
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => onChange({ ...config, groups: config.groups.filter((_, j) => j !== i) })} disabled={config.groups.length === 1}>
                    Xoá
                  </button>
                </div>
              )}
            </div>
            <details>
              <summary className="small" style={{ cursor: "pointer", color: "var(--text-2)" }}>
                Áp dụng cho: <strong>{describeMatch(config, g.match)}</strong>
              </summary>
              <div style={{ paddingTop: 12 }}>
                <MatchEditor config={config} match={g.match} onChange={(match) => setGroup(i, { ...g, match })} disabled={readOnly} />
              </div>
            </details>
            <div className="grid-5">
              <Labeled label="Giá bán">
                <NumberInput label="Giá bán" value={g.price} onChange={(v) => setGroup(i, { ...g, price: v ?? 0 })} min={0} className="input input-sm num-in" />
              </Labeled>
              <Labeled label="Giá gạch ngang">
                <NumberInput label="Giá gạch ngang" value={g.compareAtPrice} onChange={(v) => setGroup(i, { ...g, compareAtPrice: v })} nullable min={0} placeholder="không có" className="input input-sm num-in" />
              </Labeled>
              <Labeled label="Giá vốn">
                <NumberInput label="Giá vốn" value={g.cost} onChange={(v) => setGroup(i, { ...g, cost: v })} nullable min={0} placeholder="không có" className="input input-sm num-in" />
              </Labeled>
              <Labeled label="Cân nặng (g)">
                <NumberInput label="Cân nặng" value={g.weightGrams} onChange={(v) => setGroup(i, { ...g, weightGrams: v ?? 0 })} step={1} min={0} className="input input-sm num-in" />
              </Labeled>
              <Labeled label="Tiền tố SKU">
                <input aria-label="Tiền tố SKU" className="input input-sm mono" value={g.skuPrefix} onChange={(e) => setGroup(i, { ...g, skuPrefix: e.target.value.replace(/[^A-Za-z0-9-]/g, "").slice(0, 30) })} disabled={readOnly} placeholder="VD: UT" />
              </Labeled>
            </div>
          </section>
        ))}
      </section>

      <section className="card" style={{ padding: 20, gap: 14 }} aria-labelledby="sur-title">
        <div className="card-head">
          <div>
            <h3 id="sur-title">Phụ phí cộng thêm ({config.surcharges.length})</h3>
            <p>Cộng dồn lên giá của nhóm cho biến thể khớp, ví dụ +2 cho size 2XL trở lên ở mọi style. Giá gạch chỉ được cộng khi nhóm có giá gạch.</p>
          </div>
          {!readOnly && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                onChange({
                  ...config,
                  surcharges: [...config.surcharges, { id: newId(), name: `Phụ phí ${config.surcharges.length + 1}`, enabled: true, match: {}, price: 0, compareAtPrice: 0, weightGrams: 0 }],
                })
              }
            >
              + Thêm phụ phí
            </button>
          )}
        </div>
        {config.surcharges.length === 0 && <p className="small muted">Chưa có phụ phí. Ví dụ: +2 cho size 2XL trở lên.</p>}
        {config.surcharges.map((s, i) => (
          <section key={s.id} className={`panel${s.enabled ? "" : " off"}`} aria-label={`Phụ phí ${s.name}`}>
            <div className="panel-head">
              <div className="row" style={{ gap: 10, flex: "1 1 300px" }}>
                <label className="sr-only" htmlFor={`s-name-${s.id}`}>Tên phụ phí</label>
                <input id={`s-name-${s.id}`} className="input input-sm" style={{ maxWidth: 240, fontWeight: 600 }} value={s.name} onChange={(e) => setSurcharge(i, { ...s, name: e.target.value })} disabled={readOnly} />
                <label className="check small">
                  <input type="checkbox" checked={s.enabled} onChange={(e) => setSurcharge(i, { ...s, enabled: e.target.checked })} disabled={readOnly} />
                  Bật
                </label>
                <span className="xs muted">{s.enabled ? `áp cho ${surchargeCount(s)} biến thể` : "đang tắt"}</span>
              </div>
              {!readOnly && (
                <button type="button" className="btn btn-sm btn-danger" onClick={() => onChange({ ...config, surcharges: config.surcharges.filter((_, j) => j !== i) })}>
                  Xoá
                </button>
              )}
            </div>
            <MatchEditor config={config} match={s.match} onChange={(match) => setSurcharge(i, { ...s, match })} disabled={readOnly} />
            <div className="grid-5">
              <Labeled label="+ Giá bán">
                <NumberInput label="Cộng giá bán" value={s.price} onChange={(v) => setSurcharge(i, { ...s, price: v ?? 0 })} className="input input-sm num-in" />
              </Labeled>
              <Labeled label="+ Giá gạch">
                <NumberInput label="Cộng giá gạch" value={s.compareAtPrice} onChange={(v) => setSurcharge(i, { ...s, compareAtPrice: v ?? 0 })} className="input input-sm num-in" />
              </Labeled>
              <Labeled label="+ Cân nặng (g)">
                <NumberInput label="Cộng cân nặng" value={s.weightGrams} onChange={(v) => setSurcharge(i, { ...s, weightGrams: v ?? 0 })} step={1} className="input input-sm num-in" />
              </Labeled>
            </div>
          </section>
        ))}
      </section>
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <span className="mini-label" aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}
