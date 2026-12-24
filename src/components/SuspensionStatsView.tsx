import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BellRing,
  CalendarClock,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  FileX2,
  FolderOpen,
  Link2,
  MessageSquareText,
  Pencil,
  PlayCircle,
  RotateCcw,
  Search,
  Split,
  UserPlus,
} from 'lucide-react';
import {
  AccountingClient,
  CompanyClosureRecord,
  JobRecord,
  ToastItem,
} from '../types';
import { normalizeMst } from '../utils/accountingHelpers';
import {
  formatDateDisplay,
  formatFee,
  removeVietnameseTones,
} from '../utils/formatters';
import {
  buildCustomerReminderMessage,
  buildRenewalJobDraft,
  buildSuspensionCompanySummaries,
  extractSuspensionJobs,
  SUSPENSION_WARNING_OPTIONS,
  SuspensionCompanySummary,
  SuspensionWarningDays,
} from '../utils/suspensionStats';
import { exportSuspensionReportToExcel } from '../utils/exportUtils';
import {
  buildCompanyDispositionMap,
  ResolvedCompanyDisposition,
} from '../utils/taxSuspensionTracker';

export type SuspensionStatsStatusFilter =
  | 'all'
  | 'needs_contact'
  | 'expiring_soon'
  | 'expired'
  | 'non_continuous'
  | 'two_years'
  | 'unknown_period'
  | 'missing_link'
  | 'closed';

type SortField = 'totalDays' | 'jobCount' | 'mst' | 'ten_cty' | 'latestEnd';
type SortDir = 'asc' | 'desc';

