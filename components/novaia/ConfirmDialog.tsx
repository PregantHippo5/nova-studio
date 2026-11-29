'use client';

import { useEffect } from 'react';

/** Boîte de confirmation dans le style du site (remplace window.confirm, moche et hors charte). */
export default function ConfirmDialog({
  message,
  confirmLabel,
  cancelLabel,
  danger = true,
  onResult,
}: {
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onResult: (ok: boolean) => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onResult(false);
      if (e.key === 'Enter') onResult(true);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onResult]);

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm" onClick={() => onResult(false)} role="alertdialog" aria-modal="true" aria-label={message}>
      <div className="w-full max-w-sm rounded-3xl border border-line bg-paper p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <p className="text-[1rem] font-medium leading-relaxed text-ink">{message}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={() => onResult(false)} className="rounded-full border border-line px-5 py-2 text-sm font-semibold text-ink transition hover:bg-accent-soft">
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => onResult(true)}
            className={`rounded-full px-5 py-2 text-sm font-semibold text-white transition hover:opacity-90 ${danger ? 'bg-red-600' : 'bg-ink'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
