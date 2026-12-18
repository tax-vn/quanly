import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import {
  formatBackupDateTime,
  formatBackupFileSize,
  LOCAL_BACKUP_INTERVAL_OPTIONS,
  LOCAL_BACKUP_RETENTION_DAYS,
  type LocalBackupFileEntry,
  type LocalBackupPermissionState,
  type LocalBackupSettings,
} from '../utils/localBackup';

interface LocalBackupModalProps {
  open: boolean;
  onClose: () => void;
  supported: boolean;
  settings: LocalBackupSettings;
  hasFolder: boolean;
  permissionState: LocalBackupPermissionState;
  files: LocalBackupFileEntry[];
  isLoadingFiles: boolean;
  isBackingUp: boolean;
  isPruning: boolean;
  dataCounts: {
    jobs: number;
    suspensions: number;
    accountingClients: number;
    accountingTaxFilings: number;
    accountingDebts: number;
    bankTransactions: number;
  };
  onUpdateSettings: (patch: Partial<LocalBackupSettings>) => void;
  onSelectFolder: () => void;
  onReauthorizeFolder: () => void;
  onClearFolder: () => void;
  onRunBackupNow: () => void;
  onRefreshFiles: () => void;
  onPruneNow: () => void;
  onDownloadManual: () => void;
  onDownloadFile: (fileName: string) => void;
  onDeleteFile: (fileName: string) => void;
  onRestoreFromFile?: (fileName: string) => Promise<void>;
}

function formatAgeLabel(timestampMs: number): string {
  const diffDays = Math.floor((Date.now() - timestampMs) / (24 * 60 * 60 * 1000));
  if (diffDays <= 0) return 'Hôm nay';
  if (diffDays === 1) return 'Hôm qua';
  if (diffDays < 30) return `${diffDays} ngày trước`;
  const months = Math.floor(diffDays / 30);
  if (diffDays < 365) return `${months} tháng trước`;
  return `Quá 1 năm (${diffDays} ngày)`;
}

