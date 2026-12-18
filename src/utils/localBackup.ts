import type {
  AccountingClient,
  AccountingDebt,
  AccountingTaxFiling,
  BankTransaction,
  JobRecord,
  SavedEmailRecord,
  SuspensionRecord,
  VirtualMailbox,
} from '../types';

export type LocalBackupPermissionState = 'granted' | 'prompt' | 'denied' | 'none' | 'unsupported';

export interface LocalBackupSettings {
  autoEnabled: boolean;
  intervalMinutes: number;
  retentionDays: number;
  folderName: string;
  lastBackupAt: string | null;
  lastBackupFileName: string | null;
  lastBackupSize: number | null;
  lastPrunedCount: number;
  lastError: string | null;
}

export interface LocalBackupFileEntry {
  name: string;
  size: number;
  timestampMs: number;
  createdAtIso: string;
  isExpired: boolean;
}

export interface LocalBackupDataSnapshot {
  userEmail: string;
  jobs: JobRecord[];
  suspensions: SuspensionRecord[];
  accountingClients: AccountingClient[];
  accountingTaxFilings: AccountingTaxFiling[];
  accountingDebts: AccountingDebt[];
  virtualMailboxes: VirtualMailbox[];
  savedEmails: SavedEmailRecord[];
  bankTransactions: BankTransaction[];
}

export interface LocalBackupRunResult {
  fileName: string;
  size: number;
  exportedAt: string;
  prunedFiles: string[];
}

interface WritableStreamLike {
  write: (data: Blob | string) => Promise<void>;
  close: () => Promise<void>;
}

interface LocalFileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<WritableStreamLike>;
}

export interface LocalDirectoryHandleLike {
  kind: 'directory';
  name: string;
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'prompt' | 'denied'>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<LocalFileHandleLike>;
  removeEntry: (name: string) => Promise<void>;
  values?: () => AsyncIterable<LocalFileHandleLike | LocalDirectoryHandleLike>;
  entries?: () => AsyncIterable<[string, LocalFileHandleLike | LocalDirectoryHandleLike]>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: string;
  }) => Promise<LocalDirectoryHandleLike>;
}

export const LOCAL_BACKUP_RETENTION_DAYS = 365;
export const LOCAL_BACKUP_INTERVAL_OPTIONS = [
  { value: 30, label: 'Mỗi 30 phút' },
  { value: 60, label: 'Mỗi 1 giờ' },
  { value: 240, label: 'Mỗi 4 giờ (khuyên dùng)' },
  { value: 720, label: 'Mỗi 12 giờ' },
  { value: 1440, label: 'Mỗi ngày (24 giờ)' },
] as const;

const SETTINGS_STORAGE_KEY = 'hsdn_local_backup_settings_v1';
const IDB_NAME = 'hsdn_local_backup_db';
const IDB_STORE = 'handles';
const IDB_KEY = 'backup_dir';

const BACKUP_FILE_PREFIX = 'HoSoDoanhNghiep_Backup_';
const BACKUP_FILE_REGEX =
  /^HoSoDoanhNghiep_Backup_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})?\.json$/;

export const DEFAULT_LOCAL_BACKUP_SETTINGS: LocalBackupSettings = {
  autoEnabled: true,
  intervalMinutes: 240,
  retentionDays: LOCAL_BACKUP_RETENTION_DAYS,
  folderName: '',
  lastBackupAt: null,
  lastBackupFileName: null,
  lastBackupSize: null,
  lastPrunedCount: 0,
  lastError: null,
};

export function isDirectoryPickerSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === 'function';
}

export function loadLocalBackupSettings(): LocalBackupSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOCAL_BACKUP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<LocalBackupSettings>;
    const validIntervals = new Set<number>(LOCAL_BACKUP_INTERVAL_OPTIONS.map((o) => o.value));
    const intervalMinutes =
      typeof parsed.intervalMinutes === 'number' && validIntervals.has(parsed.intervalMinutes)
        ? parsed.intervalMinutes
        : DEFAULT_LOCAL_BACKUP_SETTINGS.intervalMinutes;
    return {
      autoEnabled:
        typeof parsed.autoEnabled === 'boolean'
          ? parsed.autoEnabled
          : DEFAULT_LOCAL_BACKUP_SETTINGS.autoEnabled,
      intervalMinutes,
      retentionDays: LOCAL_BACKUP_RETENTION_DAYS,
      folderName: typeof parsed.folderName === 'string' ? parsed.folderName : '',
      lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
      lastBackupFileName:
        typeof parsed.lastBackupFileName === 'string' ? parsed.lastBackupFileName : null,
      lastBackupSize: typeof parsed.lastBackupSize === 'number' ? parsed.lastBackupSize : null,
      lastPrunedCount: typeof parsed.lastPrunedCount === 'number' ? parsed.lastPrunedCount : 0,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
    };
  } catch {
    return { ...DEFAULT_LOCAL_BACKUP_SETTINGS };
  }
}

