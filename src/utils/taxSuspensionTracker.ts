import {
  AccountingClient,
  JobRecord,
  TaxFilingPeriodType,
} from '../types';
import { formatDateDisplay, parseDateToLocal } from './formatters';
import { normalizeMst } from './accountingHelpers';
import {
  buildSuspensionCompanySummaries,
  DateInterval,
  diffInclusiveDays,
  extractSuspensionJobs,
  formatShortDate,
  mergeDateIntervals,
  SuspensionCompanySummary,
  SuspensionWarningDays,
} from './suspensionStats';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toUtcDayStamp(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

export function dateToIso(d: Date | null | undefined): string {
  if (!d || Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function addDaysLocal(d: Date, deltaDays: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + deltaDays);
}

export function getTodayLocal(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function getTaxPeriodBounds(
  periodType: TaxFilingPeriodType,
  year: number,
  periodNumber: number
): { start: Date; end: Date } {
  if (periodType === 'month') {
    const m = Math.max(1, Math.min(12, periodNumber || 1));
    return {
      start: new Date(year, m - 1, 1),
      end: new Date(year, m, 0),
    };
  }
  if (periodType === 'quarter') {
    const q = Math.max(1, Math.min(4, periodNumber || 1));
    const startMonth = (q - 1) * 3;
    return {
      start: new Date(year, startMonth, 1),
      end: new Date(year, startMonth + 3, 0),
    };
  }
  return {
    start: new Date(year, 0, 1),
    end: new Date(year, 11, 31),
  };
}

export function buildLinkedSuspensionMap(
  jobs: JobRecord[],
  warningDays: SuspensionWarningDays = 30
): Map<string, SuspensionCompanySummary> {
  const summaries = buildSuspensionCompanySummaries(extractSuspensionJobs(jobs), warningDays);
  const map = new Map<string, SuspensionCompanySummary>();
  for (const s of summaries) {
    const nm = normalizeMst(s.mst);
    if (nm) {
      map.set(nm, s);
    }
  }
  return map;
}

export type SuspensionSourceKind = 'none' | 'linked' | 'manual' | 'both';

export interface ResolvedClientSuspensionProfile {
  source: SuspensionSourceKind;
  linkedSummary: SuspensionCompanySummary | null;
  effectiveIntervals: DateInterval[];
  latestEffectiveStart: Date | null;
  latestEffectiveEnd: Date | null;
  resumedDate: Date | null;
  resumedDateLabel: string;
  effectiveRangeLabel: string;
  isCurrentlySuspendedToday: boolean;
  isExpiredSuspension: boolean;
  isExpiringSoon: boolean;
  daysUntilSuspensionEnd: number | null;
  /** True when client.trang_thai is still 'Tạm dừng', yet resumption date or suspension expiry has already passed */
  needsStatusSyncToActive: boolean;
  /** True when client.trang_thai === 'Tạm dừng' with no dated suspension interval anywhere */
  missingDatesWhileSuspended: boolean;
}

function truncateIntervalsAtResumption(
  intervals: DateInterval[],
  resumedDate: Date | null
): DateInterval[] {
  if (!resumedDate || intervals.length === 0) return intervals;
  const cutoff = addDaysLocal(resumedDate, -1);
  const cutoffStamp = toUtcDayStamp(cutoff);
  const next: DateInterval[] = [];

  for (const iv of intervals) {
    const sStamp = toUtcDayStamp(iv.start);
    const eStamp = toUtcDayStamp(iv.end);
    if (sStamp > cutoffStamp) {
      // Suspension starts on or after resumption date -> cancelled by early resumption
      continue;
    }
    if (eStamp > cutoffStamp) {
      next.push({
        start: iv.start,
        end: cutoff,
        days: diffInclusiveDays(iv.start, cutoff),
      });
    } else {
      next.push(iv);
    }
  }
  return mergeDateIntervals(next);
}

export function resolveClientSuspensionProfile(
  client: AccountingClient,
  linkedSummary: SuspensionCompanySummary | null,
  warningDays: SuspensionWarningDays = 30
): ResolvedClientSuspensionProfile {
  const linkedIntervals = linkedSummary?.mergedIntervals || [];
  const manualStart = parseDateToLocal(client.tam_ngung_tu);
  const manualEnd = parseDateToLocal(client.tam_ngung_den);
  const resumedDate = parseDateToLocal(client.ngay_hoat_dong_lai);

  const manualIntervals: DateInterval[] = [];
  if (manualStart && manualEnd) {
    const [s, e] =
      toUtcDayStamp(manualStart) <= toUtcDayStamp(manualEnd)
        ? [manualStart, manualEnd]
        : [manualEnd, manualStart];
    manualIntervals.push({ start: s, end: e, days: diffInclusiveDays(s, e) });
  } else if (manualStart && linkedSummary?.latestEnd && toUtcDayStamp(linkedSummary.latestEnd) >= toUtcDayStamp(manualStart)) {
    manualIntervals.push({
      start: manualStart,
      end: linkedSummary.latestEnd,
      days: diffInclusiveDays(manualStart, linkedSummary.latestEnd),
    });
  }

  const hasLinked = linkedIntervals.length > 0;
  const hasManual = manualIntervals.length > 0 || Boolean(manualStart || manualEnd || resumedDate);
  const source: SuspensionSourceKind =
    hasLinked && hasManual
      ? 'both'
      : hasManual
      ? 'manual'
      : hasLinked
      ? 'linked'
      : 'none';

  const mergedRaw = mergeDateIntervals([...linkedIntervals, ...manualIntervals]);
  const effectiveIntervals = truncateIntervalsAtResumption(mergedRaw, resumedDate);

  const latestInterval =
    effectiveIntervals.length > 0
      ? effectiveIntervals[effectiveIntervals.length - 1]
      : null;
  const latestEffectiveStart = latestInterval?.start ?? null;
  const latestEffectiveEnd = latestInterval?.end ?? null;

  const today = getTodayLocal();
  const todayStamp = toUtcDayStamp(today);

  const isCurrentlySuspendedToday = effectiveIntervals.some(
    (iv) => todayStamp >= toUtcDayStamp(iv.start) && todayStamp <= toUtcDayStamp(iv.end)
  );

  const daysUntilSuspensionEnd = latestEffectiveEnd
    ? Math.round((toUtcDayStamp(latestEffectiveEnd) - todayStamp) / MS_PER_DAY)
    : null;

  const isExpiredSuspension =
    !isCurrentlySuspendedToday &&
    latestEffectiveEnd !== null &&
    toUtcDayStamp(latestEffectiveEnd) < todayStamp;

  const isExpiringSoon =
    isCurrentlySuspendedToday &&
    daysUntilSuspensionEnd !== null &&
    daysUntilSuspensionEnd >= 0 &&
    daysUntilSuspensionEnd <= warningDays;

  const hasResumedByToday =
    resumedDate !== null && toUtcDayStamp(resumedDate) <= todayStamp;

  const needsStatusSyncToActive =
    client.trang_thai === 'Tạm dừng' && (hasResumedByToday || isExpiredSuspension);

  const missingDatesWhileSuspended =
    client.trang_thai === 'Tạm dừng' &&
    effectiveIntervals.length === 0 &&
    !resumedDate;

  const effectiveRangeLabel =
    effectiveIntervals.length > 0
      ? effectiveIntervals
          .map((iv) => `${formatShortDate(iv.start)} – ${formatShortDate(iv.end)}`)
          .join('; ')
      : manualStart
      ? `Từ ${formatShortDate(manualStart)} (chưa rõ ngày kết thúc)`
      : '';

  return {
    source,
    linkedSummary,
    effectiveIntervals,
    latestEffectiveStart,
    latestEffectiveEnd,
    resumedDate,
    resumedDateLabel: resumedDate ? formatShortDate(resumedDate) : '',
    effectiveRangeLabel,
    isCurrentlySuspendedToday,
    isExpiredSuspension,
    isExpiringSoon,
    daysUntilSuspensionEnd,
    needsStatusSyncToActive,
    missingDatesWhileSuspended,
  };
}

export type TaxPeriodSuspensionCategory =
  | 'active_normal'
  | 'resumed_must_file'
  | 'partial_suspension_must_file'
  | 'full_suspension_exempt'
  | 'stopped';

export interface ClientTaxPeriodEvaluation {
  category: TaxPeriodSuspensionCategory;
  /** True when the enterprise must file tax declarations for the selected period */
  mustFile: boolean;
  /** True when the enterprise is exempt due to full-calendar-period suspension (Nghị định 126/2020/NĐ-CP) */
  isExempt: boolean;
  /** Concise single-line Vietnamese label for the table */
  statusLabel: string;
  /** Secondary detail text with exact DD/MM/YYYY range */
  detailLabel: string;
  /** Semantic tone for text emphasis */
  tone: 'neutral' | 'emerald' | 'amber' | 'rose' | 'slate';
  profile: ResolvedClientSuspensionProfile;
  /** Suggested default resumption ISO date if user clicks quick "Hoạt động trở lại" */
  suggestedResumeIso: string;
}

export function evaluateClientTaxPeriodStatus(
  client: AccountingClient,
  linkedSummary: SuspensionCompanySummary | null,
  periodType: TaxFilingPeriodType,
  year: number,
  periodNumber: number,
  warningDays: SuspensionWarningDays = 30
): ClientTaxPeriodEvaluation {
  const profile = resolveClientSuspensionProfile(client, linkedSummary, warningDays);

  const suggestedResumeIso = profile.resumedDate
    ? dateToIso(profile.resumedDate)
    : profile.latestEffectiveEnd && toUtcDayStamp(profile.latestEffectiveEnd) < toUtcDayStamp(getTodayLocal())
    ? dateToIso(addDaysLocal(profile.latestEffectiveEnd, 1))
    : dateToIso(getTodayLocal());

  if (client.trang_thai === 'Ngừng dịch vụ') {
    return {
      category: 'stopped',
      mustFile: false,
      isExempt: true,
      statusLabel: 'Ngừng dịch vụ',
      detailLabel: '',
      tone: 'slate',
      profile,
      suggestedResumeIso,
    };
  }

  const { start: periodStart, end: periodEnd } = getTaxPeriodBounds(
    periodType,
    year,
    periodNumber
  );
  const pStartStamp = toUtcDayStamp(periodStart);
  const pEndStamp = toUtcDayStamp(periodEnd);
  const todayStamp = toUtcDayStamp(getTodayLocal());

  // 1. Full calendar period coverage -> Exempt (Nghị định 126/2020/NĐ-CP)
  const coveringInterval = profile.effectiveIntervals.find(
    (iv) => toUtcDayStamp(iv.start) <= pStartStamp && toUtcDayStamp(iv.end) >= pEndStamp
  );
  if (coveringInterval) {
    return {
      category: 'full_suspension_exempt',
      mustFile: false,
      isExempt: true,
      statusLabel: 'Miễn nộp · Tạm ngưng trọn kỳ',
      detailLabel: `Tạm ngưng ${formatShortDate(coveringInterval.start)} – ${formatShortDate(coveringInterval.end)}`,
      tone: 'slate',
      profile,
      suggestedResumeIso,
    };
  }

  // 2. Partial overlap with the selected period -> MUST FILE
  const overlappingIntervals = profile.effectiveIntervals.filter(
    (iv) => toUtcDayStamp(iv.start) <= pEndStamp && toUtcDayStamp(iv.end) >= pStartStamp
  );
  if (overlappingIntervals.length > 0) {
    const firstOv = overlappingIntervals[0];
    const lastOv = overlappingIntervals[overlappingIntervals.length - 1];
    const resumedInsidePeriod =
      (profile.resumedDate !== null &&
        toUtcDayStamp(profile.resumedDate) >= pStartStamp &&
        toUtcDayStamp(profile.resumedDate) <= pEndStamp) ||
      (toUtcDayStamp(firstOv.start) <= pStartStamp && toUtcDayStamp(lastOv.end) < pEndStamp);

    if (resumedInsidePeriod) {
      const resumeDay =
        profile.resumedDate && toUtcDayStamp(profile.resumedDate) >= pStartStamp
          ? profile.resumedDate
          : addDaysLocal(lastOv.end, 1);
      const isLateSync = client.trang_thai === 'Tạm dừng' && toUtcDayStamp(resumeDay) <= todayStamp;
      return {
        category: 'resumed_must_file',
        mustFile: true,
        isExempt: false,
        statusLabel: isLateSync
          ? 'Hết hạn tạm ngưng · Cần kê khai'
          : 'Hoạt động lại trong kỳ · Cần kê khai',
        detailLabel: `Hoạt động lại từ ${formatShortDate(resumeDay)} (tạm ngưng đến ${formatShortDate(lastOv.end)})`,
        tone: isLateSync ? 'rose' : 'emerald',
        profile,
        suggestedResumeIso: dateToIso(resumeDay),
      };
    }

    return {
      category: 'partial_suspension_must_file',
      mustFile: true,
      isExempt: false,
      statusLabel: 'Tạm ngưng không trọn kỳ · Cần kê khai',
      detailLabel: `Tạm ngưng ${formatShortDate(firstOv.start)} – ${formatShortDate(lastOv.end)}`,
      tone: 'amber',
      profile,
      suggestedResumeIso,
    };
  }

  // 3. No overlap in this period, check if marked 'Tạm dừng' without any dates
  if (profile.missingDatesWhileSuspended) {
    return {
      category: 'full_suspension_exempt',
      mustFile: false,
      isExempt: true,
      statusLabel: 'Đang đánh dấu Tạm dừng · Thiếu mốc ngày',
      detailLabel: 'Cập nhật ngày tạm ngưng để hệ thống phân loại chính xác',
      tone: 'amber',
      profile,
      suggestedResumeIso,
    };
  }

  // 4. Check if client resumed or expired suspension recently / still marked 'Tạm dừng'
  const resumedDate = profile.resumedDate;
  const latestEnd = profile.latestEffectiveEnd;

  // Still marked 'Tạm dừng' even though no suspension covers this period
  if (client.trang_thai === 'Tạm dừng') {
    if (resumedDate && toUtcDayStamp(resumedDate) <= pEndStamp) {
      return {
        category: 'resumed_must_file',
        mustFile: true,
        isExempt: false,
        statusLabel: 'Đã hoạt động lại · Chưa đổi trạng thái',
        detailLabel: `Hoạt động lại từ ${formatShortDate(resumedDate)}`,
        tone: 'rose',
        profile,
        suggestedResumeIso: dateToIso(resumedDate),
      };
    }
    if (latestEnd && toUtcDayStamp(latestEnd) < pStartStamp) {
      const resumeDay = addDaysLocal(latestEnd, 1);
      return {
        category: 'resumed_must_file',
        mustFile: true,
        isExempt: false,
        statusLabel: 'Hết hạn tạm ngưng · Cần kê khai',
        detailLabel: `Hết hạn ${formatShortDate(latestEnd)} · Hoạt động lại từ ${formatShortDate(resumeDay)}`,
        tone: 'rose',
        profile,
        suggestedResumeIso: dateToIso(resumeDay),
      };
    }
    // Future suspension starts after this period -> must file this period!
    if (profile.latestEffectiveStart && toUtcDayStamp(profile.latestEffectiveStart) > pEndStamp) {
      return {
        category: 'partial_suspension_must_file',
        mustFile: true,
        isExempt: false,
        statusLabel: 'Chưa đến kỳ tạm ngưng · Cần kê khai',
        detailLabel: `Bắt đầu tạm ngưng từ ${formatShortDate(profile.latestEffectiveStart)}`,
        tone: 'amber',
        profile,
        suggestedResumeIso,
      };
    }
  }

  // Active client ('Đang phục vụ') who recently resumed before/within this period
  if (resumedDate) {
    const rStamp = toUtcDayStamp(resumedDate);
    const daysBeforePeriodStart = Math.round((pStartStamp - rStamp) / MS_PER_DAY);
    if (rStamp <= pEndStamp && daysBeforePeriodStart <= 365) {
      return {
        category: 'resumed_must_file',
        mustFile: true,
        isExempt: false,
        statusLabel: 'Hoạt động trở lại · Cần kê khai',
        detailLabel: `Hoạt động lại từ ${formatShortDate(resumedDate)}`,
        tone: 'emerald',
        profile,
        suggestedResumeIso: dateToIso(resumedDate),
      };
    }
  }

  if (latestEnd && toUtcDayStamp(latestEnd) < pStartStamp) {
    const daysSinceEndBeforePeriod = Math.round(
      (pStartStamp - toUtcDayStamp(latestEnd)) / MS_PER_DAY
    );
    if (daysSinceEndBeforePeriod <= 180) {
      const resumeDay = addDaysLocal(latestEnd, 1);
      return {
        category: 'resumed_must_file',
        mustFile: true,
        isExempt: false,
        statusLabel: 'Hết hạn tạm ngưng · Cần kê khai',
        detailLabel: `Hết tạm ngưng ${formatShortDate(latestEnd)} · Hoạt động lại từ ${formatShortDate(resumeDay)}`,
        tone: 'emerald',
        profile,
        suggestedResumeIso: dateToIso(resumeDay),
      };
    }
  }

  // 5. Normal active client
  return {
    category: 'active_normal',
    mustFile: true,
    isExempt: false,
    statusLabel: 'Đang hoạt động',
    detailLabel: '',
    tone: 'neutral',
    profile,
    suggestedResumeIso,
  };
}

export interface UnlistedSuspensionTaxAlert {
  summary: SuspensionCompanySummary;
  normalizedMst: string;
  level: 'expired' | 'expiring_soon';
  daysUntilEnd: number;
  endDateLabel: string;
  suggestedResumeIso: string;
  suggestedStartIso: string;
  suggestedEndIso: string;
}

export function findUnlistedSuspensionTaxAlerts(
  jobs: JobRecord[],
  accountingClients: AccountingClient[],
  warningDays: SuspensionWarningDays = 30
): UnlistedSuspensionTaxAlert[] {
  const existingMstSet = new Set<string>();
  for (const c of accountingClients) {
    const nm = normalizeMst(c.mst);
    if (nm) existingMstSet.add(nm);
  }

  const summaries = buildSuspensionCompanySummaries(
    extractSuspensionJobs(jobs),
    warningDays
  );

  const alerts: UnlistedSuspensionTaxAlert[] = [];
  for (const s of summaries) {
    const nm = normalizeMst(s.mst);
    if (!nm || existingMstSet.has(nm)) continue;
    if (s.expiryAlert.level !== 'expired' && s.expiryAlert.level !== 'expiring_soon') {
      continue;
    }

    const latestChain = s.chains.length > 0 ? s.chains[s.chains.length - 1] : null;
    const startDate = latestChain?.start || s.earliestStart;
    const endDate = latestChain?.end || s.latestEnd;
    const suggestedResumeIso =
      s.expiryAlert.level === 'expired' && endDate
        ? dateToIso(addDaysLocal(endDate, 1))
        : '';

    alerts.push({
      summary: s,
      normalizedMst: nm,
      level: s.expiryAlert.level,
      daysUntilEnd: s.expiryAlert.daysUntilEnd ?? 0,
      endDateLabel: s.expiryAlert.endDateLabel || (endDate ? formatShortDate(endDate) : ''),
      suggestedResumeIso,
      suggestedStartIso: dateToIso(startDate),
      suggestedEndIso: dateToIso(endDate),
    });
  }

  // Sort: expired (most recently expired first so active resumption candidates stand out), then expiring soonest
  alerts.sort((a, b) => {
    if (a.level !== b.level) return a.level === 'expired' ? -1 : 1;
    if (a.level === 'expired') {
      // Recently expired (e.g. -5 days) before very old expired (-400 days)
      return b.daysUntilEnd - a.daysUntilEnd;
    }
    return a.daysUntilEnd - b.daysUntilEnd;
  });

  return alerts;
}

export function buildAccountingClientPrefillFromSuspension(
  summary: SuspensionCompanySummary
): Partial<AccountingClient> {
  const latestJob = summary.jobs[summary.jobs.length - 1]?.job;
  const latestChain =
    summary.chains.length > 0 ? summary.chains[summary.chains.length - 1] : null;
  const startDate = latestChain?.start || summary.earliestStart;
  const endDate = latestChain?.end || summary.latestEnd;
  const isExpired = summary.expiryAlert.level === 'expired';
  const suggestedResumeIso =
    isExpired && endDate ? dateToIso(addDaysLocal(endDate, 1)) : '';

  const noteParts = [
    summary.periodsSummaryLabel && summary.periodsSummaryLabel !== 'Chưa rõ thời gian'
      ? `Liên kết từ Thống kê Tạm ngưng (${summary.periodsSummaryLabel})`
      : 'Liên kết từ Thống kê Tạm ngưng',
  ];

  return {
    mst: summary.mst,
    ten_cty: summary.ten_cty === '(Chưa rõ tên công ty)' ? '' : summary.ten_cty,
    ten_khach: summary.ten_khach || '',
    sdt: summary.fone || '',
    nhan_vien: latestJob?.nhan_vien || '',
    trang_thai: isExpired ? 'Đang phục vụ' : 'Tạm dừng',
    ngay_bat_dau: suggestedResumeIso || dateToIso(getTodayLocal()),
    tam_ngung_tu: dateToIso(startDate),
    tam_ngung_den: dateToIso(endDate),
    ngay_hoat_dong_lai: suggestedResumeIso,
    ky_ke_khai: 'Quý',
    chu_ky_phi: 'Quý',
    ghi_chu: noteParts.join(' · '),
  };
}

export function formatClientSuspensionSummaryLine(
  client: AccountingClient,
  linkedSummary: SuspensionCompanySummary | null
): {
  hasSuspensionInfo: boolean;
  label: string;
  tone: 'neutral' | 'amber' | 'rose' | 'emerald' | 'slate';
  needsSyncToActive: boolean;
} {
  const profile = resolveClientSuspensionProfile(client, linkedSummary);

  if (profile.needsStatusSyncToActive) {
    const refDate = profile.resumedDateLabel || (profile.latestEffectiveEnd ? formatShortDate(profile.latestEffectiveEnd) : '');
    return {
      hasSuspensionInfo: true,
      label: profile.resumedDateLabel
        ? `Hoạt động lại từ ${profile.resumedDateLabel} · Cần chuyển Đang phục vụ`
        : `Hết hạn tạm ngưng ${refDate} · Cần chuyển Đang phục vụ`,
      tone: 'rose',
      needsSyncToActive: true,
    };
  }

  if (profile.isCurrentlySuspendedToday && profile.latestEffectiveEnd) {
    const startStr = profile.latestEffectiveStart ? formatShortDate(profile.latestEffectiveStart) : '';
    const endStr = formatShortDate(profile.latestEffectiveEnd);
    return {
      hasSuspensionInfo: true,
      label: profile.isExpiringSoon
        ? `Tạm ngưng ${startStr} – ${endStr} · Sắp hết hạn (${profile.daysUntilSuspensionEnd} ngày)`
        : `Đang tạm ngưng ${startStr} – ${endStr}`,
      tone: profile.isExpiringSoon ? 'amber' : 'slate',
      needsSyncToActive: false,
    };
  }

  if (profile.resumedDate) {
    return {
      hasSuspensionInfo: true,
      label: `Hoạt động trở lại từ ${formatDateDisplay(client.ngay_hoat_dong_lai) || profile.resumedDateLabel}`,
      tone: 'emerald',
      needsSyncToActive: false,
    };
  }

  if (profile.isExpiredSuspension && profile.latestEffectiveEnd) {
    return {
      hasSuspensionInfo: true,
      label: `Hết tạm ngưng ${formatShortDate(profile.latestEffectiveEnd)}`,
      tone: 'emerald',
      needsSyncToActive: false,
    };
  }

  if (profile.missingDatesWhileSuspended) {
    return {
      hasSuspensionInfo: true,
      label: 'Tạm dừng · Chưa nhập mốc ngày tạm ngưng',
      tone: 'amber',
      needsSyncToActive: false,
    };
  }

  return {
    hasSuspensionInfo: false,
    label: '',
    tone: 'neutral',
    needsSyncToActive: false,
  };
}
