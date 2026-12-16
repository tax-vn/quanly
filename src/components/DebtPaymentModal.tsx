import React, { useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Calendar, FileText, Phone, User, X } from 'lucide-react';
import { JobProgress, JobRecord } from '../types';
import {
  formatDateDisplay,
  formatFee,
  formatFeeInput,
  getEffectiveProgress,
  getJobDebtInfo,
  getTodayIsoDate,
  isDebtProgress,
  parseFee,
} from '../utils/formatters';

interface DebtPaymentModalProps {
  isOpen: boolean;
  job: JobRecord | null;
  onClose: () => void;
  onSubmitPayment: (payload: {
    da_thu: number;
    ngay_thu: string;
    ghi_chu_no: string;
    nextProgress: JobProgress;
    addedAmount: number;
  }) => Promise<void> | void;
}

export const DebtPaymentModal: React.FC<DebtPaymentModalProps> = ({
  isOpen,
  job,
  onClose,
  onSubmitPayment,
}) => {
  const [mode, setMode] = useState<'full' | 'partial'>('full');
  const [includeVat8, setIncludeVat8] = useState(false);
  const [paymentAmountStr, setPaymentAmountStr] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayIsoDate());
  const [debtNote, setDebtNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen || !job) return;
    setMode('full');
    setIncludeVat8(false);
    setPaymentAmountStr('');
    setPaymentDate(getTodayIsoDate());
    setDebtNote(job.ghi_chu_no || '');
    setErrorMsg('');
    setIsSaving(false);
  }, [isOpen, job]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen || !job) return null;

  const currentProgress = getEffectiveProgress(job);
  const debt = getJobDebtInfo(job);
  const fullVat8 = includeVat8 ? Math.round(debt.remainingDebt * 0.08) : 0;
  const fullTotalCash = debt.remainingDebt + fullVat8;

  const enteredPartial = Math.max(0, parseFee(paymentAmountStr));
  const addedPartial =
    includeVat8 && enteredPartial > 0
      ? debt.remainingDebt > 0 && Math.abs(enteredPartial - fullTotalCash) <= 1
        ? debt.remainingDebt
        : Math.round(enteredPartial / 1.08)
      : enteredPartial;
  const partialVat8 =
    includeVat8 && enteredPartial > 0 ? Math.max(0, enteredPartial - addedPartial) : 0;
  const partialMatchesVat8WhenOff =
    !includeVat8 &&
    mode === 'partial' &&
    debt.remainingDebt > 0 &&
    enteredPartial > debt.remainingDebt &&
    Math.abs(Math.round(debt.remainingDebt * 1.08) - enteredPartial) <= 10;

  const previewPaid =
    mode === 'full'
      ? debt.totalFee
      : Math.min(debt.totalFee, debt.paidAmount + addedPartial);
  const previewRemaining = Math.max(0, debt.totalFee - previewPaid);
  const partialCompletesDebt =
    mode === 'partial' && debt.totalFee > 0 && previewRemaining === 0 && addedPartial > 0;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (mode === 'partial' && addedPartial > debt.remainingDebt && debt.totalFee > 0) {
      setErrorMsg(
        includeVat8
          ? `Tiền gốc sau tách VAT 8% (${formatFee(addedPartial)} đ) đang lớn hơn số còn nợ (${formatFee(debt.remainingDebt)} đ). Vui lòng kiểm tra lại hoặc chọn "Thu đủ công nợ".`
          : `Số tiền thu thêm (${formatFee(addedPartial)} đ) đang lớn hơn số còn nợ (${formatFee(debt.remainingDebt)} đ). Vui lòng kiểm tra lại hoặc chọn "Thu đủ công nợ".`
      );
      return;
    }

    const willSettle = mode === 'full' || partialCompletesDebt;
    const nextPaid = willSettle ? debt.totalFee : debt.paidAmount + addedPartial;
    const addedAmount = willSettle
      ? Math.max(0, debt.totalFee - debt.paidAmount)
      : addedPartial;
    const appliedVat =
      includeVat8
        ? mode === 'full'
          ? fullVat8
          : partialVat8
        : 0;
    const appliedCash =
      includeVat8
        ? mode === 'full'
          ? fullTotalCash
          : enteredPartial
        : addedAmount;
    const vatSuffix =
      includeVat8 && appliedVat > 0
        ? `[Xuất HĐ +VAT 8%: ${formatFee(appliedVat)}đ · Thực thu: ${formatFee(appliedCash)}đ]`
        : '';
    const finalNote = [debtNote.trim(), vatSuffix].filter(Boolean).join(' · ').slice(0, 480);

    const partialProgress: JobProgress = isDebtProgress(currentProgress)
      ? currentProgress
      : 'Ghi công nợ';

    setIsSaving(true);
    try {
      await onSubmitPayment({
        da_thu: nextPaid,
        ngay_thu: paymentDate || getTodayIsoDate(),
        ghi_chu_no: finalNote,
        nextProgress: willSettle ? 'Hoàn thành' : partialProgress,
        addedAmount,
      });
      onClose();
    } catch {
      setErrorMsg('Không thể lưu giao dịch thu tiền. Vui lòng thử lại.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="debt-payment-modal-title"
    >
      <div className="w-full max-w-xl bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#FFF1F2] text-[#BE123C] flex items-center justify-center shrink-0">
              <Banknote className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="debt-payment-modal-title"
                className="text-base font-semibold text-[#0F172A]"
              >
                Thu tiền & Theo dõi công nợ
              </h3>
              <p className="text-xs text-[#64748B]">
                Ghi nhận thanh toán một phần hoặc tất toán hoàn tất món nợ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Đóng"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="overflow-y-auto p-6 space-y-5">
          {/* Job Identity Card */}
          <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-1.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-mono tabular-nums text-xs font-semibold text-[#1D4ED8]">
                MST: {job.mst}
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                    currentProgress === 'Đã trả KQ'
                      ? 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]'
                      : 'text-[#BE123C] bg-[#FFF1F2] border-[#FECDD3]'
                  }`}
                >
                  {currentProgress}
                </span>
                {job.loai_hs && (
                  <span className="text-[11px] font-medium text-[#475569] bg-white border border-[#E2E8F0] px-2 py-0.5 rounded">
                    {job.loai_hs}
                  </span>
                )}
              </div>
            </div>
            <div className="text-sm font-semibold text-[#0F172A]">{job.ten_cty}</div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B]">
              {job.ten_khach && (
                <span className="inline-flex items-center gap-1">
                  <User className="w-3.5 h-3.5 text-[#94A3B8]" />
                  {job.ten_khach}
                </span>
              )}
              {job.fone && (
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Phone className="w-3.5 h-3.5 text-[#94A3B8]" />
                  {job.fone}
                </span>
              )}
              {job.ngay_thu && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[#94A3B8]" />
                  Thu gần nhất: {formatDateDisplay(job.ngay_thu)}
                </span>
              )}
            </div>
          </div>

          {/* 3-Column Financial Summary */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 bg-white border border-[#E2E8F0] rounded-lg">
              <div className="text-[11px] font-medium text-[#64748B]">Tổng phí hồ sơ</div>
              <div className="mt-1 text-sm font-bold font-mono tabular-nums text-[#0F172A]">
                {formatFee(debt.totalFee)} đ
              </div>
            </div>
            <div className="p-3 bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg">
              <div className="text-[11px] font-medium text-[#15803D]">Đã thu trước đó</div>
              <div className="mt-1 text-sm font-bold font-mono tabular-nums text-[#16A34A]">
                {formatFee(debt.paidAmount)} đ
              </div>
            </div>
            <div className="p-3 bg-[#FFF1F2] border border-[#FECDD3] rounded-lg">
              <div className="text-[11px] font-medium text-[#BE123C]">Còn phải thu</div>
              <div className="mt-1 text-sm font-bold font-mono tabular-nums text-[#DC2626]">
                {formatFee(debt.remainingDebt)} đ
              </div>
            </div>
          </div>

          {/* VAT 8% Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
            <span className="text-xs font-medium text-[#334155]">
              Thuế GTGT hóa đơn
            </span>
            <div className="inline-flex items-center p-0.5 bg-[#E2E8F0]/70 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setIncludeVat8(false);
                  setErrorMsg('');
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  !includeVat8
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Không thuế (0%)
              </button>
              <button
                type="button"
                onClick={() => {
                  setIncludeVat8(true);
                  setErrorMsg('');
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  includeVat8
                    ? 'bg-[#1D4ED8] text-white shadow-xs font-semibold'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                + Thuế GTGT 8%
              </button>
            </div>
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-[#F1F5F9] rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode('full');
                setErrorMsg('');
              }}
              className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors ${
                mode === 'full'
                  ? 'bg-white text-[#16A34A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Thu đủ công nợ ({formatFee(includeVat8 ? fullTotalCash : debt.remainingDebt)} đ)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('partial');
                setErrorMsg('');
              }}
              className={`px-3 py-2 text-xs font-semibold rounded-md transition-colors ${
                mode === 'partial'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Thu một phần / Hẹn trả
            </button>
          </div>

          {errorMsg && (
            <div className="px-3.5 py-2.5 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {errorMsg}
            </div>
          )}

          {/* Partial payment input */}
          {mode === 'partial' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-[#334155]">
                  {includeVat8
                    ? 'Tổng tiền khách trả gồm 8% VAT (VNĐ)'
                    : 'Số tiền khách trả lần này (VNĐ)'}
                </label>
                {debt.remainingDebt > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const baseHalf = Math.round(debt.remainingDebt / 2);
                        const val = includeVat8 ? Math.round(baseHalf * 1.08) : baseHalf;
                        setPaymentAmountStr(formatFee(val));
                      }}
                      className="px-2 py-0.5 text-[11px] font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded transition-colors"
                    >
                      50% (
                      {formatFee(
                        includeVat8
                          ? Math.round(Math.round(debt.remainingDebt / 2) * 1.08)
                          : Math.round(debt.remainingDebt / 2)
                      )}
                      )
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPaymentAmountStr(
                          formatFee(includeVat8 ? fullTotalCash : debt.remainingDebt)
                        )
                      }
                      className="px-2 py-0.5 text-[11px] font-medium text-[#16A34A] bg-[#F0FDF4] hover:bg-[#DCFCE7] rounded transition-colors"
                    >
                      {includeVat8 ? 'Thu hết (+8% VAT)' : 'Thu hết'}
                    </button>
                  </div>
                )}
              </div>
              <div className="relative">
                <input
                  type="text"
                  value={paymentAmountStr}
                  onChange={(e) => setPaymentAmountStr(formatFeeInput(e.target.value))}
                  placeholder={
                    includeVat8
                      ? 'Nhập tổng tiền thực thu đã gồm 8% VAT...'
                      : 'Nhập số tiền vừa thu (để trống nếu chỉ cập nhật ghi chú hẹn trả)'
                  }
                  className="w-full pl-3 pr-12 py-2 text-[13px] text-right font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#64748B] pointer-events-none">
                  VNĐ
                </span>
              </div>

              {includeVat8 && enteredPartial > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-[#1E3A8A] font-mono tabular-nums">
                  <span>
                    Gạch sổ (chưa VAT): <strong>{formatFee(addedPartial)} đ</strong>
                  </span>
                  <span>
                    Thuế GTGT 8%: <strong>{formatFee(partialVat8)} đ</strong>
                  </span>
                </div>
              )}

              {partialMatchesVat8WhenOff && (
                <div className="flex items-center justify-between gap-2 text-xs px-3 py-2 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-[#1E3A8A]">
                  <span>
                    Số tiền khớp đúng công nợ +8% VAT ({formatFee(debt.remainingDebt)} +{' '}
                    {formatFee(enteredPartial - debt.remainingDebt)} đ).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeVat8(true);
                      setErrorMsg('');
                    }}
                    className="font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                  >
                    Bật +8% VAT
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between text-xs px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                <span className="text-[#475569]">
                  Sau khi lưu · Tổng đã thu:{' '}
                  <strong className="font-mono tabular-nums text-[#16A34A]">
                    {formatFee(previewPaid)} đ
                  </strong>
                </span>
                <span className="text-[#475569]">
                  Còn nợ:{' '}
                  <strong
                    className={`font-mono tabular-nums ${
                      previewRemaining > 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'
                    }`}
                  >
                    {formatFee(previewRemaining)} đ
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Settled target status (when full or partial completes debt) */}
          {(mode === 'full' || partialCompletesDebt) && (
            <div className="p-3.5 bg-[#F0FDF4] border border-[#BBF7D0] rounded-lg space-y-1">
              <div className="flex items-start gap-2 text-xs font-semibold text-[#15803D]">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Món nợ sẽ được tất toán đủ {formatFee(debt.totalFee)} đ, chuyển tiến độ
                  sang <strong>Hoàn thành (đã thu tiền)</strong> và tự động rời khỏi danh
                  sách công nợ tồn đọng.
                </span>
              </div>
              {includeVat8 && (mode === 'full' ? fullVat8 : partialVat8) > 0 && (
                <div className="pl-6 text-[11.5px] font-mono tabular-nums text-[#166534]">
                  Thực thu gồm VAT 8%:{' '}
                  <strong>
                    {formatFee(mode === 'full' ? fullTotalCash : enteredPartial)} đ
                  </strong>{' '}
                  (Gốc gạch sổ {formatFee(mode === 'full' ? debt.remainingDebt : addedPartial)} đ +
                  VAT 8% {formatFee(mode === 'full' ? fullVat8 : partialVat8)} đ)
                </div>
              )}
            </div>
          )}

          {/* Payment Date & Debt Follow-up Note */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
            <div className="sm:col-span-5">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Ngày thu tiền
              </label>
              <input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="sm:col-span-7">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                <span className="inline-flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-[#64748B]" />
                  Ghi chú công nợ / Lịch hẹn trả
                </span>
              </label>
              <input
                type="text"
                value={debtNote}
                onChange={(e) => setDebtNote(e.target.value)}
                placeholder="VD: Đã CK ACB, hẹn cuối tháng trả nốt..."
                maxLength={500}
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="pt-4 border-t border-[#E2E8F0] flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg transition-colors disabled:opacity-60 ${
                mode === 'full' || partialCompletesDebt
                  ? 'bg-[#16A34A] hover:bg-[#15803D]'
                  : 'bg-[#1D4ED8] hover:bg-[#1E40AF]'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isSaving
                ? 'Đang lưu...'
                : mode === 'full' || partialCompletesDebt
                ? 'Xác nhận thu đủ & tất toán'
                : 'Lưu cập nhật công nợ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
