import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { JOB_PROGRESS_OPTIONS, JobProgress, JobRecord } from '../types';
import {
  formatDateDisplay,
  formatFee,
  getDeadlineInfo,
  getEffectiveProgress,
  getJobDebtInfo,
  getJobLinks,
  isSafeHttpUrl,
  parseDateToLocal,
  parseFee,
  removeVietnameseTones,
} from '../utils/formatters';
import {
  exportJobsToCsv,
  exportJobsToExcel,
  exportJsonBackup,
} from '../utils/exportUtils';

type SortField = 'mst' | 'ten_cty' | 'ngay_nhan' | 'ngay_kt' | 'phi';
type SortDir = 'asc' | 'desc';
export type DeadlineFilterValue = 'all' | 'urgent' | 'overdue' | 'soon' | 'normal';

interface JobsViewProps {
  jobs: JobRecord[];
  isLoading: boolean;
  initialDeadlineFilter?: DeadlineFilterValue;
  initialProgressFilter?: string;
  onConsumeInitialFilter?: () => void;
  onAdd: () => void;
  onEdit: (originalIndex: number) => void;
  onDuplicate: (originalIndex: number) => void;
  onDelete: (originalIndex: number) => void;
  onBulkDelete: (jobsToDelete: JobRecord[], onDone?: () => void) => void;
  onInlineProgressChange: (originalIndex: number, nextProgress: JobProgress) => void;
  onOpenDebtPayment: (originalIndex: number) => void;
  onImportFile: (file: File) => void;
  onExportNotify: (label: string) => void;
}

