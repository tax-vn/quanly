export type ViewKey = 'dashboard' | 'jobs' | 'suspensions' | 'audit' | 'members';

export type JobProgress =
  | 'Chưa bắt đầu'
  | 'Đang xử lý'
  | 'Hoàn thành'
  | 'Đã trả KQ';

export const JOB_PROGRESS_OPTIONS: JobProgress[] = [
  'Chưa bắt đầu',
  'Đang xử lý',
  'Hoàn thành',
  'Đã trả KQ',
];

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
  ghi_chu?: string;
  tien_do?: JobProgress;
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

export type AuditModule = 'jobs' | 'suspensions' | 'members';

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
