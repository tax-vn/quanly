import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  Link2,
  RefreshCw,
  ShieldAlert,
  Unlink,
  X,
} from 'lucide-react';
import {
  AccountingClient,
  AccountingDebt,
  AccountingTaxFiling,
  JobRecord,
  SuspensionRecord,
  ToastItem,
} from '../types';
import {
  parseSpreadsheetId,
  SheetsAuthExpiredError,
  SheetsPermissionError,
} from '../utils/googleSheetsApi';
import {
  AppSyncDataSnapshot,
  compareTableWithSheet,
  createLinkedSyncWorkbook,
  executeTableSync,
  linkExistingSyncWorkbook,
  loadSyncLinkState,
  saveSyncLinkState,
  SYNC_TABLE_CONFIGS,
  SYNC_TABLE_ORDER,
  SyncDecision,
  SyncDiffItem,
  SyncDiffKind,
  SyncExecutionResult,
  SyncLinkState,
  SyncTableComparison,
  SyncTableKey,
} from '../utils/sheetsSyncEngine';

interface GoogleSheetsSyncPanelProps {
  currentUser: User;
  accessToken: string;
  jobs: JobRecord[];
  suspensions: SuspensionRecord[];
  accountingClients: AccountingClient[];
  accountingTaxFilings: AccountingTaxFiling[];
  accountingDebts: AccountingDebt[];
  onTokenExpired: () => void;
  onReconnect: () => Promise<void>;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

type DiffFilterKey =
  | 'all'
  | 'conflict'
  | 'new_on_sheet'
  | 'new_on_app'
  | 'single_update'
  | 'missing_on_sheet'
  | 'invalid';

const DIFF_FILTER_OPTIONS: Array<{ value: DiffFilterKey; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'conflict', label: 'Xung đột' },
  { value: 'new_on_sheet', label: 'Mới trên Sheet' },
  { value: 'new_on_app', label: 'Mới trên App' },
  { value: 'single_update', label: '1 bên sửa' },
  { value: 'missing_on_sheet', label: 'Thiếu trên Sheet' },
  { value: 'invalid', label: 'Lỗi dữ liệu' },
];

const KIND_LABELS: Record<SyncDiffKind, { text: string; className: string }> = {
  conflict: {
    text: 'Xung đột 2 bên',
    className: 'text-[#B45309] font-semibold',
  },
  new_on_sheet: {
    text: 'Mới trên Sheet',
    className: 'text-[#15803D] font-semibold',
  },
  new_on_app: {
    text: 'Mới trên App',
    className: 'text-[#1D4ED8] font-semibold',
  },
  update_from_sheet: {
    text: 'Sheet đã sửa',
    className: 'text-[#15803D] font-medium',
  },
  update_from_app: {
    text: 'App đã sửa',
    className: 'text-[#1D4ED8] font-medium',
  },
  missing_on_sheet: {
    text: 'Thiếu trên Sheet',
    className: 'text-[#B45309] font-medium',
  },
  invalid: {
    text: 'Lỗi dữ liệu',
    className: 'text-[#DC2626] font-semibold',
  },
};

