import React, { useEffect, useState } from 'react';
import {
  ArchiveX,
  CheckCircle2,
  FileX2,
  RotateCcw,
  Scale,
  X,
} from 'lucide-react';
import {
  AccountingClient,
  CompanyClosureOutcome,
  CompanyClosureRecord,
} from '../types';
import { getTodayIsoDate } from '../utils/formatters';
import {
  closureOutcomeToClientStatus,
  ResolvedCompanyDisposition,
} from '../utils/taxSuspensionTracker';

export interface CompanyClosureModalTarget {
  mst: string;
  ten_cty: string;
  existingClient?: AccountingClient | null;
  existingClosure?: CompanyClosureRecord | null;
  currentDisposition?: ResolvedCompanyDisposition | null;
  initialOutcome?: CompanyClosureOutcome;
}

interface CompanyClosureModalProps {
  isOpen: boolean;
  target: CompanyClosureModalTarget | null;
  onClose: () => void;
  onSave: (payload: {
    mst: string;
    ten_cty: string;
    outcome: CompanyClosureOutcome;
    effectiveDate: string;
    note: string;
    existingClient?: AccountingClient | null;
    existingClosure?: CompanyClosureRecord | null;
  }) => Promise<void>;
  onRestore?: (target: CompanyClosureModalTarget) => Promise<void>;
}

function formatClosureModalError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  const raw = err.message.trim();
  if (raw.startsWith('{') && raw.includes('"error"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) {
        if (/permission/i.test(parsed.error)) {
          return 'Không đủ quyền lưu thay đổi này hoặc dữ liệu bị từ chối bởi hệ thống. Vui lòng thử lại hoặc liên hệ Quản trị viên.';
        }
        return parsed.error;
      }
    } catch {
      // Fallback below
    }
  }
  return raw;
}

const OUTCOME_OPTIONS: Array<{
  value: CompanyClosureOutcome;
  title: string;
  accentClass: string;
  selectedBorderClass: string;
  icon: React.ComponentType<{ className?: string }>;
  effects: string;
}> = [
  {
    value: 'dang_giai_the',
    title: 'Đang giải thể',
    accentClass: 'text-[#4338CA]',
    selectedBorderClass: 'border-[#4338CA] bg-[#EEF2FF]/60',
    icon: Scale,
    effects:
      'Tắt cảnh báo gia hạn tạm ngưng · Vẫn theo dõi tờ khai & quyết toán thuế · Ngừng tạo phí định kỳ mới (giữ nguyên nợ cũ).',
  },
  {
    value: 'da_giai_the',
    title: 'Đã giải thể',
    accentClass: 'text-[#334155]',
    selectedBorderClass: 'border-[#475569] bg-[#F1F5F9]',
    icon: CheckCircle2,
    effects:
      'Tắt cảnh báo tạm ngưng · Ngừng theo dõi kê khai thuế kỳ mới (giữ lịch sử đã nộp) · Ngừng tạo phí định kỳ mới (giữ nợ cũ).',
  },
  {
    value: 'bo_luon',
    title: 'Bỏ luôn (Ngừng hoạt động)',
    accentClass: 'text-[#9F1239]',
    selectedBorderClass: 'border-[#BE123C] bg-[#FFF1F2]/70',
    icon: ArchiveX,
    effects:
      'Tắt toàn bộ cảnh báo liên hệ · Ngừng theo dõi kê khai thuế · Ngừng tạo phí định kỳ mới (vẫn giữ công nợ cũ để đối chiếu).',
  },
];

