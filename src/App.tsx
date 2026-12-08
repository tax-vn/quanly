import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, Plus, RefreshCw } from 'lucide-react';
import {
  CompanyDirectoryEntry,
  DialogState,
  GitHubConfig,
  JobProgress,
  JobRecord,
  SuspensionRecord,
  SyncStatusInfo,
  ToastItem,
  ViewKey,
} from './types';
import {
  clearGitHubConfig,
  DEFAULT_GITHUB_CONFIG,
  fetchGitHubJsonFile,
  isConfigValid,
  loadLocalJobs,
  loadLocalSuspensions,
  loadSavedGitHubConfig,
  pushGitHubJsonFile,
  saveGitHubConfig,
  saveLocalJobs,
  saveLocalSuspensions,
} from './utils/githubSync';
import { getDeadlineInfo } from './utils/formatters';
import { Sidebar } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { DeadlineFilterValue, JobsView } from './components/JobsView';
import { SuspensionsView } from './components/SuspensionsView';
import { JobModal } from './components/JobModal';
import { SuspensionModal } from './components/SuspensionModal';
import { GitHubConfigModal } from './components/GitHubConfigModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ToastContainer } from './components/ToastContainer';

export default function App() {
  const [activeView, setActiveView] = useState<ViewKey>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [config, setConfig] = useState<GitHubConfig>(() => loadSavedGitHubConfig());
  const [jobs, setJobs] = useState<JobRecord[]>(() => loadLocalJobs());
  const [suspensions, setSuspensions] = useState<SuspensionRecord[]>(() =>
    loadLocalSuspensions()
  );

  const jobsShaRef = useRef<string | null>(null);
  const suspensionsShaRef = useRef<string | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatusInfo>(() => ({
    state: isConfigValid(loadSavedGitHubConfig()) ? 'idle' : 'missing',
  }));
  const [isLoadingData, setIsLoadingData] = useState(false);

  // Navigation preset filter when clicking "Cảnh báo hạn trả KQ" on Dashboard
  const [pendingJobDeadlineFilter, setPendingJobDeadlineFilter] =
    useState<DeadlineFilterValue>('all');

  // Modals
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [editingJobIndex, setEditingJobIndex] = useState<number | null>(null);

  const [suspensionModalOpen, setSuspensionModalOpen] = useState(false);
  const [editingSuspensionIndex, setEditingSuspensionIndex] = useState<number | null>(
    null
  );

  const [configModalOpen, setConfigModalOpen] = useState(false);

  const [dialog, setDialog] = useState<DialogState>({
    isOpen: false,
    title: '',
    message: '',
    tone: 'info',
    buttons: [],
  });

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const isConfigured = isConfigValid(config);

  const pushToast = useCallback(
    (title: string, tone: ToastItem['tone'] = 'info', description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const closeDialog = useCallback(() => {
    setDialog((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const nowTimeLabel = () =>
    new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    });

  // Push single dataset to GitHub
  const syncJobsToCloud = useCallback(
    async (
      nextJobs: JobRecord[],
      commitMessage: string,
      activeConfig: GitHubConfig = config,
      onReloadRequested?: () => void
    ) => {
      saveLocalJobs(nextJobs);
      if (!isConfigValid(activeConfig)) return;

      setSyncStatus((prev) => ({ ...prev, state: 'syncing' }));
      const res = await pushGitHubJsonFile(
        activeConfig,
        activeConfig.jobsPath,
        nextJobs,
        jobsShaRef.current,
        commitMessage
      );

      if (res.status === 'ok') {
        jobsShaRef.current = res.sha;
        setSyncStatus({ state: 'synced', lastSyncedAt: nowTimeLabel() });
        pushToast('Đã lưu lên GitHub Cloud', 'success', commitMessage);
      } else if (res.status === 'conflict') {
        setSyncStatus({ state: 'error', message: res.message });
        setDialog({
          isOpen: true,
          title: 'Xung đột phiên bản dữ liệu',
          message: res.message,
          tone: 'warning',
          buttons: [
            { label: 'Đóng', variant: 'secondary' },
            {
              label: 'Tải lại bản mới nhất từ Cloud',
              variant: 'primary',
              onClick: () => onReloadRequested?.(),
            },
          ],
        });
      } else {
        setSyncStatus({ state: 'error', message: res.message });
        pushToast('Lỗi lưu file Công việc lên Cloud', 'error', res.message);
      }
    },
    [config, pushToast]
  );

  const syncSuspensionsToCloud = useCallback(
    async (
      nextSuspensions: SuspensionRecord[],
      commitMessage: string,
      activeConfig: GitHubConfig = config,
      onReloadRequested?: () => void
    ) => {
      saveLocalSuspensions(nextSuspensions);
      if (!isConfigValid(activeConfig)) return;

      setSyncStatus((prev) => ({ ...prev, state: 'syncing' }));
      const res = await pushGitHubJsonFile(
        activeConfig,
        activeConfig.suspensionsPath,
        nextSuspensions,
        suspensionsShaRef.current,
        commitMessage
      );

      if (res.status === 'ok') {
        suspensionsShaRef.current = res.sha;
        setSyncStatus({ state: 'synced', lastSyncedAt: nowTimeLabel() });
        pushToast('Đã lưu lên GitHub Cloud', 'success', commitMessage);
      } else if (res.status === 'conflict') {
        setSyncStatus({ state: 'error', message: res.message });
        setDialog({
          isOpen: true,
          title: 'Xung đột phiên bản dữ liệu',
          message: res.message,
          tone: 'warning',
          buttons: [
            { label: 'Đóng', variant: 'secondary' },
            {
              label: 'Tải lại bản mới nhất từ Cloud',
              variant: 'primary',
              onClick: () => onReloadRequested?.(),
            },
          ],
        });
      } else {
        setSyncStatus({ state: 'error', message: res.message });
        pushToast('Lỗi lưu file Tạm ngưng lên Cloud', 'error', res.message);
      }
    },
    [config, pushToast]
  );

  // Fetch both JSON files in parallel from shared GitHub Repo
  const fetchAllFromGitHub = useCallback(
    async (targetConfig: GitHubConfig, notifySuccess = false) => {
      if (!isConfigValid(targetConfig)) {
        setSyncStatus({ state: 'missing' });
        return;
      }

      setIsLoadingData(true);
      setSyncStatus((prev) => ({ ...prev, state: 'syncing' }));

      const [jobsRes, suspRes] = await Promise.all([
        fetchGitHubJsonFile<JobRecord>(targetConfig, targetConfig.jobsPath),
        fetchGitHubJsonFile<SuspensionRecord>(
          targetConfig,
          targetConfig.suspensionsPath
        ),
      ]);

      setIsLoadingData(false);

      const missingFiles: Array<'jobs' | 'suspensions'> = [];
      const errors: string[] = [];

      if (jobsRes.status === 'ok') {
        jobsShaRef.current = jobsRes.sha;
        setJobs(jobsRes.data);
        saveLocalJobs(jobsRes.data);
      } else if (jobsRes.status === 'not_found') {
        jobsShaRef.current = null;
        missingFiles.push('jobs');
      } else {
        errors.push(jobsRes.message);
      }

      if (suspRes.status === 'ok') {
        suspensionsShaRef.current = suspRes.sha;
        setSuspensions(suspRes.data);
        saveLocalSuspensions(suspRes.data);
      } else if (suspRes.status === 'not_found') {
        suspensionsShaRef.current = null;
        missingFiles.push('suspensions');
      } else {
        errors.push(suspRes.message);
      }

      if (errors.length > 0) {
        setSyncStatus({ state: 'error', message: errors[0] });
        pushToast('Không thể tải dữ liệu từ GitHub', 'error', errors.join(' '));
        return;
      }

      if (missingFiles.length > 0) {
        const missingNames = missingFiles
          .map((f) =>
            f === 'jobs' ? targetConfig.jobsPath : targetConfig.suspensionsPath
          )
          .join(', ');

        setSyncStatus({
          state: 'synced',
          lastSyncedAt: nowTimeLabel(),
        });

        setDialog({
          isOpen: true,
          title: 'Khởi tạo tệp dữ liệu trên GitHub',
          message: `Không tìm thấy tệp ${missingNames} trong kho ${targetConfig.owner}/${targetConfig.repo}.\nBạn có muốn hệ thống tự động tạo tệp trống mới trên GitHub không?`,
          tone: 'info',
          buttons: [
            { label: 'Để sau', variant: 'secondary' },
            {
              label: 'Khởi tạo tệp mới',
              variant: 'primary',
              onClick: async () => {
                if (missingFiles.includes('jobs')) {
                  await syncJobsToCloud(
                    jobs,
                    `Khởi tạo ${targetConfig.jobsPath}`,
                    targetConfig
                  );
                }
                if (missingFiles.includes('suspensions')) {
                  await syncSuspensionsToCloud(
                    suspensions,
                    `Khởi tạo ${targetConfig.suspensionsPath}`,
                    targetConfig
                  );
                }
              },
            },
          ],
        });
        return;
      }

      setSyncStatus({ state: 'synced', lastSyncedAt: nowTimeLabel() });
      if (notifySuccess) {
        pushToast(
          'Đồng bộ hoàn tất',
          'success',
          `Đã tải ${jobsRes.status === 'ok' ? jobsRes.data.length : 0} hồ sơ công việc và ${
            suspRes.status === 'ok' ? suspRes.data.length : 0
          } công ty tạm ngưng.`
        );
      }
    },
    [jobs, suspensions, pushToast, syncJobsToCloud, syncSuspensionsToCloud]
  );

  // Initial load on mount if GitHub is already configured
  const didInitRef = useRef(false);
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    if (isConfigValid(config)) {
      fetchAllFromGitHub(config, false);
    }
  }, [config, fetchAllFromGitHub]);

  // Derived Cross-Module Company Directory for MST / Name auto-suggest
  const companyDirectory = useMemo<CompanyDirectoryEntry[]>(() => {
    const map = new Map<string, CompanyDirectoryEntry>();

    jobs.forEach((j) => {
      const key = (j.mst || '').trim();
      if (!key) return;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          mst: key,
          ten_cty: j.ten_cty?.trim() || '',
          ten_khach: j.ten_khach?.trim() || '',
          sdt: j.fone?.trim() || '',
          source: 'jobs',
        });
      } else {
        map.set(key, {
          ...existing,
          ten_cty: j.ten_cty?.trim() || existing.ten_cty,
          ten_khach: j.ten_khach?.trim() || existing.ten_khach,
          sdt: j.fone?.trim() || existing.sdt,
        });
      }
    });

    suspensions.forEach((s) => {
      const key = (s.mst || '').trim();
      if (!key) return;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          mst: key,
          ten_cty: s.ten_cty?.trim() || '',
          ten_khach: s.khach?.trim() || '',
          sdt: s.sdt?.trim() || '',
          source: 'suspensions',
        });
      } else {
        map.set(key, {
          mst: key,
          ten_cty: existing.ten_cty || s.ten_cty?.trim() || '',
          ten_khach: existing.ten_khach || s.khach?.trim() || '',
          sdt: existing.sdt || s.sdt?.trim() || '',
          source: existing.source === 'jobs' ? 'both' : existing.source,
        });
      }
    });

    return Array.from(map.values()).sort((a, b) =>
      a.ten_cty.localeCompare(b.ten_cty, 'vi')
    );
  }, [jobs, suspensions]);

  const staffSuggestions = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.nhan_vien?.trim()) set.add(j.nhan_vien.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [jobs]);

  const profileTypeSuggestions = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.loai_hs?.trim()) set.add(j.loai_hs.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [jobs]);

  const suspensionStatusSuggestions = useMemo(() => {
    const set = new Set<string>();
    suspensions.forEach((s) => {
      if (s.trangthai?.trim()) set.add(s.trangthai.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [suspensions]);

  const urgentDeadlinesCount = useMemo(
    () =>
      jobs.filter((job) => {
        const info = getDeadlineInfo(job);
        return info.level === 'overdue' || info.level === 'soon';
      }).length,
    [jobs]
  );

  // Handlers: Jobs CRUD
  const handleSaveJob = async (entry: JobRecord) => {
    const next = [...jobs];
    let msg = '';
    if (editingJobIndex === null) {
      next.push(entry);
      msg = `Thêm mới công việc MST: ${entry.mst}`;
    } else {
      next[editingJobIndex] = entry;
      msg = `Cập nhật công việc MST: ${entry.mst}`;
    }
    setJobs(next);
    setJobModalOpen(false);
    setEditingJobIndex(null);

    if (isConfigured) {
      await syncJobsToCloud(next, msg, config, () => fetchAllFromGitHub(config, true));
    } else {
      saveLocalJobs(next);
      pushToast('Đã lưu cục bộ', 'success', msg);
    }
  };

  const handleInlineProgressChange = async (
    originalIndex: number,
    nextProgress: JobProgress
  ) => {
    const target = jobs[originalIndex];
    if (!target) return;
    const next = [...jobs];
    next[originalIndex] = { ...target, tien_do: nextProgress };
    setJobs(next);
    const msg = `Cập nhật tiến độ (${nextProgress}) MST: ${target.mst}`;
    if (isConfigured) {
      await syncJobsToCloud(next, msg, config, () => fetchAllFromGitHub(config, true));
    } else {
      saveLocalJobs(next);
      pushToast('Đã cập nhật tiến độ', 'success', `${target.ten_cty} → ${nextProgress}`);
    }
  };

  const handleDeleteJob = (originalIndex: number) => {
    const target = jobs[originalIndex];
    if (!target) return;
    setDialog({
      isOpen: true,
      title: 'Xác nhận xóa hồ sơ công việc',
      message: `Bạn có chắc chắn muốn xóa hồ sơ của "${target.ten_cty}" (MST: ${target.mst})?${
        isConfigured ? '\nHành động này sẽ đồng bộ xóa trên GitHub Cloud.' : ''
      }`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Xóa vĩnh viễn',
          variant: 'danger',
          onClick: async () => {
            const next = jobs.filter((_, i) => i !== originalIndex);
            setJobs(next);
            const msg = `Xóa công việc MST: ${target.mst}`;
            if (isConfigured) {
              await syncJobsToCloud(next, msg, config, () =>
                fetchAllFromGitHub(config, true)
              );
            } else {
              saveLocalJobs(next);
              pushToast('Đã xóa hồ sơ', 'info', msg);
            }
          },
        },
      ],
    });
  };

  // Handlers: Suspensions CRUD
  const handleSaveSuspension = async (entry: SuspensionRecord) => {
    const next = [...suspensions];
    let msg = '';
    if (editingSuspensionIndex === null) {
      next.push(entry);
      msg = `Thêm mới tạm ngưng MST: ${entry.mst}`;
    } else {
      next[editingSuspensionIndex] = entry;
      msg = `Cập nhật tạm ngưng MST: ${entry.mst}`;
    }
    setSuspensions(next);
    setSuspensionModalOpen(false);
    setEditingSuspensionIndex(null);

    if (isConfigured) {
      await syncSuspensionsToCloud(next, msg, config, () =>
        fetchAllFromGitHub(config, true)
      );
    } else {
      saveLocalSuspensions(next);
      pushToast('Đã lưu cục bộ', 'success', msg);
    }
  };

  const handleDeleteSuspension = (originalIndex: number) => {
    const target = suspensions[originalIndex];
    if (!target) return;
    setDialog({
      isOpen: true,
      title: 'Xác nhận xóa công ty tạm ngưng',
      message: `Bạn có chắc chắn muốn xóa "${target.ten_cty}" (MST: ${target.mst}) khỏi danh sách tạm ngưng?${
        isConfigured ? '\nHành động này sẽ đồng bộ xóa trên GitHub Cloud.' : ''
      }`,
      tone: 'danger',
      buttons: [
        { label: 'Hủy', variant: 'secondary' },
        {
          label: 'Xóa vĩnh viễn',
          variant: 'danger',
          onClick: async () => {
            const next = suspensions.filter((_, i) => i !== originalIndex);
            setSuspensions(next);
            const msg = `Xóa tạm ngưng MST: ${target.mst}`;
            if (isConfigured) {
              await syncSuspensionsToCloud(next, msg, config, () =>
                fetchAllFromGitHub(config, true)
              );
            } else {
              saveLocalSuspensions(next);
              pushToast('Đã xóa bản ghi', 'info', msg);
            }
          },
        },
      ],
    });
  };

  // Handlers: JSON Import
  const handleImportJobsFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target?.result || ''));
        if (!Array.isArray(parsed)) {
          throw new Error('File JSON không đúng định dạng mảng (Array).');
        }
        const imported = parsed as JobRecord[];
        setDialog({
          isOpen: true,
          title: 'Tùy chọn Import Công Việc',
          message: `Tìm thấy ${imported.length} bản ghi trong tệp "${file.name}".\nBạn muốn CỘNG DỒN thêm vào danh sách hiện tại hay GHI ĐÈ toàn bộ?`,
          tone: 'info',
          buttons: [
            { label: 'Hủy bỏ', variant: 'secondary' },
            {
              label: 'Cộng dồn',
              variant: 'success',
              onClick: async () => {
                const next = [...jobs, ...imported];
                setJobs(next);
                if (isConfigured) {
                  await syncJobsToCloud(
                    next,
                    `Import cộng dồn từ ${file.name}`,
                    config,
                    () => fetchAllFromGitHub(config, true)
                  );
                } else {
                  saveLocalJobs(next);
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã cộng dồn ${imported.length} hồ sơ công việc.`
                  );
                }
              },
            },
            {
              label: 'Ghi đè toàn bộ',
              variant: 'danger',
              onClick: async () => {
                setJobs(imported);
                if (isConfigured) {
                  await syncJobsToCloud(
                    imported,
                    `Import ghi đè từ ${file.name}`,
                    config,
                    () => fetchAllFromGitHub(config, true)
                  );
                } else {
                  saveLocalJobs(imported);
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã ghi đè ${imported.length} hồ sơ công việc.`
                  );
                }
              },
            },
          ],
        });
      } catch (err) {
        pushToast(
          'Lỗi đọc file JSON',
          'error',
          err instanceof Error ? err.message : 'Định dạng file không hợp lệ.'
        );
      }
    };
    reader.readAsText(file);
  };

  const handleImportSuspensionsFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target?.result || ''));
        if (!Array.isArray(parsed)) {
          throw new Error('File JSON không đúng định dạng mảng (Array).');
        }
        const imported = parsed as SuspensionRecord[];
        setDialog({
          isOpen: true,
          title: 'Tùy chọn Import Công Ty Tạm Ngưng',
          message: `Tìm thấy ${imported.length} bản ghi trong tệp "${file.name}".\nBạn muốn CỘNG DỒN thêm vào danh sách hiện tại hay GHI ĐÈ toàn bộ?`,
          tone: 'info',
          buttons: [
            { label: 'Hủy bỏ', variant: 'secondary' },
            {
              label: 'Cộng dồn',
              variant: 'success',
              onClick: async () => {
                const next = [...suspensions, ...imported];
                setSuspensions(next);
                if (isConfigured) {
                  await syncSuspensionsToCloud(
                    next,
                    `Import cộng dồn từ ${file.name}`,
                    config,
                    () => fetchAllFromGitHub(config, true)
                  );
                } else {
                  saveLocalSuspensions(next);
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã cộng dồn ${imported.length} công ty tạm ngưng.`
                  );
                }
              },
            },
            {
              label: 'Ghi đè toàn bộ',
              variant: 'danger',
              onClick: async () => {
                setSuspensions(imported);
                if (isConfigured) {
                  await syncSuspensionsToCloud(
                    imported,
                    `Import ghi đè từ ${file.name}`,
                    config,
                    () => fetchAllFromGitHub(config, true)
                  );
                } else {
                  saveLocalSuspensions(imported);
                  pushToast(
                    'Import thành công',
                    'success',
                    `Đã ghi đè ${imported.length} công ty tạm ngưng.`
                  );
                }
              },
            },
          ],
        });
      } catch (err) {
        pushToast(
          'Lỗi đọc file JSON',
          'error',
          err instanceof Error ? err.message : 'Định dạng file không hợp lệ.'
        );
      }
    };
    reader.readAsText(file);
  };

  // Handlers: GitHub Config
  const handleSaveConfig = async (nextConfig: GitHubConfig) => {
    setConfig(nextConfig);
    saveGitHubConfig(nextConfig);
    setConfigModalOpen(false);
    await fetchAllFromGitHub(nextConfig, true);
  };

  const handleClearConfig = () => {
    clearGitHubConfig();
    setConfig({ ...DEFAULT_GITHUB_CONFIG });
    jobsShaRef.current = null;
    suspensionsShaRef.current = null;
    setSyncStatus({ state: 'missing' });
    setConfigModalOpen(false);
    pushToast('Đã ngắt kết nối GitHub', 'info', 'Dữ liệu hiện tại vẫn được giữ cục bộ.');
  };

  const pageMeta: Record<ViewKey, { title: string; primaryLabel: string; onPrimary: () => void }> = {
    dashboard: {
      title: 'Tổng quan',
      primaryLabel: 'Thêm công việc',
      onPrimary: () => {
        setEditingJobIndex(null);
        setJobModalOpen(true);
      },
    },
    jobs: {
      title: 'Công việc & Khách hàng',
      primaryLabel: 'Thêm công việc',
      onPrimary: () => {
        setEditingJobIndex(null);
        setJobModalOpen(true);
      },
    },
    suspensions: {
      title: 'Công ty Tạm ngưng',
      primaryLabel: 'Thêm tạm ngưng',
      onPrimary: () => {
        setEditingSuspensionIndex(null);
        setSuspensionModalOpen(true);
      },
    },
  };

  const currentMeta = pageMeta[activeView];

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        jobsCount={jobs.length}
        suspensionsCount={suspensions.length}
        urgentDeadlinesCount={urgentDeadlinesCount}
        config={config}
        isConfigured={isConfigured}
        syncStatus={syncStatus}
        onOpenConfig={() => setConfigModalOpen(true)}
        onSyncAll={() => fetchAllFromGitHub(config, true)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb left + max 2 actions right */}
        <header className="h-16 bg-white border-b border-[#E2E8F0] px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Mở menu điều hướng"
              className="lg:hidden p-2 -ml-1 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav
              aria-label="Vị trí trang"
              className="flex items-center gap-2 text-sm min-w-0"
            >
              <span className="hidden sm:inline text-[#64748B] whitespace-nowrap">
                Quản lý hồ sơ
              </span>
              <span className="hidden sm:inline text-[#CBD5E1]" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#0F172A] truncate whitespace-nowrap">
                {currentMeta.title}
              </h1>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                isConfigured
                  ? fetchAllFromGitHub(config, true)
                  : setConfigModalOpen(true)
              }
              disabled={syncStatus.state === 'syncing'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${
                  syncStatus.state === 'syncing' ? 'animate-spin text-[#1D4ED8]' : ''
                }`}
              />
              <span className="hidden sm:inline">
                {isConfigured ? 'Đồng bộ Cloud' : 'Kết nối GitHub'}
              </span>
            </button>

            <button
              type="button"
              onClick={currentMeta.onPrimary}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>{currentMeta.primaryLabel}</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1680px] w-full mx-auto">
          {activeView === 'dashboard' && (
            <DashboardView
              jobs={jobs}
              suspensions={suspensions}
              isConfigured={isConfigured}
              isLoading={isLoadingData}
              onNavigate={setActiveView}
              onNavigateUrgentJobs={() => {
                setPendingJobDeadlineFilter('urgent');
                setActiveView('jobs');
              }}
              onEditJob={(idx) => {
                setEditingJobIndex(idx);
                setJobModalOpen(true);
              }}
              onMarkJobDone={(idx) => handleInlineProgressChange(idx, 'Hoàn thành')}
              onOpenNewJob={() => {
                setEditingJobIndex(null);
                setJobModalOpen(true);
              }}
              onOpenNewSuspension={() => {
                setEditingSuspensionIndex(null);
                setSuspensionModalOpen(true);
              }}
              onOpenConfig={() => setConfigModalOpen(true)}
            />
          )}

          {activeView === 'jobs' && (
            <JobsView
              jobs={jobs}
              isLoading={isLoadingData}
              initialDeadlineFilter={pendingJobDeadlineFilter}
              onConsumeInitialFilter={() => setPendingJobDeadlineFilter('all')}
              onAdd={() => {
                setEditingJobIndex(null);
                setJobModalOpen(true);
              }}
              onEdit={(idx) => {
                setEditingJobIndex(idx);
                setJobModalOpen(true);
              }}
              onDelete={handleDeleteJob}
              onInlineProgressChange={handleInlineProgressChange}
              onImportFile={handleImportJobsFile}
              onExportNotify={(label) => pushToast(label, 'success')}
            />
          )}

          {activeView === 'suspensions' && (
            <SuspensionsView
              suspensions={suspensions}
              isLoading={isLoadingData}
              onAdd={() => {
                setEditingSuspensionIndex(null);
                setSuspensionModalOpen(true);
              }}
              onEdit={(idx) => {
                setEditingSuspensionIndex(idx);
                setSuspensionModalOpen(true);
              }}
              onDelete={handleDeleteSuspension}
              onImportFile={handleImportSuspensionsFile}
              onExportNotify={(label) => pushToast(label, 'success')}
            />
          )}
        </main>
      </div>

      {/* Modals & Notifications */}
      <JobModal
        isOpen={jobModalOpen}
        editingJob={editingJobIndex !== null ? jobs[editingJobIndex] ?? null : null}
        companyDirectory={companyDirectory}
        staffSuggestions={staffSuggestions}
        profileTypeSuggestions={profileTypeSuggestions}
        onClose={() => {
          setJobModalOpen(false);
          setEditingJobIndex(null);
        }}
        onSave={handleSaveJob}
      />

      <SuspensionModal
        isOpen={suspensionModalOpen}
        editingItem={
          editingSuspensionIndex !== null
            ? suspensions[editingSuspensionIndex] ?? null
            : null
        }
        companyDirectory={companyDirectory}
        statusSuggestions={suspensionStatusSuggestions}
        onClose={() => {
          setSuspensionModalOpen(false);
          setEditingSuspensionIndex(null);
        }}
        onSave={handleSaveSuspension}
      />

      <GitHubConfigModal
        isOpen={configModalOpen}
        config={config}
        isConfigured={isConfigured}
        onClose={() => setConfigModalOpen(false)}
        onSave={handleSaveConfig}
        onClear={handleClearConfig}
      />

      <ConfirmDialog dialog={dialog} onClose={closeDialog} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