function formatDateTimeVi(ms: number | null): string {
  if (!ms) return 'Chưa đồng bộ lần nào';
  return new Date(ms).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function defaultWorkbookName(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `SoDongBo_QuanLyDoanhNghiep_${yyyy}-${mm}-${dd}`;
}

export const GoogleSheetsSyncPanel: React.FC<GoogleSheetsSyncPanelProps> = ({
  currentUser,
  accessToken,
  jobs,
  suspensions,
  accountingClients,
  accountingTaxFilings,
  accountingDebts,
  onTokenExpired,
  onReconnect,
  onNotify,
}) => {
  const [linkState, setLinkState] = useState<SyncLinkState | null>(() => loadSyncLinkState());
  const [activeTable, setActiveTable] = useState<SyncTableKey>('accounting_clients');
  const [comparisons, setComparisons] = useState<Partial<Record<SyncTableKey, SyncTableComparison>>>({});
  const [filterKind, setFilterKind] = useState<DiffFilterKey>('all');

  const [showChangeWorkbook, setShowChangeWorkbook] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [linking, setLinking] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newWorkbookTitle, setNewWorkbookTitle] = useState(defaultWorkbookName);
  const [creatingWorkbook, setCreatingWorkbook] = useState(false);

  const [unlinkModalOpen, setUnlinkModalOpen] = useState(false);
  const [confirmSyncOpen, setConfirmSyncOpen] = useState(false);

  const [scanningTable, setScanningTable] = useState<SyncTableKey | 'all' | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState('');
  const [lastResult, setLastResult] = useState<SyncExecutionResult | null>(null);

  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const appData: AppSyncDataSnapshot = useMemo(
    () => ({
      accountingClients,
      accountingDebts,
      accountingTaxFilings,
      jobs,
      suspensions,
    }),
    [accountingClients, accountingDebts, accountingTaxFilings, jobs, suspensions]
  );

  // Keep link state in sync if changed externally
  useEffect(() => {
    setLinkState(loadSyncLinkState());
  }, []);

  const handleApiError = useCallback(
    (err: unknown, fallbackTitle: string) => {
      if (err instanceof SheetsAuthExpiredError) {
        onNotify('Phiên Google đã hết hạn', 'warning', err.message);
        onTokenExpired();
        return;
      }
      if (err instanceof SheetsPermissionError) {
        setPermissionError(err.message);
        return;
      }
      const message = err instanceof Error ? err.message : fallbackTitle;
      setGeneralError(message);
      onNotify(fallbackTitle, 'error', message);
    },
    [onNotify, onTokenExpired]
  );

  const handleCreateWorkbook = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newWorkbookTitle.trim() || defaultWorkbookName();
    setCreatingWorkbook(true);
    setPermissionError(null);
    setGeneralError(null);
    try {
      const next = await createLinkedSyncWorkbook(accessToken, trimmed, appData);
      setLinkState(next);
      setComparisons({});
      setLastResult(null);
      setCreateModalOpen(false);
      setShowChangeWorkbook(false);
      onNotify(
        'Đã tạo sổ đồng bộ 5 trang tính',
        'success',
        `Đã xuất dữ liệu ban đầu vào "${next.spreadsheetTitle}"`
      );
    } catch (err) {
      handleApiError(err, 'Không thể tạo sổ đồng bộ Google Sheets');
    } finally {
      setCreatingWorkbook(false);
    }
  };

  const handleLinkExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    const spreadsheetId = parseSpreadsheetId(linkInput);
    if (!spreadsheetId) {
      setGeneralError('Đường dẫn hoặc mã ID Google Sheets chưa hợp lệ.');
      return;
    }
    setLinking(true);
    setPermissionError(null);
    setGeneralError(null);
    try {
      const next = await linkExistingSyncWorkbook(accessToken, spreadsheetId, linkState);
      setLinkState(next);
      setComparisons({});
      setLastResult(null);
      setLinkInput('');
      setShowChangeWorkbook(false);
      onNotify(
        'Đã liên kết sổ Google Sheets',
        'success',
        `Đã sẵn sàng đối chiếu với "${next.spreadsheetTitle}"`
      );
    } catch (err) {
      handleApiError(err, 'Không thể liên kết sổ Google Sheets');
    } finally {
      setLinking(false);
    }
  };

  const handleUnlink = () => {
    saveSyncLinkState(null);
    setLinkState(null);
    setComparisons({});
    setLastResult(null);
    setUnlinkModalOpen(false);
    setShowChangeWorkbook(false);
    onNotify('Đã hủy liên kết sổ đồng bộ', 'info', 'Dữ liệu trên ứng dụng và Google Sheets vẫn giữ nguyên.');
  };

  const handleCopyUrl = async () => {
    if (!linkState?.spreadsheetUrl) return;
    try {
      await navigator.clipboard.writeText(linkState.spreadsheetUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      onNotify('Không sao chép được liên kết', 'error');
    }
  };

  const scanOneTable = useCallback(
    async (table: SyncTableKey, silent = false) => {
      if (!linkState) return;
      if (!silent) {
        setScanningTable(table);
        setPermissionError(null);
        setGeneralError(null);
      }
      try {
        const comp = await compareTableWithSheet(accessToken, linkState, table, appData);
        setComparisons((prev) => ({ ...prev, [table]: comp }));
        if (!silent) {
          setLastResult(null);
          if (comp.items.length === 0) {
            onNotify(
              `${SYNC_TABLE_CONFIGS[table].label}: đã khớp`,
              'success',
              `Toàn bộ ${comp.unchangedCount} dòng đang giống nhau giữa App và Sheet.`
            );
          }
        }
      } catch (err) {
        handleApiError(err, `Không đối chiếu được bảng ${SYNC_TABLE_CONFIGS[table].label}`);
        throw err;
      } finally {
        if (!silent) setScanningTable(null);
      }
    },
    [accessToken, appData, handleApiError, linkState, onNotify]
  );

  const handleScanAll = async () => {
    if (!linkState) return;
    setScanningTable('all');
    setPermissionError(null);
    setGeneralError(null);
    setLastResult(null);
    try {
      for (const tableKey of SYNC_TABLE_ORDER) {
        await scanOneTable(tableKey, true);
      }
      onNotify('Đã kiểm tra xong cả 5 bảng', 'success', 'Chọn từng bảng để xem chi tiết thay đổi và áp dụng.');
    } catch {
      // Error already surfaced by scanOneTable
    } finally {
      setScanningTable(null);
    }
  };

  const activeComparison = comparisons[activeTable] || null;

  const setItemDecision = (itemId: string, decision: SyncDecision) => {
    setComparisons((prev) => {
      const current = prev[activeTable];
      if (!current) return prev;
      return {
        ...prev,
        [activeTable]: {
          ...current,
          items: current.items.map((it) => (it.id === itemId ? { ...it, decision } : it)),
        },
      };
    });
  };

  const applyBatchDecision = (mode: 'safe_to_app' | 'safe_to_sheet' | 'skip_missing') => {
    setComparisons((prev) => {
      const current = prev[activeTable];
      if (!current) return prev;
      return {
        ...prev,
        [activeTable]: {
          ...current,
          items: current.items.map((it) => {
            if (it.kind === 'invalid') return it;
            if (mode === 'skip_missing') {
              return it.kind === 'missing_on_sheet' ? { ...it, decision: 'skip' } : it;
            }
            if (it.kind === 'conflict' || it.kind === 'missing_on_sheet') return it;
            if (mode === 'safe_to_app' && (it.kind === 'new_on_sheet' || it.kind === 'update_from_sheet')) {
              return { ...it, decision: 'to_app' };
            }
            if (mode === 'safe_to_sheet' && (it.kind === 'new_on_app' || it.kind === 'update_from_app')) {
              return { ...it, decision: 'to_sheet' };
            }
            return it;
          }),
        },
      };
    });
  };

  const filteredItems = useMemo(() => {
    if (!activeComparison) return [];
    if (filterKind === 'all') return activeComparison.items;
    if (filterKind === 'single_update') {
      return activeComparison.items.filter(
        (i) => i.kind === 'update_from_sheet' || i.kind === 'update_from_app'
      );
    }
    return activeComparison.items.filter((i) => i.kind === filterKind);
  }, [activeComparison, filterKind]);

  const planStats = useMemo(() => {
    const items = activeComparison?.items || [];
    let appCreate = 0;
    let appUpdate = 0;
    let sheetAppend = 0;
    let sheetUpdate = 0;
    let skipped = 0;
    let unresolvedConflicts = 0;

    for (const it of items) {
      if (it.kind === 'conflict' && it.decision === 'unresolved') {
        unresolvedConflicts++;
      }
      if (it.decision === 'to_app') {
        if (it.kind === 'new_on_sheet') appCreate++;
        else appUpdate++;
      } else if (it.decision === 'to_sheet') {
        if (it.sheetRowIndex === null) sheetAppend++;
        else sheetUpdate++;
      } else {
        skipped++;
      }
    }

    const totalActions = appCreate + appUpdate + sheetAppend + sheetUpdate;
    return {
      appCreate,
      appUpdate,
      sheetAppend,
      sheetUpdate,
      skipped,
      unresolvedConflicts,
      totalActions,
    };
  }, [activeComparison]);

  const handleConfirmExecute = async () => {
    if (!linkState || !activeComparison) return;
    setSyncing(true);
    setSyncProgress('Đang chuẩn bị đồng bộ...');
    setPermissionError(null);
    setGeneralError(null);
    try {
      const { result, nextLinkState } = await executeTableSync({
        user: currentUser,
        accessToken,
        linkState,
        comparison: activeComparison,
        appData,
        onProgress: (label) => setSyncProgress(label),
      });
      setLinkState(nextLinkState);
      setLastResult(result);
      setConfirmSyncOpen(false);
      // Clear active table diff so user sees clean post-sync result (they can re-scan anytime)
      setComparisons((prev) => {
        const copy = { ...prev };
        delete copy[activeComparison.table];
        return copy;
      });
      const hasErrors = result.errors.length > 0;
      onNotify(
        hasErrors
          ? `Đồng bộ xong nhưng có ${result.errors.length} lỗi`
          : `Đã đồng bộ bảng ${SYNC_TABLE_CONFIGS[result.table].label}`,
        hasErrors ? 'warning' : 'success',
        `App: +${result.createdInApp} thêm / ${result.updatedInApp} sửa · Sheet: +${result.appendedToSheet} thêm / ${result.updatedInSheet} sửa`
      );
    } catch (err) {
      handleApiError(err, 'Đồng bộ 2 chiều thất bại');
    } finally {
      setSyncing(false);
      setSyncProgress('');
    }
  };

  const renderDecisionControl = (item: SyncDiffItem) => {
    if (item.kind === 'invalid') {
      return (
        <span className="text-[11.5px] font-medium text-[#DC2626]">
          Tự động bỏ qua (sửa lỗi trên Sheet)
        </span>
      );
    }

    const canToApp = Boolean(item.sheetValues);
    const canToSheet = Boolean(item.appValues);

    const toAppLabel = item.kind === 'new_on_sheet' ? 'Thêm vào App' : 'Lấy từ Sheet';
    const toSheetLabel =
      item.kind === 'missing_on_sheet'
        ? 'Đẩy lại Sheet'
        : item.kind === 'new_on_app'
          ? 'Thêm lên Sheet'
          : 'Giữ trên App';

    return (
      <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg whitespace-nowrap">
        {canToApp && (
          <button
            type="button"
            onClick={() => setItemDecision(item.id, 'to_app')}
            className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
              item.decision === 'to_app'
                ? 'bg-[#1D4ED8] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {toAppLabel}
          </button>
        )}
        {canToSheet && (
          <button
            type="button"
            onClick={() => setItemDecision(item.id, 'to_sheet')}
            className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
              item.decision === 'to_sheet'
                ? 'bg-[#15803D] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {toSheetLabel}
          </button>
        )}
        <button
          type="button"
          onClick={() => setItemDecision(item.id, 'skip')}
          className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
            item.decision === 'skip'
              ? 'bg-white text-[#0F172A] shadow-2xs'
              : 'text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          Bỏ qua
        </button>
      </div>
    );
  };

  // --- Unlinked / Change Workbook Setup View ---
  const showSetupCard = !linkState || showChangeWorkbook;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Permission Error Banner */}
      {permissionError && (
        <div className="shrink-0 bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-[#92400E]">
            <ShieldAlert className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <span>{permissionError}</span>
          </div>
          <button
            type="button"
            onClick={() => void onReconnect()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#D97706] hover:bg-[#B45309] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Kết nối lại</span>
          </button>
        </div>
      )}

      {/* General Error Banner */}
      {generalError && (
        <div className="shrink-0 bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-[#B91C1C]">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="truncate">{generalError}</span>
          </div>
          <button
            type="button"
            onClick={() => setGeneralError(null)}
            aria-label="Đóng thông báo lỗi"
            className="p-1 hover:bg-[#FEE2E2] rounded"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Linked Workbook Header */}
      {linkState && (
        <div className="shrink-0 bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-[#15803D] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#0F172A] truncate">
                  {linkState.spreadsheetTitle}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                  · Đồng bộ gần nhất: {formatDateTimeVi(linkState.lastSyncedAtMs)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#64748B]">
                <a
                  href={linkState.spreadsheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#15803D] hover:underline font-medium"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Mở trên Google Sheets</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A] font-medium"
                >
                  {copiedUrl ? <Check className="w-3 h-3 text-[#15803D]" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedUrl ? 'Đã sao chép' : 'Sao chép liên kết'}</span>
                </button>
                <span className="font-mono text-[11px] text-[#94A3B8] truncate max-w-[220px]">
                  ID: {linkState.spreadsheetId}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={scanningTable !== null || syncing}
              onClick={() => void handleScanAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanningTable === 'all' ? 'animate-spin' : ''}`} />
              <span>{scanningTable === 'all' ? 'Đang kiểm tra 5 bảng...' : 'Kiểm tra tất cả 5 bảng'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowChangeWorkbook((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{showChangeWorkbook ? 'Đóng đổi tệp' : 'Đổi tệp'}</span>
            </button>
            <button
              type="button"
              onClick={() => setUnlinkModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-lg transition-colors whitespace-nowrap"
            >
              <Unlink className="w-3.5 h-3.5" />
              <span>Hủy liên kết</span>
            </button>
          </div>
        </div>
      )}

      {/* Setup Card (New 5-tab Workbook or Link Existing URL/ID) */}
      {showSetupCard && (
        <div className="shrink-0 bg-white border border-[#E2E8F0] rounded-xl p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-2.5">
            <h3 className="text-sm font-semibold text-[#0F172A] flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-[#15803D]" />
              <span>Tạo sổ đồng bộ mới (5 trang tính)</span>
            </h3>
            <p className="text-xs text-[#64748B] leading-relaxed">
              Tự động tạo 1 tệp Google Sheets gồm 5 trang tính cho Khách hàng kế toán (bao gồm thông tin Token, mã PIN &amp; tài khoản/mật khẩu web), Công nợ, Tờ khai thuế, Công việc và Hồ sơ tạm ngưng.
            </p>
            <button
              type="button"
              onClick={() => {
                setNewWorkbookTitle(defaultWorkbookName());
                setCreateModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg transition-colors"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>Tạo sổ đồng bộ mới</span>
            </button>
          </div>

          <form onSubmit={handleLinkExisting} className="space-y-2.5 lg:border-l lg:border-[#E2E8F0] lg:pl-5">
            <h3 className="text-sm font-semibold text-[#0F172A] flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[#1D4ED8]" />
              <span>Liên kết tệp Google Sheets có sẵn</span>
            </h3>
            <p className="text-xs text-[#64748B] leading-relaxed">
              Dán đường dẫn hoặc mã ID tệp Google Sheets của bạn. Ứng dụng sẽ tự bổ sung các trang tính còn thiếu nếu chưa có.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
              />
              <button
                type="submit"
                disabled={linking || !linkInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>{linking ? 'Đang liên kết...' : 'Liên kết sổ tính'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Main Two-Way Sync Workspace */}
      {linkState && (
        <div className="flex-1 min-h-[380px] bg-white border border-[#E2E8F0] rounded-xl overflow-hidden flex flex-col">
          {/* 5-Table Switcher */}
          <div className="shrink-0 px-4 pt-3 pb-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1 p-0.5 bg-[#E2E8F0]/60 rounded-lg" role="tablist" aria-label="Chọn bảng đồng bộ">
              {SYNC_TABLE_ORDER.map((tableKey) => {
                const cfg = SYNC_TABLE_CONFIGS[tableKey];
                const comp = comparisons[tableKey];
                const active = activeTable === tableKey;
                const diffTotal = comp ? comp.items.length : null;
                const conflictCount = comp?.summary.conflicts || 0;
                const invalidCount = comp?.summary.invalid || 0;

                return (
                  <button
                    key={tableKey}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setActiveTable(tableKey);
                      setFilterKind('all');
                      setLastResult(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-[#0F172A] shadow-2xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <span>{cfg.shortLabel}</span>
                    {diffTotal !== null && (
                      <span
                        className={`font-mono tabular-nums text-[11px] ${
                          conflictCount > 0 || invalidCount > 0
                            ? 'text-[#B45309]'
                            : diffTotal > 0
                              ? 'text-[#1D4ED8]'
                              : 'text-[#15803D]'
                        }`}
                      >
                        {diffTotal === 0 ? '✓' : diffTotal}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={scanningTable !== null || syncing}
                onClick={() => void scanOneTable(activeTable)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanningTable === activeTable ? 'animate-spin' : ''}`} />
                <span>{scanningTable === activeTable ? 'Đang đối chiếu...' : 'Đối chiếu bảng này'}</span>
              </button>

              <button
                type="button"
                disabled={
                  !activeComparison ||
                  syncing ||
                  planStats.unresolvedConflicts > 0 ||
                  planStats.totalActions === 0
                }
                onClick={() => setConfirmSyncOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Áp dụng đồng bộ{planStats.totalActions > 0 ? ` (${planStats.totalActions})` : ''}</span>
              </button>
            </div>
          </div>

          {/* Last Execution Result Banner */}
          {lastResult && lastResult.table === activeTable && (
            <div className="shrink-0 mx-4 mt-3 px-4 py-3 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] text-xs space-y-1.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 text-[#166534] font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Đã đồng bộ {SYNC_TABLE_CONFIGS[lastResult.table].label}: App (+{lastResult.createdInApp} thêm / {lastResult.updatedInApp} sửa) · Sheet (+{lastResult.appendedToSheet} thêm / {lastResult.updatedInSheet} sửa) · Bỏ qua {lastResult.skipped}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setLastResult(null)}
                  className="text-[#166534] hover:text-[#14532D]"
                  aria-label="Đóng tóm tắt kết quả"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {lastResult.errors.length > 0 && (
                <ul className="list-disc list-inside text-[#B91C1C] space-y-0.5 pl-6">
                  {lastResult.errors.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Active Table Content */}
          {!activeComparison ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
              <FileSpreadsheet className="w-9 h-9 text-[#94A3B8]" />
              <div className="space-y-1 max-w-md">
                <h4 className="text-sm font-semibold text-[#0F172A]">
                  Chưa đối chiếu bảng {SYNC_TABLE_CONFIGS[activeTable].label}
                </h4>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Trang tính liên kết: <span className="font-mono text-[#0F172A]">{linkState.sheetTitles[activeTable]}</span>.
                  Bấm đối chiếu để xem khác biệt giữa ứng dụng và Google Sheets trước khi áp dụng.
                </p>
              </div>
              <button
                type="button"
                disabled={scanningTable !== null}
                onClick={() => void scanOneTable(activeTable)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanningTable === activeTable ? 'animate-spin' : ''}`} />
                <span>Đối chiếu bảng này</span>
              </button>
            </div>
          ) : activeComparison.items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-[#16A34A]" />
              <h4 className="text-sm font-semibold text-[#0F172A]">
                Bảng {SYNC_TABLE_CONFIGS[activeTable].label} đã hoàn toàn khớp
              </h4>
              <p className="text-xs text-[#64748B]">
                Toàn bộ <span className="font-mono tabular-nums font-semibold text-[#0F172A]">{activeComparison.unchangedCount}</span> bản ghi đang đồng nhất giữa ứng dụng và trang tính <span className="font-mono">{activeComparison.sheetTitle}</span>.
              </p>
            </div>
          ) : (
            <>
              {/* Metrics, Filter Bar & Safe Batch Actions */}
              <div className="shrink-0 px-4 py-2.5 border-b border-[#E2E8F0] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#475569] font-mono tabular-nums">
                    <span>
                      Khớp: <strong className="text-[#0F172A]">{activeComparison.unchangedCount}</strong>
                    </span>
                    <span className="text-[#CBD5E1]">·</span>
                    <span>
                      Xung đột:{' '}
                      <strong className={activeComparison.summary.conflicts > 0 ? 'text-[#B45309]' : 'text-[#0F172A]'}>
                        {activeComparison.summary.conflicts}
                      </strong>
                    </span>
                    <span className="text-[#CBD5E1]">·</span>
                    <span>
                      Mới Sheet: <strong className="text-[#15803D]">{activeComparison.summary.newOnSheet}</strong>
                    </span>
                    <span className="text-[#CBD5E1]">·</span>
                    <span>
                      Mới App: <strong className="text-[#1D4ED8]">{activeComparison.summary.newOnApp}</strong>
                    </span>
                    <span className="text-[#CBD5E1]">·</span>
                    <span>
                      1 bên sửa:{' '}
                      <strong className="text-[#0F172A]">
                        {activeComparison.summary.updateFromSheet + activeComparison.summary.updateFromApp}
                      </strong>
                    </span>
                    <span className="text-[#CBD5E1]">·</span>
                    <span>
                      Thiếu Sheet:{' '}
                      <strong className={activeComparison.summary.missingOnSheet > 0 ? 'text-[#B45309]' : 'text-[#0F172A]'}>
                        {activeComparison.summary.missingOnSheet}
                      </strong>
                    </span>
                    {activeComparison.summary.invalid > 0 && (
                      <>
                        <span className="text-[#CBD5E1]">·</span>
                        <span>
                          Lỗi: <strong className="text-[#DC2626]">{activeComparison.summary.invalid}</strong>
                        </span>
                      </>
                    )}
                  </div>

                  {planStats.unresolvedConflicts > 0 && (
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#B45309]">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>Còn {planStats.unresolvedConflicts} dòng xung đột chưa chọn hướng xử lý</span>
                    </span>
                  )}
                </div>

                {activeComparison.headerMissing && (
                  <div className="px-3 py-2 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[11.5px] text-[#1E40AF]">
                    Trang tính <span className="font-mono font-semibold">{activeComparison.sheetTitle}</span> đang trống — khi bấm Áp dụng đồng bộ, hệ thống sẽ tự tạo dòng tiêu đề chuẩn và đẩy dữ liệu đã chọn lên.
                  </div>
                )}

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {DIFF_FILTER_OPTIONS.map((opt) => {
                      const active = filterKind === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setFilterKind(opt.value)}
                          className={`px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-[#0F172A] text-white'
                              : 'bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A] border border-[#E2E8F0]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyBatchDecision('safe_to_app')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md whitespace-nowrap"
                    >
                      <ArrowDownToLine className="w-3 h-3" />
                      <span>Chọn chiều App (không xung đột)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyBatchDecision('safe_to_sheet')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-md whitespace-nowrap"
                    >
                      <ArrowUpFromLine className="w-3 h-3" />
                      <span>Chọn chiều Sheet (không xung đột)</span>
                    </button>
                    {activeComparison.summary.missingOnSheet > 0 && (
                      <button
                        type="button"
                        onClick={() => applyBatchDecision('skip_missing')}
                        className="px-2.5 py-1 text-[11px] font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-md whitespace-nowrap"
                      >
                        Bỏ qua dòng thiếu Sheet
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Diff Comparison Table */}
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] uppercase tracking-wide text-[#64748B]">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold w-[26%]">Bản ghi</th>
                      <th className="py-2.5 px-3 font-semibold w-[13%]">Phân loại</th>
                      <th className="py-2.5 px-3 font-semibold w-[37%]">Chi tiết khác biệt (App ↔ Sheet)</th>
                      <th className="py-2.5 px-4 font-semibold text-right w-[24%]">Hướng xử lý</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredItems.map((item) => {
                      const isUnresolvedConflict =
                        item.kind === 'conflict' && item.decision === 'unresolved';
                      const kindInfo = KIND_LABELS[item.kind];

                      return (
                        <tr
                          key={item.id}
                          className={`align-top transition-colors ${
                            isUnresolvedConflict
                              ? 'bg-[#FFFBEB]'
                              : item.kind === 'invalid'
                                ? 'bg-[#FEF2F2]/60'
                                : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-[#0F172A] break-words">
                              {item.label}
                            </div>
                            {item.sublabel && (
                              <div className="text-[11px] text-[#64748B] font-mono mt-0.5">
                                {item.sublabel}
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`text-[11.5px] ${kindInfo.className}`}>
                              {kindInfo.text}
                            </span>
                            {isUnresolvedConflict && (
                              <div className="text-[10.5px] text-[#B45309] mt-0.5">
                                Chưa chọn
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-3">
                            {item.kind === 'invalid' && (
                              <ul className="space-y-0.5 text-[11.5px] text-[#DC2626] list-disc list-inside">
                                {item.validationErrors.map((err, idx) => (
                                  <li key={idx}>{err}</li>
                                ))}
                              </ul>
                            )}

                            {item.kind === 'missing_on_sheet' && (
                              <div className="text-[11.5px] text-[#92400E] leading-relaxed">
                                Dòng này đã từng có trên Sheet nhưng hiện không còn. Hệ thống <strong>giữ nguyên trên App</strong> để bạn tự kiểm tra — hoặc chọn &ldquo;Đẩy lại Sheet&rdquo;.
                              </div>
                            )}

                            {item.kind === 'new_on_app' && (
                              <div className="text-[11.5px] text-[#475569]">
                                Bản ghi mới chỉ có trên ứng dụng, sẽ được thêm dòng mới lên trang tính <span className="font-mono">{activeComparison.sheetTitle}</span>.
                              </div>
                            )}

                            {item.changedFields.length > 0 && (
                              <div className="space-y-1">
                                {item.changedFields.slice(0, 6).map((cf) => (
                                  <div
                                    key={cf.key}
                                    className="text-[11.5px] leading-snug grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-x-2"
                                  >
                                    <span className="font-medium text-[#475569] truncate">
                                      {cf.label}:
                                    </span>
                                    <div className="min-w-0 font-mono text-[11px] break-words">
                                      {item.kind !== 'new_on_sheet' && (
                                        <span className="text-[#1D4ED8]">
                                          App: {cf.appVal || '(trống)'}
                                        </span>
                                      )}
                                      {item.kind !== 'new_on_sheet' && (
                                        <span className="text-[#94A3B8] mx-1.5">↔</span>
                                      )}
                                      <span className="text-[#15803D]">
                                        Sheet: {cf.sheetVal || '(trống)'}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                                {item.changedFields.length > 6 && (
                                  <div className="text-[11px] text-[#64748B]">
                                    + {item.changedFields.length - 6} cột thay đổi khác
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-4 text-right">
                            {renderDecisionControl(item)}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredItems.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-xs text-[#64748B]">
                          Không có dòng nào thuộc bộ lọc hiện tại.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Modal: Create New 5-Tab Workbook */}
      {createModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-sync-wb-title"
        >
          <form
            onSubmit={handleCreateWorkbook}
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="create-sync-wb-title" className="text-sm font-semibold text-[#0F172A]">
                  Tạo sổ đồng bộ Google Sheets mới
                </h3>
                <p className="text-xs text-[#64748B] mt-1">
                  Hệ thống sẽ tạo 5 trang tính và điền sẵn dữ liệu hiện có (gồm cả tài khoản, mật khẩu web và mã PIN Token của khách hàng kế toán — hãy giữ tệp Google Sheets ở chế độ riêng tư).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A]"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sync-wb-name" className="block text-xs font-medium text-[#334155]">
                Tên sổ Google Sheets
              </label>
              <input
                id="sync-wb-name"
                type="text"
                value={newWorkbookTitle}
                onChange={(e) => setNewWorkbookTitle(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#15803D]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                disabled={creatingWorkbook}
                onClick={() => setCreateModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creatingWorkbook}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-lg disabled:opacity-60"
              >
                {creatingWorkbook ? 'Đang tạo 5 trang tính...' : 'Tạo sổ đồng bộ'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Confirm Execute Sync */}
      {confirmSyncOpen && activeComparison && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-sync-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4 shadow-xl">
            <div className="space-y-1">
              <h3 id="confirm-sync-title" className="text-sm font-semibold text-[#0F172A]">
                Xác nhận đồng bộ bảng {SYNC_TABLE_CONFIGS[activeComparison.table].label}
              </h3>
              <p className="text-xs text-[#64748B]">
                Vui lòng kiểm tra số lượng thay đổi trước khi áp dụng cho cả ứng dụng và Google Sheets.
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2 text-xs font-mono tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-[#1D4ED8] font-sans font-medium">Google Sheets → Ứng dụng:</span>
                <span className="font-semibold text-[#0F172A]">
                  +{planStats.appCreate} thêm · {planStats.appUpdate} sửa
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#15803D] font-sans font-medium">Ứng dụng → Google Sheets:</span>
                <span className="font-semibold text-[#0F172A]">
                  +{planStats.sheetAppend} thêm · {planStats.sheetUpdate} sửa
                </span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#E2E8F0]">
                <span className="text-[#64748B] font-sans">Bỏ qua / giữ nguyên:</span>
                <span className="text-[#475569]">{planStats.skipped} dòng</span>
              </div>
            </div>

            <p className="text-[11.5px] text-[#475569]">
              Không có bản ghi nào trên ứng dụng bị tự động xóa khi đồng bộ.
            </p>

            {syncing && syncProgress && (
              <div className="text-xs text-[#1D4ED8] font-medium flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{syncProgress}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                disabled={syncing}
                onClick={() => setConfirmSyncOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg disabled:opacity-60"
              >
                Quay lại
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleConfirmExecute()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
              >
                {syncing ? 'Đang đồng bộ...' : 'Xác nhận áp dụng'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Unlink */}
      {unlinkModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unlink-wb-title"
        >
          <div className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4 shadow-xl">
            <div className="space-y-1">
              <h3 id="unlink-wb-title" className="text-sm font-semibold text-[#0F172A]">
                Hủy liên kết sổ Google Sheets?
              </h3>
              <p className="text-xs text-[#64748B] leading-relaxed">
                Chỉ gỡ liên kết và mốc đối chiếu trên trình duyệt này. Toàn bộ dữ liệu trong ứng dụng và tệp Google Sheets vẫn được giữ nguyên.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => setUnlinkModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg"
              >
                Giữ lại
              </button>
              <button
                type="button"
                onClick={handleUnlink}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-lg"
              >
                Hủy liên kết
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
