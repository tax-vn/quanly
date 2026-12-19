import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Check,
  CheckSquare,
  ChevronRight,
  Cloud,
  CloudUpload,
  Copy,
  DatabaseBackup,
  Download,
  ExternalLink,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  HardDrive,
  Link2,
  LogOut,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AccountingClient,
  AccountingDebt,
  AccountingTaxFiling,
  CompanyDirectoryEntry,
  JobRecord,
  SavedEmailRecord,
  SuspensionRecord,
  ToastItem,
  VirtualMailbox,
} from '../types';
import {
  createDriveFolder,
  downloadDriveFile,
  DRIVE_BACKUP_FOLDER_NAME,
  DRIVE_FOLDER_MIME,
  DriveAuthExpiredError,
  DriveFileCategory,
  DriveFileItem,
  DriveStorageQuota,
  enableAnyoneViewerSharing,
  fetchDriveAbout,
  findOrCreateDriveFolder,
  getDriveFileTypeLabel,
  listDriveFiles,
  renameDriveFile,
  trashDriveFile,
  uploadFileToDrive,
} from '../utils/googleDriveApi';
import {
  BackupSectionKey,
  RestoreBackupResult,
  SystemBackupPayload,
} from '../utils/firestoreService';
import { formatBytes } from '../utils/smtpDevApi';
import { GoogleSignInButton } from './GoogleSignInButton';
import { DriveBatchDownloadModal } from './DriveBatchDownloadModal';
import { DriveRestoreModal } from './DriveRestoreModal';
import { GoogleSheetsPanel } from './GoogleSheetsPanel';
import { GoogleSheetsSyncPanel } from './GoogleSheetsSyncPanel';

interface GoogleDriveViewProps {
  currentUser: User;
  accessToken: string | null;
  userEmail: string;
  driveAccountEmail?: string | null;
  isConnecting: boolean;
  companyDirectory: CompanyDirectoryEntry[];
  jobs: JobRecord[];
  suspensions: SuspensionRecord[];
  accountingClients: AccountingClient[];
  accountingTaxFilings: AccountingTaxFiling[];
  accountingDebts: AccountingDebt[];
  mailboxes: VirtualMailbox[];
  savedEmails: SavedEmailRecord[];
  onConnectDrive: () => Promise<void>;
  onDisconnectDrive: () => Promise<void>;
  onTokenExpired: () => void;
  onRestoreBackup: (params: {
    backup: SystemBackupPayload;
    sections: BackupSectionKey[];
    mode: 'merge' | 'overwrite';
    sourceLabel: string;
    onProgress: (label: string) => void;
  }) => Promise<RestoreBackupResult>;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

interface BreadcrumbItem {
  id: string;
  name: string;
}

const CATEGORY_OPTIONS: Array<{ value: DriveFileCategory; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'folders', label: 'Thư mục' },
  { value: 'pdf', label: 'PDF' },
  { value: 'spreadsheets', label: 'Bảng tính' },
  { value: 'documents', label: 'Tài liệu' },
  { value: 'images', label: 'Hình ảnh' },
];

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderMimeIcon(mimeType: string) {
  if (mimeType === DRIVE_FOLDER_MIME) {
    return <Folder className="w-4 h-4 text-[#D97706] shrink-0" />;
  }
  if (mimeType === 'application/pdf') {
    return <FileText className="w-4 h-4 text-[#DC2626] shrink-0" />;
  }
  if (
    mimeType === 'application/vnd.google-apps.spreadsheet' ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv'
  ) {
    return <FileSpreadsheet className="w-4 h-4 text-[#16A34A] shrink-0" />;
  }
  if (
    mimeType === 'application/vnd.google-apps.document' ||
    mimeType.includes('wordprocessingml') ||
    mimeType === 'application/msword'
  ) {
    return <FileText className="w-4 h-4 text-[#1D4ED8] shrink-0" />;
  }
  if (mimeType.startsWith('image/')) {
    return <FileImage className="w-4 h-4 text-[#7C3AED] shrink-0" />;
  }
  return <File className="w-4 h-4 text-[#64748B] shrink-0" />;
}

