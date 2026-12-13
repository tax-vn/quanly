import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cloud,
  DatabaseBackup,
  FileJson,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import {
  AccountingClient,
  AccountingDebt,
  AccountingTaxFiling,
  JobRecord,
  SavedEmailRecord,
  SuspensionRecord,
  ToastItem,
  VirtualMailbox,
} from '../types';
import {
  DRIVE_BACKUP_FOLDER_NAME,
  DriveAuthExpiredError,
  DriveFileItem,
  fetchDriveFileText,
  listDriveBackupFiles,
} from '../utils/googleDriveApi';
import {
  BackupSectionKey,
  parseSystemBackupJson,
  RestoreBackupResult,
  SystemBackupPayload,
} from '../utils/firestoreService';
import { formatBytes } from '../utils/smtpDevApi';

interface DriveRestoreModalProps {
  isOpen: boolean;
  accessToken: string;
  initialFile?: DriveFileItem | null;
  currentData: {
    jobs: JobRecord[];
    suspensions: SuspensionRecord[];
    accountingClients: AccountingClient[];
    accountingTaxFilings: AccountingTaxFiling[];
    accountingDebts: AccountingDebt[];
    virtualMailboxes: VirtualMailbox[];
    savedEmails: SavedEmailRecord[];
  };
  onRestoreBackup: (params: {
    backup: SystemBackupPayload;
    sections: BackupSectionKey[];
    mode: 'merge' | 'overwrite';
    sourceLabel: string;
    onProgress: (label: string) => void;
  }) => Promise<RestoreBackupResult>;
  onTokenExpired: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
  onClose: () => void;
}

const SECTION_META: Array<{
  key: BackupSectionKey;
  label: string;
  description: string;
}> = [
  {
    key: 'jobs',
    label: 'Công việc & Khách hàng',
    description: 'Danh sách hồ sơ xử lý, hạn chót, tiến độ & công nợ hồ sơ',
  },
  {
    key: 'suspensions',
    label: 'Công ty Tạm ngưng',
    description: 'Danh sách theo dõi doanh nghiệp tạm ngưng kinh doanh',
  },
  {
    key: 'accountingClients',
    label: 'Khách hàng Kế toán (Token & Kho TK Web)',
    description: 'Danh bạ DN kế toán, mã/hạn Token CKS, nơi cất, link Drive & các cổng web',
  },
  {
    key: 'accountingTaxFilings',
    label: 'Tiến độ Kê khai Thuế',
    description: 'Bảng trạng thái tờ khai GTGT, TNCN, TNDN, BCTC theo kỳ',
  },
  {
    key: 'accountingDebts',
    label: 'Công nợ Kế toán',
    description: 'Sổ phí dịch vụ định kỳ, đã thu, ứng trước & ảnh hóa đơn Drive',
  },
  {
    key: 'virtualMailboxes',
    label: 'Hòm thư ảo dùng chung',
    description: 'Danh bạ địa chỉ mail ảo SMTP.dev theo MST',
  },
  {
    key: 'savedEmails',
    label: 'Kho thư đã lưu vĩnh viễn',
    description: 'Các email thuế/OTP quan trọng đã lưu trữ lên đám mây',
  },
];