export function saveLocalBackupSettings(settings: LocalBackupSettings): void {
  try {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        ...settings,
        retentionDays: LOCAL_BACKUP_RETENTION_DAYS,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ IndexedDB.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở kho lưu thư mục cục bộ.'));
  });
}

export async function saveDirectoryHandleToIdb(handle: LocalDirectoryHandleLike): Promise<void> {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(handle, IDB_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Không thể lưu cấu hình thư mục sao lưu.'));
    };
  });
}

export async function loadDirectoryHandleFromIdb(): Promise<LocalDirectoryHandleLike | null> {
  try {
    const db = await openHandleDb();
    return await new Promise<LocalDirectoryHandleLike | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as LocalDirectoryHandleLike | undefined) || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

export async function clearDirectoryHandleFromIdb(): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore cleanup error
  }
}

export async function queryDirectoryPermission(
  handle: LocalDirectoryHandleLike | null
): Promise<LocalBackupPermissionState> {
  if (!isDirectoryPickerSupported()) return 'unsupported';
  if (!handle) return 'none';
  try {
    if (typeof handle.queryPermission === 'function') {
      const state = await handle.queryPermission({ mode: 'readwrite' });
      return state;
    }
    return 'granted';
  } catch {
    return 'prompt';
  }
}

export async function requestDirectoryPermission(
  handle: LocalDirectoryHandleLike
): Promise<LocalBackupPermissionState> {
  try {
    if (typeof handle.requestPermission === 'function') {
      const state = await handle.requestPermission({ mode: 'readwrite' });
      return state;
    }
    return 'granted';
  } catch {
    return 'denied';
  }
}

export async function pickLocalBackupDirectory(): Promise<LocalDirectoryHandleLike> {
  const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker;
  if (typeof picker !== 'function') {
    throw new Error(
      'Trình duyệt hiện tại chưa hỗ trợ chọn thư mục trực tiếp. Vui lòng dùng Chrome/Edge trên máy tính hoặc nút "Tải 1 bản về máy".'
    );
  }
  try {
    const handle = await picker({
      id: 'hoso-local-backup',
      mode: 'readwrite',
    });
    await saveDirectoryHandleToIdb(handle);
    return handle;
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'AbortError') {
        throw err;
      }
      if (err.name === 'SecurityError') {
        throw new Error(
          'Không thể mở hộp thoại chọn thư mục trong khung xem trước. Hãy mở ứng dụng ở tab riêng (ví dụ tên miền web hoặc App đã cài) để chọn thư mục lưu.'
        );
      }
    }
    throw err;
  }
}

