import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FlaskConical,
  Landmark,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  AccountingClient,
  AccountingDebt,
  BankAllocationItem,
  BankTransaction,
  BankTransactionStatus,
  BankWebhookStatusInfo,
  JobRecord,
  MemberRole,
  NormalizedBankWebhookEvent,
} from '../types';
import {
  BankTransactionMatchSummary,
  buildReconcilableDebtCandidates,
  evaluateBankTransactionMatches,
  fetchBankWebhookStatus,
  formatBankDateTime,
} from '../utils/bankWebhookApi';
import { formatFee, removeVietnameseTones } from '../utils/formatters';
import { BankReconcileModal } from './BankReconcileModal';
import { BankWebhookConfigDrawer } from './BankWebhookConfigDrawer';

interface BankTransactionsViewProps {
  transactions: BankTransaction[];
  accountingClients: AccountingClient[];
  accountingDebts: AccountingDebt[];
  jobs: JobRecord[];
  userRole: MemberRole;
  webhookBridgeUrl: string;
  onSaveWebhookBridgeUrl: (bridgeUrl: string) => Promise<void>;
  isLoading: boolean;
  isSyncingInbox: boolean;
  onSyncInbox: (silent?: boolean) => Promise<number>;
  onEventsImported: (events: NormalizedBankWebhookEvent[]) => Promise<number>;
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
  onRestorePending: (tx: BankTransaction) => Promise<void>;
  onDeleteTransaction: (tx: BankTransaction) => Promise<void>;
  onNotify: (
    title: string,
    tone?: 'success' | 'error' | 'warning' | 'info',
    description?: string
  ) => void;
}

type StatusFilter = 'all' | BankTransactionStatus;

