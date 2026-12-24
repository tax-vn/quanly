import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  BellRing,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  FileCheck2,
  FileX2,
  HardDrive,
  KeyRound,
  MessageSquareText,
  Plus,
  UserPlus,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AccountingClient,
  CompanyClosureRecord,
  JobDebtInfo,
  JobRecord,
  SuspensionRecord,
  ToastItem,
  TOKEN_WARNING_OPTIONS,
  TokenWarningDays,
  ViewKey,
} from '../types';
import {
  formatDateDisplay,
  formatFee,
  getDeadlineInfo,
  getEffectiveProgress,
  getJobDebtInfo,
  parseDateToLocal,
  parseFee,
} from '../utils/formatters';
import { formatBytes } from '../utils/smtpDevApi';
import { FirebaseStorageSummary } from '../utils/storageStats';
import {
  buildTokenRenewalMessage,
  computeTokenExpiryAlert,
  normalizeMst,
  TokenExpiryAlert,
} from '../utils/accountingHelpers';
import {
  buildCustomerReminderMessage,
  buildRenewalJobDraft,
  buildSuspensionCompanySummaries,
  extractSuspensionJobs,
  SUSPENSION_WARNING_OPTIONS,
  SuspensionCompanySummary,
  SuspensionWarningDays,
} from '../utils/suspensionStats';
import {
  buildCompanyDispositionMap,
  buildLinkedSuspensionMap,
  findUnlistedSuspensionTaxAlerts,
  ResolvedCompanyDisposition,
  resolveClientSuspensionProfile,
} from '../utils/taxSuspensionTracker';
import { SuspensionStatsStatusFilter } from './SuspensionStatsView';

