import {
  AccountingClient,
  AccountingClientStatus,
  CompanyClosureOutcome,
  CompanyClosureRecord,
  JobRecord,
  TaxFilingPeriodType,
} from '../types';
import {
  formatDateDisplay,
  getEffectiveProgress,
  parseDateToLocal,
  removeVietnameseTones,
} from './formatters';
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

export function isDissolutionJob(job: JobRecord): boolean {
  const hay = removeVietnameseTones((job.loai_hs || '').toLowerCase());
  return hay.includes('giai the');
}

export function closureOutcomeToClientStatus(
  outcome: CompanyClosureOutcome
): AccountingClientStatus {
  if (outcome === 'dang_giai_the') return 'Đang giải thể';
  if (outcome === 'da_giai_the') return 'Đã giải thể';
  return 'Bỏ luôn';
}

export function clientStatusToClosureOutcome(
  status: AccountingClientStatus | string | undefined
): CompanyClosureOutcome | null {
  if (status === 'Đang giải thể') return 'dang_giai_the';
  if (status === 'Đã giải thể') return 'da_giai_the';
  if (status === 'Bỏ luôn') return 'bo_luon';
  return null;
}

export function getClosureOutcomeLabel(outcome: CompanyClosureOutcome): string {
  if (outcome === 'dang_giai_the') return 'Đang giải thể';
  if (outcome === 'da_giai_the') return 'Đã giải thể';
  return 'Bỏ luôn';
}

export interface LinkedDissolutionInfo {
  mst: string;
  outcome: 'dang_giai_the' | 'da_giai_the';
  latestJob: JobRecord;
  effectiveDate: string;
  progressLabel: string;
  jobCount: number;
}

export function buildLinkedDissolutionMap(
  jobs: JobRecord[]
): Map<string, LinkedDissolutionInfo> {
  const grouped = new Map<string, JobRecord[]>();
  for (const job of jobs) {
    if (!isDissolutionJob(job)) continue;
    const nm = normalizeMst(job.mst);
    if (!nm) continue;
    const list = grouped.get(nm) || [];
    list.push(job);
    grouped.set(nm, list);
  }

  const result = new Map<string, LinkedDissolutionInfo>();
  for (const [nm, list] of grouped.entries()) {
    const sorted = [...list].sort((a, b) => {
      const da = parseDateToLocal(a.ngay_kt || a.ngay_nhan)?.getTime() ?? a.updatedAtMs ?? 0;
      const db = parseDateToLocal(b.ngay_kt || b.ngay_nhan)?.getTime() ?? b.updatedAtMs ?? 0;
      return db - da;
    });
    const latest = sorted[0];
    const progress = getEffectiveProgress(latest);
    const isCompleted = progress === 'Hoàn thành';
    const refDate = isCompleted
      ? latest.ngay_kt || latest.ngay_nhan || ''
      : latest.ngay_nhan || latest.ngay_kt || '';
    result.set(nm, {
      mst: latest.mst,
      outcome: isCompleted ? 'da_giai_the' : 'dang_giai_the',
      latestJob: latest,
      effectiveDate: refDate,
      progressLabel: progress,
      jobCount: list.length,
    });
  }
  return result;
}

export interface ResolvedCompanyDisposition {
  mst: string;
  outcome: CompanyClosureOutcome;
  label: string;
  shortLabel: string;
  source: 'client_status' | 'closure_record' | 'dissolution_job';
  sourceLabel: string;
  effectiveDate: string;
  note: string;
  isManual: boolean;
  /** Suppresses suspension expiry / renewal contact alerts */
  stopsSuspensionAlerts: boolean;
  /** Stops tax filing progress tracking & removes from pending KPIs */
  stopsTaxTracking: boolean;
  /** Remains in tax filing tracker for final dissolution settlement */
  needsTaxSettlementTracking: boolean;
  tone: 'indigo' | 'slate' | 'rose';
  closureDocId?: string;
}

