import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { DialogState } from '../types';

interface ConfirmDialogProps {
  dialog: DialogState;
  onClose: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ dialog, onClose }) => {
  useEffect(() => {
    if (!dialog.isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [dialog.isOpen, onClose]);

  if (!dialog.isOpen) return null;

  const icon =
    dialog.tone === 'danger' || dialog.tone === 'warning' ? (
      <AlertTriangle
        className={`w-5 h-5 shrink-0 ${
          dialog.tone === 'danger' ? 'text-[#DC2626]' : 'text-[#D97706]'
        }`}
      />
    ) : dialog.tone === 'success' ? (
      <CheckCircle2 className="w-5 h-5 shrink-0 text-[#16A34A]" />
    ) : (
      <Info className="w-5 h-5 shrink-0 text-[#1D4ED8]" />
    );

  const getBtnClass = (variant?: string) => {
    switch (variant) {
      case 'danger':
        return 'bg-[#DC2626] hover:bg-[#B91C1C] text-white';
      case 'success':
        return 'bg-[#16A34A] hover:bg-[#15803D] text-white';
      case 'primary':
        return 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white';
      default:
        return 'bg-white hover:bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon}
            <h3
              id="confirm-dialog-title"
              className="text-sm font-semibold text-[#0F172A] truncate"
            >
              {dialog.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-5 text-sm text-[#334155] leading-relaxed whitespace-pre-line">
          {dialog.message}
        </div>

        <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-wrap items-center justify-end gap-2">
          {dialog.buttons.length === 0 ? (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors"
            >
              Đóng
            </button>
          ) : (
            dialog.buttons.map((btn, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  onClose();
                  btn.onClick?.();
                }}
                className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${getBtnClass(
                  btn.variant
                )}`}
              >
                {btn.label}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
