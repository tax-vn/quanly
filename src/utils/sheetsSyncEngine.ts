/**
 * Two-way Google Sheets sync engine for all 5 operational tables:
 * accounting_clients, accounting_debt, accounting_tax, jobs, suspensions.
 *
 * Strictly client-side using the in-memory Google OAuth access token and existing
 * Firestore service writers. Persists ONLY workbook linkage & per-row baseline
 * hashes in localStorage (never OAuth tokens or sensitive credentials).
 */

import type { User } from 'firebase/auth';
import {
  ACCOUNTING_CLIENT_STATUS_OPTIONS,
  ACCOUNTING_WEB_GROUP_OPTIONS,
  AccountingClient,
  AccountingClientStatus,
  AccountingDebt,
  AccountingFilingCycle,
  AccountingTaxFiling,
  AccountingTaxItem,
  AccountingWebAccount,
  AccountingWebAccountGroup,
  JOB_PROGRESS_OPTIONS,
  JobProgress,
  JobRecord,
  SuspensionRecord,
  TaxFilingPeriodType,
  TaxFilingStatus,
} from '../types';
import { createWebAccountId } from './accountingHelpers';
import {
  createAccountingClientDoc,
  createJobDoc,
  createSuspensionDoc,
  saveAccountingDebtDoc,
  updateAccountingClientDoc,
  updateJobDoc,
  updateSuspensionDoc,
  upsertAccountingTaxFilingDoc,
  writeAuditLog,
} from './firestoreService';
import {
  appendSheetRows,
  batchUpdateSheetRows,
  createMultiSheetWorkbook,
  ensureSheetTabsExist,
  getSpreadsheetMetadata,
  readSheetValues,
  SpreadsheetMetadata,
} from './googleSheetsApi';

export type SyncTableKey =
  | 'accounting_clients'
  | 'accounting_debt'
  | 'accounting_tax'
  | 'jobs'
  | 'suspensions';

export type SyncDiffKind =
  | 'new_on_sheet'
  | 'new_on_app'
  | 'update_from_sheet'
  | 'update_from_app'
  | 'conflict'
  | 'missing_on_sheet'
  | 'invalid';

export type SyncDecision = 'to_app' | 'to_sheet' | 'skip' | 'unresolved';

export interface SyncFieldDef {
  key: string;
  header: string;
  aliases?: string[];
  type?: 'text' | 'number' | 'date';
  /** Metadata-only columns excluded from conflict diff (e.g. system ID, timestamp). */
  isMeta?: boolean;
  /** Read-only derived column computed by the app. */
  readOnly?: boolean;
}

export interface SyncTableConfig {
  key: SyncTableKey;
  label: string;
  shortLabel: string;
  defaultSheetTitle: string;
  fields: SyncFieldDef[];
}

export interface SyncDiffItem {
  id: string;
  table: SyncTableKey;
  kind: SyncDiffKind;
  syncKey: string;
  label: string;
  sublabel: string;
  sheetRowIndex: number | null;
  appDocId: string | null;
  appValues: Record<string, string> | null;
  sheetValues: Record<string, string> | null;
  changedFields: Array<{
    key: string;
    label: string;
    appVal: string;
    sheetVal: string;
    baseVal: string;
  }>;
  validationErrors: string[];
  decision: SyncDecision;
}

export interface SyncTableComparison {
  table: SyncTableKey;
  sheetTitle: string;
  headerMissing: boolean;
  headerRow: string[];
  items: SyncDiffItem[];
  unchangedCount: number;
  summary: {
    newOnSheet: number;
    newOnApp: number;
    updateFromSheet: number;
    updateFromApp: number;
    conflicts: number;
    missingOnSheet: number;
    invalid: number;
  };
  /** Internal map of current normalized App rows for baseline refresh */
  _appRowsMap: Record<string, Record<string, string>>;
  _sheetRowsMap: Record<string, { rowIndex: number; values: Record<string, string> }>;
  _rawHeader: string[];
}

export interface SyncLinkState {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  sheetTitles: Record<SyncTableKey, string>;
  lastSyncedAtMs: number | null;
  /** Baseline snapshots per table: syncKey -> comparable field map */
  baselines: Partial<Record<SyncTableKey, Record<string, Record<string, string>>>>;
}

export interface AppSyncDataSnapshot {
  accountingClients: AccountingClient[];
  accountingDebts: AccountingDebt[];
  accountingTaxFilings: AccountingTaxFiling[];
  jobs: JobRecord[];
  suspensions: SuspensionRecord[];
}

export interface SyncExecutionResult {
  table: SyncTableKey;
  createdInApp: number;
  updatedInApp: number;
  appendedToSheet: number;
  updatedInSheet: number;
  skipped: number;
  errors: string[];
}

const SYNC_STORAGE_KEY = 'hoso_sheets_sync_state_v1';

const TAX_STATUS_VI_MAP: Record<TaxFilingStatus, string> = {
  chua_lam: 'Chưa làm',
  dang_lam: 'Đang làm',
  cho_ky: 'Chờ ký',
  da_nop: 'Đã nộp',
  khong_phat_sinh: 'Không phát sinh',
};

const TAX_STATUS_PARSE_MAP: Record<string, TaxFilingStatus> = {
  chua_lam: 'chua_lam',
  'chưa làm': 'chua_lam',
  'chua lam': 'chua_lam',
  dang_lam: 'dang_lam',
  'đang làm': 'dang_lam',
  'dang lam': 'dang_lam',
  cho_ky: 'cho_ky',
  'chờ ký': 'cho_ky',
  'cho ky': 'cho_ky',
  da_nop: 'da_nop',
  'đã nộp': 'da_nop',
  'da nop': 'da_nop',
  khong_phat_sinh: 'khong_phat_sinh',
  'không phát sinh': 'khong_phat_sinh',
  'khong phat sinh': 'khong_phat_sinh',
};

