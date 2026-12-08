export type ViewKey = 'dashboard' | 'jobs' | 'suspensions';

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
}

export interface SuspensionRecord {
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
}

export interface GitHubConfig {
  owner: string;
  repo: string;
  token: string;
  jobsPath: string;
  suspensionsPath: string;
}

export type SyncState = 'idle' | 'missing' | 'syncing' | 'synced' | 'error';

export interface SyncStatusInfo {
  state: SyncState;
  lastSyncedAt?: string;
  message?: string;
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
