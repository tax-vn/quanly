export type ViewKey =
  | 'dashboard'
  | 'jobs'
  | 'suspensions'
  | 'suspension_stats'
  | 'accounting_clients'
  | 'accounting_tax'
  | 'accounting_debt'
  | 'bank_transactions'
  | 'mail'
  | 'drive'
  | 'audit'
  | 'members';

export type JobProgress =
  | 'Chưa bắt đầu'
  | 'Đang xử lý'
  | 'Hoàn thành'
  | 'Đã trả KQ'
  | 'Ghi công nợ';

export const JOB_PROGRESS_OPTIONS: JobProgress[] = [
  'Chưa bắt đầu',
  'Đang xử lý',
  'Hoàn thành',
  'Đã trả KQ',
  'Ghi công nợ',
];

export interface JobDebtInfo {
  isDebt: boolean;
  totalFee: number;
  paidAmount: number;
  remainingDebt: number;
  paidPct: number;
}

export interface JobLinkItem {
  label: string;
  url: string;
}

export interface JobRecord {
  docId?: string;
  mst: string;
  ten_cty: string;
  ten_khach?: string;
  fone?: string;
  nhan_vien?: string;
  loai_hs?: string;
  phi?: number | string;
  ngay_nhan?: string;
  ngay_kt?: string;
  noi_dung?: string;
  link_hs?: string;
  links_hs?: JobLinkItem[];
  ghi_chu?: string;
  tien_do?: JobProgress;
  da_thu?: number;
  ngay_thu?: string;
  ghi_chu_no?: string;
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}

export interface SuspensionRecord {
  docId?: string;
  id?: string;
  box?: string;
  mst: string;
  ten_cty: string;
  khach?: string;
  sdt?: string;
  ngay?: string;
  phi?: number | string;
  ghichu?: string;
  trangthai?: string;
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}

// --- ACCOUNTING SERVICES CHANNEL TYPES ---
export type AccountingClientStatus = 'Đang phục vụ' | 'Tạm dừng' | 'Ngừng dịch vụ';

export const ACCOUNTING_CLIENT_STATUS_OPTIONS: AccountingClientStatus[] = [
  'Đang phục vụ',
  'Tạm dừng',
  'Ngừng dịch vụ',
];

export type AccountingFilingCycle = 'Tháng' | 'Quý';

export type AccountingWebAccountGroup =
  | 'Thuế điện tử'
  | 'Hóa đơn điện tử'
  | 'BHXH'
  | 'Ngân hàng'
  | 'Chữ ký số / Token'
  | 'Khác';

export const ACCOUNTING_WEB_GROUP_OPTIONS: AccountingWebAccountGroup[] = [
  'Thuế điện tử',
  'Hóa đơn điện tử',
  'BHXH',
  'Ngân hàng',
  'Chữ ký số / Token',
  'Khác',
];

export interface AccountingWebAccount {
  id: string;
  nhom: AccountingWebAccountGroup;
  ten_trang: string;
  url: string;
  ten_dang_nhap: string;
  mat_khau: string;
  ma_pin: string;
  ghi_chu: string;
}

export type TokenHolderType = string;

export const TOKEN_HOLDER_OPTIONS: string[] = [
  'Văn phòng giữ',
  'Khách hàng giữ',
  'Khác',
];

export type TokenWarningDays = 30 | 45;
export const TOKEN_WARNING_OPTIONS: TokenWarningDays[] = [30, 45];

export interface AccountingClient {
  docId?: string;
  mst: string;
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
  custom_tax_types: string[];
  ghi_chu: string;
  // Google Drive archive folder/file link for accounting data
  drive_link?: string;
  // USB Token / Digital Signature tracking
  token_code: string;
  token_nha_cung_cap: string;
  token_serial: string;
  token_pin: string;
  token_ngay_cap: string;
  token_ngay_het_han: string;
  token_noi_giu: TokenHolderType;
  token_ghi_chu: string;
  // Web portal credentials
  web_accounts: AccountingWebAccount[];
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}

export type TaxFilingPeriodType = 'month' | 'quarter' | 'year';

export type TaxFilingStatus =
  | 'chua_lam'
  | 'dang_lam'
  | 'cho_ky'
  | 'da_nop'
  | 'khong_phat_sinh';

export interface AccountingTaxItem {
  code: string;
  label: string;
  status: TaxFilingStatus;
  ngay_nop: string;
  so_tien_thue: number;
  ghi_chu: string;
}

export interface AccountingTaxFiling {
  docId?: string;
  clientId: string;
  mst: string;
  ten_cty: string;
  periodType: TaxFilingPeriodType;
  periodKey: string;
  year: number;
  periodNumber: number;
  nhan_vien: string;
  items: AccountingTaxItem[];
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}

export type AccountingDebtStatus = 'Chưa thu' | 'Thu một phần' | 'Đã thu đủ' | 'Ứng trước';

export interface AccountingDebt {
  docId?: string;
  clientId: string;
  mst: string;
  ten_cty: string;
  ten_khach: string;
  sdt: string;
  nhan_vien: string;
  periodType: 'month' | 'quarter';
  periodKey: string;
  periodLabel: string;
  han_thu: string;
  phi_dinh_ky: number;
  phi_phat_sinh: number;
  tong_phi: number;
  da_thu: number;
  ngay_thu: string;
  trang_thai: AccountingDebtStatus;
  ghi_chu: string;
  invoice_link?: string;
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}

export type MemberRole = 'admin' | 'staff';