export const SYNC_TABLE_CONFIGS: Record<SyncTableKey, SyncTableConfig> = {
  accounting_clients: {
    key: 'accounting_clients',
    label: 'Khách hàng kế toán',
    shortLabel: 'KH Kế toán',
    defaultSheetTitle: 'KhachHangKeToan',
    fields: [
      { key: 'mst', header: 'MST', aliases: ['mã số thuế', 'ma so thue'] },
      { key: 'ten_cty', header: 'Tên công ty', aliases: ['ten cong ty', 'công ty'] },
      { key: 'ten_khach', header: 'Người liên hệ', aliases: ['khách hàng', 'nguoi lien he'] },
      { key: 'sdt', header: 'SĐT', aliases: ['sđt', 'sdt', 'điện thoại', 'dien thoai'] },
      { key: 'email', header: 'Email' },
      { key: 'dia_chi', header: 'Địa chỉ', aliases: ['dia chi'] },
      { key: 'nhan_vien', header: 'Nhân viên', aliases: ['nhan vien', 'phụ trách'] },
      { key: 'trang_thai', header: 'Trạng thái', aliases: ['trang thai'] },
      { key: 'ngay_bat_dau', header: 'Ngày bắt đầu', aliases: ['ngay bat dau'], type: 'date' },
      { key: 'tam_ngung_tu', header: 'Tạm ngưng từ ngày', aliases: ['tam ngung tu ngay', 'tam ngung tu', 'tạm ngưng từ'], type: 'date' },
      { key: 'tam_ngung_den', header: 'Tạm ngưng đến ngày', aliases: ['tam ngung den ngay', 'tam ngung den', 'tạm ngưng đến'], type: 'date' },
      { key: 'ngay_hoat_dong_lai', header: 'Ngày hoạt động trở lại', aliases: ['ngay hoat dong tro lai', 'hoat dong lai', 'hoạt động trở lại'], type: 'date' },
      { key: 'ngay_giai_the', header: 'Ngày giải thể / ngừng', aliases: ['ngay giai the', 'ngay ngung', 'ngày giải thể'], type: 'date' },
      { key: 'ly_do_ngung', header: 'Lý do giải thể / bỏ luôn', aliases: ['ly do ngung', 'ly do giai the', 'lý do ngừng'] },
      { key: 'ky_ke_khai', header: 'Kỳ kê khai', aliases: ['ky ke khai'] },
      { key: 'chu_ky_phi', header: 'Chu kỳ phí', aliases: ['chu ky phi'] },
      { key: 'phi_dich_vu', header: 'Phí dịch vụ', aliases: ['phi dich vu', 'phí'], type: 'number' },
      { key: 'token_code', header: 'Mã Token', aliases: ['ma token'] },
      { key: 'token_nha_cung_cap', header: 'Nhà cung cấp Token', aliases: ['nha cung cap token', 'ncc token'] },
      { key: 'token_serial', header: 'Serial Token', aliases: ['serial token', 'serial'] },
      { key: 'token_pin', header: 'Mã PIN Token', aliases: ['ma pin token', 'pin token', 'pin'] },
      { key: 'token_ngay_cap', header: 'Ngày cấp Token', aliases: ['ngay cap token'], type: 'date' },
      { key: 'token_ngay_het_han', header: 'Hạn Token', aliases: ['han token'], type: 'date' },
      { key: 'token_noi_giu', header: 'Nơi giữ Token', aliases: ['noi giu token'] },
      { key: 'token_ghi_chu', header: 'Ghi chú Token', aliases: ['ghi chu token'] },
      { key: 'web_accounts_text', header: 'Tài khoản & Mật khẩu Web', aliases: ['tai khoan & mat khau web', 'tài khoản web', 'tai khoan web', 'mật khẩu web', 'tai khoan pass'] },
      { key: 'ghi_chu', header: 'Ghi chú', aliases: ['ghi chu'] },
      { key: '_id', header: 'ID_HE_THONG', isMeta: true },
      { key: '_updatedAt', header: 'CAP_NHAT_LUC', isMeta: true },
    ],
  },
  accounting_debt: {
    key: 'accounting_debt',
    label: 'Công nợ kế toán',
    shortLabel: 'Công nợ',
    defaultSheetTitle: 'CongNoKeToan',
    fields: [
      { key: 'mst', header: 'MST', aliases: ['mã số thuế'] },
      { key: 'ten_cty', header: 'Tên công ty' },
      { key: 'ten_khach', header: 'Khách hàng' },
      { key: 'sdt', header: 'SĐT' },
      { key: 'nhan_vien', header: 'Nhân viên' },
      { key: 'periodLabel', header: 'Kỳ', aliases: ['kỳ phí', 'ky'] },
      { key: 'periodKey', header: 'Mã kỳ', aliases: ['ma ky'] },
      { key: 'periodType', header: 'Loại kỳ', aliases: ['loai ky'] },
      { key: 'han_thu', header: 'Hạn thu', type: 'date' },
      { key: 'phi_dinh_ky', header: 'Phí định kỳ', type: 'number' },
      { key: 'phi_phat_sinh', header: 'Phí phát sinh', type: 'number' },
      { key: 'tong_phi', header: 'Tổng phí', type: 'number', readOnly: true },
      { key: 'da_thu', header: 'Đã thu', type: 'number' },
      { key: 'ngay_thu', header: 'Ngày thu', type: 'date' },
      { key: 'trang_thai', header: 'Trạng thái', readOnly: true },
      { key: 'ghi_chu', header: 'Ghi chú' },
      { key: '_id', header: 'ID_HE_THONG', isMeta: true },
      { key: '_updatedAt', header: 'CAP_NHAT_LUC', isMeta: true },
    ],
  },
  accounting_tax: {
    key: 'accounting_tax',
    label: 'Theo dõi tờ khai thuế',
    shortLabel: 'Tờ khai thuế',
    defaultSheetTitle: 'ToKhaiThue',
    fields: [
      { key: 'mst', header: 'MST', aliases: ['mã số thuế'] },
      { key: 'ten_cty', header: 'Tên công ty' },
      { key: 'periodKey', header: 'Kỳ kê khai', aliases: ['kỳ'] },
      { key: 'periodType', header: 'Loại kỳ' },
      { key: 'year', header: 'Năm', type: 'number' },
      { key: 'periodNumber', header: 'Số kỳ', type: 'number' },
      { key: 'nhan_vien', header: 'Nhân viên' },
      { key: 'item_code', header: 'Mã tờ khai', aliases: ['ma to khai'] },
      { key: 'item_label', header: 'Tên tờ khai', aliases: ['loại tờ khai', 'ten to khai'] },
      { key: 'item_status', header: 'Trạng thái' },
      { key: 'item_ngay_nop', header: 'Ngày nộp', type: 'date' },
      { key: 'item_so_tien_thue', header: 'Số tiền thuế', type: 'number' },
      { key: 'item_ghi_chu', header: 'Ghi chú' },
      { key: '_id', header: 'ID_HE_THONG', isMeta: true },
      { key: '_updatedAt', header: 'CAP_NHAT_LUC', isMeta: true },
    ],
  },
  jobs: {
    key: 'jobs',
    label: 'Danh sách công việc',
    shortLabel: 'Công việc',
    defaultSheetTitle: 'CongViec',
    fields: [
      { key: 'mst', header: 'MST', aliases: ['mã số thuế'] },
      { key: 'ten_cty', header: 'Tên công ty' },
      { key: 'ten_khach', header: 'Khách hàng' },
      { key: 'fone', header: 'SĐT', aliases: ['sdt', 'điện thoại'] },
      { key: 'nhan_vien', header: 'Nhân viên' },
      { key: 'loai_hs', header: 'Loại hồ sơ', aliases: ['loai ho so'] },
      { key: 'phi', header: 'Phí', type: 'number' },
      { key: 'da_thu', header: 'Đã thu', type: 'number' },
      { key: 'ngay_nhan', header: 'Ngày nhận', type: 'date' },
      { key: 'ngay_kt', header: 'Ngày hoàn thành', type: 'date' },
      { key: 'tien_do', header: 'Tiến độ' },
      { key: 'ngay_thu', header: 'Ngày thu', type: 'date' },
      { key: 'ghi_chu', header: 'Ghi chú' },
      { key: '_id', header: 'ID_HE_THONG', isMeta: true },
      { key: '_updatedAt', header: 'CAP_NHAT_LUC', isMeta: true },
    ],
  },
  suspensions: {
    key: 'suspensions',
    label: 'Hồ sơ tạm ngưng',
    shortLabel: 'Tạm ngưng',
    defaultSheetTitle: 'TamNgung',
    fields: [
      { key: 'box', header: 'Box' },
      { key: 'mst', header: 'MST', aliases: ['mã số thuế'] },
      { key: 'ten_cty', header: 'Tên công ty' },
      { key: 'khach', header: 'Khách hàng' },
      { key: 'sdt', header: 'SĐT' },
      { key: 'ngay', header: 'Ngày', type: 'date' },
      { key: 'phi', header: 'Phí', type: 'number' },
      { key: 'trangthai', header: 'Trạng thái' },
      { key: 'ghichu', header: 'Ghi chú' },
      { key: '_id', header: 'ID_HE_THONG', isMeta: true },
      { key: '_updatedAt', header: 'CAP_NHAT_LUC', isMeta: true },
    ],
  },
};

export const SYNC_TABLE_ORDER: SyncTableKey[] = [
  'accounting_clients',
  'accounting_debt',
  'accounting_tax',
  'jobs',
  'suspensions',
];

