import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  Filter,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  AccountingClient,
  AccountingTaxFiling,
  AccountingTaxItem,
  TaxFilingPeriodType,
  TaxFilingStatus,
  ToastItem,
  TokenWarningDays,
} from '../types';
import {
  buildPeriodKey,
  computeTokenExpiryAlert,
  CUSTOM_TAX_SUGGESTIONS,
  DEFAULT_TAX_COLUMNS,
  exportAccountingTaxExcel,
  formatPeriodLabel,
  getDefaultTaxPeriod,
  getNextTaxStatus,
  getStatutoryTaxDeadline,
  isTaxItemComplete,
  makeCustomTaxCode,
  TAX_STATUS_META,
  TAX_STATUS_ORDER,
  TaxColumnDef,
} from '../utils/accountingHelpers';
import {
  formatDateDisplay,
  formatFee,
  getTodayIsoDate,
  parseFee,
  removeVietnameseTones,
} from '../utils/formatters';

interface AccountingTaxViewProps {
  clients: AccountingClient[];
  filings: AccountingTaxFiling[];
  isLoading: boolean;
  tokenWarningDays: TokenWarningDays;
  onUpsertFiling: (
    payload: {
      client: AccountingClient;
      periodType: TaxFilingPeriodType;
      periodKey: string;
      year: number;
      periodNumber: number;
      items: AccountingTaxItem[];
      auditSummary?: string;
    },
    existingFiling?: AccountingTaxFiling | null
  ) => Promise<void>;
  onNavigateTokens: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

const CUSTOM_TAX_COLS_STORAGE_KEY = 'hsdn_accounting_custom_tax_cols';

function loadLocalCustomColumns(): TaxColumnDef[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_TAX_COLS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is { code: string; label: string } =>
          Boolean(item && typeof item.code === 'string' && typeof item.label === 'string')
      )
      .map((item) => ({
        code: item.code,
        label: item.label,
        isDefault: false,
      }));
  } catch {
    return [];
  }
}