interface SuspensionStatsViewProps {
  jobs: JobRecord[];
  accountingClients?: AccountingClient[];
  companyClosures?: CompanyClosureRecord[];
  isLoading: boolean;
  warningDays: SuspensionWarningDays;
  onChangeWarningDays: (days: SuspensionWarningDays) => void;
  initialStatusFilter?: SuspensionStatsStatusFilter;
  onConsumeInitialFilter?: () => void;
  onEditJob: (originalIndex: number) => void;
  onCreateRenewalJob: (draft: JobRecord) => void;
  onQuickAddToTaxTracking?: (summary: SuspensionCompanySummary) => void;
  onViewTaxTracking?: (mst: string) => void;
  onOpenClosureModal?: (
    summary: SuspensionCompanySummary,
    disposition: ResolvedCompanyDisposition | null
  ) => void;
  onRestoreCompany?: (mst: string, ten_cty: string) => Promise<void>;
  onNavigateJobs: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

function getSourceShortLabel(source: 'noi_dung' | 'ghi_chu' | 'both' | 'none'): string {
  switch (source) {
    case 'noi_dung':
      return 'Nội dung CV';
    case 'ghi_chu':
      return 'Ghi chú';
    case 'both':
      return 'Nội dung & Ghi chú';
    default:
      return '';
  }
}

export const SuspensionStatsView: React.FC<SuspensionStatsViewProps> = ({
  jobs,
  accountingClients = [],
  companyClosures = [],
  isLoading,
  warningDays,
  onChangeWarningDays,
  initialStatusFilter,
  onConsumeInitialFilter,
  onEditJob,
  onCreateRenewalJob,
  onQuickAddToTaxTracking,
  onViewTaxTracking,
  onOpenClosureModal,
  onRestoreCompany,
  onNavigateJobs,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [profileTypeFilter, setProfileTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<SuspensionStatsStatusFilter>('all');
  const [sortField, setSortField] = useState<SortField>('totalDays');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [copiedReminderKey, setCopiedReminderKey] = useState<string | null>(null);
  const [restoringMst, setRestoringMst] = useState<string | null>(null);

  useEffect(() => {
    if (initialStatusFilter && initialStatusFilter !== 'all') {
      setStatusFilter(initialStatusFilter);
      if (
        initialStatusFilter === 'needs_contact' ||
        initialStatusFilter === 'expiring_soon' ||
        initialStatusFilter === 'expired'
      ) {
        setSortField('latestEnd');
        setSortDir('asc');
      }
      onConsumeInitialFilter?.();
    }
  }, [initialStatusFilter, onConsumeInitialFilter]);

  const allSuspensionJobs = useMemo(() => extractSuspensionJobs(jobs), [jobs]);

  const accountingClientByMst = useMemo(() => {
    const map = new Map<string, AccountingClient>();
    for (const c of accountingClients) {
      const key = normalizeMst(c.mst);
      if (key && !map.has(key)) map.set(key, c);
    }
    return map;
  }, [accountingClients]);

  const profileTypeOptions = useMemo(() => {
    const map = new Map<string, number>();
    allSuspensionJobs.forEach((item) => {
      const label = item.job.loai_hs?.trim() || 'Tạm ngưng';
      map.set(label, (map.get(label) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [allSuspensionJobs]);

  const jobsByProfileType = useMemo(() => {
    if (profileTypeFilter === 'all') return allSuspensionJobs;
    return allSuspensionJobs.filter(
      (item) => (item.job.loai_hs?.trim() || 'Tạm ngưng') === profileTypeFilter
    );
  }, [allSuspensionJobs, profileTypeFilter]);

  const allCompanySummaries = useMemo(
    () => buildSuspensionCompanySummaries(jobsByProfileType, warningDays),
    [jobsByProfileType, warningDays]
  );

  const dispositionMap = useMemo(
    () => buildCompanyDispositionMap(jobs, accountingClients, companyClosures),
    [jobs, accountingClients, companyClosures]
  );

  const globalCounts = useMemo(() => {
    let activeTotal = 0;
    let expiringSoon = 0;
    let expired = 0;
    let nonContinuous = 0;
    let twoYears = 0;
    let closed = 0;
    for (const g of allCompanySummaries) {
      const disp = g.mst ? dispositionMap.get(normalizeMst(g.mst)) || null : null;
      if (disp?.stopsSuspensionAlerts) {
        closed++;
        continue;
      }
      activeTotal++;
      if (g.expiryAlert.level === 'expiring_soon') expiringSoon++;
      if (g.expiryAlert.level === 'expired') expired++;
      if (g.isNonContinuous) nonContinuous++;
      if (g.isTwoYearsOrMore) twoYears++;
    }
    return {
      activeTotal,
      expiringSoon,
      expired,
      needsContact: expiringSoon + expired,
      nonContinuous,
      twoYears,
      closed,
    };
  }, [allCompanySummaries, dispositionMap]);

  const filteredSummaries = useMemo(() => {
    const query = removeVietnameseTones(search.trim().toLowerCase());

    const filtered = allCompanySummaries.filter((group) => {
      const disp = group.mst ? dispositionMap.get(normalizeMst(group.mst)) || null : null;
      const isClosed = Boolean(disp?.stopsSuspensionAlerts);

      if (statusFilter === 'closed') {
        if (!isClosed) return false;
      } else {
        if (isClosed) return false;
        if (statusFilter === 'needs_contact' && !group.expiryAlert.needsContact) return false;
        if (statusFilter === 'expiring_soon' && group.expiryAlert.level !== 'expiring_soon') {
          return false;
        }
        if (statusFilter === 'expired' && group.expiryAlert.level !== 'expired') return false;
        if (statusFilter === 'non_continuous' && !group.isNonContinuous) return false;
        if (statusFilter === 'two_years' && !group.isTwoYearsOrMore) return false;
        if (statusFilter === 'unknown_period' && !group.hasUnknownPeriod) return false;
        if (statusFilter === 'missing_link' && !group.hasMissingLinks) return false;
      }

      if (query) {
        const haystack = [
          group.mst,
          group.ten_cty,
          group.ten_khach,
          group.fone,
          group.continuityLabel,
          group.periodsSummaryLabel,
          group.gapsSummaryLabel,
          group.totalDurationLabel,
          group.longestContinuousDurationLabel,
          group.expiryAlert.label,
          disp?.label || '',
          disp?.note || '',
          ...group.jobs.flatMap((j) => [
            j.job.loai_hs,
            j.job.noi_dung,
            j.job.ghi_chu,
            j.period.periodLabel,
          ]),
        ].join(' ');
        if (!removeVietnameseTones(haystack.toLowerCase()).includes(query)) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'totalDays') {
        cmp = a.totalDays - b.totalDays;
        if (cmp === 0) cmp = a.ten_cty.localeCompare(b.ten_cty, 'vi');
      } else if (sortField === 'jobCount') {
        cmp = a.jobCount - b.jobCount;
      } else if (sortField === 'mst') {
        cmp = (a.mst || '').localeCompare(b.mst || '', 'vi', { numeric: true });
      } else if (sortField === 'ten_cty') {
        cmp = a.ten_cty.localeCompare(b.ten_cty, 'vi');
      } else if (sortField === 'latestEnd') {
        const ta = a.latestEnd?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const tb = b.latestEnd?.getTime() ?? Number.MAX_SAFE_INTEGER;
        cmp = ta - tb;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return sorted;
  }, [allCompanySummaries, dispositionMap, search, statusFilter, sortField, sortDir]);

  const kpis = useMemo(() => {
    const totalCompanies = filteredSummaries.length;
    const totalJobs = filteredSummaries.reduce((sum, g) => sum + g.jobCount, 0);
    const jobsWithLinks = filteredSummaries.reduce(
      (sum, g) => sum + g.jobs.filter((j) => j.links.length > 0).length,
      0
    );
    const expiringSoon = filteredSummaries.filter(
      (g) => g.expiryAlert.level === 'expiring_soon'
    ).length;
    const expired = filteredSummaries.filter((g) => g.expiryAlert.level === 'expired').length;
    const twoYearsOrMore = filteredSummaries.filter((g) => g.isTwoYearsOrMore).length;
    const nonContinuousCount = filteredSummaries.filter((g) => g.isNonContinuous).length;
    const unknownPeriodCompanies = filteredSummaries.filter((g) => g.hasUnknownPeriod).length;
    const totalFee = filteredSummaries.reduce((sum, g) => sum + g.totalFee, 0);
    return {
      totalCompanies,
      totalJobs,
      jobsWithLinks,
      expiringSoon,
      expired,
      needsContact: expiringSoon + expired,
      twoYearsOrMore,
      nonContinuousCount,
      unknownPeriodCompanies,
      totalFee,
    };
  }, [filteredSummaries]);

  const hasActiveFilters =
    Boolean(search.trim()) || profileTypeFilter !== 'all' || statusFilter !== 'all';

  const getGroupKey = (group: SuspensionCompanySummary, index: number) =>
    group.mst ? `mst:${group.mst}` : `no-mst:${index}:${group.ten_cty}`;

  const allExpanded =
    filteredSummaries.length > 0 &&
    filteredSummaries.every((g, idx) => expandedKeys.has(getGroupKey(g, idx)));

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedKeys(new Set());
    } else {
      setExpandedKeys(new Set(filteredSummaries.map((g, idx) => getGroupKey(g, idx))));
    }
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'totalDays' || field === 'jobCount' ? 'desc' : 'asc');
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

  const handleCopyUrl = (url: string, label?: string) => {
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedUrl(url);
      onNotify('Đã sao chép link tải hồ sơ', 'success', label || url);
      window.setTimeout(() => {
        setCopiedUrl((prev) => (prev === url ? null : prev));
      }, 2000);
    });
  };

  const handleCopyReminder = (group: SuspensionCompanySummary, key: string) => {
    const message = buildCustomerReminderMessage(group);
    navigator.clipboard?.writeText(message).then(() => {
      setCopiedReminderKey(key);
      onNotify(
        'Đã sao chép tin nhắn nhắc khách hàng',
        'success',
        `${group.ten_cty}${group.fone ? ` · SĐT ${group.fone}` : ''}`
      );
      window.setTimeout(() => {
        setCopiedReminderKey((prev) => (prev === key ? null : prev));
      }, 2200);
    });
  };

  const handleCreateRenewal = (group: SuspensionCompanySummary) => {
    const draft = buildRenewalJobDraft(group);
    onCreateRenewalJob(draft);
  };

  const handleExportAll = () => {
    if (filteredSummaries.length === 0) {
      onNotify('Chưa có dữ liệu tạm ngưng để kết xuất', 'warning');
      return;
    }
    exportSuspensionReportToExcel(filteredSummaries);
    onNotify(
      'Đã kết xuất báo cáo Excel 2 sheet',
      'success',
      `${filteredSummaries.length} doanh nghiệp · ${kpis.totalJobs} đợt tạm ngưng kèm link tải file.`
    );
  };

  const handleExportSingleCompany = (group: SuspensionCompanySummary) => {
    exportSuspensionReportToExcel([group], { singleMst: group.mst || undefined });
    onNotify(
      `Đã kết xuất báo cáo tạm ngưng MST ${group.mst || '(Chưa có MST)'}`,
      'success',
      `${group.ten_cty} · ${group.jobCount} đợt tạm ngưng`
    );
  };

  const resetFilters = () => {
    setSearch('');
    setProfileTypeFilter('all');
    setStatusFilter('all');
  };

  const statusFilterOptions: Array<{
    value: SuspensionStatsStatusFilter;
    label: string;
    count?: number;
    tone?: 'danger' | 'warning' | 'indigo';
  }> = [
    { value: 'all', label: 'Đang theo dõi', count: globalCounts.activeTotal },
    {
      value: 'needs_contact',
      label: 'Cần liên hệ',
      count: globalCounts.needsContact,
      tone: globalCounts.expired > 0 ? 'danger' : 'warning',
    },
    {
      value: 'expiring_soon',
      label: `Sắp hết hạn (${warningDays}ng)`,
      count: globalCounts.expiringSoon,
      tone: 'warning',
    },
    {
      value: 'expired',
      label: 'Quá hạn',
      count: globalCounts.expired,
      tone: 'danger',
    },
    { value: 'non_continuous', label: 'Không liên tục', count: globalCounts.nonContinuous },
    { value: 'two_years', label: 'Liên tục ≥ 2 năm', count: globalCounts.twoYears },
    { value: 'unknown_period', label: 'Chưa rõ ngày' },
    { value: 'missing_link', label: 'Thiếu link' },
    {
      value: 'closed',
      label: 'Giải thể / Bỏ luôn',
      count: globalCounts.closed,
      tone: 'indigo',
    },
  ];

  const renderExpiryAndTimelineStatus = (
    group: SuspensionCompanySummary,
    disposition: ResolvedCompanyDisposition | null
  ) => {
    if (disposition?.stopsSuspensionAlerts) {
      const toneClass =
        disposition.outcome === 'dang_giai_the'
          ? 'text-[#4338CA]'
          : disposition.outcome === 'bo_luon'
          ? 'text-[#9F1239]'
          : 'text-[#475569]';
      return (
        <span className={`inline-flex items-center gap-1 text-[11.5px] font-semibold ${toneClass}`}>
          <FileX2 className="w-3.5 h-3.5 shrink-0" />
          <span className="tabular-nums">
            {disposition.label}
            {disposition.effectiveDate
              ? ` (${formatDateDisplay(disposition.effectiveDate)})`
              : ''}
            {` · ${disposition.sourceLabel}`}
          </span>
        </span>
      );
    }

    const alert = group.expiryAlert;

    if (alert.level === 'expired') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#DC2626]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="tabular-nums">
            {alert.label} (hết {alert.endDateLabel}) · Cần liên hệ khách
          </span>
        </span>
      );
    }

    if (alert.level === 'expiring_soon') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#D97706]">
          <BellRing className="w-3.5 h-3.5 shrink-0" />
          <span className="tabular-nums">
            {alert.label} ({alert.endDateLabel}) · Cần liên hệ khách
          </span>
        </span>
      );
    }

    if (group.timelineStatus === 'active') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#16A34A]">
          <Clock className="w-3 h-3 shrink-0" />
          <span>
            Đang tạm ngưng ({alert.label})
          </span>
        </span>
      );
    }

    if (group.timelineStatus === 'upcoming') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#1D4ED8]">
          <CalendarClock className="w-3 h-3 shrink-0" />
          <span>{group.timelineStatusLabel}</span>
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#D97706]">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>{group.timelineStatusLabel}</span>
      </span>
    );
  };

