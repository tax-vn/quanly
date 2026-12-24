import React, { useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  Briefcase,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Image,
  Layers,
  ListFilter,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  AccountingClient,
  AccountingDebt,
  CompanyClosureRecord,
  JobRecord,
  ToastItem,
} from '../types';
import {
  buildConsolidatedDebtReminderMessage,
  buildPeriodKey,
  buildSingleDebtReminderMessage,
  buildUnifiedAccountingDebts,
  DebtExcelParseResult,
  DebtImportMode,
  downloadAccountingDebtExcelTemplate,
  exportAccountingDebtsExcel,
  formatPeriodLabel,
  getBillingDueDateIso,
  getDefaultTaxPeriod,
  groupUnifiedDebtsByMst,
  normalizeMst,
  parseAccountingDebtExcelFile,
  ParsedDebtCompanySummary,
  UnifiedDebtItem,
} from '../utils/accountingHelpers';
import {
  formatDateDisplay,
  formatFee,
  getTodayIsoDate,
  isSafeHttpUrl,
  parseFee,
  removeVietnameseTones,
} from '../utils/formatters';
import { buildCompanyDispositionMap } from '../utils/taxSuspensionTracker';
import { AccountingDebtImportModal } from './AccountingDebtImportModal';
import { DrivePickerModal } from './DrivePickerModal';

interface AccountingDebtViewProps {
  clients: AccountingClient[];
  debts: AccountingDebt[];
  jobs: JobRecord[];
  companyClosures?: CompanyClosureRecord[];
  isLoading: boolean;
  onGenerateBatch: (
    entries: Array<{
      client: AccountingClient;
      periodType: 'month' | 'quarter';
      periodKey: string;
      periodLabel: string;
      han_thu: string;
      phi_dinh_ky: number;
      phi_phat_sinh?: number;
      ghi_chu?: string;
    }>,
    periodLabel: string
  ) => Promise<void>;
  onSaveDebt: (
    payload: {
      client: AccountingClient;
      periodType: 'month' | 'quarter';
      periodKey: string;
      periodLabel: string;
      han_thu: string;
      phi_dinh_ky: number;
      phi_phat_sinh: number;
      da_thu: number;
      ngay_thu: string;
      ghi_chu: string;
      invoice_link?: string;
    },
    existingDebt?: AccountingDebt | null
  ) => Promise<void>;
  onRecordAccountingPayment: (
    debt: AccountingDebt,
    input: {
      da_thu: number;
      ngay_thu: string;
      ghi_chu: string;
      addedAmount: number;
      invoice_link?: string;
    }
  ) => Promise<void>;
  onQuickUpdateInvoiceLink: (debt: AccountingDebt, invoiceLink: string) => Promise<void>;
  onDeleteDebt: (debt: AccountingDebt) => void;
  onBulkDeleteDebts: (
    debtsToDelete: AccountingDebt[],
    reasonLabel: string,
    onDone?: () => void
  ) => void;
  onImportExcel: (options: {
    selectedCompanies: ParsedDebtCompanySummary[];
    allExcelCompanies: ParsedDebtCompanySummary[];
    importMode: DebtImportMode;
    consolidatedLabel: string;
    autoCreateMissingClients: boolean;
    settlePaidImportedDebts: boolean;
    filename: string;
    onProgress?: (label: string) => void;
  }) => Promise<void>;
  onOpenJobDebtPayment: (jobIndex: number) => void;
  driveAccessToken: string | null;
  driveAccountEmail: string | null;
  isConnectingDrive: boolean;
  onConnectDrive: () => Promise<void>;
  onDisconnectDrive: () => Promise<void>;
  onDriveTokenExpired: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

export const AccountingDebtView: React.FC<AccountingDebtViewProps> = ({
  clients,
  debts,
  jobs,
  companyClosures = [],
  isLoading,
  onGenerateBatch,
  onSaveDebt,
  onRecordAccountingPayment,
  onQuickUpdateInvoiceLink,
  onDeleteDebt,
  onBulkDeleteDebts,
  onImportExcel,
  onOpenJobDebtPayment,
  driveAccessToken,
  driveAccountEmail,
  isConnectingDrive,
  onConnectDrive,
  onDisconnectDrive,
  onDriveTokenExpired,
  onNotify,
}) => {
  const dispositionMap = useMemo(
    () => buildCompanyDispositionMap(jobs, clients, companyClosures),
    [jobs, clients, companyClosures]
  );

  const clientByMst = useMemo(() => {
    const map = new Map<string, AccountingClient>();
    for (const c of clients) {
      const key = normalizeMst(c.mst);
      if (key && !map.has(key)) map.set(key, c);
    }
    return map;
  }, [clients]);

  const getCompanyClosureTag = (mst: string): { label: string; colorClass: string } | null => {
    const key = normalizeMst(mst);
    if (!key) return null;
    const disp = dispositionMap.get(key);
    if (disp) {
      if (disp.outcome === 'dang_giai_the') {
        return { label: 'Đang giải thể · Ngừng tạo phí mới', colorClass: 'text-[#4338CA]' };
      }
      if (disp.outcome === 'bo_luon') {
        return { label: 'Bỏ luôn · Giữ nợ cũ', colorClass: 'text-[#9F1239]' };
      }
      return { label: 'Đã giải thể · Giữ nợ cũ', colorClass: 'text-[#475569]' };
    }
    const client = clientByMst.get(key);
    if (client?.trang_thai === 'Ngừng dịch vụ') {
      return { label: 'Ngừng dịch vụ · Giữ nợ cũ', colorClass: 'text-[#64748B]' };
    }
    return null;
  };
  const [viewMode, setViewMode] = useState<'detail' | 'grouped'>('detail');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'accounting' | 'jobs'>('all');
  const [statusFilter, setStatusFilter] = useState<'open' | 'unpaid' | 'advance' | 'all' | 'paid'>(
    'open'
  );
  const [periodFilter, setPeriodFilter] = useState<string>('all');
  const [staffFilter, setStaffFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedDebtIds, setSelectedDebtIds] = useState<Record<string, boolean>>({});
  const [showBulkDeleteMenu, setShowBulkDeleteMenu] = useState(false);

  // Excel Debt Import state
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [excelParseResult, setExcelParseResult] = useState<DebtExcelParseResult | null>(null);
  const [isParsingExcel, setIsParsingExcel] = useState(false);

  const handleSelectDebtExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsParsingExcel(true);
    try {
      const parsed = await parseAccountingDebtExcelFile(file, clients);
      if (parsed.companies.length === 0) {
        onNotify(
          'Không đọc được dữ liệu công nợ từ file Excel',
          'warning',
          parsed.warnings[0] || 'Vui lòng kiểm tra file có cột Mã số / MST và Công nợ.'
        );
        return;
      }
      setExcelParseResult(parsed);
    } catch (err) {
      onNotify(
        'Lỗi đọc file Excel công nợ',
        'error',
        err instanceof Error ? err.message : 'Định dạng file không hợp lệ.'
      );
    } finally {
      setIsParsingExcel(false);
    }
  };