export function buildLocalBackupFileName(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${BACKUP_FILE_PREFIX}${y}-${m}-${d}_${hh}${mm}${ss}.json`;
}

export function parseBackupTimestampFromFileName(name: string): number | null {
  const match = BACKUP_FILE_REGEX.exec(name);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const dt = new Date(year, month, day, hour, minute, second);
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function buildLocalBackupPayload(snapshot: LocalBackupDataSnapshot, now: Date = new Date()) {
  const exportedAt = now.toISOString();
  return {
    app: 'HoSoDoanhNghiep',
    schemaVersion: 2,
    exportedAt,
    exportedBy: snapshot.userEmail,
    backupTarget: 'local-folder',
    summary: {
      jobsCount: snapshot.jobs.length,
      suspensionsCount: snapshot.suspensions.length,
      accountingClientsCount: snapshot.accountingClients.length,
      accountingTaxFilingsCount: snapshot.accountingTaxFilings.length,
      accountingDebtsCount: snapshot.accountingDebts.length,
      mailboxesCount: snapshot.virtualMailboxes.length,
      savedEmailsCount: snapshot.savedEmails.length,
      bankTransactionsCount: snapshot.bankTransactions.length,
    },
    jobs: snapshot.jobs,
    suspensions: snapshot.suspensions,
    accountingClients: snapshot.accountingClients,
    accountingTaxFilings: snapshot.accountingTaxFilings,
    accountingDebts: snapshot.accountingDebts,
    virtualMailboxes: snapshot.virtualMailboxes,
    savedEmails: snapshot.savedEmails,
    bankTransactions: snapshot.bankTransactions,
  };
}

export function downloadLocalBackupFile(snapshot: LocalBackupDataSnapshot): {
  fileName: string;
  size: number;
  exportedAt: string;
} {
  const now = new Date();
  const fileName = buildLocalBackupFileName(now);
  const payload = buildLocalBackupPayload(snapshot, now);
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return {
    fileName,
    size: blob.size,
    exportedAt: payload.exportedAt,
  };
}

export async function listLocalBackupFiles(
  handle: LocalDirectoryHandleLike,
  retentionDays: number = LOCAL_BACKUP_RETENTION_DAYS
): Promise<LocalBackupFileEntry[]> {
  const entries: LocalBackupFileEntry[] = [];
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;

  const collect = async (entry: LocalFileHandleLike | LocalDirectoryHandleLike) => {
    if (entry.kind !== 'file') return;
    if (!BACKUP_FILE_REGEX.test(entry.name)) return;
    try {
      const file = await entry.getFile();
      const parsedMs = parseBackupTimestampFromFileName(entry.name);
      const timestampMs = parsedMs ?? file.lastModified;
      entries.push({
        name: entry.name,
        size: file.size,
        timestampMs,
        createdAtIso: new Date(timestampMs).toISOString(),
        isExpired: timestampMs < cutoffMs,
      });
    } catch {
      // Skip unreadable file entries
    }
  };

  if (typeof handle.values === 'function') {
    for await (const entry of handle.values()) {
      await collect(entry);
    }
  } else if (typeof handle.entries === 'function') {
    for await (const [, entry] of handle.entries()) {
      await collect(entry);
    }
  }

  // Newest first for UI display
  entries.sort((a, b) => b.timestampMs - a.timestampMs);
  return entries;
}

export async function pruneExpiredLocalBackups(
  handle: LocalDirectoryHandleLike,
  retentionDays: number = LOCAL_BACKUP_RETENTION_DAYS,
  protectedFileName?: string
): Promise<string[]> {
  const files = await listLocalBackupFiles(handle, retentionDays);
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  // Delete oldest expired files first
  const expiredOldestFirst = files
    .filter((f) => f.timestampMs < cutoffMs && f.name !== protectedFileName)
    .sort((a, b) => a.timestampMs - b.timestampMs);

  const deleted: string[] = [];
  for (const file of expiredOldestFirst) {
    try {
      await handle.removeEntry(file.name);
      deleted.push(file.name);
    } catch {
      // Continue pruning remaining expired backups
    }
  }
  return deleted;
}

export async function writeLocalBackupToFolder(
  handle: LocalDirectoryHandleLike,
  snapshot: LocalBackupDataSnapshot,
  retentionDays: number = LOCAL_BACKUP_RETENTION_DAYS
): Promise<LocalBackupRunResult> {
  const now = new Date();
  const fileName = buildLocalBackupFileName(now);
  const payload = buildLocalBackupPayload(snapshot, now);
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });

  const fileHandle = await handle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (err) {
    try {
      await writable.close();
    } catch {
      // Ignore close error
    }
    throw err;
  }

  // Auto-delete backup files older than 1 year (oldest first)
  const prunedFiles = await pruneExpiredLocalBackups(handle, retentionDays, fileName);

  return {
    fileName,
    size: blob.size,
    exportedAt: payload.exportedAt,
    prunedFiles,
  };
}

export async function readLocalBackupFileText(
  handle: LocalDirectoryHandleLike,
  fileName: string
): Promise<string> {
  const fileHandle = await handle.getFileHandle(fileName);
  const file = await fileHandle.getFile();
  return file.text();
}

export async function deleteLocalBackupFile(
  handle: LocalDirectoryHandleLike,
  fileName: string
): Promise<void> {
  if (!BACKUP_FILE_REGEX.test(fileName)) {
    throw new Error('Chỉ được phép xóa các file sao lưu của ứng dụng.');
  }
  await handle.removeEntry(fileName);
}

export function formatBackupFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatBackupDateTime(isoOrMs: string | number | null | undefined): string {
  if (!isoOrMs) return 'Chưa có';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return 'Chưa có';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}