export interface AllowedMember {
  docId: string;
  email: string;
  displayName: string;
  role: MemberRole;
  addedByUid: string;
  addedByEmail: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export type AuditAction =
  | 'create'
  | 'update'
  | 'progress'
  | 'delete'
  | 'import'
  | 'member_add'
  | 'member_remove';

export type AuditModule =
  | 'jobs'
  | 'suspensions'
  | 'accounting'
  | 'bank'
  | 'members'
  | 'mail';

export interface AuditLogRecord {
  docId: string;
  action: AuditAction;
  module: AuditModule;
  mst: string;
  ten_cty: string;
  summary: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  createdAtMs: number;
}

export interface SmtpDevSettings {
  apiKey: string;
  brevoApiKey?: string;
  brevoProxyUrl?: string;
  defaultDomain: string;
  defaultPassword: string;
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}

export type BgPresetKey = 'slate' | 'white' | 'blue' | 'mint' | 'warm' | 'mist' | 'custom';

export type FontFamilyKey =
  | 'plus_jakarta'
  | 'be_vietnam'
  | 'manrope'
  | 'lexend'
  | 'nunito_sans'
  | 'noto_serif'
  | 'system';

export type FontSizeKey = 'sm' | 'base' | 'lg' | 'xl';

export type LogoDisplayMode = 'icon_and_text' | 'logo_only';

export interface AppearanceSettings {
  bgPreset: BgPresetKey;
  bgColor: string;
  surfaceColor: string;
  sidebarColor: string;
  fontFamily: FontFamilyKey;
  fontSize: FontSizeKey;
  brandName: string;
  brandSubtitle: string;
  logoDisplayMode: LogoDisplayMode;
  brandLogoUrl: string;
  brandIconUrl: string;
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}

export interface VirtualMailbox {
  docId: string;
  address: string;
  prefix: string;
  domain: string;
  accountId: string;
  inboxId: string;
  companyName: string;
  note: string;
  pinned: boolean;
  updatedByEmail?: string;
  updatedByName?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface SmtpAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  downloadUrl?: string;
}

export interface SmtpMessageSummary {
  id: string;
  fromName: string;
  fromAddress: string;
  toAddresses?: string[];
  subject: string;
  intro: string;
  text: string;
  html: string;
  dateIso: string;
  seen: boolean;
  hasAttachments: boolean;
  attachments: SmtpAttachment[];
  size: number;
}

export interface SavedEmailRecord {
  docId: string;
  smtpMessageId: string;
  mailboxAddress: string;
  mst: string;
  companyName: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  receivedAtIso: string;
  textContent: string;
  htmlContent: string;
  otpCodes: string[];
  attachmentNames: string[];
  note: string;
  sizeBytes: number;
  savedByUid: string;
  savedByEmail: string;
  savedByName: string;
  savedAtMs: number;
}

export interface CompanyDirectoryEntry {
  mst: string;
  ten_cty: string;
  ten_khach: string;
  sdt: string;
  source: 'jobs' | 'suspensions' | 'accounting' | 'both';
}

export type DeadlineLevel = 'overdue' | 'soon' | 'normal' | 'done' | 'none';

export interface DeadlineInfo {
  level: DeadlineLevel;
  label: string;
  daysDiff: number | null;
}

export interface DialogButton {
  label: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'success';
  onClick?: () => void;
}

export interface DialogState {
  isOpen: boolean;
  title: string;
  message: string;
  tone?: 'info' | 'warning' | 'danger' | 'success';
  buttons: DialogButton[];
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: 'success' | 'error' | 'warning' | 'info';
}

// --- BANKOPENAPI WEBHOOK & RECONCILIATION TYPES ---
export type BankTransactionStatus = 'pending' | 'matched' | 'ignored';

export type BankAllocationTargetType = 'accounting_debt' | 'job';

export interface BankAllocationItem {
  targetType: BankAllocationTargetType;
  targetId: string;
  mst: string;
  ten_cty: string;
  label: string;
  allocatedAmount: number;
}

export interface NormalizedBankWebhookEvent {
  eventId: string;
  transactionId: string;
  eventType: string;
  amount: number;
  content: string;
  reference: string;
  accountNumber: string;
  transactedAt: string;
  receivedAtIso: string;
  isTest: boolean;
  signatureVerified: boolean;
}

export interface BankTransaction extends NormalizedBankWebhookEvent {
  docId: string;
  detectedMst: string;
  detectedCode: string;
  status: BankTransactionStatus;
  allocations: BankAllocationItem[];
  reconciledNote: string;
  reconciledByUid: string;
  reconciledByEmail: string;
  reconciledByName: string;
  reconciledAtIso: string;
  updatedByEmail?: string;
  updatedByName?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface BankWebhookDeliveryLog {
  atIso: string;
  status: number;
  eventType: string;
  eventId: string;
  amount: number;
  reason: string;
  persistedToKv: boolean;
}

export interface BankWebhookStatusInfo {
  configured: boolean;
  apiKeyConfigured?: boolean;
  kvBound?: boolean;
  runtime?: 'node-server' | 'cloudflare-worker';
  endpointPath: string;
  webhookUrl: string;
  inboxCount: number;
  lastReceivedAtIso: string | null;
  recentLogs?: BankWebhookDeliveryLog[];
}

export interface BankWebhookSettings {
  bridgeUrl: string;
  updatedByEmail?: string;
  updatedByName?: string;
  updatedAtMs?: number;
}