  return (
    <div className="min-h-[calc(100vh-4rem-12px)] lg:h-[calc(100vh-4rem-12px)] flex flex-col gap-3">
      {/* KPI Summary Strip */}
      <div className="shrink-0 grid grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-1">
          <div className="text-xs font-medium text-[#64748B]">Doanh nghiệp tạm ngưng</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#0F172A]">
              {kpis.totalCompanies}
            </span>
            <span className="text-xs text-[#64748B]">MST</span>
          </div>
          <div className="text-[11.5px] text-[#64748B] tabular-nums">
            {hasActiveFilters
              ? `Đang lọc từ ${allCompanySummaries.length} MST`
              : `Tổng hợp từ Công việc & Khách hàng`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === 'needs_contact' ? 'all' : 'needs_contact');
            setSortField('latestEnd');
            setSortDir('asc');
          }}
          className={`text-left rounded-xl p-4 space-y-1 border transition-colors ${
            globalCounts.needsContact > 0
              ? 'bg-[#FFFBEB]/60 border-[#FDE68A] hover:border-[#F59E0B]'
              : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="text-xs font-medium text-[#64748B] flex items-center justify-between gap-2">
            <span className={globalCounts.needsContact > 0 ? 'text-[#B45309] font-semibold' : ''}>
              Cần liên hệ khách hàng
            </span>
            <BellRing
              className={`w-3.5 h-3.5 shrink-0 ${
                globalCounts.expired > 0
                  ? 'text-[#DC2626]'
                  : globalCounts.expiringSoon > 0
                  ? 'text-[#D97706]'
                  : 'text-[#94A3B8]'
              }`}
            />
          </div>
          <div className="flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                globalCounts.expired > 0
                  ? 'text-[#DC2626]'
                  : globalCounts.expiringSoon > 0
                  ? 'text-[#D97706]'
                  : 'text-[#16A34A]'
              }`}
            >
              {globalCounts.needsContact}
            </span>
            <span className="text-xs text-[#64748B]">DN (ngưỡng {warningDays} ngày)</span>
          </div>
          <div className="text-[11.5px] text-[#64748B] tabular-nums">
            Sắp hết hạn: <strong className="text-[#D97706] font-semibold">{globalCounts.expiringSoon}</strong>
            <span className="text-[#CBD5E1] mx-1.5" aria-hidden="true">·</span>
            Quá hạn: <strong className="text-[#DC2626] font-semibold">{globalCounts.expired}</strong>
          </div>
        </button>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-1">
          <div className="text-xs font-medium text-[#64748B]">Liên tục từ 2 năm trở lên</div>
          <div className="flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                kpis.twoYearsOrMore > 0 ? 'text-[#DC2626]' : 'text-[#0F172A]'
              }`}
            >
              {kpis.twoYearsOrMore}
            </span>
            <span className="text-xs text-[#64748B]">doanh nghiệp</span>
          </div>
          <div className="text-[11.5px] text-[#64748B] tabular-nums">
            Không liên tục: <strong className="text-[#4338CA] font-medium">{kpis.nonContinuousCount}</strong> DN
            <span className="text-[#CBD5E1] mx-1.5" aria-hidden="true">·</span>
            Chưa rõ ngày: <strong className="text-[#334155] font-medium">{kpis.unknownPeriodCompanies}</strong>
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-1">
          <div className="text-xs font-medium text-[#64748B]">Tổng đợt hồ sơ tạm ngưng</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-[#1D4ED8]">
              {kpis.totalJobs}
            </span>
            <span className="text-xs text-[#64748B]">hồ sơ</span>
          </div>
          <div className="text-[11.5px] text-[#64748B] tabular-nums">
            <span className="text-[#16A34A] font-medium">{kpis.jobsWithLinks}</span>/{kpis.totalJobs} hồ sơ đã gắn link tải
          </div>
        </div>
      </div>

      {/* Main Analytics Table Card */}
      <div className="flex-1 min-h-[380px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Toolbar */}
        <div className="p-4 border-b border-[#E2E8F0] space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm MST, tên công ty, khách hàng, nội dung, ghi chú..."
                className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Quick 30 / 60 / 90 day warning threshold selector */}
              <div className="inline-flex items-center gap-1.5 px-2 py-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                <span className="text-[11.5px] font-medium text-[#64748B] pl-1 whitespace-nowrap">
                  Cảnh báo trước:
                </span>
                <div className="inline-flex items-center gap-0.5">
                  {SUSPENSION_WARNING_OPTIONS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => onChangeWarningDays(days)}
                      className={`px-2 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        warningDays === days
                          ? 'bg-white text-[#1D4ED8] font-semibold shadow-xs border border-[#E2E8F0]'
                          : 'text-[#475569] hover:text-[#0F172A] font-medium'
                      }`}
                    >
                      {days} ngày
                    </button>
                  ))}
                </div>
              </div>

              {profileTypeOptions.length > 1 && (
                <select
                  value={profileTypeFilter}
                  onChange={(e) => setProfileTypeFilter(e.target.value)}
                  aria-label="Lọc theo loại hồ sơ tạm ngưng"
                  className="px-3 py-2 text-xs font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#334155] focus:outline-none focus:border-[#1D4ED8] max-w-[200px]"
                >
                  <option value="all">
                    Tất cả loại tạm ngưng ({allSuspensionJobs.length})
                  </option>
                  {profileTypeOptions.map(([label, count]) => (
                    <option key={label} value={label}>
                      {label} ({count})
                    </option>
                  ))}
                </select>
              )}

              {filteredSummaries.length > 0 && (
                <button
                  type="button"
                  onClick={toggleExpandAll}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {allExpanded ? (
                    <>
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      <span>Thu gọn</span>
                    </>
                  ) : (
                    <>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      <span>Mở rộng</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={filteredSummaries.length === 0}
                onClick={handleExportAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span>Kết xuất báo cáo Excel</span>
              </button>
            </div>
          </div>

          {/* Interactive Status Filter Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
              {statusFilterOptions.map((opt) => {
                const active = statusFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setStatusFilter(opt.value)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#1D4ED8] font-semibold shadow-xs border border-[#E2E8F0]'
                        : 'text-[#475569] hover:text-[#0F172A] font-medium'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {typeof opt.count === 'number' && opt.count > 0 && (
                      <span
                        className={`font-mono tabular-nums text-[11px] font-semibold ${
                          active
                            ? 'text-[#1D4ED8]'
                            : opt.tone === 'danger'
                            ? 'text-[#DC2626]'
                            : opt.tone === 'warning'
                            ? 'text-[#D97706]'
                            : opt.tone === 'indigo'
                            ? 'text-[#4338CA]'
                            : 'text-[#64748B]'
                        }`}
                      >
                        {opt.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Xóa bộ lọc</span>
              </button>
            )}
          </div>
        </div>

        {/* Table Body */}
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B] tracking-wide">
                <th className="py-2.5 pl-4 pr-1 w-9" aria-label="Mở rộng" />
                <th className="py-2.5 px-3 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => toggleSort('mst')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] uppercase"
                  >
                    <span>Mã số thuế</span>
                    {renderSortIcon('mst')}
                  </button>
                </th>
                <th className="py-2.5 px-3 min-w-[220px]">
                  <button
                    type="button"
                    onClick={() => toggleSort('ten_cty')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] uppercase"
                  >
                    <span>Doanh nghiệp</span>
                    {renderSortIcon('ten_cty')}
                  </button>
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('jobCount')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] uppercase ml-auto"
                  >
                    <span>Số đợt</span>
                    {renderSortIcon('jobCount')}
                  </button>
                </th>
                <th className="py-2.5 px-3 min-w-[260px]">
                  <button
                    type="button"
                    onClick={() => toggleSort('latestEnd')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] uppercase"
                  >
                    <span>Các giai đoạn & Cảnh báo hạn</span>
                    {renderSortIcon('latestEnd')}
                  </button>
                </th>
                <th className="py-2.5 px-3 whitespace-nowrap text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('totalDays')}
                    className="inline-flex items-center gap-1 hover:text-[#0F172A] uppercase ml-auto"
                  >
                    <span>Tổng thời gian</span>
                    {renderSortIcon('totalDays')}
                  </button>
                </th>
                <th className="py-2.5 pl-3 pr-4 whitespace-nowrap text-right uppercase">
                  Liên hệ · Link · Xuất
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-[13px]">
              {isLoading ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={`sk-${idx}`} className="animate-pulse">
                    <td className="py-3.5 pl-4 pr-1">
                      <div className="w-4 h-4 bg-[#E2E8F0] rounded" />
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="w-24 h-4 bg-[#E2E8F0] rounded" />
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="w-56 h-4 bg-[#E2E8F0] rounded mb-1.5" />
                      <div className="w-32 h-3 bg-[#F1F5F9] rounded" />
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="w-8 h-4 bg-[#E2E8F0] rounded ml-auto" />
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="w-44 h-4 bg-[#E2E8F0] rounded mb-1.5" />
                      <div className="w-28 h-3 bg-[#F1F5F9] rounded" />
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="w-20 h-4 bg-[#E2E8F0] rounded ml-auto" />
                    </td>
                    <td className="py-3.5 pl-3 pr-4">
                      <div className="w-28 h-6 bg-[#E2E8F0] rounded ml-auto" />
                    </td>
                  </tr>
                ))
              ) : allSuspensionJobs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-16 px-4 text-center">
                    <FolderOpen className="w-9 h-9 text-[#CBD5E1] mx-auto mb-3" />
                    <p className="text-sm font-semibold text-[#0F172A]">
                      Chưa tìm thấy hồ sơ tạm ngưng nào trong Công việc & Khách hàng
                    </p>
                    <p className="text-xs text-[#64748B] max-w-md mx-auto mt-1.5 leading-relaxed">
                      Hệ thống tự động lọc các công việc có cột <strong>Loại hồ sơ</strong> chứa từ khóa &ldquo;Tạm ngưng&rdquo; (ví dụ: Tạm ngưng, Gia hạn tạm ngưng, Tạm ngưng kinh doanh).
                    </p>
                    <button
                      type="button"
                      onClick={onNavigateJobs}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap"
                    >
                      <span>Mở Công việc & Khách hàng</span>
                    </button>
                  </td>
                </tr>
              ) : filteredSummaries.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-4 text-center space-y-2">
                    <p className="text-xs font-semibold text-[#334155]">
                      Không có doanh nghiệp nào phù hợp với bộ lọc hiện tại
                    </p>
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Xóa bộ lọc</span>
                    </button>
                  </td>
                </tr>
              ) : (
                filteredSummaries.map((group, idx) => {
                  const key = getGroupKey(group, idx);
                  const isExpanded = expandedKeys.has(key);
                  const nm = group.mst ? normalizeMst(group.mst) : '';
                  const linkedAccClient = nm ? accountingClientByMst.get(nm) : undefined;
                  const disposition = nm ? dispositionMap.get(nm) || null : null;
                  const isClosed = Boolean(disposition?.stopsSuspensionAlerts);
                  const rowToneClass = isExpanded
                    ? 'bg-[#EFF6FF]/45'
                    : isClosed
                    ? 'bg-[#F8FAFC]/80 hover:bg-[#F1F5F9]/80'
                    : group.expiryAlert.level === 'expired'
                    ? 'bg-[#FFF1F2]/40 hover:bg-[#FFF1F2]/70'
                    : group.expiryAlert.level === 'expiring_soon'
                    ? 'bg-[#FFFBEB]/45 hover:bg-[#FFFBEB]/80'
                    : 'hover:bg-[#F8FAFC]';

                  return (
                    <React.Fragment key={key}>
                      <tr
                        onClick={() => toggleExpand(key)}
                        className={`cursor-pointer transition-colors ${rowToneClass}`}
                      >
                        <td className="py-3 pl-4 pr-1 align-top">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(key);
                            }}
                            aria-label={isExpanded ? 'Thu gọn chi tiết' : 'Mở rộng chi tiết'}
                            className="p-0.5 text-[#64748B] hover:text-[#1D4ED8] rounded"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </button>
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <div className="font-mono tabular-nums font-semibold text-[#1D4ED8]">
                            {group.mst || '—'}
                          </div>
                          {group.profileTypes.length > 0 && (
                            <div
                              className="text-[11px] text-[#64748B] mt-0.5 truncate max-w-[140px]"
                              title={group.profileTypes.join(', ')}
                            >
                              {group.profileTypes.join(' · ')}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top max-w-[290px]">
                          <div className="font-medium text-[#0F172A] leading-snug">
                            {group.ten_cty}
                          </div>
                          {(group.ten_khach || group.fone) && (
                            <div className="text-[11.5px] text-[#64748B] mt-0.5 flex flex-wrap items-center gap-x-1.5">
                              {group.ten_khach && <span>{group.ten_khach}</span>}
                              {group.ten_khach && group.fone && (
                                <span aria-hidden="true">·</span>
                              )}
                              {group.fone && (
                                <span className="font-mono tabular-nums text-[#334155] font-medium">
                                  {group.fone}
                                </span>
                              )}
                            </div>
                          )}
                          {isClosed && disposition ? (
                            <div className="text-[11px] text-[#475569] mt-0.5 leading-snug">
                              <span
                                className={`font-semibold ${
                                  disposition.outcome === 'dang_giai_the'
                                    ? 'text-[#4338CA]'
                                    : disposition.outcome === 'bo_luon'
                                    ? 'text-[#9F1239]'
                                    : 'text-[#475569]'
                                }`}
                              >
                                {disposition.label}
                              </span>
                              {disposition.note ? ` · ${disposition.note}` : ''}
                              {disposition.outcome === 'dang_giai_the'
                                ? ' · Vẫn theo dõi quyết toán thuế'
                                : ' · Đã tắt cảnh báo liên hệ'}
                            </div>
                          ) : linkedAccClient ? (
                            <div className="text-[11px] font-medium text-[#15803D] mt-0.5">
                              Đã theo dõi kê khai thuế ({linkedAccClient.trang_thai})
                            </div>
                          ) : group.expiryAlert.needsContact ? (
                            <div className="text-[11px] font-medium text-[#B45309] mt-0.5">
                              Chưa có trong theo dõi kê khai thuế
                            </div>
                          ) : null}
                        </td>

                        <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                          <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
                            {group.jobCount}
                          </span>
                          <span className="text-xs text-[#64748B] ml-1">đợt</span>
                        </td>

                        <td className="py-3 px-3 align-top">
                          {group.isNonContinuous ? (
                            <div className="space-y-0.5">
                              {group.chains.map((chain) => (
                                <div
                                  key={chain.chainIndex}
                                  className="flex flex-wrap items-baseline gap-x-1.5 text-[12.5px] leading-snug"
                                >
                                  <span className="text-[11px] font-semibold text-[#64748B] whitespace-nowrap">
                                    Chuỗi {chain.chainIndex}:
                                  </span>
                                  <span className="font-mono tabular-nums text-[#0F172A]">
                                    {chain.periodLabel}
                                  </span>
                                  <span
                                    className={`text-[11.5px] font-medium tabular-nums ${
                                      chain.isTwoYearsOrMore ? 'text-[#DC2626]' : 'text-[#475569]'
                                    }`}
                                  >
                                    ({chain.durationLabel})
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="font-mono tabular-nums text-[12.5px] text-[#0F172A] leading-snug">
                              {group.periodsSummaryLabel}
                            </div>
                          )}

                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {renderExpiryAndTimelineStatus(group, disposition)}
                            {group.isNonContinuous ? (
                              <>
                                <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#4338CA]">
                                  <Split className="w-3 h-3 shrink-0" />
                                  <span>
                                    Không liên tục ({group.chains.length} chuỗi · gián đoạn {group.gaps.length} lần)
                                  </span>
                                </span>
                              </>
                            ) : group.chains.length === 1 ? (
                              <>
                                <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                                <span className="text-[11px] text-[#64748B]">Liên tục</span>
                              </>
                            ) : null}
                            {group.hasYearEstimate && (
                              <>
                                <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                                <span className="text-[11px] text-[#D97706]">
                                  Có ước tính theo năm
                                </span>
                              </>
                            )}
                            {group.hasUnknownPeriod && (
                              <>
                                <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                                <span className="text-[11px] text-[#D97706]">
                                  Có đợt chưa rõ ngày
                                </span>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                          <div
                            className={`font-semibold tabular-nums ${
                              group.isTwoYearsOrMore
                                ? 'text-[#DC2626]'
                                : group.totalDays > 0
                                ? 'text-[#0F172A]'
                                : 'text-[#D97706]'
                            }`}
                          >
                            {group.totalDurationLabel}
                          </div>
                          {group.totalDays > 0 && (
                            <div className="text-[11.5px] font-mono tabular-nums text-[#64748B] mt-0.5">
                              {group.totalDays.toLocaleString('vi-VN')} ngày
                              {group.isNonContinuous ? ' (lũy kế)' : ''}
                            </div>
                          )}
                          {group.isNonContinuous && group.longestContinuousDays > 0 && (
                            <div
                              className={`text-[11px] tabular-nums mt-0.5 ${
                                group.isTwoYearsOrMore
                                  ? 'text-[#DC2626] font-medium'
                                  : 'text-[#334155]'
                              }`}
                            >
                              Liên tục dài nhất: <strong>{group.longestContinuousDurationLabel}</strong>
                            </div>
                          )}
                          {group.isTwoYearsOrMore && (
                            <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-[#DC2626] mt-0.5">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>Liên tục ≥ 2 năm</span>
                            </div>
                          )}
                        </td>

                        <td
                          className="py-3 pl-3 pr-4 align-top text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {!isClosed && group.expiryAlert.needsContact && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleCopyReminder(group, key)}
                                  title="Sao chép mẫu tin nhắn nhắc khách hàng qua Zalo/SMS"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#B45309] bg-[#FFFBEB] hover:bg-[#FEF3C7] border border-[#FDE68A] rounded-md transition-colors whitespace-nowrap shrink-0"
                                >
                                  {copiedReminderKey === key ? (
                                    <Check className="w-3 h-3 text-[#16A34A] shrink-0" />
                                  ) : (
                                    <MessageSquareText className="w-3 h-3 shrink-0" />
                                  )}
                                  <span>{copiedReminderKey === key ? 'Đã chép' : 'Nhắc khách'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCreateRenewal(group)}
                                  title="Tạo nhanh hồ sơ gia hạn tạm ngưng cho chu kỳ tiếp theo"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
                                >
                                  <CalendarPlus className="w-3 h-3 shrink-0" />
                                  <span>Gia hạn</span>
                                </button>
                              </>
                            )}

                            {isClosed && disposition?.isManual && onRestoreCompany && group.mst && (
                              <button
                                type="button"
                                disabled={restoringMst === nm}
                                onClick={async () => {
                                  setRestoringMst(nm);
                                  try {
                                    await onRestoreCompany(group.mst, group.ten_cty);
                                  } finally {
                                    setRestoringMst(null);
                                  }
                                }}
                                title="Khôi phục lại theo dõi hết hạn tạm ngưng"
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                              >
                                <RotateCcw className="w-3 h-3 shrink-0" />
                                <span>
                                  {restoringMst === nm ? 'Đang khôi phục...' : 'Khôi phục'}
                                </span>
                              </button>
                            )}

                            {group.allLinks.length === 0 ? (
                              !group.expiryAlert.needsContact && !isClosed && (
                                <span className="text-xs text-[#94A3B8] mr-1">Chưa có link</span>
                              )
                            ) : group.allLinks.length === 1 ? (
                              <a
                                href={group.allLinks[0].url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={group.allLinks[0].label || group.allLinks[0].url}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-md transition-colors whitespace-nowrap shrink-0"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span>Tải HS</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => toggleExpand(key)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-md transition-colors whitespace-nowrap shrink-0"
                              >
                                <Link2 className="w-3 h-3 shrink-0" />
                                <span className="tabular-nums">{group.allLinks.length} link</span>
                              </button>
                            )}

                            {linkedAccClient && onViewTaxTracking ? (
                              <button
                                type="button"
                                onClick={() => onViewTaxTracking(group.mst)}
                                title="Mở Tiến độ Kê khai Thuế của doanh nghiệp này"
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-md transition-colors whitespace-nowrap shrink-0"
                              >
                                <FileCheck2 className="w-3 h-3 shrink-0" />
                                <span>Kê khai thuế</span>
                              </button>
                            ) : !linkedAccClient &&
                              onQuickAddToTaxTracking &&
                              group.mst &&
                              (!isClosed || disposition?.outcome === 'dang_giai_the') ? (
                              <button
                                type="button"
                                onClick={() => onQuickAddToTaxTracking(group)}
                                title="Thêm nhanh vào Khách hàng Kế toán để theo dõi tiến độ kê khai thuế"
                                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                  group.expiryAlert.needsContact || disposition?.outcome === 'dang_giai_the'
                                    ? 'text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1] border border-[#99F6E4]'
                                    : 'text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0]'
                                }`}
                              >
                                <UserPlus className="w-3 h-3 shrink-0" />
                                <span>Theo dõi thuế</span>
                              </button>
                            ) : null}

                            {onOpenClosureModal && group.mst && (
                              <button
                                type="button"
                                onClick={() => onOpenClosureModal(group, disposition)}
                                title={
                                  isClosed
                                    ? 'Đổi trạng thái Giải thể / Bỏ luôn hoặc khôi phục'
                                    : 'Đánh dấu Đang giải thể / Đã giải thể / Bỏ luôn'
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#475569] bg-white hover:bg-[#EEF2FF] hover:text-[#4338CA] border border-[#E2E8F0] rounded-md transition-colors whitespace-nowrap shrink-0"
                              >
                                <FileX2 className="w-3 h-3 shrink-0" />
                                <span>{isClosed ? 'Đổi TT' : 'Đóng HS'}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleExportSingleCompany(group)}
                              title={`Kết xuất báo cáo Excel riêng cho MST ${group.mst || group.ten_cty}`}
                              className="p-1.5 text-[#475569] hover:text-[#15803D] hover:bg-[#F0FDF4] rounded-md transition-colors"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expanded Per-Period Detail Panel */}
                      {isExpanded && (
                        <tr className="bg-[#F8FAFC]/80">
                          <td colSpan={7} className="px-4 py-3 sm:px-6 border-t border-[#E2E8F0]">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                              <div className="text-xs text-[#334155] flex flex-wrap items-center gap-y-1">
                                <span className="font-semibold text-[#0F172A]">
                                  Chi tiết {group.jobCount} đợt tạm ngưng
                                </span>
                                <span className="text-[#CBD5E1] mx-2" aria-hidden="true">·</span>
                                {group.isNonContinuous ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-[#4338CA]">
                                    <Split className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      Không liên tục ({group.chains.length} chuỗi · liên tục dài nhất {group.longestContinuousDurationLabel})
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-[#475569]">{group.continuityLabel}</span>
                                )}
                                <span className="text-[#CBD5E1] mx-2" aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  Tổng phí:{' '}
                                  <strong className="font-mono text-[#0F172A]">
                                    {formatFee(group.totalFee)} VNĐ
                                  </strong>
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {!isClosed && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyReminder(group, key)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#B45309] bg-[#FFFBEB] hover:bg-[#FEF3C7] border border-[#FDE68A] rounded-md transition-colors whitespace-nowrap shrink-0"
                                    >
                                      {copiedReminderKey === key ? (
                                        <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                                      ) : (
                                        <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                                      )}
                                      <span>
                                        {copiedReminderKey === key ? 'Đã chép tin nhắn' : 'Chép tin nhắc khách'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleCreateRenewal(group)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
                                    >
                                      <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                                      <span>Tạo hồ sơ gia hạn</span>
                                    </button>
                                  </>
                                )}
                                {onOpenClosureModal && group.mst && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenClosureModal(group, disposition)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#4338CA] bg-[#EEF2FF] hover:bg-[#E0E7FF] border border-[#C7D2FE] rounded-md transition-colors whitespace-nowrap shrink-0"
                                  >
                                    <FileX2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>{isClosed ? 'Cập nhật giải thể / bỏ luôn' : 'Đóng hồ sơ (Giải thể / Bỏ luôn)'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleExportSingleCompany(group)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-md transition-colors whitespace-nowrap shrink-0"
                                >
                                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                                  <span>Xuất Excel DN này</span>
                                </button>
                              </div>
                            </div>

                            <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                                    <th className="py-2 px-3 whitespace-nowrap">Đợt / Chuỗi</th>
                                    <th className="py-2 px-3 min-w-[200px]">Nội dung công việc</th>
                                    <th className="py-2 px-3 min-w-[160px]">Ghi chú</th>
                                    <th className="py-2 px-3 whitespace-nowrap">Thời gian trích xuất</th>
                                    <th className="py-2 px-3 whitespace-nowrap text-right">Thời lượng</th>
                                    <th className="py-2 px-3 whitespace-nowrap">Tiến độ · Ngày</th>
                                    <th className="py-2 px-3 min-w-[180px]">Link tải file hồ sơ</th>
                                    <th className="py-2 px-3 text-right whitespace-nowrap">Sửa</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#F1F5F9]">
                                  {group.jobs.map((item, jIdx) => {
                                    const sourceLabel = getSourceShortLabel(item.period.source);
                                    return (
                                      <React.Fragment key={item.job.docId || item.originalIndex}>
                                        {item.gapBefore && (
                                          <tr className="bg-[#F0FDF4] border-y border-[#BBF7D0]">
                                            <td colSpan={8} className="py-2 px-3">
                                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#15803D]">
                                                <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                                                <span className="font-semibold">
                                                  Hoạt động trở lại (gián đoạn):
                                                </span>
                                                <span className="font-mono tabular-nums font-medium">
                                                  {item.gapBefore.periodLabel}
                                                </span>
                                                <span className="text-[#86EFAC]" aria-hidden="true">·</span>
                                                <span className="font-semibold tabular-nums">
                                                  {item.gapBefore.durationLabel}
                                                </span>
                                                <span className="font-mono tabular-nums text-[#166534]">
                                                  ({item.gapBefore.days.toLocaleString('vi-VN')} ngày)
                                                </span>
                                              </div>
                                            </td>
                                          </tr>
                                        )}
                                        <tr className="hover:bg-[#F8FAFC]/70">
                                          <td className="py-2.5 px-3 align-top whitespace-nowrap">
                                            <div className="flex items-center gap-1.5">
                                              <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
                                                Đợt {jIdx + 1}
                                              </span>
                                              {group.isNonContinuous && item.chainIndex && (
                                                <>
                                                  <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                                                  <span className="text-[11px] font-semibold text-[#4338CA]">
                                                    Chuỗi {item.chainIndex}
                                                  </span>
                                                </>
                                              )}
                                            </div>
                                            <div className="text-[11px] text-[#64748B] mt-0.5">
                                              {item.job.loai_hs || 'Tạm ngưng'}
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 align-top text-[#0F172A]">
                                            {item.job.noi_dung?.trim() || (
                                              <span className="text-[#94A3B8]">—</span>
                                            )}
                                          </td>

                                          <td className="py-2.5 px-3 align-top text-[#475569]">
                                            {item.job.ghi_chu?.trim() || (
                                              <span className="text-[#94A3B8]">—</span>
                                            )}
                                          </td>

                                          <td className="py-2.5 px-3 align-top whitespace-nowrap">
                                            <div
                                              className={`font-mono tabular-nums font-medium ${
                                                item.period.precision === 'unknown'
                                                  ? 'text-[#D97706]'
                                                  : 'text-[#0F172A]'
                                              }`}
                                            >
                                              {item.period.periodLabel}
                                            </div>
                                            <div className="text-[11px] text-[#64748B] mt-0.5">
                                              {item.period.precisionLabel}
                                              {sourceLabel ? ` · ${sourceLabel}` : ''}
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                                            <div className="font-medium text-[#0F172A] tabular-nums">
                                              {item.period.durationLabel}
                                            </div>
                                            {item.period.totalDays > 0 && (
                                              <div className="text-[11px] font-mono tabular-nums text-[#64748B] mt-0.5">
                                                {item.period.totalDays.toLocaleString('vi-VN')} ngày
                                              </div>
                                            )}
                                          </td>

                                          <td className="py-2.5 px-3 align-top whitespace-nowrap">
                                            <div className="font-medium text-[#334155]">
                                              {item.progress}
                                            </div>
                                            <div className="text-[11px] font-mono tabular-nums text-[#64748B] mt-0.5">
                                              {formatDateDisplay(item.job.ngay_nhan) || '—'}
                                              {item.job.ngay_kt
                                                ? ` → ${formatDateDisplay(item.job.ngay_kt)}`
                                                : ''}
                                            </div>
                                          </td>

                                          <td className="py-2.5 px-3 align-top">
                                            {item.links.length === 0 ? (
                                              <span className="text-[#94A3B8]">Chưa gắn link</span>
                                            ) : (
                                              <div className="space-y-1">
                                                {item.links.map((link, lIdx) => (
                                                  <div
                                                    key={`${link.url}-${lIdx}`}
                                                    className="flex items-center gap-1.5"
                                                  >
                                                    <a
                                                      href={link.url}
                                                      target="_blank"
                                                      rel="noopener noreferrer"
                                                      title={link.url}
                                                      className="inline-flex items-center gap-1 text-[#1D4ED8] hover:text-[#1E40AF] hover:underline font-medium truncate max-w-[200px]"
                                                    >
                                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                                      <span className="truncate">
                                                        {link.label || `Tải hồ sơ ${item.links.length > 1 ? lIdx + 1 : ''}`.trim()}
                                                      </span>
                                                    </a>
                                                    <button
                                                      type="button"
                                                      onClick={() => handleCopyUrl(link.url, link.label)}
                                                      title="Sao chép đường dẫn"
                                                      className="p-1 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded shrink-0"
                                                    >
                                                      {copiedUrl === link.url ? (
                                                        <Check className="w-3 h-3 text-[#16A34A]" />
                                                      ) : (
                                                        <Copy className="w-3 h-3" />
                                                      )}
                                                    </button>
                                                  </div>
                                                ))}
                                              </div>
                                            )}
                                          </td>

                                          <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                                            <button
                                              type="button"
                                              onClick={() => onEditJob(item.originalIndex)}
                                              title="Chỉnh sửa hồ sơ công việc này để bổ sung ngày hoặc link"
                                              className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium text-[#334155] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded transition-colors whitespace-nowrap"
                                            >
                                              <Pencil className="w-3 h-3 shrink-0" />
                                              <span>Sửa</span>
                                            </button>
                                          </td>
                                        </tr>
                                      </React.Fragment>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Summary Bar */}
        {!isLoading && filteredSummaries.length > 0 && (
          <div className="px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Hiển thị <strong className="font-mono tabular-nums text-[#0F172A]">{kpis.totalCompanies}</strong> MST
              </span>
              <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
              <span>
                <strong className="font-mono tabular-nums text-[#0F172A]">{kpis.totalJobs}</strong> đợt tạm ngưng
              </span>
              <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
              <span>
                Tổng phí:{' '}
                <strong className="font-mono tabular-nums text-[#1D4ED8]">
                  {formatFee(kpis.totalFee)} VNĐ
                </strong>
              </span>
            </div>
            <div className="text-[11.5px] text-[#64748B]">
              Cảnh báo hết hạn đang đặt ngưỡng {warningDays} ngày; mốc 2 năm tính theo chuỗi liên tục dài nhất.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