function makeDisposition(
  mst: string,
  outcome: CompanyClosureOutcome,
  source: ResolvedCompanyDisposition['source'],
  effectiveDate: string,
  note: string,
  closureDocId?: string
): ResolvedCompanyDisposition {
  const label = getClosureOutcomeLabel(outcome);
  const sourceLabel =
    source === 'dissolution_job'
      ? 'Liên kết hồ sơ Giải thể'
      : source === 'client_status'
      ? 'Từ Khách hàng Kế toán'
      : 'Đã đánh dấu đóng hồ sơ';
  return {
    mst,
    outcome,
    label,
    shortLabel:
      outcome === 'dang_giai_the'
        ? 'Đang giải thể'
        : outcome === 'da_giai_the'
        ? 'Đã giải thể'
        : 'Bỏ luôn',
    source,
    sourceLabel,
    effectiveDate: effectiveDate || '',
    note: note || '',
    isManual: source !== 'dissolution_job',
    stopsSuspensionAlerts: true,
    stopsTaxTracking: outcome === 'da_giai_the' || outcome === 'bo_luon',
    needsTaxSettlementTracking: outcome === 'dang_giai_the',
    tone:
      outcome === 'dang_giai_the'
        ? 'indigo'
        : outcome === 'da_giai_the'
        ? 'slate'
        : 'rose',
    closureDocId,
  };
}

/**
 * Resolves unified dissolution/abandonment disposition per normalized MST across:
 * 1) Explicit AccountingClient status ('Đang giải thể' | 'Đã giải thể' | 'Bỏ luôn')
 * 2) Explicit CompanyClosureRecord ('companyClosures' collection)
 * 3) Auto-detected 'Giải thể' job from 'jobs' collection
 */
