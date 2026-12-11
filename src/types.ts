export type ViewKey =
  | 'dashboard'
  | 'jobs'
  | 'suspensions'
  | 'suspension_stats'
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

export type AuditModule = 'jobs' | 'suspensions' | 'members' | 'mail';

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
  source: 'jobs' | 'suspensions' | 'both';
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