function formatDateTime(iso?: string): string {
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

export const DriveRestoreModal: React.FC<DriveRestoreModalProps> = ({
  isOpen,
  accessToken,
  initialFile,
  currentData,
  onRestoreBackup,
  onTokenExpired,
  onNotify,
  onClose,
}) => {
  const [step, setStep] = useState<'select' | 'preview' | 'done'>('select');
  const [searchAllDrive, setSearchAllDrive] = useState(false);
  const [backupFolderFound, setBackupFolderFound] = useState<boolean>(true);
  const [backupFiles, setBackupFiles] = useState<DriveFileItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [loadingFileId, setLoadingFileId] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const [selectedSourceName, setSelectedSourceName] = useState('');
  const [selectedSourceTime, setSelectedSourceTime] = useState('');
  const [parsedBackup, setParsedBackup] = useState<SystemBackupPayload | null>(null);
  const [selectedSections, setSelectedSections] = useState<Record<BackupSectionKey, boolean>>({
    jobs: true,
    suspensions: true,
    accountingClients: true,
    accountingTaxFilings: true,
    accountingDebts: true,
    virtualMailboxes: true,
    savedEmails: true,
  });
  const [restoreMode, setRestoreMode] = useState<'merge' | 'overwrite'>('merge');
  const [confirmOverwriteChecked, setConfirmOverwriteChecked] = useState(false);

  const [isRestoring, setIsRestoring] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [restoreResult, setRestoreResult] = useState<RestoreBackupResult | null>(null);

  const localInputRef = useRef<HTMLInputElement | null>(null);

  const applyParsedBackup = useCallback(
    (payload: SystemBackupPayload, sourceName: string, modifiedTime?: string) => {
      setParsedBackup(payload);
      setSelectedSourceName(sourceName);
      setSelectedSourceTime(payload.exportedAt || modifiedTime || '');
      setSelectedSections({
        jobs: payload.jobs.length > 0,
        suspensions: payload.suspensions.length > 0,
        accountingClients: payload.accountingClients.length > 0,
        accountingTaxFilings: payload.accountingTaxFilings.length > 0,
        accountingDebts: payload.accountingDebts.length > 0,
        virtualMailboxes: payload.virtualMailboxes.length > 0,
        savedEmails: payload.savedEmails.length > 0,
      });
      setRestoreMode('merge');
      setConfirmOverwriteChecked(false);
      setParseError(null);
      setStep('preview');
    },
    []
  );

  const loadBackupList = useCallback(
    async (includeAll = searchAllDrive) => {
      if (!accessToken) return;
      setLoadingList(true);
      setListError(null);
      try {
        const res = await listDriveBackupFiles(accessToken, {
          includeAllDriveJson: includeAll,
        });
        setBackupFolderFound(Boolean(res.folder));
        setBackupFiles(res.files);
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          onTokenExpired();
          onClose();
          return;
        }
        setListError(
          err instanceof Error ? err.message : 'Không thể tải danh sách bản sao lưu trên Drive.'
        );
      } finally {
        setLoadingList(false);
      }
    },
    [accessToken, searchAllDrive, onTokenExpired, onClose]
  );

  const handleLoadDriveFile = useCallback(
    async (file: DriveFileItem) => {
      setLoadingFileId(file.id);
      setParseError(null);
      try {
        const text = await fetchDriveFileText(accessToken, file.id);
        const payload = parseSystemBackupJson(text);
        applyParsedBackup(payload, file.name, file.modifiedTime);
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          onTokenExpired();
          onClose();
          return;
        }
        const msg =
          err instanceof Error ? err.message : 'Không thể đọc nội dung tệp sao lưu từ Google Drive.';
        setParseError(msg);
        onNotify('Không đọc được tệp sao lưu', 'error', msg);
      } finally {
        setLoadingFileId(null);
      }
    },
    [accessToken, applyParsedBackup, onTokenExpired, onClose, onNotify]
  );

  useEffect(() => {
    if (!isOpen) return;
    setStep('select');
    setParsedBackup(null);
    setRestoreResult(null);
    setParseError(null);
    setListError(null);
    setProgressLabel('');
    setConfirmOverwriteChecked(false);

    if (initialFile) {
      void handleLoadDriveFile(initialFile);
    } else {
      void loadBackupList(false);
      setSearchAllDrive(false);
    }
  }, [isOpen, initialFile]); // eslint-disable-line react-hooks/exhaustive-deps

  const handlePickLocalJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setParseError(null);
    try {
      const text = await file.text();
      const payload = parseSystemBackupJson(text);
      applyParsedBackup(payload, `${file.name} (từ máy tính)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Định dạng file JSON không hợp lệ.';
      setParseError(msg);
      onNotify('Không đọc được tệp JSON sao lưu', 'error', msg);
    }
  };

  const activeSectionsList = useMemo(
    () =>
      SECTION_META.map((s) => s.key).filter((k) => {
        if (!parsedBackup) return false;
        return Boolean(selectedSections[k]) && parsedBackup[k].length > 0;
      }),
    [parsedBackup, selectedSections]
  );

  const totalSelectedRecords = useMemo(() => {
    if (!parsedBackup) return 0;
    return activeSectionsList.reduce((sum, key) => sum + parsedBackup[key].length, 0);
  }, [parsedBackup, activeSectionsList]);

  const needsClientParentWarning = useMemo(() => {
    if (!parsedBackup) return false;
    const restoresChild =
      activeSectionsList.includes('accountingTaxFilings') ||
      activeSectionsList.includes('accountingDebts');
    const restoresClients = activeSectionsList.includes('accountingClients');
    return restoresChild && !restoresClients && parsedBackup.accountingClients.length > 0;
  }, [parsedBackup, activeSectionsList]);

  const handleExecuteRestore = async () => {
    if (!parsedBackup || activeSectionsList.length === 0) return;
    if (restoreMode === 'overwrite' && !confirmOverwriteChecked) return;
    setIsRestoring(true);
    setProgressLabel('Đang chuẩn bị khôi phục dữ liệu lên đám mây...');
    try {
      const res = await onRestoreBackup({
        backup: parsedBackup,
        sections: activeSectionsList,
        mode: restoreMode,
        sourceLabel: selectedSourceName,
        onProgress: (label) => setProgressLabel(label),
      });
      setRestoreResult(res);
      setStep('done');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Đã xảy ra lỗi khi ghi dữ liệu khôi phục.';
      setParseError(msg);
      onNotify('Khôi phục dữ liệu thất bại', 'error', msg);
    } finally {
      setIsRestoring(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/50"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                Khôi phục dữ liệu từ bản sao lưu Google Drive
              </h3>
              <p className="text-xs text-[#64748B] truncate">
                {step === 'select'
                  ? `Chọn tệp backup (.json) trong thư mục "${DRIVE_BACKUP_FOLDER_NAME}" hoặc từ máy tính`
                  : step === 'preview'
                  ? `Kiểm tra số lượng bản ghi & chọn chế độ khôi phục — ${selectedSourceName}`
                  : 'Hoàn tất khôi phục dữ liệu lên hệ thống'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRestoring}
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {parseError && (
            <div className="p-3 bg-[#FFF1F2] border border-[#FECDD3] rounded-lg flex items-start gap-2 text-xs text-[#BE123C]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Lỗi xử lý tệp sao lưu</div>
                <div className="mt-0.5">{parseError}</div>
              </div>
            </div>
          )}

          {/* STEP 1: CHOOSE BACKUP FILE FROM DRIVE OR LOCAL */}
          {step === 'select' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center p-1 bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchAllDrive(false);
                      void loadBackupList(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors ${
                      !searchAllDrive
                        ? 'bg-white text-[#1D4ED8] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Thư mục Sao Lưu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchAllDrive(true);
                      void loadBackupList(true);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors ${
                      searchAllDrive
                        ? 'bg-white text-[#1D4ED8] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Tất cả tệp .json trên Drive</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    ref={localInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handlePickLocalJson}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => localInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Chọn file .json từ máy</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingList}
                    onClick={() => void loadBackupList(searchAllDrive)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                    <span>Tải lại</span>
                  </button>
                </div>
              </div>

              {listError ? (
                <div className="p-4 bg-[#FFF1F2] border border-[#FECDD3] rounded-lg text-xs text-[#BE123C]">
                  {listError}
                </div>
              ) : loadingList ? (
                <div className="py-12 text-center space-y-2 text-xs text-[#64748B]">
                  <Loader2 className="w-6 h-6 text-[#1D4ED8] animate-spin mx-auto" />
                  <p>Đang quét danh sách tệp sao lưu trên Google Drive...</p>
                </div>
              ) : backupFiles.length === 0 ? (
                <div className="py-10 px-6 text-center border border-dashed border-[#CBD5E1] rounded-xl bg-[#F8FAFC] space-y-2">
                  <DatabaseBackup className="w-8 h-8 text-[#94A3B8] mx-auto" />
                  <p className="text-sm font-medium text-[#0F172A]">
                    {!searchAllDrive && !backupFolderFound
                      ? `Chưa tìm thấy thư mục "${DRIVE_BACKUP_FOLDER_NAME}" trên tài khoản Drive này`
                      : 'Chưa có tệp sao lưu (.json) nào được tìm thấy'}
                  </p>
                  <p className="text-xs text-[#64748B] max-w-md mx-auto">
                    Hãy bấm &ldquo;Tất cả tệp .json trên Drive&rdquo; nếu bạn đã di chuyển tệp sao lưu sang thư mục khác, hoặc chọn trực tiếp tệp backup .json từ máy tính.
                  </p>
                </div>
              ) : (
                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                        <th className="py-2.5 px-4">Tên tệp sao lưu</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Thời gian lưu</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Dung lượng</th>
                        <th className="py-2.5 px-4 text-right whitespace-nowrap">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {backupFiles.map((file) => {
                        const isBusy = loadingFileId === file.id;
                        return (
                          <tr key={file.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-4 max-w-[300px]">
                              <div className="flex items-center gap-2 min-w-0">
                                <FileJson className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                                <span
                                  className="font-mono font-medium text-[#0F172A] truncate"
                                  title={file.name}
                                >
                                  {file.name}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                              {formatDateTime(file.modifiedTime)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#475569] whitespace-nowrap">
                              {file.sizeBytes > 0 ? formatBytes(file.sizeBytes) : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                disabled={Boolean(loadingFileId)}
                                onClick={() => void handleLoadDriveFile(file)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md transition-colors disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <>
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    <span>Đang đọc...</span>
                                  </>
                                ) : (
                                  <>
                                    <HardDriveDownload className="w-3.5 h-3.5" />
                                    <span>Chọn &amp; Xem trước</span>
                                  </>
                                )}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* STEP 2: PREVIEW BACKUP CONTENTS & CONFIRM RESTORE */}
          {step === 'preview' && parsedBackup && (
            <>
              <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-mono font-semibold text-[#1D4ED8] truncate">
                    {selectedSourceName}
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Ngày sao lưu: <strong className="text-[#0F172A]">{formatDateTime(selectedSourceTime)}</strong>
                    {parsedBackup.exportedBy ? ` · Người sao lưu: ${parsedBackup.exportedBy}` : ''}
                    {parsedBackup.schemaVersion === 1
                      ? ' · Bản sao lưu v1 (4 nhóm dữ liệu)'
                      : ' · Bản sao lưu đầy đủ (7 nhóm dữ liệu)'}
                  </div>
                </div>
                {!initialFile && (
                  <button
                    type="button"
                    disabled={isRestoring}
                    onClick={() => {
                      setStep('select');
                      setParseError(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#475569] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-md"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Chọn tệp khác</span>
                  </button>
                )}
              </div>

              {/* Section checkboxes table */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-[#0F172A]">
                    Chọn các nhóm dữ liệu cần khôi phục
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={() =>
                        setSelectedSections({
                          jobs: parsedBackup.jobs.length > 0,
                          suspensions: parsedBackup.suspensions.length > 0,
                          accountingClients: parsedBackup.accountingClients.length > 0,
                          accountingTaxFilings: parsedBackup.accountingTaxFilings.length > 0,
                          accountingDebts: parsedBackup.accountingDebts.length > 0,
                          virtualMailboxes: parsedBackup.virtualMailboxes.length > 0,
                          savedEmails: parsedBackup.savedEmails.length > 0,
                        })
                      }
                      className="text-[#1D4ED8] hover:underline font-medium"
                    >
                      Chọn tất cả có dữ liệu
                    </button>
                    <span className="text-[#CBD5E1]">|</span>
                    <button
                      type="button"
                      disabled={isRestoring}
                      onClick={() =>
                        setSelectedSections({
                          jobs: false,
                          suspensions: false,
                          accountingClients: false,
                          accountingTaxFilings: false,
                          accountingDebts: false,
                          virtualMailboxes: false,
                          savedEmails: false,
                        })
                      }
                      className="text-[#64748B] hover:underline"
                    >
                      Bỏ chọn tất cả
                    </button>
                  </div>
                </div>

                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                        <th className="py-2 px-3 w-10 text-center">Chọn</th>
                        <th className="py-2 px-3">Nhóm dữ liệu</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Trong file backup</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Hiện có trên app</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {SECTION_META.map((sec) => {
                        const backupCount = parsedBackup[sec.key].length;
                        const currentCount = currentData[sec.key].length;
                        const disabled = backupCount === 0 || isRestoring;
                        const checked = Boolean(selectedSections[sec.key]) && backupCount > 0;
                        return (
                          <tr
                            key={sec.key}
                            className={
                              backupCount === 0
                                ? 'bg-[#F8FAFC]/60 text-[#94A3B8]'
                                : checked
                                ? 'bg-[#EFF6FF]/40'
                                : 'hover:bg-[#F8FAFC]'
                            }
                          >
                            <td className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                disabled={disabled}
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedSections((prev) => ({
                                    ...prev,
                                    [sec.key]: e.target.checked,
                                  }))
                                }
                                className="accent-[#1D4ED8] cursor-pointer disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-[#0F172A]">{sec.label}</div>
                              <div className="text-[11px] text-[#64748B]">{sec.description}</div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                              <span className={backupCount > 0 ? 'text-[#1D4ED8]' : 'text-[#94A3B8]'}>
                                {backupCount}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#64748B]">
                              {currentCount}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {needsClientParentWarning && (
                <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex items-start gap-2 text-xs text-[#92400E]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                  <div>
                    <strong>Lưu ý:</strong> Bạn đang chọn khôi phục Kê khai Thuế hoặc Công nợ Kế toán nhưng chưa chọn <strong>Khách hàng Kế toán</strong>. Những bản ghi thuộc doanh nghiệp chưa tồn tại trên hệ thống sẽ tự động được bỏ qua trừ khi bạn tích chọn thêm Khách hàng Kế toán.
                  </div>
                </div>
              )}

              {/* Restore Mode Selector */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#0F172A]">
                  Chế độ khôi phục dữ liệu
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label
                    className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                      restoreMode === 'merge'
                        ? 'bg-[#EFF6FF] border-[#1D4ED8]'
                        : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-[#0F172A]">
                      <input
                        type="radio"
                        name="restoreMode"
                        disabled={isRestoring}
                        checked={restoreMode === 'merge'}
                        onChange={() => {
                          setRestoreMode('merge');
                          setConfirmOverwriteChecked(false);
                        }}
                        className="accent-[#1D4ED8]"
                      />
                      <span>Gộp bổ sung (An toàn — khuyến nghị)</span>
                    </div>
                    <p className="mt-1 pl-5 text-[11px] text-[#475569] leading-relaxed">
                      Giữ nguyên toàn bộ dữ liệu đang có, chỉ thêm mới các bản ghi bị thiếu và cập nhật các bản ghi trùng mã từ bản sao lưu.
                    </p>
                  </label>

                  <label
                    className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                      restoreMode === 'overwrite'
                        ? 'bg-[#FFF1F2] border-[#DC2626]'
                        : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-[#BE123C]">
                      <input
                        type="radio"
                        name="restoreMode"
                        disabled={isRestoring}
                        checked={restoreMode === 'overwrite'}
                        onChange={() => setRestoreMode('overwrite')}
                        className="accent-[#DC2626]"
                      />
                      <span>Ghi đè toàn bộ các mục đã chọn</span>
                    </div>
                    <p className="mt-1 pl-5 text-[11px] text-[#9F1239] leading-relaxed">
                      Xóa sạch dữ liệu hiện tại của các nhóm đã tích chọn rồi khôi phục lại đúng nguyên trạng như bản sao lưu.
                    </p>
                  </label>
                </div>

                {restoreMode === 'overwrite' && (
                  <label className="p-3 bg-[#FFF1F2] border border-[#FECDD3] rounded-lg flex items-start gap-2 text-xs text-[#9F1239] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={isRestoring}
                      checked={confirmOverwriteChecked}
                      onChange={(e) => setConfirmOverwriteChecked(e.target.checked)}
                      className="mt-0.5 accent-[#DC2626]"
                    />
                    <span>
                      <ShieldAlert className="w-3.5 h-3.5 inline mr-1 -mt-0.5 text-[#DC2626]" />
                      <strong>Tôi xác nhận muốn xóa dữ liệu cũ</strong> của {activeSectionsList.length} nhóm đã chọn và thay thế hoàn toàn bằng dữ liệu trong tệp sao lưu này.
                    </span>
                  </label>
                )}
              </div>

              {isRestoring && (
                <div className="p-3.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg flex items-center gap-2.5 text-xs text-[#1E3A8A]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8] shrink-0" />
                  <span className="font-medium">{progressLabel || 'Đang khôi phục dữ liệu...'}</span>
                </div>
              )}
            </>
          )}

          {/* STEP 3: RESTORE SUMMARY */}
          {step === 'done' && restoreResult && (
            <div className="py-4 space-y-4">
              <div className="text-center space-y-2">
                <CheckCircle2 className="w-10 h-10 text-[#16A34A] mx-auto" />
                <h4 className="text-base font-semibold text-[#0F172A]">
                  Khôi phục dữ liệu thành công!
                </h4>
                <p className="text-xs text-[#64748B]">
                  Đã đồng bộ{' '}
                  <strong className="font-mono text-[#0F172A]">
                    {restoreResult.totalRestored}
                  </strong>{' '}
                  bản ghi từ tệp <span className="font-mono">{selectedSourceName}</span> lên hệ thống.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                {SECTION_META.map((sec) => {
                  const count = restoreResult.restored[sec.key];
                  if (count === 0) return null;
                  return (
                    <div
                      key={sec.key}
                      className="p-3 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0]"
                    >
                      <div className="text-[11px] text-[#15803D]">{sec.label}</div>
                      <div className="text-base font-bold font-mono tabular-nums text-[#166534] mt-0.5">
                        +{count}
                      </div>
                    </div>
                  );
                })}
              </div>

              {restoreResult.skippedOrphans > 0 && (
                <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg text-xs text-[#92400E]">
                  Đã bỏ qua {restoreResult.skippedOrphans} bản ghi kê khai thuế/công nợ do không tìm thấy doanh nghiệp tương ứng trong Khách hàng Kế toán.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
          {step === 'select' && (
            <>
              <span className="text-[11px] text-[#64748B]">
                Chỉ đọc tệp từ Drive ở bước chọn; dữ liệu chỉ thay đổi sau khi bạn xác nhận ở bước sau.
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg"
              >
                Đóng
              </button>
            </>
          )}

          {step === 'preview' && (
            <>
              <span className="text-xs text-[#475569]">
                Đã chọn{' '}
                <strong className="font-mono text-[#1D4ED8]">{totalSelectedRecords}</strong> bản ghi
                ({activeSectionsList.length} nhóm)
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={
                    isRestoring ||
                    totalSelectedRecords === 0 ||
                    (restoreMode === 'overwrite' && !confirmOverwriteChecked)
                  }
                  onClick={() => void handleExecuteRestore()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 ${
                    restoreMode === 'overwrite'
                      ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                      : 'bg-[#1D4ED8] hover:bg-[#1E40AF]'
                  }`}
                >
                  {isRestoring ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang khôi phục...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        {restoreMode === 'overwrite'
                          ? `Xác nhận ghi đè ${totalSelectedRecords} bản ghi`
                          : `Xác nhận khôi phục ${totalSelectedRecords} bản ghi`}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {step === 'done' && (
            <>
              <span className="text-xs text-[#15803D] font-medium">
                Dữ liệu trên mọi màn hình đã tự động cập nhật theo thời gian thực.
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
              >
                Hoàn tất
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