export function buildCompanyDispositionMap(
  jobs: JobRecord[],
  accountingClients: AccountingClient[],
  companyClosures: CompanyClosureRecord[] = []
): Map<string, ResolvedCompanyDisposition> {
  const map = new Map<string, ResolvedCompanyDisposition>();

  // 3. Lowest precedence: auto-linked dissolution jobs
  const linkedDissolutions = buildLinkedDissolutionMap(jobs);
  for (const [nm, info] of linkedDissolutions.entries()) {
    const note = info.latestJob.loai_hs
      ? `${info.latestJob.loai_hs} (${info.progressLabel})`
      : `Hồ sơ Giải thể (${info.progressLabel})`;
    map.set(
      nm,
      makeDisposition(info.mst, info.outcome, 'dissolution_job', info.effectiveDate, note)
    );
  }

  // 2. Explicit closure records (works for both non-accounting & accounting MSTs)
  for (const closure of companyClosures) {
    const nm = normalizeMst(closure.mst);
    if (!nm) continue;
    map.set(
      nm,
      makeDisposition(
        closure.mst,
        closure.outcome,
        'closure_record',
        closure.effectiveDate || '',
        closure.note || '',
        closure.docId
      )
    );
  }

  // 1. Highest precedence: explicit AccountingClient dissolution/abandonment status
  for (const client of accountingClients) {
    const outcome = clientStatusToClosureOutcome(client.trang_thai);
    if (!outcome) continue;
    const nm = normalizeMst(client.mst);
    if (!nm) continue;
    const existingClosure = companyClosures.find((c) => normalizeMst(c.mst) === nm);
    map.set(
      nm,
      makeDisposition(
        client.mst,
        outcome,
        'client_status',
        client.ngay_giai_the || existingClosure?.effectiveDate || '',
        client.ly_do_ngung || existingClosure?.note || '',
        existingClosure?.docId
      )
    );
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
  | 'dissolving_must_file'
  | 'full_suspension_exempt'
  | 'dissolved_stopped'
  | 'abandoned_stopped'
  | 'stopped';

export interface ClientTaxPeriodEvaluation {
  category: TaxPeriodSuspensionCategory;
  /** True when the enterprise must file tax declarations for the selected period */
  mustFile: boolean;
  /** True when the enterprise is exempt or stopped from tax filing tracking */
  isExempt: boolean;
  /** Concise single-line Vietnamese label for the table */
  statusLabel: string;
  /** Secondary detail text with exact DD/MM/YYYY range */
  detailLabel: string;
  /** Semantic tone for text emphasis */
  tone: 'neutral' | 'emerald' | 'amber' | 'rose' | 'slate' | 'indigo';
  profile: ResolvedClientSuspensionProfile;
  disposition: ResolvedCompanyDisposition | null;
  /** Suggested default resumption ISO date if user clicks quick "Hoạt động trở lại" */
  suggestedResumeIso: string;
}

export function evaluateClientTaxPeriodStatus(
  client: AccountingClient,
  linkedSummary: SuspensionCompanySummary | null,
  periodType: TaxFilingPeriodType,
  year: number,
  periodNumber: number,
  warningDays: SuspensionWarningDays = 30,
  disposition: ResolvedCompanyDisposition | null = null
): ClientTaxPeriodEvaluation {
  const profile = resolveClientSuspensionProfile(client, linkedSummary, warningDays);

  const suggestedResumeIso = profile.resumedDate
    ? dateToIso(profile.resumedDate)
    : profile.latestEffectiveEnd && toUtcDayStamp(profile.latestEffectiveEnd) < toUtcDayStamp(getTodayLocal())
    ? dateToIso(addDaysLocal(profile.latestEffectiveEnd, 1))
    : dateToIso(getTodayLocal());

  // 0A. Completed dissolution or Abandoned or Stopped -> Stop tax tracking
  const effectiveOutcome =
    clientStatusToClosureOutcome(client.trang_thai) || disposition?.outcome || null;

  if (effectiveOutcome === 'da_giai_the') {
    const dLabel = client.ngay_giai_the || disposition?.effectiveDate || '';
    const noteText = client.ly_do_ngung || disposition?.note || '';
    const detailParts = [
      dLabel ? `Hoàn tất ${formatDateDisplay(dLabel) || dLabel}` : '',
      noteText,
    ].filter(Boolean);
    return {
      category: 'dissolved_stopped',
      mustFile: false,
      isExempt: true,
      statusLabel: 'Đã giải thể · Ngừng theo dõi thuế',
      detailLabel: detailParts.join(' · '),
      tone: 'slate',
      profile,
      disposition,
      suggestedResumeIso,
    };
  }

  if (effectiveOutcome === 'bo_luon') {
    const dLabel = client.ngay_giai_the || disposition?.effectiveDate || '';
    const noteText = client.ly_do_ngung || disposition?.note || '';
    const detailParts = [
      dLabel ? `Ghi nhận ${formatDateDisplay(dLabel) || dLabel}` : '',
      noteText,
    ].filter(Boolean);
    return {
      category: 'abandoned_stopped',
      mustFile: false,
      isExempt: true,
      statusLabel: 'Bỏ luôn · Ngừng theo dõi thuế',
      detailLabel: detailParts.join(' · '),
      tone: 'rose',
      profile,
      disposition,
      suggestedResumeIso,
    };
  }

  if (client.trang_thai === 'Ngừng dịch vụ') {
    return {
      category: 'stopped',
      mustFile: false,
      isExempt: true,
      statusLabel: 'Ngừng dịch vụ',
      detailLabel: client.ly_do_ngung || '',
      tone: 'slate',
      profile,
      disposition,
      suggestedResumeIso,
    };
  }

  // 0B. Currently dissolving -> MUST FILE (track final tax declarations & tax settlement)
  if (effectiveOutcome === 'dang_giai_the') {
    const dLabel = client.ngay_giai_the || disposition?.effectiveDate || '';
    const noteText = client.ly_do_ngung || disposition?.note || '';
    const detailParts = [
      dLabel ? `Nộp giải thể ${formatDateDisplay(dLabel) || dLabel}` : '',
      noteText || (disposition?.source === 'dissolution_job' ? 'Tự liên kết từ hồ sơ Giải thể' : ''),
    ].filter(Boolean);
    return {
      category: 'dissolving_must_file',
      mustFile: true,
      isExempt: false,
      statusLabel: 'Đang giải thể · Theo dõi quyết toán thuế',
      detailLabel: detailParts.join(' · '),
      tone: 'indigo',
      profile,
      disposition,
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
      disposition,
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
        disposition,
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
      disposition,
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
      disposition,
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
        disposition,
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
        disposition,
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
        disposition,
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
        disposition,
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
        disposition,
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
    disposition,
    suggestedResumeIso,
  };
}

export interface UnlistedSuspensionTaxAlert {
  summary: SuspensionCompanySummary;
  normalizedMst: string;
  level: 'expired' | 'expiring_soon' | 'dissolving';
  daysUntilEnd: number;
  endDateLabel: string;
  suggestedResumeIso: string;
  suggestedStartIso: string;
  suggestedEndIso: string;
  disposition: ResolvedCompanyDisposition | null;
}

export function findUnlistedSuspensionTaxAlerts(
  jobs: JobRecord[],
  accountingClients: AccountingClient[],
  warningDays: SuspensionWarningDays = 30,
  companyClosures: CompanyClosureRecord[] = []
): UnlistedSuspensionTaxAlert[] {
  const existingMstSet = new Set<string>();
  for (const c of accountingClients) {
    const nm = normalizeMst(c.mst);
    if (nm) existingMstSet.add(nm);
  }

  const dispositionMap = buildCompanyDispositionMap(jobs, accountingClients, companyClosures);

  const summaries = buildSuspensionCompanySummaries(
    extractSuspensionJobs(jobs),
    warningDays
  );

  const alerts: UnlistedSuspensionTaxAlert[] = [];
  for (const s of summaries) {
    const nm = normalizeMst(s.mst);
    if (!nm || existingMstSet.has(nm)) continue;

    const disposition = dispositionMap.get(nm) || null;
    // Completed dissolution or abandoned -> completely silenced from tax alerts
    if (disposition?.stopsTaxTracking) continue;

    const isDissolving = disposition?.outcome === 'dang_giai_the';
    if (
      !isDissolving &&
      s.expiryAlert.level !== 'expired' &&
      s.expiryAlert.level !== 'expiring_soon'
    ) {
      continue;
    }

    const latestChain = s.chains.length > 0 ? s.chains[s.chains.length - 1] : null;
    const startDate = latestChain?.start || s.earliestStart;
    const endDate = latestChain?.end || s.latestEnd;
    const suggestedResumeIso =
      !isDissolving && s.expiryAlert.level === 'expired' && endDate
        ? dateToIso(addDaysLocal(endDate, 1))
        : '';

    alerts.push({
      summary: s,
      normalizedMst: nm,
      level: isDissolving
        ? 'dissolving'
        : (s.expiryAlert.level as 'expired' | 'expiring_soon'),
      daysUntilEnd: s.expiryAlert.daysUntilEnd ?? 0,
      endDateLabel: s.expiryAlert.endDateLabel || (endDate ? formatShortDate(endDate) : ''),
      suggestedResumeIso,
      suggestedStartIso: dateToIso(startDate),
      suggestedEndIso: dateToIso(endDate),
      disposition,
    });
  }

  // Sort: dissolving first (needs settlement), then expired (most recent first), then expiring soonest
  const rank = (lvl: UnlistedSuspensionTaxAlert['level']) =>
    lvl === 'dissolving' ? 0 : lvl === 'expired' ? 1 : 2;
  alerts.sort((a, b) => {
    if (a.level !== b.level) return rank(a.level) - rank(b.level);
    if (a.level === 'expired') {
      return b.daysUntilEnd - a.daysUntilEnd;
    }
    return a.daysUntilEnd - b.daysUntilEnd;
  });

  return alerts;
}

export function buildAccountingClientPrefillFromSuspension(
  summary: SuspensionCompanySummary,
  disposition?: ResolvedCompanyDisposition | null
): Partial<AccountingClient> {
  const latestJob = summary.jobs[summary.jobs.length - 1]?.job;
  const latestChain =
    summary.chains.length > 0 ? summary.chains[summary.chains.length - 1] : null;
  const startDate = latestChain?.start || summary.earliestStart;
  const endDate = latestChain?.end || summary.latestEnd;
  const isDissolving = disposition?.outcome === 'dang_giai_the';
  const isExpired = summary.expiryAlert.level === 'expired';
  const suggestedResumeIso =
    !isDissolving && isExpired && endDate ? dateToIso(addDaysLocal(endDate, 1)) : '';

  const noteParts = [
    summary.periodsSummaryLabel && summary.periodsSummaryLabel !== 'Chưa rõ thời gian'
      ? `Liên kết từ Thống kê Tạm ngưng (${summary.periodsSummaryLabel})`
      : 'Liên kết từ Thống kê Tạm ngưng',
  ];
  if (isDissolving) {
    noteParts.push('Đang làm thủ tục giải thể — cần theo dõi quyết toán thuế');
  }

  return {
    mst: summary.mst,
    ten_cty: summary.ten_cty === '(Chưa rõ tên công ty)' ? '' : summary.ten_cty,
    ten_khach: summary.ten_khach || '',
    sdt: summary.fone || '',
    nhan_vien: latestJob?.nhan_vien || '',
    trang_thai: isDissolving
      ? 'Đang giải thể'
      : isExpired
      ? 'Đang phục vụ'
      : 'Tạm dừng',
    ngay_bat_dau: suggestedResumeIso || dateToIso(getTodayLocal()),
    tam_ngung_tu: dateToIso(startDate),
    tam_ngung_den: dateToIso(endDate),
    ngay_hoat_dong_lai: suggestedResumeIso,
    ngay_giai_the: isDissolving ? disposition?.effectiveDate || dateToIso(getTodayLocal()) : '',
    ly_do_ngung: isDissolving ? disposition?.note || '' : '',
    ky_ke_khai: 'Quý',
    chu_ky_phi: 'Quý',
    ghi_chu: noteParts.join(' · '),
  };
}

export function formatClientSuspensionSummaryLine(
  client: AccountingClient,
  linkedSummary: SuspensionCompanySummary | null,
  disposition: ResolvedCompanyDisposition | null = null
): {
  hasSuspensionInfo: boolean;
  label: string;
  tone: 'neutral' | 'amber' | 'rose' | 'emerald' | 'slate' | 'indigo';
  needsSyncToActive: boolean;
} {
  const effectiveOutcome =
    clientStatusToClosureOutcome(client.trang_thai) || disposition?.outcome || null;

  if (effectiveOutcome === 'dang_giai_the') {
    const dStr = client.ngay_giai_the || disposition?.effectiveDate || '';
    const extra = client.ly_do_ngung || disposition?.note || '';
    return {
      hasSuspensionInfo: true,
      label: [
        'Đang giải thể · Tiếp tục theo dõi thuế',
        dStr ? `từ ${formatDateDisplay(dStr) || dStr}` : '',
        extra ? `(${extra})` : '',
      ]
        .filter(Boolean)
        .join(' '),
      tone: 'indigo',
      needsSyncToActive: false,
    };
  }

  if (effectiveOutcome === 'da_giai_the') {
    const dStr = client.ngay_giai_the || disposition?.effectiveDate || '';
    return {
      hasSuspensionInfo: true,
      label: dStr
        ? `Đã giải thể (${formatDateDisplay(dStr) || dStr}) · Ngừng thuế & phí mới`
        : 'Đã giải thể · Ngừng theo dõi thuế & phí kỳ mới',
      tone: 'slate',
      needsSyncToActive: false,
    };
  }

  if (effectiveOutcome === 'bo_luon') {
    const dStr = client.ngay_giai_the || disposition?.effectiveDate || '';
    const reason = client.ly_do_ngung || disposition?.note || '';
    return {
      hasSuspensionInfo: true,
      label: [
        'Bỏ luôn · Ngừng theo dõi thuế & phí mới',
        dStr ? `(${formatDateDisplay(dStr) || dStr})` : '',
        reason ? `· ${reason}` : '',
      ]
        .filter(Boolean)
        .join(' '),
      tone: 'rose',
      needsSyncToActive: false,
    };
  }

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