interface DashboardViewProps {
  jobs: JobRecord[];
  suspensions: SuspensionRecord[];
  accountingClients: AccountingClient[];
  companyClosures?: CompanyClosureRecord[];
  storageStats: FirebaseStorageSummary;
  isLoading: boolean;
  warningDays: SuspensionWarningDays;
  onChangeWarningDays: (days: SuspensionWarningDays) => void;
  tokenWarningDays: TokenWarningDays;
  onChangeTokenWarningDays: (days: TokenWarningDays) => void;
  onNavigate: (view: ViewKey) => void;
  onNavigateUrgentJobs: () => void;
  onNavigateDebtJobs: () => void;
  onNavigateSuspensionAlerts: (filter?: SuspensionStatsStatusFilter) => void;
  onNavigateTokenAlerts: () => void;
  onNavigateTaxTracking?: (mst?: string) => void;
  onQuickAddClientFromSuspension?: (summary: SuspensionCompanySummary) => void;
  onOpenClosureModal?: (
    summary: SuspensionCompanySummary,
    disposition: ResolvedCompanyDisposition | null
  ) => void;
  onEditJob: (index: number) => void;
  onMarkJobDone: (index: number) => void;
  onOpenDebtPayment: (index: number) => void;
  onCreateRenewalJob: (draft: JobRecord) => void;
  onOpenNewJob: () => void;
  onOpenNewSuspension: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  jobs,
  suspensions,
  accountingClients,
  companyClosures = [],
  storageStats,
  isLoading,
  warningDays,
  onChangeWarningDays,
  tokenWarningDays,
  onChangeTokenWarningDays,
  onNavigate,
  onNavigateUrgentJobs,
  onNavigateDebtJobs,
  onNavigateSuspensionAlerts,
  onNavigateTokenAlerts,
  onNavigateTaxTracking,
  onQuickAddClientFromSuspension,
  onOpenClosureModal,
  onEditJob,
  onMarkJobDone,
  onOpenDebtPayment,
  onCreateRenewalJob,
  onOpenNewJob,
  onOpenNewSuspension,
  onNotify,
}) => {
  const [chartMetric, setChartMetric] = useState<'revenue' | 'count'>('revenue');
  const [breakdownTab, setBreakdownTab] = useState<'profileType' | 'suspensionStatus'>(
    'profileType'
  );
  const [copiedReminderKey, setCopiedReminderKey] = useState<string | null>(null);

  const dispositionMap = useMemo(
    () => buildCompanyDispositionMap(jobs, accountingClients, companyClosures),
    [jobs, accountingClients, companyClosures]
  );

  const suspensionExpiryStats = useMemo(() => {
    const summaries = buildSuspensionCompanySummaries(
      extractSuspensionJobs(jobs),
      warningDays
    );
    const expiringSoon: SuspensionCompanySummary[] = [];
    const expired: SuspensionCompanySummary[] = [];
    let closedCount = 0;
    let activeTotal = 0;
    for (const group of summaries) {
      const disp = group.mst ? dispositionMap.get(normalizeMst(group.mst)) || null : null;
      if (disp?.stopsSuspensionAlerts) {
        closedCount += 1;
        continue;
      }
      activeTotal += 1;
      if (group.expiryAlert.level === 'expiring_soon') expiringSoon.push(group);
      else if (group.expiryAlert.level === 'expired') expired.push(group);
    }
    // Expiring soon: soonest first (0, 5, 20 days left)
    expiringSoon.sort(
      (a, b) =>
        (a.expiryAlert.daysUntilEnd ?? 9999) - (b.expiryAlert.daysUntilEnd ?? 9999)
    );
    // Expired: most recently expired first (-1, -15, -345)
    expired.sort(
      (a, b) =>
        (b.expiryAlert.daysUntilEnd ?? -99999) - (a.expiryAlert.daysUntilEnd ?? -99999)
    );
    return {
      totalCompanies: activeTotal,
      closedCount,
      expiringSoonCount: expiringSoon.length,
      expiredCount: expired.length,
      items: [...expiringSoon, ...expired],
    };
  }, [jobs, warningDays, dispositionMap]);

  const taxSuspensionWatch = useMemo(() => {
    const clientMstSet = new Set(
      accountingClients.map((c) => normalizeMst(c.mst)).filter(Boolean)
    );
    const unlistedAlerts = findUnlistedSuspensionTaxAlerts(
      jobs,
      accountingClients,
      warningDays,
      companyClosures
    );
    const linkedMap = buildLinkedSuspensionMap(jobs, warningDays);
    let stalePausedCount = 0;
    for (const client of accountingClients) {
      if (
        client.trang_thai === 'Ngừng dịch vụ' ||
        client.trang_thai === 'Đang giải thể' ||
        client.trang_thai === 'Đã giải thể' ||
        client.trang_thai === 'Bỏ luôn'
      ) {
        continue;
      }
      const nm = normalizeMst(client.mst);
      if (nm && dispositionMap.get(nm)?.stopsSuspensionAlerts) continue;
      const profile = resolveClientSuspensionProfile(
        client,
        linkedMap.get(nm) ?? null,
        warningDays
      );
      if (profile.needsStatusSyncToActive) stalePausedCount += 1;
    }
    return {
      clientMstSet,
      unlistedAlerts,
      stalePausedCount,
      totalNeedAttention: unlistedAlerts.length + stalePausedCount,
    };
  }, [jobs, accountingClients, warningDays, companyClosures, dispositionMap]);

  const handleCopySuspensionReminder = (group: SuspensionCompanySummary, key: string) => {
    const msg = buildCustomerReminderMessage(group);
    navigator.clipboard?.writeText(msg).then(() => {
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

  const tokenExpiryStats = useMemo(() => {
    const expired: Array<{ client: AccountingClient; alert: TokenExpiryAlert }> = [];
    const expiringSoon: Array<{ client: AccountingClient; alert: TokenExpiryAlert }> = [];
    let trackedCount = 0;

    for (const client of accountingClients) {
      const alert = computeTokenExpiryAlert(client.token_ngay_het_han, tokenWarningDays);
      if (alert.level !== 'unknown') trackedCount += 1;
      if (alert.level === 'expired') {
        expired.push({ client, alert });
      } else if (alert.level === 'expiring_soon') {
        expiringSoon.push({ client, alert });
      }
    }

    expired.sort(
      (a, b) => (b.alert.daysUntilExpiry ?? -99999) - (a.alert.daysUntilExpiry ?? -99999)
    );
    expiringSoon.sort(
      (a, b) => (a.alert.daysUntilExpiry ?? 9999) - (b.alert.daysUntilExpiry ?? 9999)
    );

    return {
      totalClients: accountingClients.length,
      trackedCount,
      expiredCount: expired.length,
      expiringSoonCount: expiringSoon.length,
      items: [...expired, ...expiringSoon],
    };
  }, [accountingClients, tokenWarningDays]);

  const handleCopyTokenReminder = (
    client: AccountingClient,
    alert: TokenExpiryAlert,
    key: string
  ) => {
    const msg = buildTokenRenewalMessage(client, alert);
    navigator.clipboard?.writeText(msg).then(() => {
      setCopiedReminderKey(key);
      onNotify(
        'Đã sao chép tin nhắn nhắc gia hạn Chữ ký số (Token)',
        'success',
        `${client.ten_cty}${client.sdt ? ` · SĐT ${client.sdt}` : ''}`
      );
      window.setTimeout(() => {
        setCopiedReminderKey((prev) => (prev === key ? null : prev));
      }, 2200);
    });
  };

  const stats = useMemo(() => {
    const jobsRevenue = jobs.reduce((sum, j) => sum + parseFee(j.phi), 0);
    const suspensionsRevenue = suspensions.reduce((sum, s) => sum + parseFee(s.phi), 0);
    const totalRevenue = jobsRevenue + suspensionsRevenue;

    let completedJobs = 0;
    let inProgressJobs = 0;
    let overdueCount = 0;
    let soonCount = 0;
    let totalOutstandingDebt = 0;
    let totalDebtCollected = 0;

    const debtJobs: Array<{
      index: number;
      job: JobRecord;
      debt: JobDebtInfo;
    }> = [];

    const urgentJobs: Array<{
      index: number;
      job: JobRecord;
      level: 'overdue' | 'soon';
      label: string;
      daysDiff: number;
    }> = [];

    const staffMap = new Map<string, { name: string; revenue: number; count: number }>();
    const profileTypeMap = new Map<string, { name: string; revenue: number; count: number }>();

    jobs.forEach((job, index) => {
      const progress = getEffectiveProgress(job);
      const debt = getJobDebtInfo(job);

      if (progress === 'Hoàn thành') {
        completedJobs++;
      } else if (debt.isDebt) {
        totalOutstandingDebt += debt.remainingDebt;
        totalDebtCollected += debt.paidAmount;
        debtJobs.push({ index, job, debt });
      } else {
        inProgressJobs++;
      }

      const deadline = getDeadlineInfo(job);
      if (deadline.level === 'overdue') {
        overdueCount++;
        urgentJobs.push({
          index,
          job,
          level: 'overdue',
          label: deadline.label,
          daysDiff: deadline.daysDiff ?? -999,
        });
      } else if (deadline.level === 'soon') {
        soonCount++;
        urgentJobs.push({
          index,
          job,
          level: 'soon',
          label: deadline.label,
          daysDiff: deadline.daysDiff ?? 0,
        });
      }

      const staffKey = job.nhan_vien?.trim() || 'Chưa phân công';
      const curStaff = staffMap.get(staffKey) || { name: staffKey, revenue: 0, count: 0 };
      curStaff.revenue += parseFee(job.phi);
      curStaff.count += 1;
      staffMap.set(staffKey, curStaff);

      const typeKey = job.loai_hs?.trim() || 'Chưa phân loại';
      const curType = profileTypeMap.get(typeKey) || { name: typeKey, revenue: 0, count: 0 };
      curType.revenue += parseFee(job.phi);
      curType.count += 1;
      profileTypeMap.set(typeKey, curType);
    });

    const suspensionStatusMap = new Map<
      string,
      { name: string; revenue: number; count: number }
    >();
    suspensions.forEach((s) => {
      const statusKey = s.trangthai?.trim() || 'Chưa cập nhật';
      const cur = suspensionStatusMap.get(statusKey) || {
        name: statusKey,
        revenue: 0,
        count: 0,
      };
      cur.revenue += parseFee(s.phi);
      cur.count += 1;
      suspensionStatusMap.set(statusKey, cur);
    });

    urgentJobs.sort((a, b) => a.daysDiff - b.daysDiff);
    debtJobs.sort((a, b) => {
      if (b.debt.remainingDebt !== a.debt.remainingDebt) {
        return b.debt.remainingDebt - a.debt.remainingDebt;
      }
      const da =
        parseDateToLocal(a.job.ngay_kt || a.job.ngay_nhan)?.getTime() ?? 0;
      const db =
        parseDateToLocal(b.job.ngay_kt || b.job.ngay_nhan)?.getTime() ?? 0;
      return da - db;
    });

    const staffChartData = Array.from(staffMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8);

    const profileTypes = Array.from(profileTypeMap.values()).sort(
      (a, b) => b.count - a.count
    );
    const suspensionStatuses = Array.from(suspensionStatusMap.values()).sort(
      (a, b) => b.count - a.count
    );

    return {
      jobsRevenue,
      suspensionsRevenue,
      totalRevenue,
      actualCollectedRevenue: Math.max(0, totalRevenue - totalOutstandingDebt),
      completedJobs,
      inProgressJobs,
      overdueCount,
      soonCount,
      urgentJobs,
      debtJobs,
      totalOutstandingDebt,
      totalDebtCollected,
      staffChartData,
      profileTypes,
      suspensionStatuses,
    };
  }, [jobs, suspensions]);

  const activeBreakdownList =
    breakdownTab === 'profileType' ? stats.profileTypes : stats.suspensionStatuses;
  const maxBreakdownCount = Math.max(
    1,
    ...activeBreakdownList.map((item) => item.count)
  );

  if (isLoading && jobs.length === 0 && suspensions.length === 0) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="bg-white border border-[#E2E8F0] rounded-xl p-5 h-[116px] animate-pulse"
            >
              <div className="h-3.5 w-28 bg-[#E2E8F0] rounded mb-4" />
              <div className="h-7 w-36 bg-[#E2E8F0] rounded mb-3" />
              <div className="h-3 w-44 bg-[#F1F5F9] rounded" />
            </div>
          ))}
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl h-80 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* First-time migration helper when cloud database is empty */}
      {!isLoading && jobs.length === 0 && suspensions.length === 0 && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Kho dữ liệu đám mây bảo mật đã sẵn sàng
            </h2>
            <p className="text-xs text-[#475569] leading-relaxed">
              Để chuyển dữ liệu cũ vào hệ thống mới, bạn chỉ cần mở mục{' '}
              <strong className="text-[#0F172A]">Công việc & Khách hàng</strong> hoặc{' '}
              <strong className="text-[#0F172A]">Công ty Tạm ngưng</strong> rồi bấm{' '}
              <strong className="text-[#0F172A]">Import JSON</strong> chọn lại file{' '}
              <span className="font-mono text-[#0F172A]">database.json</span> /{' '}
              <span className="font-mono text-[#0F172A]">data.json</span> cũ.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('jobs')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap"
            >
              <Cloud className="w-3.5 h-3.5" />
              Đi tới Công việc
            </button>
          </div>
        </div>
      )}

      {/* 5 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col justify-between">
          <div className="text-xs font-medium text-[#64748B]">
            Tổng doanh thu kết hợp
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold tracking-tight font-mono tabular-nums text-[#0F172A]">
              {formatFee(stats.totalRevenue)}
            </span>
            <span className="text-xs font-medium text-[#64748B]">VNĐ</span>
          </div>
          <div className="mt-3 pt-3 border-t border-[#F1F5F9] flex items-center gap-2 text-xs text-[#64748B] truncate">
            <span className="tabular-nums">
              Thực thu:{' '}
              <strong className="text-[#16A34A] font-medium">
                {formatFee(stats.actualCollectedRevenue)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">Tạm ngưng: {formatFee(stats.suspensionsRevenue)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onNavigateDebtJobs}
          className={`text-left rounded-xl p-5 flex flex-col justify-between transition-colors border ${
            stats.debtJobs.length > 0
              ? 'bg-[#FFF1F2]/60 border-[#FECDD3] hover:border-[#FDA4AF]'
              : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span className={stats.debtJobs.length > 0 ? 'text-[#BE123C] font-semibold' : ''}>
              Công nợ tồn đọng
            </span>
            <ArrowRight
              className={`w-3.5 h-3.5 ${
                stats.debtJobs.length > 0 ? 'text-[#BE123C]' : 'text-[#94A3B8]'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span
              className={`text-2xl font-bold tracking-tight font-mono tabular-nums ${
                stats.totalOutstandingDebt > 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'
              }`}
            >
              {formatFee(stats.totalOutstandingDebt)}
            </span>
            <span className="text-xs font-medium text-[#64748B]">VNĐ</span>
          </div>
          <div className="mt-3 pt-3 border-t border-[#F1F5F9] flex items-center gap-2 text-xs text-[#64748B] truncate">
            <span
              className={`tabular-nums font-medium ${
                stats.debtJobs.length > 0 ? 'text-[#BE123C]' : 'text-[#16A34A]'
              }`}
            >
              {stats.debtJobs.length > 0
                ? `${stats.debtJobs.length} món nợ chưa thu đủ`
                : 'Không có nợ tồn đọng'}
            </span>
            {stats.totalDebtCollected > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-[#16A34A]">
                  Đã thu: {formatFee(stats.totalDebtCollected)}
                </span>
              </>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('jobs')}
          className="text-left bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-5 flex flex-col justify-between transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Hồ sơ công việc</span>
            <ArrowRight className="w-3.5 h-3.5 text-[#94A3B8]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight font-mono tabular-nums text-[#0F172A]">
              {jobs.length}
            </span>
            <span className="text-xs text-[#64748B]">hồ sơ</span>
          </div>
          <div className="mt-3 pt-3 border-t border-[#F1F5F9] flex items-center gap-2 text-xs text-[#64748B] truncate">
            <span className="tabular-nums">Đang xử lý: {stats.inProgressJobs}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums text-[#16A34A] font-medium">
              Xong: {stats.completedJobs}
            </span>
            {stats.debtJobs.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-[#BE123C] font-medium">
                  Nợ: {stats.debtJobs.length}
                </span>
              </>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('suspensions')}
          className="text-left bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-5 flex flex-col justify-between transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Công ty tạm ngưng</span>
            <ArrowRight className="w-3.5 h-3.5 text-[#94A3B8]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight font-mono tabular-nums text-[#0F172A]">
              {suspensions.length}
            </span>
            <span className="text-xs text-[#64748B]">doanh nghiệp</span>
          </div>
          <div className="mt-3 pt-3 border-t border-[#F1F5F9] flex items-center gap-2 text-xs text-[#64748B] truncate">
            <span className="tabular-nums">
              Phí: {formatFee(stats.suspensionsRevenue)} VNĐ
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={onNavigateUrgentJobs}
          className="text-left bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-5 flex flex-col justify-between transition-colors"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>Cảnh báo hạn trả KQ</span>
            <ArrowRight className="w-3.5 h-3.5 text-[#94A3B8]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold tracking-tight font-mono tabular-nums ${
                stats.overdueCount > 0
                  ? 'text-[#DC2626]'
                  : stats.soonCount > 0
                  ? 'text-[#D97706]'
                  : 'text-[#16A34A]'
              }`}
            >
              {stats.overdueCount + stats.soonCount}
            </span>
            <span className="text-xs text-[#64748B]">hồ sơ cần xử lý</span>
          </div>
          <div className="mt-3 pt-3 border-t border-[#F1F5F9] flex items-center gap-2 text-xs">
            <span
              className={`tabular-nums font-medium ${
                stats.overdueCount > 0 ? 'text-[#DC2626]' : 'text-[#64748B]'
              }`}
            >
              Quá hạn: {stats.overdueCount}
            </span>
            <span className="text-[#CBD5E1]" aria-hidden="true">
              ·
            </span>
            <span
              className={`tabular-nums font-medium ${
                stats.soonCount > 0 ? 'text-[#D97706]' : 'text-[#64748B]'
              }`}
            >
              Sắp hạn: {stats.soonCount}
            </span>
          </div>
        </button>
      </div>

      {/* Actionable Outstanding Debt Tracking Panel */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                stats.debtJobs.length > 0
                  ? 'bg-[#FFF1F2] text-[#BE123C]'
                  : 'bg-[#F0FDF4] text-[#16A34A]'
              }`}
            >
              <Banknote className="w-4 h-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Theo dõi công nợ tồn đọng
                </h2>
                {stats.debtJobs.length > 0 && (
                  <span className="px-2 py-0.5 text-[11px] font-semibold font-mono tabular-nums text-[#BE123C] bg-[#FFF1F2] border border-[#FECDD3] rounded-md">
                    {stats.debtJobs.length} món · Còn nợ{' '}
                    {formatFee(stats.totalOutstandingDebt)} VNĐ
                  </span>
                )}
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                Danh sách các hồ sơ &ldquo;Đã trả KQ&rdquo; hoặc &ldquo;Ghi công nợ&rdquo; chưa thu đủ phí (chuyển sang &ldquo;Hoàn thành&rdquo; khi đã thu tiền)
              </p>
            </div>
          </div>

          {stats.debtJobs.length > 0 && (
            <button
              type="button"
              onClick={onNavigateDebtJobs}
              className="text-xs font-semibold text-[#BE123C] hover:text-[#9F1239] inline-flex items-center gap-1 whitespace-nowrap"
            >
              Xem trong Công việc & Khách hàng
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {stats.debtJobs.length === 0 ? (
          <div className="px-6 py-7 flex flex-col sm:flex-row items-center justify-center gap-3 text-center sm:text-left">
            <CheckCircle2 className="w-7 h-7 text-[#16A34A] shrink-0" />
            <div>
              <p className="text-sm font-medium text-[#0F172A]">
                Hiện không có công nợ tồn đọng nào
              </p>
              <p className="text-xs text-[#64748B] mt-0.5">
                Khi hồ sơ ở tiến độ &ldquo;Đã trả KQ&rdquo; hoặc &ldquo;Ghi công nợ&rdquo;, khoản phí chưa thu sẽ tự động hiển thị tại đây cho đến khi hoàn thành thu tiền.
              </p>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[12px] font-semibold text-[#475569]">
                  <th className="py-3 px-4 whitespace-nowrap">MST</th>
                  <th className="py-3 px-4 whitespace-nowrap">Tên Công Ty / Loại HS</th>
                  <th className="py-3 px-4 whitespace-nowrap">Khách Hàng / SĐT</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Tổng Phí</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Đã Thu</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Còn Nợ</th>
                  <th className="py-3 px-4 min-w-[180px]">Ghi Chú Nợ / Hẹn Trả</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-[13px]">
                {stats.debtJobs.map(({ index, job, debt }) => {
                  const jobProgress = getEffectiveProgress(job);
                  return (
                  <tr
                    key={`${job.docId || job.mst}-${index}`}
                    className="hover:bg-[#FFF1F2]/40 transition-colors"
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono tabular-nums font-medium text-[#1D4ED8]">
                        {job.mst}
                      </div>
                      <span
                        className={`mt-1 inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                          jobProgress === 'Đã trả KQ'
                            ? 'text-[#B45309] bg-[#FFFBEB] border-[#FDE68A]'
                            : 'text-[#BE123C] bg-[#FFF1F2] border-[#FECDD3]'
                        }`}
                      >
                        {jobProgress}
                      </span>
                    </td>
                    <td className="py-3 px-4 max-w-[260px]">
                      <div
                        className="font-medium text-[#0F172A] truncate"
                        title={job.ten_cty}
                      >
                        {job.ten_cty}
                      </div>
                      <div className="text-[11px] text-[#64748B] truncate">
                        {[
                          job.loai_hs,
                          job.nhan_vien ? `NV: ${job.nhan_vien}` : '',
                          job.ngay_kt ? `Trả KQ: ${formatDateDisplay(job.ngay_kt)}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-[#0F172A]">{job.ten_khach || '—'}</div>
                      {job.fone && (
                        <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                          {job.fone}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#334155] whitespace-nowrap">
                      {formatFee(debt.totalFee)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="font-mono tabular-nums font-medium text-[#16A34A]">
                        {formatFee(debt.paidAmount)}
                      </div>
                      {debt.paidAmount > 0 && debt.totalFee > 0 && (
                        <div className="mt-1 w-20 ml-auto h-1.5 bg-[#E2E8F0] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#16A34A] rounded-full"
                            style={{ width: `${debt.paidPct}%` }}
                          />
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-[#DC2626] whitespace-nowrap">
                      {formatFee(debt.remainingDebt)}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#475569] max-w-[240px]">
                      <div className="line-clamp-2" title={job.ghi_chu_no || job.ghi_chu}>
                        {job.ghi_chu_no || job.ghi_chu || '—'}
                      </div>
                      {job.ngay_thu && (
                        <div className="text-[11px] text-[#64748B] mt-0.5 font-mono tabular-nums">
                          Thu gần nhất: {formatDateDisplay(job.ngay_thu)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenDebtPayment(index)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-md transition-colors"
                        >
                          <Banknote className="w-3.5 h-3.5 shrink-0" />
                          <span>Thu tiền</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditJob(index)}
                          className="px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                        >
                          Chi tiết
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-[#FFF1F2]/60 border-t border-[#FECDD3]">
                <tr className="text-xs font-semibold text-[#0F172A]">
                  <td colSpan={3} className="py-3 px-4 text-right">
                    TỔNG CÔNG NỢ TỒN ĐỌNG ({stats.debtJobs.length} hồ sơ):
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-[#334155]">
                    {formatFee(
                      stats.debtJobs.reduce((sum, item) => sum + item.debt.totalFee, 0)
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-[#16A34A]">
                    {formatFee(stats.totalDebtCollected)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-sm font-bold text-[#DC2626]">
                    {formatFee(stats.totalOutstandingDebt)}
                  </td>
                  <td colSpan={2} className="py-3 px-4 text-[#64748B]">
                    VNĐ
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Suspension Expiry & Overdue Contact Alerts Panel */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                suspensionExpiryStats.items.length > 0
                  ? 'bg-[#FEF3C7] text-[#B45309]'
                  : 'bg-[#F0FDF4] text-[#15803D]'
              }`}
            >
              <BellRing className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Cảnh báo hết hạn tạm ngưng — Cần liên hệ khách hàng
                </h2>
                {suspensionExpiryStats.items.length > 0 && (
                  <span className="text-xs font-mono font-semibold text-[#DC2626] tabular-nums whitespace-nowrap">
                    ({suspensionExpiryStats.items.length} DN)
                  </span>
                )}
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                {suspensionExpiryStats.items.length > 0 ? (
                  <>
                    <span className="font-medium text-[#B45309] tabular-nums">
                      {suspensionExpiryStats.expiringSoonCount} sắp hết hạn trong {warningDays} ngày
                    </span>
                    <span className="mx-1.5 text-[#CBD5E1]">·</span>
                    <span className="font-medium text-[#DC2626] tabular-nums">
                      {suspensionExpiryStats.expiredCount} đã quá hạn tạm ngưng
                    </span>
                    {suspensionExpiryStats.closedCount > 0 && (
                      <>
                        <span className="mx-1.5 text-[#CBD5E1]">·</span>
                        <button
                          type="button"
                          onClick={() => onNavigateSuspensionAlerts('closed')}
                          className="font-medium text-[#4338CA] hover:underline tabular-nums"
                        >
                          {suspensionExpiryStats.closedCount} DN giải thể / bỏ luôn (đã tắt cảnh báo)
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <span>
                      Không có doanh nghiệp nào sắp hết hạn trong {warningDays} ngày tới hoặc đang quá hạn tạm ngưng.
                    </span>
                    {suspensionExpiryStats.closedCount > 0 && (
                      <>
                        <span className="mx-1.5 text-[#CBD5E1]">·</span>
                        <button
                          type="button"
                          onClick={() => onNavigateSuspensionAlerts('closed')}
                          className="font-medium text-[#4338CA] hover:underline tabular-nums"
                        >
                          {suspensionExpiryStats.closedCount} DN giải thể / bỏ luôn
                        </button>
                      </>
                    )}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="inline-flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
              <span className="text-[11px] font-medium text-[#64748B] pl-2 pr-1 whitespace-nowrap">
                Báo trước:
              </span>
              {SUSPENSION_WARNING_OPTIONS.map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => onChangeWarningDays(days)}
                  className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                    warningDays === days
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {days} ngày
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                onNavigateSuspensionAlerts(
                  suspensionExpiryStats.items.length > 0 ? 'needs_contact' : 'all'
                )
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0"
            >
              <span>Xem Thống kê Tạm ngưng</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {taxSuspensionWatch.totalNeedAttention > 0 && (
          <div className="px-5 py-2.5 bg-[#F0FDFA] border-b border-[#99F6E4] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#115E59]">
              <FileCheck2 className="w-3.5 h-3.5 shrink-0 text-[#0F766E]" />
              <span className="font-semibold">Theo dõi tiến độ kê khai thuế:</span>
              {taxSuspensionWatch.unlistedAlerts.length > 0 && (
                <span className="tabular-nums">
                  <strong>{taxSuspensionWatch.unlistedAlerts.length}</strong> DN hết/sắp hết tạm ngưng chưa thêm vào Khách hàng Kế toán
                </span>
              )}
              {taxSuspensionWatch.unlistedAlerts.length > 0 &&
                taxSuspensionWatch.stalePausedCount > 0 && (
                  <span className="text-[#5EEAD4]" aria-hidden="true">
                    ·
                  </span>
                )}
              {taxSuspensionWatch.stalePausedCount > 0 && (
                <span className="tabular-nums">
                  <strong>{taxSuspensionWatch.stalePausedCount}</strong> KH đang để &ldquo;Tạm dừng&rdquo; nhưng đã đến/qua ngày hoạt động lại
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigateTaxTracking
                  ? onNavigateTaxTracking()
                  : onNavigate('accounting_tax')
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F766E] hover:text-[#115E59] whitespace-nowrap shrink-0"
            >
              <span>Mở Tiến độ Kê khai Thuế</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {suspensionExpiryStats.items.length === 0 ? (
          <div className="px-5 py-6 flex items-center gap-3 text-xs text-[#15803D] bg-[#F0FDF4]/50">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Tất cả {suspensionExpiryStats.totalCompanies} doanh nghiệp tạm ngưng hiện đều còn thời hạn an toàn (trên {warningDays} ngày).
            </span>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    <th className="py-2.5 px-4 whitespace-nowrap">MST</th>
                    <th className="py-2.5 px-4">Doanh Nghiệp</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Khách Hàng / SĐT</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Ngày Hết Hạn</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Cảnh Báo</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Liên Hệ Nhanh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {suspensionExpiryStats.items.slice(0, 8).map((group) => {
                    const isExpired = group.expiryAlert.level === 'expired';
                    const copyKey = `dash-remind-${group.mst}`;
                    const isCopied = copiedReminderKey === copyKey;
                    return (
                      <tr
                        key={group.mst}
                        className={`transition-colors ${
                          isExpired
                            ? 'bg-[#FFF1F2]/35 hover:bg-[#FFF1F2]/60'
                            : 'bg-[#FFFBEB]/40 hover:bg-[#FEF3C7]/45'
                        }`}
                      >
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-[#1D4ED8] whitespace-nowrap align-top">
                          {group.mst}
                        </td>
                        <td className="py-3 px-4 align-top max-w-[280px]">
                          <div className="text-xs font-semibold text-[#0F172A] leading-snug">
                            {group.ten_cty || 'Chưa có tên công ty'}
                          </div>
                          <div className="text-[11px] text-[#64748B] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span className="tabular-nums">
                              Tổng: {group.totalDurationLabel} ({group.jobCount} đợt)
                            </span>
                            {group.isNonContinuous && (
                              <span className="text-[#0369A1] font-medium">
                                · Không liên tục
                              </span>
                            )}
                            {group.isTwoYearsOrMore && (
                              <span className="text-[#DC2626] font-medium">
                                · Chuỗi ≥ 2 năm
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div className="text-xs font-medium text-[#334155]">
                            {group.ten_khach || '—'}
                          </div>
                          {group.fone && (
                            <div className="text-[11px] font-mono text-[#64748B] tabular-nums mt-0.5">
                              {group.fone}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div className="text-xs font-mono font-semibold text-[#0F172A] tabular-nums">
                            {group.expiryAlert.endDateLabel || '—'}
                          </div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {group.periodsSummaryLabel.split(';').pop()?.trim() || ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${
                              isExpired ? 'text-[#DC2626]' : 'text-[#B45309]'
                            }`}
                          >
                            {isExpired ? (
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <BellRing className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{group.expiryAlert.shortLabel}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {group.mst &&
                            !taxSuspensionWatch.clientMstSet.has(normalizeMst(group.mst)) &&
                            onQuickAddClientFromSuspension ? (
                              <button
                                type="button"
                                onClick={() => onQuickAddClientFromSuspension(group)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1] border border-[#99F6E4] rounded-md transition-colors whitespace-nowrap shrink-0"
                                title="Thêm nhanh vào Khách hàng Kế toán để theo dõi tiến độ kê khai thuế"
                              >
                                <UserPlus className="w-3.5 h-3.5 shrink-0" />
                                <span>Theo dõi thuế</span>
                              </button>
                            ) : group.mst &&
                              taxSuspensionWatch.clientMstSet.has(normalizeMst(group.mst)) &&
                              onNavigateTaxTracking ? (
                              <button
                                type="button"
                                onClick={() => onNavigateTaxTracking(group.mst)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-md transition-colors whitespace-nowrap shrink-0"
                                title="Mở Tiến độ Kê khai Thuế của doanh nghiệp này"
                              >
                                <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Kê khai thuế</span>
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => handleCopySuspensionReminder(group, copyKey)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md transition-colors whitespace-nowrap shrink-0"
                              title="Sao chép nội dung tin nhắn nhắc khách hàng qua Zalo/SMS"
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                              ) : (
                                <MessageSquareText className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                              )}
                              <span>{isCopied ? 'Đã chép' : 'Chép tin nhắc'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onCreateRenewalJob(buildRenewalJobDraft(group))}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
                              title="Tạo nhanh hồ sơ gia hạn tạm ngưng cho chu kỳ tiếp theo"
                            >
                              <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                              <span>Tạo gia hạn</span>
                            </button>
                            {onOpenClosureModal && group.mst && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenClosureModal(
                                    group,
                                    dispositionMap.get(normalizeMst(group.mst)) || null
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[#475569] bg-white hover:bg-[#EEF2FF] hover:text-[#4338CA] border border-[#E2E8F0] rounded-md transition-colors whitespace-nowrap shrink-0"
                                title="Đánh dấu Đang giải thể / Đã giải thể / Bỏ luôn để tắt cảnh báo"
                              >
                                <FileX2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Đóng HS</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {suspensionExpiryStats.items.length > 8 && (
              <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between gap-3">
                <span className="text-xs text-[#64748B]">
                  Đang hiển thị 8 / {suspensionExpiryStats.items.length} doanh nghiệp ưu tiên cần liên hệ.
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateSuspensionAlerts('needs_contact')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap"
                >
                  <span>Xem toàn bộ {suspensionExpiryStats.items.length} doanh nghiệp cần liên hệ</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* USB Token (CKS) Expiry Alerts Panel */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                tokenExpiryStats.expiredCount > 0
                  ? 'bg-[#FFF1F2] text-[#DC2626]'
                  : tokenExpiryStats.expiringSoonCount > 0
                  ? 'bg-[#FEF3C7] text-[#B45309]'
                  : 'bg-[#F0FDF4] text-[#15803D]'
              }`}
            >
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Cảnh báo thời hạn Chữ ký số (Token) — Dịch vụ Kế toán
                </h2>
                {tokenExpiryStats.items.length > 0 && (
                  <span className="text-xs font-mono font-semibold text-[#DC2626] tabular-nums whitespace-nowrap">
                    ({tokenExpiryStats.items.length} Token)
                  </span>
                )}
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                {tokenExpiryStats.items.length > 0 ? (
                  <>
                    <span className="font-medium text-[#DC2626] tabular-nums">
                      {tokenExpiryStats.expiredCount} đã hết hạn
                    </span>
                    <span className="mx-1.5 text-[#CBD5E1]">·</span>
                    <span className="font-medium text-[#B45309] tabular-nums">
                      {tokenExpiryStats.expiringSoonCount} sắp hết hạn trong {tokenWarningDays} ngày
                    </span>
                  </>
                ) : tokenExpiryStats.totalClients === 0 ? (
                  'Chưa có khách hàng trong kênh Dịch vụ Kế toán.'
                ) : (
                  `Không có Token nào hết hạn hoặc sắp hết hạn trong ${tokenWarningDays} ngày tới.`
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="inline-flex items-center gap-1 p-0.5 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
              <span className="text-[11px] font-medium text-[#64748B] pl-2 pr-1 whitespace-nowrap">
                Báo trước:
              </span>
              {TOKEN_WARNING_OPTIONS.map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => onChangeTokenWarningDays(days)}
                  className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                    tokenWarningDays === days
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {days} ngày
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onNavigateTokenAlerts}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0"
            >
              <span>Xem Thời hạn Token</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {tokenExpiryStats.items.length === 0 ? (
          <div className="px-5 py-5 flex items-center gap-3 text-xs text-[#15803D] bg-[#F0FDF4]/50">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {tokenExpiryStats.totalClients === 0
                ? 'Thêm khách hàng kế toán hoặc nhập danh sách Excel để theo dõi thời hạn Chữ ký số (Token) tự động.'
                : `Tất cả ${tokenExpiryStats.trackedCount}/${tokenExpiryStats.totalClients} Token đã nhập hạn đều còn an toàn (trên ${tokenWarningDays} ngày).`}
            </span>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    <th className="py-2.5 px-4 whitespace-nowrap">MST</th>
                    <th className="py-2.5 px-4">Doanh Nghiệp</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Nhà Cung Cấp / Nơi Giữ</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Ngày Hết Hạn</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Cảnh Báo</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {tokenExpiryStats.items.slice(0, 6).map(({ client, alert }) => {
                    const isExpired = alert.level === 'expired';
                    const copyKey = `dash-token-${client.docId || client.mst}`;
                    const isCopied = copiedReminderKey === copyKey;
                    return (
                      <tr
                        key={client.docId || client.mst}
                        className={`transition-colors ${
                          isExpired
                            ? 'bg-[#FFF1F2]/35 hover:bg-[#FFF1F2]/60'
                            : 'bg-[#FFFBEB]/40 hover:bg-[#FEF3C7]/45'
                        }`}
                      >
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-[#1D4ED8] whitespace-nowrap align-top">
                          <div>{client.mst}</div>
                          {client.token_code && (
                            <div className="mt-0.5 inline-block px-1.5 py-0.5 text-[10px] font-semibold bg-[#F8FAFC] text-[#0F172A] border border-[#CBD5E1] rounded">
                              {client.token_code}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top max-w-[280px]">
                          <div className="text-xs font-semibold text-[#0F172A] leading-snug">
                            {client.ten_cty}
                          </div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {[
                              client.ten_khach,
                              client.sdt,
                              client.nhan_vien ? `KT: ${client.nhan_vien}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div className="text-xs font-medium text-[#334155]">
                            {client.token_nha_cung_cap || 'Chưa rõ NCC'}
                          </div>
                          <div className="text-[11px] text-[#64748B] mt-0.5">
                            {client.token_noi_giu || 'Chưa ghi nơi cất'}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap font-mono text-xs font-semibold text-[#0F172A] tabular-nums">
                          {alert.expiryDateLabel || '—'}
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${
                              isExpired ? 'text-[#DC2626]' : 'text-[#B45309]'
                            }`}
                          >
                            {isExpired ? (
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <BellRing className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{alert.shortLabel}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleCopyTokenReminder(client, alert, copyKey)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md transition-colors whitespace-nowrap shrink-0"
                            title="Sao chép tin nhắn nhắc gia hạn Chữ ký số qua Zalo/SMS"
                          >
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                            ) : (
                              <MessageSquareText className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                            )}
                            <span>{isCopied ? 'Đã chép' : 'Chép tin nhắc'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {tokenExpiryStats.items.length > 6 && (
              <div className="px-5 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between gap-3">
                <span className="text-xs text-[#64748B]">
                  Đang hiển thị 6 / {tokenExpiryStats.items.length} Token cần gia hạn.
                </span>
                <button
                  type="button"
                  onClick={onNavigateTokenAlerts}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap"
                >
                  <span>Quản lý & gia hạn toàn bộ {tokenExpiryStats.items.length} Token</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Charts & Breakdown Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Staff Revenue / Workload BarChart */}
        <div className="xl:col-span-7 bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Hiệu suất theo nhân viên thực hiện
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Thống kê từ danh sách công việc & khách hàng
              </p>
            </div>
            <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg">
              <button
                type="button"
                onClick={() => setChartMetric('revenue')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMetric === 'revenue'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Doanh thu (VNĐ)
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('count')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMetric === 'count'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Số hồ sơ
              </button>
            </div>
          </div>

          {stats.staffChartData.length === 0 ? (
            <div className="flex-1 min-h-[260px] flex flex-col items-center justify-center text-center py-8 px-4 border border-dashed border-[#E2E8F0] rounded-lg">
              <p className="text-sm font-medium text-[#334155]">
                Chưa có dữ liệu công việc để thống kê
              </p>
              <p className="text-xs text-[#64748B] mt-1 mb-4">
                Thêm hồ sơ mới hoặc đồng bộ từ GitHub để xem biểu đồ phân bổ theo nhân viên.
              </p>
              <button
                type="button"
                onClick={onOpenNewJob}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Thêm công việc đầu tiên
              </button>
            </div>
          ) : (
            <div className="h-[270px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={stats.staffChartData}
                  margin={{ top: 8, right: 12, left: 4, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: '#475569' }}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickLine={false}
                    interval={0}
                    tickFormatter={(val: string) =>
                      val.length > 14 ? `${val.slice(0, 14)}…` : val
                    }
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    width={chartMetric === 'revenue' ? 72 : 36}
                    tickFormatter={(val: number) => {
                      if (chartMetric === 'count') return String(val);
                      if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}tr`;
                      if (val >= 1_000) return `${Math.round(val / 1_000)}k`;
                      return String(val);
                    }}
                  />
                  <Tooltip
                    cursor={{ fill: '#F1F5F9' }}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                      boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
                    }}
                    formatter={(value: unknown) => {
                      const num = Number(value) || 0;
                      return chartMetric === 'revenue'
                        ? [`${formatFee(num)} VNĐ`, 'Doanh thu']
                        : [`${num} hồ sơ`, 'Số lượng'];
                    }}
                  />
                  <Bar
                    dataKey={chartMetric}
                    fill="#1D4ED8"
                    radius={[5, 5, 0, 0]}
                    maxBarSize={44}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right: Category Breakdown */}
        <div className="xl:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Cơ cấu hồ sơ & trạng thái
            </h2>
            <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg">
              <button
                type="button"
                onClick={() => setBreakdownTab('profileType')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  breakdownTab === 'profileType'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Loại hồ sơ
              </button>
              <button
                type="button"
                onClick={() => setBreakdownTab('suspensionStatus')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  breakdownTab === 'suspensionStatus'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Tạm ngưng
              </button>
            </div>
          </div>

          {activeBreakdownList.length === 0 ? (
            <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center py-6 px-4 border border-dashed border-[#E2E8F0] rounded-lg">
              <p className="text-sm font-medium text-[#334155]">Chưa có dữ liệu phân loại</p>
              <p className="text-xs text-[#64748B] mt-1 mb-4">
                {breakdownTab === 'profileType'
                  ? 'Các loại hồ sơ sẽ tự động tổng hợp khi có công việc.'
                  : 'Các trạng thái tạm ngưng sẽ tự động tổng hợp khi có doanh nghiệp.'}
              </p>
              <button
                type="button"
                onClick={
                  breakdownTab === 'profileType' ? onOpenNewJob : onOpenNewSuspension
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                {breakdownTab === 'profileType' ? 'Thêm công việc' : 'Thêm công ty tạm ngưng'}
              </button>
            </div>
          ) : (
            <div className="space-y-3.5 overflow-y-auto max-h-[270px] pr-1">
              {activeBreakdownList.slice(0, 8).map((item) => {
                const widthPct = Math.max(8, Math.round((item.count / maxBreakdownCount) * 100));
                return (
                  <div key={item.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="font-medium text-[#0F172A] truncate" title={item.name}>
                        {item.name}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-[#475569]">
                        <strong className="text-[#0F172A]">{item.count}</strong> ·{' '}
                        {formatFee(item.revenue)} đ
                      </span>
                    </div>
                    <div className="h-2 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#1D4ED8]/80 rounded-full transition-all duration-300"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Actionable Table: Urgent Deadlines */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Hồ sơ cần chú ý (Quá hạn & Sắp đến hạn trong 3 ngày)
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Chỉ hiển thị các công việc chưa hoàn thành có ngày trả kết quả sắp đến hoặc đã quá hạn
            </p>
          </div>
          {stats.urgentJobs.length > 0 && (
            <button
              type="button"
              onClick={onNavigateUrgentJobs}
              className="text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] inline-flex items-center gap-1 whitespace-nowrap"
            >
              Xem trong danh sách công việc
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {stats.urgentJobs.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <CheckCircle2 className="w-8 h-8 text-[#16A34A] mx-auto mb-2.5" />
            <p className="text-sm font-medium text-[#0F172A]">
              Không có hồ sơ nào quá hạn hoặc sắp đến hạn
            </p>
            <p className="text-xs text-[#64748B] mt-1">
              Tất cả các hồ sơ có hẹn ngày trả kết quả đều đang đúng tiến độ hoặc đã hoàn thành.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[12px] font-semibold text-[#475569]">
                  <th className="py-3 px-4 whitespace-nowrap">MST</th>
                  <th className="py-3 px-4 whitespace-nowrap">Tên Công Ty</th>
                  <th className="py-3 px-4 whitespace-nowrap">Loại Hồ Sơ</th>
                  <th className="py-3 px-4 whitespace-nowrap">Nhân Viên</th>
                  <th className="py-3 px-4 whitespace-nowrap">Ngày Trả KQ</th>
                  <th className="py-3 px-4 whitespace-nowrap">Cảnh Báo</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-[13px]">
                {stats.urgentJobs.slice(0, 10).map(({ index, job, level, label }) => (
                  <tr
                    key={`${job.mst}-${index}`}
                    className="hover:bg-[#F8FAFC] transition-colors"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums font-medium text-[#1D4ED8] whitespace-nowrap">
                      {job.mst}
                    </td>
                    <td className="py-3 px-4 font-medium text-[#0F172A] max-w-[260px] truncate" title={job.ten_cty}>
                      {job.ten_cty}
                    </td>
                    <td className="py-3 px-4 text-[#475569] whitespace-nowrap">
                      {job.loai_hs || '—'}
                    </td>
                    <td className="py-3 px-4 text-[#475569] whitespace-nowrap">
                      {job.nhan_vien || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#334155] whitespace-nowrap">
                      {formatDateDisplay(job.ngay_kt)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          level === 'overdue' ? 'text-[#DC2626]' : 'text-[#D97706]'
                        }`}
                      >
                        {level === 'overdue' ? (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                        )}
                        {label}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onMarkJobDone(index)}
                        className="px-2.5 py-1 text-xs font-medium text-[#16A34A] hover:bg-[#F0FDF4] rounded-md transition-colors"
                      >
                        Hoàn thành
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditJob(index)}
                        className="px-2.5 py-1 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                      >
                        Chi tiết
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Firebase Cloud Storage Usage Statistics */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Thống kê dung lượng kho lưu Firebase
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Ước tính dung lượng đang chiếm trên hạn mức miễn phí 1 GB của Firebase Firestore
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('mail')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap"
          >
            <span>Quản lý & Dọn kho thư</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left summary + multi-segment bar */}
          <div className="lg:col-span-5 space-y-4">
            <div className="space-y-1">
              <div className="text-xs font-medium text-[#64748B]">
                Tổng dung lượng đã sử dụng
              </div>
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-2xl font-bold tracking-tight font-mono tabular-nums text-[#0F172A]">
                  {formatBytes(storageStats.totalBytes)}
                </span>
                <span className="text-xs text-[#64748B] font-mono tabular-nums">
                  / 1,00 GB ({storageStats.usedPctLabel})
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-[#64748B] pt-0.5">
                <span className="font-mono tabular-nums">
                  {storageStats.totalDocs} bản ghi
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-medium ${
                    storageStats.status === 'critical'
                      ? 'text-[#DC2626]'
                      : storageStats.status === 'warning'
                        ? 'text-[#D97706]'
                        : 'text-[#16A34A]'
                  }`}
                >
                  {storageStats.status === 'critical'
                    ? 'Sắp đầy bộ nhớ, nên dọn kho thư'
                    : storageStats.status === 'warning'
                      ? 'Nên dọn bớt thư lưu cũ'
                      : 'Bộ nhớ còn rất rộng rãi'}
                </span>
              </div>
            </div>

            {/* Quota progress bar */}
            <div className="space-y-2">
              <div className="h-3 w-full bg-[#F1F5F9] rounded-full overflow-hidden flex">
                {storageStats.totalBytes > 0 ? (
                  storageStats.collections
                    .filter((c) => c.bytes > 0)
                    .map((col) => {
                      const pctOfQuota = (col.bytes / storageStats.quotaBytes) * 100;
                      // Give visible slice width proportional to share when total usage is small
                      const displayWidth =
                        storageStats.usedPct < 2
                          ? Math.max(0.6, (col.sharePct / 100) * 6)
                          : Math.max(0.5, pctOfQuota);
                      return (
                        <div
                          key={col.key}
                          title={`${col.label}: ${formatBytes(col.bytes)} (${col.sharePct}%)`}
                          style={{
                            width: `${Math.min(100, displayWidth)}%`,
                            backgroundColor: col.color,
                          }}
                          className="h-full transition-all duration-300"
                        />
                      );
                    })
                ) : null}
              </div>

              <div className="flex items-center justify-between text-[11.5px] text-[#64748B] font-mono tabular-nums">
                <span>Đã dùng: {formatBytes(storageStats.totalBytes)}</span>
                <span>Còn trống: {formatBytes(storageStats.remainingBytes)}</span>
              </div>
            </div>

            <p className="text-[11.5px] text-[#64748B] leading-relaxed pt-2 border-t border-[#F1F5F9]">
              Dữ liệu công việc & tạm ngưng rất nhẹ (chỉ vài chục KB). Phần chiếm dung lượng nhiều nhất theo thời gian là{' '}
              <strong className="text-[#334155]">Kho thư lưu vĩnh viễn</strong> — bạn có thể dọn bớt định kỳ ngay trong mục Mail ảo.
            </p>
          </div>

          {/* Right breakdown table */}
          <div className="lg:col-span-7 divide-y divide-[#F1F5F9] border-t lg:border-t-0 lg:border-l border-[#E2E8F0] pt-4 lg:pt-0 lg:pl-6">
            {storageStats.collections.map((col) => (
              <div
                key={col.key}
                className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: col.color }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#0F172A] truncate">
                      {col.label}
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate">
                      {col.description}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 font-mono tabular-nums">
                  <div className="text-xs font-semibold text-[#0F172A]">
                    {formatBytes(col.bytes)}
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    {col.count} mục · {col.sharePct}%
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