export const CompanyClosureModal: React.FC<CompanyClosureModalProps> = ({
  isOpen,
  target,
  onClose,
  onSave,
  onRestore,
}) => {
  const [outcome, setOutcome] = useState<CompanyClosureOutcome>('dang_giai_the');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !target) return;
    setErrorMsg(null);
    const defaultOutcome: CompanyClosureOutcome =
      target.initialOutcome ||
      target.existingClosure?.outcome ||
      target.currentDisposition?.outcome ||
      'dang_giai_the';
    setOutcome(defaultOutcome);
    setEffectiveDate(
      target.existingClosure?.effectiveDate ||
        target.existingClient?.ngay_giai_the ||
        target.currentDisposition?.effectiveDate ||
        getTodayIsoDate()
    );
    setNote(
      target.existingClosure?.note ||
        target.existingClient?.ly_do_ngung ||
        target.currentDisposition?.note ||
        ''
    );
  }, [isOpen, target]);

  if (!isOpen || !target) return null;

  const canRestore = Boolean(
    onRestore &&
      (target.existingClosure ||
        target.currentDisposition?.isManual ||
        (target.existingClient &&
          (target.existingClient.trang_thai === 'Đang giải thể' ||
            target.existingClient.trang_thai === 'Đã giải thể' ||
            target.existingClient.trang_thai === 'Bỏ luôn')))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.mst.trim()) {
      setErrorMsg('Doanh nghiệp này chưa có Mã số thuế (MST) để ghi nhận trạng thái.');
      return;
    }
    setErrorMsg(null);
    setIsSaving(true);
    try {
      await onSave({
        mst: target.mst.trim(),
        ten_cty: target.ten_cty.trim(),
        outcome,
        effectiveDate: effectiveDate.trim(),
        note: note.trim(),
        existingClient: target.existingClient,
        existingClosure: target.existingClosure,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        formatClosureModalError(
          err,
          'Không thể lưu trạng thái doanh nghiệp. Vui lòng thử lại.'
        )
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestore = async () => {
    if (!onRestore) return;
    setErrorMsg(null);
    setIsRestoring(true);
    try {
      await onRestore(target);
      onClose();
    } catch (err) {
      setErrorMsg(
        formatClosureModalError(
          err,
          'Không thể khôi phục theo dõi. Vui lòng thử lại.'
        )
      );
    } finally {
      setIsRestoring(false);
    }
  };

  const syncedClientStatusLabel = closureOutcomeToClientStatus(outcome);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
      <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileX2 className="w-4 h-4 text-[#4338CA] shrink-0" />
              <h2 className="text-base font-semibold text-[#0F172A] truncate">
                Đóng hồ sơ / Giải thể / Bỏ luôn
              </h2>
            </div>
            <div className="mt-1 text-xs text-[#475569] flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                {target.mst || '—'}
              </span>
              <span className="text-[#CBD5E1]">·</span>
              <span className="font-medium text-[#334155] truncate">{target.ten_cty}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isRestoring}
            aria-label="Đóng hộp thoại"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto flex flex-col">
          <div className="p-5 space-y-4 flex-1">
            {errorMsg && (
              <div className="px-3.5 py-2.5 text-xs font-medium text-[#DC2626] bg-[#FFF1F2] border border-[#FECDD3] rounded-lg break-words overflow-hidden">
                {errorMsg}
              </div>
            )}

            {target.currentDisposition && (
              <div className="px-3.5 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#334155] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[#64748B]">Trạng thái hiện tại: </span>
                  <strong className="text-[#0F172A]">{target.currentDisposition.label}</strong>
                  <span className="text-[#94A3B8] mx-1.5">·</span>
                  <span className="text-[#64748B]">{target.currentDisposition.sourceLabel}</span>
                </div>
                {target.currentDisposition.effectiveDate && (
                  <span className="font-mono text-[11px] text-[#4338CA] tabular-nums">
                    {target.currentDisposition.effectiveDate}
                  </span>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#334155]">
                Chọn hướng xử lý cho doanh nghiệp
              </label>
              <div className="space-y-2">
                {OUTCOME_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const isSelected = outcome === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setOutcome(opt.value)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors ${
                        isSelected
                          ? opt.selectedBorderClass
                          : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'border-[#1D4ED8] bg-[#1D4ED8]'
                              : 'border-[#CBD5E1] bg-white'
                          }`}
                        >
                          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className={`flex items-center gap-1.5 text-[13px] font-semibold ${opt.accentClass}`}>
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{opt.title}</span>
                          </div>
                          <p className="mt-1 text-[11.5px] text-[#475569] leading-relaxed">
                            {opt.effects}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Ngày ghi nhận / ngày nộp giải thể
                </label>
                <input
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <div className="flex flex-col justify-end">
                <div className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11.5px] text-[#475569]">
                  {target.existingClient ? (
                    <>
                      Đồng bộ trạng thái Khách hàng Kế toán sang{' '}
                      <strong className="text-[#0F172A]">{syncedClientStatusLabel}</strong>.
                    </>
                  ) : (
                    <>
                      Ghi nhận độc lập theo MST (không tạo thêm dòng rác trong Khách hàng Kế toán).
                    </>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1">
                Lý do / ghi chú
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Khách báo đã nộp hồ sơ giải thể / khách bỏ luôn không liên hệ được..."
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div>
              {canRestore && (
                <button
                  type="button"
                  disabled={isSaving || isRestoring}
                  onClick={handleRestore}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>{isRestoring ? 'Đang khôi phục...' : 'Khôi phục theo dõi'}</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving || isRestoring}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isSaving || isRestoring}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {isSaving ? 'Đang lưu...' : 'Lưu trạng thái'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