  // Batch generator modal
  const defQuarter = useMemo(() => getDefaultTaxPeriod('quarter'), []);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchPeriodType, setBatchPeriodType] = useState<'month' | 'quarter'>('quarter');
  const [batchYear, setBatchYear] = useState<number>(defQuarter.year);
  const [batchPeriodNumber, setBatchPeriodNumber] = useState<number>(defQuarter.periodNumber);
  const [batchDueDate, setBatchDueDate] = useState<string>(() =>
    getBillingDueDateIso('quarter', defQuarter.year, defQuarter.periodNumber)
  );
  const [batchIncludeAllCycles, setBatchIncludeAllCycles] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState<Record<string, boolean>>({});
  const [batchFeeOverrides, setBatchFeeOverrides] = useState<Record<string, string>>({});
  const [isGeneratingBatch, setIsGeneratingBatch] = useState(false);

  // Single add/edit accounting debt or customer prepayment modal
  const [debtFormModalOpen, setDebtFormModalOpen] = useState(false);
  const [debtFormMode, setDebtFormMode] = useState<'fee' | 'advance'>('fee');
  const [editingDebt, setEditingDebt] = useState<AccountingDebt | null>(null);
  const [debtForm, setDebtForm] = useState({
    clientId: '',
    periodType: 'quarter' as 'month' | 'quarter',
    year: defQuarter.year,
    periodNumber: defQuarter.periodNumber,
    customLabel: '',
    han_thu: getBillingDueDateIso('quarter', defQuarter.year, defQuarter.periodNumber),
    phi_dinh_ky: '',
    phi_phat_sinh: '',
    da_thu: '',
    ngay_thu: '',
    ghi_chu: '',
    invoice_link: '',
  });
  const [isSavingDebt, setIsSavingDebt] = useState(false);

  // Partial payment modal for accounting debts
  const [paymentTarget, setPaymentTarget] = useState<AccountingDebt | null>(null);
  const [paymentAddInput, setPaymentAddInput] = useState('');
  const [paymentIncludeVat8, setPaymentIncludeVat8] = useState(false);
  const [paymentDate, setPaymentDate] = useState(getTodayIsoDate());
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentInvoiceLink, setPaymentInvoiceLink] = useState('');
  const [isSavingPayment, setIsSavingPayment] = useState(false);

  // Quick Google Drive invoice photo link modal
  const [invoiceEditTarget, setInvoiceEditTarget] = useState<AccountingDebt | null>(null);
  const [invoiceLinkInput, setInvoiceLinkInput] = useState('');
  const [isSavingInvoiceLink, setIsSavingInvoiceLink] = useState(false);
  const [drivePickerMode, setDrivePickerMode] = useState<
    null | 'debt_form' | 'payment' | 'quick_invoice'
  >(null);

  // Build unified list (accounting periodic debts + live MST-matched Jobs debts)
  const allUnifiedItems = useMemo(
    () => buildUnifiedAccountingDebts(clients, debts, jobs),
    [clients, debts, jobs]
  );

  const periodOptions = useMemo(() => {
    const map = new Map<string, string>();
    debts.forEach((d) => {
      if (d.periodKey && d.periodLabel) map.set(d.periodKey, d.periodLabel);
    });
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [debts]);

  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    allUnifiedItems.forEach((item) => {
      if (item.nhan_vien?.trim()) set.add(item.nhan_vien.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [allUnifiedItems]);

  const filteredItems = useMemo(() => {
    const q = removeVietnameseTones(deferredSearchTerm.trim().toLowerCase());
    return allUnifiedItems
      .filter((item) => {
        if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
        if (statusFilter === 'open' && item.con_no === 0) return false;
        if (statusFilter === 'unpaid' && item.con_no <= 0) return false;
        if (statusFilter === 'advance' && item.con_no >= 0) return false;
        if (statusFilter === 'paid' && item.con_no !== 0) return false;
        if (periodFilter !== 'all') {
          if (item.source === 'accounting' && item.periodKey !== periodFilter) return false;
          if (item.source === 'jobs' && sourceFilter === 'accounting') return false;
        }
        if (staffFilter !== 'all' && (item.nhan_vien || '').trim() !== staffFilter) return false;
        if (q) {
          const hay = removeVietnameseTones(
            `${item.mst} ${item.ten_cty} ${item.ten_khach} ${item.sdt} ${item.periodLabel} ${item.description} ${item.ghi_chu}`.toLowerCase()
          );
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Positive receivables first (largest first), then negative advances (largest advance first), then 0
        const aRank = a.con_no > 0 ? 0 : a.con_no < 0 ? 1 : 2;
        const bRank = b.con_no > 0 ? 0 : b.con_no < 0 ? 1 : 2;
        if (aRank !== bRank) return aRank - bRank;
        if (aRank === 0 && b.con_no !== a.con_no) return b.con_no - a.con_no;
        if (aRank === 1 && a.con_no !== b.con_no) return a.con_no - b.con_no;
        return a.ten_cty.localeCompare(b.ten_cty, 'vi');
      });
  }, [allUnifiedItems, sourceFilter, statusFilter, periodFilter, staffFilter, deferredSearchTerm]);

  const groupedByMst = useMemo(() => groupUnifiedDebtsByMst(filteredItems), [filteredItems]);
  const allGroupedByMst = useMemo(() => groupUnifiedDebtsByMst(allUnifiedItems), [allUnifiedItems]);

  // Selection helpers for bulk deleting accounting debts
  const selectableFilteredDebts = useMemo(
    () =>
      filteredItems
        .filter((i) => i.source === 'accounting' && Boolean(i.accountingDebt?.docId))
        .map((i) => i.accountingDebt!),
    [filteredItems]
  );

  const excelImportedDebts = useMemo(
    () =>
      debts.filter(
        (d) =>
          Boolean(d.docId) &&
          (d.periodKey.startsWith('XL_') || d.periodKey === 'CONG_NO_HIEN_CO')
      ),
    [debts]
  );

  const selectedDebts = useMemo(
    () => debts.filter((d) => Boolean(d.docId && selectedDebtIds[d.docId])),
    [debts, selectedDebtIds]
  );

  const allFilteredDebtsSelected =
    selectableFilteredDebts.length > 0 &&
    selectableFilteredDebts.every((d) => Boolean(selectedDebtIds[d.docId!]));

  const toggleSelectAllFilteredDebts = () => {
    setSelectedDebtIds((prev) => {
      const next = { ...prev };
      if (allFilteredDebtsSelected) {
        selectableFilteredDebts.forEach((d) => {
          delete next[d.docId!];
        });
      } else {
        selectableFilteredDebts.forEach((d) => {
          next[d.docId!] = true;
        });
      }
      return next;
    });
  };

  const toggleSelectDebt = (docId: string) => {
    setSelectedDebtIds((prev) => {
      const next = { ...prev };
      if (next[docId]) delete next[docId];
      else next[docId] = true;
      return next;
    });
  };

  // Item-level reconciled KPIs:
  // Phải thu ròng = Nợ phí định kỳ Kế toán + Kéo từ Công việc & KH - Khách ứng trước (Dư âm)
  // (= Tổng phí - Tổng đã thu)
  const kpis = useMemo(() => {
    let receivableCompanyCount = 0;
    for (const group of allGroupedByMst) {
      if (group.totalRemainingDebt > 0) {
        receivableCompanyCount += 1;
      }
    }

    let accountingReceivable = 0;
    let totalAdvance = 0;
    let jobsRemaining = 0;
    let totalPaid = 0;
    let jobsCount = 0;
    let accountingUnpaidCount = 0;
    let advanceCount = 0;
    const advanceMstSet = new Set<string>();

    for (const item of allUnifiedItems) {
      totalPaid += item.da_thu;
      if (item.con_no < 0) {
        totalAdvance += Math.abs(item.con_no);
        advanceCount += 1;
        advanceMstSet.add(item.normalizedMst || item.mst);
      } else if (item.source === 'accounting') {
        if (item.con_no > 0) {
          accountingReceivable += item.con_no;
          accountingUnpaidCount += 1;
        }
      } else if (item.con_no > 0) {
        jobsRemaining += item.con_no;
        jobsCount += 1;
      }
    }

    const netReceivable = accountingReceivable + jobsRemaining - totalAdvance;

    return {
      netReceivable,
      totalAdvance,
      receivableCompanyCount,
      advanceCompanyCount: advanceMstSet.size,
      accountingReceivable,
      jobsRemaining,
      totalPaid,
      jobsCount,
      accountingUnpaidCount,
      advanceCount,
    };
  }, [allUnifiedItems, allGroupedByMst]);

  const copyMessage = (text: string, key: string, label: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      onNotify(`Đã sao chép ${label}`, 'success');
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    });
  };

  // Batch generator candidates
  const batchPeriodKey = useMemo(
    () => buildPeriodKey(batchPeriodType, batchYear, batchPeriodNumber),
    [batchPeriodType, batchYear, batchPeriodNumber]
  );
  const batchPeriodLabel = useMemo(
    () => formatPeriodLabel(batchPeriodType, batchYear, batchPeriodNumber),
    [batchPeriodType, batchYear, batchPeriodNumber]
  );

  const existingBatchClientIds = useMemo(() => {
    const set = new Set<string>();
    debts.forEach((d) => {
      if (d.periodKey === batchPeriodKey) set.add(d.clientId);
    });
    return set;
  }, [debts, batchPeriodKey]);

  const batchCandidates = useMemo(() => {
    const targetCycle = batchPeriodType === 'month' ? 'Tháng' : 'Quý';
    return clients.filter((c) => {
      if (!c.docId || c.trang_thai !== 'Đang phục vụ') return false;
      if (existingBatchClientIds.has(c.docId)) return false;
      if (!batchIncludeAllCycles && c.chu_ky_phi !== targetCycle) return false;
      return true;
    });
  }, [clients, batchPeriodType, existingBatchClientIds, batchIncludeAllCycles]);

  const openBatchModal = () => {
    const def = getDefaultTaxPeriod('quarter');
    setBatchPeriodType('quarter');
    setBatchYear(def.year);
    setBatchPeriodNumber(def.periodNumber);
    setBatchDueDate(getBillingDueDateIso('quarter', def.year, def.periodNumber));
    setBatchIncludeAllCycles(false);
    setBatchSelectedIds({});
    setBatchFeeOverrides({});
    setBatchModalOpen(true);
  };

  const handleBatchPeriodChange = (
    nextType: 'month' | 'quarter',
    nextYear: number,
    nextNum: number
  ) => {
    setBatchPeriodType(nextType);
    setBatchYear(nextYear);
    setBatchPeriodNumber(nextNum);
    setBatchDueDate(getBillingDueDateIso(nextType, nextYear, nextNum));
  };

  const handleConfirmBatch = async () => {
    const chosen = batchCandidates.filter((c) => {
      const id = c.docId!;
      return batchSelectedIds[id] !== false;
    });
    if (chosen.length === 0) {
      onNotify('Vui lòng chọn ít nhất 1 doanh nghiệp để khởi tạo công nợ', 'warning');
      return;
    }
    setIsGeneratingBatch(true);
    try {
      await onGenerateBatch(
        chosen.map((client) => {
          const overrideStr = batchFeeOverrides[client.docId!];
          const fee = overrideStr !== undefined ? parseFee(overrideStr) : client.phi_dich_vu;
          return {
            client,
            periodType: batchPeriodType,
            periodKey: batchPeriodKey,
            periodLabel: batchPeriodLabel,
            han_thu: batchDueDate,
            phi_dinh_ky: fee,
          };
        }),
        batchPeriodLabel
      );
      setBatchModalOpen(false);
    } finally {
      setIsGeneratingBatch(false);
    }
  };

  // Add / Edit single accounting debt or customer prepayment modal
  const openAddDebtModal = (mode: 'fee' | 'advance' = 'fee') => {
    const firstActive = clients.find((c) => c.trang_thai === 'Đang phục vụ') || clients[0];
    const pType: 'month' | 'quarter' = firstActive?.chu_ky_phi === 'Tháng' ? 'month' : 'quarter';
    const def = getDefaultTaxPeriod(pType);
    const todayIso = getTodayIsoDate();
    setEditingDebt(null);
    setDebtFormMode(mode);
    setDebtForm({
      clientId: firstActive?.docId || '',
      periodType: pType,
      year: def.year,
      periodNumber: def.periodNumber,
      customLabel:
        mode === 'advance'
          ? `Ứng trước phí dịch vụ (${formatDateDisplay(todayIso)})`
          : '',
      han_thu:
        mode === 'advance'
          ? todayIso
          : getBillingDueDateIso(pType, def.year, def.periodNumber),
      phi_dinh_ky:
        mode === 'advance'
          ? ''
          : firstActive?.phi_dich_vu
          ? formatFee(firstActive.phi_dich_vu)
          : '',
      phi_phat_sinh: '',
      da_thu: '',
      ngay_thu: mode === 'advance' ? todayIso : '',
      ghi_chu: '',
      invoice_link: '',
    });
    setDebtFormModalOpen(true);
  };

  const openEditDebtModal = (debt: AccountingDebt) => {
    const match = debt.periodKey.match(/^(\d{4})-(M|Q)(\d{1,2})$/);
    const y = match ? Number(match[1]) : defQuarter.year;
    const num = match ? Number(match[3]) : defQuarter.periodNumber;
    const isPureAdvance = debt.tong_phi === 0 && debt.da_thu > 0;
    setEditingDebt(debt);
    setDebtFormMode(isPureAdvance ? 'advance' : 'fee');
    setDebtForm({
      clientId: debt.clientId,
      periodType: debt.periodType,
      year: y,
      periodNumber: num,
      customLabel: debt.periodLabel || '',
      han_thu: debt.han_thu || '',
      phi_dinh_ky: debt.phi_dinh_ky ? formatFee(debt.phi_dinh_ky) : '',
      phi_phat_sinh: debt.phi_phat_sinh ? formatFee(debt.phi_phat_sinh) : '',
      da_thu: debt.da_thu ? formatFee(debt.da_thu) : '',
      ngay_thu: debt.ngay_thu || '',
      ghi_chu: debt.ghi_chu || '',
      invoice_link: debt.invoice_link || '',
    });
    setDebtFormModalOpen(true);
  };

  const handleSaveSingleDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = clients.find((c) => c.docId === debtForm.clientId);
    if (!client) {
      onNotify('Vui lòng chọn doanh nghiệp khách hàng kế toán', 'warning');
      return;
    }
    const cleanInvoiceLink = debtForm.invoice_link.trim();
    if (cleanInvoiceLink && !isSafeHttpUrl(cleanInvoiceLink)) {
      onNotify('Link Google Drive hóa đơn không hợp lệ (cần bắt đầu bằng https://)', 'warning');
      return;
    }

    if (debtFormMode === 'advance') {
      const advanceAmount = parseFee(debtForm.da_thu);
      if (advanceAmount <= 0) {
        onNotify('Vui lòng nhập số tiền khách ứng trước lớn hơn 0', 'warning');
        return;
      }
      const receivedDate = debtForm.ngay_thu || getTodayIsoDate();
      const pKey = editingDebt
        ? editingDebt.periodKey
        : `UT_${Date.now().toString(36).toUpperCase()}`;
      const pLabel =
        debtForm.customLabel.trim() ||
        `Ứng trước phí dịch vụ (${formatDateDisplay(receivedDate)})`;

      setIsSavingDebt(true);
      try {
        await onSaveDebt(
          {
            client,
            periodType: client.chu_ky_phi === 'Tháng' ? 'month' : 'quarter',
            periodKey: pKey,
            periodLabel: pLabel,
            han_thu: receivedDate,
            phi_dinh_ky: 0,
            phi_phat_sinh: 0,
            da_thu: advanceAmount,
            ngay_thu: receivedDate,
            ghi_chu: debtForm.ghi_chu,
            invoice_link: cleanInvoiceLink,
          },
          editingDebt
        );
        setDebtFormModalOpen(false);
      } finally {
        setIsSavingDebt(false);
      }
      return;
    }

    const pKey = editingDebt
      ? editingDebt.periodKey
      : buildPeriodKey(debtForm.periodType, debtForm.year, debtForm.periodNumber);
    const pLabel = editingDebt
      ? editingDebt.periodLabel
      : formatPeriodLabel(debtForm.periodType, debtForm.year, debtForm.periodNumber);
    const paidAmount = parseFee(debtForm.da_thu);

    setIsSavingDebt(true);
    try {
      await onSaveDebt(
        {
          client,
          periodType: debtForm.periodType,
          periodKey: pKey,
          periodLabel: pLabel,
          han_thu: debtForm.han_thu,
          phi_dinh_ky: parseFee(debtForm.phi_dinh_ky),
          phi_phat_sinh: parseFee(debtForm.phi_phat_sinh),
          da_thu: paidAmount,
          ngay_thu: paidAmount > 0 ? debtForm.ngay_thu || getTodayIsoDate() : debtForm.ngay_thu,
          ghi_chu: debtForm.ghi_chu,
          invoice_link: cleanInvoiceLink,
        },
        editingDebt
      );
      setDebtFormModalOpen(false);
    } finally {
      setIsSavingDebt(false);
    }
  };

  // Partial payment (or overpayment -> customer advance) modal handlers
  const openAccountingPayment = (debt: AccountingDebt) => {
    const remaining = Math.max(0, debt.tong_phi - debt.da_thu);
    setPaymentTarget(debt);
    setPaymentAddInput(remaining > 0 ? formatFee(remaining) : '');
    setPaymentIncludeVat8(false);
    setPaymentDate(getTodayIsoDate());
    setPaymentNote(debt.ghi_chu || '');
    setPaymentInvoiceLink(debt.invoice_link || '');
  };

  const handleSubmitAccountingPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTarget) return;
    const cleanInvoiceLink = paymentInvoiceLink.trim();
    if (cleanInvoiceLink && !isSafeHttpUrl(cleanInvoiceLink)) {
      onNotify('Link Google Drive hóa đơn không hợp lệ (cần bắt đầu bằng https://)', 'warning');
      return;
    }
    const entered = parseFee(paymentAddInput);
    const remaining = Math.max(0, paymentTarget.tong_phi - paymentTarget.da_thu);
    const expectedFullWithVat = Math.round(remaining * 1.08);
    const added =
      paymentIncludeVat8 && entered > 0
        ? remaining > 0 && Math.abs(entered - expectedFullWithVat) <= 1
          ? remaining
          : Math.round(entered / 1.08)
        : entered;
    const vatAmount = paymentIncludeVat8 && entered > 0 ? Math.max(0, entered - added) : 0;
    const vatSuffix =
      paymentIncludeVat8 && vatAmount > 0
        ? `[Xuất HĐ +thuế 8%: ${formatFee(vatAmount)}đ · Thực thu: ${formatFee(entered)}đ]`
        : '';
    const finalNote = [paymentNote.trim(), vatSuffix].filter(Boolean).join(' · ').slice(0, 480);

    // Do NOT cap at tong_phi so overpayments automatically record a negative advance balance
    const nextPaid = paymentTarget.da_thu + added;
    setIsSavingPayment(true);
    try {
      await onRecordAccountingPayment(paymentTarget, {
        da_thu: nextPaid,
        ngay_thu: paymentDate,
        ghi_chu: finalNote,
        addedAmount: added,
        invoice_link: cleanInvoiceLink,
      });
      setPaymentTarget(null);
    } finally {
      setIsSavingPayment(false);
    }
  };

  const openQuickInvoiceEdit = (debt: AccountingDebt) => {
    setInvoiceEditTarget(debt);
    setInvoiceLinkInput(debt.invoice_link || '');
  };

  const handleSubmitQuickInvoiceLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceEditTarget) return;
    const trimmed = invoiceLinkInput.trim();
    if (trimmed && !isSafeHttpUrl(trimmed)) {
      onNotify('Link Google Drive không hợp lệ (cần bắt đầu bằng https://)', 'warning');
      return;
    }
    setIsSavingInvoiceLink(true);
    try {
      await onQuickUpdateInvoiceLink(invoiceEditTarget, trimmed);
      setInvoiceEditTarget(null);
    } finally {
      setIsSavingInvoiceLink(false);
    }
  };

  const handleActionCollect = (item: UnifiedDebtItem) => {
    if (item.source === 'jobs' && typeof item.jobIndex === 'number') {
      onOpenJobDebtPayment(item.jobIndex);
    } else if (item.accountingDebt) {
      openAccountingPayment(item.accountingDebt);
    }
  };

  const currentYear = new Date().getFullYear();
  const yearOptions = [currentYear - 1, currentYear, currentYear + 1];

  if (isLoading && clients.length === 0 && debts.length === 0) {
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
      {/* 5 Dual-sided TK 131 KPI Summary Cards */}
      <div className="shrink-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <button
          type="button"
          onClick={() => setStatusFilter((p) => (p === 'unpaid' ? 'open' : 'unpaid'))}
          className={`text-left border rounded-xl p-4 transition-colors ${
            statusFilter === 'unpaid'
              ? 'bg-[#FFF1F2] border-[#FB7185]'
              : kpis.netReceivable > 0
              ? 'bg-[#FFF1F2]/60 border-[#FECDD3] hover:border-[#FDA4AF]'
              : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div
            className={`text-xs font-medium ${
              kpis.netReceivable > 0 ? 'text-[#BE123C] font-semibold' : 'text-[#64748B]'
            }`}
          >
            Phải thu ròng (Sau cấn trừ)
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span
              className={`text-xl font-bold font-mono tabular-nums ${
                kpis.netReceivable > 0
                  ? 'text-[#DC2626]'
                  : kpis.netReceivable < 0
                  ? 'text-[#0F766E]'
                  : 'text-[#16A34A]'
              }`}
            >
              {kpis.netReceivable < 0
                ? `-${formatFee(Math.abs(kpis.netReceivable))}`
                : formatFee(kpis.netReceivable)}
            </span>
            <span className="text-xs text-[#64748B]">VNĐ</span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] tabular-nums">
            {kpis.receivableCompanyCount} DN còn nợ · Phí KT + CV − Ứng trước
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSourceFilter((p) => (p === 'accounting' ? 'all' : 'accounting'))}
          className={`text-left bg-white border rounded-xl p-4 transition-colors ${
            sourceFilter === 'accounting'
              ? 'border-[#1D4ED8]'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="text-xs font-medium text-[#64748B]">Nợ phí định kỳ Kế toán</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-bold font-mono tabular-nums text-[#0F172A]">
              {formatFee(kpis.accountingReceivable)}
            </span>
            <span className="text-xs text-[#64748B]">VNĐ</span>
          </div>
          <div className="mt-1 text-[11px] text-[#1D4ED8] font-medium tabular-nums">
            {kpis.accountingUnpaidCount} khoản chưa thu đủ
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSourceFilter((p) => (p === 'jobs' ? 'all' : 'jobs'))}
          className={`text-left bg-white border rounded-xl p-4 transition-colors ${
            sourceFilter === 'jobs'
              ? 'border-[#B45309] bg-[#FFFBEB]/40'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#B45309]">
            <span>Kéo từ Công việc & KH</span>
            <Briefcase className="w-3.5 h-3.5 shrink-0" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-bold font-mono tabular-nums text-[#B45309]">
              {formatFee(kpis.jobsRemaining)}
            </span>
            <span className="text-xs text-[#64748B]">VNĐ</span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] tabular-nums">
            {kpis.jobsCount} hồ sơ khớp MST · đồng bộ 2 chiều
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((p) => (p === 'advance' ? 'open' : 'advance'))}
          className={`text-left border rounded-xl p-4 transition-colors ${
            statusFilter === 'advance'
              ? 'bg-[#CCFBF1]/60 border-[#0F766E]'
              : kpis.totalAdvance > 0
              ? 'bg-[#F0FDFA]/70 border-[#99F6E4] hover:border-[#5EEAD4]'
              : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[#0F766E]">
            <span>Khách ứng trước (Dư âm)</span>
            <Wallet className="w-3.5 h-3.5 shrink-0" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-bold font-mono tabular-nums text-[#0F766E]">
              {kpis.totalAdvance > 0 ? `-${formatFee(kpis.totalAdvance)}` : '0'}
            </span>
            <span className="text-xs text-[#64748B]">VNĐ</span>
          </div>
          <div className="mt-1 text-[11px] text-[#0F766E]/80 tabular-nums">
            {kpis.advanceCompanyCount} DN · {kpis.advanceCount} khoản ứng trước
          </div>
        </button>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
          <div className="text-xs font-medium text-[#64748B]">Tổng đã thu (đã ghi nhận)</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="text-xl font-bold font-mono tabular-nums text-[#16A34A]">
              {formatFee(kpis.totalPaid)}
            </span>
            <span className="text-xs text-[#64748B]">VNĐ</span>
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Bao gồm tiền thu phí & ứng trước
          </div>
        </div>
      </div>

      {/* Main Debt Ledger Card */}
      <div className="flex-1 min-h-[380px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Top Action Bar */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC]/70 flex flex-wrap items-center justify-between gap-3">
          {/* View Mode Toggle */}
          <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setViewMode('detail')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'detail'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5 shrink-0" />
              <span>Chi tiết từng khoản ({filteredItems.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grouped')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                viewMode === 'grouped'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>Gộp theo MST ({groupedByMst.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleSelectDebtExcelFile}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => excelInputRef.current?.click()}
              disabled={isParsingExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1] border border-[#99F6E4] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              title="Nhập hoặc cập nhật công nợ hiện có từ file Excel (hỗ trợ cả sổ phát sinh +/- CôngNợ và bảng tổng hợp)"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>{isParsingExcel ? 'Đang đọc Excel...' : 'Cập nhật từ Excel'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                downloadAccountingDebtExcelTemplate();
                onNotify('Đã tải file mẫu Excel nhập công nợ', 'success');
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#475569] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
              title="Tải file Excel mẫu nhập công nợ hiện có"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Mẫu Excel</span>
            </button>

            <button
              type="button"
              onClick={openBatchModal}
              disabled={clients.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Khởi tạo công nợ kỳ</span>
            </button>

            <button
              type="button"
              onClick={() => openAddDebtModal('advance')}
              disabled={clients.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1] border border-[#99F6E4] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              title="Ghi nhận khách hàng ứng trước tiền phí dịch vụ (số dư âm)"
            >
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>Khách ứng trước</span>
            </button>

            <button
              type="button"
              onClick={() => openAddDebtModal('fee')}
              disabled={clients.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Thêm khoản thu</span>
            </button>

            {debts.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowBulkDeleteMenu((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#DC2626] bg-[#FFF1F2] hover:bg-[#FFE4E6] border border-[#FECDD3] rounded-lg transition-colors whitespace-nowrap"
                  title="Xóa hàng loạt các khoản công nợ kế toán nếu nhập khẩu bị sai"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Xóa hàng loạt</span>
                  <ChevronDown className="w-3 h-3 shrink-0" />
                </button>
                {showBulkDeleteMenu && (
                  <div className="absolute right-0 top-full mt-1 w-72 bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-30 py-1 text-xs">
                    {selectedDebts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowBulkDeleteMenu(false);
                          onBulkDeleteDebts(
                            selectedDebts,
                            'Xóa các khoản công nợ đã chọn',
                            () => setSelectedDebtIds({})
                          );
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-[#FFF1F2] text-[#BE123C]"
                      >
                        <div className="font-semibold">
                          Xóa các khoản đã tích chọn ({selectedDebts.length})
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Chỉ xóa những dòng bạn đang đánh dấu
                        </div>
                      </button>
                    )}
                    {excelImportedDebts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowBulkDeleteMenu(false);
                          onBulkDeleteDebts(
                            excelImportedDebts,
                            'Xóa toàn bộ công nợ đã nhập từ Excel',
                            () => setSelectedDebtIds({})
                          );
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-[#FFF1F2] text-[#BE123C] border-t border-[#F1F5F9] first:border-t-0"
                      >
                        <div className="font-semibold">
                          Xóa các khoản nhập từ Excel ({excelImportedDebts.length} khoản)
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Xóa sạch dữ liệu công nợ Excel nhập sai để nhập lại
                        </div>
                      </button>
                    )}
                    {selectableFilteredDebts.length > 0 &&
                      selectableFilteredDebts.length < debts.length && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowBulkDeleteMenu(false);
                            onBulkDeleteDebts(
                              selectableFilteredDebts,
                              'Xóa các khoản công nợ kế toán theo bộ lọc hiện tại',
                              () => setSelectedDebtIds({})
                            );
                          }}
                          className="w-full text-left px-3.5 py-2 hover:bg-[#FFF1F2] text-[#BE123C] border-t border-[#F1F5F9] first:border-t-0"
                        >
                          <div className="font-semibold">
                            Xóa khoản Kế toán đang lọc ({selectableFilteredDebts.length})
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            Không ảnh hưởng hồ sơ bên Công việc &amp; KH
                          </div>
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowBulkDeleteMenu(false);
                        onBulkDeleteDebts(
                          debts,
                          'Xóa toàn bộ sổ công nợ phí Kế toán',
                          () => setSelectedDebtIds({})
                        );
                      }}
                      className="w-full text-left px-3.5 py-2 hover:bg-[#FFF1F2] text-[#DC2626] border-t border-[#F1F5F9] first:border-t-0"
                    >
                      <div className="font-semibold">
                        Xóa toàn bộ công nợ phí Kế toán ({debts.length} khoản)
                      </div>
                      <div className="text-[11px] text-[#B91C1C]">
                        Giữ nguyên hồ sơ bên Công việc &amp; KH
                      </div>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                exportAccountingDebtsExcel(
                  groupedByMst,
                  filteredItems,
                  periodFilter === 'all' ? 'Tong_Hop' : periodFilter
                );
                onNotify('Đã xuất Excel sổ công nợ kế toán (2 sheet)', 'success');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
              <span>Xuất Excel</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm MST, tên công ty, khách hàng..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
            />
          </div>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | 'accounting' | 'jobs')}
            className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#334155]"
          >
            <option value="all">Tất cả nguồn (Kế toán + Công việc)</option>
            <option value="accounting">Chỉ phí định kỳ Kế toán</option>
            <option value="jobs">Chỉ công nợ kéo từ Công việc & KH</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'open' | 'unpaid' | 'advance' | 'all' | 'paid')
            }
            className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#334155]"
          >
            <option value="open">Còn nợ &amp; Ứng trước (≠ 0)</option>
            <option value="unpaid">Chỉ đang còn nợ (&gt; 0)</option>
            <option value="advance">Chỉ khách ứng trước (Dư âm &lt; 0)</option>
            <option value="paid">Đã thu đủ (= 0)</option>
            <option value="all">Tất cả trạng thái</option>
          </select>

          {periodOptions.length > 0 && (
            <select
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#334155]"
            >
              <option value="all">Tất cả các kỳ</option>
              {periodOptions.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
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
        </div>

        {/* ============================================================ */}
        {/* MODE 1: DETAILED ITEMS                                       */}
        {/* ============================================================ */}
        {viewMode === 'detail' && (
          <>
            {filteredItems.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <CheckCircle2 className="w-8 h-8 text-[#16A34A] mx-auto mb-2.5" />
                <p className="text-sm font-medium text-[#0F172A]">
                  Không có khoản công nợ nào phù hợp bộ lọc hiện tại
                </p>
                <p className="text-xs text-[#64748B] mt-1">
                  Bấm &ldquo;Khởi tạo công nợ kỳ&rdquo; để tạo phí dịch vụ định kỳ, hoặc các công nợ ở mục Công việc & Khách hàng khớp MST sẽ tự động kéo vào đây.
                </p>
              </div>
            ) : (
              <>
                {selectedDebts.length > 0 && (
                  <div className="px-4 sm:px-5 py-2.5 bg-[#FFF1F2] border-b border-[#FECDD3] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[#BE123C]">
                      <span className="font-semibold">
                        Đã chọn <span className="font-mono tabular-nums">{selectedDebts.length}</span> khoản công nợ kế toán
                      </span>
                      {!allFilteredDebtsSelected &&
                        selectableFilteredDebts.length > selectedDebts.length && (
                          <button
                            type="button"
                            onClick={toggleSelectAllFilteredDebts}
                            className="text-[#1D4ED8] hover:underline font-medium"
                          >
                            Chọn tất cả {selectableFilteredDebts.length} khoản đang lọc
                          </button>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedDebtIds({})}
                        className="px-2.5 py-1 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                      >
                        Bỏ chọn
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onBulkDeleteDebts(
                            selectedDebts,
                            'Xóa các khoản công nợ đã chọn',
                            () => setSelectedDebtIds({})
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Xóa {selectedDebts.length} khoản đã chọn</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex-1 min-h-0 overflow-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                        <th className="py-2.5 pl-4 pr-1 w-8 text-center">
                          {selectableFilteredDebts.length > 0 && (
                            <input
                              type="checkbox"
                              checked={allFilteredDebtsSelected}
                              onChange={toggleSelectAllFilteredDebts}
                              aria-label="Chọn tất cả khoản công nợ kế toán đang hiển thị"
                              className="accent-[#1D4ED8] cursor-pointer"
                            />
                          )}
                        </th>
                        <th className="py-2.5 px-3 whitespace-nowrap">MST / Nguồn</th>
                        <th className="py-2.5 px-3">Doanh nghiệp & Nội dung</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Kỳ / Hạn thu</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Tổng phí</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Đã thu</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Còn nợ / Dư âm</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9] text-xs">
                      {filteredItems.map((item) => {
                        const copyId = `single-${item.id}`;
                        const debtDocId =
                          item.source === 'accounting' ? item.accountingDebt?.docId : undefined;
                        const isChecked = Boolean(debtDocId && selectedDebtIds[debtDocId]);
                        return (
                          <tr
                            key={item.id}
                            className={`transition-colors ${
                              isChecked
                                ? 'bg-[#EFF6FF]/65'
                                : item.con_no < 0
                                ? 'bg-[#F0FDFA]/55 hover:bg-[#CCFBF1]/45'
                                : item.con_no > 0
                                ? item.source === 'jobs'
                                  ? 'bg-[#FFFBEB]/35 hover:bg-[#FEF3C7]/40'
                                  : 'hover:bg-[#FFF1F2]/30'
                                : 'hover:bg-[#F8FAFC]'
                            }`}
                          >
                            <td className="py-3 pl-4 pr-1 align-top text-center">
                              {debtDocId ? (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleSelectDebt(debtDocId)}
                                  aria-label={`Chọn khoản ${item.periodLabel} của ${item.ten_cty}`}
                                  className="mt-0.5 accent-[#1D4ED8] cursor-pointer"
                                />
                              ) : (
                                <span
                                  className="inline-block w-3.5 h-3.5 rounded border border-dashed border-[#CBD5E1] mt-0.5"
                                  title="Kéo từ Công việc & KH — quản lý tại mục Công việc & Khách hàng"
                                />
                              )}
                            </td>
                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <div className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                                {item.mst}
                              </div>
                              <div
                                className={`text-[11px] font-semibold mt-0.5 ${
                                  item.source === 'jobs'
                                    ? 'text-[#B45309]'
                                    : item.con_no < 0
                                    ? 'text-[#0F766E]'
                                    : 'text-[#1D4ED8]'
                                }`}
                              >
                                {item.source === 'jobs'
                                  ? 'Từ Công việc & KH'
                                  : item.con_no < 0
                                  ? 'Khách ứng trước (TK 131)'
                                  : 'Phí định kỳ Kế toán'}
                              </div>
                            </td>

                          <td className="py-3 px-3 align-top max-w-[300px]">
                            <div className="font-semibold text-[#0F172A] truncate" title={item.ten_cty}>
                              {item.ten_cty}
                            </div>
                            {(() => {
                              const tag = getCompanyClosureTag(item.mst);
                              if (!tag) return null;
                              return (
                                <div className={`text-[11px] font-semibold mt-0.5 ${tag.colorClass}`}>
                                  {tag.label}
                                </div>
                              );
                            })()}
                            <div className="text-[11px] text-[#475569] truncate mt-0.5" title={item.description}>
                              {item.description}
                            </div>
                            {(item.ten_khach || item.sdt || item.ghi_chu) && (
                              <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                                {[item.ten_khach, item.sdt, item.ghi_chu]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                            {item.source === 'accounting' && item.accountingDebt && (
                              <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                                {item.invoice_link && isSafeHttpUrl(item.invoice_link) ? (
                                  <>
                                    <a
                                      href={item.invoice_link}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-md transition-colors whitespace-nowrap"
                                      title={`Mở bản chụp hóa đơn trên Google Drive: ${item.invoice_link}`}
                                    >
                                      <Image className="w-3 h-3 shrink-0" />
                                      <span>Ảnh hóa đơn</span>
                                      <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-75" />
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => openQuickInvoiceEdit(item.accountingDebt!)}
                                      className="p-0.5 text-[#64748B] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded"
                                      title="Sửa / gỡ link bản chụp hóa đơn"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openQuickInvoiceEdit(item.accountingDebt!)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[#64748B] hover:text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-dashed border-[#CBD5E1] hover:border-[#93C5FD] rounded-md transition-colors whitespace-nowrap"
                                    title="Gắn link Google Drive bản chụp hóa đơn cho khách hàng"
                                  >
                                    <Cloud className="w-3 h-3 shrink-0" />
                                    <span>+ Gắn ảnh HĐ</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top whitespace-nowrap">
                            <div className="font-medium text-[#0F172A]">{item.periodLabel}</div>
                            {item.han_thu && (
                              <div className="text-[11px] font-mono text-[#64748B] tabular-nums mt-0.5">
                                {item.source === 'jobs' ? 'Ngày: ' : 'Hạn: '}
                                {formatDateDisplay(item.han_thu)}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-[#334155] whitespace-nowrap">
                            {formatFee(item.tong_phi)}
                          </td>

                          <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-medium text-[#16A34A]">
                              {formatFee(item.da_thu)}
                            </div>
                            {item.da_thu > 0 && item.tong_phi > 0 && item.con_no > 0 && (
                              <div className="mt-1 w-16 ml-auto h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#16A34A] rounded-full"
                                  style={{ width: `${item.paidPct}%` }}
                                />
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                            <div
                              className={`font-mono tabular-nums font-bold ${
                                item.con_no > 0
                                  ? 'text-[#DC2626]'
                                  : item.con_no < 0
                                  ? 'text-[#0F766E]'
                                  : 'text-[#16A34A]'
                              }`}
                            >
                              {item.con_no > 0
                                ? formatFee(item.con_no)
                                : item.con_no < 0
                                ? `-${formatFee(Math.abs(item.con_no))}`
                                : '0'}
                            </div>
                            <div
                              className={`text-[10.5px] mt-0.5 ${
                                item.con_no < 0
                                  ? 'text-[#0F766E] font-semibold'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              {item.con_no < 0 ? 'Ứng trước (Dư âm)' : item.trang_thai}
                            </div>
                          </td>

                          <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {item.con_no > 0 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleActionCollect(item)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-md transition-colors whitespace-nowrap"
                                  >
                                    <Banknote className="w-3.5 h-3.5 shrink-0" />
                                    <span>Thu tiền</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyMessage(
                                        buildSingleDebtReminderMessage(item),
                                        copyId,
                                        'tin nhắn nhắc công nợ'
                                      )
                                    }
                                    className="p-1.5 text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] border border-[#E2E8F0] rounded-md"
                                    title="Chép tin nhắn nhắc thanh toán (tự cộng thuế 8%)"
                                  >
                                    {copiedKey === copyId ? (
                                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                    ) : (
                                      <MessageSquareText className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </>
                              )}

                              {item.con_no < 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyMessage(
                                      buildSingleDebtReminderMessage(item),
                                      copyId,
                                      'tin nhắn xác nhận tiền ứng trước'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F766E] bg-white hover:bg-[#F0FDFA] border border-[#99F6E4] rounded-md transition-colors whitespace-nowrap"
                                  title="Chép tin nhắn xác nhận tiền khách ứng trước"
                                >
                                  {copiedKey === copyId ? (
                                    <Check className="w-3 h-3 text-[#16A34A]" />
                                  ) : (
                                    <MessageSquareText className="w-3 h-3" />
                                  )}
                                  <span>{copiedKey === copyId ? 'Đã chép' : 'Xác nhận ứng'}</span>
                                </button>
                              )}

                              {item.source === 'accounting' && item.accountingDebt && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditDebtModal(item.accountingDebt!)}
                                    className="p-1.5 text-[#64748B] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md"
                                    title="Chỉnh sửa khoản thu / ứng trước"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteDebt(item.accountingDebt!)}
                                    className="p-1.5 text-[#64748B] hover:text-[#DC2626] hover:bg-[#FFF1F2] rounded-md"
                                    title="Xóa khoản thu / ứng trước"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(() => {
                const sumFee = filteredItems.reduce((s, i) => s + i.tong_phi, 0);
                const sumPaid = filteredItems.reduce((s, i) => s + i.da_thu, 0);
                const sumReceivable = filteredItems.reduce(
                  (s, i) => s + (i.con_no > 0 ? i.con_no : 0),
                  0
                );
                const sumAdvance = filteredItems.reduce(
                  (s, i) => s + (i.con_no < 0 ? Math.abs(i.con_no) : 0),
                  0
                );
                const sumNet = sumReceivable - sumAdvance;
                return (
                  <div className="shrink-0 bg-[#F8FAFC] border-t-2 border-[#CBD5E1] px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
                    <div className="font-bold text-[13px] text-[#0F172A] tracking-wide">
                      TỔNG CỘNG ({filteredItems.length} khoản):
                    </div>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 ml-auto font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-[#64748B] mr-1.5">Tổng phí:</span>
                        <span className="font-semibold text-[#0F172A]">{formatFee(sumFee)}</span>
                      </div>
                      <div>
                        <span className="font-sans text-[#64748B] mr-1.5">Đã thu:</span>
                        <span className="font-semibold text-[#16A34A]">{formatFee(sumPaid)}</span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-sans text-[#64748B]">Còn nợ:</span>
                        <span className="text-sm font-bold text-[#DC2626]">
                          {formatFee(sumReceivable)}
                        </span>
                        <span className="font-sans text-[#64748B]">VNĐ</span>
                      </div>
                      {sumAdvance > 0 && (
                        <div className="text-[#0F766E] font-bold">
                          <span className="font-sans font-medium mr-1">Ứng trước:</span>
                          -{formatFee(sumAdvance)}
                        </div>
                      )}
                      {sumReceivable > 0 && sumAdvance > 0 && (
                        <div className="text-[#475569] font-semibold">
                          <span className="font-sans font-medium mr-1">Ròng:</span>
                          {sumNet < 0 ? `-${formatFee(Math.abs(sumNet))}` : formatFee(sumNet)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
              </>
            )}
          </>
        )}

        {/* ============================================================ */}
        {/* MODE 2: GROUPED BY MST (CONSOLIDATED DEBT STATEMENT)         */}
        {/* ============================================================ */}
        {viewMode === 'grouped' && (
          <>
            {groupedByMst.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <CheckCircle2 className="w-8 h-8 text-[#16A34A] mx-auto mb-2.5" />
                <p className="text-sm font-medium text-[#0F172A]">
                  Không có công nợ nào để gộp theo MST
                </p>
              </div>
            ) : (
              <>
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
                    <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                      <th className="py-2.5 pl-4 pr-2 w-8" />
                      <th className="py-2.5 px-3 whitespace-nowrap">MST / Doanh nghiệp</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Phí Kế toán (+/-)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Nợ Công việc & KH</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Tổng đã thu</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Tổng còn nợ / Dư âm</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Đối chiếu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {groupedByMst.map((group) => {
                      const isExp = Boolean(expandedGroups[group.normalizedMst]);
                      const msgKey = `grp-${group.normalizedMst}`;
                      return (
                        <React.Fragment key={group.normalizedMst}>
                          <tr
                            className={
                              isExp
                                ? 'bg-[#F8FAFC]'
                                : group.totalRemainingDebt < 0
                                ? 'bg-[#F0FDFA]/45 hover:bg-[#CCFBF1]/35'
                                : 'hover:bg-[#F8FAFC]/80'
                            }
                          >
                            <td className="py-3 pl-4 pr-2 align-top">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedGroups((p) => ({
                                    ...p,
                                    [group.normalizedMst]: !p[group.normalizedMst],
                                  }))
                                }
                                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded"
                              >
                                {isExp ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </button>
                            </td>
                            <td className="py-3 px-3 align-top max-w-[300px]">
                              <div className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                                {group.mst}
                              </div>
                              <div className="font-semibold text-[#0F172A] truncate" title={group.ten_cty}>
                                {group.ten_cty}
                              </div>
                              {(() => {
                                const tag = getCompanyClosureTag(group.mst);
                                if (!tag) return null;
                                return (
                                  <div className={`text-[11px] font-semibold mt-0.5 ${tag.colorClass}`}>
                                    {tag.label}
                                  </div>
                                );
                              })()}
                              {(group.ten_khach || group.sdt) && (
                                <div className="text-[11px] text-[#64748B]">
                                  {[group.ten_khach, group.sdt].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                              <div
                                className={`font-medium ${
                                  group.accountingRemainingDebt < 0
                                    ? 'text-[#0F766E] font-semibold'
                                    : 'text-[#0F172A]'
                                }`}
                              >
                                {group.accountingRemainingDebt < 0
                                  ? `-${formatFee(Math.abs(group.accountingRemainingDebt))}`
                                  : formatFee(group.accountingRemainingDebt)}
                              </div>
                              <div className="text-[11px] text-[#64748B]">
                                {group.accountingCount} khoản
                              </div>
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                              <div
                                className={`font-medium ${
                                  group.jobsRemainingDebt > 0 ? 'text-[#B45309]' : 'text-[#64748B]'
                                }`}
                              >
                                {formatFee(group.jobsRemainingDebt)}
                              </div>
                              <div className="text-[11px] text-[#64748B]">
                                {group.jobsCount} hồ sơ
                              </div>
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-[#16A34A] whitespace-nowrap">
                              {formatFee(group.totalPaid)}
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                              <div
                                className={`text-sm font-bold ${
                                  group.totalRemainingDebt > 0
                                    ? 'text-[#DC2626]'
                                    : group.totalRemainingDebt < 0
                                    ? 'text-[#0F766E]'
                                    : 'text-[#16A34A]'
                                }`}
                              >
                                {group.totalRemainingDebt > 0
                                  ? formatFee(group.totalRemainingDebt)
                                  : group.totalRemainingDebt < 0
                                  ? `-${formatFee(Math.abs(group.totalRemainingDebt))}`
                                  : '0'}
                              </div>
                              {group.totalRemainingDebt < 0 && (
                                <div className="text-[10.5px] font-semibold text-[#0F766E]">
                                  Khách ứng trước
                                </div>
                              )}
                              {group.totalRemainingDebt === 0 && (
                                <div className="text-[10.5px] text-[#16A34A]">Đã bù trừ hết</div>
                              )}
                            </td>
                            <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                              {group.totalRemainingDebt !== 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyMessage(
                                      buildConsolidatedDebtReminderMessage(group),
                                      msgKey,
                                      group.totalRemainingDebt < 0
                                        ? 'tin nhắn xác nhận số dư ứng trước'
                                        : 'tin nhắn nhắc tổng công nợ theo MST'
                                    )
                                  }
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border rounded-md transition-colors whitespace-nowrap ${
                                    group.totalRemainingDebt < 0
                                      ? 'text-[#0F766E] border-[#99F6E4] hover:bg-[#F0FDFA]'
                                      : 'text-[#0F172A] border-[#E2E8F0] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]'
                                  }`}
                                  title={
                                    group.totalRemainingDebt < 0
                                      ? 'Chép tin nhắn xác nhận số dư ứng trước'
                                      : 'Chép tin nhắn nhắc thanh toán gộp theo MST (tách riêng dòng đã thu + tự cộng thuế 8%)'
                                  }
                                >
                                  {copiedKey === msgKey ? (
                                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                  ) : (
                                    <MessageSquareText
                                      className={`w-3.5 h-3.5 ${
                                        group.totalRemainingDebt < 0
                                          ? 'text-[#0F766E]'
                                          : 'text-[#1D4ED8]'
                                      }`}
                                    />
                                  )}
                                  <span>
                                    {copiedKey === msgKey
                                      ? 'Đã chép'
                                      : group.totalRemainingDebt < 0
                                      ? 'Chép xác nhận ứng'
                                      : 'Chép tin nhắn nhắc TT'}
                                  </span>
                                </button>
                              )}
                            </td>
                          </tr>

                          {isExp && (
                            <tr className="bg-[#F8FAFC]/80">
                              <td colSpan={7} className="px-6 py-3 border-t border-[#E2E8F0]">
                                <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                                  <table className="w-full text-left border-collapse text-xs">
                                    <thead>
                                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                                        <th className="py-2 px-3">Nguồn</th>
                                        <th className="py-2 px-3">Kỳ / Nội dung</th>
                                        <th className="py-2 px-3 text-right">Tổng phí</th>
                                        <th className="py-2 px-3 text-right">Đã thu</th>
                                        <th className="py-2 px-3 text-right">Còn nợ / Dư âm</th>
                                        <th className="py-2 px-3 text-right">Trạng thái / Thu</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[#F1F5F9]">
                                      {group.items.map((sub) => (
                                        <tr key={sub.id} className="hover:bg-[#F8FAFC]">
                                          <td className="py-2 px-3 whitespace-nowrap font-semibold">
                                            <span
                                              className={
                                                sub.source === 'jobs'
                                                  ? 'text-[#B45309]'
                                                  : 'text-[#0F766E]'
                                              }
                                            >
                                              {sub.source === 'jobs'
                                                ? 'Công việc & KH'
                                                : 'Phí Kế toán'}
                                            </span>
                                          </td>
                                          <td className="py-2 px-3 text-[#0F172A]">
                                            <div>{sub.description}</div>
                                            {sub.source === 'accounting' && sub.accountingDebt && (
                                              <div className="mt-1 flex items-center gap-1.5">
                                                {sub.invoice_link &&
                                                isSafeHttpUrl(sub.invoice_link) ? (
                                                  <>
                                                    <a
                                                      href={sub.invoice_link}
                                                      target="_blank"
                                                      rel="noopener noreferrer"
                                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded transition-colors whitespace-nowrap"
                                                      title="Mở bản chụp hóa đơn trên Google Drive"
                                                    >
                                                      <Image className="w-2.5 h-2.5 shrink-0" />
                                                      <span>Ảnh hóa đơn</span>
                                                      <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-75" />
                                                    </a>
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        openQuickInvoiceEdit(sub.accountingDebt!)
                                                      }
                                                      className="p-0.5 text-[#64748B] hover:text-[#1D4ED8] rounded"
                                                      title="Đổi link bản chụp hóa đơn"
                                                    >
                                                      <Pencil className="w-2.5 h-2.5" />
                                                    </button>
                                                  </>
                                                ) : (
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      openQuickInvoiceEdit(sub.accountingDebt!)
                                                    }
                                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] text-[#64748B] hover:text-[#1D4ED8] border border-dashed border-[#CBD5E1] hover:border-[#93C5FD] rounded transition-colors whitespace-nowrap"
                                                  >
                                                    <Cloud className="w-2.5 h-2.5 shrink-0" />
                                                    <span>+ Gắn ảnh HĐ</span>
                                                  </button>
                                                )}
                                              </div>
                                            )}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                                            {formatFee(sub.tong_phi)}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#16A34A]">
                                            {formatFee(sub.da_thu)}
                                          </td>
                                          <td
                                            className={`py-2 px-3 text-right font-mono tabular-nums font-bold ${
                                              sub.con_no > 0
                                                ? 'text-[#DC2626]'
                                                : sub.con_no < 0
                                                ? 'text-[#0F766E]'
                                                : 'text-[#16A34A]'
                                            }`}
                                          >
                                            {sub.con_no < 0
                                              ? `-${formatFee(Math.abs(sub.con_no))}`
                                              : formatFee(sub.con_no)}
                                          </td>
                                          <td className="py-2 px-3 text-right whitespace-nowrap">
                                            {sub.con_no > 0 ? (
                                              <button
                                                type="button"
                                                onClick={() => handleActionCollect(sub)}
                                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded"
                                              >
                                                <Banknote className="w-3 h-3" />
                                                <span>Thu tiền</span>
                                              </button>
                                            ) : sub.con_no < 0 ? (
                                              <span className="text-[#0F766E] font-semibold">
                                                Khách ứng trước
                                              </span>
                                            ) : (
                                              <span className="text-[#16A34A] font-medium">
                                                Đã thu đủ
                                              </span>
                                            )}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                    {(() => {
                                      const nonZero = group.items.filter((i) => i.con_no !== 0);
                                      const sumContractFee = nonZero.reduce(
                                        (s, i) => s + i.tong_phi,
                                        0
                                      );
                                      const sumDeducted = nonZero.reduce((s, i) => s + i.da_thu, 0);
                                      const netBeforeVat = group.totalRemainingDebt;
                                      const vat8 =
                                        netBeforeVat > 0 ? Math.round(netBeforeVat * 0.08) : 0;
                                      const totalWithVat = netBeforeVat + vat8;
                                      return (
                                        <tfoot className="bg-[#F8FAFC] border-t border-[#E2E8F0] text-[11.5px]">
                                          {sumContractFee > 0 && (
                                            <tr>
                                              <td colSpan={4} className="py-1.5 px-3 text-right text-[#475569]">
                                                Tổng phí theo hợp đồng (chưa thuế):
                                              </td>
                                              <td className="py-1.5 px-3 text-right font-mono tabular-nums font-medium text-[#0F172A]">
                                                {formatFee(sumContractFee)}
                                              </td>
                                              <td className="py-1.5 px-3 text-right text-[#64748B]">VNĐ</td>
                                            </tr>
                                          )}
                                          {sumDeducted > 0 && (
                                            <tr className="bg-[#F0FDF4]/60">
                                              <td colSpan={4} className="py-1.5 px-3 text-right font-medium text-[#15803D]">
                                                Công nợ đã thu / khách ứng trước (tách riêng):
                                              </td>
                                              <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-[#15803D]">
                                                -{formatFee(sumDeducted)}
                                              </td>
                                              <td className="py-1.5 px-3 text-right text-[#15803D]">VNĐ</td>
                                            </tr>
                                          )}
                                          {netBeforeVat > 0 && (
                                            <>
                                              <tr>
                                                <td colSpan={4} className="py-1.5 px-3 text-right font-semibold text-[#0F172A]">
                                                  Còn cần thanh toán (chưa thuế):
                                                </td>
                                                <td className="py-1.5 px-3 text-right font-mono tabular-nums font-bold text-[#DC2626]">
                                                  {formatFee(netBeforeVat)}
                                                </td>
                                                <td className="py-1.5 px-3 text-right text-[#64748B]">VNĐ</td>
                                              </tr>
                                              <tr>
                                                <td colSpan={4} className="py-1.5 px-3 text-right text-[#475569]">
                                                  Thuế (8%):
                                                </td>
                                                <td className="py-1.5 px-3 text-right font-mono tabular-nums font-medium text-[#0F172A]">
                                                  {formatFee(vat8)}
                                                </td>
                                                <td className="py-1.5 px-3 text-right text-[#64748B]">VNĐ</td>
                                              </tr>
                                              <tr className="bg-[#EFF6FF]/70 border-t border-[#DBEAFE]">
                                                <td colSpan={4} className="py-2 px-3 text-right font-bold text-[#1E3A8A]">
                                                  Tổng cộng cần thanh toán (đã bao gồm thuế 8%):
                                                </td>
                                                <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-sm text-[#1D4ED8]">
                                                  {formatFee(totalWithVat)}
                                                </td>
                                                <td className="py-2 px-3 text-right font-semibold text-[#1E3A8A]">VNĐ</td>
                                              </tr>
                                            </>
                                          )}
                                        </tfoot>
                                      );
                                    })()}
                                  </table>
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
              {(() => {
                const sumAccountingNet = groupedByMst.reduce(
                  (s, g) => s + g.accountingRemainingDebt,
                  0
                );
                const sumAccountingCount = groupedByMst.reduce(
                  (s, g) => s + g.accountingCount,
                  0
                );
                const sumJobsDebt = groupedByMst.reduce(
                  (s, g) => s + g.jobsRemainingDebt,
                  0
                );
                const sumJobsCount = groupedByMst.reduce((s, g) => s + g.jobsCount, 0);
                const sumPaid = groupedByMst.reduce((s, g) => s + g.totalPaid, 0);
                const sumReceivable = groupedByMst.reduce(
                  (s, g) => s + (g.totalRemainingDebt > 0 ? g.totalRemainingDebt : 0),
                  0
                );
                const sumAdvance = groupedByMst.reduce(
                  (s, g) => s + (g.totalRemainingDebt < 0 ? Math.abs(g.totalRemainingDebt) : 0),
                  0
                );
                const sumNet = groupedByMst.reduce((s, g) => s + g.totalRemainingDebt, 0);
                return (
                  <div className="shrink-0 bg-[#F8FAFC] border-t-2 border-[#CBD5E1] px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
                    <div className="font-bold text-[13px] text-[#0F172A] tracking-wide">
                      TỔNG CỘNG ({groupedByMst.length} DN):
                    </div>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 ml-auto font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-[#64748B] mr-1">Phí KT:</span>
                        <span
                          className={
                            sumAccountingNet < 0
                              ? 'text-[#0F766E] font-bold'
                              : 'text-[#0F172A] font-semibold'
                          }
                        >
                          {sumAccountingNet < 0
                            ? `-${formatFee(Math.abs(sumAccountingNet))}`
                            : formatFee(sumAccountingNet)}
                        </span>
                        <span className="font-sans text-[11px] text-[#64748B] ml-1">
                          ({sumAccountingCount} khoản)
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-[#64748B] mr-1">Nợ CV:</span>
                        <span
                          className={
                            sumJobsDebt > 0
                              ? 'text-[#B45309] font-semibold'
                              : 'text-[#64748B] font-semibold'
                          }
                        >
                          {formatFee(sumJobsDebt)}
                        </span>
                        <span className="font-sans text-[11px] text-[#64748B] ml-1">
                          ({sumJobsCount} HS)
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-[#64748B] mr-1">Đã thu:</span>
                        <span className="font-semibold text-[#16A34A]">{formatFee(sumPaid)}</span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-sans text-[#64748B]">Phải thu:</span>
                        <span className="text-sm font-bold text-[#DC2626]">
                          {formatFee(sumReceivable)}
                        </span>
                        <span className="font-sans text-[#64748B]">VNĐ</span>
                      </div>
                      {sumAdvance > 0 && (
                        <div className="text-[#0F766E] font-bold">
                          <span className="font-sans font-medium mr-1">Ứng trước:</span>
                          -{formatFee(sumAdvance)}
                        </div>
                      )}
                      {sumReceivable > 0 && sumAdvance > 0 && (
                        <div className="text-[#475569] font-medium">
                          <span className="font-sans mr-1">Ròng:</span>
                          {sumNet < 0 ? `-${formatFee(Math.abs(sumNet))}` : formatFee(sumNet)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
              </>
            )}
          </>
        )}
      </div>

      {/* ================================================================ */}
      {/* MODAL 1: BATCH PERIODIC FEE GENERATOR                            */}
      {/* ================================================================ */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Khởi tạo sổ công nợ phí dịch vụ định kỳ
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Chỉ tự động tạo phí cho doanh nghiệp <strong>Đang phục vụ</strong> chưa có công nợ kỳ này. Doanh nghiệp <em>Tạm dừng, Đang giải thể, Đã giải thể, Bỏ luôn, Ngừng dịch vụ</em> tự động bỏ qua (giữ nguyên nợ cũ).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center gap-3 shrink-0">
              <select
                value={batchPeriodType}
                onChange={(e) => {
                  const nextType = e.target.value as 'month' | 'quarter';
                  const def = getDefaultTaxPeriod(nextType);
                  handleBatchPeriodChange(nextType, def.year, def.periodNumber);
                }}
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] rounded-lg"
              >
                <option value="quarter">Thu theo Quý</option>
                <option value="month">Thu theo Tháng</option>
              </select>

              {batchPeriodType === 'quarter' ? (
                <select
                  value={batchPeriodNumber}
                  onChange={(e) =>
                    handleBatchPeriodChange('quarter', batchYear, Number(e.target.value))
                  }
                  className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] rounded-lg"
                >
                  {[1, 2, 3, 4].map((q) => (
                    <option key={q} value={q}>
                      Quý {q}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={batchPeriodNumber}
                  onChange={(e) =>
                    handleBatchPeriodChange('month', batchYear, Number(e.target.value))
                  }
                  className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#E2E8F0] rounded-lg"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      Tháng {String(m).padStart(2, '0')}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={batchYear}
                onChange={(e) =>
                  handleBatchPeriodChange(batchPeriodType, Number(e.target.value), batchPeriodNumber)
                }
                className="px-3 py-1.5 text-xs font-semibold font-mono bg-white border border-[#E2E8F0] rounded-lg"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-[#64748B]">Hạn thu:</span>
                <input
                  type="date"
                  value={batchDueDate}
                  onChange={(e) => setBatchDueDate(e.target.value)}
                  className="px-2.5 py-1 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-[#334155] cursor-pointer ml-auto">
                <input
                  type="checkbox"
                  checked={batchIncludeAllCycles}
                  onChange={(e) => setBatchIncludeAllCycles(e.target.checked)}
                  className="accent-[#1D4ED8]"
                />
                <span>Gồm cả DN khác chu kỳ phí</span>
              </label>
            </div>

            {(() => {
              const batchChosenCount = batchCandidates.filter(
                (c) => batchSelectedIds[c.docId!] !== false
              ).length;
              const allBatchSelected =
                batchCandidates.length > 0 && batchChosenCount === batchCandidates.length;

              const setAllBatchSelection = (selected: boolean) => {
                const next: Record<string, boolean> = {};
                batchCandidates.forEach((c) => {
                  next[c.docId!] = selected;
                });
                setBatchSelectedIds(next);
              };

              return (
                <>
                  {batchCandidates.length > 0 && (
                    <div className="px-5 py-2.5 bg-white border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 shrink-0">
                      <span className="text-xs text-[#475569]">
                        Đã chọn{' '}
                        <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                          {batchChosenCount}
                        </span>
                        /{' '}
                        <span className="font-mono tabular-nums">{batchCandidates.length}</span>{' '}
                        doanh nghiệp
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={allBatchSelected}
                          onClick={() => setAllBatchSelection(true)}
                          className="px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          Chọn tất cả
                        </button>
                        <button
                          type="button"
                          disabled={batchChosenCount === 0}
                          onClick={() => setAllBatchSelection(false)}
                          className="px-2.5 py-1 text-xs font-medium text-[#475569] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-md transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          Bỏ chọn tất cả
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex-1 overflow-y-auto p-5">
                    {batchCandidates.length === 0 ? (
                      <div className="py-10 text-center border border-dashed border-[#CBD5E1] rounded-lg">
                        <p className="text-sm font-medium text-[#0F172A]">
                          Tất cả doanh nghiệp phù hợp đã có công nợ kỳ {batchPeriodLabel}
                        </p>
                        <p className="text-xs text-[#64748B] mt-1">
                          Bạn có thể đổi sang kỳ khác hoặc tích &ldquo;Gồm cả DN khác chu kỳ phí&rdquo;.
                        </p>
                      </div>
                    ) : (
                      <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B]">
                              <th className="py-2.5 px-3 w-12 text-center">
                                <input
                                  type="checkbox"
                                  checked={allBatchSelected}
                                  onChange={() => setAllBatchSelection(!allBatchSelected)}
                                  aria-label={
                                    allBatchSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'
                                  }
                                  title={allBatchSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                                  className="accent-[#1D4ED8] cursor-pointer"
                                />
                              </th>
                              <th className="py-2.5 px-3">MST / Doanh nghiệp</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Chu kỳ</th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">
                                Phí kỳ này (VNĐ)
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F1F5F9]">
                            {batchCandidates.map((c) => {
                              const id = c.docId!;
                              const checked = batchSelectedIds[id] !== false;
                              const feeVal =
                                batchFeeOverrides[id] !== undefined
                                  ? batchFeeOverrides[id]
                                  : c.phi_dich_vu
                                  ? formatFee(c.phi_dich_vu)
                                  : '';
                              return (
                                <tr key={id} className="hover:bg-[#F8FAFC]">
                                  <td className="py-2.5 px-3 text-center">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) =>
                                        setBatchSelectedIds((prev) => ({
                                          ...prev,
                                          [id]: e.target.checked,
                                        }))
                                      }
                                      className="accent-[#1D4ED8] cursor-pointer"
                                    />
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-mono font-semibold text-[#1D4ED8]">
                                      {c.mst}
                                    </div>
                                    <div className="font-medium text-[#0F172A]">{c.ten_cty}</div>
                                  </td>
                                  <td className="py-2.5 px-3 text-[#475569] whitespace-nowrap">
                                    {c.chu_ky_phi}
                                  </td>
                                  <td className="py-2.5 px-3 text-right">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={feeVal}
                                      onChange={(e) => {
                                        const num = parseFee(e.target.value);
                                        setBatchFeeOverrides((prev) => ({
                                          ...prev,
                                          [id]: num > 0 ? formatFee(num) : '',
                                        }));
                                      }}
                                      className="w-32 px-2.5 py-1 text-right font-mono tabular-nums bg-white border border-[#E2E8F0] rounded"
                                    />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setBatchModalOpen(false)}
                      className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] rounded-lg"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={isGeneratingBatch || batchChosenCount === 0}
                      onClick={handleConfirmBatch}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-50"
                    >
                      {isGeneratingBatch
                        ? 'Đang khởi tạo...'
                        : `Khởi tạo kỳ ${batchPeriodLabel}${
                            batchChosenCount > 0 ? ` (${batchChosenCount} DN)` : ''
                          }`}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL 2: ADD / EDIT SINGLE ACCOUNTING DEBT OR CUSTOMER ADVANCE   */}
      {/* ================================================================ */}
      {debtFormModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                {editingDebt
                  ? debtFormMode === 'advance'
                    ? 'Chỉnh sửa khoản khách ứng trước'
                    : 'Chỉnh sửa khoản công nợ kế toán'
                  : debtFormMode === 'advance'
                  ? 'Ghi nhận khách ứng trước phí dịch vụ'
                  : 'Thêm khoản thu phí kế toán'}
              </h3>
              <button
                type="button"
                onClick={() => setDebtFormModalOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSingleDebt} className="p-5 space-y-4 overflow-y-auto">
              {/* Mode switcher when creating new */}
              {!editingDebt && (
                <div className="grid grid-cols-2 gap-2 p-1 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      const c = clients.find((item) => item.docId === debtForm.clientId);
                      setDebtFormMode('fee');
                      setDebtForm((prev) => ({
                        ...prev,
                        phi_dinh_ky:
                          prev.phi_dinh_ky || (c?.phi_dich_vu ? formatFee(c.phi_dich_vu) : ''),
                        han_thu: getBillingDueDateIso(
                          prev.periodType,
                          prev.year,
                          prev.periodNumber
                        ),
                      }));
                    }}
                    className={`py-1.5 px-3 text-xs font-semibold rounded-md transition-colors ${
                      debtFormMode === 'fee'
                        ? 'bg-white text-[#1D4ED8] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Khoản phí phải thu
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const todayIso = getTodayIsoDate();
                      setDebtFormMode('advance');
                      setDebtForm((prev) => ({
                        ...prev,
                        customLabel:
                          prev.customLabel ||
                          `Ứng trước phí dịch vụ (${formatDateDisplay(todayIso)})`,
                        ngay_thu: prev.ngay_thu || todayIso,
                        han_thu: prev.ngay_thu || todayIso,
                      }));
                    }}
                    className={`py-1.5 px-3 text-xs font-semibold rounded-md transition-colors ${
                      debtFormMode === 'advance'
                        ? 'bg-white text-[#0F766E] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Khách ứng trước (Dư âm)
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Doanh nghiệp khách hàng
                </label>
                <select
                  value={debtForm.clientId}
                  disabled={Boolean(editingDebt)}
                  onChange={(e) => {
                    const c = clients.find((item) => item.docId === e.target.value);
                    setDebtForm((prev) => ({
                      ...prev,
                      clientId: e.target.value,
                      phi_dinh_ky:
                        debtFormMode === 'fee' && c?.phi_dich_vu
                          ? formatFee(c.phi_dich_vu)
                          : prev.phi_dinh_ky,
                    }));
                  }}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg disabled:bg-[#F8FAFC]"
                >
                  {clients.map((c) => (
                    <option key={c.docId || c.mst} value={c.docId || ''}>
                      {c.mst} — {c.ten_cty}
                    </option>
                  ))}
                </select>
              </div>

              {debtFormMode === 'advance' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Nội dung / Đợt ứng trước
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      value={debtForm.customLabel}
                      onChange={(e) =>
                        setDebtForm((p) => ({ ...p, customLabel: e.target.value }))
                      }
                      placeholder="VD: Ứng trước phí dịch vụ năm 2026 / Quý 2-4"
                      className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#334155] mb-1">
                        Số tiền khách ứng trước (VNĐ)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={debtForm.da_thu}
                        onChange={(e) => {
                          const n = parseFee(e.target.value);
                          setDebtForm((p) => ({ ...p, da_thu: n > 0 ? formatFee(n) : '' }));
                        }}
                        placeholder="VD: 6.000.000"
                        className="w-full px-3 py-2 text-xs font-mono font-semibold tabular-nums text-[#0F766E] bg-white border border-[#99F6E4] rounded-lg focus:outline-none focus:border-[#0F766E]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#334155] mb-1">
                        Ngày nhận tiền
                      </label>
                      <input
                        type="date"
                        value={debtForm.ngay_thu}
                        onChange={(e) =>
                          setDebtForm((p) => ({
                            ...p,
                            ngay_thu: e.target.value,
                            han_thu: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                  </div>

                  {parseFee(debtForm.da_thu) > 0 && (
                    <div className="p-3 bg-[#F0FDFA] border border-[#99F6E4] rounded-lg text-xs text-[#0F766E]">
                      <div className="font-semibold">
                        Số dư ghi nhận: -{formatFee(parseFee(debtForm.da_thu))} VNĐ (Khách ứng trước)
                      </div>
                      <div className="text-[11px] mt-0.5 text-[#115E59]">
                        Hệ thống tách riêng ở thẻ &ldquo;Khách ứng trước (Dư âm)&rdquo; và tự động cấn trừ với các kỳ phí kế toán cùng MST khi xem chế độ Gộp theo MST.
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {!editingDebt && (
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#334155] mb-1">
                          Loại kỳ
                        </label>
                        <select
                          value={debtForm.periodType}
                          onChange={(e) => {
                            const t = e.target.value as 'month' | 'quarter';
                            const d = getDefaultTaxPeriod(t);
                            setDebtForm((p) => ({
                              ...p,
                              periodType: t,
                              year: d.year,
                              periodNumber: d.periodNumber,
                              han_thu: getBillingDueDateIso(t, d.year, d.periodNumber),
                            }));
                          }}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                        >
                          <option value="quarter">Quý</option>
                          <option value="month">Tháng</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#334155] mb-1">
                          Kỳ số
                        </label>
                        <select
                          value={debtForm.periodNumber}
                          onChange={(e) => {
                            const num = Number(e.target.value);
                            setDebtForm((p) => ({
                              ...p,
                              periodNumber: num,
                              han_thu: getBillingDueDateIso(p.periodType, p.year, num),
                            }));
                          }}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                        >
                          {debtForm.periodType === 'quarter'
                            ? [1, 2, 3, 4].map((q) => (
                                <option key={q} value={q}>
                                  Quý {q}
                                </option>
                              ))
                            : Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                                <option key={m} value={m}>
                                  Tháng {String(m).padStart(2, '0')}
                                </option>
                              ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#334155] mb-1">Năm</label>
                        <select
                          value={debtForm.year}
                          onChange={(e) => {
                            const y = Number(e.target.value);
                            setDebtForm((p) => ({
                              ...p,
                              year: y,
                              han_thu: getBillingDueDateIso(p.periodType, y, p.periodNumber),
                            }));
                          }}
                          className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                        >
                          {yearOptions.map((y) => (
                            <option key={y} value={y}>
                              {y}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#334155] mb-1">
                        Phí định kỳ (VNĐ)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={debtForm.phi_dinh_ky}
                        onChange={(e) => {
                          const n = parseFee(e.target.value);
                          setDebtForm((p) => ({ ...p, phi_dinh_ky: n > 0 ? formatFee(n) : '' }));
                        }}
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#334155] mb-1">
                        Phí phát sinh thêm (VNĐ)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={debtForm.phi_phat_sinh}
                        onChange={(e) => {
                          const n = parseFee(e.target.value);
                          setDebtForm((p) => ({ ...p, phi_phat_sinh: n > 0 ? formatFee(n) : '' }));
                        }}
                        placeholder="0"
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#334155] mb-1">
                        Đã thu (VNĐ)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={debtForm.da_thu}
                        onChange={(e) => {
                          const n = parseFee(e.target.value);
                          setDebtForm((p) => ({ ...p, da_thu: n > 0 ? formatFee(n) : '' }));
                        }}
                        placeholder="0 (nhập lớn hơn tổng phí nếu thu dư)"
                        className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#334155] mb-1">
                        Hạn thu
                      </label>
                      <input
                        type="date"
                        value={debtForm.han_thu}
                        onChange={(e) => setDebtForm((p) => ({ ...p, han_thu: e.target.value }))}
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                  </div>

                  {(() => {
                    const tong = parseFee(debtForm.phi_dinh_ky) + parseFee(debtForm.phi_phat_sinh);
                    const paid = parseFee(debtForm.da_thu);
                    if (paid > tong) {
                      return (
                        <div className="p-2.5 bg-[#F0FDFA] border border-[#99F6E4] rounded-lg text-xs text-[#0F766E]">
                          Đã thu vượt tổng phí → Tự động ghi nhận số dư âm (Khách ứng trước):{' '}
                          <span className="font-mono font-bold">
                            -{formatFee(paid - tong)} VNĐ
                          </span>
                        </div>
                      );
                    }
                    return null;
                  })()}
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">Ghi chú</label>
                <input
                  type="text"
                  value={debtForm.ghi_chu}
                  onChange={(e) => setDebtForm((p) => ({ ...p, ghi_chu: e.target.value }))}
                  placeholder={
                    debtFormMode === 'advance'
                      ? 'VD: Khách CK trước phí 6 tháng / 1 năm qua Vietcombank...'
                      : 'VD: Gồm phí lập BCTC năm hoặc hẹn chuyển khoản ngày...'
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-[#334155]">
                    Link Google Drive bản chụp hóa đơn / chứng từ
                  </label>
                  {debtForm.invoice_link.trim() && isSafeHttpUrl(debtForm.invoice_link.trim()) && (
                    <a
                      href={debtForm.invoice_link.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D] hover:underline"
                    >
                      <span>Mở thử</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={debtForm.invoice_link}
                    maxLength={1000}
                    onChange={(e) =>
                      setDebtForm((p) => ({ ...p, invoice_link: e.target.value }))
                    }
                    placeholder="https://drive.google.com/file/d/..."
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={() => setDrivePickerMode('debt_form')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span>Chọn Drive</span>
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDebtFormModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingDebt}
                  className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 ${
                    debtFormMode === 'advance'
                      ? 'bg-[#0F766E] hover:bg-[#115E59]'
                      : 'bg-[#1D4ED8] hover:bg-[#1E40AF]'
                  }`}
                >
                  {isSavingDebt
                    ? 'Đang lưu...'
                    : debtFormMode === 'advance'
                    ? 'Lưu khoản ứng trước'
                    : 'Lưu khoản thu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL 3: PARTIAL PAYMENT FOR ACCOUNTING DEBT                     */}
      {/* ================================================================ */}
      {paymentTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                  Ghi nhận thu tiền — {paymentTarget.periodLabel}
                </h3>
                <p className="text-xs text-[#64748B] truncate mt-0.5">
                  <span className="font-mono text-[#1D4ED8]">{paymentTarget.mst}</span> ·{' '}
                  {paymentTarget.ten_cty}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentTarget(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAccountingPayment} className="p-5 space-y-4">
              <div className="grid grid-cols-3 gap-2 p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-center">
                <div>
                  <div className="text-[11px] text-[#64748B]">Tổng phí</div>
                  <div className="text-xs font-bold font-mono tabular-nums text-[#0F172A] mt-0.5">
                    {formatFee(paymentTarget.tong_phi)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Đã thu</div>
                  <div className="text-xs font-bold font-mono tabular-nums text-[#16A34A] mt-0.5">
                    {formatFee(paymentTarget.da_thu)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#64748B]">Còn nợ</div>
                  <div className="text-xs font-bold font-mono tabular-nums text-[#DC2626] mt-0.5">
                    {formatFee(Math.max(0, paymentTarget.tong_phi - paymentTarget.da_thu))}
                  </div>
                </div>
              </div>

              {/* VAT 8% Toggle */}
              {(() => {
                const rem = Math.max(0, paymentTarget.tong_phi - paymentTarget.da_thu);
                const fullWithVat = Math.round(rem * 1.08);
                return (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#334155]">
                        Thuế hóa đơn
                      </span>
                      <div className="inline-flex items-center p-0.5 bg-[#F1F5F9] rounded-lg">
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentIncludeVat8(false);
                            const current = parseFee(paymentAddInput);
                            if (rem > 0 && Math.abs(current - fullWithVat) <= 10) {
                              setPaymentAddInput(formatFee(rem));
                            }
                          }}
                          className={`px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-colors ${
                            !paymentIncludeVat8
                              ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                              : 'text-[#475569] hover:text-[#0F172A]'
                          }`}
                        >
                          Không thuế
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentIncludeVat8(true);
                            const current = parseFee(paymentAddInput);
                            if (rem > 0 && current === rem) {
                              setPaymentAddInput(formatFee(fullWithVat));
                            }
                          }}
                          className={`px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-colors ${
                            paymentIncludeVat8
                              ? 'bg-[#1D4ED8] text-white shadow-xs font-semibold'
                              : 'text-[#475569] hover:text-[#0F172A]'
                          }`}
                        >
                          + Thuế 8%
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-[#334155]">
                    {paymentIncludeVat8
                      ? 'Tổng tiền thực thu gồm thuế 8% (VNĐ)'
                      : 'Số tiền thu đợt này (VNĐ)'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const rem = Math.max(0, paymentTarget.tong_phi - paymentTarget.da_thu);
                      const target = paymentIncludeVat8 ? Math.round(rem * 1.08) : rem;
                      setPaymentAddInput(target > 0 ? formatFee(target) : '');
                    }}
                    className="text-[11px] font-semibold text-[#16A34A] hover:underline"
                  >
                    {paymentIncludeVat8 ? 'Thu đủ (+thuế 8%)' : 'Thu đủ phần còn lại'}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  value={paymentAddInput}
                  onChange={(e) => {
                    const n = parseFee(e.target.value);
                    setPaymentAddInput(n > 0 ? formatFee(n) : '');
                  }}
                  placeholder={
                    paymentIncludeVat8
                      ? 'Nhập tổng tiền khách chuyển (đã gồm thuế 8%)...'
                      : 'Nhập số tiền khách vừa thanh toán (nhập dư sẽ tự ghi ứng trước)'
                  }
                  className="w-full px-3 py-2 text-sm font-mono font-semibold tabular-nums bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#16A34A]"
                />
                {(() => {
                  const entered = parseFee(paymentAddInput);
                  const rem = Math.max(0, paymentTarget.tong_phi - paymentTarget.da_thu);
                  const expectedFullWithVat = Math.round(rem * 1.08);
                  const baseAdded =
                    paymentIncludeVat8 && entered > 0
                      ? rem > 0 && Math.abs(entered - expectedFullWithVat) <= 1
                        ? rem
                        : Math.round(entered / 1.08)
                      : entered;
                  const vatAmount =
                    paymentIncludeVat8 && entered > 0 ? Math.max(0, entered - baseAdded) : 0;
                  const matchesVat8WhenOff =
                    !paymentIncludeVat8 &&
                    rem > 0 &&
                    entered > rem &&
                    Math.abs(expectedFullWithVat - entered) <= 10;

                  return (
                    <>
                      {paymentIncludeVat8 && entered > 0 && (
                        <div className="mt-2 p-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-[11.5px] text-[#1E3A8A] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono tabular-nums">
                          <span>
                            Gạch sổ (chưa thuế): <strong>{formatFee(baseAdded)} đ</strong>
                          </span>
                          <span>
                            Thuế 8%: <strong>{formatFee(vatAmount)} đ</strong>
                          </span>
                        </div>
                      )}
                      {matchesVat8WhenOff && (
                        <div className="mt-2 p-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-[11.5px] text-[#1E3A8A] flex items-center justify-between gap-2">
                          <span>
                            Khớp đúng công nợ +thuế 8% ({formatFee(rem)} + {formatFee(entered - rem)} đ).
                          </span>
                          <button
                            type="button"
                            onClick={() => setPaymentIncludeVat8(true)}
                            className="font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                          >
                            Bật +thuế 8%
                          </button>
                        </div>
                      )}
                      {baseAdded > rem && !matchesVat8WhenOff && (
                        <div className="mt-2 p-2.5 bg-[#F0FDFA] border border-[#99F6E4] rounded-lg text-[11.5px] text-[#0F766E]">
                          Thu vượt còn nợ{' '}
                          <span className="font-mono font-bold">
                            +{formatFee(baseAdded - rem)} VNĐ
                          </span>{' '}
                          → Phần dư sẽ tự động ghi nhận số dư âm{' '}
                          <span className="font-mono font-bold">
                            (-{formatFee(baseAdded - rem)} VNĐ)
                          </span>{' '}
                          ở mục Khách ứng trước.
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Ngày thanh toán
                </label>
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">
                  Ghi chú thu tiền / hẹn trả
                </label>
                <input
                  type="text"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="VD: CK Vietcombank đợt 1..."
                  className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-[#334155]">
                    Link Google Drive bản chụp hóa đơn
                  </label>
                  {paymentInvoiceLink.trim() && isSafeHttpUrl(paymentInvoiceLink.trim()) && (
                    <a
                      href={paymentInvoiceLink.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D] hover:underline"
                    >
                      <span>Mở thử</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={paymentInvoiceLink}
                    maxLength={1000}
                    onChange={(e) => setPaymentInvoiceLink(e.target.value)}
                    placeholder="https://drive.google.com/file/d/..."
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={() => setDrivePickerMode('payment')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span>Drive</span>
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPaymentTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingPayment}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg disabled:opacity-60"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  <span>{isSavingPayment ? 'Đang lưu...' : 'Xác nhận thu tiền'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL 4: QUICK GOOGLE DRIVE INVOICE PHOTO LINK                   */}
      {/* ================================================================ */}
      {invoiceEditTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
          <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                  Gắn link Google Drive bản chụp hóa đơn
                </h3>
                <p className="text-xs text-[#64748B] truncate mt-0.5">
                  <span className="font-mono text-[#1D4ED8]">{invoiceEditTarget.mst}</span> ·{' '}
                  {invoiceEditTarget.ten_cty} · {invoiceEditTarget.periodLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceEditTarget(null)}
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitQuickInvoiceLink} className="p-5 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-[#334155]">
                    Đường dẫn bản chụp hóa đơn / chứng từ trên Google Drive
                  </label>
                  {invoiceLinkInput.trim() && isSafeHttpUrl(invoiceLinkInput.trim()) && (
                    <a
                      href={invoiceLinkInput.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D] hover:underline"
                    >
                      <span>Mở thử</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={invoiceLinkInput}
                    maxLength={1000}
                    autoFocus
                    onChange={(e) => setInvoiceLinkInput(e.target.value)}
                    placeholder="https://drive.google.com/file/d/..."
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={() => setDrivePickerMode('quick_invoice')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg whitespace-nowrap shrink-0"
                  >
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span>Chọn từ Drive</span>
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-[#64748B]">
                  Link bản chụp hóa đơn cũng sẽ tự động đính kèm khi bạn bấm &ldquo;Chép tin nhắc thanh toán&rdquo; để gửi cho khách hàng.
                </p>
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
                {invoiceEditTarget.invoice_link ? (
                  <button
                    type="button"
                    disabled={isSavingInvoiceLink}
                    onClick={async () => {
                      setIsSavingInvoiceLink(true);
                      try {
                        await onQuickUpdateInvoiceLink(invoiceEditTarget, '');
                        setInvoiceEditTarget(null);
                      } finally {
                        setIsSavingInvoiceLink(false);
                      }
                    }}
                    className="px-3 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FFF1F2] rounded-lg"
                  >
                    Gỡ link
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setInvoiceEditTarget(null)}
                    className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingInvoiceLink}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
                  >
                    {isSavingInvoiceLink ? 'Đang lưu...' : 'Lưu link hóa đơn'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Excel Existing Debt Import Preview Modal */}
      <AccountingDebtImportModal
        isOpen={Boolean(excelParseResult)}
        result={excelParseResult}
        onClose={() => setExcelParseResult(null)}
        onConfirm={async (opts) => {
          if (!excelParseResult) return;
          await onImportExcel({
            ...opts,
            filename: excelParseResult.filename,
          });
        }}
      />

      {/* Shared Google Drive Picker Modal for Invoice Photos */}
      <DrivePickerModal
        isOpen={drivePickerMode !== null}
        accessToken={driveAccessToken}
        driveAccountEmail={driveAccountEmail}
        isConnecting={isConnectingDrive}
        initialQuery={
          drivePickerMode === 'quick_invoice'
            ? invoiceEditTarget?.mst || invoiceEditTarget?.ten_cty || ''
            : drivePickerMode === 'payment'
            ? paymentTarget?.mst || paymentTarget?.ten_cty || ''
            : clients.find((c) => c.docId === debtForm.clientId)?.mst || ''
        }
        onConnectDrive={onConnectDrive}
        onDisconnectDrive={onDisconnectDrive}
        onTokenExpired={onDriveTokenExpired}
        onSelectLink={(url) => {
          if (drivePickerMode === 'quick_invoice') {
            setInvoiceLinkInput(url);
          } else if (drivePickerMode === 'payment') {
            setPaymentInvoiceLink(url);
          } else if (drivePickerMode === 'debt_form') {
            setDebtForm((p) => ({ ...p, invoice_link: url }));
          }
        }}
        onClose={() => setDrivePickerMode(null)}
      />
    </div>
  );
};
