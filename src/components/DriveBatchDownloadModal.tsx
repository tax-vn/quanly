import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Download,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  Info,
  Loader2,
  Play,
  RotateCcw,
  Square,
  SquareSlash,
  X,
} from 'lucide-react';
import { ToastItem } from '../types';
import {
  downloadDriveFile,
  DRIVE_FOLDER_MIME,
  DriveAuthExpiredError,
  DriveFileItem,
  expandDriveItemsForDownload,
} from '../utils/googleDriveApi';
import { formatBytes } from '../utils/smtpDevApi';

type QueueItemStatus = 'pending' | 'downloading' | 'completed' | 'error' | 'cancelled';
type BatchPhase = 'scanning' | 'ready' | 'running' | 'completed' | 'cancelled';

interface BatchQueueItem {
  id: string;
  file: DriveFileItem;
  folderPath: string;
  included: boolean;
  status: QueueItemStatus;
  errorMessage?: string;
}

interface DriveBatchDownloadModalProps {
  isOpen: boolean;
  accessToken: string | null;
  selectedItems: DriveFileItem[];
  onClose: () => void;
  onTokenExpired: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
  onRunningChange?: (running: boolean) => void;
}

const DOWNLOAD_PACING_MS = 400;

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function renderFileIcon(mimeType: string) {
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

export const DriveBatchDownloadModal: React.FC<DriveBatchDownloadModalProps> = ({
  isOpen,
  accessToken,
  selectedItems,
  onClose,
  onTokenExpired,
  onNotify,
  onRunningChange,
}) => {
  const [phase, setPhase] = useState<BatchPhase>('ready');
  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [scanProgress, setScanProgress] = useState({
    scannedFolders: 0,
    foundFiles: 0,
    currentFolderName: '',
  });
  const [scanError, setScanError] = useState<string | null>(null);
  const [wasTruncated, setWasTruncated] = useState(false);
  const [authExpiredMidRun, setAuthExpiredMidRun] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});

  // Sync running state with parent so per-row download buttons stay disabled
  useEffect(() => {
    onRunningChange?.(isOpen && (phase === 'scanning' || phase === 'running'));
  }, [isOpen, phase, onRunningChange]);

  // Clean up any in-flight abort controller on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Initialize queue (or recursively scan selected folders) when modal opens
  useEffect(() => {
    if (!isOpen) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      return;
    }

    setScanError(null);
    setWasTruncated(false);
    setAuthExpiredMidRun(false);

    const hasFolders = selectedItems.some((item) => item.isFolder);
    if (!hasFolders) {
      const initialQueue: BatchQueueItem[] = selectedItems.map((file) => ({
        id: file.id,
        file,
        folderPath: '',
        included: true,
        status: 'pending',
      }));
      setQueue(initialQueue);
      setPhase('ready');
      return;
    }

    if (!accessToken) {
      setQueue([]);
      setScanError('Phiên kết nối Google Drive chưa sẵn sàng.');
      setPhase('ready');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setPhase('scanning');
    setQueue([]);
    setScanProgress({ scannedFolders: 0, foundFiles: 0, currentFolderName: '' });

    void (async () => {
      try {
        const result = await expandDriveItemsForDownload(accessToken, selectedItems, {
          signal: controller.signal,
          maxFiles: 500,
          maxDepth: 10,
          onProgress: (info) => {
            setScanProgress(info);
          },
        });

        if (controller.signal.aborted) return;

        setWasTruncated(result.truncated);
        setQueue(
          result.files.map((entry) => ({
            id: entry.file.id,
            file: entry.file,
            folderPath: entry.folderPath,
            included: true,
            status: 'pending',
          }))
        );
        setPhase('ready');
      } catch (err) {
        if (isAbortError(err)) return;
        if (err instanceof DriveAuthExpiredError) {
          onTokenExpired();
          onNotify(
            'Phiên kết nối Google Drive đã hết hạn',
            'warning',
            'Vui lòng kết nối lại Google Drive rồi thử tải xuống lại.'
          );
          onClose();
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể quét tệp bên trong thư mục Google Drive.';
        setScanError(msg);
        setPhase('ready');
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    })();
  }, [isOpen, accessToken, selectedItems, onTokenExpired, onNotify, onClose]);

  // Escape key closes modal only when not scanning or running
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phase !== 'running' && phase !== 'scanning') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, phase, onClose]);

  const includedItems = useMemo(
    () => queue.filter((item) => item.included),
    [queue]
  );

  const stats = useMemo(() => {
    let totalBytes = 0;
    let completedBytes = 0;
    let completedCount = 0;
    let errorCount = 0;
    let cancelledCount = 0;
    let pendingCount = 0;
    let downloadingItem: BatchQueueItem | null = null;

    for (const item of includedItems) {
      const size = Math.max(0, item.file.sizeBytes || 0);
      totalBytes += size;
      if (item.status === 'completed') {
        completedCount += 1;
        completedBytes += size;
      } else if (item.status === 'error') {
        errorCount += 1;
      } else if (item.status === 'cancelled') {
        cancelledCount += 1;
      } else if (item.status === 'downloading') {
        downloadingItem = item;
      } else {
        pendingCount += 1;
      }
    }

    const totalCount = includedItems.length;
    const processedCount = completedCount + errorCount;
    const pct =
      totalCount > 0 ? Math.min(100, Math.round((processedCount / totalCount) * 100)) : 0;

    return {
      totalCount,
      totalBytes,
      completedBytes,
      completedCount,
      errorCount,
      cancelledCount,
      pendingCount,
      processedCount,
      pct,
      downloadingItem,
    };
  }, [includedItems]);

  // Auto-scroll currently downloading item into view
  useEffect(() => {
    const activeId = stats.downloadingItem?.id;
    if (!activeId) return;
    const el = rowRefs.current[activeId];
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [stats.downloadingItem?.id]);

  if (!isOpen) return null;

  const allIncluded = queue.length > 0 && queue.every((item) => item.included);

  const toggleIncludeAll = () => {
    if (phase !== 'ready') return;
    setQueue((prev) => prev.map((item) => ({ ...item, included: !allIncluded })));
  };

  const toggleIncludeOne = (id: string) => {
    if (phase !== 'ready') return;
    setQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, included: !item.included } : item))
    );
  };

  const handleCancelScanning = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    onClose();
  };

  const handleStopDownloads = () => {
    abortControllerRef.current?.abort();
  };

  const runBatchDownload = async (mode: 'all' | 'retryErrors' | 'resumeUnfinished') => {
    if (!accessToken) {
      onTokenExpired();
      return;
    }

    const targetIds = new Set<string>();
    for (const item of queue) {
      if (!item.included) continue;
      if (mode === 'all') {
        targetIds.add(item.id);
      } else if (mode === 'retryErrors' && item.status === 'error') {
        targetIds.add(item.id);
      } else if (
        mode === 'resumeUnfinished' &&
        (item.status === 'cancelled' || item.status === 'pending')
      ) {
        targetIds.add(item.id);
      }
    }

    if (targetIds.size === 0) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setAuthExpiredMidRun(false);
    setPhase('running');

    // Reset targeted items back to pending
    setQueue((prev) =>
      prev.map((item) =>
        targetIds.has(item.id)
          ? { ...item, status: 'pending', errorMessage: undefined }
          : item
      )
    );

    const runList = queue.filter((item) => targetIds.has(item.id));
    let succeededThisRun = 0;
    let failedThisRun = 0;
    let stoppedByUser = false;
    let expiredSession = false;

    for (let i = 0; i < runList.length; i++) {
      const current = runList[i];

      if (controller.signal.aborted) {
        stoppedByUser = true;
        break;
      }

      setQueue((prev) =>
        prev.map((item) =>
          item.id === current.id
            ? { ...item, status: 'downloading', errorMessage: undefined }
            : item
        )
      );

      try {
        await downloadDriveFile(accessToken, current.file, {
          signal: controller.signal,
        });
        succeededThisRun += 1;
        setQueue((prev) =>
          prev.map((item) =>
            item.id === current.id ? { ...item, status: 'completed' } : item
          )
        );
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) {
          stoppedByUser = true;
          setQueue((prev) =>
            prev.map((item) =>
              item.id === current.id ? { ...item, status: 'cancelled' } : item
            )
          );
          break;
        }
        if (err instanceof DriveAuthExpiredError) {
          expiredSession = true;
          setAuthExpiredMidRun(true);
          setQueue((prev) =>
            prev.map((item) =>
              item.id === current.id ||
              (targetIds.has(item.id) && item.status === 'pending')
                ? {
                    ...item,
                    status: 'cancelled',
                    errorMessage: 'Phiên Google Drive đã hết hạn',
                  }
                : item
            )
          );
          onTokenExpired();
          onNotify(
            'Phiên kết nối Google Drive đã hết hạn',
            'warning',
            'Hàng đợi đã tạm dừng. Vui lòng kết nối lại Google Drive.'
          );
          break;
        }

        failedThisRun += 1;
        const msg =
          err instanceof Error ? err.message : 'Lỗi kết nối khi tải tệp từ Drive.';
        setQueue((prev) =>
          prev.map((item) =>
            item.id === current.id
              ? { ...item, status: 'error', errorMessage: msg }
              : item
          )
        );
      }

      // Brief pacing delay between consecutive downloads to keep browser download manager responsive
      if (i < runList.length - 1 && !controller.signal.aborted) {
        try {
          await abortableDelay(DOWNLOAD_PACING_MS, controller.signal);
        } catch {
          stoppedByUser = true;
          break;
        }
      }
    }

    // Mark any remaining pending targeted items as cancelled if stopped
    if (stoppedByUser) {
      setQueue((prev) =>
        prev.map((item) =>
          targetIds.has(item.id) &&
          (item.status === 'pending' || item.status === 'downloading')
            ? { ...item, status: 'cancelled' }
            : item
        )
      );
    }

    if (abortControllerRef.current === controller) {
      abortControllerRef.current = null;
    }

    if (expiredSession) {
      setPhase('cancelled');
      return;
    }

    if (stoppedByUser) {
      setPhase('cancelled');
      onNotify(
        'Đã dừng tải xuống hàng loạt',
        'warning',
        `Đã tải xong ${succeededThisRun}/${runList.length} tệp trước khi dừng.`
      );
      return;
    }

    setPhase('completed');
    if (failedThisRun === 0) {
      onNotify(
        `Đã tải xong ${succeededThisRun} tệp từ Google Drive`,
        'success',
        'Các tệp đã được lưu lần lượt vào thư mục Tải xuống trên máy tính.'
      );
    } else {
      onNotify(
        `Hoàn tất tải hàng loạt (${succeededThisRun} thành công, ${failedThisRun} lỗi)`,
        'warning',
        'Bạn có thể bấm "Tải lại các tệp lỗi" để thử tải lại các tệp chưa thành công.'
      );
    }
  };

  const canClose = phase !== 'running' && phase !== 'scanning';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-download-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[88vh] bg-white border border-[#E2E8F0] rounded-xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <Download className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="batch-download-modal-title"
                className="text-sm font-semibold text-[#0F172A] truncate"
              >
                Tải xuống hàng loạt từ Google Drive
              </h3>
              <p className="text-[11.5px] text-[#64748B] truncate">
                Tải lần lượt từng tệp để tối ưu bộ nhớ cho tệp dung lượng lớn
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!canClose}
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* PHASE: SCANNING FOLDERS */}
          {phase === 'scanning' && (
            <div className="py-10 px-4 text-center space-y-3">
              <Loader2 className="w-7 h-7 text-[#1D4ED8] animate-spin mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#0F172A]">
                  Đang quét các tệp bên trong thư mục...
                </p>
                <p className="text-xs text-[#64748B] font-mono tabular-nums">
                  Đã quét {scanProgress.scannedFolders} thư mục · Tìm thấy{' '}
                  <strong className="text-[#0F172A]">{scanProgress.foundFiles}</strong> tệp
                </p>
                {scanProgress.currentFolderName && (
                  <p className="text-[11.5px] text-[#64748B] truncate max-w-md mx-auto">
                    Đang đọc: {scanProgress.currentFolderName}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* SCAN ERROR */}
          {phase !== 'scanning' && scanError && (
            <div className="px-4 py-3 text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{scanError}</span>
            </div>
          )}

          {/* TRUNCATED WARNING (SAFE CAP 500 FILES) */}
          {phase !== 'scanning' && wasTruncated && (
            <div className="px-4 py-2.5 text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Thư mục chứa rất nhiều tệp. Hệ thống giới hạn tối đa{' '}
                <strong className="font-mono">500</strong> tệp trong một đợt để tránh quá
                tải trình duyệt.
              </span>
            </div>
          )}

          {/* AUTH EXPIRED WARNING */}
          {authExpiredMidRun && (
            <div className="px-4 py-2.5 text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Phiên kết nối Google Drive đã hết hạn giữa chừng. Vui lòng đóng hộp thoại,
                kết nối lại Google Drive và tải tiếp các tệp còn lại.
              </span>
            </div>
          )}

          {/* EMPTY STATE (e.g. selected folders have no files) */}
          {phase === 'ready' && !scanError && queue.length === 0 && (
            <div className="py-10 px-4 text-center space-y-2">
              <Folder className="w-8 h-8 text-[#CBD5E1] mx-auto" />
              <p className="text-sm font-medium text-[#0F172A]">
                Không tìm thấy tệp nào để tải trong các mục đã chọn
              </p>
              <p className="text-xs text-[#64748B]">
                Các thư mục bạn vừa chọn hiện đang trống hoặc không chứa tệp có thể tải
                xuống.
              </p>
            </div>
          )}

          {/* SUMMARY & PROGRESS HEADER */}
          {phase !== 'scanning' && queue.length > 0 && (
            <>
              <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 text-[#475569]">
                    <span className="font-semibold text-[#0F172A] font-mono tabular-nums">
                      {phase === 'ready'
                        ? `${stats.totalCount} tệp đã chọn`
                        : `${stats.completedCount} / ${stats.totalCount} tệp hoàn tất`}
                    </span>
                    <span className="text-[#CBD5E1]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums">
                      {phase === 'ready'
                        ? stats.totalBytes > 0
                          ? `Tổng dung lượng: ${formatBytes(stats.totalBytes)}`
                          : 'Tài liệu Google Workspace'
                        : `${stats.pct}%`}
                    </span>
                    {phase !== 'ready' && stats.totalBytes > 0 && (
                      <>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatBytes(stats.completedBytes)} / {formatBytes(stats.totalBytes)}
                        </span>
                      </>
                    )}
                  </div>

                  {phase !== 'ready' && (
                    <div className="flex items-center gap-2.5 text-[11.5px] font-medium font-mono tabular-nums">
                      {stats.completedCount > 0 && (
                        <span className="text-[#16A34A]">
                          Xong: {stats.completedCount}
                        </span>
                      )}
                      {stats.errorCount > 0 && (
                        <span className="text-[#DC2626]">Lỗi: {stats.errorCount}</span>
                      )}
                      {stats.cancelledCount > 0 && (
                        <span className="text-[#D97706]">
                          Đã dừng: {stats.cancelledCount}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {phase !== 'ready' && (
                  <div className="h-2 w-full bg-[#E2E8F0] rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        phase === 'completed' && stats.errorCount === 0
                          ? 'bg-[#16A34A]'
                          : stats.errorCount > 0 && phase !== 'running'
                          ? 'bg-[#D97706]'
                          : 'bg-[#1D4ED8]'
                      }`}
                      style={{
                        width: `${
                          phase === 'running' && stats.pct === 0 ? 4 : stats.pct
                        }%`,
                      }}
                    />
                  </div>
                )}

                {phase === 'running' && stats.downloadingItem && (
                  <div className="flex items-center gap-2 text-[11.5px] text-[#1D4ED8]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">
                      Đang tải: <strong>{stats.downloadingItem.file.name}</strong>
                    </span>
                  </div>
                )}
              </div>

              {/* Browser multi-download tip */}
              {(phase === 'ready' || phase === 'running') && stats.totalCount > 1 && (
                <div className="px-3.5 py-2.5 text-[11.5px] text-[#334155] bg-[#EFF6FF]/70 border border-[#BFDBFE] rounded-lg flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0 mt-0.5" />
                  <span>
                    Nếu trình duyệt hiện thông báo hỏi quyền{' '}
                    <strong className="text-[#0F172A]">
                      &ldquo;Cho phép tải xuống nhiều tệp (Allow multiple downloads)&rdquo;
                    </strong>
                    , bạn hãy bấm <strong>Cho phép</strong> để hệ thống tự động tải đủ toàn
                    bộ danh sách.
                  </span>
                </div>
              )}

              {/* File Queue Header Controls */}
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#334155]">
                  Danh sách tệp trong hàng đợi
                </span>
                {phase === 'ready' && queue.length > 1 && (
                  <button
                    type="button"
                    onClick={toggleIncludeAll}
                    className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] hover:underline whitespace-nowrap"
                  >
                    {allIncluded ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                  </button>
                )}
              </div>

              {/* Scrollable Queue List */}
              <ul className="max-h-72 overflow-y-auto divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-lg bg-white">
                {queue.map((item) => {
                  const isActive = item.status === 'downloading';
                  return (
                    <li
                      key={item.id}
                      ref={(el) => {
                        rowRefs.current[item.id] = el;
                      }}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs transition-colors ${
                        isActive
                          ? 'bg-[#EFF6FF]/75'
                          : !item.included
                          ? 'bg-[#F8FAFC] opacity-55'
                          : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {phase === 'ready' && (
                          <button
                            type="button"
                            onClick={() => toggleIncludeOne(item.id)}
                            aria-label={
                              item.included
                                ? `Bỏ chọn ${item.file.name}`
                                : `Chọn ${item.file.name}`
                            }
                            className="text-[#64748B] hover:text-[#1D4ED8] shrink-0"
                          >
                            {item.included ? (
                              <CheckSquare className="w-4 h-4 text-[#1D4ED8]" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        {renderFileIcon(item.file.mimeType)}
                        <div className="min-w-0 flex-1">
                          <div
                            className="font-medium text-[#0F172A] truncate"
                            title={item.file.name}
                          >
                            {item.file.name}
                          </div>
                          {item.folderPath && (
                            <div
                              className="text-[11px] text-[#64748B] truncate"
                              title={item.folderPath}
                            >
                              {item.folderPath}
                            </div>
                          )}
                          {item.status === 'error' && item.errorMessage && (
                            <div
                              className="text-[11px] text-[#DC2626] truncate mt-0.5"
                              title={item.errorMessage}
                            >
                              {item.errorMessage}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono tabular-nums text-[11.5px] text-[#64748B]">
                          {item.file.sizeBytes > 0 ? formatBytes(item.file.sizeBytes) : '—'}
                        </span>

                        {phase !== 'ready' && item.included && (
                          <span className="w-24 flex items-center justify-end gap-1 text-[11.5px] font-medium whitespace-nowrap">
                            {item.status === 'pending' && (
                              <span className="text-[#64748B]">Đang chờ</span>
                            )}
                            {item.status === 'downloading' && (
                              <span className="inline-flex items-center gap-1 text-[#1D4ED8]">
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                <span>Đang tải...</span>
                              </span>
                            )}
                            {item.status === 'completed' && (
                              <span className="inline-flex items-center gap-1 text-[#16A34A]">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Đã tải xong</span>
                              </span>
                            )}
                            {item.status === 'error' && (
                              <span className="inline-flex items-center gap-1 text-[#DC2626]">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>Lỗi</span>
                              </span>
                            )}
                            {item.status === 'cancelled' && (
                              <span className="inline-flex items-center gap-1 text-[#D97706]">
                                <SquareSlash className="w-3.5 h-3.5 shrink-0" />
                                <span>Đã dừng</span>
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-wrap items-center justify-end gap-2 shrink-0">
          {phase === 'scanning' && (
            <button
              type="button"
              onClick={handleCancelScanning}
              className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Hủy quét
            </button>
          )}

          {phase === 'ready' && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {queue.length === 0 ? 'Đóng' : 'Hủy'}
              </button>
              {queue.length > 0 && (
                <button
                  type="button"
                  disabled={stats.totalCount === 0}
                  onClick={() => void runBatchDownload('all')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Bắt đầu tải xuống ({stats.totalCount} tệp)</span>
                </button>
              )}
            </>
          )}

          {phase === 'running' && (
            <button
              type="button"
              onClick={handleStopDownloads}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5 shrink-0" />
              <span>Dừng tải</span>
            </button>
          )}

          {(phase === 'completed' || phase === 'cancelled') && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Đóng
              </button>

              {!authExpiredMidRun && stats.errorCount > 0 && (
                <button
                  type="button"
                  onClick={() => void runBatchDownload('retryErrors')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#D97706] hover:bg-[#B45309] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Tải lại các tệp lỗi ({stats.errorCount})</span>
                </button>
              )}

              {!authExpiredMidRun &&
                stats.cancelledCount + stats.pendingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void runBatchDownload('resumeUnfinished')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Tiếp tục tải ({stats.cancelledCount + stats.pendingCount} tệp)
                    </span>
                  </button>
                )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
