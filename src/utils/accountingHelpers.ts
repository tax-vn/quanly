import * as XLSX from 'xlsx';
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
  con_no: number;
  paidPct: number;
  trang_thai: 'Chưa thu' | 'Thu một phần' | 'Đã thu đủ';
  ngay_thu: string;
  ghi_chu: string;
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
  const clientByMst = new Map<string, AccountingClient>();
  for (const c of accountingClients) {
    const nm = normalizeMst(c.mst);
    if (nm) clientByMst.set(nm, c);
  }

  const list: UnifiedDebtItem[] = [];

  for (const d of accountingDebts) {
    const tong = Math.max(0, d.tong_phi || d.phi_dinh_ky + d.phi_phat_sinh);
    const paid = Math.min(tong, Math.max(0, d.da_thu || 0));
    const remaining = Math.max(0, tong - paid);
    const paidPct = tong > 0 ? Math.min(100, Math.round((paid / tong) * 100)) : 100;
    const status: UnifiedDebtItem['trang_thai'] =
      remaining <= 0 ? 'Đã thu đủ' : paid > 0 ? 'Thu một phần' : 'Chưa thu';

    list.push({
      source: 'accounting',
      id: d.docId || accountingDebtDocId(d.clientId, d.periodKey),
      mst: d.mst,
      normalizedMst: normalizeMst(d.mst),
      ten_cty: d.ten_cty,
      ten_khach: d.ten_khach,
      sdt: d.sdt,
      nhan_vien: d.nhan_vien,
      periodKey: d.periodKey,
      periodLabel: d.periodLabel,
      han_thu: d.han_thu,
      description:
        d.phi_phat_sinh > 0
          ? `Phí dịch vụ ${d.periodLabel} + phát sinh ${formatFee(d.phi_phat_sinh)} đ`
          : `Phí dịch vụ kế toán ${d.periodLabel}`,
      tong_phi: tong,
      da_thu: paid,
      con_no: remaining,
      paidPct,
      trang_thai: status,
      ngay_thu: d.ngay_thu || '',
      ghi_chu: d.ghi_chu || '',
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
  const paidNote =
    item.da_thu > 0
      ? ` (Tổng phí ${formatFee(item.tong_phi)} VNĐ, đã thanh toán ${formatFee(item.da_thu)} VNĐ)`
      : '';
  return (
    `Kính chào ${greeting},\n` +
    `Bên em xin gửi thông báo đối chiếu ${sourceDesc} của ${item.ten_cty} (MST: ${item.mst}):\n` +
    `- Số tiền còn thanh toán: ${formatFee(item.con_no)} VNĐ${paidNote}.\n` +
    `Nhờ Anh/Chị sắp xếp chuyển khoản giúp bên em trong thời gian sớm nhất nhé. Trân trọng cảm ơn!`
  );
}

export function buildConsolidatedDebtReminderMessage(group: GroupedMstDebtSummary): string {
  const greeting = group.ten_khach ? `Anh/Chị ${group.ten_khach}` : 'Anh/Chị';
  const unpaidItems = group.items.filter((i) => i.con_no > 0);
  const lines = unpaidItems.map((i, idx) => {
    const label =
      i.source === 'accounting'
        ? `Phí dịch vụ kế toán ${i.periodLabel}`
        : `Hồ sơ phát sinh: ${i.periodLabel}`;
    return `${idx + 1}. ${label}: ${formatFee(i.con_no)} VNĐ`;
  });

  return (
    `Kính chào ${greeting},\n` +
    `Bên em xin gửi bảng đối chiếu tổng công nợ hiện tại của ${group.ten_cty} (MST: ${group.mst}):\n` +
    `${lines.join('\n')}\n` +
    `=> Tổng cộng cần thanh toán: ${formatFee(group.totalRemainingDebt)} VNĐ.\n` +
    `Nhờ Anh/Chị kiểm tra và sắp xếp chuyển khoản giúp bên em nhé. Trân trọng cảm ơn!`
  );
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
  if (norm.includes('tam dung') || norm.includes('tam ngung')) return 'Tạm dừng';
  if (norm.includes('ngung') || norm.includes('nghi') || norm.includes('thanh ly')) {
    return 'Ngừng dịch vụ';
  }
  return 'Đang phục vụ';
}

function normalizeTokenHolder(raw: unknown): TokenHolderType {
  const norm = normalizeHeaderKey(String(raw || ''));
  if (norm.includes('khach')) return 'Khách hàng giữ';
  if (norm.includes('khac')) return 'Khác';
  return 'Văn phòng giữ';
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

function pickCell(row: Record<string, unknown>, patterns: string[]): string {
  for (const [k, v] of Object.entries(row)) {
    const nk = normalizeHeaderKey(k);
    if (!nk) continue;
    for (const p of patterns) {
      if (nk === p || nk.includes(p)) {
        const s = String(v ?? '').trim();
        if (s) return s;
      }
    }
  }
  return '';
}

function pickRawCell(row: Record<string, unknown>, patterns: string[]): unknown {
  for (const [k, v] of Object.entries(row)) {
    const nk = normalizeHeaderKey(k);
    if (!nk) continue;
    for (const p of patterns) {
      if (nk === p || nk.includes(p)) {
        if (v !== null && v !== undefined && String(v).trim() !== '') return v;
      }
    }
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
  const buffer = await file.arrayBuffer();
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
        token_nha_cung_cap: existing?.token_nha_cung_cap || '',
        token_serial: existing?.token_serial || '',
        token_pin: existing?.token_pin || '',
        token_ngay_cap: existing?.token_ngay_cap || '',
        token_ngay_het_han: existing?.token_ngay_het_han || '',
        token_noi_giu: existing?.token_noi_giu || 'Văn phòng giữ',
        token_ghi_chu: existing?.token_ghi_chu || '',
        web_accounts: [],
      };
      draftMap.set(nm, draft);
    }

    if (row) {
      const tenCty = pickCell(row, ['ten cong ty', 'ten cty', 'doanh nghiep', 'ten dn', 'company']);
      if (tenCty) draft.ten_cty = tenCty;
      const tenKhach = pickCell(row, ['ten khach', 'khach hang', 'nguoi lien he', 'lien he']);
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

      const phiRaw = pickRawCell(row, ['phi dich vu', 'muc phi', 'phi dinh ky', 'don gia', 'phi']);
      if (phiRaw !== '' && phiRaw !== null && phiRaw !== undefined) {
        const parsedFee = parseFee(String(phiRaw));
        if (parsedFee > 0) draft.phi_dich_vu = parsedFee;
      }

      const ghiChu = pickCell(row, ['ghi chu chung', 'ghi chu dn', 'ghi chu']);
      if (ghiChu && !draft.ghi_chu) draft.ghi_chu = ghiChu;

      // Token columns
      const tokenNcc = pickCell(row, ['nha cung cap token', 'ncc token', 'ncc cks', 'nha cung cap cks', 'loai token']);
      if (tokenNcc) draft.token_nha_cung_cap = tokenNcc;
      const tokenSerial = pickCell(row, ['serial token', 'so serial', 'ma token', 'serial cks']);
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
      const tokenHolder = pickCell(row, ['noi giu token', 'giu token', 'noi giu cks']);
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

  return {
    filename: file.name,
    clients,
    newCount: clients.filter((c) => !c.isExisting).length,
    updateCount: clients.filter((c) => c.isExisting).length,
    totalWebAccounts: clients.reduce((sum, c) => sum + c.web_accounts.length, 0),
    totalTokensWithExpiry: clients.filter((c) => Boolean(c.token_ngay_het_han)).length,
    skippedRows,
    warnings,
  };
}

export function downloadAccountingExcelTemplate(): void {
  const wb = XLSX.utils.book_new();

  const clientsSheetData = [
    {
      MST: '0312345678',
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
      'Nơi giữ Token': 'Văn phòng giữ',
      'Ghi chú Token': 'Gói 3 năm',
      'Ghi chú': 'Hợp đồng trọn gói quý',
    },
    {
      MST: '0318765432',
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
      'Nơi giữ Token': 'Khách hàng giữ',
      'Ghi chú Token': 'Khách tự cắm ký từ xa',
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

export function exportAccountingClientsExcel(
  clients: AccountingClient[],
  warningDays: TokenWarningDays,
  includePasswords: boolean
): void {
  const wb = XLSX.utils.book_new();

  const clientRows = clients.map((c, idx) => {
    const tokenAlert = computeTokenExpiryAlert(c.token_ngay_het_han, warningDays);
    return {
      STT: idx + 1,
      MST: c.mst,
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
      'Nơi giữ Token': c.token_noi_giu,
      'Số TK Web': c.web_accounts.length,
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
    { wch: 16 },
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

export function exportAccountingTaxExcel(
  periodLabel: string,
  columns: TaxColumnDef[],
  rows: Array<{
    client: AccountingClient;
    filing: AccountingTaxFiling | null;
    tokenAlert: TokenExpiryAlert;
  }>
): void {
  const wb = XLSX.utils.book_new();
  const data = rows.map((r, idx) => {
    const rowObj: Record<string, unknown> = {
      STT: idx + 1,
      MST: r.client.mst,
      'Tên công ty': r.client.ten_cty,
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
    { wch: 12 },
    { wch: 18 },
    { wch: 14 },
    ...columns.map(() => ({ wch: 24 })),
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Tien_Do_Ke_Khai');
  const safeName = removeVietnameseTones(periodLabel).replace(/[^a-zA-Z0-9]+/g, '_');
  XLSX.writeFile(wb, `Tien_Do_Ke_Khai_${safeName}_${getTodayIsoDate()}.xlsx`);
}

export function exportAccountingDebtsExcel(
  grouped: GroupedMstDebtSummary[],
  items: UnifiedDebtItem[],
  filterLabel: string
): void {
  const wb = XLSX.utils.book_new();

  const summaryRows = grouped.map((g, idx) => ({
    STT: idx + 1,
    MST: g.mst,
    'Tên công ty': g.ten_cty,
    'Khách hàng': g.ten_khach,
    'SĐT': g.sdt,
    'Nhân viên': g.nhan_vien,
    'Số khoản Kế toán': g.accountingCount,
    'Nợ phí định kỳ Kế toán': g.accountingRemainingDebt,
    'Số khoản từ Công việc': g.jobsCount,
    'Nợ kéo từ Công việc': g.jobsRemainingDebt,
    'Tổng phí': g.totalFee,
    'Đã thu': g.totalPaid,
    'Tổng còn nợ': g.totalRemainingDebt,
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
    'Còn nợ': i.con_no,
    'Trạng thái': i.trang_thai,
    'Ngày thu gần nhất': i.ngay_thu ? formatDateDisplay(i.ngay_thu) : '',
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
    { wch: 16 },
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
    { wch: 15 },
    { wch: 15 },
    { wch: 16 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, ws2, 'Chi_Tiet_Cong_No');

  const safeLabel = removeVietnameseTones(filterLabel).replace(/[^a-zA-Z0-9]+/g, '_');
  XLSX.writeFile(wb, `Cong_No_Ke_Toan_${safeLabel}_${getTodayIsoDate()}.xlsx`);
}
