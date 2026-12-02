"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

function useModal(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return ref;
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useModal(props.open);
  const titleId = useId();
  return (
    <dialog ref={ref} className="modal" aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); props.onCancel(); }}>
      <div className="modal-body">
        <h2 id={titleId}>{props.title}</h2>
        <div className="muted" style={{ color: "var(--text-2)" }}>{props.children}</div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={props.onCancel} disabled={props.pending}>Huỷ</button>
          <button
            type="button"
            className={props.danger ? "btn btn-danger-solid" : "btn btn-primary"}
            onClick={props.onConfirm}
            disabled={props.pending}
          >
            {props.pending ? "Đang xử lý…" : props.confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function Modal({ open, title, onClose, children, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useModal(open);
  const titleId = useId();
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={titleId}
      style={wide ? { width: "min(720px, calc(100vw - 32px))" } : undefined}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
    >
      {open && (
        <div className="modal-body">
          <h2 id={titleId}>{title}</h2>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function CopyButton({ value, label = "Sao chép" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "Đã chép" : label}
    </button>
  );
}

/** Hiện mật khẩu tạm đúng một lần sau khi tạo tài khoản hoặc đặt lại mật khẩu. */
export function TempPasswordDialog({ info, onClose }: { info: { email: string; password: string; title: string } | null; onClose: () => void }) {
  const ref = useModal(Boolean(info));
  return (
    <dialog ref={ref} className="modal" aria-labelledby="temp-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {info && (
        <div className="modal-body">
          <h2 id="temp-title">{info.title}</h2>
          <p style={{ color: "var(--text-2)" }}>
            Gửi mật khẩu tạm này cho <strong>{info.email}</strong>. Hệ thống không lưu bản rõ, đóng hộp này là không xem lại được.
          </p>
          <div className="secret-box">
            <span style={{ flex: 1 }}>{info.password}</span>
            <CopyButton value={info.password} />
          </div>
          <p className="xs muted">Người dùng phải đổi mật khẩu ở lần đăng nhập đầu.</p>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>Đã gửi, đóng</button>
          </div>
        </div>
      )}
    </dialog>
  );
}