export const AccountingTaxView: React.FC<AccountingTaxViewProps> = ({
  clients,
  filings,
  isLoading,
  tokenWarningDays,
  onUpsertFiling,
  onNavigateTokens,
  onNotify,
}) => {
  const initialQuarter = useMemo(() => getDefaultTaxPeriod('quarter'), []);
  const [periodType, setPeriodType] = useState<TaxFilingPeriodType>('quarter');
  const [year, setYear] = useState<number>(initialQuarter.year);
  const [periodNumber, setPeriodNumber] = useState<number>(initialQuarter.periodNumber);

  const [onlyMatchingCycle, setOnlyMatchingCycle] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending' | 'in_progress_group' | 'done' | TaxFilingStatus
  >('all');
  const [statusColumnScope, setStatusColumnScope] = useState<string>('required');

  const [localCustomCols, setLocalCustomCols] = useState<TaxColumnDef[]>(loadLocalCustomColumns);
  const [addColModalOpen, setAddColModalOpen] = useState(false);
  const [newColLabel, setNewColLabel] = useState('');
  const [savingCellKey, setSavingCellKey] = useState<string | null>(null);

  // Cell detail editor modal state
  const [editingCell, setEditingCell] = useState<{
    client: AccountingClient;
    filing: AccountingTaxFiling | null;
    col: TaxColumnDef;
    status: TaxFilingStatus;
    ngay_nop: string;
    so_tien_thue: string;
    ghi_chu: string;
  } | null>(null);
  const [isSavingDetail, setIsSavingDetail] = useState(false);

  const periodKey = useMemo(
    () => buildPeriodKey(periodType, year, periodNumber),
    [periodType, year, periodNumber]
  );
  const periodLabel = useMemo(
    () => formatPeriodLabel(periodType, year, periodNumber),
    [periodType, year, periodNumber]
  );
  const statutoryDeadline = useMemo(
    () => getStatutoryTaxDeadline(periodType, year, periodNumber),
    [periodType, year, periodNumber]
  );

  const handleSwitchPeriodType = (nextType: TaxFilingPeriodType) => {
    setPeriodType(nextType);
    const def = getDefaultTaxPeriod(nextType);
    setYear(def.year);
    setPeriodNumber(def.periodNumber);
  };

  // Map filings for selected period by clientId
  const periodFilingMap = useMemo(() => {
    const map = new Map<string, AccountingTaxFiling>();
    for (const f of filings) {
      if (f.periodKey === periodKey) {
        map.set(f.clientId, f);
      }
    }
    return map;
  }, [filings, periodKey]);

  // Combine default columns + locally added custom columns + any custom items saved in Firestore filings
  const columns = useMemo<TaxColumnDef[]>(() => {
    const map = new Map<string, TaxColumnDef>();
    const defaults =
      periodType === 'year'
        ? [
            DEFAULT_TAX_COLUMNS[3], // BCTC năm first
            DEFAULT_TAX_COLUMNS[0],
            DEFAULT_TAX_COLUMNS[1],
            DEFAULT_TAX_COLUMNS[2],
          ]
        : DEFAULT_TAX_COLUMNS;

    for (const col of defaults) {
      map.set(col.code, col);
    }
    for (const col of localCustomCols) {
      if (!map.has(col.code)) map.set(col.code, col);
    }
    for (const c of clients) {
      for (const label of c.custom_tax_types || []) {
        const code = makeCustomTaxCode(label);
        if (!map.has(code)) map.set(code, { code, label, isDefault: false });
      }
    }
    for (const f of filings) {
      if (f.periodKey !== periodKey) continue;
      for (const it of f.items || []) {
        if (!map.has(it.code)) {
          map.set(it.code, { code: it.code, label: it.label, isDefault: false });
        }
      }
    }
    return Array.from(map.values());
  }, [clients, filings, localCustomCols, periodKey, periodType]);

  const activeClients = useMemo(
    () => clients.filter((c) => c.trang_thai === 'Đang phục vụ'),
    [clients]
  );

  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    activeClients.forEach((c) => {
      if (c.nhan_vien?.trim()) set.add(c.nhan_vien.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [activeClients]);

  const activeRequiredCodes = useMemo(() => {
    if (periodType === 'year') return ['BCTC'];
    return ['GTGT', 'TNCN', 'TNDN'];
  }, [periodType]);

  // Build rows with status summary
  const allRows = useMemo(() => {
    return activeClients.map((client) => {
      const filing = client.docId ? periodFilingMap.get(client.docId) || null : null;
      const itemMap = new Map<string, AccountingTaxItem>();
      (filing?.items || []).forEach((it) => itemMap.set(it.code, it));

      const requiredCols = columns.filter(
        (col) => activeRequiredCodes.includes(col.code) || itemMap.has(col.code)
      );
      let completedCount = 0;
      let inProgressCount = 0;
      for (const col of requiredCols) {
        const status = itemMap.get(col.code)?.status || 'chua_lam';
        if (isTaxItemComplete(status)) completedCount += 1;
        else if (status === 'dang_lam' || status === 'cho_ky') inProgressCount += 1;
      }
      const isRowComplete = requiredCols.length > 0 && completedCount === requiredCols.length;
      const tokenAlert = computeTokenExpiryAlert(client.token_ngay_het_han, tokenWarningDays);

      return {
        client,
        filing,
        itemMap,
        requiredCols,
        completedCount,
        totalRequired: requiredCols.length,
        inProgressCount,
        isRowComplete,
        tokenAlert,
      };
    });
  }, [activeClients, periodFilingMap, columns, activeRequiredCodes, tokenWarningDays]);

  // Base rows filtered by cycle, staff, and search (used to compute live status counts)
  const baseFilteredRows = useMemo(() => {
    const q = removeVietnameseTones(deferredSearchTerm.trim().toLowerCase());
    return allRows.filter((r) => {
      if (onlyMatchingCycle && periodType !== 'year') {
        const targetCycle = periodType === 'month' ? 'Tháng' : 'Quý';
        if (r.client.ky_ke_khai !== targetCycle) return false;
      }
      if (staffFilter !== 'all' && (r.client.nhan_vien || '').trim() !== staffFilter) return false;
      if (q) {
        const hay = removeVietnameseTones(
          `${r.client.mst} ${r.client.ten_cty} ${r.client.nhan_vien}`.toLowerCase()
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, onlyMatchingCycle, periodType, staffFilter, deferredSearchTerm]);

  const matchesRowStatusFilter = React.useCallback(
    (
      r: (typeof allRows)[number],
      mode: 'all' | 'pending' | 'in_progress_group' | 'done' | TaxFilingStatus,
      colScope: string
    ): boolean => {
      if (mode === 'all') return true;

      if (colScope !== 'required' && colScope !== 'any') {
        const cellStatus: TaxFilingStatus = r.itemMap.get(colScope)?.status || 'chua_lam';
        if (mode === 'done') return isTaxItemComplete(cellStatus);
        if (mode === 'pending') return !isTaxItemComplete(cellStatus);
        if (mode === 'in_progress_group') {
          return cellStatus === 'dang_lam' || cellStatus === 'cho_ky';
        }
        return cellStatus === mode;
      }

      const targetCols = colScope === 'any' ? columns : r.requiredCols;
      const statuses = targetCols.map((c) => r.itemMap.get(c.code)?.status || 'chua_lam');

      if (mode === 'done') {
        return targetCols.length > 0 && statuses.every((s) => isTaxItemComplete(s));
      }
      if (mode === 'pending') {
        return statuses.some((s) => !isTaxItemComplete(s));
      }
      if (mode === 'in_progress_group') {
        return statuses.some((s) => s === 'dang_lam' || s === 'cho_ky');
      }
      return statuses.some((s) => s === mode);
    },
    [columns]
  );

  const filteredRows = useMemo(() => {
    return baseFilteredRows.filter((r) =>
      matchesRowStatusFilter(r, statusFilter, statusColumnScope)
    );
  }, [baseFilteredRows, statusFilter, statusColumnScope, matchesRowStatusFilter]);

  const statusCounts = useMemo(() => {
    const counts: Record<
      'all' | 'pending' | 'in_progress_group' | 'done' | TaxFilingStatus,
      number
    > = {
      all: baseFilteredRows.length,
      pending: 0,
      in_progress_group: 0,
      done: 0,
      chua_lam: 0,
      dang_lam: 0,
      cho_ky: 0,
      da_nop: 0,
      khong_phat_sinh: 0,
    };

    for (const r of baseFilteredRows) {
      if (matchesRowStatusFilter(r, 'done', statusColumnScope)) counts.done += 1;
      if (matchesRowStatusFilter(r, 'pending', statusColumnScope)) counts.pending += 1;
      if (matchesRowStatusFilter(r, 'in_progress_group', statusColumnScope)) {
        counts.in_progress_group += 1;
      }
      for (const st of TAX_STATUS_ORDER) {
        if (matchesRowStatusFilter(r, st, statusColumnScope)) counts[st] += 1;
      }
    }
    return counts;
  }, [baseFilteredRows, statusColumnScope, matchesRowStatusFilter]);

  const summary = useMemo(() => {
    const total = baseFilteredRows.length;
    const done = baseFilteredRows.filter((r) => r.isRowComplete).length;
    const inProgress = baseFilteredRows.filter((r) => !r.isRowComplete && r.inProgressCount > 0).length;
    const notStarted = total - done - inProgress;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, inProgress, notStarted, pct };
  }, [baseFilteredRows]);

  const hasActiveFilters =
    statusFilter !== 'all' ||
    statusColumnScope !== 'required' ||
    staffFilter !== 'all' ||
    onlyMatchingCycle ||
    searchTerm.trim() !== '';

  const resetFilters = () => {
    setStatusFilter('all');
    setStatusColumnScope('required');
    setStaffFilter('all');
    setOnlyMatchingCycle(false);
    setSearchTerm('');
  };

  const handleCycleCellStatus = async (
    client: AccountingClient,
    filing: AccountingTaxFiling | null,
    col: TaxColumnDef
  ) => {
    if (!client.docId) return;
    const cellKey = `${client.docId}_${col.code}`;
    if (savingCellKey === cellKey) return;

    const existingItems = filing?.items ? filing.items.map((it) => ({ ...it })) : [];
    const idx = existingItems.findIndex((it) => it.code === col.code);
    const currentStatus: TaxFilingStatus = idx >= 0 ? existingItems[idx].status : 'chua_lam';
    const nextStatus = getNextTaxStatus(currentStatus);

    const updatedItem: AccountingTaxItem =
      idx >= 0
        ? {
            ...existingItems[idx],
            label: col.label,
            status: nextStatus,
            ngay_nop:
              nextStatus === 'da_nop'
                ? existingItems[idx].ngay_nop || getTodayIsoDate()
                : existingItems[idx].ngay_nop,
          }
        : {
            code: col.code,
            label: col.label,
            status: nextStatus,
            ngay_nop: nextStatus === 'da_nop' ? getTodayIsoDate() : '',
            so_tien_thue: 0,
            ghi_chu: '',
          };

    if (idx >= 0) existingItems[idx] = updatedItem;
    else existingItems.push(updatedItem);

    setSavingCellKey(cellKey);
    try {
      await onUpsertFiling(
        {
          client,
          periodType,
          periodKey,
          year,
          periodNumber,
          items: existingItems,
          auditSummary: `Cập nhật tờ khai ${col.label} (${periodLabel}) → ${TAX_STATUS_META[nextStatus].label}`,
        },
        filing
      );
    } finally {
      setSavingCellKey(null);
    }
  };

  const openCellEditor = (
    client: AccountingClient,
    filing: AccountingTaxFiling | null,
    col: TaxColumnDef,
    item?: AccountingTaxItem
  ) => {
    setEditingCell({
      client,
      filing,
      col,
      status: item?.status || 'chua_lam',
      ngay_nop: item?.ngay_nop || '',
      so_tien_thue: item?.so_tien_thue ? formatFee(item.so_tien_thue) : '',
      ghi_chu: item?.ghi_chu || '',
    });
  };

  const handleSaveCellDetail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCell || !editingCell.client.docId) return;
    setIsSavingDetail(true);
    try {
      const existingItems = editingCell.filing?.items
        ? editingCell.filing.items.map((it) => ({ ...it }))
        : [];
      const idx = existingItems.findIndex((it) => it.code === editingCell.col.code);
      const nextItem: AccountingTaxItem = {
        code: editingCell.col.code,
        label: editingCell.col.label,
        status: editingCell.status,
        ngay_nop:
          editingCell.status === 'da_nop'
            ? editingCell.ngay_nop || getTodayIsoDate()
            : editingCell.ngay_nop,
        so_tien_thue: parseFee(editingCell.so_tien_thue),
        ghi_chu: editingCell.ghi_chu.trim(),
      };
      if (idx >= 0) existingItems[idx] = nextItem;
      else existingItems.push(nextItem);

      await onUpsertFiling(
        {
          client: editingCell.client,
          periodType,
          periodKey,
          year,
          periodNumber,
          items: existingItems,
          auditSummary: `Cập nhật chi tiết ${editingCell.col.label} (${periodLabel}) → ${TAX_STATUS_META[editingCell.status].label}`,
        },
        editingCell.filing
      );
      setEditingCell(null);
    } finally {
      setIsSavingDetail(false);
    }
  };

  const handleAddCustomColumn = (labelInput: string) => {
    const clean = labelInput.trim();
    if (!clean) return;
    const code = makeCustomTaxCode(clean);
    if (columns.some((c) => c.code === code || c.label.toLowerCase() === clean.toLowerCase())) {
      onNotify(`Loại tờ khai "${clean}" đã có trên bảng`, 'info');
      return;
    }
    const next = [...localCustomCols, { code, label: clean, isDefault: false }];
    setLocalCustomCols(next);
    try {
      window.localStorage.setItem(CUSTOM_TAX_COLS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    setNewColLabel('');
    setAddColModalOpen(false);
    onNotify(`Đã thêm cột tờ khai "${clean}"`, 'success');
  };

  const currentYear = new Date().getFullYear();
  const yearOptions = [currentYear - 2, currentYear - 1, currentYear, currentYear + 1];

  if (isLoading && clients.length === 0) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-white border border-[#E2E8F0] rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-96 bg-white border border-[#E2E8F0] rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem-12px)] lg:h-[calc(100vh-4rem-12px)] flex flex-col gap-3">
      {/* Period Selector & Statutory Deadline Banner */}
      <div className="shrink-0 bg-white border border-[#E2E8F0] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
            {(
              [
                { key: 'quarter', label: 'Theo Quý' },
                { key: 'month', label: 'Theo Tháng' },
                { key: 'year', label: 'BCTC Năm' },
              ] as Array<{ key: TaxFilingPeriodType; label: string }>
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => handleSwitchPeriodType(opt.key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  periodType === opt.key
                    ? 'bg-white text-[#1D4ED8] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {periodType === 'quarter' && (
            <select
              value={periodNumber}
              onChange={(e) => setPeriodNumber(Number(e.target.value))}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A]"
            >
              {[1, 2, 3, 4].map((q) => (
                <option key={q} value={q}>
                  Quý {q}
                </option>
              ))}
            </select>
          )}

          {periodType === 'month' && (
            <select
              value={periodNumber}
              onChange={(e) => setPeriodNumber(Number(e.target.value))}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A]"
            >
              {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                <option key={m} value={m}>
                  Tháng {String(m).padStart(2, '0')}
                </option>
              ))}
            </select>
          )}

          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="px-3 py-1.5 text-xs font-semibold font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A]"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                Năm {y}
              </option>
            ))}
          </select>
        </div>

        <div
          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold tabular-nums ${
            statutoryDeadline.isOverdue
              ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#DC2626]'
              : statutoryDeadline.isSoon
              ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
              : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
          }`}
        >
          <CalendarClock className="w-4 h-4 shrink-0" />
          <span>{statutoryDeadline.label}</span>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`text-left border rounded-xl p-4 transition-colors ${
            statusFilter === 'all'
              ? 'bg-white border-[#1D4ED8]'
              : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="text-xs font-medium text-[#64748B]">DN đang phục vụ ({periodLabel})</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
              {summary.total}
            </span>
            <span className="text-xs text-[#64748B] tabular-nums">
              · {summary.pct}% hoàn tất
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusColumnScope('required');
            setStatusFilter((p) => (p === 'done' ? 'all' : 'done'));
          }}
          className={`text-left border rounded-xl p-4 transition-colors ${
            statusFilter === 'done'
              ? 'bg-[#F0FDF4] border-[#86EFAC]'
              : 'bg-white border-[#E2E8F0] hover:border-[#BBF7D0]'
          }`}
        >
          <div className="text-xs font-medium text-[#15803D]">Đã hoàn tất đủ tờ khai</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#16A34A]">
            {summary.done}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusColumnScope('required');
            setStatusFilter((p) => (p === 'in_progress_group' ? 'all' : 'in_progress_group'));
          }}
          className={`text-left border rounded-xl p-4 transition-colors ${
            statusFilter === 'in_progress_group'
              ? 'bg-[#EFF6FF] border-[#93C5FD]'
              : 'bg-white border-[#E2E8F0] hover:border-[#BFDBFE]'
          }`}
        >
          <div className="text-xs font-medium text-[#1D4ED8]">Đang làm / Chờ khách ký</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#1D4ED8]">
            {summary.inProgress}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusColumnScope('required');
            setStatusFilter((p) => (p === 'pending' ? 'all' : 'pending'));
          }}
          className={`text-left border rounded-xl p-4 transition-colors ${
            statusFilter === 'pending'
              ? 'bg-[#FFF1F2] border-[#FDA4AF]'
              : 'bg-white border-[#E2E8F0] hover:border-[#FECDD3]'
          }`}
        >
          <div className="text-xs font-medium text-[#BE123C]">Còn tờ khai chưa nộp</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#DC2626]">
            {summary.total - summary.done}
          </div>
        </button>
      </div>

      {/* Main Matrix Card */}
      <div className="flex-1 min-h-[380px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Toolbar */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm MST, tên công ty, nhân viên..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </div>

            {periodType !== 'year' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-[#334155] cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={onlyMatchingCycle}
                  onChange={(e) => setOnlyMatchingCycle(e.target.checked)}
                  className="accent-[#1D4ED8] rounded"
                />
                <span>
                  Chỉ DN kê khai theo {periodType === 'month' ? 'Tháng' : 'Quý'}
                </span>
              </label>
            )}

            {staffOptions.length > 0 && (
              <select
                value={staffFilter}
                onChange={(e) => setStaffFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#334155]"
              >
                <option value="all">Mọi nhân viên</option>
                {staffOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>Xóa lọc</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAddColModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Thêm loại tờ khai</span>
            </button>

            <button
              type="button"
              onClick={() => {
                exportAccountingTaxExcel(
                  periodLabel,
                  columns,
                  filteredRows.map((r) => ({
                    client: r.client,
                    filing: r.filing,
                    tokenAlert: r.tokenAlert,
                  }))
                );
                onNotify(`Đã xuất Excel tiến độ kê khai ${periodLabel}`, 'success');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
              <span>Xuất Excel</span>
            </button>
          </div>
        </div>

        {/* Dedicated Status Filter Mode Strip */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#F8FAFC]/85 border-b border-[#E2E8F0] flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#334155] shrink-0 mr-1">
            <Filter className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
            <span>Lọc trạng thái:</span>
          </div>

          <select
            value={statusColumnScope}
            onChange={(e) => setStatusColumnScope(e.target.value)}
            aria-label="Phạm vi tờ khai áp dụng bộ lọc trạng thái"
            className="px-2.5 py-1 text-xs font-medium bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
          >
            <option value="required">Các tờ khai chính kỳ này</option>
            <option value="any">Bất kỳ cột tờ khai nào</option>
            {columns.map((col) => (
              <option key={col.code} value={col.code}>
                Riêng cột: {col.label}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  key: 'all',
                  label: 'Tất cả',
                  activeClass: 'bg-[#0F172A] text-white border-[#0F172A]',
                  idleClass: 'bg-white text-[#334155] border-[#E2E8F0] hover:bg-[#F1F5F9]',
                },
                {
                  key: 'pending',
                  label: 'Còn chưa nộp',
                  activeClass: 'bg-[#DC2626] text-white border-[#DC2626]',
                  idleClass: 'bg-white text-[#BE123C] border-[#FECDD3] hover:bg-[#FFF1F2]',
                },
                {
                  key: 'chua_lam',
                  label: 'Chưa làm',
                  activeClass: 'bg-[#475569] text-white border-[#475569]',
                  idleClass: 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F1F5F9]',
                },
                {
                  key: 'dang_lam',
                  label: 'Đang làm',
                  activeClass: 'bg-[#1D4ED8] text-white border-[#1D4ED8]',
                  idleClass: 'bg-white text-[#1D4ED8] border-[#BFDBFE] hover:bg-[#EFF6FF]',
                },
                {
                  key: 'cho_ky',
                  label: 'Chờ khách ký',
                  activeClass: 'bg-[#D97706] text-white border-[#D97706]',
                  idleClass: 'bg-white text-[#B45309] border-[#FDE68A] hover:bg-[#FFFBEB]',
                },
                {
                  key: 'da_nop',
                  label: 'Đã nộp',
                  activeClass: 'bg-[#16A34A] text-white border-[#16A34A]',
                  idleClass: 'bg-white text-[#15803D] border-[#BBF7D0] hover:bg-[#F0FDF4]',
                },
                {
                  key: 'khong_phat_sinh',
                  label: 'KPS',
                  activeClass: 'bg-[#334155] text-white border-[#334155]',
                  idleClass: 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F1F5F9]',
                },
                {
                  key: 'done',
                  label: 'Hoàn tất đủ',
                  activeClass: 'bg-[#15803D] text-white border-[#15803D]',
                  idleClass: 'bg-white text-[#15803D] border-[#86EFAC] hover:bg-[#F0FDF4]',
                },
              ] as Array<{
                key: 'all' | 'pending' | 'done' | TaxFilingStatus;
                label: string;
                activeClass: string;
                idleClass: string;
              }>
            ).map((opt) => {
              const isActive = statusFilter === opt.key;
              const cnt = statusCounts[opt.key];
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() =>
                    setStatusFilter((prev) => (prev === opt.key && opt.key !== 'all' ? 'all' : opt.key))
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] font-semibold rounded-md border transition-colors whitespace-nowrap ${
                    isActive ? opt.activeClass : opt.idleClass
                  }`}
                >
                  <span>{opt.label}</span>
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      isActive ? 'opacity-90' : 'opacity-75'
                    }`}
                  >
                    ({cnt})
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Instruction strip */}
        <div className="px-4 sm:px-5 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
          <span>
            Bấm trực tiếp vào từng ô để chuyển nhanh trạng thái: <strong>Chưa làm → Đang làm → Chờ ký → Đã nộp → KPS</strong>. Bấm biểu tượng bút để nhập ngày nộp, số thuế & ghi chú.
          </span>
          <span className="font-mono tabular-nums text-[#334155]">
            Hiển thị {filteredRows.length} / {baseFilteredRows.length} doanh nghiệp
          </span>
        </div>

        {/* Matrix Table */}
        {filteredRows.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <CheckCircle2 className="w-8 h-8 text-[#94A3B8] mx-auto mb-2.5" />
            <p className="text-sm font-medium text-[#0F172A]">
              {activeClients.length === 0
                ? 'Chưa có doanh nghiệp "Đang phục vụ" trong danh sách Khách hàng Kế toán'
                : 'Không có doanh nghiệp nào khớp bộ lọc trạng thái hiện tại'}
            </p>
            <p className="text-xs text-[#64748B] mt-1">
              Thêm doanh nghiệp ở mục Khách hàng Kế toán hoặc bấm đặt lại bộ lọc để xem toàn bộ danh sách.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Xem toàn bộ danh sách</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                  <th className="py-3 px-4 min-w-[260px]">Doanh nghiệp & Token</th>
                  <th className="py-3 px-2.5 whitespace-nowrap text-center">Kỳ / NV</th>
                  {columns.map((col) => {
                    const isScopedCol = statusColumnScope === col.code;
                    return (
                      <th
                        key={col.code}
                        className={`py-3 px-2.5 text-center whitespace-nowrap min-w-[132px] transition-colors ${
                          isScopedCol ? 'bg-[#EFF6FF] text-[#1D4ED8]' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setStatusColumnScope((prev) =>
                              prev === col.code ? 'required' : col.code
                            )
                          }
                          title={
                            isScopedCol
                              ? 'Đang lọc theo cột này — bấm để quay lại tất cả tờ khai kỳ này'
                              : `Bấm để lọc trạng thái riêng theo cột ${col.label}`
                          }
                          className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-[#1D4ED8]"
                        >
                          <span>{col.label}</span>
                          {isScopedCol && <Filter className="w-3 h-3 shrink-0" />}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {filteredRows.map((row) => {
                  const rowId = row.client.docId || row.client.mst;
                  return (
                    <tr key={rowId} className="hover:bg-[#F8FAFC]/70">
                      <td className="py-3 px-4 align-top max-w-[300px]">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                            {row.client.mst}
                          </span>
                          {row.isRowComplete && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                          )}
                        </div>
                        <div
                          className="font-semibold text-[#0F172A] leading-snug mt-0.5 truncate"
                          title={row.client.ten_cty}
                        >
                          {row.client.ten_cty}
                        </div>
                        {/* Inline Token expiry warning right inside tax progress matrix */}
                        {row.tokenAlert.needsAttention && (
                          <button
                            type="button"
                            onClick={onNavigateTokens}
                            className={`mt-1 inline-flex items-center gap-1 text-[11px] font-semibold hover:underline ${
                              row.tokenAlert.level === 'expired'
                                ? 'text-[#DC2626]'
                                : 'text-[#B45309]'
                            }`}
                          >
                            {row.tokenAlert.level === 'expired' ? (
                              <AlertCircle className="w-3 h-3 shrink-0" />
                            ) : (
                              <BellRing className="w-3 h-3 shrink-0" />
                            )}
                            <span>Token {row.tokenAlert.shortLabel}</span>
                          </button>
                        )}
                      </td>

                      <td className="py-3 px-2.5 align-top text-center whitespace-nowrap">
                        <div className="font-medium text-[#334155]">{row.client.ky_ke_khai}</div>
                        <div className="text-[11px] text-[#64748B] truncate max-w-[96px]">
                          {row.client.nhan_vien || '—'}
                        </div>
                      </td>

                      {columns.map((col) => {
                        const item = row.itemMap.get(col.code);
                        const status: TaxFilingStatus = item?.status || 'chua_lam';
                        const meta = TAX_STATUS_META[status];
                        const cellKey = `${row.client.docId}_${col.code}`;
                        const isSaving = savingCellKey === cellKey;

                        return (
                          <td key={col.code} className="py-2.5 px-2 align-top text-center">
                            <div className="inline-flex items-stretch rounded-md border overflow-hidden w-full max-w-[144px] mx-auto shadow-2xs border-transparent">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() =>
                                  handleCycleCellStatus(row.client, row.filing, col)
                                }
                                title="Bấm để chuyển nhanh trạng thái tờ khai"
                                className={`flex-1 px-2 py-1.5 text-[11px] font-semibold border border-r-0 rounded-l-md transition-colors truncate ${meta.bgClass} ${meta.textClass} ${meta.borderClass} disabled:opacity-60`}
                              >
                                {isSaving ? '...' : meta.shortLabel}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openCellEditor(row.client, row.filing, col, item)
                                }
                                title="Chi tiết ngày nộp, số thuế & ghi chú"
                                className={`px-1.5 py-1.5 border rounded-r-md transition-colors ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            </div>

                            {(item?.ngay_nop || (item?.so_tien_thue || 0) > 0 || item?.ghi_chu) && (
                              <div className="mt-1 text-[10.5px] text-[#64748B] leading-tight space-y-0.5">
                                {item?.ngay_nop && (
                                  <div className="font-mono tabular-nums">
                                    {formatDateDisplay(item.ngay_nop)}
                                  </div>
                                )}
                                {(item?.so_tien_thue || 0) > 0 && (
                                  <div className="font-mono tabular-nums text-[#0F172A] font-medium">
                                    {formatFee(item!.so_tien_thue)}đ
                                  </div>
                                )}
                                {item?.ghi_chu && (
                                  <div className="truncate max-w-[136px] mx-auto" title={item.ghi_chu}>
                                    {item.ghi_chu}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Custom Tax Declaration Modal */}
      {addColModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                Thêm loại tờ khai theo dõi mới
              </h3>
              <button
                type="button"
                onClick={() => setAddColModalOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Tên loại tờ khai / báo cáo
                </label>
                <input
                  type="text"
                  value={newColLabel}
                  onChange={(e) => setNewColLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomColumn(newColLabel);
                    }
                  }}
                  placeholder="VD: BHXH, Thuế Môn bài, QT Thuế TNDN..."
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <div className="text-[11px] font-medium text-[#64748B] mb-2">
                  Gợi ý thêm nhanh:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {CUSTOM_TAX_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => handleAddCustomColumn(s)}
                      className="px-2.5 py-1 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] border border-[#E2E8F0] rounded-md transition-colors"
                    >
                      + {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddColModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] rounded-lg"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={!newColLabel.trim()}
                  onClick={() => handleAddCustomColumn(newColLabel)}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-50"
                >
                  Thêm cột vào bảng
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cell Detail Modal */}
      {editingCell && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                  {editingCell.col.label} · {periodLabel}
                </h3>
                <p className="text-xs text-[#64748B] truncate mt-0.5">
                  <span className="font-mono text-[#1D4ED8]">{editingCell.client.mst}</span> ·{' '}
                  {editingCell.client.ten_cty}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCellDetail} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Trạng thái kê khai
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {TAX_STATUS_ORDER.map((st) => {
                    const meta = TAX_STATUS_META[st];
                    const selected = editingCell.status === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          setEditingCell((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  status: st,
                                  ngay_nop:
                                    st === 'da_nop'
                                      ? prev.ngay_nop || getTodayIsoDate()
                                      : prev.ngay_nop,
                                }
                              : null
                          )
                        }
                        className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors ${
                          selected
                            ? `${meta.bgClass} ${meta.textClass} border-[#1D4ED8] ring-2 ring-[#1D4ED8]/15`
                            : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Ngày nộp tờ khai
                  </label>
                  <input
                    type="date"
                    value={editingCell.ngay_nop}
                    onChange={(e) =>
                      setEditingCell((prev) =>
                        prev ? { ...prev, ngay_nop: e.target.value } : null
                      )
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Số thuế phát sinh (VNĐ)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editingCell.so_tien_thue}
                    onChange={(e) => {
                      const num = parseFee(e.target.value);
                      setEditingCell((prev) =>
                        prev ? { ...prev, so_tien_thue: num > 0 ? formatFee(num) : '' } : null
                      );
                    }}
                    placeholder="0"
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Ghi chú nghiệp vụ
                </label>
                <textarea
                  rows={2}
                  value={editingCell.ghi_chu}
                  onChange={(e) =>
                    setEditingCell((prev) =>
                      prev ? { ...prev, ghi_chu: e.target.value } : null
                    )
                  }
                  placeholder="VD: Chờ khách gửi sao kê ngân hàng, đã nộp lần 1..."
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCell(null)}
                  className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingDetail}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
                >
                  {isSavingDetail ? 'Đang lưu...' : 'Lưu tiến độ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