export const LocalBackupModal: React.FC<LocalBackupModalProps> = ({
  open,
  onClose,
  supported,
  settings,
  hasFolder,
  permissionState,
  files,
  isLoadingFiles,
  isBackingUp,
  isPruning,
  dataCounts,
  onUpdateSettings,
  onSelectFolder,
  onReauthorizeFolder,
  onClearFolder,
  onRunBackupNow,
  onRefreshFiles,
  onPruneNow,
  onDownloadManual,
  onDownloadFile,
  onDeleteFile,
  onRestoreFromFile,
}) => {
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [confirmRestoreName, setConfirmRestoreName] = useState<string | null>(null);
  const [isRestoringFile, setIsRestoringFile] = useState(false);

  const totalSize = useMemo(
    () => files.reduce((sum, f) => sum + f.size, 0),
    [files]
  );

  const expiredCount = useMemo(
    () => files.filter((f) => f.isExpired).length,
    [files]
  );

  const nextBackupLabel = useMemo(() => {
    if (!hasFolder || !settings.autoEnabled || permissionState !== 'granted') return null;
    if (!settings.lastBackupAt) return 'Sẽ tự sao lưu ngay';
    const lastMs = new Date(settings.lastBackupAt).getTime();
    if (Number.isNaN(lastMs)) return 'Sẽ tự sao lưu ngay';
    const nextMs = lastMs + settings.intervalMinutes * 60 * 1000;
    if (nextMs <= Date.now()) return 'Sắp chạy tự động';
    return formatBackupDateTime(nextMs);
  }, [hasFolder, settings.autoEnabled, settings.lastBackupAt, settings.intervalMinutes, permissionState]);

  if (!open) return null;

  const totalRecords =
    dataCounts.jobs +
    dataCounts.suspensions +
    dataCounts.accountingClients +
    dataCounts.accountingTaxFilings +
    dataCounts.accountingDebts +
    dataCounts.bankTransactions;

  const handleConfirmRestore = async (fileName: string) => {
    if (!onRestoreFromFile) return;
    setIsRestoringFile(true);
    try {
      await onRestoreFromFile(fileName);
      setConfirmRestoreName(null);
    } finally {
      setIsRestoringFile(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#0F172A]/50"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3 shrink-0 bg-[#F8FAFC]">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] flex items-center justify-center shrink-0 mt-0.5">
              <HardDrive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Sao lưu tự động tại máy tính
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Tự động lưu định kỳ vào thư mục chỉ định · Giới hạn {LOCAL_BACKUP_RETENTION_DAYS} ngày (1 năm) tự xóa file cũ nhất.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại sao lưu"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60 rounded-lg transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          {/* 1. Designated Folder Section */}
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                <span className="text-xs font-semibold text-[#0F172A]">
                  Thư mục lưu trữ chỉ định trên máy
                </span>
              </div>
              {hasFolder && permissionState === 'granted' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đang kết nối
                </span>
              )}
              {hasFolder && (permissionState === 'prompt' || permissionState === 'denied') && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309]">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Cần cấp lại quyền ghi
                </span>
              )}
            </div>

            {!supported ? (
              <div className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 text-xs text-[#92400E]">
                Trình duyệt hiện tại chưa hỗ trợ tự ghi vào thư mục trên máy. Hãy dùng <strong>Chrome</strong> hoặc <strong>Edge</strong> trên máy tính (hoặc bản App Web đã cài) để bật sao lưu tự động vào thư mục. Bạn vẫn có thể dùng nút <strong>Tải 1 bản về máy</strong> bên dưới.
              </div>
            ) : !hasFolder ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-dashed border-[#CBD5E1] rounded-lg px-3.5 py-3">
                <div className="text-xs text-[#475569]">
                  Chưa chọn thư mục. Chọn một thư mục cố định trên máy (hoặc thư mục đồng bộ NAS/OneDrive) để ứng dụng tự lưu trữ định kỳ.
                </div>
                <button
                  type="button"
                  onClick={onSelectFolder}
                  disabled={isBackingUp}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Chọn thư mục lưu...</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#E2E8F0] rounded-lg px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#0F172A] truncate">
                      {settings.folderName || 'Thư mục đã chọn'}
                    </div>
                    <div className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                      Lần lưu gần nhất:{' '}
                      <span className="font-medium text-[#334155]">
                        {formatBackupDateTime(settings.lastBackupAt)}
                      </span>
                      {settings.lastBackupSize ? ` (${formatBackupFileSize(settings.lastBackupSize)})` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {(permissionState === 'prompt' || permissionState === 'denied') && (
                      <button
                        type="button"
                        onClick={onReauthorizeFolder}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#D97706] hover:bg-[#B45309] rounded-lg transition-colors"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Cấp lại quyền ghi</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onSelectFolder}
                      disabled={isBackingUp}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:text-[#1D4ED8] bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] rounded-lg transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Đổi thư mục</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearFolder}
                      title="Ngắt liên kết thư mục này"
                      className="p-1.5 text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-lg transition-colors"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {(permissionState === 'prompt' || permissionState === 'denied') && (
                  <div className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-[11px] text-[#92400E]">
                    Sau khi mở lại trình duyệt, cần bấm <strong>Cấp lại quyền ghi</strong> một lần để ứng dụng tiếp tục tự động lưu vào thư mục <strong>{settings.folderName}</strong>.
                  </div>
                )}

                {settings.lastError && (
                  <div className="rounded-lg bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-[11px] text-[#B91C1C]">
                    Lỗi gần nhất: {settings.lastError}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. Auto Schedule & 1-Year Retention */}
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#0F766E] shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-[#0F172A]">
                    Tự động sao lưu thường xuyên
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Tự tạo bản sao lưu mới theo chu kỳ khi ứng dụng đang mở
                  </div>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={settings.autoEnabled}
                  onChange={(e) => onUpdateSettings({ autoEnabled: e.target.checked })}
                  className="w-4 h-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                <span className="text-xs font-semibold text-[#0F172A]">
                  {settings.autoEnabled ? 'Đang bật' : 'Đang tắt'}
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-[#475569] mb-1">
                  Tần suất tự sao lưu
                </label>
                <select
                  value={settings.intervalMinutes}
                  onChange={(e) =>
                    onUpdateSettings({ intervalMinutes: Number(e.target.value) })
                  }
                  disabled={!settings.autoEnabled}
                  className="w-full px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D4ED8] disabled:bg-[#F1F5F9] disabled:text-[#94A3B8]"
                >
                  {LOCAL_BACKUP_INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="text-[11px] font-medium text-[#475569] mb-1">
                  Giới hạn lưu trữ tự động
                </div>
                <div className="px-3 py-2 text-xs font-semibold text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] rounded-lg tabular-nums">
                  Tối đa 1 năm ({LOCAL_BACKUP_RETENTION_DAYS} ngày) · Tự xóa file cũ nhất
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#64748B] border-t border-[#F1F5F9]">
              <span>
                Dữ liệu hiện tại:{' '}
                <strong className="text-[#0F172A] tabular-nums">{totalRecords}</strong> bản ghi
                (Hồ sơ, Tạm ngưng, KH Kế toán, Tờ khai, Công nợ, Ngân hàng).
              </span>
              {nextBackupLabel && (
                <span className="text-[#0F766E] font-medium tabular-nums">
                  Lần kế tiếp: {nextBackupLabel}
                </span>
              )}
            </div>
          </div>

          {/* 3. Primary Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {supported && hasFolder && (
              <button
                type="button"
                onClick={onRunBackupNow}
                disabled={isBackingUp}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors disabled:opacity-50"
              >
                {isBackingUp ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <HardDrive className="w-3.5 h-3.5" />
                )}
                <span>{isBackingUp ? 'Đang sao lưu...' : 'Sao lưu ngay vào thư mục'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onDownloadManual}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F172A] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#1D4ED8]" />
              <span>Tải 1 bản về máy ngay</span>
            </button>

            {supported && hasFolder && permissionState === 'granted' && (
              <button
                type="button"
                onClick={onPruneNow}
                disabled={isPruning}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#475569] hover:text-[#DC2626] bg-white hover:bg-[#FEF2F2] border border-[#E2E8F0] rounded-lg transition-colors ml-auto disabled:opacity-50"
              >
                {isPruning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>
                  Dọn file quá 1 năm{expiredCount > 0 ? ` (${expiredCount})` : ''}
                </span>
              </button>
            )}
          </div>

          {/* 4. Backup Files Inside Designated Folder */}
          {supported && hasFolder && permissionState === 'granted' && (
            <div className="rounded-xl border border-[#E2E8F0] overflow-hidden">
              <div className="px-3.5 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#0F172A] tabular-nums">
                  Các bản sao lưu trong thư mục ({files.length} file · {formatBackupFileSize(totalSize)})
                </div>
                <button
                  type="button"
                  onClick={onRefreshFiles}
                  disabled={isLoadingFiles}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#1D4ED8] transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingFiles ? 'animate-spin' : ''}`} />
                  <span>Làm mới</span>
                </button>
              </div>

              {files.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#64748B]">
                  Chưa có file sao lưu nào trong thư mục này. Bấm <strong>Sao lưu ngay vào thư mục</strong> để tạo bản đầu tiên.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-[#F1F5F9]">
                  {files.map((file) => {
                    const isDeletingThis = confirmDeleteName === file.name;
                    const isRestoringThis = confirmRestoreName === file.name;
                    return (
                      <div
                        key={file.name}
                        className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-[#F8FAFC] transition-colors"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-mono font-medium text-[#0F172A] truncate">
                            {file.name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#64748B] tabular-nums">
                            <span>{formatBackupDateTime(file.timestampMs)}</span>
                            <span>·</span>
                            <span>{formatBackupFileSize(file.size)}</span>
                            <span>·</span>
                            <span
                              className={
                                file.isExpired
                                  ? 'text-[#DC2626] font-semibold'
                                  : 'text-[#0F766E]'
                              }
                            >
                              {formatAgeLabel(file.timestampMs)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isDeletingThis ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteName(null);
                                  onDeleteFile(file.name);
                                }}
                                className="px-2 py-1 text-[11px] font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md"
                              >
                                Xác nhận xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteName(null)}
                                className="px-2 py-1 text-[11px] font-medium text-[#475569] bg-[#F1F5F9] rounded-md"
                              >
                                Hủy
                              </button>
                            </>
                          ) : isRestoringThis ? (
                            <>
                              <button
                                type="button"
                                disabled={isRestoringFile}
                                onClick={() => void handleConfirmRestore(file.name)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md disabled:opacity-50"
                              >
                                {isRestoringFile && <Loader2 className="w-3 h-3 animate-spin" />}
                                <span>Xác nhận khôi phục</span>
                              </button>
                              <button
                                type="button"
                                disabled={isRestoringFile}
                                onClick={() => setConfirmRestoreName(null)}
                                className="px-2 py-1 text-[11px] font-medium text-[#475569] bg-[#F1F5F9] rounded-md"
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <>
                              {onRestoreFromFile && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteName(null);
                                    setConfirmRestoreName(file.name);
                                  }}
                                  title="Khôi phục dữ liệu từ bản sao lưu này"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Khôi phục</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onDownloadFile(file.name)}
                                title="Tải bản sao về máy"
                                className="p-1.5 text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmRestoreName(null);
                                  setConfirmDeleteName(file.name);
                                }}
                                title="Xóa file sao lưu này"
                                className="p-1.5 text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer note */}
        <div className="px-5 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2 text-[11px] text-[#64748B] shrink-0">
          <span>
            Chỉ tự động quản lý và xóa file dạng <code className="font-mono text-[#334155]">HoSoDoanhNghiep_Backup_*.json</code> quá 365 ngày.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-semibold text-[#334155] hover:text-[#0F172A] bg-white border border-[#CBD5E1] rounded-lg shrink-0"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
