import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearDirectoryHandleFromIdb,
  deleteLocalBackupFile,
  downloadLocalBackupFile,
  isDirectoryPickerSupported,
  listLocalBackupFiles,
  loadDirectoryHandleFromIdb,
  loadLocalBackupSettings,
  LOCAL_BACKUP_RETENTION_DAYS,
  pickLocalBackupDirectory,
  pruneExpiredLocalBackups,
  queryDirectoryPermission,
  readLocalBackupFileText,
  requestDirectoryPermission,
  saveLocalBackupSettings,
  writeLocalBackupToFolder,
  type LocalBackupDataSnapshot,
  type LocalBackupFileEntry,
  type LocalBackupPermissionState,
  type LocalBackupSettings,
  type LocalDirectoryHandleLike,
} from '../utils/localBackup';

interface UseLocalBackupOptions {
  enabled: boolean;
  isLoadingData: boolean;
  getSnapshot: () => LocalBackupDataSnapshot;
  onNotify: (title: string, type?: 'success' | 'error' | 'info' | 'warning', detail?: string) => void;
}

export function useLocalBackup({
  enabled,
  isLoadingData,
  getSnapshot,
  onNotify,
}: UseLocalBackupOptions) {
  const [supported] = useState<boolean>(() => isDirectoryPickerSupported());
  const [settings, setSettings] = useState<LocalBackupSettings>(loadLocalBackupSettings);
  const [dirHandle, setDirHandle] = useState<LocalDirectoryHandleLike | null>(null);
  const [permissionState, setPermissionState] = useState<LocalBackupPermissionState>(() =>
    isDirectoryPickerSupported() ? 'none' : 'unsupported'
  );
  const [files, setFiles] = useState<LocalBackupFileEntry[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isPruning, setIsPruning] = useState(false);

  const getSnapshotRef = useRef(getSnapshot);
  getSnapshotRef.current = getSnapshot;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const isBackingUpRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updateSettings = useCallback(
    (updater: Partial<LocalBackupSettings> | ((prev: LocalBackupSettings) => LocalBackupSettings)) => {
      setSettings((prev) => {
        const next =
          typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
        saveLocalBackupSettings(next);
        return next;
      });
    },
    []
  );

  const refreshFiles = useCallback(async (handleOverride?: LocalDirectoryHandleLike | null) => {
    const target = handleOverride !== undefined ? handleOverride : dirHandle;
    if (!target) {
      setFiles([]);
      return [];
    }
    const perm = await queryDirectoryPermission(target);
    setPermissionState(perm);
    if (perm !== 'granted') {
      return [];
    }
    setIsLoadingFiles(true);
    try {
      const list = await listLocalBackupFiles(target, LOCAL_BACKUP_RETENTION_DAYS);
      setFiles(list);
      return list;
    } catch {
      return [];
    } finally {
      setIsLoadingFiles(false);
    }
  }, [dirHandle]);

  // Load saved directory handle from IndexedDB on mount
  useEffect(() => {
    if (!supported) {
      setPermissionState('unsupported');
      return;
    }
    let cancelled = false;
    (async () => {
      const savedHandle = await loadDirectoryHandleFromIdb();
      if (cancelled) return;
      if (!savedHandle) {
        setDirHandle(null);
        setPermissionState('none');
        return;
      }
      setDirHandle(savedHandle);
      const perm = await queryDirectoryPermission(savedHandle);
      if (cancelled) return;
      setPermissionState(perm);
      if (savedHandle.name && savedHandle.name !== settingsRef.current.folderName) {
        updateSettings({ folderName: savedHandle.name });
      }
      if (perm === 'granted') {
        const list = await listLocalBackupFiles(savedHandle, LOCAL_BACKUP_RETENTION_DAYS);
        if (!cancelled) setFiles(list);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supported, updateSettings]);

  const runFolderBackup = useCallback(
    async (
      mode: 'manual' | 'auto',
      handleOverride?: LocalDirectoryHandleLike | null
    ): Promise<boolean> => {
      const target = handleOverride || dirHandle;
      if (!target || isBackingUpRef.current) return false;

      let perm = await queryDirectoryPermission(target);
      if (perm !== 'granted' && mode === 'manual') {
        perm = await requestDirectoryPermission(target);
      }
      setPermissionState(perm);
      if (perm !== 'granted') {
        if (mode === 'manual') {
          onNotifyRef.current(
            'Chưa có quyền ghi vào thư mục sao lưu',
            'warning',
            'Vui lòng bấm "Cấp lại quyền ghi" hoặc chọn lại thư mục lưu trên máy.'
          );
        }
        return false;
      }

      isBackingUpRef.current = true;
      setIsBackingUp(true);
      try {
        const snapshot = getSnapshotRef.current();
        const result = await writeLocalBackupToFolder(
          target,
          snapshot,
          LOCAL_BACKUP_RETENTION_DAYS
        );
        updateSettings((prev) => ({
          ...prev,
          folderName: target.name || prev.folderName,
          lastBackupAt: result.exportedAt,
          lastBackupFileName: result.fileName,
          lastBackupSize: result.size,
          lastPrunedCount: result.prunedFiles.length,
          lastError: null,
        }));

        const updatedList = await listLocalBackupFiles(target, LOCAL_BACKUP_RETENTION_DAYS);
        setFiles(updatedList);

        const prunedNote =
          result.prunedFiles.length > 0
            ? ` · Đã tự xóa ${result.prunedFiles.length} bản cũ quá 1 năm`
            : '';

        if (mode === 'manual') {
          onNotifyRef.current(
            'Đã sao lưu dữ liệu vào thư mục trên máy',
            'success',
            `${target.name}/${result.fileName}${prunedNote}`
          );
        } else if (result.prunedFiles.length > 0) {
          onNotifyRef.current(
            'Tự động sao lưu định kỳ hoàn tất',
            'info',
            `${result.fileName}${prunedNote}`
          );
        }
        return true;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Không thể ghi file sao lưu vào thư mục.';
        updateSettings({ lastError: message });
        if (mode === 'manual') {
          onNotifyRef.current('Sao lưu tại máy thất bại', 'error', message);
        }
        return false;
      } finally {
        isBackingUpRef.current = false;
        setIsBackingUp(false);
      }
    },
    [dirHandle, updateSettings]
  );

  // Automatic scheduled backup while app is open & permission is granted
  useEffect(() => {
    if (!enabled || isLoadingData || !dirHandle || !settings.autoEnabled) return;
    if (permissionState !== 'granted') return;

    const checkAndRunAutoBackup = () => {
      if (isBackingUpRef.current) return;
      const cur = settingsRef.current;
      if (!cur.autoEnabled) return;
      const intervalMs = Math.max(15, cur.intervalMinutes) * 60 * 1000;
      const lastMs = cur.lastBackupAt ? new Date(cur.lastBackupAt).getTime() : 0;
      const isOverdue = !lastMs || Number.isNaN(lastMs) || Date.now() - lastMs >= intervalMs;
      if (isOverdue) {
        void runFolderBackup('auto', dirHandle);
      }
    };

    // Short delay after data loads so all Firestore snapshots settle
    const initialTimer = window.setTimeout(checkAndRunAutoBackup, 4000);
    const intervalId = window.setInterval(checkAndRunAutoBackup, 60_000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAndRunAutoBackup();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, isLoadingData, dirHandle, settings.autoEnabled, settings.intervalMinutes, permissionState, runFolderBackup]);

  const selectFolder = useCallback(async () => {
    try {
      const handle = await pickLocalBackupDirectory();
      setDirHandle(handle);
      setPermissionState('granted');
      updateSettings((prev) => ({
        ...prev,
        folderName: handle.name,
        autoEnabled: true,
        lastError: null,
      }));
      // Immediately create a fresh backup in the newly designated folder & prune > 1 year
      await runFolderBackup('manual', handle);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const message =
        err instanceof Error ? err.message : 'Không thể chọn thư mục sao lưu trên máy.';
      onNotifyRef.current('Không thể chọn thư mục', 'error', message);
    }
  }, [runFolderBackup, updateSettings]);

  const reauthorizeFolder = useCallback(async () => {
    if (!dirHandle) return;
    const perm = await requestDirectoryPermission(dirHandle);
    setPermissionState(perm);
    if (perm === 'granted') {
      await refreshFiles(dirHandle);
      const cur = settingsRef.current;
      const intervalMs = Math.max(15, cur.intervalMinutes) * 60 * 1000;
      const lastMs = cur.lastBackupAt ? new Date(cur.lastBackupAt).getTime() : 0;
      if (cur.autoEnabled && (!lastMs || Date.now() - lastMs >= intervalMs)) {
        await runFolderBackup('manual', dirHandle);
      } else {
        onNotifyRef.current(
          'Đã cấp lại quyền thư mục sao lưu',
          'success',
          `Thư mục "${dirHandle.name}" sẵn sàng tự động sao lưu.`
        );
      }
    } else {
      onNotifyRef.current(
        'Chưa được cấp quyền ghi thư mục',
        'warning',
        'Vui lòng cho phép trình duyệt truy cập thư mục hoặc chọn lại thư mục khác.'
      );
    }
  }, [dirHandle, refreshFiles, runFolderBackup]);

  const clearFolder = useCallback(async () => {
    await clearDirectoryHandleFromIdb();
    setDirHandle(null);
    setFiles([]);
    setPermissionState(supported ? 'none' : 'unsupported');
    updateSettings((prev) => ({
      ...prev,
      folderName: '',
      lastError: null,
    }));
    onNotifyRef.current('Đã ngắt liên kết thư mục sao lưu trên máy', 'info');
  }, [supported, updateSettings]);

  const pruneNow = useCallback(async () => {
    if (!dirHandle) return;
    setIsPruning(true);
    try {
      let perm = await queryDirectoryPermission(dirHandle);
      if (perm !== 'granted') {
        perm = await requestDirectoryPermission(dirHandle);
      }
      setPermissionState(perm);
      if (perm !== 'granted') return;

      const deleted = await pruneExpiredLocalBackups(dirHandle, LOCAL_BACKUP_RETENTION_DAYS);
      updateSettings({ lastPrunedCount: deleted.length });
      await refreshFiles(dirHandle);
      if (deleted.length > 0) {
        onNotifyRef.current(
          `Đã dọn ${deleted.length} file sao lưu cũ quá 1 năm`,
          'success'
        );
      } else {
        onNotifyRef.current(
          'Không có file sao lưu nào quá hạn 1 năm',
          'info',
          'Tất cả bản sao lưu trong thư mục đều nằm trong giới hạn 365 ngày.'
        );
      }
    } finally {
      setIsPruning(false);
    }
  }, [dirHandle, refreshFiles, updateSettings]);

  const downloadManualBackup = useCallback(() => {
    try {
      const snapshot = getSnapshotRef.current();
      const res = downloadLocalBackupFile(snapshot);
      onNotifyRef.current('Đã tải bản sao lưu về máy', 'success', res.fileName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể xuất file sao lưu.';
      onNotifyRef.current('Tải sao lưu thất bại', 'error', msg);
    }
  }, []);

  const downloadExistingFile = useCallback(
    async (fileName: string) => {
      if (!dirHandle) return;
      try {
        const text = await readLocalBackupFileText(dirHandle, fileName);
        const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Không thể đọc file sao lưu.';
        onNotifyRef.current('Không thể tải file', 'error', msg);
      }
    },
    [dirHandle]
  );

  const deleteExistingFile = useCallback(
    async (fileName: string) => {
      if (!dirHandle) return;
      try {
        await deleteLocalBackupFile(dirHandle, fileName);
        await refreshFiles(dirHandle);
        onNotifyRef.current('Đã xóa bản sao lưu', 'info', fileName);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Không thể xóa file.';
        onNotifyRef.current('Xóa file thất bại', 'error', msg);
      }
    },
    [dirHandle, refreshFiles]
  );

  const readBackupFileContent = useCallback(
    async (fileName: string): Promise<string | null> => {
      if (!dirHandle) return null;
      return readLocalBackupFileText(dirHandle, fileName);
    },
    [dirHandle]
  );

  return {
    supported,
    settings,
    dirHandle,
    permissionState,
    files,
    isLoadingFiles,
    isBackingUp,
    isPruning,
    updateSettings,
    selectFolder,
    reauthorizeFolder,
    clearFolder,
    runFolderBackup,
    refreshFiles,
    pruneNow,
    downloadManualBackup,
    downloadExistingFile,
    deleteExistingFile,
    readBackupFileContent,
  };
}