// --- Local link & baseline persistence (NO tokens) ---
export function loadSyncLinkState(): SyncLinkState | null {
  try {
    const raw = localStorage.getItem(SYNC_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncLinkState>;
    if (!parsed.spreadsheetId || typeof parsed.spreadsheetId !== 'string') return null;
    return {
      spreadsheetId: parsed.spreadsheetId,
      spreadsheetTitle: String(parsed.spreadsheetTitle || 'Sổ đồng bộ Google Sheets'),
      spreadsheetUrl:
        typeof parsed.spreadsheetUrl === 'string' && parsed.spreadsheetUrl.startsWith('http')
          ? parsed.spreadsheetUrl
          : `https://docs.google.com/spreadsheets/d/${encodeURIComponent(parsed.spreadsheetId)}/edit`,
      sheetTitles: {
        accounting_clients:
          parsed.sheetTitles?.accounting_clients ||
          SYNC_TABLE_CONFIGS.accounting_clients.defaultSheetTitle,
        accounting_debt:
          parsed.sheetTitles?.accounting_debt ||
          SYNC_TABLE_CONFIGS.accounting_debt.defaultSheetTitle,
        accounting_tax:
          parsed.sheetTitles?.accounting_tax ||
          SYNC_TABLE_CONFIGS.accounting_tax.defaultSheetTitle,
        jobs: parsed.sheetTitles?.jobs || SYNC_TABLE_CONFIGS.jobs.defaultSheetTitle,
        suspensions:
          parsed.sheetTitles?.suspensions || SYNC_TABLE_CONFIGS.suspensions.defaultSheetTitle,
      },
      lastSyncedAtMs: typeof parsed.lastSyncedAtMs === 'number' ? parsed.lastSyncedAtMs : null,
      baselines: parsed.baselines && typeof parsed.baselines === 'object' ? parsed.baselines : {},
    };
  } catch {
    return null;
  }
}

export function saveSyncLinkState(state: SyncLinkState | null): void {
  try {
    if (!state) {
      localStorage.removeItem(SYNC_STORAGE_KEY);
      return;
    }
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota issues cleanly
  }
}

// --- Helpers ---
function normKey(s: string): string {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normMst(mst: string): string {
  return String(mst || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

function formatTs(ms?: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  } catch {
    return '';
  }
}

export function parseMoneyInput(raw: string): { valid: boolean; value: number } {
  const cleaned = String(raw || '')
    .trim()
    .replace(/đ|vnd|vnđ|\s+/gi, '');
  if (!cleaned) return { valid: true, value: 0 };
  // Handle Vietnamese thousands separators like 1.500.000 or English 1,500,000
  let normalized = cleaned;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    normalized = cleaned.replace(/,/g, '');
  } else {
    normalized = cleaned.replace(/,/g, '');
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) {
    return { valid: false, value: 0 };
  }
  return { valid: true, value: Math.round(num) };
}

function normalizeComparableVal(field: SyncFieldDef, raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (field.type === 'number') {
    const parsed = parseMoneyInput(trimmed);
    return parsed.valid ? String(parsed.value) : trimmed;
  }
  return trimmed;
}

function buildRowFromMap(config: SyncTableConfig, map: Record<string, string>): Array<string | number> {
  return config.fields.map((f) => {
    const raw = map[f.key] ?? '';
    if (f.type === 'number') {
      const parsed = parseMoneyInput(raw);
      return parsed.valid ? parsed.value : raw;
    }
    return raw;
  });
}

const SENSITIVE_SYNC_KEYS = new Set(['token_pin', 'web_accounts_text']);

function hashSensitiveValue(raw: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `h:${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}_${raw.length}`;
}

export function formatWebAccountsForSheet(accounts: AccountingWebAccount[] | undefined): string {
  if (!Array.isArray(accounts) || accounts.length === 0) return '';
  return accounts
    .map((acc) => {
      const group = (acc.nhom || 'Khác').trim();
      const site = (acc.ten_trang || '').trim();
      const parts: string[] = [];
      const head = site ? `[${group}] ${site}` : `[${group}]`;
      parts.push(head);
      if (acc.ten_dang_nhap?.trim()) parts.push(`TK: ${acc.ten_dang_nhap.trim()}`);
      if (acc.mat_khau?.trim()) parts.push(`MK: ${acc.mat_khau.trim()}`);
      if (acc.ma_pin?.trim()) parts.push(`PIN: ${acc.ma_pin.trim()}`);
      if (acc.url?.trim()) parts.push(`URL: ${acc.url.trim()}`);
      if (acc.ghi_chu?.trim()) parts.push(`Ghi chú: ${acc.ghi_chu.trim()}`);
      return parts.join(' | ');
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeWebGroup(raw: string): AccountingWebAccountGroup {
  const lower = normKey(raw);
  const matched = ACCOUNTING_WEB_GROUP_OPTIONS.find((g) => normKey(g) === lower);
  return matched || 'Khác';
}

export function parseWebAccountsFromSheetText(
  rawText: string,
  existingAccounts: AccountingWebAccount[] = []
): AccountingWebAccount[] {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return [];

  // Reuse existing IDs where portal name + username match
  const findExistingId = (tenTrang: string, tenDangNhap: string): string => {
    const tKey = normKey(tenTrang);
    const uKey = normKey(tenDangNhap);
    const match = existingAccounts.find(
      (a) => normKey(a.ten_trang) === tKey && normKey(a.ten_dang_nhap) === uKey
    );
    return match?.id || createWebAccountId();
  };

  if (trimmed.startsWith('[')) {
    try {
      const maybeJson = JSON.parse(trimmed);
      if (Array.isArray(maybeJson)) {
        return maybeJson
          .filter((item) => item && typeof item === 'object')
          .slice(0, 20)
          .map((item) => {
            const obj = item as Partial<AccountingWebAccount>;
            const tenTrang = String(obj.ten_trang || '').trim();
            const tenDangNhap = String(obj.ten_dang_nhap || '').trim();
            return {
              id: obj.id ? String(obj.id) : findExistingId(tenTrang, tenDangNhap),
              nhom: normalizeWebGroup(String(obj.nhom || 'Khác')),
              ten_trang: tenTrang,
              url: String(obj.url || '').trim(),
              ten_dang_nhap: tenDangNhap,
              mat_khau: String(obj.mat_khau || '').trim(),
              ma_pin: String(obj.ma_pin || '').trim(),
              ghi_chu: String(obj.ghi_chu || '').trim(),
            };
          });
      }
    } catch {
      // Not JSON — fall through to line-by-line format parser (e.g. "[Thuế điện tử] ...")
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 20);

  return lines.map((line) => {
    let nhom: AccountingWebAccountGroup = 'Khác';
    let tenTrang = '';
    let url = '';
    let tenDangNhap = '';
    let matKhau = '';
    let maPin = '';
    let ghiChu = '';

    const segments = line.split('|').map((s) => s.trim()).filter(Boolean);
    segments.forEach((seg, idx) => {
      const kvMatch = seg.match(/^([^:]{1,20}):\s*(.*)$/);
      if (kvMatch) {
        const label = normKey(kvMatch[1]);
        const value = kvMatch[2].trim();
        if (['tk', 'user', 'username', 'đăng nhập', 'dang nhap', 'tên đăng nhập', 'ten dang nhap', 'tai khoan', 'tài khoản'].includes(label)) {
          tenDangNhap = value;
          return;
        }
        if (['mk', 'pass', 'password', 'mật khẩu', 'mat khau'].includes(label)) {
          matKhau = value;
          return;
        }
        if (['pin', 'mã pin', 'ma pin'].includes(label)) {
          maPin = value;
          return;
        }
        if (['url', 'link', 'web', 'trang'].includes(label)) {
          url = value;
          return;
        }
        if (['ghi chú', 'ghi chu', 'note', 'notes'].includes(label)) {
          ghiChu = value;
          return;
        }
      }

      if (idx === 0) {
        const groupMatch = seg.match(/^\[([^\]]+)\]\s*(.*)$/);
        if (groupMatch) {
          nhom = normalizeWebGroup(groupMatch[1]);
          tenTrang = groupMatch[2].trim();
        } else {
          tenTrang = seg;
        }
      } else if (!ghiChu) {
        ghiChu = seg;
      } else {
        ghiChu = `${ghiChu} | ${seg}`;
      }
    });

    return {
      id: findExistingId(tenTrang, tenDangNhap),
      nhom,
      ten_trang: tenTrang,
      url,
      ten_dang_nhap: tenDangNhap,
      mat_khau: matKhau,
      ma_pin: maPin,
      ghi_chu: ghiChu,
    };
  });
}

function comparableSnapshot(config: SyncTableConfig, map: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of config.fields) {
    if (f.isMeta || f.readOnly) continue;
    const norm = normalizeComparableVal(f, map[f.key] ?? '');
    out[f.key] = SENSITIVE_SYNC_KEYS.has(f.key) ? hashSensitiveValue(norm) : norm;
  }
  return out;
}

function getNaturalKey(table: SyncTableKey, map: Record<string, string>): string {
  const mst = normMst(map.mst || '');
  if (!mst) return '';
  if (table === 'accounting_clients') return `mst:${mst}`;
  if (table === 'accounting_debt') return `debt:${mst}:${normKey(map.periodKey || map.periodLabel)}`;
  if (table === 'accounting_tax') return `tax:${mst}:${normKey(map.periodKey)}:${normKey(map.item_code || map.item_label)}`;
  if (table === 'jobs') return `job:${mst}:${normKey(map.ngay_nhan)}:${normKey(map.loai_hs)}`;
  if (table === 'suspensions') return `susp:${mst}:${normKey(map.ngay)}`;
  return '';
}

function getRowLabel(table: SyncTableKey, map: Record<string, string>): { label: string; sublabel: string } {
  const mst = map.mst || '(Thiếu MST)';
  const company = map.ten_cty || 'Chưa đặt tên';
  if (table === 'accounting_clients') return { label: `${mst} · ${company}`, sublabel: map.trang_thai || '' };
  if (table === 'accounting_debt') return { label: `${mst} · ${company}`, sublabel: map.periodLabel || map.periodKey || '' };
  if (table === 'accounting_tax') return { label: `${mst} · ${company}`, sublabel: `${map.periodKey || ''} · ${map.item_label || map.item_code || ''}` };
  if (table === 'jobs') return { label: `${mst} · ${company}`, sublabel: `${map.loai_hs || 'Hồ sơ'}${map.ngay_nhan ? ` · ${map.ngay_nhan}` : ''}` };
  return { label: `${mst} · ${company}`, sublabel: `${map.ngay || ''}${map.box ? ` · Box ${map.box}` : ''}` };
}

// --- Convert App Firestore data to normalized table maps ---
export function serializeAppTableRows(
  table: SyncTableKey,
  data: AppSyncDataSnapshot
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};

  if (table === 'accounting_clients') {
    for (const c of data.accountingClients) {
      if (!c.docId) continue;
      out[c.docId] = {
        mst: c.mst || '',
        ten_cty: c.ten_cty || '',
        ten_khach: c.ten_khach || '',
        sdt: c.sdt || '',
        email: c.email || '',
        dia_chi: c.dia_chi || '',
        nhan_vien: c.nhan_vien || '',
        trang_thai: c.trang_thai || 'Đang phục vụ',
        ngay_bat_dau: c.ngay_bat_dau || '',
        tam_ngung_tu: c.tam_ngung_tu || '',
        tam_ngung_den: c.tam_ngung_den || '',
        ngay_hoat_dong_lai: c.ngay_hoat_dong_lai || '',
        ngay_giai_the: c.ngay_giai_the || '',
        ly_do_ngung: c.ly_do_ngung || '',
        ky_ke_khai: c.ky_ke_khai || 'Quý',
        chu_ky_phi: c.chu_ky_phi || 'Tháng',
        phi_dich_vu: String(Number(c.phi_dich_vu) || 0),
        token_code: c.token_code || '',
        token_nha_cung_cap: c.token_nha_cung_cap || '',
        token_serial: c.token_serial || '',
        token_pin: c.token_pin || '',
        token_ngay_cap: c.token_ngay_cap || '',
        token_ngay_het_han: c.token_ngay_het_han || '',
        token_noi_giu: c.token_noi_giu || '',
        token_ghi_chu: c.token_ghi_chu || '',
        web_accounts_text: formatWebAccountsForSheet(c.web_accounts),
        ghi_chu: c.ghi_chu || '',
        _id: c.docId,
        _updatedAt: formatTs(c.updatedAtMs),
      };
    }
    return out;
  }

  if (table === 'accounting_debt') {
    for (const d of data.accountingDebts) {
      if (!d.docId) continue;
      out[d.docId] = {
        mst: d.mst || '',
        ten_cty: d.ten_cty || '',
        ten_khach: d.ten_khach || '',
        sdt: d.sdt || '',
        nhan_vien: d.nhan_vien || '',
        periodLabel: d.periodLabel || '',
        periodKey: d.periodKey || '',
        periodType: d.periodType || 'month',
        han_thu: d.han_thu || '',
        phi_dinh_ky: String(Number(d.phi_dinh_ky) || 0),
        phi_phat_sinh: String(Number(d.phi_phat_sinh) || 0),
        tong_phi: String(Number(d.tong_phi) || 0),
        da_thu: String(Number(d.da_thu) || 0),
        ngay_thu: d.ngay_thu || '',
        trang_thai: d.trang_thai || 'Chưa thu',
        ghi_chu: d.ghi_chu || '',
        _id: d.docId,
        _updatedAt: formatTs(d.updatedAtMs),
      };
    }
    return out;
  }

  if (table === 'accounting_tax') {
    for (const f of data.accountingTaxFilings) {
      if (!f.docId) continue;
      for (const item of f.items || []) {
        const key = `${f.docId}::${item.code}`;
        out[key] = {
          mst: f.mst || '',
          ten_cty: f.ten_cty || '',
          periodKey: f.periodKey || '',
          periodType: f.periodType || 'quarter',
          year: String(f.year || ''),
          periodNumber: String(f.periodNumber ?? ''),
          nhan_vien: f.nhan_vien || '',
          item_code: item.code || '',
          item_label: item.label || item.code || '',
          item_status: TAX_STATUS_VI_MAP[item.status] || item.status || 'Chưa làm',
          item_ngay_nop: item.ngay_nop || '',
          item_so_tien_thue: String(Number(item.so_tien_thue) || 0),
          item_ghi_chu: item.ghi_chu || '',
          _id: key,
          _updatedAt: formatTs(f.updatedAtMs),
        };
      }
    }
    return out;
  }

  if (table === 'jobs') {
    for (const j of data.jobs) {
      if (!j.docId) continue;
      out[j.docId] = {
        mst: j.mst || '',
        ten_cty: j.ten_cty || '',
        ten_khach: j.ten_khach || '',
        fone: j.fone || '',
        nhan_vien: j.nhan_vien || '',
        loai_hs: j.loai_hs || '',
        phi: String(Number(j.phi) || 0),
        da_thu: String(Number(j.da_thu) || 0),
        ngay_nhan: j.ngay_nhan || '',
        ngay_kt: j.ngay_kt || '',
        tien_do: j.tien_do || 'Chưa bắt đầu',
        ngay_thu: j.ngay_thu || '',
        ghi_chu: j.ghi_chu || '',
        _id: j.docId,
        _updatedAt: formatTs(j.updatedAtMs),
      };
    }
    return out;
  }

  // suspensions
  for (const s of data.suspensions) {
    if (!s.docId) continue;
    out[s.docId] = {
      box: s.box || '',
      mst: s.mst || '',
      ten_cty: s.ten_cty || '',
      khach: s.khach || '',
      sdt: s.sdt || '',
      ngay: s.ngay || '',
      phi: String(Number(s.phi) || 0),
      trangthai: s.trangthai || '',
      ghichu: s.ghichu || '',
      _id: s.docId,
      _updatedAt: formatTs(s.updatedAtMs),
    };
  }
  return out;
}

function validateSheetRow(
  table: SyncTableKey,
  map: Record<string, string>,
  data: AppSyncDataSnapshot
): string[] {
  const errors: string[] = [];
  const config = SYNC_TABLE_CONFIGS[table];

  if (!String(map.mst || '').trim()) {
    errors.push('Thiếu MST');
  }
  if (table !== 'accounting_tax' && !String(map.ten_cty || '').trim()) {
    errors.push('Thiếu tên công ty');
  }

  for (const f of config.fields) {
    if (f.type === 'number' && !f.readOnly) {
      const parsed = parseMoneyInput(map[f.key] || '');
      if (!parsed.valid) {
        errors.push(`Cột "${f.header}" không phải số hợp lệ`);
      }
    }
  }

  if (table === 'accounting_clients') {
    const st = (map.trang_thai || '').trim();
    if (st && !ACCOUNTING_CLIENT_STATUS_OPTIONS.includes(st as AccountingClientStatus)) {
      errors.push(`Trạng thái không hợp lệ (${st})`);
    }
    const ky = (map.ky_ke_khai || '').trim();
    if (ky && ky !== 'Tháng' && ky !== 'Quý') {
      errors.push(`Kỳ kê khai phải là "Tháng" hoặc "Quý"`);
    }
    const ck = (map.chu_ky_phi || '').trim();
    if (ck && ck !== 'Tháng' && ck !== 'Quý') {
      errors.push(`Chu kỳ phí phải là "Tháng" hoặc "Quý"`);
    }
  }

  if (table === 'jobs') {
    const prog = (map.tien_do || '').trim();
    if (prog && !JOB_PROGRESS_OPTIONS.includes(prog as JobProgress)) {
      errors.push(`Tiến độ không hợp lệ (${prog})`);
    }
  }

  if (table === 'accounting_debt') {
    const nm = normMst(map.mst || '');
    if (nm && !map._id) {
      const client = data.accountingClients.find((c) => normMst(c.mst) === nm && Boolean(c.docId));
      if (!client) {
        errors.push(`MST ${map.mst} chưa có trong Khách hàng kế toán`);
      }
    }
    if (!String(map.periodKey || '').trim()) {
      errors.push('Thiếu Mã kỳ (vd: 2026-12 hoặc 2026-Q4)');
    }
  }

  if (table === 'accounting_tax') {
    const nm = normMst(map.mst || '');
    if (nm && !map._id) {
      const client = data.accountingClients.find((c) => normMst(c.mst) === nm && Boolean(c.docId));
      if (!client) {
        errors.push(`MST ${map.mst} chưa có trong Khách hàng kế toán`);
      }
    }
    if (!String(map.periodKey || '').trim()) {
      errors.push('Thiếu Kỳ kê khai');
    }
    if (!String(map.item_code || '').trim()) {
      errors.push('Thiếu Mã tờ khai');
    }
    const stRaw = normKey(map.item_status || '');
    if (stRaw && !TAX_STATUS_PARSE_MAP[stRaw]) {
      errors.push(`Trạng thái tờ khai không hợp lệ (${map.item_status})`);
    }
  }

  return errors;
}

// --- Create or link 5-tab workbook ---
export async function createLinkedSyncWorkbook(
  accessToken: string,
  title: string,
  data: AppSyncDataSnapshot
): Promise<SyncLinkState> {
  const sheets = SYNC_TABLE_ORDER.map((tableKey) => {
    const config = SYNC_TABLE_CONFIGS[tableKey];
    const appRows = serializeAppTableRows(tableKey, data);
    const headerRow = config.fields.map((f) => f.header);
    const bodyRows = Object.values(appRows).map((rowMap) => buildRowFromMap(config, rowMap));
    return {
      title: config.defaultSheetTitle,
      rows: [headerRow, ...bodyRows],
    };
  });

  const created = await createMultiSheetWorkbook(accessToken, {
    title: title.trim() || `SoDongBo_QuanLyDoanhNghiep`,
    sheets,
  });

  const sheetTitles: Record<SyncTableKey, string> = {
    accounting_clients: created.sheetTitles[0] || SYNC_TABLE_CONFIGS.accounting_clients.defaultSheetTitle,
    accounting_debt: created.sheetTitles[1] || SYNC_TABLE_CONFIGS.accounting_debt.defaultSheetTitle,
    accounting_tax: created.sheetTitles[2] || SYNC_TABLE_CONFIGS.accounting_tax.defaultSheetTitle,
    jobs: created.sheetTitles[3] || SYNC_TABLE_CONFIGS.jobs.defaultSheetTitle,
    suspensions: created.sheetTitles[4] || SYNC_TABLE_CONFIGS.suspensions.defaultSheetTitle,
  };

  const baselines: Partial<Record<SyncTableKey, Record<string, Record<string, string>>>> = {};
  for (const tableKey of SYNC_TABLE_ORDER) {
    const config = SYNC_TABLE_CONFIGS[tableKey];
    const appRows = serializeAppTableRows(tableKey, data);
    const snap: Record<string, Record<string, string>> = {};
    for (const [syncKey, rowMap] of Object.entries(appRows)) {
      snap[syncKey] = comparableSnapshot(config, rowMap);
    }
    baselines[tableKey] = snap;
  }

  const nextState: SyncLinkState = {
    spreadsheetId: created.spreadsheetId,
    spreadsheetTitle: created.title,
    spreadsheetUrl: created.spreadsheetUrl,
    sheetTitles,
    lastSyncedAtMs: Date.now(),
    baselines,
  };
  saveSyncLinkState(nextState);
  return nextState;
}

export function resolveSheetTitlesFromMetadata(
  meta: SpreadsheetMetadata,
  previous?: Partial<Record<SyncTableKey, string>>
): Record<SyncTableKey, string> {
  const available = meta.sheets.map((s) => s.title);
  const pick = (key: SyncTableKey): string => {
    const cfg = SYNC_TABLE_CONFIGS[key];
    const prev = previous?.[key];
    if (prev && available.includes(prev)) return prev;
    const exact = available.find((t) => t.toLowerCase() === cfg.defaultSheetTitle.toLowerCase());
    if (exact) return exact;
    const byLabel = available.find((t) => normKey(t).includes(normKey(cfg.shortLabel)));
    if (byLabel) return byLabel;
    return cfg.defaultSheetTitle;
  };
  return {
    accounting_clients: pick('accounting_clients'),
    accounting_debt: pick('accounting_debt'),
    accounting_tax: pick('accounting_tax'),
    jobs: pick('jobs'),
    suspensions: pick('suspensions'),
  };
}

export async function linkExistingSyncWorkbook(
  accessToken: string,
  spreadsheetId: string,
  previousState?: SyncLinkState | null
): Promise<SyncLinkState> {
  let meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const tentativeTitles = resolveSheetTitlesFromMetadata(
    meta,
    previousState?.spreadsheetId === spreadsheetId ? previousState.sheetTitles : undefined
  );
  const requiredTitles = SYNC_TABLE_ORDER.map((k) => tentativeTitles[k]);
  meta = await ensureSheetTabsExist(accessToken, spreadsheetId, requiredTitles);
  const finalTitles = resolveSheetTitlesFromMetadata(meta, tentativeTitles);

  const nextState: SyncLinkState = {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetTitle: meta.title,
    spreadsheetUrl: meta.spreadsheetUrl,
    sheetTitles: finalTitles,
    lastSyncedAtMs: previousState?.spreadsheetId === meta.spreadsheetId ? previousState.lastSyncedAtMs : null,
    baselines: previousState?.spreadsheetId === meta.spreadsheetId ? previousState.baselines : {},
  };
  saveSyncLinkState(nextState);
  return nextState;
}

// --- 3-Way Comparison Engine ---
function buildColumnIndexMap(headerRow: string[], config: SyncTableConfig): Record<string, number> {
  const map: Record<string, number> = {};
  const normalizedHeaders = headerRow.map((h) => normKey(h));
  for (const field of config.fields) {
    const candidates = [field.header, ...(field.aliases || [])].map(normKey);
    const idx = normalizedHeaders.findIndex((h) => candidates.includes(h));
    if (idx >= 0) {
      map[field.key] = idx;
    }
  }
  return map;
}

export async function compareTableWithSheet(
  accessToken: string,
  linkState: SyncLinkState,
  table: SyncTableKey,
  data: AppSyncDataSnapshot
): Promise<SyncTableComparison> {
  const config = SYNC_TABLE_CONFIGS[table];
  const sheetTitle = linkState.sheetTitles[table] || config.defaultSheetTitle;
  const result = await readSheetValues(accessToken, linkState.spreadsheetId, sheetTitle, 'A1:Z5000');
  const rawRows = result.values;
  const headerMissing = rawRows.length === 0 || rawRows[0].every((c) => !String(c || '').trim());
  const headerRow = headerMissing ? config.fields.map((f) => f.header) : rawRows[0];
  const colIdxMap = buildColumnIndexMap(headerRow, config);

  const appRowsMap = serializeAppTableRows(table, data);
  const baselineMap = linkState.baselines[table] || {};

  // Build natural key lookup for App rows
  const appByNatural = new Map<string, string>();
  for (const [syncKey, rowMap] of Object.entries(appRowsMap)) {
    const nk = getNaturalKey(table, rowMap);
    if (nk && !appByNatural.has(nk)) {
      appByNatural.set(nk, syncKey);
    }
  }

  const sheetRowsMap: Record<string, { rowIndex: number; values: Record<string, string> }> = {};
  const matchedAppKeys = new Set<string>();
  const items: SyncDiffItem[] = [];
  let unchangedCount = 0;

  if (!headerMissing) {
    for (let rIdx = 1; rIdx < rawRows.length; rIdx++) {
      const raw = rawRows[rIdx];
      if (!raw || raw.every((c) => !String(c || '').trim())) continue;

      const parsedMap: Record<string, string> = {};
      for (const f of config.fields) {
        const cIdx = colIdxMap[f.key];
        parsedMap[f.key] = cIdx !== undefined ? String(raw[cIdx] ?? '').trim() : '';
      }

      const rawId = parsedMap._id;
      const nk = getNaturalKey(table, parsedMap);
      const matchedKey =
        rawId && appRowsMap[rawId]
          ? rawId
          : nk && appByNatural.has(nk)
            ? appByNatural.get(nk)!
            : null;

      const errors = validateSheetRow(table, parsedMap, data);
      if (errors.length > 0) {
        const lbl = getRowLabel(table, parsedMap);
        items.push({
          id: `inv_${table}_${rIdx}`,
          table,
          kind: 'invalid',
          syncKey: matchedKey || `row_${rIdx}`,
          label: `${lbl.label} (Dòng ${rIdx + 1})`,
          sublabel: lbl.sublabel,
          sheetRowIndex: rIdx,
          appDocId: matchedKey,
          appValues: matchedKey ? appRowsMap[matchedKey] : null,
          sheetValues: parsedMap,
          changedFields: [],
          validationErrors: errors,
          decision: 'skip',
        });
        if (matchedKey) matchedAppKeys.add(matchedKey);
        continue;
      }

      if (!matchedKey) {
        const tempKey = rawId || `new_sheet_${rIdx}`;
        sheetRowsMap[tempKey] = { rowIndex: rIdx, values: parsedMap };
        const lbl = getRowLabel(table, parsedMap);
        items.push({
          id: `new_s_${table}_${rIdx}`,
          table,
          kind: 'new_on_sheet',
          syncKey: tempKey,
          label: `${lbl.label} (Dòng ${rIdx + 1})`,
          sublabel: lbl.sublabel,
          sheetRowIndex: rIdx,
          appDocId: null,
          appValues: null,
          sheetValues: parsedMap,
          changedFields: config.fields
            .filter((f) => !f.isMeta && !f.readOnly && (parsedMap[f.key] || '') !== '')
            .map((f) => ({
              key: f.key,
              label: f.header,
              appVal: '',
              sheetVal: parsedMap[f.key] || '',
              baseVal: '',
            })),
          validationErrors: [],
          decision: 'to_app',
        });
        continue;
      }

      matchedAppKeys.add(matchedKey);
      sheetRowsMap[matchedKey] = { rowIndex: rIdx, values: parsedMap };

      const appMap = appRowsMap[matchedKey];
      const baseMap = baselineMap[matchedKey];
      const appSnap = comparableSnapshot(config, appMap);
      const sheetSnap = comparableSnapshot(config, parsedMap);

      const changedFields: SyncDiffItem['changedFields'] = [];
      let appChanged = false;
      let sheetChanged = false;

      for (const f of config.fields) {
        if (f.isMeta || f.readOnly) continue;
        // Skip fields that are absent from the linked sheet header so partial sheets remain safe
        if (colIdxMap[f.key] === undefined) continue;
        const aVal = normalizeComparableVal(f, appMap[f.key] ?? '');
        const sVal = normalizeComparableVal(f, parsedMap[f.key] ?? '');
        if (aVal === sVal) continue;
        const bVal = baseMap ? (baseMap[f.key] ?? '') : '';
        const isSensitive = SENSITIVE_SYNC_KEYS.has(f.key);
        const cmpA = isSensitive ? hashSensitiveValue(aVal) : aVal;
        const cmpS = isSensitive ? hashSensitiveValue(sVal) : sVal;
        if (baseMap) {
          if (cmpA !== bVal) appChanged = true;
          if (cmpS !== bVal) sheetChanged = true;
        }
        changedFields.push({
          key: f.key,
          label: f.header,
          appVal: aVal,
          sheetVal: sVal,
          baseVal: isSensitive ? '' : bVal,
        });
      }

      if (changedFields.length === 0) {
        unchangedCount++;
        continue;
      }

      let kind: SyncDiffKind;
      let decision: SyncDecision;
      if (!baseMap) {
        kind = 'conflict';
        decision = 'unresolved';
      } else if (appChanged && sheetChanged) {
        kind = 'conflict';
        decision = 'unresolved';
      } else if (sheetChanged) {
        kind = 'update_from_sheet';
        decision = 'to_app';
      } else {
        kind = 'update_from_app';
        decision = 'to_sheet';
      }

      const lbl = getRowLabel(table, appMap);
      items.push({
        id: `diff_${table}_${matchedKey}`,
        table,
        kind,
        syncKey: matchedKey,
        label: lbl.label,
        sublabel: lbl.sublabel,
        sheetRowIndex: rIdx,
        appDocId: matchedKey,
        appValues: appMap,
        sheetValues: parsedMap,
        changedFields,
        validationErrors: [],
        decision,
      });
    }
  }

  // Rows present in App but absent on Sheet
  for (const [syncKey, appMap] of Object.entries(appRowsMap)) {
    if (matchedAppKeys.has(syncKey)) continue;
    const wasInBaseline = Boolean(baselineMap[syncKey]);
    const lbl = getRowLabel(table, appMap);
    if (wasInBaseline && !headerMissing) {
      // Deleted on Google Sheets -> strictly KEEP in App, flag for user review!
      items.push({
        id: `miss_${table}_${syncKey}`,
        table,
        kind: 'missing_on_sheet',
        syncKey,
        label: lbl.label,
        sublabel: lbl.sublabel,
        sheetRowIndex: null,
        appDocId: syncKey,
        appValues: appMap,
        sheetValues: null,
        changedFields: [],
        validationErrors: [],
        decision: 'skip',
      });
    } else {
      items.push({
        id: `new_a_${table}_${syncKey}`,
        table,
        kind: 'new_on_app',
        syncKey,
        label: lbl.label,
        sublabel: lbl.sublabel,
        sheetRowIndex: null,
        appDocId: syncKey,
        appValues: appMap,
        sheetValues: null,
        changedFields: [],
        validationErrors: [],
        decision: 'to_sheet',
      });
    }
  }

  const summary = {
    newOnSheet: items.filter((i) => i.kind === 'new_on_sheet').length,
    newOnApp: items.filter((i) => i.kind === 'new_on_app').length,
    updateFromSheet: items.filter((i) => i.kind === 'update_from_sheet').length,
    updateFromApp: items.filter((i) => i.kind === 'update_from_app').length,
    conflicts: items.filter((i) => i.kind === 'conflict').length,
    missingOnSheet: items.filter((i) => i.kind === 'missing_on_sheet').length,
    invalid: items.filter((i) => i.kind === 'invalid').length,
  };

  return {
    table,
    sheetTitle,
    headerMissing,
    headerRow,
    items,
    unchangedCount,
    summary,
    _appRowsMap: appRowsMap,
    _sheetRowsMap: sheetRowsMap,
    _rawHeader: headerRow,
  };
}

// --- Sync Execution ---
function parseTaxStatus(raw: string): TaxFilingStatus {
  const k = normKey(raw);
  return TAX_STATUS_PARSE_MAP[k] || 'chua_lam';
}

export async function executeTableSync(params: {
  user: User;
  accessToken: string;
  linkState: SyncLinkState;
  comparison: SyncTableComparison;
  appData: AppSyncDataSnapshot;
  onProgress?: (label: string) => void;
}): Promise<{ result: SyncExecutionResult; nextLinkState: SyncLinkState }> {
  const { user, accessToken, linkState, comparison, appData, onProgress } = params;
  const table = comparison.table;
  const config = SYNC_TABLE_CONFIGS[table];
  const sheetTitle = comparison.sheetTitle;

  const result: SyncExecutionResult = {
    table,
    createdInApp: 0,
    updatedInApp: 0,
    appendedToSheet: 0,
    updatedInSheet: 0,
    skipped: 0,
    errors: [],
  };

  const nextBaseline: Record<string, Record<string, string>> = {
    ...(linkState.baselines[table] || {}),
  };

  // Mark unchanged matched rows into baseline so future diffs are accurate
  for (const [syncKey, appMap] of Object.entries(comparison._appRowsMap)) {
    const sRow = comparison._sheetRowsMap[syncKey];
    if (!sRow) continue;
    const isDiff = comparison.items.some((it) => it.syncKey === syncKey);
    if (!isDiff) {
      nextBaseline[syncKey] = comparableSnapshot(config, appMap);
    }
  }

  const sheetRowUpdates: Array<{ rowIndex: number; values: Array<string | number> }> = [];
  const sheetRowAppends: Array<Array<string | number>> = [];

  // Ensure header exists when pushing into an empty tab
  if (comparison.headerMissing) {
    const needsAnyPush = comparison.items.some((i) => i.decision === 'to_sheet');
    if (needsAnyPush) {
      await batchUpdateSheetRows(accessToken, linkState.spreadsheetId, sheetTitle, [
        { rowIndex: 0, values: config.fields.map((f) => f.header) },
      ]);
    }
  }

  const toAppItems = comparison.items.filter((i) => i.decision === 'to_app');
  const toSheetItems = comparison.items.filter((i) => i.decision === 'to_sheet');
  result.skipped = comparison.items.filter(
    (i) => i.decision === 'skip' || i.decision === 'unresolved'
  ).length;

  // Group tax filing updates by parent clientId + periodKey so sibling items stay intact
  const taxUpdatesByParent = new Map<
    string,
    {
      client: AccountingClient;
      existingFiling?: AccountingTaxFiling;
      periodKey: string;
      periodType: TaxFilingPeriodType;
      year: number;
      periodNumber: number;
      itemsMap: Map<string, AccountingTaxItem>;
      syncEntries: Array<{
        syncKey: string;
        sheetRowIndex: number | null;
        sheetValues: Record<string, string>;
      }>;
    }
  >();

  const sheetColIdxMap = buildColumnIndexMap(comparison._rawHeader, config);
  const hasSheetCol = (key: string) => comparison.headerMissing || sheetColIdxMap[key] !== undefined;

  let processedApp = 0;
  for (const item of toAppItems) {
    processedApp++;
    onProgress?.(`Đang cập nhật ứng dụng (${processedApp}/${toAppItems.length}): ${item.label}`);
    const sVals = item.sheetValues;
    if (!sVals) continue;

    try {
      if (table === 'accounting_clients') {
        const existing = item.appDocId
          ? appData.accountingClients.find((c) => c.docId === item.appDocId)
          : undefined;
        const fee = hasSheetCol('phi_dich_vu')
          ? parseMoneyInput(sVals.phi_dich_vu || '').value
          : existing?.phi_dich_vu || 0;
        const merged: AccountingClient = existing
          ? {
              ...existing,
              mst: hasSheetCol('mst') ? sVals.mst || existing.mst : existing.mst,
              ten_cty: hasSheetCol('ten_cty') ? sVals.ten_cty || existing.ten_cty : existing.ten_cty,
              ten_khach: hasSheetCol('ten_khach') ? sVals.ten_khach ?? existing.ten_khach : existing.ten_khach,
              sdt: hasSheetCol('sdt') ? sVals.sdt ?? existing.sdt : existing.sdt,
              email: hasSheetCol('email') ? sVals.email ?? existing.email : existing.email,
              dia_chi: hasSheetCol('dia_chi') ? sVals.dia_chi ?? existing.dia_chi : existing.dia_chi,
              nhan_vien: hasSheetCol('nhan_vien') ? sVals.nhan_vien ?? existing.nhan_vien : existing.nhan_vien,
              trang_thai: hasSheetCol('trang_thai')
                ? ((sVals.trang_thai as AccountingClientStatus) || existing.trang_thai)
                : existing.trang_thai,
              ngay_bat_dau: hasSheetCol('ngay_bat_dau')
                ? sVals.ngay_bat_dau ?? existing.ngay_bat_dau
                : existing.ngay_bat_dau,
              tam_ngung_tu: hasSheetCol('tam_ngung_tu')
                ? sVals.tam_ngung_tu ?? existing.tam_ngung_tu ?? ''
                : existing.tam_ngung_tu || '',
              tam_ngung_den: hasSheetCol('tam_ngung_den')
                ? sVals.tam_ngung_den ?? existing.tam_ngung_den ?? ''
                : existing.tam_ngung_den || '',
              ngay_hoat_dong_lai: hasSheetCol('ngay_hoat_dong_lai')
                ? sVals.ngay_hoat_dong_lai ?? existing.ngay_hoat_dong_lai ?? ''
                : existing.ngay_hoat_dong_lai || '',
              ngay_giai_the: hasSheetCol('ngay_giai_the')
                ? sVals.ngay_giai_the ?? existing.ngay_giai_the ?? ''
                : existing.ngay_giai_the || '',
              ly_do_ngung: hasSheetCol('ly_do_ngung')
                ? sVals.ly_do_ngung ?? existing.ly_do_ngung ?? ''
                : existing.ly_do_ngung || '',
              ky_ke_khai: hasSheetCol('ky_ke_khai')
                ? ((sVals.ky_ke_khai as AccountingFilingCycle) || existing.ky_ke_khai)
                : existing.ky_ke_khai,
              chu_ky_phi: hasSheetCol('chu_ky_phi')
                ? ((sVals.chu_ky_phi as AccountingFilingCycle) || existing.chu_ky_phi)
                : existing.chu_ky_phi,
              phi_dich_vu: fee,
              token_code: hasSheetCol('token_code')
                ? sVals.token_code ?? existing.token_code
                : existing.token_code,
              token_nha_cung_cap: hasSheetCol('token_nha_cung_cap')
                ? sVals.token_nha_cung_cap ?? existing.token_nha_cung_cap
                : existing.token_nha_cung_cap,
              token_serial: hasSheetCol('token_serial')
                ? sVals.token_serial ?? existing.token_serial
                : existing.token_serial,
              token_pin: hasSheetCol('token_pin')
                ? sVals.token_pin ?? existing.token_pin
                : existing.token_pin,
              token_ngay_cap: hasSheetCol('token_ngay_cap')
                ? sVals.token_ngay_cap ?? existing.token_ngay_cap
                : existing.token_ngay_cap,
              token_ngay_het_han: hasSheetCol('token_ngay_het_han')
                ? sVals.token_ngay_het_han ?? existing.token_ngay_het_han
                : existing.token_ngay_het_han,
              token_noi_giu: hasSheetCol('token_noi_giu')
                ? sVals.token_noi_giu ?? existing.token_noi_giu
                : existing.token_noi_giu,
              token_ghi_chu: hasSheetCol('token_ghi_chu')
                ? sVals.token_ghi_chu ?? existing.token_ghi_chu
                : existing.token_ghi_chu,
              web_accounts: hasSheetCol('web_accounts_text')
                ? parseWebAccountsFromSheetText(sVals.web_accounts_text || '', existing.web_accounts || [])
                : existing.web_accounts || [],
              ghi_chu: hasSheetCol('ghi_chu') ? sVals.ghi_chu ?? existing.ghi_chu : existing.ghi_chu,
            }
          : {
              mst: sVals.mst,
              ten_cty: sVals.ten_cty,
              ten_khach: sVals.ten_khach || '',
              sdt: sVals.sdt || '',
              email: sVals.email || '',
              dia_chi: sVals.dia_chi || '',
              nhan_vien: sVals.nhan_vien || '',
              trang_thai: (sVals.trang_thai as AccountingClientStatus) || 'Đang phục vụ',
              ngay_bat_dau: sVals.ngay_bat_dau || '',
              tam_ngung_tu: sVals.tam_ngung_tu || '',
              tam_ngung_den: sVals.tam_ngung_den || '',
              ngay_hoat_dong_lai: sVals.ngay_hoat_dong_lai || '',
              ngay_giai_the: sVals.ngay_giai_the || '',
              ly_do_ngung: sVals.ly_do_ngung || '',
              ky_ke_khai: (sVals.ky_ke_khai as AccountingFilingCycle) || 'Quý',
              chu_ky_phi: (sVals.chu_ky_phi as AccountingFilingCycle) || 'Tháng',
              phi_dich_vu: fee,
              custom_tax_types: [],
              ghi_chu: sVals.ghi_chu || '',
              token_code: sVals.token_code || '',
              token_nha_cung_cap: sVals.token_nha_cung_cap || '',
              token_serial: sVals.token_serial || '',
              token_pin: sVals.token_pin || '',
              token_ngay_cap: sVals.token_ngay_cap || '',
              token_ngay_het_han: sVals.token_ngay_het_han || '',
              token_noi_giu: sVals.token_noi_giu || 'Văn phòng giữ',
              token_ghi_chu: sVals.token_ghi_chu || '',
              web_accounts: parseWebAccountsFromSheetText(sVals.web_accounts_text || '', []),
            };

        let docId = existing?.docId || '';
        if (docId) {
          await updateAccountingClientDoc(user, docId, merged);
          result.updatedInApp++;
        } else {
          docId = await createAccountingClientDoc(user, merged, appData.accountingClients);
          result.createdInApp++;
        }

        const updatedMap = { ...sVals, _id: docId, _updatedAt: formatTs(Date.now()) };
        nextBaseline[docId] = comparableSnapshot(config, updatedMap);
        if (item.sheetRowIndex !== null) {
          sheetRowUpdates.push({
            rowIndex: item.sheetRowIndex,
            values: buildRowFromMap(config, updatedMap),
          });
        }
      } else if (table === 'jobs') {
        const existing = item.appDocId
          ? appData.jobs.find((j) => j.docId === item.appDocId)
          : undefined;
        const fee = parseMoneyInput(sVals.phi || '').value;
        const paid = parseMoneyInput(sVals.da_thu || '').value;
        const merged: JobRecord = existing
          ? {
              ...existing,
              mst: sVals.mst || existing.mst,
              ten_cty: sVals.ten_cty || existing.ten_cty,
              ten_khach: sVals.ten_khach ?? existing.ten_khach,
              fone: sVals.fone ?? existing.fone,
              nhan_vien: sVals.nhan_vien ?? existing.nhan_vien,
              loai_hs: sVals.loai_hs ?? existing.loai_hs,
              phi: fee,
              da_thu: paid,
              ngay_nhan: sVals.ngay_nhan ?? existing.ngay_nhan,
              ngay_kt: sVals.ngay_kt ?? existing.ngay_kt,
              tien_do: (sVals.tien_do as JobProgress) || existing.tien_do || 'Chưa bắt đầu',
              ngay_thu: sVals.ngay_thu ?? existing.ngay_thu,
              ghi_chu: sVals.ghi_chu ?? existing.ghi_chu,
            }
          : {
              mst: sVals.mst,
              ten_cty: sVals.ten_cty,
              ten_khach: sVals.ten_khach || '',
              fone: sVals.fone || '',
              nhan_vien: sVals.nhan_vien || '',
              loai_hs: sVals.loai_hs || '',
              phi: fee,
              da_thu: paid,
              ngay_nhan: sVals.ngay_nhan || '',
              ngay_kt: sVals.ngay_kt || '',
              tien_do: (sVals.tien_do as JobProgress) || 'Chưa bắt đầu',
              ngay_thu: sVals.ngay_thu || '',
              ghi_chu: sVals.ghi_chu || '',
            };

        let docId = existing?.docId || '';
        if (docId) {
          await updateJobDoc(user, docId, merged);
          result.updatedInApp++;
        } else {
          docId = await createJobDoc(user, merged);
          result.createdInApp++;
        }

        const updatedMap = { ...sVals, _id: docId, _updatedAt: formatTs(Date.now()) };
        nextBaseline[docId] = comparableSnapshot(config, updatedMap);
        if (item.sheetRowIndex !== null) {
          sheetRowUpdates.push({
            rowIndex: item.sheetRowIndex,
            values: buildRowFromMap(config, updatedMap),
          });
        }
      } else if (table === 'suspensions') {
        const existing = item.appDocId
          ? appData.suspensions.find((s) => s.docId === item.appDocId)
          : undefined;
        const fee = parseMoneyInput(sVals.phi || '').value;
        const merged: SuspensionRecord = existing
          ? {
              ...existing,
              box: sVals.box ?? existing.box,
              mst: sVals.mst || existing.mst,
              ten_cty: sVals.ten_cty || existing.ten_cty,
              khach: sVals.khach ?? existing.khach,
              sdt: sVals.sdt ?? existing.sdt,
              ngay: sVals.ngay ?? existing.ngay,
              phi: fee,
              trangthai: sVals.trangthai ?? existing.trangthai,
              ghichu: sVals.ghichu ?? existing.ghichu,
            }
          : {
              box: sVals.box || '',
              mst: sVals.mst,
              ten_cty: sVals.ten_cty,
              khach: sVals.khach || '',
              sdt: sVals.sdt || '',
              ngay: sVals.ngay || '',
              phi: fee,
              trangthai: sVals.trangthai || '',
              ghichu: sVals.ghichu || '',
            };

        let docId = existing?.docId || '';
        if (docId) {
          await updateSuspensionDoc(user, docId, merged);
          result.updatedInApp++;
        } else {
          docId = await createSuspensionDoc(user, merged);
          result.createdInApp++;
        }

        const updatedMap = { ...sVals, _id: docId, _updatedAt: formatTs(Date.now()) };
        nextBaseline[docId] = comparableSnapshot(config, updatedMap);
        if (item.sheetRowIndex !== null) {
          sheetRowUpdates.push({
            rowIndex: item.sheetRowIndex,
            values: buildRowFromMap(config, updatedMap),
          });
        }
      } else if (table === 'accounting_debt') {
        const existing = item.appDocId
          ? appData.accountingDebts.find((d) => d.docId === item.appDocId)
          : undefined;
        const client =
          (existing && appData.accountingClients.find((c) => c.docId === existing.clientId)) ||
          appData.accountingClients.find(
            (c) => normMst(c.mst) === normMst(sVals.mst || '') && Boolean(c.docId)
          );
        if (!client || !client.docId) {
          result.errors.push(`Không tìm thấy khách hàng kế toán cho MST ${sVals.mst}`);
          continue;
        }
        const phiDinhKy = parseMoneyInput(sVals.phi_dinh_ky || '').value;
        const phiPhatSinh = parseMoneyInput(sVals.phi_phat_sinh || '').value;
        const daThu = parseMoneyInput(sVals.da_thu || '').value;
        const periodType: 'month' | 'quarter' =
          sVals.periodType === 'quarter' ? 'quarter' : 'month';
        const periodKey = sVals.periodKey || existing?.periodKey || '';
        const periodLabel = sVals.periodLabel || existing?.periodLabel || periodKey;

        const docId = await saveAccountingDebtDoc(
          user,
          {
            client,
            periodType,
            periodKey,
            periodLabel,
            han_thu: sVals.han_thu || existing?.han_thu || '',
            phi_dinh_ky: phiDinhKy,
            phi_phat_sinh: phiPhatSinh,
            da_thu: daThu,
            ngay_thu: sVals.ngay_thu || existing?.ngay_thu || '',
            ghi_chu: sVals.ghi_chu ?? existing?.ghi_chu ?? '',
            invoice_link: existing?.invoice_link || '',
          },
          existing
        );
        if (existing?.docId) result.updatedInApp++;
        else result.createdInApp++;

        const tongPhi = phiDinhKy + phiPhatSinh;
        const trangThai =
          daThu > tongPhi
            ? 'Ứng trước'
            : tongPhi <= 0 || daThu === tongPhi
              ? 'Đã thu đủ'
              : daThu > 0
                ? 'Thu một phần'
                : 'Chưa thu';
        const updatedMap = {
          ...sVals,
          tong_phi: String(tongPhi),
          trang_thai: trangThai,
          _id: docId,
          _updatedAt: formatTs(Date.now()),
        };
        nextBaseline[docId] = comparableSnapshot(config, updatedMap);
        if (item.sheetRowIndex !== null) {
          sheetRowUpdates.push({
            rowIndex: item.sheetRowIndex,
            values: buildRowFromMap(config, updatedMap),
          });
        }
      } else if (table === 'accounting_tax') {
        const filingIdPart = item.appDocId?.split('::')[0];
        const existingFiling = filingIdPart
          ? appData.accountingTaxFilings.find((f) => f.docId === filingIdPart)
          : appData.accountingTaxFilings.find(
              (f) =>
                normMst(f.mst) === normMst(sVals.mst || '') &&
                normKey(f.periodKey) === normKey(sVals.periodKey || '')
            );
        const client =
          (existingFiling &&
            appData.accountingClients.find((c) => c.docId === existingFiling.clientId)) ||
          appData.accountingClients.find(
            (c) => normMst(c.mst) === normMst(sVals.mst || '') && Boolean(c.docId)
          );
        if (!client || !client.docId) {
          result.errors.push(`Không tìm thấy khách hàng kế toán cho MST ${sVals.mst}`);
          continue;
        }
        const periodKey = sVals.periodKey || existingFiling?.periodKey || '';
        const groupKey = `${client.docId}::${periodKey}`;
        let group = taxUpdatesByParent.get(groupKey);
        if (!group) {
          const itemsMap = new Map<string, AccountingTaxItem>();
          for (const existingItem of existingFiling?.items || []) {
            itemsMap.set(existingItem.code, { ...existingItem });
          }
          group = {
            client,
            existingFiling,
            periodKey,
            periodType:
              sVals.periodType === 'month' || sVals.periodType === 'year'
                ? sVals.periodType
                : existingFiling?.periodType || 'quarter',
            year: parseMoneyInput(sVals.year || '').value || existingFiling?.year || new Date().getFullYear(),
            periodNumber:
              parseMoneyInput(sVals.periodNumber || '').value || existingFiling?.periodNumber || 1,
            itemsMap,
            syncEntries: [],
          };
          taxUpdatesByParent.set(groupKey, group);
        }

        const code = sVals.item_code || 'VAT';
        const prevItem = group.itemsMap.get(code);
        group.itemsMap.set(code, {
          code,
          label: sVals.item_label || prevItem?.label || code,
          status: parseTaxStatus(sVals.item_status || ''),
          ngay_nop: sVals.item_ngay_nop || '',
          so_tien_thue: parseMoneyInput(sVals.item_so_tien_thue || '').value,
          ghi_chu: sVals.item_ghi_chu || '',
        });
        group.syncEntries.push({
          syncKey: item.syncKey,
          sheetRowIndex: item.sheetRowIndex,
          sheetValues: sVals,
        });
      }
    } catch (err) {
      result.errors.push(
        `${item.label}: ${err instanceof Error ? err.message : 'Lỗi ghi dữ liệu'}`
      );
    }
  }

  // Commit grouped tax filing updates
  for (const group of taxUpdatesByParent.values()) {
    try {
      const savedDocId = await upsertAccountingTaxFilingDoc(
        user,
        {
          client: group.client,
          periodType: group.periodType,
          periodKey: group.periodKey,
          year: group.year,
          periodNumber: group.periodNumber,
          items: Array.from(group.itemsMap.values()),
          auditSummary: `Đồng bộ Google Sheets tờ khai thuế kỳ ${group.periodKey}`,
        },
        group.existingFiling
      );
      if (group.existingFiling?.docId) result.updatedInApp += group.syncEntries.length;
      else result.createdInApp += group.syncEntries.length;

      for (const entry of group.syncEntries) {
        const realKey = `${savedDocId}::${entry.sheetValues.item_code}`;
        const updatedMap = {
          ...entry.sheetValues,
          _id: realKey,
          _updatedAt: formatTs(Date.now()),
        };
        nextBaseline[realKey] = comparableSnapshot(config, updatedMap);
        if (entry.sheetRowIndex !== null) {
          sheetRowUpdates.push({
            rowIndex: entry.sheetRowIndex,
            values: buildRowFromMap(config, updatedMap),
          });
        }
      }
    } catch (err) {
      result.errors.push(
        `Tờ khai ${group.client.mst} (${group.periodKey}): ${
          err instanceof Error ? err.message : 'Lỗi lưu tờ khai'
        }`
      );
    }
  }

  // Prepare App -> Sheet pushes
  for (const item of toSheetItems) {
    const appMap = item.appValues;
    if (!appMap) continue;
    const rowValues = buildRowFromMap(config, appMap);
    if (item.sheetRowIndex !== null) {
      sheetRowUpdates.push({ rowIndex: item.sheetRowIndex, values: rowValues });
      result.updatedInSheet++;
    } else {
      sheetRowAppends.push(rowValues);
      result.appendedToSheet++;
    }
    nextBaseline[item.syncKey] = comparableSnapshot(config, appMap);
  }

  // Commit Google Sheets updates in safe batches
  if (sheetRowUpdates.length > 0) {
    onProgress?.(`Đang cập nhật ${sheetRowUpdates.length} dòng lên Google Sheets...`);
    const CHUNK = 50;
    for (let i = 0; i < sheetRowUpdates.length; i += CHUNK) {
      await batchUpdateSheetRows(
        accessToken,
        linkState.spreadsheetId,
        sheetTitle,
        sheetRowUpdates.slice(i, i + CHUNK)
      );
    }
  }

  if (sheetRowAppends.length > 0) {
    onProgress?.(`Đang thêm ${sheetRowAppends.length} dòng mới lên Google Sheets...`);
    const CHUNK = 100;
    for (let i = 0; i < sheetRowAppends.length; i += CHUNK) {
      await appendSheetRows(
        accessToken,
        linkState.spreadsheetId,
        sheetTitle,
        sheetRowAppends.slice(i, i + CHUNK)
      );
    }
  }

  const nextLinkState: SyncLinkState = {
    ...linkState,
    lastSyncedAtMs: Date.now(),
    baselines: {
      ...linkState.baselines,
      [table]: nextBaseline,
    },
  };
  saveSyncLinkState(nextLinkState);

  // Record 1 consolidated audit log entry
  const moduleMap: Record<SyncTableKey, 'accounting' | 'jobs' | 'suspensions'> = {
    accounting_clients: 'accounting',
    accounting_debt: 'accounting',
    accounting_tax: 'accounting',
    jobs: 'jobs',
    suspensions: 'suspensions',
  };
  try {
    await writeAuditLog(user, {
      action: 'import',
      module: moduleMap[table],
      mst: '',
      ten_cty: config.label,
      summary: `Đồng bộ 2 chiều Google Sheets (${config.label}): +${result.createdInApp} thêm / ${result.updatedInApp} sửa về App, +${result.appendedToSheet} thêm / ${result.updatedInSheet} sửa lên Sheet, bỏ qua ${result.skipped}`,
    });
  } catch {
    // Non-blocking audit log
  }

  return { result, nextLinkState };
}
