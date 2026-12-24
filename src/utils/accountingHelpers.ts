import {
  AccountingClient,
  AccountingClientStatus,
  AccountingDebt,
  AccountingFilingCycle,
  AccountingTaxFiling,
  AccountingTaxItem,
  AccountingWebAccount,
  AccountingWebAccountGroup,
  JobRecord,
  TaxFilingPeriodType,
  TaxFilingStatus,
  TokenHolderType,
  TokenWarningDays,
} from '../types';
import {
  formatDateDisplay,
  formatFee,
  getJobDebtInfo,
  getTodayIsoDate,
  isSafeHttpUrl,
  parseDateToLocal,
  parseFee,
  removeVietnameseTones,
} from './formatters';

let xlsxPromise: Promise<typeof import('xlsx')> | null = null;
function loadXlsx(): Promise<typeof import('xlsx')> {
  if (!xlsxPromise) {
    xlsxPromise = import('xlsx');
  }
  return xlsxPromise;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const TOKEN_PROVIDER_SUGGESTIONS: string[] = [
  'Viettel-CA',
  'VNPT-CA',
  'Vina-CA',
  'BKAV-CA',
  'NewCA',
  'EasyCA',
  'FPT-CA',
  'FastCA',
  'EFY-CA',
  'MISA eSign',
  'NC-CA',
  'Khác',
];

export const DEFAULT_WEB_PORTAL_PRESETS: Array<{
  nhom: AccountingWebAccountGroup;
  ten_trang: string;
  url: string;
}> = [
  {
    nhom: 'Thuế điện tử',
    ten_trang: 'Thuế điện tử (eTax)',
    url: 'https://thuedientu.gdt.gov.vn',
  },
  {
    nhom: 'Hóa đơn điện tử',
    ten_trang: 'Hóa đơn điện tử Tổng cục Thuế',
    url: 'https://hoadondientu.gdt.gov.vn',
  },
  {
    nhom: 'Hóa đơn điện tử',
    ten_trang: 'MISA meInvoice',
    url: 'https://app.meinvoice.vn',
  },
  {
    nhom: 'BHXH',
    ten_trang: 'Cổng dịch vụ công BHXH',
    url: 'https://dichvucong.baohiemxahoi.gov.vn',
  },
  {
    nhom: 'Ngân hàng',
    ten_trang: 'Internet Banking Doanh nghiệp',
    url: '',
  },
  {
    nhom: 'Chữ ký số / Token',
    ten_trang: 'Quản lý Chữ ký số',
    url: '',
  },
];

// --- MST & DETERMINISTIC ID HELPERS ---
export function normalizeMst(mst: string | undefined | null): string {
  return String(mst || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function clientMstToDocId(mst: string): string {
  const clean = normalizeMst(mst)
    .replace(/[^A-Z0-9-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (!clean) {
    return `acc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  return `acc_${clean}`.slice(0, 120);
}

export function taxFilingDocId(clientId: string, periodKey: string): string {
  const safeClient = clientId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const safePeriod = periodKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  return `tax_${safeClient}_${safePeriod}`.slice(0, 124);
}

export function accountingDebtDocId(clientId: string, periodKey: string): string {
  const safeClient = clientId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const safePeriod = periodKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  return `debt_${safeClient}_${safePeriod}`.slice(0, 124);
}

export function createWebAccountId(): string {
  return `wa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// --- TOKEN EXPIRY HELPERS (30 / 45 DAYS) ---
export type TokenExpiryLevel = 'expired' | 'expiring_soon' | 'ok' | 'unknown';

export interface TokenExpiryAlert {
  level: TokenExpiryLevel;
  daysUntilExpiry: number | null;
  expiryDate: Date | null;
  expiryDateLabel: string;
  label: string;
  shortLabel: string;
  needsAttention: boolean;
}

export function computeTokenExpiryAlert(
  expiryDateStr: string | undefined | null,
  warningDays: TokenWarningDays = 30
): TokenExpiryAlert {
  const parsed = parseDateToLocal(expiryDateStr || undefined);
  if (!parsed) {
    return {
      level: 'unknown',
      daysUntilExpiry: null,
      expiryDate: null,
      expiryDateLabel: '',
      label: 'Chưa cập nhật hạn Token',
      shortLabel: 'Chưa có hạn',
      needsAttention: false,
    };
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const diffDays = Math.round((target.getTime() - today.getTime()) / MS_PER_DAY);
  const expiryDateLabel = formatDateDisplay(expiryDateStr || undefined);

  if (diffDays < 0) {
    const overdue = Math.abs(diffDays);
    return {
      level: 'expired',
      daysUntilExpiry: diffDays,
      expiryDate: target,
      expiryDateLabel,
      label: `Đã hết hạn ${overdue} ngày (${expiryDateLabel})`,
      shortLabel: `Hết hạn ${overdue} ngày`,
      needsAttention: true,
    };
  }

  if (diffDays === 0) {
    return {
      level: 'expiring_soon',
      daysUntilExpiry: 0,
      expiryDate: target,
      expiryDateLabel,
      label: `Hết hạn hôm nay (${expiryDateLabel})`,
      shortLabel: 'Hết hạn hôm nay',
      needsAttention: true,
    };
  }

  if (diffDays <= warningDays) {
    return {
      level: 'expiring_soon',
      daysUntilExpiry: diffDays,
      expiryDate: target,
      expiryDateLabel,
      label: `Sắp hết hạn · còn ${diffDays} ngày (${expiryDateLabel})`,
      shortLabel: `Còn ${diffDays} ngày`,
      needsAttention: true,
    };
  }

  return {
    level: 'ok',
    daysUntilExpiry: diffDays,
    expiryDate: target,
    expiryDateLabel,
    label: `Còn hạn ${diffDays} ngày (${expiryDateLabel})`,
    shortLabel: `Còn ${diffDays} ngày`,
    needsAttention: false,
  };
}

export function addYearsToIsoDate(
  baseDateStr: string | undefined | null,
  years: number
): string {
  const parsed = parseDateToLocal(baseDateStr || undefined);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const base = parsed && parsed.getTime() >= today.getTime() ? parsed : today;
  const next = new Date(base.getFullYear() + years, base.getMonth(), base.getDate());
  const yyyy = next.getFullYear();
  const mm = String(next.getMonth() + 1).padStart(2, '0');
  const dd = String(next.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function buildTokenRenewalMessage(
  client: AccountingClient,
  alert: TokenExpiryAlert
): string {
  const company = client.ten_cty || `MST ${client.mst}`;
  const provider = client.token_nha_cung_cap
    ? ` (${client.token_nha_cung_cap})`
    : '';
  const contactGreeting = client.ten_khach ? `Anh/Chị ${client.ten_khach}` : 'Anh/Chị';

  if (alert.level === 'expired') {
    const overdue = Math.abs(alert.daysUntilExpiry ?? 0);
    return (
      `Kính chào ${contactGreeting},\n` +
      `Chữ ký số (Token)${provider} của ${company} (MST: ${client.mst}) đã hết hạn vào ngày ${alert.expiryDateLabel} (quá hạn ${overdue} ngày).\n` +
      `Để không bị gián đoạn việc ký nộp tờ khai thuế và phát hành hóa đơn điện tử, nhờ Anh/Chị sớm xác nhận gói gia hạn Chữ ký số (1 năm / 2 năm / 3 năm) để bên em hỗ trợ gia hạn ngay nhé. Trân trọng cảm ơn!`
    );
  }

  return (
    `Kính chào ${contactGreeting},\n` +
    `Chữ ký số (Token)${provider} của ${company} (MST: ${client.mst}) sẽ hết hạn vào ngày ${alert.expiryDateLabel} (còn ${alert.daysUntilExpiry ?? 0} ngày).\n` +
    `Để chủ động ký nộp tờ khai thuế và xuất hóa đơn không bị gián đoạn, nhờ Anh/Chị sớm xác nhận nhu cầu gia hạn Chữ ký số (1 năm / 2 năm / 3 năm) để bên em tiến hành gia hạn kịp thời nhé. Trân trọng cảm ơn!`
  );
}

// --- TAX FILING PERIOD & MATRIX HELPERS ---
export interface TaxColumnDef {
  code: string;
  label: string;
  isDefault: boolean;
}

export const DEFAULT_TAX_COLUMNS: TaxColumnDef[] = [
  { code: 'GTGT', label: 'Thuế GTGT', isDefault: true },
  { code: 'TNCN', label: 'Thuế TNCN', isDefault: true },
  { code: 'TNDN', label: 'TNDN tạm tính', isDefault: true },
  { code: 'BCTC', label: 'BCTC năm', isDefault: true },
];

export const CUSTOM_TAX_SUGGESTIONS: string[] = [
  'BHXH',
  'Hóa đơn ĐT',
  'Thuế Môn bài',
  'QT Thuế TNDN',
  'QT Thuế TNCN',
  'Báo cáo Thống kê',
  'Tình hình SDHĐ',
];

export const TAX_STATUS_ORDER: TaxFilingStatus[] = [
  'chua_lam',
  'dang_lam',
  'cho_ky',
  'da_nop',
  'khong_phat_sinh',
];

export const TAX_STATUS_META: Record<
  TaxFilingStatus,
  {
    label: string;
    shortLabel: string;
    textClass: string;
    bgClass: string;
    borderClass: string;
  }
> = {
  chua_lam: {
    label: 'Chưa làm',
    shortLabel: 'Chưa làm',
    textClass: 'text-[#64748B]',
    bgClass: 'bg-[#F8FAFC] hover:bg-[#F1F5F9]',
    borderClass: 'border-[#E2E8F0]',
  },
  dang_lam: {
    label: 'Đang làm',
    shortLabel: 'Đang làm',
    textClass: 'text-[#1D4ED8]',
    bgClass: 'bg-[#EFF6FF] hover:bg-[#DBEAFE]',
    borderClass: 'border-[#BFDBFE]',
  },
  cho_ky: {
    label: 'Chờ khách ký',
    shortLabel: 'Chờ ký',
    textClass: 'text-[#B45309]',
    bgClass: 'bg-[#FFFBEB] hover:bg-[#FEF3C7]',
    borderClass: 'border-[#FDE68A]',
  },
  da_nop: {
    label: 'Đã nộp',
    shortLabel: 'Đã nộp',
    textClass: 'text-[#15803D]',
    bgClass: 'bg-[#F0FDF4] hover:bg-[#DCFCE7]',
    borderClass: 'border-[#BBF7D0]',
  },
  khong_phat_sinh: {
    label: 'Không phát sinh',
    shortLabel: 'KPS',
    textClass: 'text-[#475569]',
    bgClass: 'bg-[#F1F5F9] hover:bg-[#E2E8F0]',
    borderClass: 'border-[#CBD5E1]',
  },
};

export function isTaxItemComplete(status: TaxFilingStatus): boolean {
  return status === 'da_nop' || status === 'khong_phat_sinh';
}

export function getNextTaxStatus(current: TaxFilingStatus): TaxFilingStatus {
  const idx = TAX_STATUS_ORDER.indexOf(current);
  return TAX_STATUS_ORDER[(idx + 1) % TAX_STATUS_ORDER.length];
}

export function makeCustomTaxCode(label: string): string {
  const slug = removeVietnameseTones(label)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 36);
  return `CUSTOM_${slug || 'KHAC'}`;
}

export function buildPeriodKey(
  periodType: TaxFilingPeriodType,
  year: number,
  periodNumber: number
): string {
  if (periodType === 'month') {
    return `${year}-M${String(periodNumber).padStart(2, '0')}`;
  }
  if (periodType === 'quarter') {
    return `${year}-Q${periodNumber}`;
  }
  return `${year}-Y`;
}

export function formatPeriodLabel(
  periodType: TaxFilingPeriodType,
  year: number,
  periodNumber: number
): string {
  if (periodType === 'month') {
    return `Tháng ${String(periodNumber).padStart(2, '0')}/${year}`;
  }
  if (periodType === 'quarter') {
    return `Quý ${periodNumber}/${year}`;
  }
  return `Năm ${year}`;
}

export function getDefaultTaxPeriod(periodType: TaxFilingPeriodType): {
  year: number;
  periodNumber: number;
  periodKey: string;
  label: string;
} {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  if (periodType === 'month') {
    return {
      year,
      periodNumber: month,
      periodKey: buildPeriodKey('month', year, month),
      label: formatPeriodLabel('month', year, month),
    };
  }
  if (periodType === 'quarter') {
    const q = Math.floor((month - 1) / 3) + 1;
    return {
      year,
      periodNumber: q,
      periodKey: buildPeriodKey('quarter', year, q),
      label: formatPeriodLabel('quarter', year, q),
    };
  }
  return {
    year: month <= 4 ? year - 1 : year,
    periodNumber: 0,
    periodKey: buildPeriodKey('year', month <= 4 ? year - 1 : year, 0),
    label: formatPeriodLabel('year', month <= 4 ? year - 1 : year, 0),
  };
}

export interface StatutoryDeadlineInfo {
  deadlineIso: string;
  deadlineDisplay: string;
  daysUntilDeadline: number;
  isOverdue: boolean;
  isSoon: boolean;
  label: string;
}

export function getStatutoryTaxDeadline(
  periodType: TaxFilingPeriodType,
  year: number,
  periodNumber: number
): StatutoryDeadlineInfo {
  let deadlineDate: Date;
  if (periodType === 'month') {
    // 20th of the following month
    const nextMonthYear = periodNumber === 12 ? year + 1 : year;
    const nextMonthIdx = periodNumber === 12 ? 0 : periodNumber; // JS 0-indexed next month
    deadlineDate = new Date(nextMonthYear, nextMonthIdx, 20);
  } else if (periodType === 'quarter') {
    // Last day of the first month of the following quarter
    if (periodNumber === 1) deadlineDate = new Date(year, 3, 30); // 30/04
    else if (periodNumber === 2) deadlineDate = new Date(year, 6, 31); // 31/07
    else if (periodNumber === 3) deadlineDate = new Date(year, 9, 31); // 31/10
    else deadlineDate = new Date(year + 1, 0, 31); // 31/01 next year
  } else {
    // Annual BCTC: 31/03 of next year
    deadlineDate = new Date(year + 1, 2, 31);
  }

  const yyyy = deadlineDate.getFullYear();
  const mm = String(deadlineDate.getMonth() + 1).padStart(2, '0');
  const dd = String(deadlineDate.getDate()).padStart(2, '0');
  const deadlineIso = `${yyyy}-${mm}-${dd}`;
  const deadlineDisplay = `${dd}/${mm}/${yyyy}`;

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((deadlineDate.getTime() - today.getTime()) / MS_PER_DAY);
  const isOverdue = diffDays < 0;
  const isSoon = diffDays >= 0 && diffDays <= 10;

  let label = `Hạn nộp: ${deadlineDisplay} (còn ${diffDays} ngày)`;
  if (isOverdue) {
    label = `Đã qua hạn nộp ${Math.abs(diffDays)} ngày (${deadlineDisplay})`;
  } else if (diffDays === 0) {
    label = `Hạn chót hôm nay (${deadlineDisplay})`;
  }

  return {
    deadlineIso,
    deadlineDisplay,
    daysUntilDeadline: diffDays,
    isOverdue,
    isSoon,
    label,
  };
}

export function getBillingDueDateIso(
  periodType: 'month' | 'quarter',
  year: number,
  periodNumber: number
): string {
  if (periodType === 'month') {
    const lastDay = new Date(year, periodNumber, 0).getDate();
    const dd = String(Math.min(15, lastDay)).padStart(2, '0');
    return `${year}-${String(periodNumber).padStart(2, '0')}-${dd}`;
  }
  const endMonth = periodNumber * 3;
  return `${year}-${String(endMonth).padStart(2, '0')}-25`;
}

// --- UNIFIED DEBT (ACCOUNTING + LIVE JOBS BY MST) ---
export interface UnifiedDebtItem {
  source: 'accounting' | 'jobs';
  id: string;
  mst: string;
  normalizedMst: string;
  ten_cty: string;
  ten_khach: string;
  sdt: string;
  nhan_vien: string;
  periodKey: string;
  periodLabel: string;
  han_thu: string;
  description: string;
  tong_phi: number;
  da_thu: number;
  con_no: number; // > 0: phải thu (dư Nợ), 0: đã thu đủ, < 0: khách ứng trước (dư Có)
  paidPct: number;
  trang_thai: 'Chưa thu' | 'Thu một phần' | 'Đã thu đủ' | 'Ứng trước';
  ngay_thu: string;
  ghi_chu: string;
  invoice_link: string;
  accountingDebt?: AccountingDebt;
  jobIndex?: number;
  job?: JobRecord;
}

export interface GroupedMstDebtSummary {
  mst: string;
  normalizedMst: string;
  ten_cty: string;
  ten_khach: string;
  sdt: string;
  nhan_vien: string;
  totalFee: number;
  totalPaid: number;
  totalRemainingDebt: number;
  accountingRemainingDebt: number;
  jobsRemainingDebt: number;
  accountingCount: number;
  jobsCount: number;
  items: UnifiedDebtItem[];
}

export function buildUnifiedAccountingDebts(
  accountingClients: AccountingClient[],
  accountingDebts: AccountingDebt[],
  jobs: JobRecord[]
): UnifiedDebtItem[] {
  const clientById = new Map<string, AccountingClient>();
  const clientByMst = new Map<string, AccountingClient>();
  for (const c of accountingClients) {
    if (c.docId) clientById.set(c.docId, c);
    const nm = normalizeMst(c.mst);
    if (nm) clientByMst.set(nm, c);
  }

  const list: UnifiedDebtItem[] = [];

  for (const d of accountingDebts) {
    const nm = normalizeMst(d.mst);
    const matchedClient = clientById.get(d.clientId) || (nm ? clientByMst.get(nm) : undefined);
    const tong = Math.max(0, d.tong_phi || d.phi_dinh_ky + d.phi_phat_sinh);
    const paid = Math.max(0, d.da_thu || 0);
    const remaining = tong - paid;
    const paidPct = tong > 0 ? Math.min(100, Math.round((paid / tong) * 100)) : 100;
    const status: UnifiedDebtItem['trang_thai'] =
      remaining < 0
        ? 'Ứng trước'
        : remaining === 0
        ? 'Đã thu đủ'
        : paid > 0
        ? 'Thu một phần'
        : 'Chưa thu';

    const description =
      tong === 0 && paid > 0
        ? `Khách ứng trước phí dịch vụ (${d.periodLabel})`
        : d.phi_phat_sinh > 0
        ? `Phí dịch vụ ${d.periodLabel} + phát sinh ${formatFee(d.phi_phat_sinh)} đ`
        : `Phí dịch vụ kế toán ${d.periodLabel}`;

    list.push({
      source: 'accounting',
      id: d.docId || accountingDebtDocId(d.clientId, d.periodKey),
      mst: matchedClient?.mst || d.mst,
      normalizedMst: nm,
      ten_cty: matchedClient?.ten_cty || d.ten_cty,
      ten_khach: matchedClient?.ten_khach || d.ten_khach,
      sdt: matchedClient?.sdt || d.sdt,
      nhan_vien: matchedClient?.nhan_vien || d.nhan_vien,
      periodKey: d.periodKey,
      periodLabel: d.periodLabel,
      han_thu: d.han_thu,
      description,
      tong_phi: tong,
      da_thu: paid,
      con_no: remaining,
      paidPct,
      trang_thai: status,
      ngay_thu: d.ngay_thu || '',
      ghi_chu: d.ghi_chu || '',
      invoice_link: d.invoice_link || '',
      accountingDebt: d,
    });
  }

  // Live pull outstanding debts from Jobs & Clients matching Accounting Clients MST
  jobs.forEach((job, jobIndex) => {
    const nm = normalizeMst(job.mst);
    if (!nm) return;
    const matchedClient = clientByMst.get(nm);
    if (!matchedClient) return;

    const debtInfo = getJobDebtInfo(job);
    if (!debtInfo.isDebt || debtInfo.remainingDebt <= 0) return;

    list.push({
      source: 'jobs',
      id: `jobdebt_${job.docId || jobIndex}`,
      mst: matchedClient.mst || job.mst,
      normalizedMst: nm,
      ten_cty: matchedClient.ten_cty || job.ten_cty,
      ten_khach: matchedClient.ten_khach || job.ten_khach || '',
      sdt: matchedClient.sdt || job.fone || '',
      nhan_vien: job.nhan_vien || matchedClient.nhan_vien || '',
      periodKey: 'JOBS',
      periodLabel: job.loai_hs || 'Hồ sơ phát sinh',
      han_thu: job.ngay_kt || job.ngay_nhan || '',
      description: [job.loai_hs, job.noi_dung].filter(Boolean).join(' · ') || 'Hồ sơ Công việc & KH',
      tong_phi: debtInfo.totalFee,
      da_thu: debtInfo.paidAmount,
      con_no: debtInfo.remainingDebt,
      paidPct: debtInfo.paidPct,
      trang_thai: debtInfo.paidAmount > 0 ? 'Thu một phần' : 'Chưa thu',
      ngay_thu: job.ngay_thu || '',
      ghi_chu: job.ghi_chu_no || job.ghi_chu || '',
      invoice_link: '',
      jobIndex,
      job,
    });
  });

  return list;
}

export function groupUnifiedDebtsByMst(items: UnifiedDebtItem[]): GroupedMstDebtSummary[] {
  const map = new Map<string, GroupedMstDebtSummary>();

  for (const item of items) {
    const key = item.normalizedMst || item.mst;
    let group = map.get(key);
    if (!group) {
      group = {
        mst: item.mst,
        normalizedMst: key,
        ten_cty: item.ten_cty,
        ten_khach: item.ten_khach,
        sdt: item.sdt,
        nhan_vien: item.nhan_vien,
        totalFee: 0,
        totalPaid: 0,
        totalRemainingDebt: 0,
        accountingRemainingDebt: 0,
        jobsRemainingDebt: 0,
        accountingCount: 0,
        jobsCount: 0,
        items: [],
      };
      map.set(key, group);
    }

    group.totalFee += item.tong_phi;
    group.totalPaid += item.da_thu;
    group.totalRemainingDebt += item.con_no;
    if (item.source === 'accounting') {
      group.accountingRemainingDebt += item.con_no;
      group.accountingCount += 1;
    } else {
      group.jobsRemainingDebt += item.con_no;
      group.jobsCount += 1;
    }
    group.items.push(item);
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalRemainingDebt - a.totalRemainingDebt || a.ten_cty.localeCompare(b.ten_cty, 'vi')
  );
}

export function buildSingleDebtReminderMessage(item: UnifiedDebtItem): string {
  const greeting = item.ten_khach ? `Anh/Chị ${item.ten_khach}` : 'Anh/Chị';
  const sourceDesc =
    item.source === 'accounting'
      ? `phí dịch vụ kế toán ${item.periodLabel}`
      : `phí hồ sơ ${item.periodLabel}`;
  const invoiceNote =
    item.invoice_link && isSafeHttpUrl(item.invoice_link)
      ? `- Bản chụp hóa đơn / chứng từ: ${item.invoice_link}\n`
      : '';

  if (item.con_no < 0) {
    const advanceAmt = Math.abs(item.con_no);
    const feeLines: string[] = [];
    if (item.tong_phi > 0) {
      feeLines.push(`- Phí dịch vụ theo hợp đồng (chưa VAT): ${formatFee(item.tong_phi)} VNĐ.`);
    }
    if (item.da_thu > 0) {
      feeLines.push(`- Công nợ đã thu / đã nhận: ${formatFee(item.da_thu)} VNĐ.`);
    }
    feeLines.push(`- Số tiền khách hàng đang ứng trước (dư Có): ${formatFee(advanceAmt)} VNĐ.`);
    return (
      `Kính chào ${greeting},\n` +
      `Bên em xin gửi xác nhận số dư ứng trước ${sourceDesc} của ${item.ten_cty} (MST: ${item.mst}):\n` +
      `${feeLines.join('\n')}\n` +
      invoiceNote +
      `Số tiền ứng trước này sẽ được tự động cấn trừ vào các kỳ phí dịch vụ tiếp theo. Trân trọng cảm ơn!`
    );
  }

  const amountBeforeVat = item.con_no;
  const vat8 = Math.round(amountBeforeVat * 0.08);
  const totalWithVat = amountBeforeVat + vat8;

  const lines: string[] = [];
  if (item.da_thu > 0) {
    lines.push(`- Phí dịch vụ theo hợp đồng (chưa thuế): ${formatFee(item.tong_phi)} VNĐ.`);
    lines.push(`- Công nợ đã thu: -${formatFee(item.da_thu)} VNĐ.`);
    lines.push(`- Số tiền còn cần thanh toán (chưa thuế): ${formatFee(amountBeforeVat)} VNĐ.`);
  } else {
    lines.push(`- Số tiền cần thanh toán theo hợp đồng (chưa thuế): ${formatFee(amountBeforeVat)} VNĐ.`);
  }
  lines.push(`- Tổng cộng số tiền cần thanh toán (đã bao gồm thuế 8%): ${formatFee(totalWithVat)} VNĐ.`);

  return (
    `Kính chào ${greeting},\n` +
    `Bên em xin gửi thông báo đối chiếu ${sourceDesc} của ${item.ten_cty} (MST: ${item.mst}):\n` +
    `${lines.join('\n')}\n` +
    invoiceNote +
    `Nhờ Anh/Chị sắp xếp chuyển khoản giúp bên em trong thời gian sớm nhất nhé. Trân trọng cảm ơn!`
  );
}

export function buildConsolidatedDebtReminderMessage(group: GroupedMstDebtSummary): string {
  const greeting = group.ten_khach ? `Anh/Chị ${group.ten_khach}` : 'Anh/Chị';
  const nonZeroItems = group.items.filter((i) => i.con_no !== 0);

  // List full contract/period fees without deducting paid amounts inline,
  // then show paid/advance amounts on separate dedicated lines so period fees are never misread as reduced.
  const feeItems = nonZeroItems.filter((i) => i.tong_phi > 0);
  const feeLines = feeItems.map((i, idx) => {
    const label =
      i.source === 'accounting'
        ? `Phí dịch vụ kế toán ${i.periodLabel}`
        : `Hồ sơ phát sinh: ${i.periodLabel}`;
    return `${idx + 1}. ${label}: ${formatFee(i.tong_phi)} VNĐ`;
  });

  const paidOnFeeItems = feeItems.filter((i) => i.da_thu > 0);
  const totalPaidOnFees = paidOnFeeItems.reduce((sum, i) => sum + i.da_thu, 0);

  const pureAdvanceItems = nonZeroItems.filter((i) => i.tong_phi === 0 && i.da_thu > 0);
  const totalPureAdvance = pureAdvanceItems.reduce((sum, i) => sum + i.da_thu, 0);

  const deductionLines: string[] = [];
  if (totalPaidOnFees > 0) {
    const detail =
      paidOnFeeItems.length > 0
        ? ` (${paidOnFeeItems.map((i) => `${i.periodLabel}: ${formatFee(i.da_thu)} đ`).join('; ')})`
        : '';
    deductionLines.push(`- Công nợ đã thu: -${formatFee(totalPaidOnFees)} VNĐ${detail}`);
  }
  if (totalPureAdvance > 0) {
    const detail =
      pureAdvanceItems.length > 0
        ? ` (${pureAdvanceItems.map((i) => `${i.periodLabel}: ${formatFee(i.da_thu)} đ`).join('; ')})`
        : '';
    deductionLines.push(`- Khách hàng ứng trước (cấn trừ): -${formatFee(totalPureAdvance)} VNĐ${detail}`);
  }

  const bodyLines = [...feeLines, ...deductionLines];

  const invoiceLinks = nonZeroItems
    .filter((i) => i.invoice_link && isSafeHttpUrl(i.invoice_link))
    .map((i) => `- Bản chụp hóa đơn (${i.periodLabel}): ${i.invoice_link}`);
  const invoiceSection = invoiceLinks.length > 0 ? `${invoiceLinks.join('\n')}\n` : '';

  if (group.totalRemainingDebt < 0) {
    return (
      `Kính chào ${greeting},\n` +
      `Bên em xin gửi bảng đối chiếu công nợ hiện tại của ${group.ten_cty} (MST: ${group.mst}):\n` +
      `${bodyLines.join('\n')}\n` +
      `=> Số dư khách hàng còn ứng trước sau đối trừ: ${formatFee(Math.abs(group.totalRemainingDebt))} VNĐ (sẽ cấn trừ vào kỳ phí tiếp theo).\n` +
      invoiceSection +
      `Trân trọng cảm ơn Anh/Chị!`
    );
  }

  const amountBeforeVat = group.totalRemainingDebt;
  const vat8 = Math.round(amountBeforeVat * 0.08);
  const totalWithVat = amountBeforeVat + vat8;

  return (
    `Kính chào ${greeting},\n` +
    `Bên em xin gửi bảng đối chiếu tổng công nợ hiện tại của ${group.ten_cty} (MST: ${group.mst}):\n` +
    `${bodyLines.join('\n')}\n` +
    `=> Số tiền cần thanh toán (chưa thuế): ${formatFee(amountBeforeVat)} VNĐ.\n` +
    `=> Tổng cộng số tiền cần thanh toán (đã bao gồm thuế 8%): ${formatFee(totalWithVat)} VNĐ.\n` +
    invoiceSection +
    `Nhờ Anh/Chị kiểm tra và sắp xếp chuyển khoản giúp bên em nhé. Trân trọng cảm ơn!`
  );
}

export interface ClientCredentialsMessageOptions {
  includeToken?: boolean;
  includeTokenPin?: boolean;
  includeWebPin?: boolean;
  selectedAccountIds?: string[];
}

export function buildClientCredentialsMessage(
  client: AccountingClient,
  tokenWarningDays: TokenWarningDays = 30,
  options?: ClientCredentialsMessageOptions
): string {
  const includeToken = options?.includeToken !== false;
  const includeTokenPin = options?.includeTokenPin !== false;
  const includeWebPin = options?.includeWebPin !== false;
  const selectedIds = options?.selectedAccountIds
    ? new Set(options.selectedAccountIds)
    : null;

  const accounts = (client.web_accounts || []).filter((acc) =>
    selectedIds ? selectedIds.has(acc.id) : true
  );
  const greeting = client.ten_khach ? `Anh/Chị ${client.ten_khach}` : 'Anh/Chị';

  const sections: string[] = [];
  sections.push(
    `Kính chào ${greeting},\nBên em xin gửi thông tin các cổng tài khoản điện tử và Chữ ký số (Token) của ${client.ten_cty} (MST: ${client.mst}):`
  );

  if (includeToken) {
    const tokenAlert = computeTokenExpiryAlert(client.token_ngay_het_han, tokenWarningDays);
    const tokenLines: string[] = ['1. THÔNG TIN CHỮ KÝ SỐ (TOKEN / CKS):'];
    if (client.token_nha_cung_cap) {
      tokenLines.push(`- Nhà cung cấp: ${client.token_nha_cung_cap}`);
    }
    if (client.token_code) {
      tokenLines.push(`- Mã số Token: ${client.token_code}`);
    }
    if (client.token_serial) {
      tokenLines.push(`- Số Serial chứng thư: ${client.token_serial}`);
    }
    if (includeTokenPin && client.token_pin) {
      tokenLines.push(`- Mã PIN Token: ${client.token_pin}`);
    }
    if (client.token_ngay_cap) {
      tokenLines.push(`- Ngày cấp: ${formatDateDisplay(client.token_ngay_cap)}`);
    }
    if (client.token_ngay_het_han) {
      tokenLines.push(
        `- Thời hạn Token (ngày hết hạn): ${formatDateDisplay(client.token_ngay_het_han)} (${tokenAlert.shortLabel})`
      );
    } else {
      tokenLines.push('- Thời hạn Token (ngày hết hạn): Chưa cập nhật');
    }
    if (client.token_noi_giu) {
      tokenLines.push(`- Nơi lưu giữ: ${client.token_noi_giu}`);
    }
    sections.push(tokenLines.join('\n'));
  }

  const webHeadingNum = includeToken ? '2' : '1';
  if (accounts.length > 0) {
    const webLines: string[] = [
      `${webHeadingNum}. THÔNG TIN TÀI KHOẢN CÁC CỔNG WEB (${accounts.length} cổng):`,
    ];
    accounts.forEach((acc, idx) => {
      const title = acc.ten_trang
        ? `${acc.ten_trang}${acc.nhom && acc.nhom !== acc.ten_trang ? ` (${acc.nhom})` : ''}`
        : acc.nhom || 'Cổng điện tử';
      webLines.push(`${idx + 1}) ${title}`);
      webLines.push(`   - Link: ${acc.url || '(Chưa cập nhật)'}`);
      webLines.push(`   - Tên đăng nhập (User): ${acc.ten_dang_nhap || '(Chưa cập nhật)'}`);
      webLines.push(`   - Mật khẩu (Pass): ${acc.mat_khau || '(Chưa cập nhật)'}`);
      if (includeWebPin && acc.ma_pin) {
        webLines.push(`   - Mã PIN: ${acc.ma_pin}`);
      }
      if (acc.ghi_chu) {
        webLines.push(`   - Ghi chú: ${acc.ghi_chu}`);
      }
    });
    sections.push(webLines.join('\n'));
  } else {
    sections.push(
      `${webHeadingNum}. THÔNG TIN TÀI KHOẢN CÁC CỔNG WEB:\n- Hiện chưa có tài khoản web nào được lưu.`
    );
  }

  sections.push(
    'Anh/Chị vui lòng bảo mật các thông tin đăng nhập trên. Nếu cần hỗ trợ thêm, Anh/Chị nhắn lại giúp bên em nhé. Trân trọng!'
  );

  return sections.join('\n\n');
}

// --- EXCEL TEMPLATE, SMART PARSER & EXPORTS ---
function normalizeHeaderKey(raw: string): string {
  return removeVietnameseTones(String(raw || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseExcelDateToIso(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const yyyy = val.getFullYear();
    const mm = String(val.getMonth() + 1).padStart(2, '0');
    const dd = String(val.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof val === 'number' && val > 20000 && val < 90000) {
    // Excel serial date (days since 1899-12-30)
    const utcDays = Math.floor(val - 25569);
    const utcMs = utcDays * MS_PER_DAY;
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  const str = String(val).trim();
  if (!str) return '';
  const parsed = parseDateToLocal(str);
  if (parsed) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return '';
}

function normalizeCycle(raw: unknown): AccountingFilingCycle {
  const norm = normalizeHeaderKey(String(raw || ''));
  if (norm.includes('thang') || norm === 'm' || norm === 'month') return 'Tháng';
  return 'Quý';
}

function normalizeClientStatus(raw: unknown): AccountingClientStatus {
  const norm = normalizeHeaderKey(String(raw || ''));
  if (norm.includes('dang giai the')) return 'Đang giải thể';
  if (norm.includes('da giai the') || norm.includes('giai the')) return 'Đã giải thể';
  if (norm.includes('bo luon') || norm.includes('bo ngang') || norm.includes('bo tron')) {
    return 'Bỏ luôn';
  }
  if (norm.includes('tam dung') || norm.includes('tam ngung')) return 'Tạm dừng';
  if (norm.includes('ngung') || norm.includes('nghi') || norm.includes('thanh ly')) {
    return 'Ngừng dịch vụ';
  }
  return 'Đang phục vụ';
}

function normalizeTokenHolder(raw: unknown): TokenHolderType {
  return String(raw ?? '').trim().slice(0, 120);
}

function normalizeWebGroup(raw: unknown, pageName = ''): AccountingWebAccountGroup {
  const hay = `${normalizeHeaderKey(String(raw || ''))} ${normalizeHeaderKey(pageName)}`;
  if (hay.includes('thue') || hay.includes('etax') || hay.includes('gdt')) {
    if (hay.includes('hoa don') || hay.includes('hddt') || hay.includes('invoice')) {
      return 'Hóa đơn điện tử';
    }
    return 'Thuế điện tử';
  }
  if (hay.includes('hoa don') || hay.includes('hddt') || hay.includes('misa') || hay.includes('invoice')) {
    return 'Hóa đơn điện tử';
  }
  if (hay.includes('bhxh') || hay.includes('bao hiem')) return 'BHXH';
  if (hay.includes('ngan hang') || hay.includes('bank')) return 'Ngân hàng';
  if (hay.includes('token') || hay.includes('cks') || hay.includes('chu ky so')) {
    return 'Chữ ký số / Token';
  }
  return 'Khác';
}

function pickCell(
  row: Record<string, unknown>,
  patterns: string[],
  excludePatterns: string[] = []
): string {
  const entries = Object.entries(row)
    .map(([k, v]) => ({ nk: normalizeHeaderKey(k), s: String(v ?? '').trim() }))
    .filter(({ nk, s }) => Boolean(nk) && Boolean(s))
    .filter(({ nk }) => !excludePatterns.some((ex) => nk.includes(ex)));

  // Pass 1: exact normalized header match in pattern priority order
  for (const p of patterns) {
    const exact = entries.find(({ nk }) => nk === p);
    if (exact) return exact.s;
  }
  // Pass 2: substring match in pattern priority order
  for (const p of patterns) {
    const partial = entries.find(({ nk }) => nk.includes(p));
    if (partial) return partial.s;
  }
  return '';
}

function pickRawCell(
  row: Record<string, unknown>,
  patterns: string[],
  excludePatterns: string[] = []
): unknown {
  const entries = Object.entries(row)
    .map(([k, v]) => ({ nk: normalizeHeaderKey(k), v }))
    .filter(
      ({ nk, v }) =>
        Boolean(nk) && v !== null && v !== undefined && String(v).trim() !== ''
    )
    .filter(({ nk }) => !excludePatterns.some((ex) => nk.includes(ex)));

  // Pass 1: exact normalized header match in pattern priority order
  for (const p of patterns) {
    const exact = entries.find(({ nk }) => nk === p);
    if (exact) return exact.v;
  }
  // Pass 2: substring match in pattern priority order
  for (const p of patterns) {
    const partial = entries.find(({ nk }) => nk.includes(p));
    if (partial) return partial.v;
  }
  return '';
}

export interface ParsedExcelClientDraft {
  mst: string;
  normalizedMst: string;
  isExisting: boolean;
  existingDocId?: string;
  ten_cty: string;
  ten_khach: string;
  sdt: string;
  email: string;
  dia_chi: string;
  nhan_vien: string;
  trang_thai: AccountingClientStatus;
  ngay_bat_dau: string;
  ky_ke_khai: AccountingFilingCycle;
  chu_ky_phi: AccountingFilingCycle;
  phi_dich_vu: number;
  ghi_chu: string;
  drive_link: string;
  token_code: string;
  token_nha_cung_cap: string;
  token_serial: string;
  token_pin: string;
  token_ngay_cap: string;
  token_ngay_het_han: string;
  token_noi_giu: TokenHolderType;
  token_ghi_chu: string;
  web_accounts: AccountingWebAccount[];
}

export interface ExcelImportParseResult {
  filename: string;
  clients: ParsedExcelClientDraft[];
  newCount: number;
  updateCount: number;
  totalWebAccounts: number;
  totalTokensWithExpiry: number;
  totalWithTokenCode: number;
  duplicateTokenCodes: string[];
  skippedRows: number;
  warnings: string[];
}

export function mergeWebAccountsList(
  existing: AccountingWebAccount[],
  incoming: AccountingWebAccount[],
  mode: 'merge' | 'replace'
): AccountingWebAccount[] {
  if (mode === 'replace') {
    return incoming.slice(0, 20);
  }
  const result: AccountingWebAccount[] = existing.map((a) => ({ ...a }));
  for (const nextAcc of incoming) {
    const matchKey = (a: AccountingWebAccount) =>
      `${normalizeHeaderKey(a.nhom)}|${normalizeHeaderKey(a.ten_trang)}|${normalizeHeaderKey(a.ten_dang_nhap)}`;
    const targetKey = matchKey(nextAcc);
    const idx = result.findIndex(
      (a) =>
        matchKey(a) === targetKey ||
        (a.nhom === nextAcc.nhom &&
          normalizeHeaderKey(a.ten_trang) === normalizeHeaderKey(nextAcc.ten_trang) &&
          Boolean(nextAcc.ten_trang))
    );
    if (idx >= 0) {
      result[idx] = {
        ...result[idx],
        url: nextAcc.url || result[idx].url,
        ten_dang_nhap: nextAcc.ten_dang_nhap || result[idx].ten_dang_nhap,
        mat_khau: nextAcc.mat_khau || result[idx].mat_khau,
        ma_pin: nextAcc.ma_pin || result[idx].ma_pin,
        ghi_chu: nextAcc.ghi_chu || result[idx].ghi_chu,
      };
    } else if (result.length < 20) {
      result.push({ ...nextAcc, id: nextAcc.id || createWebAccountId() });
    }
  }
  return result.slice(0, 20);
}

export async function parseAccountingExcelFile(
  file: File,
  existingClients: AccountingClient[]
): Promise<ExcelImportParseResult> {
  const [XLSX, buffer] = await Promise.all([loadXlsx(), file.arrayBuffer()]);
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const existingMap = new Map<string, AccountingClient>();
  for (const c of existingClients) {
    const nm = normalizeMst(c.mst);
    if (nm) existingMap.set(nm, c);
  }

  const draftMap = new Map<string, ParsedExcelClientDraft>();
  const warnings: string[] = [];
  let skippedRows = 0;

  const ensureDraft = (mstRaw: string, row?: Record<string, unknown>): ParsedExcelClientDraft | null => {
    const nm = normalizeMst(mstRaw);
    if (!nm) return null;
    let draft = draftMap.get(nm);
    if (!draft) {
      const existing = existingMap.get(nm);
      draft = {
        mst: mstRaw.trim(),
        normalizedMst: nm,
        isExisting: Boolean(existing),
        existingDocId: existing?.docId,
        ten_cty: existing?.ten_cty || '',
        ten_khach: existing?.ten_khach || '',
        sdt: existing?.sdt || '',
        email: existing?.email || '',
        dia_chi: existing?.dia_chi || '',
        nhan_vien: existing?.nhan_vien || '',
        trang_thai: existing?.trang_thai || 'Đang phục vụ',
        ngay_bat_dau: existing?.ngay_bat_dau || '',
        ky_ke_khai: existing?.ky_ke_khai || 'Quý',
        chu_ky_phi: existing?.chu_ky_phi || 'Quý',
        phi_dich_vu: existing?.phi_dich_vu || 0,
        ghi_chu: existing?.ghi_chu || '',
        drive_link: existing?.drive_link || '',
        token_code: existing?.token_code || '',
        token_nha_cung_cap: existing?.token_nha_cung_cap || '',
        token_serial: existing?.token_serial || '',
        token_pin: existing?.token_pin || '',
        token_ngay_cap: existing?.token_ngay_cap || '',
        token_ngay_het_han: existing?.token_ngay_het_han || '',
        token_noi_giu: existing?.token_noi_giu || '',
        token_ghi_chu: existing?.token_ghi_chu || '',
        web_accounts: [],
      };
      draftMap.set(nm, draft);
    }

    if (row) {
      const tenCty = pickCell(row, ['ten cong ty', 'ten cty', 'tenct', 'doanh nghiep', 'ten dn', 'company']);
      if (tenCty) draft.ten_cty = tenCty;
      const tenKhach = pickCell(row, ['ten khach', 'khach hang', 'nguoi lien he', 'lien he', 'ddp', 'dai dien']);
      if (tenKhach) draft.ten_khach = tenKhach;
      const sdt = pickCell(row, ['sdt', 'so dien thoai', 'dien thoai', 'fone', 'phone', 'zalo']);
      if (sdt) draft.sdt = sdt;
      const email = pickCell(row, ['email', 'thu dien tu']);
      if (email) draft.email = email;
      const diaChi = pickCell(row, ['dia chi', 'address']);
      if (diaChi) draft.dia_chi = diaChi;
      const nhanVien = pickCell(row, ['nhan vien', 'phu trach', 'ke toan vien', 'staff']);
      if (nhanVien) draft.nhan_vien = nhanVien;

      const trangThaiRaw = pickCell(row, ['trang thai', 'status']);
      if (trangThaiRaw) draft.trang_thai = normalizeClientStatus(trangThaiRaw);

      const ngayBatDau = parseExcelDateToIso(
        pickRawCell(row, ['ngay bat dau', 'bat dau', 'ngay ky hd'])
      );
      if (ngayBatDau) draft.ngay_bat_dau = ngayBatDau;

      const kyKeKhai = pickCell(row, ['ky ke khai', 'ke khai', 'chu ky ke khai']);
      if (kyKeKhai) draft.ky_ke_khai = normalizeCycle(kyKeKhai);

      const chuKyPhi = pickCell(row, ['chu ky phi', 'ky thu phi', 'chu ky thu']);
      if (chuKyPhi) draft.chu_ky_phi = normalizeCycle(chuKyPhi);

      const phiRaw = pickRawCell(
        row,
        [
          'phi dich vu',
          'phi dich vu vnd',
          'muc phi',
          'phi dinh ky',
          'phi ke toan',
          'phi dv',
          'phi kt',
          'gia dich vu',
          'don gia',
          'phi ky',
          'phi thang',
          'phi quy',
          'phi',
        ],
        ['chu ky', 'ky thu']
      );
      if (phiRaw !== '' && phiRaw !== null && phiRaw !== undefined) {
        const parsedFee =
          typeof phiRaw === 'number' ? parseFee(phiRaw) : parseFee(String(phiRaw));
        if (parsedFee > 0) draft.phi_dich_vu = parsedFee;
      }

      const ghiChu = pickCell(row, ['ghi chu chung', 'ghi chu dn', 'ghi chu']);
      if (ghiChu && !draft.ghi_chu) draft.ghi_chu = ghiChu;

      const driveLink = pickCell(row, [
        'link drive',
        'google drive',
        'drive du lieu',
        'du lieu ke toan',
        'link du lieu',
        'thu muc drive',
        'drive',
      ]);
      if (driveLink) {
        draft.drive_link = isSafeHttpUrl(driveLink)
          ? driveLink
          : !driveLink.includes('://') && driveLink.includes('.')
          ? `https://${driveLink}`
          : driveLink;
      }

      // Token columns (separate physical USB label code vs CA certificate serial)
      const tokenCode = pickCell(row, [
        'ma so token',
        'ma token',
        'ma dan token',
        'ma dan usb',
        'ma usb',
        'ma thiet bi',
        'so token',
        'nhan token',
        'token code',
        'ma cks',
        'so hieu token',
      ]);
      if (tokenCode) draft.token_code = tokenCode.slice(0, 60);

      const tokenNcc = pickCell(row, ['nha cung cap token', 'ncc token', 'ncc cks', 'nha cung cap cks', 'loai token']);
      if (tokenNcc) draft.token_nha_cung_cap = tokenNcc;
      const tokenSerial = pickCell(row, ['serial token', 'so serial', 'serial cks', 'serial chung thu', 'so chung thu']);
      if (tokenSerial) draft.token_serial = tokenSerial;
      const tokenPin = pickCell(row, ['pin token', 'ma pin token', 'ma pin cks', 'mat khau token', 'pin cks', 'ma pin']);
      if (tokenPin) draft.token_pin = tokenPin;
      const tokenNgayCap = parseExcelDateToIso(
        pickRawCell(row, ['ngay cap token', 'ngay bat dau token', 'ngay cap cks'])
      );
      if (tokenNgayCap) draft.token_ngay_cap = tokenNgayCap;
      const tokenHetHan = parseExcelDateToIso(
        pickRawCell(row, ['het han token', 'ngay het han token', 'han token', 'het han cks', 'han cks', 'ngay het han'])
      );
      if (tokenHetHan) draft.token_ngay_het_han = tokenHetHan;
      const tokenHolder = pickCell(row, [
        'noi cat token',
        'noi cat',
        'vi tri token',
        'vi tri cat',
        'vi tri usb',
        'noi giu token',
        'giu token',
        'noi giu cks',
        'noi giu',
        'nguoi giu token',
        'nguoi giu',
      ]);
      if (tokenHolder) draft.token_noi_giu = normalizeTokenHolder(tokenHolder);
      const tokenNote = pickCell(row, ['ghi chu token', 'ghi chu cks']);
      if (tokenNote) draft.token_ghi_chu = tokenNote;

      // Inline single-sheet credential columns (Thuế ĐT, HĐĐT, BHXH, Ngân hàng)
      const inlinePortals: Array<{
        nhom: AccountingWebAccountGroup;
        ten_trang: string;
        url: string;
        userPatterns: string[];
        passPatterns: string[];
      }> = [
        {
          nhom: 'Thuế điện tử',
          ten_trang: 'Thuế điện tử (eTax)',
          url: 'https://thuedientu.gdt.gov.vn',
          userPatterns: ['tk thue', 'tai khoan thue', 'user thue', 'id thue', 'dn thue'],
          passPatterns: ['mk thue', 'mat khau thue', 'pass thue', 'password thue'],
        },
        {
          nhom: 'Hóa đơn điện tử',
          ten_trang: 'Hóa đơn điện tử',
          url: 'https://hoadondientu.gdt.gov.vn',
          userPatterns: ['tk hoa don', 'tk hddt', 'tai khoan hoa don', 'tai khoan hddt', 'user hddt'],
          passPatterns: ['mk hoa don', 'mk hddt', 'mat khau hoa don', 'mat khau hddt', 'pass hddt'],
        },
        {
          nhom: 'BHXH',
          ten_trang: 'Bảo hiểm xã hội (BHXH)',
          url: 'https://dichvucong.baohiemxahoi.gov.vn',
          userPatterns: ['tk bhxh', 'tai khoan bhxh', 'user bhxh'],
          passPatterns: ['mk bhxh', 'mat khau bhxh', 'pass bhxh'],
        },
        {
          nhom: 'Ngân hàng',
          ten_trang: 'Ngân hàng điện tử',
          url: '',
          userPatterns: ['tk ngan hang', 'tai khoan ngan hang', 'user bank'],
          passPatterns: ['mk ngan hang', 'mat khau ngan hang', 'pass bank'],
        },
      ];

      for (const portal of inlinePortals) {
        const u = pickCell(row, portal.userPatterns);
        const p = pickCell(row, portal.passPatterns);
        if (u || p) {
          draft.web_accounts.push({
            id: createWebAccountId(),
            nhom: portal.nhom,
            ten_trang: portal.ten_trang,
            url: portal.url,
            ten_dang_nhap: u || draft.mst,
            mat_khau: p,
            ma_pin: '',
            ghi_chu: '',
          });
        }
      }
    }

    return draft;
  };

  // Detect sheets: client sheet(s) vs web account sheet(s)
  wb.SheetNames.forEach((sheetName) => {
    const ws = wb.Sheets[sheetName];
    if (!ws) return;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
    if (rows.length === 0) return;

    const normSheet = normalizeHeaderKey(sheetName);
    const sampleKeys = Object.keys(rows[0] || {}).map(normalizeHeaderKey);
    const looksLikeWebAccountSheet =
      normSheet.includes('tai khoan') ||
      normSheet.includes('web') ||
      normSheet.includes('pass') ||
      (sampleKeys.some((k) => k.includes('ten dang nhap') || k.includes('mat khau') || k.includes('password')) &&
        sampleKeys.some((k) => k.includes('ten trang') || k.includes('nhom') || k.includes('url') || k.includes('link')));

    rows.forEach((row, idx) => {
      const mstRaw = pickCell(row, ['mst', 'ma so thue', 'tax code']);
      if (!mstRaw) {
        // Ignore completely blank rows
        const hasAnyValue = Object.values(row).some((v) => String(v ?? '').trim() !== '');
        if (hasAnyValue) {
          skippedRows += 1;
          if (warnings.length < 8) {
            warnings.push(`Sheet "${sheetName}" dòng ${idx + 2}: thiếu Mã số thuế (MST), đã bỏ qua.`);
          }
        }
        return;
      }

      if (looksLikeWebAccountSheet) {
        const draft = ensureDraft(mstRaw);
        if (!draft) return;
        const tenCty = pickCell(row, ['ten cong ty', 'ten cty', 'doanh nghiep']);
        if (tenCty && !draft.ten_cty) draft.ten_cty = tenCty;

        const tenTrang = pickCell(row, ['ten trang', 'trang web', 'cong', 'he thong', 'ten cong', 'portal']);
        const nhomRaw = pickCell(row, ['nhom', 'loai cong', 'loai tai khoan', 'category']);
        const url = pickCell(row, ['url', 'link', 'duong dan', 'website', 'dia chi web']);
        const username = pickCell(row, ['ten dang nhap', 'tai khoan', 'username', 'user', 'id dang nhap']);
        const password = pickCell(row, ['mat khau', 'password', 'pass', 'mk']);
        const pin = pickCell(row, ['ma pin', 'pin']);
        const note = pickCell(row, ['ghi chu', 'note']);

        if (tenTrang || username || password || url) {
          draft.web_accounts.push({
            id: createWebAccountId(),
            nhom: normalizeWebGroup(nhomRaw, tenTrang),
            ten_trang: tenTrang || nhomRaw || 'Cổng dịch vụ',
            url: url && isSafeHttpUrl(url) ? url : url && !url.includes('://') ? `https://${url}` : '',
            ten_dang_nhap: username,
            mat_khau: password,
            ma_pin: pin,
            ghi_chu: note,
          });
        }
      } else {
        const draft = ensureDraft(mstRaw, row);
        if (!draft) return;

        // Also support 1-sheet row-per-web-account layout when generic login columns exist
        const tenTrang = pickCell(row, ['ten trang', 'trang web', 'ten cong', 'portal']);
        const username = pickCell(row, ['ten dang nhap', 'username']);
        const password = pickCell(row, ['mat khau', 'password']);
        const url = pickCell(row, ['url', 'duong dan', 'website']);
        if (tenTrang || (username && password)) {
          const nhomRaw = pickCell(row, ['nhom', 'loai cong']);
          draft.web_accounts.push({
            id: createWebAccountId(),
            nhom: normalizeWebGroup(nhomRaw, tenTrang),
            ten_trang: tenTrang || nhomRaw || 'Cổng dịch vụ',
            url: url && isSafeHttpUrl(url) ? url : url && !url.includes('://') ? `https://${url}` : '',
            ten_dang_nhap: username,
            mat_khau: password,
            ma_pin: pickCell(row, ['ma pin web', 'pin web']),
            ghi_chu: pickCell(row, ['ghi chu tk', 'ghi chu web']),
          });
        }
      }
    });
  });

  const clients = Array.from(draftMap.values()).map((c) => ({
    ...c,
    ten_cty: c.ten_cty || `Doanh nghiệp MST ${c.mst}`,
  }));

  // Detect duplicate physical USB token codes across merged state
  const codeOwners = new Map<string, Set<string>>();
  for (const existing of existingClients) {
    const nm = normalizeMst(existing.mst);
    if (!nm || draftMap.has(nm)) continue;
    const normCode = (existing.token_code || '').trim().toUpperCase();
    if (!normCode) continue;
    if (!codeOwners.has(normCode)) codeOwners.set(normCode, new Set());
    codeOwners.get(normCode)!.add(nm);
  }
  for (const c of clients) {
    const normCode = (c.token_code || '').trim().toUpperCase();
    if (!normCode) continue;
    if (!codeOwners.has(normCode)) codeOwners.set(normCode, new Set());
    codeOwners.get(normCode)!.add(c.normalizedMst);
  }
  const duplicateTokenCodes = Array.from(codeOwners.entries())
    .filter(([, msts]) => msts.size > 1)
    .map(([code]) => code);

  return {
    filename: file.name,
    clients,
    newCount: clients.filter((c) => !c.isExisting).length,
    updateCount: clients.filter((c) => c.isExisting).length,
    totalWebAccounts: clients.reduce((sum, c) => sum + c.web_accounts.length, 0),
    totalTokensWithExpiry: clients.filter((c) => Boolean(c.token_ngay_het_han)).length,
    totalWithTokenCode: clients.filter((c) => Boolean(c.token_code.trim())).length,
    duplicateTokenCodes,
    skippedRows,
    warnings,
  };
}

export async function downloadAccountingExcelTemplate(): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();

  const clientsSheetData = [
    {
      MST: '0312345678',
      'Mã số Token': 'T01',
      'Nơi cất Token': 'Hộp 1 - Kệ A (Bàn Lan)',
      'Tên công ty': 'CÔNG TY TNHH THƯƠNG MẠI DỊCH VỤ MẪU A',
      'Khách hàng': 'Anh Minh',
      'SĐT': '0909123456',
      Email: 'ketoan@congtya.vn',
      'Nhân viên phụ trách': 'Nguyễn Lan',
      'Kỳ kê khai': 'Quý',
      'Chu kỳ phí': 'Quý',
      'Phí dịch vụ': 3000000,
      'Trạng thái': 'Đang phục vụ',
      'Nhà cung cấp Token': 'Viettel-CA',
      'Số Serial Token': '5401-0123-ABCD',
      'Mã PIN Token': '12345678',
      'Ngày cấp Token': '01/04/2024',
      'Ngày hết hạn Token': '01/04/2027',
      'Ghi chú Token': 'Gói 3 năm',
      'Link Drive dữ liệu': '',
      'Ghi chú': 'Hợp đồng trọn gói quý',
    },
    {
      MST: '0318765432',
      'Mã số Token': 'T02',
      'Nơi cất Token': 'Khách hàng giữ',
      'Tên công ty': 'CÔNG TY CỔ PHẦN XÂY DỰNG MẪU B',
      'Khách hàng': 'Chị Hoa',
      'SĐT': '0912345678',
      Email: 'hoa@congtyb.vn',
      'Nhân viên phụ trách': 'Trần Nam',
      'Kỳ kê khai': 'Tháng',
      'Chu kỳ phí': 'Tháng',
      'Phí dịch vụ': 2500000,
      'Trạng thái': 'Đang phục vụ',
      'Nhà cung cấp Token': 'VNPT-CA',
      'Số Serial Token': 'VNPT-9988-7766',
      'Mã PIN Token': '88888888',
      'Ngày cấp Token': '15/01/2025',
      'Ngày hết hạn Token': '15/01/2027',
      'Ghi chú Token': 'Khách tự cắm ký từ xa',
      'Link Drive dữ liệu': '',
      'Ghi chú': '',
    },
  ];

  const accountsSheetData = [
    {
      MST: '0312345678',
      'Nhóm cổng': 'Thuế điện tử',
      'Tên trang web': 'Thuế điện tử (eTax)',
      URL: 'https://thuedientu.gdt.gov.vn',
      'Tên đăng nhập': '0312345678-QL',
      'Mật khẩu': 'MatKhauThue@123',
      'Mã PIN': '',
      'Ghi chú': 'Tài khoản quản lý thuế',
    },
    {
      MST: '0312345678',
      'Nhóm cổng': 'Hóa đơn điện tử',
      'Tên trang web': 'Hóa đơn điện tử TCT',
      URL: 'https://hoadondientu.gdt.gov.vn',
      'Tên đăng nhập': '0312345678',
      'Mật khẩu': 'HoaDon@2026',
      'Mã PIN': '',
      'Ghi chú': 'Tra cứu hóa đơn đầu vào/ra',
    },
    {
      MST: '0312345678',
      'Nhóm cổng': 'BHXH',
      'Tên trang web': 'Dịch vụ công BHXH',
      URL: 'https://dichvucong.baohiemxahoi.gov.vn',
      'Tên đăng nhập': '0312345678',
      'Mật khẩu': 'Bhxh@2026',
      'Mã PIN': '',
      'Ghi chú': '',
    },
    {
      MST: '0318765432',
      'Nhóm cổng': 'Thuế điện tử',
      'Tên trang web': 'Thuế điện tử (eTax)',
      URL: 'https://thuedientu.gdt.gov.vn',
      'Tên đăng nhập': '0318765432-QL',
      'Mật khẩu': 'ThueB@2026',
      'Mã PIN': '',
      'Ghi chú': '',
    },
  ];

  const wsClients = XLSX.utils.json_to_sheet(clientsSheetData);
  wsClients['!cols'] = [
    { wch: 15 },
    { wch: 14 },
    { wch: 22 },
    { wch: 36 },
    { wch: 18 },
    { wch: 14 },
    { wch: 24 },
    { wch: 18 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 15 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 18 },
    { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, wsClients, 'Khach_Hang');

  const wsAccounts = XLSX.utils.json_to_sheet(accountsSheetData);
  wsAccounts['!cols'] = [
    { wch: 15 },
    { wch: 18 },
    { wch: 26 },
    { wch: 36 },
    { wch: 20 },
    { wch: 20 },
    { wch: 14 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsAccounts, 'Tai_Khoan_Web');

  XLSX.writeFile(wb, `Mau_Nhap_Khach_Hang_Ke_Toan_${getTodayIsoDate()}.xlsx`);
}

export async function exportAccountingClientsExcel(
  clients: AccountingClient[],
  warningDays: TokenWarningDays,
  includePasswords: boolean
): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();

  const clientRows = clients.map((c, idx) => {
    const tokenAlert = computeTokenExpiryAlert(c.token_ngay_het_han, warningDays);
    return {
      STT: idx + 1,
      MST: c.mst,
      'Mã số Token': c.token_code || '',
      'Nơi cất Token': c.token_noi_giu || '',
      'Tên công ty': c.ten_cty,
      'Khách hàng': c.ten_khach,
      'SĐT': c.sdt,
      Email: c.email,
      'Nhân viên phụ trách': c.nhan_vien,
      'Kỳ kê khai': c.ky_ke_khai,
      'Chu kỳ phí': c.chu_ky_phi,
      'Phí dịch vụ': c.phi_dich_vu,
      'Trạng thái': c.trang_thai,
      'Nhà cung cấp Token': c.token_nha_cung_cap,
      'Số Serial Token': c.token_serial,
      'Mã PIN Token': includePasswords ? c.token_pin : c.token_pin ? '••••••••' : '',
      'Ngày hết hạn Token': c.token_ngay_het_han ? formatDateDisplay(c.token_ngay_het_han) : '',
      'Cảnh báo Token': tokenAlert.label,
      'Số TK Web': c.web_accounts.length,
      'Link Drive dữ liệu': c.drive_link || '',
      'Ghi chú': c.ghi_chu,
    };
  });

  const accountRows: Array<Record<string, unknown>> = [];
  clients.forEach((c) => {
    c.web_accounts.forEach((acc) => {
      accountRows.push({
        MST: c.mst,
        'Tên công ty': c.ten_cty,
        'Nhóm cổng': acc.nhom,
        'Tên trang web': acc.ten_trang,
        URL: acc.url,
        'Tên đăng nhập': acc.ten_dang_nhap,
        'Mật khẩu': includePasswords ? acc.mat_khau : acc.mat_khau ? '••••••••' : '',
        'Mã PIN': includePasswords ? acc.ma_pin : acc.ma_pin ? '••••••••' : '',
        'Ghi chú': acc.ghi_chu,
      });
    });
  });

  const ws1 = XLSX.utils.json_to_sheet(clientRows);
  ws1['!cols'] = [
    { wch: 5 },
    { wch: 15 },
    { wch: 14 },
    { wch: 22 },
    { wch: 36 },
    { wch: 18 },
    { wch: 14 },
    { wch: 24 },
    { wch: 18 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 15 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
    { wch: 16 },
    { wch: 28 },
    { wch: 10 },
    { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, ws1, 'Khach_Hang_Va_Token');

  const ws2 = XLSX.utils.json_to_sheet(
    accountRows.length > 0
      ? accountRows
      : [{ MST: '', 'Tên công ty': 'Chưa có tài khoản web nào' }]
  );
  ws2['!cols'] = [
    { wch: 15 },
    { wch: 34 },
    { wch: 18 },
    { wch: 26 },
    { wch: 34 },
    { wch: 20 },
    { wch: 20 },
    { wch: 14 },
    { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, ws2, 'Tai_Khoan_Web');

  XLSX.writeFile(wb, `Khach_Hang_Ke_Toan_${getTodayIsoDate()}.xlsx`);
}

export async function exportAccountingTaxExcel(
  periodLabel: string,
  columns: TaxColumnDef[],
  rows: Array<{
    client: AccountingClient;
    filing: AccountingTaxFiling | null;
    tokenAlert: TokenExpiryAlert;
    suspensionStatusLabel?: string;
  }>
): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const data = rows.map((r, idx) => {
    const rowObj: Record<string, unknown> = {
      STT: idx + 1,
      MST: r.client.mst,
      'Tên công ty': r.client.ten_cty,
      'Tình trạng hoạt động / Tạm ngưng': r.suspensionStatusLabel || r.client.trang_thai,
      'Kỳ kê khai': r.client.ky_ke_khai,
      'Nhân viên phụ trách': r.client.nhan_vien,
      'Hạn Token': r.tokenAlert.expiryDateLabel || 'Chưa có',
    };
    const itemMap = new Map<string, AccountingTaxItem>();
    (r.filing?.items || []).forEach((it) => itemMap.set(it.code, it));
    columns.forEach((col) => {
      const it = itemMap.get(col.code);
      const status = it?.status || 'chua_lam';
      const meta = TAX_STATUS_META[status];
      const extra = [
        it?.ngay_nop ? `Nộp ${formatDateDisplay(it.ngay_nop)}` : '',
        it?.so_tien_thue ? `Thuế ${formatFee(it.so_tien_thue)}đ` : '',
        it?.ghi_chu || '',
      ]
        .filter(Boolean)
        .join(' · ');
      rowObj[col.label] = extra ? `${meta.label} (${extra})` : meta.label;
    });
    return rowObj;
  });

  const ws = XLSX.utils.json_to_sheet(data);
  ws['!cols'] = [
    { wch: 5 },
    { wch: 15 },
    { wch: 36 },
    { wch: 32 },
    { wch: 12 },
    { wch: 18 },
    { wch: 14 },
    ...columns.map(() => ({ wch: 24 })),
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Tien_Do_Ke_Khai');
  const safeName = removeVietnameseTones(periodLabel).replace(/[^a-zA-Z0-9]+/g, '_');
  XLSX.writeFile(wb, `Tien_Do_Ke_Khai_${safeName}_${getTodayIsoDate()}.xlsx`);
}

export async function exportAccountingDebtsExcel(
  grouped: GroupedMstDebtSummary[],
  items: UnifiedDebtItem[],
  filterLabel: string
): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();

  const summaryRows = grouped.map((g, idx) => ({
    STT: idx + 1,
    MST: g.mst,
    'Tên công ty': g.ten_cty,
    'Khách hàng': g.ten_khach,
    'SĐT': g.sdt,
    'Nhân viên': g.nhan_vien,
    'Số khoản Kế toán': g.accountingCount,
    'Số dư Kế toán (+/-)': g.accountingRemainingDebt,
    'Số khoản từ Công việc': g.jobsCount,
    'Nợ kéo từ Công việc': g.jobsRemainingDebt,
    'Tổng phí': g.totalFee,
    'Đã thu / Ứng trước': g.totalPaid,
    'Phải thu (Dư Nợ)': g.totalRemainingDebt > 0 ? g.totalRemainingDebt : 0,
    'Khách ứng trước (Dư Có)': g.totalRemainingDebt < 0 ? Math.abs(g.totalRemainingDebt) : 0,
    'Số dư thuần (+/-)': g.totalRemainingDebt,
  }));

  const detailRows = items.map((i, idx) => ({
    STT: idx + 1,
    'Nguồn công nợ': i.source === 'accounting' ? 'Phí định kỳ Kế toán' : 'Kéo từ Công việc & KH',
    MST: i.mst,
    'Tên công ty': i.ten_cty,
    'Khách hàng': i.ten_khach,
    'SĐT': i.sdt,
    'Kỳ / Loại hồ sơ': i.periodLabel,
    'Nội dung': i.description,
    'Hạn thu / Ngày': i.han_thu ? formatDateDisplay(i.han_thu) : '',
    'Tổng phí': i.tong_phi,
    'Đã thu': i.da_thu,
    'Phải thu (Dư Nợ)': i.con_no > 0 ? i.con_no : 0,
    'Khách ứng trước (Dư Có)': i.con_no < 0 ? Math.abs(i.con_no) : 0,
    'Còn nợ / Dư âm (+/-)': i.con_no,
    'Trạng thái': i.trang_thai,
    'Ngày thu gần nhất': i.ngay_thu ? formatDateDisplay(i.ngay_thu) : '',
    'Link bản chụp hóa đơn': i.invoice_link || '',
    'Ghi chú': i.ghi_chu,
  }));

  const ws1 = XLSX.utils.json_to_sheet(summaryRows);
  ws1['!cols'] = [
    { wch: 5 },
    { wch: 15 },
    { wch: 36 },
    { wch: 18 },
    { wch: 14 },
    { wch: 16 },
    { wch: 16 },
    { wch: 20 },
    { wch: 18 },
    { wch: 20 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 22 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws1, 'Tong_Hop_MST');

  const ws2 = XLSX.utils.json_to_sheet(detailRows);
  ws2['!cols'] = [
    { wch: 5 },
    { wch: 22 },
    { wch: 15 },
    { wch: 36 },
    { wch: 18 },
    { wch: 14 },
    { wch: 20 },
    { wch: 34 },
    { wch: 14 },
    { wch: 15 },
    { wch: 15 },
    { wch: 18 },
    { wch: 22 },
    { wch: 20 },
    { wch: 15 },
    { wch: 16 },
    { wch: 28 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, ws2, 'Chi_Tiet_Cong_No');

  const safeLabel = removeVietnameseTones(filterLabel).replace(/[^a-zA-Z0-9]+/g, '_');
  XLSX.writeFile(wb, `Cong_No_Ke_Toan_${safeLabel}_${getTodayIsoDate()}.xlsx`);
}

// =========================================================================
// EXCEL EXISTING DEBT LEDGER / SUMMARY IMPORTER
// =========================================================================
export type DebtExcelFormat = 'ledger' | 'summary';
export type DebtImportMode = 'fifo_detail' | 'consolidated' | 'summary_rows';

export interface ParsedDebtLedgerRow {
  rowIndex: number;
  stt: string;
  dateIso: string;
  description: string;
  amount: number; // positive = charge/phát sinh, negative = payment/giảm trừ
  note: string;
}

export interface ParsedDebtItemDraft {
  periodType: 'month' | 'quarter';
  periodKey: string;
  periodLabel: string;
  han_thu: string;
  phi_dinh_ky: number;
  phi_phat_sinh: number;
  tong_phi: number;
  da_thu: number;
  con_no: number;
  ngay_thu: string;
  ghi_chu: string;
}

export interface ParsedDebtCompanySummary {
  mst: string;
  normalizedMst: string;
  ten_cty: string;
  ten_khach: string;
  sdt: string;
  nhan_vien: string;
  existingClient: AccountingClient | null;
  rowCount: number;
  chargeCount: number;
  paymentCount: number;
  totalCharges: number;
  totalCredits: number;
  netBalance: number; // positive = still owes, 0 = settled, negative = overpaid/credit
  latestChargeDate: string;
  latestPaymentDate: string;
  fifoUnpaidItems: ParsedDebtItemDraft[];
  consolidatedItem: ParsedDebtItemDraft | null;
  summaryItems: ParsedDebtItemDraft[];
  rawRows: ParsedDebtLedgerRow[];
}

export interface DebtExcelParseResult {
  filename: string;
  detectedFormat: DebtExcelFormat;
  sheetName: string;
  totalDataRows: number;
  skippedRows: number;
  companies: ParsedDebtCompanySummary[];
  unpaidCompaniesCount: number;
  settledCompaniesCount: number;
  overpaidCompaniesCount: number;
  missingClientsCount: number;
  totalRemainingDebt: number;
  totalAdvanceAmount: number;
  warnings: string[];
}

/**
 * Parses Vietnamese / Excel accounting numbers including negative parentheses `(10,000,000)`,
 * minus signs `-5,600,000` / `−5.600.000`, dashes `-`, and plain numbers.
 */
export function parseSignedVietnameseAmount(raw: unknown): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : 0;
  }
  let s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–' || s === '0') return 0;

  // Accounting negative format: (10,000,000)
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith('-') || s.startsWith('−') || s.startsWith('–')) {
    negative = true;
    s = s.slice(1).trim();
  }

  // Strip currency text & whitespace
  s = s.replace(/vn[dđ]|đ|\s+/gi, '');
  if (!s) return 0;

  // Strip trailing decimal zeros like .00 or ,00 when preceded by thousands separators
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) {
    const val = Number(s.replace(/,/g, ''));
    return Number.isFinite(val) ? (negative ? -Math.round(val) : Math.round(val)) : 0;
  }
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) {
    const val = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(val) ? (negative ? -Math.round(val) : Math.round(val)) : 0;
  }

  // Fallback: remove all non-digits except single decimal point at end
  const digitsOnly = s.replace(/[^\d]/g, '');
  if (!digitsOnly) return 0;
  const num = Number(digitsOnly);
  if (!Number.isFinite(num)) return 0;
  return negative ? -Math.round(num) : Math.round(num);
}

function compactHeaderKey(raw: string): string {
  return normalizeHeaderKey(raw).replace(/\s+/g, '');
}

function matchColumnIdx(
  headers: string[],
  exactPatterns: string[],
  containsPatterns: string[] = []
): number {
  const normList = headers.map((h) => normalizeHeaderKey(h));
  const compactList = headers.map((h) => compactHeaderKey(h));

  for (const p of exactPatterns) {
    const np = normalizeHeaderKey(p);
    const cp = compactHeaderKey(p);
    const idx = normList.findIndex((h, i) => h === np || compactList[i] === cp);
    if (idx >= 0) return idx;
  }
  for (const p of containsPatterns) {
    const np = normalizeHeaderKey(p);
    const cp = compactHeaderKey(p);
    const idx = normList.findIndex(
      (h, i) => (np && h.includes(np)) || (cp && compactList[i].includes(cp))
    );
    if (idx >= 0) return idx;
  }
  return -1;
}

function extractPeriodInfoFromDescription(
  desc: string,
  dateIso: string
): { periodType: 'month' | 'quarter'; periodLabel: string; isRecurringFee: boolean } {
  const cleanDesc = desc.trim();
  const norm = normalizeHeaderKey(cleanDesc);

  const isRecurringFee =
    norm.includes('phi soan') ||
    norm.includes('phi ke toan') ||
    norm.includes('phi dich vu') ||
    norm.includes('bao cao quy') ||
    norm.includes('bao cao thang') ||
    norm.includes('dich vu ke toan');

  // Check "Quý 3/2025", "Q3/2025", "Quý 3 năm 2025"
  const qMatch = cleanDesc.match(/(?:qu[yý]|q)\s*([1-4])\s*[/\-.,\s]+(?:n[ăa]m\s*)?(\d{4})/i);
  if (qMatch) {
    const q = Number(qMatch[1]);
    const y = Number(qMatch[2]);
    return {
      periodType: 'quarter',
      periodLabel: `Quý ${q}/${y}`,
      isRecurringFee: true,
    };
  }

  // Check "Tháng 09/2025", "T9/2025", "T09-2025"
  const mMatch = cleanDesc.match(/(?:th[áa]ng|t)\s*(0?[1-9]|1[0-2])\s*[/\-.,\s]+(?:n[ăa]m\s*)?(\d{4})/i);
  if (mMatch) {
    const m = Number(mMatch[1]);
    const y = Number(mMatch[2]);
    return {
      periodType: 'month',
      periodLabel: `Tháng ${String(m).padStart(2, '0')}/${y}`,
      isRecurringFee: true,
    };
  }

  // Fallback: use concise description itself (<= 80 chars)
  if (cleanDesc) {
    return {
      periodType: 'quarter',
      periodLabel: cleanDesc.slice(0, 80),
      isRecurringFee,
    };
  }

  if (dateIso) {
    return {
      periodType: 'quarter',
      periodLabel: `Công nợ ngày ${formatDateDisplay(dateIso)}`.slice(0, 80),
      isRecurringFee: false,
    };
  }

  return {
    periodType: 'quarter',
    periodLabel: 'Công nợ hiện có (Excel)',
    isRecurringFee: false,
  };
}

function makeExcelDebtPeriodKey(stt: string, dateIso: string, seq: number): string {
  const cleanStt = String(stt || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanStt) {
    return `XL_${cleanStt}`.slice(0, 32);
  }
  const compactDate = (dateIso || '').replace(/[^0-9]/g, '').slice(0, 8) || 'NA';
  return `XL_${compactDate}_${seq}`.slice(0, 32);
}

function cleanPhoneText(raw: string): string {
  const s = raw.trim();
  if (!s || s === '-' || s === '—') return '';
  return s;
}

function restoreMstLeadingZero(
  mstText: string,
  existingByNorm: Map<string, AccountingClient>
): { mst: string; normalized: string; client: AccountingClient | null } {
  const trimmed = mstText.trim();
  const norm = normalizeMst(trimmed);
  if (!norm) return { mst: '', normalized: '', client: null };

  const direct = existingByNorm.get(norm);
  if (direct) return { mst: direct.mst, normalized: norm, client: direct };

  // If Excel stripped a leading 0 from a 10-digit MST (so it became 9 digits)
  if (/^\d{9}$/.test(norm)) {
    const padded = `0${norm}`;
    const paddedMatch = existingByNorm.get(padded);
    if (paddedMatch) {
      return { mst: paddedMatch.mst, normalized: padded, client: paddedMatch };
    }
    return { mst: padded, normalized: padded, client: null };
  }

  return { mst: trimmed, normalized: norm, client: null };
}

export async function parseAccountingDebtExcelFile(
  file: File,
  existingClients: AccountingClient[]
): Promise<DebtExcelParseResult> {
  const [XLSX, buffer] = await Promise.all([loadXlsx(), file.arrayBuffer()]);
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });

  const existingByNorm = new Map<string, AccountingClient>();
  for (const c of existingClients) {
    const nm = normalizeMst(c.mst);
    if (nm) existingByNorm.set(nm, c);
  }

  const warnings: string[] = [];

  // Find best sheet & header row containing MST / mã số
  let bestSheetName = '';
  let bestHeaderRowIdx = -1;
  let bestRawRows: unknown[][] = [];
  let bestFormattedRows: string[][] = [];
  let bestScore = -1;

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      defval: '',
    });
    const fmtMatrix = XLSX.utils.sheet_to_json<string[]>(ws, {
      header: 1,
      raw: false,
      defval: '',
    });
    if (rawMatrix.length < 2) continue;

    const maxScan = Math.min(15, rawMatrix.length);
    for (let r = 0; r < maxScan; r++) {
      const headerCells = (fmtMatrix[r] || rawMatrix[r] || []).map((c) => String(c ?? ''));
      const mstCol = matchColumnIdx(
        headerCells,
        ['mst', 'ma so', 'ma so thue', 'tax code'],
        ['ma so thue', 'mst', 'ma so']
      );
      if (mstCol < 0) continue;

      const amountCol = matchColumnIdx(
        headerCells,
        ['cong no', 'congno', 'so tien', 'con no', 'tong phi', 'phat sinh'],
        ['cong no', 'congno', 'con no', 'tong phi', 'so tien', 'phat sinh']
      );
      if (amountCol < 0) continue;

      // Score higher if sheet has more rows & matches debt columns
      let score = rawMatrix.length;
      const normSheet = normalizeHeaderKey(sheetName);
      if (normSheet.includes('cong no') || normSheet.includes('debt') || normSheet.includes('chi tiet')) {
        score += 5000;
      }
      if (score > bestScore) {
        bestScore = score;
        bestSheetName = sheetName;
        bestHeaderRowIdx = r;
        bestRawRows = rawMatrix;
        bestFormattedRows = fmtMatrix;
      }
      break;
    }
  }

  if (bestHeaderRowIdx < 0 || !bestSheetName) {
    return {
      filename: file.name,
      detectedFormat: 'ledger',
      sheetName: wb.SheetNames[0] || '',
      totalDataRows: 0,
      skippedRows: 0,
      companies: [],
      unpaidCompaniesCount: 0,
      settledCompaniesCount: 0,
      overpaidCompaniesCount: 0,
      missingClientsCount: 0,
      totalRemainingDebt: 0,
      totalAdvanceAmount: 0,
      warnings: [
        'Không tìm thấy dòng tiêu đề có cột Mã số / MST và cột Công nợ (hoặc Tổng phí / Còn nợ) trong file Excel.',
      ],
    };
  }

  const headers = (bestFormattedRows[bestHeaderRowIdx] || bestRawRows[bestHeaderRowIdx] || []).map(
    (c) => String(c ?? '')
  );

  const colMst = matchColumnIdx(
    headers,
    ['mst', 'ma so', 'ma so thue', 'tax code'],
    ['ma so thue', 'mst', 'ma so']
  );
  const colStt = matchColumnIdx(headers, ['stt', 'so ct', 'ma ct'], ['stt']);
  const colDate = matchColumnIdx(
    headers,
    ['ngay', 'ngay ct', 'han thu', 'ngay phat sinh'],
    ['ngay', 'han thu']
  );
  const colCompany = matchColumnIdx(
    headers,
    ['tenct', 'ten ct', 'ten cong ty', 'ten doanh nghiep', 'cong ty', 'doanh nghiep'],
    ['tenct', 'ten cong ty', 'ten cty', 'doanh nghiep', 'cong ty']
  );
  const colContact = matchColumnIdx(
    headers,
    ['ddp', 'nguoi dai dien', 'dai dien', 'khach hang', 'ten khach', 'nguoi lien he'],
    ['ddp', 'dai dien', 'khach hang', 'lien he']
  );
  const colPhone = matchColumnIdx(
    headers,
    ['phone', 'pho', 'sdt', 'so dien thoai', 'dien thoai', 'tel', 'zalo'],
    ['phone', 'sdt', 'dien thoai']
  );
  const colStaff = matchColumnIdx(
    headers,
    ['nhan vien', 'nv', 'ke toan', 'phu trach'],
    ['nhan vien', 'phu trach', 'ke toan']
  );
  const colDesc = matchColumnIdx(
    headers,
    ['noi dung', 'dien giai', 'mo ta', 'ky', 'ky phi', 'loai ho so'],
    ['noi dung', 'dien giai', 'mo ta', 'ky']
  );
  const colNote = matchColumnIdx(headers, ['ghi chu', 'note', 'chu thich'], ['ghi chu', 'note']);

  // Detect summary columns vs single signed CôngNợ ledger column
  const colTotalFee = matchColumnIdx(
    headers,
    ['tong phi', 'phi dich vu', 'phai thu', 'tong phai thu', 'phi dinh ky'],
    ['tong phi', 'phai thu', 'phi dinh ky']
  );
  const colPaid = matchColumnIdx(
    headers,
    ['da thu', 'da thanh toan', 'thanh toan'],
    ['da thu', 'da thanh toan']
  );
  const colRemaining = matchColumnIdx(
    headers,
    ['con no', 'con lai', 'so du', 'du no'],
    ['con no', 'du no', 'so du']
  );
  const colLedgerAmount = matchColumnIdx(
    headers,
    ['cong no', 'congno', 'so tien', 'phat sinh', 'tien'],
    ['cong no', 'congno', 'so tien', 'phat sinh']
  );
  const colPeriod = matchColumnIdx(
    headers,
    ['ky phi', 'ky tinh phi', 'ky', 'thang quy'],
    ['ky phi', 'ky tinh']
  );

  const isSummaryFormat =
    (colTotalFee >= 0 && colPaid >= 0) ||
    (colTotalFee >= 0 && colRemaining >= 0) ||
    (colPaid >= 0 && colRemaining >= 0);
  const detectedFormat: DebtExcelFormat = isSummaryFormat ? 'summary' : 'ledger';

  const getFmt = (r: number, c: number): string => {
    if (c < 0) return '';
    const v = bestFormattedRows[r]?.[c];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
    const raw = bestRawRows[r]?.[c];
    return raw !== undefined && raw !== null ? String(raw).trim() : '';
  };

  const getRaw = (r: number, c: number): unknown => {
    if (c < 0) return '';
    return bestRawRows[r]?.[c];
  };

  let totalDataRows = 0;
  let skippedRows = 0;

  type AccGroup = {
    mst: string;
    normalizedMst: string;
    ten_cty: string;
    ten_khach: string;
    sdt: string;
    nhan_vien: string;
    existingClient: AccountingClient | null;
    ledgerRows: ParsedDebtLedgerRow[];
    summaryItems: ParsedDebtItemDraft[];
    totalCharges: number;
    totalCredits: number;
    chargeCount: number;
    paymentCount: number;
    latestChargeDate: string;
    latestPaymentDate: string;
  };

  const groups = new Map<string, AccGroup>();

  for (let r = bestHeaderRowIdx + 1; r < bestRawRows.length; r++) {
    const mstRaw = getFmt(r, colMst);
    const companyRaw = getFmt(r, colCompany);
    const descRaw = getFmt(r, colDesc);

    // Skip empty rows or Excel total footer rows ("Tổng cộng", "Total")
    if (!mstRaw) {
      if (companyRaw || descRaw) skippedRows += 1;
      continue;
    }
    const normMstCheck = normalizeHeaderKey(mstRaw);
    if (
      normMstCheck.startsWith('tong') ||
      normMstCheck === 'total' ||
      normMstCheck === 'mst' ||
      normMstCheck === 'ma so'
    ) {
      continue;
    }

    const { mst, normalized, client } = restoreMstLeadingZero(mstRaw, existingByNorm);
    if (!normalized) {
      skippedRows += 1;
      continue;
    }

    totalDataRows += 1;
    let group = groups.get(normalized);
    if (!group) {
      group = {
        mst,
        normalizedMst: normalized,
        ten_cty: client?.ten_cty || '',
        ten_khach: client?.ten_khach || '',
        sdt: client?.sdt || '',
        nhan_vien: client?.nhan_vien || '',
        existingClient: client,
        ledgerRows: [],
        summaryItems: [],
        totalCharges: 0,
        totalCredits: 0,
        chargeCount: 0,
        paymentCount: 0,
        latestChargeDate: '',
        latestPaymentDate: '',
      };
      groups.set(normalized, group);
    }

    if (companyRaw && !group.ten_cty) group.ten_cty = companyRaw;
    // Prefer longer/more complete company name when not yet in existingClients
    if (!group.existingClient && companyRaw.length > group.ten_cty.length) {
      group.ten_cty = companyRaw;
    }
    const contactRaw = getFmt(r, colContact);
    if (contactRaw && !group.ten_khach) group.ten_khach = contactRaw;
    const phoneRaw = cleanPhoneText(getFmt(r, colPhone));
    if (phoneRaw && !group.sdt) group.sdt = phoneRaw;
    const staffRaw = getFmt(r, colStaff);
    if (staffRaw && !group.nhan_vien) group.nhan_vien = staffRaw;

    const dateIso =
      parseExcelDateToIso(getRaw(r, colDate)) || parseExcelDateToIso(getFmt(r, colDate));
    const sttStr = getFmt(r, colStt);
    const noteStr = colNote >= 0 && colNote !== colDesc ? getFmt(r, colNote) : '';

    if (detectedFormat === 'summary') {
      const totalVal =
        colTotalFee >= 0
          ? Math.max(0, parseSignedVietnameseAmount(getRaw(r, colTotalFee) || getFmt(r, colTotalFee)))
          : 0;
      const paidVal =
        colPaid >= 0
          ? Math.max(0, parseSignedVietnameseAmount(getRaw(r, colPaid) || getFmt(r, colPaid)))
          : 0;
      const signedRemVal =
        colRemaining >= 0
          ? parseSignedVietnameseAmount(getRaw(r, colRemaining) || getFmt(r, colRemaining))
          : totalVal - paidVal;

      let effectiveTotal = totalVal;
      let effectivePaid = paidVal;
      if (colTotalFee >= 0 && colPaid >= 0) {
        effectiveTotal = totalVal;
        effectivePaid = paidVal;
      } else if (colRemaining >= 0) {
        if (signedRemVal < 0) {
          effectiveTotal = totalVal;
          effectivePaid = totalVal + Math.abs(signedRemVal);
        } else {
          effectiveTotal = totalVal > 0 ? totalVal : signedRemVal + paidVal;
          effectivePaid = Math.max(0, effectiveTotal - signedRemVal);
        }
      }
      const effectiveRemaining = effectiveTotal - effectivePaid;

      if (effectiveTotal === 0 && effectivePaid === 0 && effectiveRemaining === 0) continue;

      const periodText = (colPeriod >= 0 ? getFmt(r, colPeriod) : '') || descRaw;
      const info = extractPeriodInfoFromDescription(periodText, dateIso);
      const baseSummaryKey = makeExcelDebtPeriodKey(sttStr, dateIso, r + 1);
      const existingSummaryKeys = new Set(group.summaryItems.map((it) => it.periodKey));
      let periodKey = baseSummaryKey;
      let dedupSummary = 2;
      while (existingSummaryKeys.has(periodKey)) {
        periodKey = `${baseSummaryKey.slice(0, 28)}_${dedupSummary}`;
        dedupSummary += 1;
      }
      const fullNote = [
        sttStr ? `[STT ${sttStr}]` : '',
        descRaw && descRaw !== info.periodLabel ? descRaw : '',
        noteStr,
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500);

      group.summaryItems.push({
        periodType: info.periodType,
        periodKey,
        periodLabel:
          effectiveTotal === 0 && effectivePaid > 0 && !periodText
            ? 'Ứng trước phí dịch vụ'
            : info.periodLabel,
        han_thu: dateIso,
        phi_dinh_ky: info.isRecurringFee ? effectiveTotal : 0,
        phi_phat_sinh: info.isRecurringFee ? 0 : effectiveTotal,
        tong_phi: effectiveTotal,
        da_thu: effectivePaid,
        con_no: effectiveRemaining,
        ngay_thu: effectivePaid > 0 ? dateIso : '',
        ghi_chu: fullNote,
      });

      group.totalCharges += effectiveTotal;
      group.totalCredits += effectivePaid;
      if (effectiveTotal > 0) group.chargeCount += 1;
      if (effectivePaid > 0) group.paymentCount += 1;
      if (dateIso && dateIso > group.latestChargeDate) group.latestChargeDate = dateIso;
      if (effectivePaid > 0 && dateIso && dateIso > group.latestPaymentDate) {
        group.latestPaymentDate = dateIso;
      }
    } else {
      // Running ledger format (+/- signed CôngNợ column)
      const amountColIdx = colLedgerAmount >= 0 ? colLedgerAmount : colRemaining;
      const rawAmountVal = getRaw(r, amountColIdx);
      const fmtAmountVal = getFmt(r, amountColIdx);
      // Prefer numeric raw value from SheetJS if it's a valid finite number, else parse formatted text
      const amount =
        typeof rawAmountVal === 'number' && Number.isFinite(rawAmountVal)
          ? Math.round(rawAmountVal)
          : parseSignedVietnameseAmount(fmtAmountVal || rawAmountVal);

      if (amount === 0) continue;

      group.ledgerRows.push({
        rowIndex: r + 1,
        stt: sttStr,
        dateIso,
        description: descRaw,
        amount,
        note: noteStr,
      });

      if (amount > 0) {
        group.totalCharges += amount;
        group.chargeCount += 1;
        if (dateIso && dateIso > group.latestChargeDate) group.latestChargeDate = dateIso;
      } else {
        group.totalCredits += Math.abs(amount);
        group.paymentCount += 1;
        if (dateIso && dateIso > group.latestPaymentDate) group.latestPaymentDate = dateIso;
      }
    }
  }

  // Finalize FIFO allocation and consolidated balance for each MST
  const companies: ParsedDebtCompanySummary[] = [];
  let unpaidCompaniesCount = 0;
  let settledCompaniesCount = 0;
  let overpaidCompaniesCount = 0;
  let missingClientsCount = 0;
  let totalRemainingDebt = 0;
  let totalAdvanceAmount = 0;

  groups.forEach((group) => {
    // Sort chronologically: date asc -> numeric STT asc -> original Excel row asc
    group.ledgerRows.sort((a, b) => {
      if (a.dateIso !== b.dateIso) {
        if (!a.dateIso) return 1;
        if (!b.dateIso) return -1;
        return a.dateIso.localeCompare(b.dateIso);
      }
      const na = Number(a.stt);
      const nb = Number(b.stt);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      return a.rowIndex - b.rowIndex;
    });

    const netBalance = group.totalCharges - group.totalCredits;
    const fifoUnpaidItems: ParsedDebtItemDraft[] = [];

    if (detectedFormat === 'ledger' && netBalance > 0) {
      // Allocate all credits/payments FIFO against oldest positive charges
      let creditPool = group.totalCredits;
      let seq = 0;
      const usedKeys = new Set<string>();

      for (const row of group.ledgerRows) {
        if (row.amount <= 0) continue;
        seq += 1;
        const charge = row.amount;
        if (creditPool >= charge) {
          creditPool -= charge;
          continue; // Fully covered by payments
        }
        const paidPart = Math.max(0, creditPool);
        creditPool = 0;
        const remainingPart = charge - paidPart;

        const info = extractPeriodInfoFromDescription(row.description, row.dateIso);
        let pKey = makeExcelDebtPeriodKey(row.stt, row.dateIso, seq);
        let dedup = 2;
        while (usedKeys.has(pKey)) {
          pKey = `${makeExcelDebtPeriodKey(row.stt, row.dateIso, seq).slice(0, 28)}_${dedup}`;
          dedup += 1;
        }
        usedKeys.add(pKey);

        const fullNote = [
          row.stt ? `[STT ${row.stt}]` : '',
          row.description,
          row.note,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 500);

        fifoUnpaidItems.push({
          periodType: info.periodType,
          periodKey: pKey,
          periodLabel: info.periodLabel,
          han_thu: row.dateIso,
          phi_dinh_ky: info.isRecurringFee ? charge : 0,
          phi_phat_sinh: info.isRecurringFee ? 0 : charge,
          tong_phi: charge,
          da_thu: paidPart,
          con_no: remainingPart,
          ngay_thu: paidPart > 0 ? group.latestPaymentDate : '',
          ghi_chu: fullNote,
        });
      }
    } else if (detectedFormat === 'ledger' && netBalance < 0) {
      const advanceAmt = Math.abs(netBalance);
      const lastCreditRow = [...group.ledgerRows].reverse().find((r) => r.amount < 0);
      const advanceNote = [
        `Khách ứng trước từ Excel (${file.name}): Phát sinh ${formatFee(group.totalCharges)} đ · Đã thanh toán/ứng ${formatFee(group.totalCredits)} đ`,
        lastCreditRow?.description ? `Đợt gần nhất: ${lastCreditRow.description}` : '',
      ]
        .filter(Boolean)
        .join('. ')
        .slice(0, 500);

      fifoUnpaidItems.push({
        periodType: 'quarter',
        periodKey: 'XL_UNG_TRUOC',
        periodLabel: 'Ứng trước phí dịch vụ',
        han_thu: group.latestPaymentDate || getTodayIsoDate(),
        phi_dinh_ky: 0,
        phi_phat_sinh: 0,
        tong_phi: 0,
        da_thu: advanceAmt,
        con_no: -advanceAmt,
        ngay_thu: group.latestPaymentDate || getTodayIsoDate(),
        ghi_chu: advanceNote,
      });
    }

    const effectiveUnpaidItems =
      detectedFormat === 'summary'
        ? group.summaryItems.filter((it) => it.con_no !== 0)
        : fifoUnpaidItems;

    let consolidatedItem: ParsedDebtItemDraft | null = null;
    if (netBalance > 0) {
      const sampleDescs = effectiveUnpaidItems
        .slice(-3)
        .map((it) => it.periodLabel)
        .filter(Boolean);
      const summaryNote = [
        `Chốt từ Excel (${file.name}): Phát sinh ${formatFee(group.totalCharges)} đ · Đã TT/giảm trừ ${formatFee(group.totalCredits)} đ`,
        sampleDescs.length > 0 ? `Gồm: ${sampleDescs.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join('. ')
        .slice(0, 500);

      consolidatedItem = {
        periodType: 'quarter',
        periodKey: 'CONG_NO_HIEN_CO',
        periodLabel: 'Công nợ hiện có (Excel)',
        han_thu: group.latestChargeDate || getTodayIsoDate(),
        phi_dinh_ky: netBalance,
        phi_phat_sinh: 0,
        tong_phi: netBalance,
        da_thu: 0,
        con_no: netBalance,
        ngay_thu: '',
        ghi_chu: summaryNote,
      };
    } else if (netBalance < 0) {
      const advanceAmt = Math.abs(netBalance);
      const summaryNote = `Chốt ứng trước từ Excel (${file.name}): Phát sinh ${formatFee(group.totalCharges)} đ · Đã TT/ứng ${formatFee(group.totalCredits)} đ`.slice(
        0,
        500
      );
      consolidatedItem = {
        periodType: 'quarter',
        periodKey: 'XL_UNG_TRUOC',
        periodLabel: 'Ứng trước hiện có (Excel)',
        han_thu: group.latestPaymentDate || getTodayIsoDate(),
        phi_dinh_ky: 0,
        phi_phat_sinh: 0,
        tong_phi: 0,
        da_thu: advanceAmt,
        con_no: -advanceAmt,
        ngay_thu: group.latestPaymentDate || getTodayIsoDate(),
        ghi_chu: summaryNote,
      };
    }

    if (netBalance > 0) {
      unpaidCompaniesCount += 1;
      totalRemainingDebt += netBalance;
      if (!group.existingClient) missingClientsCount += 1;
    } else if (netBalance === 0) {
      settledCompaniesCount += 1;
    } else {
      overpaidCompaniesCount += 1;
      totalAdvanceAmount += Math.abs(netBalance);
      if (!group.existingClient) missingClientsCount += 1;
    }

    companies.push({
      mst: group.mst,
      normalizedMst: group.normalizedMst,
      ten_cty: group.ten_cty || `Doanh nghiệp MST ${group.mst}`,
      ten_khach: group.ten_khach,
      sdt: group.sdt,
      nhan_vien: group.nhan_vien,
      existingClient: group.existingClient,
      rowCount:
        detectedFormat === 'summary' ? group.summaryItems.length : group.ledgerRows.length,
      chargeCount: group.chargeCount,
      paymentCount: group.paymentCount,
      totalCharges: group.totalCharges,
      totalCredits: group.totalCredits,
      netBalance,
      latestChargeDate: group.latestChargeDate,
      latestPaymentDate: group.latestPaymentDate,
      fifoUnpaidItems,
      consolidatedItem,
      summaryItems: group.summaryItems,
      rawRows: group.ledgerRows,
    });
  });

  companies.sort((a, b) => {
    if (b.netBalance !== a.netBalance) return b.netBalance - a.netBalance;
    return a.ten_cty.localeCompare(b.ten_cty, 'vi');
  });

  if (overpaidCompaniesCount > 0) {
    warnings.push(
      `Phát hiện ${overpaidCompaniesCount} doanh nghiệp đang ứng trước phí dịch vụ (dư nợ âm, tổng ${formatFee(totalAdvanceAmount)} đ) — đã sẵn sàng nhập để theo dõi và cấn trừ kỳ sau.`
    );
  }
  if (skippedRows > 0) {
    warnings.push(`Đã bỏ qua ${skippedRows} dòng không có MST hợp lệ hoặc dòng trống.`);
  }

  return {
    filename: file.name,
    detectedFormat,
    sheetName: bestSheetName,
    totalDataRows,
    skippedRows,
    companies,
    unpaidCompaniesCount,
    settledCompaniesCount,
    overpaidCompaniesCount,
    missingClientsCount,
    totalRemainingDebt,
    totalAdvanceAmount,
    warnings,
  };
}

export async function downloadAccountingDebtExcelTemplate(): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();

  // Sheet 1: Matching user's running ledger style (+/- CôngNợ)
  const ledgerSample = [
    {
      'mã số': '0311034756',
      stt: 2135,
      Ngay: '28/10/2025',
      TenCT: 'CÔNG TY TNHH STUDIO WEST 5',
      DDP: 'Mr Danh',
      Phone: '0908200111',
      'Nội dung': 'Phí soạn báo cáo Quý 3/2025',
      'CôngNợ': 4000000,
      'Ghi chú': '',
    },
    {
      'mã số': '0311034756',
      stt: 2136,
      Ngay: '05/11/2025',
      TenCT: 'CÔNG TY TNHH STUDIO WEST 5',
      DDP: 'Mr Danh',
      Phone: '0908200111',
      'Nội dung': 'thanh toán',
      'CôngNợ': -1500000,
      'Ghi chú': 'CK đợt 1',
    },
    {
      'mã số': '0315901463',
      stt: 2137,
      Ngay: '25/09/2025',
      TenCT: 'CÔNG TY TNHH GEE (VIỆT NAM)',
      DDP: 'Mr Chính',
      Phone: '0933600222',
      'Nội dung': 'Đăng ký mới token 2',
      'CôngNợ': 1650000,
      'Ghi chú': '',
    },
  ];
  const ws1 = XLSX.utils.json_to_sheet(ledgerSample);
  ws1['!cols'] = [
    { wch: 15 },
    { wch: 8 },
    { wch: 13 },
    { wch: 32 },
    { wch: 16 },
    { wch: 14 },
    { wch: 32 },
    { wch: 16 },
    { wch: 22 },
  ];
  XLSX.utils.book_append_sheet(wb, ws1, 'So_Chi_Tiet_Cong_No');

  // Sheet 2: Summary format
  const summarySample = [
    {
      MST: '0311034756',
      'Tên công ty': 'CÔNG TY TNHH STUDIO WEST 5',
      'Khách hàng': 'Mr Danh',
      'SĐT': '0908200111',
      'Kỳ / Nội dung': 'Quý 3/2025',
      'Hạn thu': '30/10/2025',
      'Tổng phí': 4000000,
      'Đã thu': 1500000,
      'Còn nợ': 2500000,
      'Ghi chú': 'Hẹn thanh toán cuối tháng',
    },
  ];
  const ws2 = XLSX.utils.json_to_sheet(summarySample);
  ws2['!cols'] = [
    { wch: 15 },
    { wch: 32 },
    { wch: 16 },
    { wch: 14 },
    { wch: 22 },
    { wch: 13 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, ws2, 'Bang_Tong_Hop_Cong_No');

  XLSX.writeFile(wb, `Mau_Nhap_Cong_No_Ke_Toan_${getTodayIsoDate()}.xlsx`);
}

