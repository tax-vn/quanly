import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Search,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  DebtExcelParseResult,
  DebtImportMode,
  ParsedDebtCompanySummary,
} from '../utils/accountingHelpers';
import { formatDateDisplay, formatFee, removeVietnameseTones } from '../utils/formatters';

interface AccountingDebtImportModalProps {
  isOpen: boolean;
  result: DebtExcelParseResult | null;
  onClose: () => void;
  onConfirm: (options: {
    selectedCompanies: ParsedDebtCompanySummary[];
    allExcelCompanies: ParsedDebtCompanySummary[];
    importMode: DebtImportMode;
    consolidatedLabel: string;
    autoCreateMissingClients: boolean;
    settlePaidImportedDebts: boolean;
    onProgress?: (label: string) => void;
  }) => Promise<void>;
}

export const AccountingDebtImportModal: React.FC<AccountingDebtImportModalProps> = ({
  isOpen,
  result,
  onClose,
  onConfirm,
}) => {
  const [importMode, setImportMode] = useState<DebtImportMode>('fifo_detail');
  const [consolidatedLabel, setConsolidatedLabel] = useState('Công nợ hiện có (Excel)');
  const [autoCreateMissingClients, setAutoCreateMissingClients] = useState(true);
  const [settlePaidImportedDebts, setSettlePaidImportedDebts] = useState(true);
  const [showZeroOrNegative, setShowZeroOrNegative] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedMsts, setSelectedMsts] = useState<Record<string, boolean>>({});
  const [expandedMsts, setExpandedMsts] = useState<Record<string, boolean>>({});
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (!result) return;
    setImportMode(result.detectedFormat === 'summary' ? 'summary_rows' : 'fifo_detail');
    setConsolidatedLabel('Công nợ hiện có (Excel)');
    setAutoCreateMissingClients(true);
    setSettlePaidImportedDebts(true);
    setShowZeroOrNegative(false);
    setSearchTerm('');
    setImportError(null);
    setImportProgress('');
    const initSel: Record<string, boolean> = {};
    result.companies.forEach((c) => {
      if (c.netBalance !== 0) {
        initSel[c.normalizedMst] = true;
      }
    });
    setSelectedMsts(initSel);
    setExpandedMsts({});
  }, [result]);

  const visibleCompanies = useMemo(() => {
    if (!result) return [];
    const q = removeVietnameseTones(searchTerm.trim().toLowerCase());
    return result.companies.filter((c) => {
      if (!showZeroOrNegative && c.netBalance === 0) return false;
      if (q) {
        const hay = removeVietnameseTones(
          `${c.mst} ${c.ten_cty} ${c.ten_khach} ${c.sdt}`.toLowerCase()
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [result, showZeroOrNegative, searchTerm]);

  const effectiveSummary = useMemo(() => {
    if (!result) {
      return {
        selectedCompanies: [] as ParsedDebtCompanySummary[],
        itemCount: 0,
        totalDebt: 0,
        totalAdvance: 0,
        newClientsCount: 0,
        skippedUnmatchedCount: 0,
      };
    }

    const chosen: ParsedDebtCompanySummary[] = [];
    let itemCount = 0;
    let totalDebt = 0;
    let totalAdvance = 0;
    let newClientsCount = 0;
    let skippedUnmatchedCount = 0;

    for (const c of result.companies) {
      if (c.netBalance === 0) continue;
      if (!selectedMsts[c.normalizedMst]) continue;
      if (!c.existingClient && !autoCreateMissingClients) {
        skippedUnmatchedCount += 1;
        continue;
      }
      chosen.push(c);
      if (!c.existingClient) newClientsCount += 1;

      const items =
        importMode === 'consolidated'
          ? c.consolidatedItem
            ? [c.consolidatedItem]
            : []
          : importMode === 'summary_rows'
          ? c.summaryItems.filter((it) => it.con_no !== 0)
          : c.fifoUnpaidItems;

      itemCount += items.length;
      for (const it of items) {
        if (it.con_no > 0) totalDebt += it.con_no;
        else if (it.con_no < 0) totalAdvance += Math.abs(it.con_no);
      }
    }

    return {
      selectedCompanies: chosen,
      itemCount,
      totalDebt,
      totalAdvance,
      newClientsCount,
      skippedUnmatchedCount,
    };
  }, [result, selectedMsts, autoCreateMissingClients, importMode]);

  if (!isOpen || !result) return null;

  const nonZeroCompanies = result.companies.filter((c) => c.netBalance !== 0);
  const allNonZeroChecked =
    nonZeroCompanies.length > 0 &&
    nonZeroCompanies.every((c) => selectedMsts[c.normalizedMst]);

  const toggleAllNonZero = () => {
    const next: Record<string, boolean> = {};
    if (!allNonZeroChecked) {
      nonZeroCompanies.forEach((c) => {
        next[c.normalizedMst] = true;
      });
    }
    setSelectedMsts(next);
  };

  const handleSubmit = async () => {
    if (effectiveSummary.selectedCompanies.length === 0 && !settlePaidImportedDebts) return;
    setIsImporting(true);
    setImportError(null);
    setImportProgress('Đang chuẩn bị dữ liệu...');
    try {
      await onConfirm({
        selectedCompanies: effectiveSummary.selectedCompanies,
        allExcelCompanies: result.companies,
        importMode,
        consolidatedLabel: consolidatedLabel.trim() || 'Công nợ hiện có (Excel)',
        autoCreateMissingClients,
        settlePaidImportedDebts,
        onProgress: (label) => setImportProgress(label),
      });
      onClose();
    } catch (err) {
      setImportError(
        err instanceof Error && err.message
          ? err.message
          : 'Không thể lưu công nợ lên máy chủ. Vui lòng thử lại.'
      );
    } finally {
      setIsImporting(false);
      setImportProgress('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-[#0F172A]/45"
        onClick={() => !isImporting && onClose()}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-5xl max-h-[92vh] bg-white border border-[#E2E8F0] rounded-xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-[#0F172A] truncate">
                Xem trước cập nhật công nợ hiện có từ Excel
              </h2>
              <p className="text-xs text-[#64748B] truncate">
                Tệp: <span className="font-mono text-[#334155]">{result.filename}</span>
                {result.sheetName ? ` · Sheet "${result.sheetName}"` : ''}
                {' · '}
                <span className="font-medium text-[#1D4ED8]">
                  {result.detectedFormat === 'ledger'
                    ? 'Nhận diện: Sổ nhật ký công nợ (+/-)'
                    : 'Nhận diện: Bảng tổng hợp công nợ'}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* 4 Summary KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 bg-[#FFF1F2]/60 border border-[#FECDD3] rounded-lg">
              <div className="text-[11px] font-semibold text-[#BE123C]">
                Phải thu (Dư Nợ) sẽ cập nhật
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#DC2626]">
                {formatFee(effectiveSummary.totalDebt)} đ
              </div>
              <div className="text-[11px] text-[#64748B] tabular-nums">
                {effectiveSummary.selectedCompanies.length} DN · {effectiveSummary.itemCount} khoản
              </div>
            </div>

            <div className="p-3 bg-[#F0FDFA]/80 border border-[#99F6E4] rounded-lg">
              <div className="text-[11px] font-semibold text-[#0F766E]">
                Khách ứng trước (Dư âm)
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#0F766E]">
                {effectiveSummary.totalAdvance > 0
                  ? `-${formatFee(effectiveSummary.totalAdvance)} đ`
                  : '0 đ'}
              </div>
              <div className="text-[11px] text-[#64748B] tabular-nums">
                {result.overpaidCompaniesCount} DN ứng trước · {result.companies.length} MST
              </div>
            </div>

            <div className="p-3 bg-[#F0FDF4]/70 border border-[#BBF7D0] rounded-lg">
              <div className="text-[11px] font-medium text-[#15803D]">
                DN đã thanh toán đủ (= 0)
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#16A34A]">
                {result.settledCompaniesCount}
              </div>
              <div className="text-[11px] text-[#64748B] tabular-nums">
                {result.totalDataRows} dòng Excel · bỏ qua số dư 0
              </div>
            </div>

            <div className="p-3 bg-[#EFF6FF]/60 border border-[#BFDBFE] rounded-lg">
              <div className="text-[11px] font-medium text-[#1D4ED8]">
                MST chưa có trong KH Kế toán
              </div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#1D4ED8]">
                {result.missingClientsCount}
              </div>
              <div className="text-[11px] text-[#64748B]">
                {autoCreateMissingClients
                  ? 'Sẽ tự tạo hồ sơ KH mới'
                  : 'Đang bỏ qua MST chưa có'}
              </div>
            </div>
          </div>

          {/* Error Banner */}
          {importError && (
            <div className="p-3 bg-[#FFF1F2] border border-[#FECDD3] rounded-lg flex items-start gap-2 text-xs text-[#BE123C]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
              <div className="min-w-0">
                <div className="font-semibold">Lỗi khi lưu công nợ lên đám mây</div>
                <div className="mt-0.5 break-words">{importError}</div>
              </div>
            </div>
          )}

          {/* Warnings */}
          {result.warnings.length > 0 && (
            <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg space-y-1">
              {result.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-2 text-xs text-[#92400E]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D97706]" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Import Mode & Options */}
          <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-3">
            {result.detectedFormat === 'ledger' && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#0F172A]">
                  Cách chuyển đổi từ sổ phát sinh (+/-) sang bảng Công nợ Kế toán
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <label
                    className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                      importMode === 'fifo_detail'
                        ? 'bg-white border-[#1D4ED8]'
                        : 'bg-white/60 border-[#E2E8F0] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="debtImportMode"
                      checked={importMode === 'fifo_detail'}
                      onChange={() => setImportMode('fifo_detail')}
                      className="mt-0.5"
                    />
                    <div className="text-xs">
                      <div className="font-semibold text-[#0F172A]">
                        Chi tiết từng khoản chưa thu (Đối trừ FIFO) — Khuyên dùng
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5 leading-relaxed">
                        Tự động lấy các dòng thanh toán âm <span className="font-mono">(...)</span> trừ vào các khoản phí cũ nhất trước. Chỉ nhập những kỳ phí / hồ sơ còn chưa thu đủ, giữ nguyên nội dung từng khoản và khớp 100% số dư Excel.
                      </p>
                    </div>
                  </label>

                  <label
                    className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                      importMode === 'consolidated'
                        ? 'bg-white border-[#1D4ED8]'
                        : 'bg-white/60 border-[#E2E8F0] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="debtImportMode"
                      checked={importMode === 'consolidated'}
                      onChange={() => setImportMode('consolidated')}
                      className="mt-0.5"
                    />
                    <div className="text-xs flex-1">
                      <div className="font-semibold text-[#0F172A]">
                        Gộp 1 khoản số dư hiện có cho mỗi MST
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5 leading-relaxed">
                        Tạo hoặc cập nhật đúng 1 dòng công nợ tổng còn phải thu cho từng doanh nghiệp.
                      </p>
                      {importMode === 'consolidated' && (
                        <input
                          type="text"
                          value={consolidatedLabel}
                          onChange={(e) => setConsolidatedLabel(e.target.value)}
                          placeholder="VD: Công nợ tồn đến 10/2025"
                          maxLength={80}
                          className="mt-2 w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md focus:outline-none focus:border-[#1D4ED8]"
                        />
                      )}
                    </div>
                  </label>
                </div>
              </div>
            )}

            <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
              <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCreateMissingClients}
                  onChange={(e) => setAutoCreateMissingClients(e.target.checked)}
                />
                <span>
                  Tự động tạo khách hàng kế toán mới nếu MST chưa có trong danh bạ (
                  <strong className="font-mono">{result.missingClientsCount}</strong> MST)
                </span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settlePaidImportedDebts}
                  onChange={(e) => setSettlePaidImportedDebts(e.target.checked)}
                />
                <span>
                  Tự tất toán các khoản nhập từ Excel trước đó nếu hiện đã trả đủ
                </span>
              </label>
            </div>
          </div>

          {/* Search & Table Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Lọc MST, tên công ty..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </div>

            <div className="flex items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 text-[#475569] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showZeroOrNegative}
                  onChange={(e) => setShowZeroOrNegative(e.target.checked)}
                />
                <span>
                  Hiện cả DN đã hết nợ (= 0) ({result.settledCompaniesCount})
                </span>
              </label>

              {nonZeroCompanies.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAllNonZero}
                  className="text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap"
                >
                  {allNonZeroChecked ? 'Bỏ chọn tất cả' : 'Chọn tất cả DN có số dư'}
                </button>
              )}
            </div>
          </div>

          {/* Preview Table */}
          {visibleCompanies.length === 0 ? (
            <div className="py-10 px-4 border border-[#E2E8F0] rounded-lg text-center">
              <CheckCircle2 className="w-7 h-7 text-[#16A34A] mx-auto mb-2" />
              <p className="text-sm font-medium text-[#0F172A]">
                {result.companies.length === 0
                  ? 'Không đọc được dữ liệu công nợ nào từ file Excel'
                  : 'Không có doanh nghiệp nào còn số dư nợ phù hợp bộ lọc'}
              </p>
            </div>
          ) : (
            <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
              <div className="overflow-x-auto max-h-[340px]">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                      <th className="py-2 px-3 w-8" />
                      <th className="py-2 px-2 w-8" />
                      <th className="py-2 px-3 whitespace-nowrap">MST</th>
                      <th className="py-2 px-3">Doanh nghiệp / Liên hệ</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Tổng phát sinh (+)</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Đã TT / Giảm (-)</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Còn nợ</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Sẽ nhập</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {visibleCompanies.map((c) => {
                      const hasBalance = c.netBalance !== 0;
                      const isAdvance = c.netBalance < 0;
                      const isChecked = Boolean(selectedMsts[c.normalizedMst]);
                      const isExpanded = Boolean(expandedMsts[c.normalizedMst]);
                      const detailItems =
                        importMode === 'consolidated'
                          ? c.consolidatedItem
                            ? [c.consolidatedItem]
                            : []
                          : importMode === 'summary_rows'
                          ? c.summaryItems.filter((it) => it.con_no !== 0)
                          : c.fifoUnpaidItems;
                      const blockedByMissingClient =
                        hasBalance && !c.existingClient && !autoCreateMissingClients;

                      return (
                        <React.Fragment key={c.normalizedMst}>
                          <tr
                            className={`transition-colors ${
                              !hasBalance
                                ? 'bg-[#F8FAFC]/60 text-[#64748B]'
                                : blockedByMissingClient
                                ? 'bg-[#FFFBEB]/40'
                                : isAdvance
                                ? 'bg-[#F0FDFA]/45 hover:bg-[#CCFBF1]/30'
                                : 'hover:bg-[#F8FAFC]'
                            }`}
                          >
                            <td className="py-2.5 px-3 align-top">
                              {hasBalance && (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={blockedByMissingClient}
                                  onChange={() =>
                                    setSelectedMsts((prev) => ({
                                      ...prev,
                                      [c.normalizedMst]: !prev[c.normalizedMst],
                                    }))
                                  }
                                />
                              )}
                            </td>
                            <td className="py-2.5 px-1 align-top">
                              {detailItems.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedMsts((prev) => ({
                                      ...prev,
                                      [c.normalizedMst]: !prev[c.normalizedMst],
                                    }))
                                  }
                                  className="p-0.5 text-[#64748B] hover:text-[#0F172A]"
                                  title="Xem chi tiết các khoản sẽ nhập"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top whitespace-nowrap">
                              <div className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                                {c.mst}
                              </div>
                              {!c.existingClient && hasBalance && (
                                <div className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#0369A1] mt-0.5">
                                  <UserPlus className="w-3 h-3 shrink-0" />
                                  <span>{autoCreateMissingClients ? 'Tạo KH mới' : 'Chưa có KH'}</span>
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top max-w-[260px]">
                              <div className="font-semibold text-[#0F172A] truncate" title={c.ten_cty}>
                                {c.ten_cty}
                              </div>
                              {(c.ten_khach || c.sdt) && (
                                <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                                  {[c.ten_khach, c.sdt].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-[#334155] whitespace-nowrap">
                              {formatFee(c.totalCharges)}
                            </td>
                            <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-[#16A34A] whitespace-nowrap">
                              {formatFee(c.totalCredits)}
                            </td>
                            <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums font-bold whitespace-nowrap">
                              <span
                                className={
                                  c.netBalance > 0
                                    ? 'text-[#DC2626]'
                                    : c.netBalance === 0
                                    ? 'text-[#16A34A]'
                                    : 'text-[#0F766E]'
                                }
                              >
                                {c.netBalance < 0
                                  ? `-${formatFee(Math.abs(c.netBalance))}`
                                  : formatFee(c.netBalance)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 align-top text-right whitespace-nowrap text-[11px]">
                              {!hasBalance ? (
                                <span className="text-[#16A34A] font-medium">Đã hết nợ</span>
                              ) : blockedByMissingClient ? (
                                <span className="text-[#B45309] font-medium">Bỏ qua</span>
                              ) : isChecked ? (
                                <span
                                  className={`font-mono font-semibold tabular-nums ${
                                    isAdvance ? 'text-[#0F766E]' : 'text-[#1D4ED8]'
                                  }`}
                                >
                                  {isAdvance ? 'Ứng trước' : `${detailItems.length} khoản`}
                                </span>
                              ) : (
                                <span className="text-[#94A3B8]">Không chọn</span>
                              )}
                            </td>
                          </tr>

                          {isExpanded && detailItems.length > 0 && (
                            <tr className="bg-[#F8FAFC]/90">
                              <td colSpan={8} className="px-6 py-2.5">
                                <div className="text-[11px] font-semibold text-[#475569] mb-1.5">
                                  Chi tiết {detailItems.length} khoản sẽ cập nhật cho {c.ten_cty}:
                                </div>
                                <div className="space-y-1">
                                  {detailItems.map((it) => (
                                    <div
                                      key={it.periodKey}
                                      className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white border border-[#E2E8F0] rounded px-2.5 py-1.5"
                                    >
                                      <div className="min-w-0 flex-1">
                                        <span className="font-semibold text-[#0F172A]">
                                          {it.periodLabel}
                                        </span>
                                        {it.han_thu && (
                                          <span className="ml-2 font-mono text-[#64748B] tabular-nums">
                                            ({formatDateDisplay(it.han_thu)})
                                          </span>
                                        )}
                                        {it.ghi_chu && (
                                          <div className="text-[#64748B] truncate" title={it.ghi_chu}>
                                            {it.ghi_chu}
                                          </div>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                                        <span className="text-[#475569]">
                                          Phí: {formatFee(it.tong_phi)}
                                        </span>
                                        {it.da_thu > 0 && (
                                          <span className="text-[#16A34A]">
                                            {it.con_no < 0 ? 'Ứng trước' : 'Đã trừ'}: {formatFee(it.da_thu)}
                                          </span>
                                        )}
                                        <span
                                          className={`font-bold ${
                                            it.con_no < 0 ? 'text-[#0F766E]' : 'text-[#DC2626]'
                                          }`}
                                        >
                                          {it.con_no < 0
                                            ? `Dư âm: -${formatFee(Math.abs(it.con_no))} đ`
                                            : `Còn: ${formatFee(it.con_no)} đ`}
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-[#475569]">
            {effectiveSummary.skippedUnmatchedCount > 0 ? (
              <span className="text-[#B45309] font-medium">
                Đang bỏ qua {effectiveSummary.skippedUnmatchedCount} DN chưa có trong danh bạ KH Kế toán.
              </span>
            ) : (
              <span>
                Bấm vào mũi tên bên trái mỗi dòng để kiểm tra chi tiết từng khoản trước khi lưu.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isImporting}
              className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg whitespace-nowrap"
            >
              Hủy bỏ
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={
                isImporting ||
                (effectiveSummary.selectedCompanies.length === 0 && !settlePaidImportedDebts)
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isImporting
                  ? importProgress || 'Đang cập nhật lên đám mây...'
                  : `Cập nhật ${effectiveSummary.selectedCompanies.length} DN (${effectiveSummary.itemCount} khoản)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
