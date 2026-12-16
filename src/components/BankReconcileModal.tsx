import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  AccountingDebt,
  BankAllocationItem,
  BankTransaction,
  JobRecord,
} from '../types';
import {
  BankTransactionMatchSummary,
  formatBankDateTime,
  ReconcilableDebtCandidate,
} from '../utils/bankWebhookApi';
import { formatFee, removeVietnameseTones } from '../utils/formatters';

interface BankReconcileModalProps {
  isOpen: boolean;
  transaction: BankTransaction | null;
  matchSummary: BankTransactionMatchSummary | null;
  allCandidates: ReconcilableDebtCandidate[];
  onClose: () => void;
  onConfirmReconcile: (
    tx: BankTransaction,
    payload: {
      allocations: Array<{
        item: BankAllocationItem;
        accountingDebt?: AccountingDebt;
        job?: JobRecord;
        autoCompleteJobIfPaid: boolean;
      }>;
      reconciledNote: string;
      detectedMst: string;
      detectedCode: string;
    }
  ) => Promise<void>;
  onMarkIgnored: (tx: BankTransaction, note: string) => Promise<void>;
}

type CandidateScope = 'suggested' | 'accounting_debt' | 'job' | 'all';

function renderHighlightedText(text: string, tokens: string[]): React.ReactNode {
  const validTokens = tokens.filter((t) => t && t.trim().length >= 3);
  if (!text || validTokens.length === 0) return text || '—';
  const escaped = validTokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(re);
  return parts.map((part, idx) => {
    const isHit = validTokens.some((t) => t.toLowerCase() === part.toLowerCase());
    if (isHit) {
      return (
        <mark
          key={idx}
          className="bg-[#EFF6FF] text-[#1D4ED8] font-mono font-semibold px-1 rounded"
        >
          {part}
        </mark>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const BankReconcileModal: React.FC<BankReconcileModalProps> = ({
  isOpen,
  transaction,
  matchSummary,
  allCandidates,
  onClose,
  onConfirmReconcile,
  onMarkIgnored,
}) => {
  const [scope, setScope] = useState<CandidateScope>('suggested');
  const [search, setSearch] = useState('');
  const [showFullyPaid, setShowFullyPaid] = useState(false);
  const [selectedAmounts, setSelectedAmounts] = useState<Record<string, number>>({});
  const [includeVat8, setIncludeVat8] = useState(false);
  const [autoCompleteJob, setAutoCompleteJob] = useState(true);
  const [reconciledNote, setReconciledNote] = useState('');
  const [ignoreMode, setIgnoreMode] = useState(false);
  const [ignoreReason, setIgnoreReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isReadOnly = transaction?.status === 'matched';

  // Initialize pre-filled suggestions when modal opens for a pending transaction
  useEffect(() => {
    if (!isOpen || !transaction) return;
    setErrorMsg(null);
    setSearch('');
    setShowFullyPaid(false);
    setIgnoreMode(false);
    setIgnoreReason('');
    setReconciledNote(transaction.reconciledNote || '');
    setAutoCompleteJob(true);

    if (transaction.status === 'matched') {
      setSelectedAmounts({});
      setIncludeVat8(false);
      return;
    }

    const suggestions = matchSummary?.suggestions || [];
    const hasSuggestions = suggestions.length > 0;
    const autoVat8 = Boolean(matchSummary?.suggestedVat8);
    setIncludeVat8(autoVat8);
    setScope(hasSuggestions ? 'suggested' : 'all');

    const initialBudget = autoVat8
      ? Math.round(transaction.amount / 1.08)
      : transaction.amount;
    const initial: Record<string, number> = {};
    if (suggestions.length > 0) {
      const top = suggestions[0];
      if (top.matchKind === 'exact_mst_amount' || top.matchKind === 'code_match') {
        initial[top.candidate.key] = Math.min(initialBudget, top.candidate.remainingDebt);
      } else if (top.matchKind === 'mst_group_sum') {
        let budget = initialBudget;
        for (const s of suggestions) {
          if (s.matchKind !== 'mst_group_sum' || budget <= 0) continue;
          const alloc = Math.min(budget, s.candidate.remainingDebt);
          if (alloc > 0) {
            initial[s.candidate.key] = alloc;
            budget -= alloc;
          }
        }
      } else if (top.matchKind === 'mst_match') {
        // Greedily allocate across MST unpaid items up to transfer amount
        let budget = initialBudget;
        for (const s of suggestions) {
          if (s.matchKind !== 'mst_match' || budget <= 0) continue;
          const alloc = Math.min(budget, s.candidate.remainingDebt);
          if (alloc > 0) {
            initial[s.candidate.key] = alloc;
            budget -= alloc;
          }
        }
      }
    }
    setSelectedAmounts(initial);
  }, [isOpen, transaction, matchSummary]);

  const suggestionMap = useMemo(() => {
    const map = new Map<string, { score: number; reason: string }>();
    (matchSummary?.suggestions || []).forEach((s) => {
      map.set(s.candidate.key, { score: s.score, reason: s.reason });
    });
    return map;
  }, [matchSummary]);

  const candidateByKey = useMemo(() => {
    const map = new Map<string, ReconcilableDebtCandidate>();
    allCandidates.forEach((c) => map.set(c.key, c));
    return map;
  }, [allCandidates]);

  const visibleCandidates = useMemo(() => {
    const q = removeVietnameseTones(search.trim().toLowerCase());
    let list: ReconcilableDebtCandidate[];

    if (scope === 'suggested' && !q) {
      list = (matchSummary?.suggestions || []).map((s) => s.candidate);
    } else {
      list = allCandidates.filter((c) => {
        if (!showFullyPaid && c.remainingDebt <= 0 && !(c.key in selectedAmounts)) {
          return false;
        }
        if (scope === 'accounting_debt' && c.targetType !== 'accounting_debt') return false;
        if (scope === 'job' && c.targetType !== 'job') return false;
        if (q) {
          const hay = removeVietnameseTones(
            `${c.mst} ${c.ten_cty} ${c.ten_khach} ${c.label} ${c.reconciliationCode}`.toLowerCase()
          );
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    return [...list].sort((a, b) => {
      const aSel = a.key in selectedAmounts ? 1 : 0;
      const bSel = b.key in selectedAmounts ? 1 : 0;
      if (bSel !== aSel) return bSel - aSel;
      const aScore = suggestionMap.get(a.key)?.score || 0;
      const bScore = suggestionMap.get(b.key)?.score || 0;
      if (bScore !== aScore) return bScore - aScore;
      return b.remainingDebt - a.remainingDebt;
    });
  }, [allCandidates, matchSummary, scope, search, showFullyPaid, selectedAmounts, suggestionMap]);

  if (!isOpen || !transaction) return null;

  const selectedEntries = Object.entries(selectedAmounts)
    .map(([key, amount]) => ({
      key,
      amount: Math.max(0, Math.round(amount || 0)),
      candidate: candidateByKey.get(key),
    }))
    .filter(
      (entry): entry is { key: string; amount: number; candidate: ReconcilableDebtCandidate } =>
        Boolean(entry.candidate)
    );

  const totalAllocated = selectedEntries.reduce((s, e) => s + e.amount, 0);
  const rawVat8 = includeVat8 ? Math.round(totalAllocated * 0.08) : 0;
  // Snap ±1 đ rounding difference so VAT 8% matches bank transfer cleanly
  const vatAmount =
    includeVat8 &&
    totalAllocated > 0 &&
    Math.abs(transaction.amount - (totalAllocated + rawVat8)) <= 1
      ? Math.max(0, transaction.amount - totalAllocated)
      : rawVat8;
  const totalWithVat = totalAllocated + vatAmount;
  const unallocated = transaction.amount - totalWithVat;
  const canSnapVat8 =
    !includeVat8 &&
    totalAllocated > 0 &&
    unallocated > 0 &&
    Math.abs(Math.round(totalAllocated * 1.08) - transaction.amount) <= 10;
  const dt = formatBankDateTime(transaction.transactedAt);

  const toggleCandidate = (cand: ReconcilableDebtCandidate) => {
    setErrorMsg(null);
    setSelectedAmounts((prev) => {
      const next = { ...prev };
      if (cand.key in next) {
        delete next[cand.key];
        return next;
      }
      const currentSum = Object.values(prev).reduce((s, v) => s + Math.max(0, v || 0), 0);
      const remainingCash = includeVat8
        ? Math.max(0, transaction.amount - Math.round(currentSum * 1.08))
        : Math.max(0, transaction.amount - currentSum);
      const remainingBudget = includeVat8
        ? Math.round(remainingCash / 1.08)
        : remainingCash;
      const defaultAlloc =
        cand.remainingDebt > 0
          ? Math.min(cand.remainingDebt, remainingBudget || cand.remainingDebt)
          : remainingBudget;
      next[cand.key] = Math.max(0, defaultAlloc);
      return next;
    });
  };

  const updateCandidateAmount = (key: string, raw: string) => {
    setErrorMsg(null);
    const num = Math.max(0, Math.round(Number(raw.replace(/[^\d]/g, '')) || 0));
    setSelectedAmounts((prev) => ({
      ...prev,
      [key]: num,
    }));
  };

  const fillExactRemainingBudget = (cand: ReconcilableDebtCandidate) => {
    setErrorMsg(null);
    setSelectedAmounts((prev) => {
      const otherSum = Object.entries(prev).reduce(
        (s, [k, v]) => (k === cand.key ? s : s + Math.max(0, v || 0)),
        0
      );
      let budget: number;
      if (includeVat8) {
        const remainingCash = Math.max(0, transaction.amount - Math.round(otherSum * 1.08));
        budget = Math.round(remainingCash / 1.08);
        if (cand.remainingDebt > 0 && Math.abs(budget - cand.remainingDebt) <= 1) {
          budget = cand.remainingDebt;
        }
      } else {
        budget = Math.max(0, transaction.amount - otherSum);
      }
      return {
        ...prev,
        [cand.key]: budget,
      };
    });
  };

  const handleConfirm = async () => {
    if (selectedEntries.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất một khoản công nợ để đối soát.');
      return;
    }
    const positiveEntries = selectedEntries.filter((e) => e.amount > 0);
    if (positiveEntries.length === 0) {
      setErrorMsg('Số tiền phân bổ phải lớn hơn 0.');
      return;
    }
    if (totalWithVat > transaction.amount) {
      setErrorMsg(
        includeVat8
          ? `Tổng gạch sổ + VAT 8% (${formatFee(totalWithVat)} đ) đang vượt quá số tiền giao dịch (${formatFee(transaction.amount)} đ).`
          : `Tổng phân bổ (${formatFee(totalAllocated)} đ) đang vượt quá số tiền giao dịch (${formatFee(transaction.amount)} đ).`
      );
      return;
    }

    const userNote = reconciledNote.trim();
    const vatSuffix =
      includeVat8 && vatAmount > 0
        ? `[Xuất HĐ +VAT 8%: ${formatFee(vatAmount)}đ · Gốc gạch sổ: ${formatFee(totalAllocated)}đ · Thực nhận: ${formatFee(totalWithVat)}đ]`
        : '';
    const finalNote = [userNote, vatSuffix].filter(Boolean).join(' · ').slice(0, 480);

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await onConfirmReconcile(transaction, {
        allocations: positiveEntries.map((e) => ({
          item: {
            targetType: e.candidate.targetType,
            targetId: e.candidate.targetId,
            mst: e.candidate.mst,
            ten_cty: e.candidate.ten_cty,
            label: e.candidate.label,
            allocatedAmount: e.amount,
          },
          accountingDebt: e.candidate.accountingDebt,
          job: e.candidate.job,
          autoCompleteJobIfPaid: autoCompleteJob,
        })),
        reconciledNote: finalNote,
        detectedMst: matchSummary?.detectedMst || positiveEntries[0].candidate.mst,
        detectedCode: matchSummary?.detectedCode || transaction.detectedCode,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể xác nhận gạch nợ lúc này.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmIgnore = async () => {
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      await onMarkIgnored(
        transaction,
        ignoreReason.trim() || 'Không phải thanh toán công nợ khách hàng'
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <div
        className="fixed inset-0 bg-[#0F172A]/45"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isReadOnly ? 'Chi tiết đối soát giao dịch' : 'Đối soát và gạch công nợ'}
        className="relative z-10 w-full max-w-4xl max-h-[90vh] bg-white rounded-xl border border-[#E2E8F0] shadow-xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#0F172A]">
              {isReadOnly
                ? 'Chi tiết giao dịch đã đối soát'
                : 'Đối soát giao dịch & Xác nhận gạch nợ'}
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#64748B]">
              <span className="font-mono tabular-nums">
                {dt.date} {dt.time}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{transaction.transactionId}</span>
              {transaction.accountNumber && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">TK {transaction.accountNumber}</span>
                </>
              )}
              {transaction.isTest && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#D97706] font-medium">Giao dịch thử nghiệm</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="p-2 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Bank Transfer Summary Strip */}
        <div className="px-5 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-[#64748B]">
              Nội dung chuyển khoản ngân hàng
            </div>
            <div className="text-[13px] text-[#0F172A] leading-relaxed break-words">
              {renderHighlightedText(transaction.content, [
                matchSummary?.detectedMst || transaction.detectedMst,
                matchSummary?.detectedCode || transaction.detectedCode,
                transaction.reference,
              ])}
            </div>
            {(matchSummary?.detectedMst || transaction.detectedMst || matchSummary?.matchedCompanyName) && (
              <div className="text-xs text-[#475569] flex flex-wrap items-center gap-x-2">
                {(matchSummary?.detectedMst || transaction.detectedMst) && (
                  <span>
                    MST quét được:{' '}
                    <strong className="font-mono text-[#1D4ED8]">
                      {matchSummary?.detectedMst || transaction.detectedMst}
                    </strong>
                  </span>
                )}
                {matchSummary?.matchedCompanyName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#0F172A]">
                      {matchSummary.matchedCompanyName}
                    </span>
                  </>
                )}
                {matchSummary?.detectedCode && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[#334155]">
                      Mã {matchSummary.detectedCode}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="sm:text-right shrink-0">
            <div className="text-[11px] font-semibold text-[#64748B]">Số tiền nhận</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#16A34A]">
              +{formatFee(transaction.amount)} đ
            </div>
          </div>
        </div>

        {/* Body */}
        {isReadOnly ? (
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0] text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#16A34A]">
                <CheckCircle2 className="w-4 h-4" />
                <span>Đã xác nhận gạch công nợ</span>
              </span>
              <span className="text-[#64748B]">
                Người đối soát: <strong className="text-[#0F172A]">{transaction.reconciledByName || transaction.reconciledByEmail}</strong>
                {transaction.reconciledAtIso && (
                  <> · {formatBankDateTime(transaction.reconciledAtIso).date} {formatBankDateTime(transaction.reconciledAtIso).time}</>
                )}
              </span>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#334155]">
                Danh sách khoản công nợ đã phân bổ ({transaction.allocations.length})
              </div>
              <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Phân loại</th>
                      <th className="text-left px-3 py-2 font-semibold">MST &amp; Công ty</th>
                      <th className="text-left px-3 py-2 font-semibold">Khoản mục</th>
                      <th className="text-right px-3 py-2 font-semibold">Đã gạch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {transaction.allocations.map((al, i) => (
                      <tr key={`${al.targetId}-${i}`}>
                        <td className="px-3 py-2.5 whitespace-nowrap text-[#475569]">
                          {al.targetType === 'accounting_debt'
                            ? 'Công nợ Kế toán'
                            : 'Công nợ Hồ sơ'}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-mono font-medium text-[#0F172A]">{al.mst}</div>
                          <div className="text-[#64748B] truncate max-w-[260px]">
                            {al.ten_cty}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-[#0F172A]">{al.label}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#16A34A] whitespace-nowrap">
                          {formatFee(al.allocatedAmount)} đ
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {transaction.reconciledNote && (
              <div className="text-xs text-[#475569]">
                <span className="font-semibold text-[#334155]">Ghi chú đối soát:</span>{' '}
                {transaction.reconciledNote}
              </div>
            )}
          </div>
        ) : ignoreMode ? (
          <div className="flex-1 overflow-y-auto px-5 py-6 space-y-4">
            <div className="flex items-start gap-3">
              <Ban className="w-5 h-5 text-[#64748B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Đánh dấu giao dịch không phải công nợ (Bỏ qua)
                </h3>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Giao dịch này sẽ không cộng vào công nợ khách hàng và được chuyển sang mục Đã bỏ qua (bạn vẫn có thể khôi phục lại bất cứ lúc nào).
                </p>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#334155]">
                Lý do bỏ qua
              </label>
              <input
                type="text"
                value={ignoreReason}
                onChange={(e) => setIgnoreReason(e.target.value)}
                placeholder="Ví dụ: Tiền lãi ngân hàng, chuyển khoản nội bộ, hoàn tiền..."
                className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            {errorMsg && (
              <div className="text-xs text-[#DC2626] flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Filter & Search Bar */}
            <div className="px-5 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
                {(
                  [
                    {
                      key: 'suggested',
                      label: `Gợi ý (${matchSummary?.suggestions.length || 0})`,
                    },
                    { key: 'accounting_debt', label: 'Công nợ KT' },
                    { key: 'job', label: 'Hồ sơ / CV' },
                    { key: 'all', label: 'Tất cả' },
                  ] as Array<{ key: CandidateScope; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setScope(tab.key)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      scope === tab.key
                        ? 'bg-white text-[#1D4ED8] shadow-xs font-semibold'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-sm">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      if (scope === 'suggested' && e.target.value.trim()) {
                        setScope('all');
                      }
                    }}
                    placeholder="Tìm MST, tên công ty, kỳ thu..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#475569] whitespace-nowrap cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showFullyPaid}
                    onChange={(e) => setShowFullyPaid(e.target.checked)}
                    className="rounded border-[#CBD5E1] text-[#1D4ED8]"
                  />
                  <span>Hiện đã thu đủ</span>
                </label>
              </div>
            </div>

            {/* Candidate Debt Table */}
            <div className="flex-1 min-h-0 overflow-y-auto">
              {visibleCandidates.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-2">
                  <p className="text-sm font-medium text-[#334155]">
                    {scope === 'suggested'
                      ? 'Không có gợi ý tự động cho nội dung chuyển khoản này'
                      : 'Không tìm thấy khoản công nợ phù hợp'}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Bạn có thể chuyển sang tab <strong>Tất cả</strong> hoặc nhập MST / tên công ty vào ô tìm kiếm để chọn thủ công.
                  </p>
                  {scope === 'suggested' && (
                    <button
                      type="button"
                      onClick={() => setScope('all')}
                      className="mt-2 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg"
                    >
                      Xem toàn bộ công nợ đang mở
                    </button>
                  )}
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                    <tr>
                      <th className="w-9 px-3 py-2 text-center">Chọn</th>
                      <th className="px-3 py-2 text-left font-semibold">Khách hàng &amp; MST</th>
                      <th className="px-3 py-2 text-left font-semibold">Khoản nợ</th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                        Còn nợ
                      </th>
                      <th className="px-3 py-2 text-right font-semibold whitespace-nowrap w-44">
                        Phân bổ gạch nợ (đ)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {visibleCandidates.slice(0, 80).map((cand) => {
                      const isSelected = cand.key in selectedAmounts;
                      const allocVal = selectedAmounts[cand.key] ?? 0;
                      const sug = suggestionMap.get(cand.key);
                      return (
                        <tr
                          key={cand.key}
                          className={`transition-colors ${
                            isSelected ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <td className="px-3 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleCandidate(cand)}
                              aria-label={`Chọn ${cand.ten_cty} ${cand.label}`}
                              className="w-4 h-4 rounded border-[#CBD5E1] text-[#1D4ED8] cursor-pointer"
                            />
                          </td>
                          <td
                            className="px-3 py-2.5 cursor-pointer"
                            onClick={() => toggleCandidate(cand)}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-[#0F172A]">
                                {cand.mst}
                              </span>
                              <span className="text-[#CBD5E1]">·</span>
                              <span className="text-[11px] text-[#64748B]">
                                {cand.targetType === 'accounting_debt'
                                  ? 'Kế toán'
                                  : 'Hồ sơ'}
                              </span>
                            </div>
                            <div className="text-[#334155] font-medium truncate max-w-[260px]">
                              {cand.ten_cty}
                            </div>
                            {sug && (
                              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[#1D4ED8] font-medium">
                                <Sparkles className="w-3 h-3 shrink-0" />
                                <span>{sug.reason}</span>
                              </div>
                            )}
                          </td>
                          <td
                            className="px-3 py-2.5 cursor-pointer"
                            onClick={() => toggleCandidate(cand)}
                          >
                            <div className="text-[#0F172A] font-medium">{cand.label}</div>
                            <div className="text-[11px] text-[#64748B] font-mono tabular-nums">
                              Tổng phí {formatFee(cand.totalFee)} · Đã thu{' '}
                              {formatFee(cand.paidAmount)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap text-[#DC2626]">
                            {formatFee(cand.remainingDebt)} đ
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {isSelected ? (
                              <div className="flex flex-col items-end gap-1">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={allocVal > 0 ? String(allocVal) : ''}
                                  onChange={(e) =>
                                    updateCandidateAmount(cand.key, e.target.value)
                                  }
                                  className="w-36 px-2.5 py-1.5 text-right text-xs font-mono tabular-nums font-semibold bg-white border border-[#1D4ED8] rounded-md text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20"
                                />
                                {unallocated > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => fillExactRemainingBudget(cand)}
                                    className="text-[11px] text-[#1D4ED8] hover:underline"
                                  >
                                    Điền hết phần dư
                                  </button>
                                )}
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleCandidate(cand)}
                                className="text-xs font-medium text-[#1D4ED8] hover:underline"
                              >
                                + Chọn gạch nợ
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Bottom Note & Tally Section */}
            <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] space-y-2.5 shrink-0">
              {/* VAT 8% Toggle & Smart Detection Hint */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 border-b border-[#E2E8F0]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[#334155]">Thuế GTGT hóa đơn:</span>
                  <div className="inline-flex items-center p-0.5 bg-[#E2E8F0]/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeVat8(false);
                        setErrorMsg(null);
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                        !includeVat8
                          ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Không cộng thuế (0%)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeVat8(true);
                        setErrorMsg(null);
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

                {canSnapVat8 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIncludeVat8(true);
                      setErrorMsg(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Khớp đúng khi +8% VAT (+{formatFee(Math.round(totalAllocated * 0.08))} đ) · Áp dụng
                    </span>
                  </button>
                ) : includeVat8 ? (
                  <span className="text-[11.5px] text-[#475569]">
                    Gạch sổ theo tiền gốc chưa thuế; phần 8% VAT được khấu trừ vào tiền chuyển khoản.
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={reconciledNote}
                  onChange={(e) => setReconciledNote(e.target.value)}
                  placeholder="Ghi chú đối soát (tùy chọn)..."
                  className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-[#334155] cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={autoCompleteJob}
                    onChange={(e) => setAutoCompleteJob(e.target.checked)}
                    className="rounded border-[#CBD5E1] text-[#1D4ED8]"
                  />
                  <span>Tự chuyển Hồ sơ sang Hoàn thành khi thu đủ</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
                  <span className="text-[#475569]">
                    Đã chọn: <strong className="text-[#0F172A]">{selectedEntries.length}</strong> khoản
                  </span>
                  <span className="text-[#475569]">
                    {includeVat8 ? 'Gạch sổ (chưa VAT):' : 'Tổng phân bổ:'}{' '}
                    <strong
                      className={
                        !includeVat8 && totalAllocated > transaction.amount
                          ? 'text-[#DC2626]'
                          : 'text-[#1D4ED8]'
                      }
                    >
                      {formatFee(totalAllocated)} đ
                    </strong>
                  </span>
                  {includeVat8 && (
                    <>
                      <span className="text-[#475569]">
                        Thuế GTGT 8%:{' '}
                        <strong className="text-[#0F766E]">
                          +{formatFee(vatAmount)} đ
                        </strong>
                      </span>
                      <span className="text-[#475569]">
                        Tổng gồm VAT:{' '}
                        <strong
                          className={
                            totalWithVat > transaction.amount
                              ? 'text-[#DC2626]'
                              : 'text-[#0F172A]'
                          }
                        >
                          {formatFee(totalWithVat)} đ
                        </strong>
                      </span>
                    </>
                  )}
                  <span className="text-[#475569]">
                    {unallocated >= 0 ? 'Chưa phân bổ:' : 'Vượt mức:'}{' '}
                    <strong
                      className={
                        unallocated === 0
                          ? 'text-[#16A34A]'
                          : unallocated > 0
                          ? 'text-[#D97706]'
                          : 'text-[#DC2626]'
                      }
                    >
                      {formatFee(Math.abs(unallocated))} đ
                    </strong>
                  </span>
                </div>

                {errorMsg && (
                  <span className="text-xs text-[#DC2626] font-medium flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{errorMsg}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          {isReadOnly ? (
            <div className="ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-[#0F172A] bg-[#F1F5F9] hover:bg-[#E2E8F0] rounded-lg"
              >
                Đóng
              </button>
            </div>
          ) : ignoreMode ? (
            <>
              <button
                type="button"
                onClick={() => setIgnoreMode(false)}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] hover:text-[#0F172A]"
              >
                ← Quay lại đối soát
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleConfirmIgnore}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#475569] hover:bg-[#334155] rounded-lg disabled:opacity-60"
                >
                  {isSubmitting ? 'Đang lưu...' : 'Xác nhận bỏ qua'}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setIgnoreMode(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] rounded-lg transition-colors"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Không phải công nợ (Bỏ qua)</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={
                    isSubmitting ||
                    selectedEntries.length === 0 ||
                    totalAllocated <= 0 ||
                    totalWithVat > transaction.amount
                  }
                  onClick={handleConfirm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {isSubmitting
                      ? 'Đang gạch công nợ...'
                      : includeVat8
                      ? `Xác nhận gạch nợ (${formatFee(totalAllocated)} đ + VAT 8%)`
                      : `Xác nhận gạch nợ (${formatFee(totalAllocated)} đ)`}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
