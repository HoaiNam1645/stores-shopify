"use client";

import type { ReactNode } from "react";

/**
 * Bảng dùng chung cho mọi danh sách (Tài khoản, Store, Template…), theo kiểu bảng Tài khoản:
 * - mọi cột căn trái (kể cả số, dùng chữ số cùng độ rộng); chỉ cột thao tác căn phải;
 * - cột phụ có độ rộng cố định, cột chính (không đặt width) chiếm phần còn lại;
 * - nội dung dài bị cắt bằng "…" thay vì làm lệch cột.
 */
export interface Column<T> {
  key: string;
  header: ReactNode;
  /** px. Bỏ trống = cột co giãn (thường là cột đầu). */
  width?: number;
  /** Cột thao tác: căn phải, không bấm xuyên ra dòng. */
  actions?: boolean;
  render: (row: T) => ReactNode;
  /** Chữ phụ (màu nhạt, nhỏ). */
  muted?: boolean;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  rowStyle,
  label,
  empty,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  rowStyle?: (row: T) => React.CSSProperties | undefined;
  label: string;
  empty?: ReactNode;
}) {
  const minWidth = columns.reduce((sum, c) => sum + (c.width ?? 200), 0);
  return (
    <div className="card flush">
      <table className="table data-table" aria-label={label} style={{ minWidth }}>
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={c.width ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.actions ? "col-actions" : undefined}>
                {c.actions ? <span className="sr-only">{c.header}</span> : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className={onRowClick ? "row-link" : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              style={rowStyle?.(row)}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={[c.actions ? "col-actions" : "", c.muted ? "col-muted" : ""].join(" ").trim() || undefined}
                  onClick={c.actions ? (e) => e.stopPropagation() : undefined}
                >
                  {c.actions ? <div className="cell-actions">{c.render(row)}</div> : <div className="cell">{c.render(row)}</div>}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="col-muted" style={{ textAlign: "center", padding: 24 }}>
                {empty ?? "Không có dữ liệu"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