export const JobsView: React.FC<JobsViewProps> = ({
  jobs,
  isLoading,
  initialDeadlineFilter,
  initialProgressFilter,
  onConsumeInitialFilter,
  onAdd,
  onEdit,
  onDuplicate,
  onDelete,
  onBulkDelete,
  onInlineProgressChange,
  onOpenDebtPayment,
  onImportFile,
  onExportNotify,
}) => {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [showFilters, setShowFilters] = useState(false);
  const [staffFilter, setStaffFilter] = useState('all');
  const [profileTypeFilter, setProfileTypeFilter] = useState('all');
  const [progressFilter, setProgressFilter] = useState<string>('all');
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilterValue>('all');
  const [dateField, setDateField] = useState<'ngay_nhan' | 'ngay_kt'>('ngay_nhan');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [selectedJobIds, setSelectedJobIds] = useState<Record<string, boolean>>({});
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let consumed = false;
    if (initialDeadlineFilter && initialDeadlineFilter !== 'all') {
      setDeadlineFilter(initialDeadlineFilter);
      setShowFilters(true);
      consumed = true;
    }
    if (initialProgressFilter && initialProgressFilter !== 'all') {
      setProgressFilter(initialProgressFilter);
      setShowFilters(true);
      consumed = true;
    }
    if (consumed) {
      onConsumeInitialFilter?.();
    }
  }, [initialDeadlineFilter, initialProgressFilter, onConsumeInitialFilter]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.nhan_vien?.trim()) set.add(j.nhan_vien.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [jobs]);

  const profileTypeOptions = useMemo(() => {
    const set = new Set<string>();
    jobs.forEach((j) => {
      if (j.loai_hs?.trim()) set.add(j.loai_hs.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [jobs]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (staffFilter !== 'all') count++;
    if (profileTypeFilter !== 'all') count++;
    if (progressFilter !== 'all') count++;
    if (deadlineFilter !== 'all') count++;
    if (dateFrom) count++;
    if (dateTo) count++;
    return count;
  }, [staffFilter, profileTypeFilter, progressFilter, deadlineFilter, dateFrom, dateTo]);

  const resetFilters = () => {
    setSearch('');
    setStaffFilter('all');
    setProfileTypeFilter('all');
    setProgressFilter('all');
    setDeadlineFilter('all');
    setDateFrom('');
    setDateTo('');
    setSortField(null);
  };

  const filteredItems = useMemo(() => {
    const query = removeVietnameseTones(deferredSearch.trim().toLowerCase());
    const fromDateObj = dateFrom ? parseDateToLocal(dateFrom) : null;
    const toDateObj = dateTo ? parseDateToLocal(dateTo) : null;

    const mapped = jobs
      .map((row, originalIndex) => ({
        row,
        originalIndex,
        progress: getEffectiveProgress(row),
        deadline: getDeadlineInfo(row),
        debt: getJobDebtInfo(row),
        links: getJobLinks(row).filter((item) => isSafeHttpUrl(item.url)),
      }))
      .filter(({ row, progress, deadline, debt, links }) => {
        if (staffFilter !== 'all' && (row.nhan_vien?.trim() || '') !== staffFilter) {
          return false;
        }
        if (
          profileTypeFilter !== 'all' &&
          (row.loai_hs?.trim() || '') !== profileTypeFilter
        ) {
          return false;
        }
        if (progressFilter === '__debt__') {
          if (!debt.isDebt) return false;
        } else if (progressFilter !== 'all' && progress !== progressFilter) {
          return false;
        }
        if (deadlineFilter === 'urgent') {
          if (deadline.level !== 'overdue' && deadline.level !== 'soon') return false;
        } else if (deadlineFilter === 'overdue') {
          if (deadline.level !== 'overdue') return false;
        } else if (deadlineFilter === 'soon') {
          if (deadline.level !== 'soon') return false;
        } else if (deadlineFilter === 'normal') {
          if (deadline.level === 'overdue' || deadline.level === 'soon') return false;
        }

        if (fromDateObj || toDateObj) {
          const targetDate = parseDateToLocal(row[dateField]);
          if (!targetDate) return false;
          if (fromDateObj && targetDate.getTime() < fromDateObj.getTime()) return false;
          if (toDateObj && targetDate.getTime() > toDateObj.getTime()) return false;
        }

        if (query) {
          const combined = [
            row.mst,
            row.ten_cty,
            row.ten_khach,
            row.fone,
            row.nhan_vien,
            row.loai_hs,
            progress,
            deadline.label,
            formatDateDisplay(row.ngay_nhan),
            formatDateDisplay(row.ngay_kt),
            row.noi_dung,
            formatFee(row.phi),
            row.ghi_chu,
            row.ghi_chu_no,
            row.link_hs,
            ...links.map((item) => `${item.label} ${item.url}`),
          ].join(' ');
          if (!removeVietnameseTones(combined.toLowerCase()).includes(query)) {
            return false;
          }
        }

        return true;
      });

    if (sortField) {
      mapped.sort((a, b) => {
        let cmp = 0;
        if (sortField === 'phi') {
          cmp = parseFee(a.row.phi) - parseFee(b.row.phi);
        } else if (sortField === 'ngay_nhan' || sortField === 'ngay_kt') {
          const da = parseDateToLocal(a.row[sortField])?.getTime() ?? 0;
          const db = parseDateToLocal(b.row[sortField])?.getTime() ?? 0;
          cmp = da - db;
        } else {
          const sa = (a.row[sortField] || '').toString();
          const sb = (b.row[sortField] || '').toString();
          cmp = sa.localeCompare(sb, 'vi', { numeric: true });
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }

    return mapped;
  }, [
    jobs,
    deferredSearch,
    staffFilter,
    profileTypeFilter,
    progressFilter,
    deadlineFilter,
    dateField,
    dateFrom,
    dateTo,
    sortField,
    sortDir,
  ]);

  const totalFee = useMemo(
    () => filteredItems.reduce((sum, item) => sum + parseFee(item.row.phi), 0),
    [filteredItems]
  );

  const filteredRemainingDebt = useMemo(
    () => filteredItems.reduce((sum, item) => sum + item.debt.remainingDebt, 0),
    [filteredItems]
  );

  const allDebtSummary = useMemo(() => {
    let count = 0;
    let remaining = 0;
    jobs.forEach((j) => {
      const d = getJobDebtInfo(j);
      if (d.isDebt) {
        count += 1;
        remaining += d.remainingDebt;
      }
    });
    return { count, remaining };
  }, [jobs]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
    );
  };

  const getProgressTextClass = (progress: JobProgress) => {
    switch (progress) {
      case 'Hoàn thành':
        return 'text-[#16A34A] border-[#BBF7D0] bg-[#F0FDF4]';
      case 'Đã trả KQ':
        return 'text-[#B45309] border-[#FDE68A] bg-[#FFFBEB]';
      case 'Ghi công nợ':
        return 'text-[#BE123C] border-[#FECDD3] bg-[#FFF1F2]';
      case 'Đang xử lý':
        return 'text-[#1D4ED8] border-[#BFDBFE] bg-[#EFF6FF]';
      default:
        return 'text-[#475569] border-[#E2E8F0] bg-[#F8FAFC]';
    }
  };

  const handleExportExcel = () => {
    setExportMenuOpen(false);
    exportJobsToExcel(filteredItems.map((i) => i.row));
    onExportNotify(`Đã xuất Excel (${filteredItems.length} hồ sơ công việc)`);
  };

  const handleExportCsv = () => {
    setExportMenuOpen(false);
    exportJobsToCsv(filteredItems.map((i) => i.row));
    onExportNotify(`Đã xuất CSV (${filteredItems.length} hồ sơ công việc)`);
  };

  const handleExportJson = () => {
    setExportMenuOpen(false);
    exportJsonBackup(jobs, 'backup_congviec');
    onExportNotify(`Đã sao lưu JSON (${jobs.length} hồ sơ công việc)`);
  };

  return (
    <div className="h-[calc(100vh-4rem-12px)] min-h-[480px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
      {/* Toolbar */}
      <div className="p-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        {/* Search Input */}
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm MST, tên công ty, khách hàng, nội dung..."
            className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
          />
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {allDebtSummary.count > 0 && (
            <button
              type="button"
              onClick={() =>
                setProgressFilter((cur) =>
                  cur === '__debt__' ? 'all' : '__debt__'
                )
              }
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                progressFilter === '__debt__'
                  ? 'bg-[#BE123C] text-white border-[#BE123C]'
                  : 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3] hover:bg-[#FFE4E6]'
              }`}
            >
              <Banknote className="w-3.5 h-3.5 shrink-0" />
              <span>
                Công nợ: {allDebtSummary.count} ·{' '}
                <span className="font-mono tabular-nums">
                  {formatFee(allDebtSummary.remaining)} đ
                </span>
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showFilters || activeFilterCount > 0
                ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                : 'bg-white text-[#334155] border-[#E2E8F0] hover:bg-[#F8FAFC]'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>
              Bộ lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </span>
          </button>

          {/* Export dropdown */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              disabled={jobs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất dữ liệu</span>
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-56 bg-white border border-[#E2E8F0] rounded-lg shadow-lg py-1.5 z-30">
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="w-full px-3.5 py-2 text-left text-xs text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2.5"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#16A34A] shrink-0" />
                  <div>
                    <div className="font-medium">Xuất Excel (.xlsx)</div>
                    <div className="text-[11px] text-[#64748B]">
                      {filteredItems.length} dòng đang lọc
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="w-full px-3.5 py-2 text-left text-xs text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2.5"
                >
                  <FileText className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                  <div>
                    <div className="font-medium">Xuất CSV (UTF-8)</div>
                    <div className="text-[11px] text-[#64748B]">
                      Mở chuẩn tiếng Việt trên Excel
                    </div>
                  </div>
                </button>
                <div className="my-1 border-t border-[#E2E8F0]" />
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="w-full px-3.5 py-2 text-left text-xs text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2.5"
                >
                  <Download className="w-4 h-4 text-[#64748B] shrink-0" />
                  <div>
                    <div className="font-medium">Backup toàn bộ (.json)</div>
                    <div className="text-[11px] text-[#64748B]">
                      {jobs.length} hồ sơ gốc (database.json)
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import JSON</span>
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportFile(file);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {/* Collapsible Advanced Filters */}
      {showFilters && (
        <div className="px-4 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Nhân viên
            </label>
            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả nhân viên</option>
              {staffOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Loại hồ sơ
            </label>
            <select
              value={profileTypeFilter}
              onChange={(e) => setProfileTypeFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả loại hồ sơ</option>
              {profileTypeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Tiến độ
            </label>
            <select
              value={progressFilter}
              onChange={(e) => setProgressFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả tiến độ</option>
              <option value="__debt__">Tất cả công nợ (Đã trả KQ &amp; Ghi công nợ)</option>
              {JOB_PROGRESS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Cảnh báo hạn
            </label>
            <select
              value={deadlineFilter}
              onChange={(e) => setDeadlineFilter(e.target.value as DeadlineFilterValue)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả</option>
              <option value="urgent">Quá hạn & Sắp đến hạn</option>
              <option value="overdue">Chỉ hồ sơ quá hạn</option>
              <option value="soon">Sắp đến hạn (≤ 3 ngày)</option>
              <option value="normal">Bình thường / Đã xong</option>
            </select>
          </div>

          <div className="sm:col-span-2 grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                Lọc ngày theo
              </label>
              <select
                value={dateField}
                onChange={(e) =>
                  setDateField(e.target.value as 'ngay_nhan' | 'ngay_kt')
                }
                className="w-full px-2 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              >
                <option value="ngay_nhan">Ngày nhận</option>
                <option value="ngay_kt">Ngày trả KQ</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                Từ ngày
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full px-2 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                Đến ngày
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full px-2 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          {(activeFilterCount > 0 || search) && (
            <div className="sm:col-span-2 lg:col-span-6 flex items-center justify-between pt-1">
              <span className="text-xs text-[#64748B]">
                Hiển thị <strong className="text-[#0F172A]">{filteredItems.length}</strong> /{' '}
                {jobs.length} hồ sơ
              </span>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Xóa tất cả bộ lọc
              </button>
            </div>
          )}
        </div>
      )}

      {/* Bulk Selection Bar */}
      {(() => {
        const selectableFiltered = filteredItems
          .map((item) => item.row)
          .filter((j) => Boolean(j.docId));
        const selectedJobs = jobs.filter((j) => Boolean(j.docId && selectedJobIds[j.docId]));
        const allSelected =
          selectableFiltered.length > 0 &&
          selectableFiltered.every((j) => Boolean(selectedJobIds[j.docId!]));

        const toggleAll = () => {
          setSelectedJobIds((prev) => {
            const next = { ...prev };
            if (allSelected) {
              selectableFiltered.forEach((j) => delete next[j.docId!]);
            } else {
              selectableFiltered.forEach((j) => {
                next[j.docId!] = true;
              });
            }
            return next;
          });
        };

        if (selectedJobs.length === 0) return null;
        return (
          <div className="px-4 py-2.5 bg-[#FFF1F2] border-b border-[#FECDD3] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[#BE123C]">
              <span className="font-semibold">
                Đã chọn <span className="font-mono tabular-nums">{selectedJobs.length}</span> hồ sơ công việc
              </span>
              {!allSelected && selectableFiltered.length > selectedJobs.length && (
                <button
                  type="button"
                  onClick={toggleAll}
                  className="text-[#1D4ED8] hover:underline font-medium"
                >
                  Chọn tất cả {selectableFiltered.length} hồ sơ đang lọc
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedJobIds({})}
                className="px-2.5 py-1 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
              >
                Bỏ chọn
              </button>
              <button
                type="button"
                onClick={() => onBulkDelete(selectedJobs, () => setSelectedJobIds({}))}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Xóa {selectedJobs.length} hồ sơ đã chọn</span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Data Table */}
      <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 z-10 bg-[#F8FAFC] border-b border-[#E2E8F0]">
            <tr className="text-[12px] font-semibold text-[#475569]">
              <th className="py-3 pl-3 pr-1 text-center w-9">
                {(() => {
                  const selectableFiltered = filteredItems
                    .map((item) => item.row)
                    .filter((j) => Boolean(j.docId));
                  const allSelected =
                    selectableFiltered.length > 0 &&
                    selectableFiltered.every((j) => Boolean(selectedJobIds[j.docId!]));
                  if (selectableFiltered.length === 0) return null;
                  return (
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => {
                        setSelectedJobIds((prev) => {
                          const next = { ...prev };
                          if (allSelected) {
                            selectableFiltered.forEach((j) => delete next[j.docId!]);
                          } else {
                            selectableFiltered.forEach((j) => {
                              next[j.docId!] = true;
                            });
                          }
                          return next;
                        });
                      }}
                      aria-label="Chọn tất cả hồ sơ công việc đang hiển thị"
                      className="accent-[#1D4ED8] cursor-pointer"
                    />
                  );
                })()}
              </th>
              <th className="py-3 px-2 text-center whitespace-nowrap w-11">STT</th>
              <th className="py-3 px-3 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('mst')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                >
                  Mã Số Thuế {renderSortIcon('mst')}
                </button>
              </th>
              <th className="py-3 px-3 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('ten_cty')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                >
                  Tên Công Ty {renderSortIcon('ten_cty')}
                </button>
              </th>
              <th className="py-3 px-3 whitespace-nowrap">Khách Hàng</th>
              <th className="py-3 px-3 whitespace-nowrap">SĐT</th>
              <th className="py-3 px-3 whitespace-nowrap">Nhân Viên</th>
              <th className="py-3 px-3 whitespace-nowrap">Loại Hồ Sơ</th>
              <th className="py-3 px-3 whitespace-nowrap">Tiến Độ</th>
              <th className="py-3 px-3 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('ngay_nhan')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                >
                  Ngày Nhận {renderSortIcon('ngay_nhan')}
                </button>
              </th>
              <th className="py-3 px-3 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('ngay_kt')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                >
                  Ngày Trả KQ {renderSortIcon('ngay_kt')}
                </button>
              </th>
              <th className="py-3 px-3 min-w-[220px]">Nội Dung Công Việc</th>
              <th className="py-3 px-3 text-right whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('phi')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A] ml-auto"
                >
                  Số Tiền Phí {renderSortIcon('phi')}
                </button>
              </th>
              <th className="py-3 px-3 min-w-[160px]">Ghi Chú</th>
              <th className="py-3 px-3 whitespace-nowrap">Link HS</th>
              <th className="py-3 px-3 text-center whitespace-nowrap w-28">Thao Tác</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[#E2E8F0] text-[13px]">
            {isLoading && jobs.length === 0 ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx} className="animate-pulse">
                  {Array.from({ length: 16 }).map((__, col) => (
                    <td key={col} className="py-3.5 px-3">
                      <div className="h-3.5 bg-[#F1F5F9] rounded w-16" />
                    </td>
                  ))}
                </tr>
              ))
            ) : jobs.length === 0 ? (
              <tr>
                <td colSpan={16} className="py-14 px-6 text-center">
                  <p className="text-sm font-semibold text-[#0F172A]">
                    Chưa có hồ sơ công việc nào
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 mb-5">
                    Thêm hồ sơ công việc mới, Import từ file JSON backup hoặc kết nối GitHub để tải dữ liệu.
                  </p>
                  <div className="flex items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={onAdd}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Thêm công việc mới
                    </button>
                    <button
                      type="button"
                      onClick={() => importInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import JSON
                    </button>
                  </div>
                </td>
              </tr>
            ) : filteredItems.length === 0 ? (
              <tr>
                <td colSpan={16} className="py-12 px-6 text-center">
                  <p className="text-sm font-medium text-[#0F172A]">
                    Không tìm thấy hồ sơ nào khớp với điều kiện lọc
                  </p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Xóa bộ lọc hiện tại
                  </button>
                </td>
              </tr>
            ) : (
              filteredItems.map(
                ({ row, originalIndex, progress, deadline, debt, links }, idx) => {
                  const isChecked = Boolean(row.docId && selectedJobIds[row.docId]);
                  return (
                  <tr
                  key={`${row.mst}-${originalIndex}`}
                  className={`transition-colors align-middle ${
                    isChecked
                      ? 'bg-[#EFF6FF]/70'
                      : progress === 'Ghi công nợ'
                      ? 'bg-[#FFF1F2]/35 hover:bg-[#FFF1F2]/70'
                      : progress === 'Đã trả KQ'
                      ? 'bg-[#FFFBEB]/45 hover:bg-[#FFFBEB]/85'
                      : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <td className="py-3 pl-3 pr-1 text-center">
                    {row.docId && (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() =>
                          setSelectedJobIds((prev) => {
                            const next = { ...prev };
                            if (next[row.docId!]) delete next[row.docId!];
                            else next[row.docId!] = true;
                            return next;
                          })
                        }
                        aria-label={`Chọn hồ sơ ${row.ten_cty}`}
                        className="accent-[#1D4ED8] cursor-pointer"
                      />
                    )}
                  </td>
                  <td className="py-3 px-2 text-center font-mono tabular-nums text-xs text-[#64748B]">
                    {idx + 1}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums font-medium text-[#1D4ED8] whitespace-nowrap">
                    {row.mst}
                  </td>
                  <td className="py-3 px-3 font-medium text-[#0F172A] min-w-[220px] max-w-[340px]">
                    <div className="line-clamp-2" title={row.ten_cty}>
                      {row.ten_cty}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-[#334155] whitespace-nowrap">
                    {row.ten_khach || '—'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[#334155] whitespace-nowrap">
                    {row.fone || '—'}
                  </td>
                  <td className="py-3 px-3 text-[#334155] whitespace-nowrap">
                    {row.nhan_vien || '—'}
                  </td>
                  <td className="py-3 px-3 text-[#0F172A] whitespace-nowrap font-medium">
                    {row.loai_hs || '—'}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <select
                      aria-label={`Tiến độ cho ${row.ten_cty}`}
                      value={progress}
                      onChange={(e) =>
                        onInlineProgressChange(
                          originalIndex,
                          e.target.value as JobProgress
                        )
                      }
                      className={`px-2 py-1 text-xs font-medium rounded-md border focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 cursor-pointer ${getProgressTextClass(
                        progress
                      )}`}
                    >
                      {JOB_PROGRESS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt} className="bg-white text-[#0F172A]">
                          {opt}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[#475569] whitespace-nowrap">
                    {formatDateDisplay(row.ngay_nhan) || '—'}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <div className="font-mono tabular-nums text-[#334155]">
                      {formatDateDisplay(row.ngay_kt) || '—'}
                    </div>
                    {(deadline.level === 'overdue' || deadline.level === 'soon') && (
                      <div
                        className={`mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold ${
                          deadline.level === 'overdue'
                            ? 'text-[#DC2626]'
                            : 'text-[#D97706]'
                        }`}
                      >
                        {deadline.level === 'overdue' ? (
                          <AlertCircle className="w-3 h-3 shrink-0" />
                        ) : (
                          <Clock className="w-3 h-3 shrink-0" />
                        )}
                        <span>{deadline.label}</span>
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-[#334155] min-w-[240px] max-w-[380px] leading-snug">
                    {row.noi_dung || '—'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="font-semibold text-[#0F172A]">
                      {formatFee(row.phi)}
                    </div>
                    {debt.isDebt && (
                      <div className="mt-0.5 space-y-0.5 text-[11px]">
                        <div className="font-semibold text-[#DC2626]">
                          Nợ: {formatFee(debt.remainingDebt)}
                        </div>
                        {debt.paidAmount > 0 && (
                          <div className="text-[#16A34A]">
                            Đã thu: {formatFee(debt.paidAmount)}
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-xs text-[#64748B] min-w-[180px] max-w-[280px] leading-snug">
                    <div>{row.ghi_chu || (row.ghi_chu_no ? '' : '—')}</div>
                    {row.ghi_chu_no && (
                      <div className="mt-0.5 text-[11px] font-medium text-[#BE123C]">
                        Nợ: {row.ghi_chu_no}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {links.length === 0 ? (
                      <span className="text-[#94A3B8]">—</span>
                    ) : links.length === 1 ? (
                      <a
                        href={links[0].url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={
                          links[0].label
                            ? `${links[0].label} — ${links[0].url}`
                            : links[0].url
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] hover:underline max-w-[170px]"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{links[0].label || 'Mở link'}</span>
                      </a>
                    ) : (
                      <div className="flex flex-col gap-1">
                        {links.map((item, linkIdx) => (
                          <a
                            key={`${item.url}-${linkIdx}`}
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={
                              item.label ? `${item.label} — ${item.url}` : item.url
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] hover:underline max-w-[170px]"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {item.label || `Link ${linkIdx + 1}`}
                            </span>
                          </a>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-center whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {debt.isDebt && (
                        <button
                          type="button"
                          onClick={() => onOpenDebtPayment(originalIndex)}
                          title="Thu tiền / Cập nhật công nợ"
                          aria-label={`Thu tiền công nợ ${row.ten_cty}`}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] hover:bg-[#DCFCE7] rounded-md transition-colors"
                        >
                          <Banknote className="w-3.5 h-3.5 shrink-0" />
                          <span>Thu tiền</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDuplicate(originalIndex)}
                        title="Nhân bản dòng công việc"
                        aria-label={`Nhân bản ${row.ten_cty}`}
                        className="p-1.5 text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onEdit(originalIndex)}
                        title="Chỉnh sửa"
                        aria-label={`Chỉnh sửa ${row.ten_cty}`}
                        className="p-1.5 text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(originalIndex)}
                        title="Xóa"
                        aria-label={`Xóa ${row.ten_cty}`}
                        className="p-1.5 text-[#475569] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
                  );
                }
              )
            )}
          </tbody>
        </table>
      </div>

      {/* Pinned Bottom Summary Footer (Flush with Viewport Bottom) */}
      {filteredItems.length > 0 && (
        <div className="shrink-0 bg-[#F8FAFC] border-t-2 border-[#CBD5E1] px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[13px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
            <span className="font-bold text-[13px] text-[#0F172A] tracking-wide">
              TỔNG CỘNG:
            </span>
            <span>
              <span className="font-mono tabular-nums font-bold text-[#0F172A]">
                {filteredItems.length}
              </span>{' '}
              hồ sơ đang hiển thị
              {filteredItems.length !== jobs.length && (
                <span> (trên tổng {jobs.length} hồ sơ)</span>
              )}
            </span>
            {filteredRemainingDebt > 0 && (
              <span className="text-[#BE123C] font-semibold">
                · Còn nợ tồn đọng:{' '}
                <span className="font-mono tabular-nums">
                  {formatFee(filteredRemainingDebt)} VNĐ
                </span>
              </span>
            )}
          </div>

          <div className="flex items-baseline gap-2 ml-auto whitespace-nowrap">
            <span className="text-xs font-medium text-[#64748B]">Tổng phí:</span>
            <span className="font-mono tabular-nums text-[15px] font-bold text-[#1D4ED8]">
              {formatFee(totalFee)}
            </span>
            <span className="text-xs font-medium text-[#64748B]">VNĐ</span>
          </div>
        </div>
      )}
    </div>
  );
};
