import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ToolbarIcon } from './ToolbarIcons';

/** a styled replacement for window.confirm: Enter confirms, Escape / backdrop cancels */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!busy) onCancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel, busy]);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop fixed" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div className={`modal confirm-dialog ${danger ? 'danger' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
        <div className="confirm-dialog-head">
          {danger && <span className="confirm-dialog-icon" aria-hidden="true"><ToolbarIcon name="trash" size={20} /></span>}
          <div>
            <h3 id="confirm-dialog-title">{title}</h3>
            <p className="confirm-dialog-msg">{message}</p>
          </div>
        </div>
        <div className="row end">
          <button type="button" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button type="button" ref={okRef} className={danger ? 'danger-solid' : 'primary'} onClick={confirm} disabled={busy}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