export const GoogleDriveView: React.FC<GoogleDriveViewProps> = ({
  currentUser,
  accessToken,
  userEmail,
  driveAccountEmail,
  isConnecting,
  companyDirectory,
  jobs,
  suspensions,
  accountingClients,
  accountingTaxFilings,
  accountingDebts,
  mailboxes,
  savedEmails,
  onConnectDrive,
  onDisconnectDrive,
  onTokenExpired,
  onRestoreBackup,
  onNotify,
}) => {
  // Workspace tab switcher: Google Drive | Google Sheets | Đồng bộ 2 chiều
  const [workspaceTab, setWorkspaceTab] = useState<'drive' | 'sheets' | 'sync'>('drive');

  // Drive browse state
  const [quota, setQuota] = useState<DriveStorageQuota | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'Drive của tôi' },
  ]);
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Search & filter state
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [category, setCategory] = useState<DriveFileCategory>('all');
  const [selectedCompanyMst, setSelectedCompanyMst] = useState('');

  // Selection & action state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Modals (explicit confirmation required for all mutating/destructive operations)
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderCompanyMst, setFolderCompanyMst] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [pendingUploadFiles, setPendingUploadFiles] = useState<File[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [renameTarget, setRenameTarget] = useState<DriveFileItem | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renaming, setRenaming] = useState(false);

  const [trashTargets, setTrashTargets] = useState<DriveFileItem[]>([]);
  const [trashing, setTrashing] = useState(false);

  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreInitialFile, setRestoreInitialFile] = useState<DriveFileItem | null>(null);

  const [shareTarget, setShareTarget] = useState<DriveFileItem | null>(null);
  const [sharingLink, setSharingLink] = useState(false);

  const [batchDownloadTargets, setBatchDownloadTargets] = useState<DriveFileItem[]>([]);
  const [isBatchDownloading, setIsBatchDownloading] = useState(false);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  const handleDriveError = useCallback(
    (err: unknown, fallbackTitle: string) => {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
        onNotify(
          'Phiên kết nối Google Drive đã hết hạn',
          'warning',
          'Vui lòng bấm Kết nối Google Drive để làm mới quyền truy cập.'
        );
        return;
      }
      const msg = err instanceof Error ? err.message : 'Đã xảy ra lỗi khi gọi Google Drive.';
      onNotify(fallbackTitle, 'error', msg);
    },
    [onTokenExpired, onNotify]
  );

  const loadQuota = useCallback(async () => {
    if (!accessToken) return;
    try {
      const info = await fetchDriveAbout(accessToken);
      setQuota(info);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        onTokenExpired();
      }
    }
  }, [accessToken, onTokenExpired]);

  const loadFiles = useCallback(
    async (opts?: { pageToken?: string; append?: boolean }) => {
      if (!accessToken) return;
      const isAppend = Boolean(opts?.append);
      if (isAppend) setLoadingMore(true);
      else {
        setLoadingFiles(true);
        setLoadError(null);
      }

      try {
        const res = await listDriveFiles(accessToken, {
          parentId: currentFolder.id,
          searchQuery: appliedSearch,
          category,
          pageToken: opts?.pageToken,
          pageSize: 50,
        });
        setFiles((prev) => (isAppend ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
        if (!isAppend) setSelectedIds(new Set());
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          onTokenExpired();
          return;
        }
        const msg = err instanceof Error ? err.message : 'Không thể tải danh sách tệp.';
        setLoadError(msg);
      } finally {
        setLoadingFiles(false);
        setLoadingMore(false);
      }
    },
    [accessToken, currentFolder.id, appliedSearch, category, onTokenExpired]
  );

  useEffect(() => {
    // Reset folder navigation & filters whenever switching Drive accounts or signing out
    setBreadcrumbs([{ id: 'root', name: 'Drive của tôi' }]);
    setSearchInput('');
    setAppliedSearch('');
    setSelectedCompanyMst('');
    setSelectedIds(new Set());
    setBatchDownloadTargets([]);
    setIsBatchDownloading(false);
    setLoadError(null);

    if (!accessToken) {
      setFiles([]);
      setQuota(null);
      setNextPageToken(null);
      return;
    }
    void loadQuota();
  }, [accessToken, loadQuota]);

  useEffect(() => {
    if (!accessToken) return;
    void loadFiles();
  }, [accessToken, loadFiles]);

  const handleOpenFolder = (folder: DriveFileItem) => {
    setAppliedSearch('');
    setSearchInput('');
    setSelectedCompanyMst('');
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleBreadcrumbClick = (index: number) => {
    setAppliedSearch('');
    setSearchInput('');
    setSelectedCompanyMst('');
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedSearch(searchInput.trim());
  };

  const handleSelectCompanyFilter = (mst: string) => {
    setSelectedCompanyMst(mst);
    if (!mst) {
      setSearchInput('');
      setAppliedSearch('');
      return;
    }
    setSearchInput(mst);
    setAppliedSearch(mst);
  };

  const copyTextToClipboard = (fileId: string, url: string, toastTitle: string, fileName: string) => {
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedId(fileId);
      onNotify(toastTitle, 'success', fileName);
      window.setTimeout(() => setCopiedId((prev) => (prev === fileId ? null : prev)), 2000);
    });
  };

  const handleCopyLink = (file: DriveFileItem) => {
    if (!file.webViewLink) return;
    if (file.isAnyoneViewer) {
      copyTextToClipboard(
        file.id,
        file.webViewLink,
        'Đã sao chép link chia sẻ (Bất kỳ ai có liên kết · Người xem)',
        file.name
      );
      return;
    }
    setShareTarget(file);
  };

  const handleConfirmShareAndCopy = async () => {
    if (!accessToken || !shareTarget) return;
    setSharingLink(true);
    try {
      const { webViewLink } = await enableAnyoneViewerSharing(
        accessToken,
        shareTarget.id,
        shareTarget.webViewLink
      );
      setFiles((prev) =>
        prev.map((f) =>
          f.id === shareTarget.id
            ? { ...f, isAnyoneViewer: true, shared: true, webViewLink }
            : f
        )
      );
      const targetId = shareTarget.id;
      const targetName = shareTarget.name;
      setShareTarget(null);
      copyTextToClipboard(
        targetId,
        webViewLink,
        'Đã mở quyền "Bất kỳ ai có liên kết · Người xem" & sao chép link',
        targetName
      );
    } catch (err) {
      handleDriveError(err, 'Không thể mở quyền chia sẻ trên Google Drive');
    } finally {
      setSharingLink(false);
    }
  };

  const handleDownload = async (file: DriveFileItem) => {
    if (!accessToken || file.isFolder) return;
    setDownloadingId(file.id);
    try {
      await downloadDriveFile(accessToken, file);
      onNotify('Đã bắt đầu tải xuống từ Google Drive', 'success', file.name);
    } catch (err) {
      handleDriveError(err, 'Không thể tải tệp xuống');
    } finally {
      setDownloadingId(null);
    }
  };

  // Explicit confirmation handlers for mutating / destructive operations
  const handleConfirmCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const created = await createDriveFolder(accessToken, newFolderName.trim(), currentFolder.id);
      setCreateFolderOpen(false);
      setNewFolderName('');
      setFolderCompanyMst('');
      onNotify('Đã tạo thư mục trên Google Drive', 'success', created.name);
      await loadFiles();
    } catch (err) {
      handleDriveError(err, 'Không thể tạo thư mục');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleUploadFilesChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;
    setPendingUploadFiles(picked);
  };

  const handleConfirmUpload = async () => {
    if (!accessToken || pendingUploadFiles.length === 0) return;
    setUploadingFiles(true);
    try {
      for (const file of pendingUploadFiles) {
        await uploadFileToDrive(
          accessToken,
          file,
          file.name,
          file.type || 'application/octet-stream',
          currentFolder.id
        );
      }
      const count = pendingUploadFiles.length;
      setPendingUploadFiles([]);
      onNotify(
        `Đã tải ${count} tệp lên Google Drive`,
        'success',
        `Thư mục: ${currentFolder.name}`
      );
      await Promise.all([loadFiles(), loadQuota()]);
    } catch (err) {
      handleDriveError(err, 'Không thể tải tệp lên Google Drive');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleConfirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !renameTarget || !renameDraft.trim()) return;
    setRenaming(true);
    try {
      const updated = await renameDriveFile(accessToken, renameTarget.id, renameDraft.trim());
      setRenameTarget(null);
      setRenameDraft('');
      onNotify('Đã đổi tên trên Google Drive', 'success', updated.name);
      await loadFiles();
    } catch (err) {
      handleDriveError(err, 'Không thể đổi tên tệp');
    } finally {
      setRenaming(false);
    }
  };

  const handleConfirmTrash = async () => {
    if (!accessToken || trashTargets.length === 0) return;
    setTrashing(true);
    try {
      for (const item of trashTargets) {
        await trashDriveFile(accessToken, item.id);
      }
      const count = trashTargets.length;
      setTrashTargets([]);
      setSelectedIds(new Set());
      onNotify(
        `Đã chuyển ${count} mục vào Thùng rác Google Drive`,
        'info',
        'Bạn vẫn có thể khôi phục lại trong Thùng rác Google Drive trong vòng 30 ngày.'
      );
      await Promise.all([loadFiles(), loadQuota()]);
    } catch (err) {
      handleDriveError(err, 'Không thể chuyển vào Thùng rác');
    } finally {
      setTrashing(false);
    }
  };

  const backupFileName = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `HoSoDoanhNghiep_Backup_${y}-${m}-${d}_${hh}${mm}.json`;
  }, [backupModalOpen]);

  const handleConfirmBackupToDrive = async () => {
    if (!accessToken) return;
    setBackingUp(true);
    try {
      const { folder } = await findOrCreateDriveFolder(
        accessToken,
        DRIVE_BACKUP_FOLDER_NAME,
        'root'
      );

      const payload = {
        app: 'HoSoDoanhNghiep',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        exportedBy: userEmail,
        summary: {
          jobsCount: jobs.length,
          suspensionsCount: suspensions.length,
          accountingClientsCount: accountingClients.length,
          accountingTaxFilingsCount: accountingTaxFilings.length,
          accountingDebtsCount: accountingDebts.length,
          mailboxesCount: mailboxes.length,
          savedEmailsCount: savedEmails.length,
        },
        jobs,
        suspensions,
        accountingClients,
        accountingTaxFilings,
        accountingDebts,
        virtualMailboxes: mailboxes,
        savedEmails,
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      await uploadFileToDrive(
        accessToken,
        blob,
        backupFileName,
        'application/json',
        folder.id
      );

      setBackupModalOpen(false);
      onNotify(
        'Đã sao lưu toàn bộ dữ liệu hệ thống lên Google Drive',
        'success',
        `Tệp ${backupFileName} trong thư mục "${folder.name}"`
      );
      await Promise.all([loadFiles(), loadQuota()]);
    } catch (err) {
      handleDriveError(err, 'Không thể sao lưu lên Google Drive');
    } finally {
      setBackingUp(false);
    }
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = files.length > 0 && files.every((f) => selectedIds.has(f.id));
  const toggleSelectAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(files.map((f) => f.id)));
  };

  const selectedItems = useMemo(
    () => files.filter((f) => selectedIds.has(f.id)),
    [files, selectedIds]
  );

  // --- Unconnected State: Official Google Sign-In / Drive Connect Gate ---
  if (!accessToken) {
    return (
      <div className="max-w-2xl mx-auto bg-white border border-[#E2E8F0] rounded-xl p-7 sm:p-9 space-y-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
            <Cloud className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-[#0F172A]">
              Kết nối tài khoản Google Drive &amp; Google Sheets
            </h2>
            <p className="text-[13px] text-[#475569] leading-relaxed">
              Bạn có thể chọn <strong className="text-[#0F172A]">bất kỳ tài khoản Google nào</strong> (cùng tài khoản đang đăng nhập hoặc một tài khoản riêng của văn phòng) để quản lý hồ sơ, sao lưu dữ liệu và làm việc trực tiếp với bảng tính Google Sheets mà không làm thay đổi phiên đăng nhập hệ thống.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-[#334155]">
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
            <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
              <Folder className="w-3.5 h-3.5 text-[#D97706]" />
              <span>Quản lý hồ sơ theo MST</span>
            </div>
            <p className="text-[#64748B] leading-relaxed">
              Duyệt thư mục, tìm nhanh tài liệu theo mã số thuế và tạo thư mục doanh nghiệp chỉ với một chạm.
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
            <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A34A]" />
              <span>Google Sheets trực tiếp</span>
            </div>
            <p className="text-[#64748B] leading-relaxed">
              Đọc, chỉnh sửa, thêm dòng và xuất danh sách công việc, khách hàng &amp; công nợ sang Google Sheets.
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1">
            <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
              <DatabaseBackup className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span>Sao lưu &amp; Khôi phục an toàn</span>
            </div>
            <p className="text-[#64748B] leading-relaxed">
              Sao lưu đầy đủ dữ liệu hệ thống lên Google Drive và khôi phục lại bất cứ lúc nào.
            </p>
          </div>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-[#E2E8F0]">
          <GoogleSignInButton
            label="Sign in with Google · Chọn tài khoản Drive"
            loadingLabel="Đang mở cửa sổ chọn tài khoản Google..."
            loading={isConnecting}
            onClick={onConnectDrive}
          />
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[#64748B]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
            <span>Tách biệt với tài khoản ứng dụng · Có thể đổi hoặc đăng xuất bất kỳ lúc nào</span>
          </span>
        </div>
      </div>
    );
  }

  const activeDriveEmail = quota?.userEmail || driveAccountEmail || '';
  const isDifferentDriveAccount =
    Boolean(activeDriveEmail) &&
    Boolean(userEmail) &&
    activeDriveEmail.toLowerCase() !== userEmail.toLowerCase();

  return (
    <div className="min-h-[calc(100vh-4rem-12px)] lg:h-[calc(100vh-4rem-12px)] flex flex-col gap-3">
      {/* Hidden File Input */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleUploadFilesChosen}
      />

      {/* Top Storage Quota & Primary Actions Bar */}
      <div className="shrink-0 bg-white border border-[#E2E8F0] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs">
            <div
              className="inline-flex items-center p-0.5 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg"
              role="tablist"
              aria-label="Chọn dịch vụ Google Workspace"
            >
              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'drive'}
                onClick={() => setWorkspaceTab('drive')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  workspaceTab === 'drive'
                    ? 'bg-white text-[#1D4ED8] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span>Google Drive</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'sheets'}
                onClick={() => setWorkspaceTab('sheets')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  workspaceTab === 'sheets'
                    ? 'bg-white text-[#15803D] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Google Sheets</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceTab === 'sync'}
                onClick={() => setWorkspaceTab('sync')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  workspaceTab === 'sync'
                    ? 'bg-white text-[#1D4ED8] shadow-2xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Đồng bộ 2 chiều</span>
              </button>
            </div>
            {activeDriveEmail && (
              <>
                <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                <span className="font-mono text-[#0F172A] font-medium truncate">
                  {activeDriveEmail}
                </span>
                {isDifferentDriveAccount && (
                  <span className="px-1.5 py-0.5 text-[10.5px] font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded">
                    Tài khoản Drive riêng
                  </span>
                )}
              </>
            )}
            {quota && (
              <>
                <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-[#334155]">
                  Đã dùng{' '}
                  <strong className="text-[#0F172A]">{formatBytes(quota.usageBytes)}</strong>
                  {quota.limitBytes > 0
                    ? ` / ${formatBytes(quota.limitBytes)} (${quota.usedPctLabel})`
                    : ' (Không giới hạn)'}
                </span>
              </>
            )}
          </div>

          {quota && quota.limitBytes > 0 && (
            <div className="max-w-md flex items-center gap-2.5">
              <div className="flex-1 h-2 bg-[#F1F5F9] rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    quota.usedPct >= 85
                      ? 'bg-[#DC2626]'
                      : quota.usedPct >= 65
                      ? 'bg-[#D97706]'
                      : 'bg-[#1D4ED8]'
                  }`}
                  style={{ width: `${Math.max(quota.usedPct, 1)}%` }}
                />
              </div>
              {quota.usageInDriveTrashBytes > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-[#64748B] shrink-0">
                  Thùng rác: {formatBytes(quota.usageInDriveTrashBytes)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {workspaceTab === 'drive' && (
            <>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Tải tệp lên</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setNewFolderName('');
                  setFolderCompanyMst('');
                  setCreateFolderOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Tạo thư mục</span>
              </button>

              <button
                type="button"
                onClick={() => setBackupModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-lg transition-colors whitespace-nowrap"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                <span>Sao lưu dữ liệu</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setRestoreInitialFile(null);
                  setRestoreModalOpen(true);
                }}
                title="Khôi phục dữ liệu hệ thống từ tệp backup JSON đã sao lưu trên Google Drive"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#B45309] bg-[#FFFBEB] hover:bg-[#FEF3C7] border border-[#FDE68A] rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Khôi phục từ Drive</span>
              </button>

              <button
                type="button"
                disabled={loadingFiles}
                onClick={() => {
                  void loadFiles();
                  void loadQuota();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
                <span>Làm mới</span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={isConnecting}
            onClick={() => void onConnectDrive()}
            title="Đăng nhập tài khoản Google Drive khác"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>{isConnecting ? 'Đang chuyển...' : 'Đổi tài khoản'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onDisconnectDrive()}
            title="Đăng xuất tài khoản Google Drive hiện tại (không đăng xuất khỏi ứng dụng)"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#BE123C] bg-[#FFF1F2] hover:bg-[#FFE4E6] border border-[#FECDD3] rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Đăng xuất Drive</span>
          </button>
        </div>
      </div>

      {workspaceTab === 'sheets' ? (
        <GoogleSheetsPanel
          accessToken={accessToken}
          jobs={jobs}
          suspensions={suspensions}
          accountingClients={accountingClients}
          accountingTaxFilings={accountingTaxFilings}
          accountingDebts={accountingDebts}
          onTokenExpired={onTokenExpired}
          onReconnect={onConnectDrive}
          onNotify={onNotify}
        />
      ) : workspaceTab === 'sync' ? (
        <GoogleSheetsSyncPanel
          currentUser={currentUser}
          accessToken={accessToken}
          jobs={jobs}
          suspensions={suspensions}
          accountingClients={accountingClients}
          accountingTaxFilings={accountingTaxFilings}
          accountingDebts={accountingDebts}
          onTokenExpired={onTokenExpired}
          onReconnect={onConnectDrive}
          onNotify={onNotify}
        />
      ) : (
      <div className="flex-1 min-h-[380px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Breadcrumb + Search + Filters */}
        <div className="p-4 border-b border-[#E2E8F0] space-y-3 bg-[#F8FAFC]/60">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* Breadcrumb Path */}
            <nav aria-label="Đường dẫn thư mục" className="flex flex-wrap items-center gap-1 text-xs">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />}
                    <button
                      type="button"
                      onClick={() => handleBreadcrumbClick(idx)}
                      className={`px-2 py-1 rounded-md transition-colors max-w-[220px] truncate ${
                        isLast && !appliedSearch
                          ? 'bg-white text-[#0F172A] font-semibold border border-[#E2E8F0]'
                          : 'text-[#475569] hover:text-[#1D4ED8] hover:bg-white font-medium'
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </React.Fragment>
                );
              })}
              {appliedSearch && (
                <>
                  <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#EFF6FF] text-[#1D4ED8] font-medium">
                    <span>Tìm: &ldquo;{appliedSearch}&rdquo;</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput('');
                        setAppliedSearch('');
                        setSelectedCompanyMst('');
                      }}
                      aria-label="Xóa từ khóa tìm kiếm"
                      className="hover:text-[#1E40AF]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                </>
              )}
            </nav>

            {/* Search & Company Quick Filter */}
            <div className="flex flex-wrap items-center gap-2">
              {companyDirectory.length > 0 && (
                <div className="relative">
                  <Building2 className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={selectedCompanyMst}
                    onChange={(e) => handleSelectCompanyFilter(e.target.value)}
                    aria-label="Tìm nhanh theo công ty"
                    className="pl-8 pr-7 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#334155] focus:outline-none focus:border-[#1D4ED8] max-w-[220px]"
                  >
                    <option value="">Tìm theo công ty (MST)...</option>
                    {companyDirectory.map((c) => (
                      <option key={c.mst} value={c.mst}>
                        {c.mst} · {c.ten_cty}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Tìm tên tệp, MST trên Drive..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] w-52 sm:w-60"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap"
                >
                  Tìm
                </button>
              </form>
            </div>
          </div>

          {/* Type Filter Row + Bulk Selection Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {CATEGORY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setCategory(opt.value)}
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                    category === opt.value
                      ? 'bg-[#1D4ED8] text-white font-semibold'
                      : 'bg-white text-[#475569] hover:text-[#0F172A] border border-[#E2E8F0] font-medium'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {selectedItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-[#334155]">
                  Đã chọn <strong className="font-mono tabular-nums">{selectedItems.length}</strong> mục
                </span>
                <button
                  type="button"
                  disabled={isBatchDownloading}
                  onClick={() => setBatchDownloadTargets(selectedItems)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="tabular-nums">Tải xuống ({selectedItems.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrashTargets(selectedItems)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Chuyển vào thùng rác</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Error State */}
        {loadError && (
          <div className="m-4 px-4 py-3 text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadFiles()}
              className="font-semibold underline shrink-0"
            >
              Thử lại
            </button>
          </div>
        )}

        {/* File Table */}
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                <th className="py-2.5 pl-4 pr-2 w-9">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    aria-label={allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                    className="text-[#64748B] hover:text-[#0F172A]"
                  >
                    {allSelected ? (
                      <CheckSquare className="w-4 h-4 text-[#1D4ED8]" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="py-2.5 px-3">Tên tệp / Thư mục</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Loại</th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">Kích thước</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Cập nhật</th>
                <th className="py-2.5 pl-3 pr-4 whitespace-nowrap text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-[13px]">
              {loadingFiles ? (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-xs text-[#64748B]">
                    <div className="w-6 h-6 border-2 border-[#1D4ED8] border-t-transparent rounded-full animate-spin mx-auto mb-2.5" />
                    Đang tải danh sách từ Google Drive...
                  </td>
                </tr>
              ) : files.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 text-center space-y-2">
                    <Folder className="w-8 h-8 text-[#CBD5E1] mx-auto" />
                    <p className="text-xs font-medium text-[#334155]">
                      {appliedSearch
                        ? `Không tìm thấy tệp nào khớp với "${appliedSearch}"`
                        : 'Thư mục này chưa có tệp hoặc thư mục con nào'}
                    </p>
                    <p className="text-[11.5px] text-[#64748B]">
                      Bạn có thể tải tệp từ máy tính lên hoặc tạo thư mục mới cho từng doanh nghiệp.
                    </p>
                  </td>
                </tr>
              ) : (
                files.map((file) => {
                  const isChecked = selectedIds.has(file.id);
                  return (
                    <tr
                      key={file.id}
                      className={`hover:bg-[#F8FAFC] transition-colors ${
                        isChecked ? 'bg-[#EFF6FF]/60' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <button
                          type="button"
                          onClick={() => toggleSelectId(file.id)}
                          aria-label={`Chọn ${file.name}`}
                          className="text-[#64748B] hover:text-[#1D4ED8]"
                        >
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4 text-[#1D4ED8]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>

                      <td className="py-2.5 px-3 max-w-[360px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {renderMimeIcon(file.mimeType)}
                          {file.isFolder ? (
                            <button
                              type="button"
                              onClick={() => handleOpenFolder(file)}
                              className="font-medium text-[#0F172A] hover:text-[#1D4ED8] truncate text-left"
                              title={file.name}
                            >
                              {file.name}
                            </button>
                          ) : (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-[#0F172A] hover:text-[#1D4ED8] truncate"
                              title={file.name}
                            >
                              {file.name}
                            </a>
                          )}
                          {file.isAnyoneViewer && (
                            <span
                              title="Đang chia sẻ: Bất kỳ ai có liên kết · Người xem"
                              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] px-1.5 py-0.5 rounded shrink-0"
                            >
                              <Globe className="w-3 h-3" />
                              <span className="hidden sm:inline">Chia sẻ</span>
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-xs text-[#64748B] whitespace-nowrap">
                        {getDriveFileTypeLabel(file.mimeType)}
                      </td>

                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-[#475569] text-right whitespace-nowrap">
                        {file.isFolder || file.sizeBytes <= 0 ? '—' : formatBytes(file.sizeBytes)}
                      </td>

                      <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                        {formatDateTime(file.modifiedTime)}
                      </td>

                      <td className="py-2.5 pl-3 pr-4">
                        <div className="flex items-center justify-end gap-1">
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Mở trên Google Drive"
                              className="p-1.5 text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}

                          {!file.isFolder &&
                            (file.mimeType === 'application/json' ||
                              file.name.toLowerCase().endsWith('.json')) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRestoreInitialFile(file);
                                  setRestoreModalOpen(true);
                                }}
                                title="Khôi phục dữ liệu từ file backup JSON này"
                                className="p-1.5 text-[#B45309] hover:text-[#92400E] hover:bg-[#FFFBEB] rounded-md transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}

                          {!file.isFolder && (
                            <button
                              type="button"
                              disabled={downloadingId === file.id || isBatchDownloading}
                              onClick={() => void handleDownload(file)}
                              title="Tải xuống máy tính"
                              className="p-1.5 text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors disabled:opacity-50"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleCopyLink(file)}
                            title={
                              file.isAnyoneViewer
                                ? 'Sao chép đường dẫn chia sẻ (Bất kỳ ai có liên kết · Người xem)'
                                : 'Mở chia sẻ (Người xem) & sao chép đường dẫn Drive'
                            }
                            className={`p-1.5 rounded-md transition-colors ${
                              file.isAnyoneViewer
                                ? 'text-[#15803D] hover:bg-[#F0FDF4]'
                                : 'text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF]'
                            }`}
                          >
                            {copiedId === file.id ? (
                              <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setRenameTarget(file);
                              setRenameDraft(file.name);
                            }}
                            title="Đổi tên"
                            className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => setTrashTargets([file])}
                            title="Chuyển vào thùng rác"
                            className="p-1.5 text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {nextPageToken && !loadingFiles && (
          <div className="p-3 border-t border-[#E2E8F0] bg-[#F8FAFC]/60 text-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadFiles({ pageToken: nextPageToken, append: true })}
              className="px-4 py-1.5 text-xs font-medium text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg transition-colors disabled:opacity-60"
            >
              {loadingMore ? 'Đang tải thêm...' : 'Tải thêm tệp trên Google Drive'}
            </button>
          </div>
        )}
      </div>
      )}

      {/* MODAL 1: Create Folder (Explicit Confirmation) */}
      {createFolderOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmCreateFolder}
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-[#1D4ED8]" />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Tạo thư mục mới trên Google Drive
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateFolderOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="text-xs text-[#64748B]">
                Thư mục đích: <strong className="text-[#0F172A]">{currentFolder.name}</strong>
              </div>

              {companyDirectory.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1.5">
                    Chọn nhanh theo công ty trong danh bạ (tùy chọn)
                  </label>
                  <select
                    value={folderCompanyMst}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFolderCompanyMst(val);
                      const found = companyDirectory.find((c) => c.mst === val);
                      if (found) {
                        setNewFolderName(`${found.mst} - ${found.ten_cty}`);
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  >
                    <option value="">-- Tự nhập tên thư mục --</option>
                    {companyDirectory.map((c) => (
                      <option key={c.mst} value={c.mst}>
                        {c.mst} - {c.ten_cty}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Tên thư mục <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="VD: 0312345678 - Công ty TNHH ABC"
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={creatingFolder}
                onClick={() => setCreateFolderOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creatingFolder || !newFolderName.trim()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg"
              >
                {creatingFolder ? 'Đang tạo...' : 'Xác nhận tạo thư mục'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 2: Upload Files Confirmation */}
      {pendingUploadFiles.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CloudUpload className="w-4 h-4 text-[#1D4ED8]" />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Xác nhận tải tệp lên Google Drive
                </h3>
              </div>
              <button
                type="button"
                disabled={uploadingFiles}
                onClick={() => setPendingUploadFiles([])}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-[#475569]">
              <p>
                Bạn sắp tải <strong className="text-[#0F172A]">{pendingUploadFiles.length} tệp</strong> vào thư mục{' '}
                <strong className="text-[#0F172A]">{currentFolder.name}</strong> trên Google Drive:
              </p>
              <ul className="max-h-44 overflow-y-auto divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC]">
                {pendingUploadFiles.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-[#0F172A]">{f.name}</span>
                    <span className="font-mono tabular-nums text-[#64748B] shrink-0">
                      {formatBytes(f.size)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={uploadingFiles}
                onClick={() => setPendingUploadFiles([])}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={uploadingFiles}
                onClick={() => void handleConfirmUpload()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg"
              >
                {uploadingFiles ? 'Đang tải lên...' : 'Xác nhận tải lên'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Rename Confirmation */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmRename}
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#1D4ED8]" />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Xác nhận đổi tên trên Google Drive
                </h3>
              </div>
              <button
                type="button"
                disabled={renaming}
                onClick={() => setRenameTarget(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <p className="text-xs text-[#64748B]">
                Tên hiện tại: <strong className="text-[#0F172A] break-all">{renameTarget.name}</strong>
              </p>
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Tên mới <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={renaming}
                onClick={() => setRenameTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={renaming || !renameDraft.trim() || renameDraft.trim() === renameTarget.name}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg"
              >
                {renaming ? 'Đang lưu...' : 'Xác nhận đổi tên'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 4: Move to Trash Confirmation (Mandatory Destructive Confirmation) */}
      {trashTargets.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Chuyển {trashTargets.length} mục vào Thùng rác Google Drive?
                </h3>
                <p className="text-[11.5px] text-[#64748B]">
                  Thao tác này sẽ thay đổi dữ liệu trên Google Drive của bạn.
                </p>
              </div>
            </div>

            <div className="p-5 space-y-3 text-xs text-[#475569]">
              <ul className="max-h-44 overflow-y-auto divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-lg bg-[#F8FAFC]">
                {trashTargets.map((item) => (
                  <li key={item.id} className="px-3 py-2 flex items-center gap-2">
                    {renderMimeIcon(item.mimeType)}
                    <span className="truncate font-medium text-[#0F172A]">{item.name}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11.5px] text-[#64748B]">
                Các mục bị chuyển vào Thùng rác sẽ tự động xóa vĩnh viễn sau 30 ngày theo chính sách Google Drive.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={trashing}
                onClick={() => setTrashTargets([])}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={trashing}
                onClick={() => void handleConfirmTrash()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{trashing ? 'Đang xử lý...' : 'Xác nhận chuyển vào Thùng rác'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Backup Office Data to Drive Confirmation */}
      {backupModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <DatabaseBackup className="w-4 h-4 text-[#15803D]" />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Sao lưu dữ liệu lên Google Drive
                </h3>
              </div>
              <button
                type="button"
                disabled={backingUp}
                onClick={() => setBackupModalOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-[#475569] leading-relaxed">
              <p>
                Hệ thống sẽ tạo tệp sao lưu đầy đủ (định dạng JSON v2) trong thư mục{' '}
                <strong className="text-[#0F172A]">{DRIVE_BACKUP_FOLDER_NAME}</strong> trên Google Drive của bạn:
              </p>
              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
                <div className="font-mono text-[11.5px] font-semibold text-[#1D4ED8] break-all">
                  {backupFileName}
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11.5px] text-[#334155]">
                  <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-[#E2E8F0]">
                    <span>Công việc &amp; KH</span>
                    <strong className="font-mono tabular-nums">{jobs.length}</strong>
                  </div>
                  <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-[#E2E8F0]">
                    <span>Công ty tạm ngưng</span>
                    <strong className="font-mono tabular-nums">{suspensions.length}</strong>
                  </div>
                  <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-[#E2E8F0]">
                    <span>KH Kế toán &amp; TK Web</span>
                    <strong className="font-mono tabular-nums">{accountingClients.length}</strong>
                  </div>
                  <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-[#E2E8F0]">
                    <span>Tiến độ kê khai thuế</span>
                    <strong className="font-mono tabular-nums">{accountingTaxFilings.length}</strong>
                  </div>
                  <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-[#E2E8F0]">
                    <span>Công nợ kế toán</span>
                    <strong className="font-mono tabular-nums">{accountingDebts.length}</strong>
                  </div>
                  <div className="flex items-center justify-between bg-white px-2 py-1 rounded border border-[#E2E8F0]">
                    <span>Hòm thư &amp; Thư đã lưu</span>
                    <strong className="font-mono tabular-nums">
                      {mailboxes.length + savedEmails.length}
                    </strong>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={backingUp}
                onClick={() => setBackupModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={backingUp}
                onClick={() => void handleConfirmBackupToDrive()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] disabled:opacity-50 rounded-lg"
              >
                {backingUp ? 'Đang sao lưu...' : 'Xác nhận sao lưu lên Drive'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: Share Anyone-with-link (Viewer) & Copy Confirmation */}
      {shareTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#F0FDF4] text-[#15803D] flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    Tạo link chia sẻ mặc định &amp; Sao chép
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Bất kỳ ai có đường liên kết · Người xem (Viewer)
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={sharingLink}
                onClick={() => setShareTarget(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-[#475569] leading-relaxed">
              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center gap-2.5">
                {renderMimeIcon(shareTarget.mimeType)}
                <span className="font-semibold text-[#0F172A] truncate">{shareTarget.name}</span>
              </div>
              <p>
                Mục này hiện đang ở chế độ <strong>Riêng tư</strong>. Bấm xác nhận bên dưới để tự động bật quyền{' '}
                <strong className="text-[#15803D]">
                  Bất kỳ ai có đường liên kết đều có thể xem (Viewer)
                </strong>{' '}
                và sao chép sẵn đường dẫn để gửi cho nhân viên hoặc gắn vào hồ sơ.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={sharingLink}
                onClick={() => setShareTarget(null)}
                className="px-3 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={sharingLink}
                onClick={() => {
                  if (shareTarget.webViewLink) {
                    copyTextToClipboard(
                      shareTarget.id,
                      shareTarget.webViewLink,
                      'Đã sao chép link gốc (giữ nguyên chế độ riêng tư)',
                      shareTarget.name
                    );
                  }
                  setShareTarget(null);
                }}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Chỉ chép link gốc</span>
              </button>
              <button
                type="button"
                disabled={sharingLink}
                onClick={() => void handleConfirmShareAndCopy()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#15803D] hover:bg-[#166534] disabled:opacity-50 rounded-lg"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{sharingLink ? 'Đang mở quyền...' : 'Mở quyền xem & Sao chép'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 7: Batch Download (Sequential Per-File with Recursive Folder Scan) */}
      <DriveBatchDownloadModal
        isOpen={batchDownloadTargets.length > 0}
        accessToken={accessToken}
        selectedItems={batchDownloadTargets}
        onClose={() => setBatchDownloadTargets([])}
        onTokenExpired={onTokenExpired}
        onNotify={onNotify}
        onRunningChange={setIsBatchDownloading}
      />

      {/* MODAL 8: Restore System Data from Google Drive Backup */}
      <DriveRestoreModal
        isOpen={restoreModalOpen}
        accessToken={accessToken}
        initialFile={restoreInitialFile}
        currentData={{
          jobs,
          suspensions,
          accountingClients,
          accountingTaxFilings,
          accountingDebts,
          virtualMailboxes: mailboxes,
          savedEmails,
        }}
        onRestoreBackup={onRestoreBackup}
        onTokenExpired={onTokenExpired}
        onNotify={onNotify}
        onClose={() => {
          setRestoreModalOpen(false);
          setRestoreInitialFile(null);
        }}
      />
    </div>
  );
};