export const BankTransactionsView: React.FC<BankTransactionsViewProps> = ({
  transactions,
  accountingClients,
  accountingDebts,
  jobs,
  userRole,
  webhookBridgeUrl,
  onSaveWebhookBridgeUrl,
  isLoading,
  isSyncingInbox,
  onSyncInbox,
  onEventsImported,
  onConfirmReconcile,
  onMarkIgnored,
  onRestorePending,
  onDeleteTransaction,
  onNotify,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [showTestTxs, setShowTestTxs] = useState(true);

  const [configDrawerOpen, setConfigDrawerOpen] = useState(false);
  const [activeTxId, setActiveTxId] = useState<string | null>(null);
  const [webhookStatus, setWebhookStatus] = useState<BankWebhookStatusInfo | null>(null);

  useEffect(() => {
    let active = true;
    fetchBankWebhookStatus(webhookBridgeUrl)
      .then((info) => {
        if (active) setWebhookStatus(info);
      })
      .catch(() => {
        if (active) setWebhookStatus(null);
      });
    return () => {
      active = false;
    };
  }, [configDrawerOpen, transactions.length, webhookBridgeUrl]);

  const knownMsts = useMemo(() => {
    const set = new Set<string>();
    accountingClients.forEach((c) => {
      if (c.mst) set.add(c.mst);
    });
    accountingDebts.forEach((d) => {
      if (d.mst) set.add(d.mst);
    });
    jobs.forEach((j) => {
      if (j.mst) set.add(j.mst);
    });
    return set;
  }, [accountingClients, accountingDebts, jobs]);

  const allCandidates = useMemo(
    () => buildReconcilableDebtCandidates(accountingDebts, jobs),
    [accountingDebts, jobs]
  );

  const openDebtCandidates = useMemo(
    () => allCandidates.filter((c) => c.remainingDebt > 0),
    [allCandidates]
  );

  // Evaluate smart matches for pending transactions
  const matchMap = useMemo(() => {
    const map = new Map<string, BankTransactionMatchSummary>();
    transactions.forEach((tx) => {
      if (tx.status === 'pending') {
        map.set(
          tx.docId,
          evaluateBankTransactionMatches(tx, allCandidates, accountingClients, knownMsts)
        );
      }
    });
    return map;
  }, [transactions, allCandidates, accountingClients, knownMsts]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach((tx) => {
      const ymd = formatBankDateTime(tx.transactedAt).ymd;
      if (ymd.length >= 7) set.add(ymd.slice(0, 7));
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const testTxCount = useMemo(
    () => transactions.filter((t) => t.isTest).length,
    [transactions]
  );

  const filteredTransactions = useMemo(() => {
    const q = removeVietnameseTones(deferredSearch.trim().toLowerCase());
    return transactions.filter((tx) => {
      if (!showTestTxs && tx.isTest) return false;
      if (statusFilter !== 'all' && tx.status !== statusFilter) return false;
      if (monthFilter !== 'all') {
        const ym = formatBankDateTime(tx.transactedAt).ymd.slice(0, 7);
        if (ym !== monthFilter) return false;
      }
      if (q) {
        const match = matchMap.get(tx.docId);
        const allocText = tx.allocations
          .map((a) => `${a.mst} ${a.ten_cty} ${a.label}`)
          .join(' ');
        const hay = removeVietnameseTones(
          [
            tx.transactionId,
            tx.eventId,
            tx.content,
            tx.reference,
            tx.accountNumber,
            tx.detectedMst,
            tx.detectedCode,
            match?.detectedMst || '',
            match?.matchedCompanyName || '',
            allocText,
            tx.reconciledNote,
          ]
            .join(' ')
            .toLowerCase()
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, showTestTxs, statusFilter, monthFilter, deferredSearch, matchMap]);

  const kpi = useMemo(() => {
    let pendingCount = 0;
    let pendingAmount = 0;
    let matchedCount = 0;
    let matchedAmount = 0;
    let ignoredCount = 0;
    let totalAmount = 0;

    for (const tx of transactions) {
      if (!showTestTxs && tx.isTest) continue;
      totalAmount += tx.amount;
      if (tx.status === 'pending') {
        pendingCount += 1;
        pendingAmount += tx.amount;
      } else if (tx.status === 'matched') {
        matchedCount += 1;
        matchedAmount += tx.amount;
      } else {
        ignoredCount += 1;
      }
    }

    return {
      pendingCount,
      pendingAmount,
      matchedCount,
      matchedAmount,
      ignoredCount,
      totalCount: pendingCount + matchedCount + ignoredCount,
      totalAmount,
    };
  }, [transactions, showTestTxs]);

  const filteredTotals = useMemo(() => {
    let total = 0;
    let pending = 0;
    let matched = 0;
    for (const tx of filteredTransactions) {
      total += tx.amount;
      if (tx.status === 'pending') pending += tx.amount;
      else if (tx.status === 'matched') matched += tx.amount;
    }
    return { total, pending, matched };
  }, [filteredTransactions]);

  const activeTx = useMemo(
    () => (activeTxId ? transactions.find((t) => t.docId === activeTxId) || null : null),
    [activeTxId, transactions]
  );

  const handleExportExcel = async () => {
    if (filteredTransactions.length === 0) {
      onNotify('Không có giao dịch nào để xuất Excel', 'warning');
      return;
    }
    try {
      const XLSX = await import('xlsx');
      const rows = filteredTransactions.map((tx, idx) => {
        const dt = formatBankDateTime(tx.transactedAt);
        const match = matchMap.get(tx.docId);
        const statusText =
          tx.status === 'matched'
            ? 'Đã đối soát'
            : tx.status === 'ignored'
            ? 'Đã bỏ qua'
            : 'Chờ đối soát';
        const linkedStr =
          tx.allocations.length > 0
            ? tx.allocations
                .map((a) => `${a.mst} - ${a.label} (${formatFee(a.allocatedAmount)}đ)`)
                .join('; ')
            : match?.matchedCompanyName || '';
        return {
          STT: idx + 1,
          'Ngày GD': `${dt.date} ${dt.time}`,
          'Mã giao dịch': tx.transactionId,
          'Số tài khoản': tx.accountNumber || '',
          'Số tiền (VND)': tx.amount,
          'Nội dung chuyển khoản': tx.content,
          'MST nhận diện': tx.detectedMst || match?.detectedMst || '',
          'Trạng thái': statusText,
          'Công nợ đã đối soát / Gợi ý': linkedStr,
          'Người đối soát': tx.reconciledByName || tx.reconciledByEmail || '',
          'Ghi chú': tx.reconciledNote || '',
          'Nguồn': tx.isTest ? 'Thử nghiệm' : 'BankOpenAPI',
        };
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'GiaoDichNganHang');
      const today = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `GiaoDichNganHang_${today}.xlsx`);
      onNotify('Đã xuất file Excel Giao dịch Ngân hàng', 'success');
    } catch {
      onNotify('Không thể xuất file Excel lúc này', 'error');
    }
  };

  const hasFilters = Boolean(search || statusFilter !== 'all' || monthFilter !== 'all');

  return (
    <div className="min-h-[calc(100vh-4rem-12px)] lg:h-[calc(100vh-4rem-12px)] flex flex-col gap-3">
      {/* Top 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        <button
          type="button"
          onClick={() => setStatusFilter('pending')}
          className={`text-left p-3.5 rounded-xl bg-white border transition-colors ${
            statusFilter === 'pending'
              ? 'border-[#D97706] ring-1 ring-[#D97706]/25'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Chờ đối soát</span>
            <Clock className="w-3.5 h-3.5 text-[#D97706]" />
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#D97706]">
            {formatFee(kpi.pendingAmount)} đ
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#64748B] font-mono tabular-nums">
            {kpi.pendingCount} giao dịch cần kiểm tra
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('matched')}
          className={`text-left p-3.5 rounded-xl bg-white border transition-colors ${
            statusFilter === 'matched'
              ? 'border-[#16A34A] ring-1 ring-[#16A34A]/25'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Đã đối soát &amp; gạch nợ</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#16A34A]">
            {formatFee(kpi.matchedAmount)} đ
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#64748B] font-mono tabular-nums">
            {kpi.matchedCount} giao dịch đã khớp
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`text-left p-3.5 rounded-xl bg-white border transition-colors ${
            statusFilter === 'all'
              ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/25'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Tổng tiền vào (Webhook)</span>
            <Landmark className="w-3.5 h-3.5 text-[#1D4ED8]" />
          </div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-[#0F172A]">
            {formatFee(kpi.totalAmount)} đ
          </div>
          <div className="mt-0.5 text-[11.5px] text-[#64748B] font-mono tabular-nums">
            {kpi.totalCount} giao dịch · {kpi.ignoredCount} bỏ qua
          </div>
        </button>

        <button
          type="button"
          onClick={() => setConfigDrawerOpen(true)}
          className="text-left p-3.5 rounded-xl bg-white border border-[#E2E8F0] hover:border-[#1D4ED8] transition-colors"
        >
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Cổng Webhook BankOpenAPI</span>
            {webhookStatus?.configured ? (
              <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A]" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" />
            )}
          </div>
          <div
            className={`mt-1 text-sm font-semibold ${
              webhookStatus?.configured ? 'text-[#16A34A]' : 'text-[#D97706]'
            }`}
          >
            {webhookStatus?.configured
              ? 'Đã xác thực chữ ký'
              : 'Chờ cấu hình Secret'}
          </div>
          <div className="mt-1 text-[11.5px] text-[#1D4ED8] font-medium">
            Mở URL, hướng dẫn &amp; Test →
          </div>
        </button>
      </div>

      {/* Main Flush-Bottom Table Card */}
      <div className="flex-1 min-h-[380px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Status Tabs */}
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              {(
                [
                  { key: 'all', label: `Tất cả (${kpi.totalCount})` },
                  { key: 'pending', label: `Chờ đối soát (${kpi.pendingCount})` },
                  { key: 'matched', label: `Đã đối soát (${kpi.matchedCount})` },
                  { key: 'ignored', label: `Bỏ qua (${kpi.ignoredCount})` },
                ] as Array<{ key: StatusFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === tab.key
                      ? 'bg-white text-[#1D4ED8] shadow-xs font-semibold'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Search */}
            <div className="relative min-w-[220px] sm:w-64">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm nội dung CK, MST, mã GD..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </div>

            {/* Month Filter */}
            {availableMonths.length > 0 && (
              <select
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                aria-label="Lọc theo tháng"
                className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="all">Tất cả tháng</option>
                {availableMonths.map((ym) => {
                  const [y, m] = ym.split('-');
                  return (
                    <option key={ym} value={ym}>
                      Tháng {m}/{y}
                    </option>
                  );
                })}
              </select>
            )}

            {testTxCount > 0 && (
              <label className="inline-flex items-center gap-1.5 text-xs text-[#475569] cursor-pointer whitespace-nowrap px-1">
                <input
                  type="checkbox"
                  checked={showTestTxs}
                  onChange={(e) => setShowTestTxs(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1D4ED8]"
                />
                <span>Hiện mẫu test ({testTxCount})</span>
              </label>
            )}

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('all');
                  setMonthFilter('all');
                }}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-[#64748B] hover:text-[#0F172A]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Xóa lọc</span>
              </button>
            )}
          </div>

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onSyncInbox(false)}
              disabled={isSyncingInbox}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#1D4ED8] ${isSyncingInbox ? 'animate-spin' : ''}`}
              />
              <span>{isSyncingInbox ? 'Đang đồng bộ...' : 'Đồng bộ hộp thư'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#64748B]" />
              <span>Xuất Excel</span>
            </button>

            <button
              type="button"
              onClick={() => setConfigDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Cấu hình &amp; Test Webhook</span>
            </button>
          </div>
        </div>

        {/* Scrollable Middle Data Grid */}
        <div className="flex-1 min-h-0 overflow-auto">
          {isLoading ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-11 bg-[#F1F5F9] rounded-lg animate-pulse"
                />
              ))}
            </div>
          ) : filteredTransactions.length === 0 ? (
            <div className="h-full min-h-[280px] flex flex-col items-center justify-center p-8 text-center">
              <div className="w-11 h-11 rounded-xl bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center mb-3">
                <Landmark className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                {transactions.length === 0
                  ? 'Chưa có giao dịch ngân hàng nào từ Webhook'
                  : 'Không có giao dịch khớp bộ lọc hiện tại'}
              </h3>
              <p className="text-xs text-[#64748B] max-w-md mt-1 leading-relaxed">
                {transactions.length === 0
                  ? 'Kết nối URL Endpoint vào bảng điều khiển BankOpenAPI hoặc chạy thử ngay một giao dịch mẫu để kiểm tra luồng nhận diện MST và gạch công nợ.'
                  : 'Hãy thử đổi trạng thái, chọn lại tháng hoặc xóa từ khóa tìm kiếm.'}
              </p>
              {transactions.length === 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfigDrawerOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    <span>Cấu hình &amp; Chạy thử Webhook</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSyncInbox(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Kiểm tra hộp thư</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                <tr>
                  <th className="px-3.5 py-2.5 text-left font-semibold whitespace-nowrap w-44">
                    Thời gian &amp; Mã GD
                  </th>
                  <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap w-36">
                    Số tiền nhận
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-semibold min-w-[260px]">
                    Nội dung chuyển khoản
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-semibold min-w-[250px]">
                    Nhận diện &amp; Công nợ liên kết
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-semibold whitespace-nowrap w-32">
                    Trạng thái
                  </th>
                  <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap w-40">
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredTransactions.map((tx) => {
                  const dt = formatBankDateTime(tx.transactedAt);
                  const match = matchMap.get(tx.docId);
                  const effectiveMst = tx.detectedMst || match?.detectedMst || '';
                  const effectiveCode = tx.detectedCode || match?.detectedCode || '';
                  const canDelete = tx.isTest || userRole === 'admin';

                  return (
                    <tr
                      key={tx.docId}
                      className="hover:bg-[#F8FAFC] transition-colors align-top"
                    >
                      {/* Timestamp & ID */}
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        <div className="font-mono tabular-nums font-medium text-[#0F172A]">
                          {dt.date}{' '}
                          <span className="text-[#64748B] font-normal">{dt.time}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono text-[#64748B] flex items-center gap-1.5">
                          <span className="truncate max-w-[140px]" title={tx.transactionId}>
                            {tx.transactionId}
                          </span>
                          {tx.isTest && (
                            <span className="text-[#D97706] font-sans font-medium">
                              · Test
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Amount */}
                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        <div className="font-mono tabular-nums text-[13px] font-bold text-[#16A34A]">
                          +{formatFee(tx.amount)} đ
                        </div>
                        {tx.accountNumber && (
                          <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                            TK {tx.accountNumber}
                          </div>
                        )}
                      </td>

                      {/* Content */}
                      <td className="px-3.5 py-3">
                        <div className="text-[#0F172A] leading-relaxed break-words max-w-[440px]">
                          {tx.content || '—'}
                        </div>
                        {(tx.reference || tx.eventType) && (
                          <div className="mt-0.5 text-[11px] text-[#64748B] font-mono flex flex-wrap items-center gap-x-1.5">
                            <span>{tx.eventType}</span>
                            {tx.reference && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Ref: {tx.reference}</span>
                              </>
                            )}
                            {tx.signatureVerified && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-sans text-[#16A34A]">Đã ký chuẩn</span>
                              </>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Detection / Linked Debts */}
                      <td className="px-3.5 py-3">
                        {tx.status === 'matched' ? (
                          <div className="space-y-1">
                            {tx.allocations.slice(0, 3).map((al, i) => (
                              <div
                                key={`${al.targetId}-${i}`}
                                className="text-[#0F172A] leading-snug"
                              >
                                <span className="font-mono font-semibold text-[#1D4ED8]">
                                  {al.mst}
                                </span>{' '}
                                <span className="text-[#64748B]">·</span>{' '}
                                <span>{al.label}</span>{' '}
                                <span className="font-mono tabular-nums font-semibold text-[#16A34A]">
                                  ({formatFee(al.allocatedAmount)}đ)
                                </span>
                              </div>
                            ))}
                            {tx.allocations.length > 3 && (
                              <div className="text-[11px] text-[#64748B]">
                                +{tx.allocations.length - 3} khoản công nợ khác
                              </div>
                            )}
                            {tx.reconciledByName && (
                              <div className="text-[11px] text-[#64748B]">
                                Duyệt bởi {tx.reconciledByName}
                              </div>
                            )}
                          </div>
                        ) : tx.status === 'ignored' ? (
                          <div className="text-[#64748B]">
                            <div>{tx.reconciledNote || 'Không phải công nợ'}</div>
                            {tx.reconciledByName && (
                              <div className="text-[11px] mt-0.5">
                                Đánh dấu bởi {tx.reconciledByName}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-1.5 text-[#0F172A]">
                              {effectiveMst ? (
                                <span className="font-mono font-semibold text-[#1D4ED8]">
                                  MST {effectiveMst}
                                </span>
                              ) : (
                                <span className="text-[#94A3B8]">Chưa rõ MST</span>
                              )}
                              {effectiveCode && (
                                <>
                                  <span className="text-[#CBD5E1]">·</span>
                                  <span className="font-mono text-[11px] text-[#475569]">
                                    {effectiveCode}
                                  </span>
                                </>
                              )}
                            </div>
                            {match?.matchedCompanyName && (
                              <div className="text-[#334155] font-medium truncate max-w-[300px]">
                                {match.matchedCompanyName}
                              </div>
                            )}
                            <div
                              className={`text-[11px] font-medium ${
                                match?.confidence === 'high'
                                  ? 'text-[#16A34A]'
                                  : match?.confidence === 'medium'
                                  ? 'text-[#1D4ED8]'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              {match?.bestReason || 'Chờ chọn khoản nợ đối soát'}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-3.5 py-3 whitespace-nowrap">
                        {tx.status === 'matched' && (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#16A34A]">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Đã đối soát</span>
                          </span>
                        )}
                        {tx.status === 'pending' && (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#D97706]">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>Chờ đối soát</span>
                          </span>
                        )}
                        {tx.status === 'ignored' && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#64748B]">
                            <Ban className="w-3.5 h-3.5 shrink-0" />
                            <span>Đã bỏ qua</span>
                          </span>
                        )}
                      </td>

                      {/* Row Actions */}
                      <td className="px-3.5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {tx.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => setActiveTxId(tx.docId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              <span>Đối soát</span>
                            </button>
                          )}

                          {tx.status === 'matched' && (
                            <button
                              type="button"
                              onClick={() => setActiveTxId(tx.docId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-md transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Chi tiết</span>
                            </button>
                          )}

                          {tx.status === 'ignored' && (
                            <button
                              type="button"
                              onClick={() => void onRestorePending(tx)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-md transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Khôi phục</span>
                            </button>
                          )}

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void onDeleteTransaction(tx)}
                              title={
                                tx.isTest
                                  ? 'Xóa giao dịch thử nghiệm'
                                  : 'Xóa bản ghi giao dịch (Quản trị viên)'
                              }
                              aria-label="Xóa giao dịch"
                              className="p-1.5 text-[#94A3B8] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Flush-Bottom TỔNG CỘNG Footer Bar */}
        <div className="shrink-0 bg-[#F1F5F9] border-t-2 border-[#CBD5E1] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-bold text-[#0F172A]">
            <span>TỔNG CỘNG</span>
            <span className="font-mono tabular-nums font-semibold text-[#475569]">
              ({filteredTransactions.length} giao dịch)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono tabular-nums">
            <span className="text-[#475569]">
              Tổng tiền vào:{' '}
              <strong className="text-[#0F172A]">
                {formatFee(filteredTotals.total)} đ
              </strong>
            </span>
            <span className="text-[#475569]">
              Chờ đối soát:{' '}
              <strong className="text-[#D97706]">
                {formatFee(filteredTotals.pending)} đ
              </strong>
            </span>
            <span className="text-[#475569]">
              Đã gạch nợ:{' '}
              <strong className="text-[#16A34A]">
                {formatFee(filteredTotals.matched)} đ
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Modals & Config Drawer */}
      <BankWebhookConfigDrawer
        isOpen={configDrawerOpen}
        onClose={() => setConfigDrawerOpen(false)}
        userRole={userRole}
        webhookBridgeUrl={webhookBridgeUrl}
        onSaveWebhookBridgeUrl={onSaveWebhookBridgeUrl}
        openDebtCandidates={openDebtCandidates}
        onEventsImported={onEventsImported}
        onNotify={onNotify}
      />

      <BankReconcileModal
        isOpen={Boolean(activeTx)}
        transaction={activeTx}
        matchSummary={activeTx ? matchMap.get(activeTx.docId) || null : null}
        allCandidates={allCandidates}
        onClose={() => setActiveTxId(null)}
        onConfirmReconcile={onConfirmReconcile}
        onMarkIgnored={onMarkIgnored}
      />
    </div>
  );
};
