import { JobLinkItem, JobProgress, JobRecord } from '../types';
import {
  getEffectiveProgress,
  getJobLinks,
  getTodayIsoDate,
  isSafeHttpUrl,
  parseDateToLocal,
  parseFee,
  removeVietnameseTones,
} from './formatters';

export type SuspensionPeriodPrecision =
  | 'exact'
  | 'month'
  | 'duration'
  | 'year_estimate'
  | 'unknown';

export type SuspensionTimelineStatus = 'active' | 'upcoming' | 'ended' | 'unknown';
export type SuspensionWarningDays = 30 | 60 | 90;
export const SUSPENSION_WARNING_OPTIONS: SuspensionWarningDays[] = [30, 60, 90];
export type SuspensionExpiryLevel = 'expired' | 'expiring_soon' | 'ok' | 'unknown';

export interface SuspensionExpiryAlert {
  level: SuspensionExpiryLevel;
  daysUntilEnd: number | null;
  endDate: Date | null;
  endDateLabel: string;
  label: string;
  shortLabel: string;
  needsContact: boolean;
}

export interface DateInterval {
  start: Date;
  end: Date;
  days: number;
}

export interface SuspensionChain {
  chainIndex: number;
  start: Date;
  end: Date;
  days: number;
  years: number;
  months: number;
  remainingDays: number;
  periodLabel: string;
  durationLabel: string;
  isTwoYearsOrMore: boolean;
  isCurrentActive: boolean;
}

export interface SuspensionActivityGap {
  start: Date;
  end: Date;
  days: number;
  years: number;
  months: number;
  remainingDays: number;
  periodLabel: string;
  durationLabel: string;
  summaryLabel: string;
}

export interface ParsedSuspensionPeriod {
  precision: SuspensionPeriodPrecision;
  source: 'noi_dung' | 'ghi_chu' | 'both' | 'none';
  intervals: DateInterval[];
  durationOnlyDays: number;
  durationOnlyMonths: number;
  durationOnlyYears: number;
  totalDays: number;
  years: number;
  months: number;
  days: number;
  periodLabel: string;
  durationLabel: string;
  precisionLabel: string;
  earliestStart: Date | null;
  latestEnd: Date | null;
}

export interface SuspensionJobItem {
  job: JobRecord;
  originalIndex: number;
  progress: JobProgress;
  fee: number;
  links: JobLinkItem[];
  period: ParsedSuspensionPeriod;
  chainIndex?: number;
  gapBefore?: SuspensionActivityGap | null;
  relationToPrevLabel?: string;
}

export interface SuspensionCompanySummary {
  mst: string;
  ten_cty: string;
  ten_khach: string;
  fone: string;
  jobs: SuspensionJobItem[];
  jobCount: number;
  mergedIntervals: DateInterval[];
  chains: SuspensionChain[];
  gaps: SuspensionActivityGap[];
  isNonContinuous: boolean;
  continuityLabel: string;
  gapsSummaryLabel: string;
  longestContinuousDays: number;
  longestContinuousYears: number;
  longestContinuousDurationLabel: string;
  longestContinuousChain: SuspensionChain | null;
  totalDays: number;
  totalYears: number;
  totalMonths: number;
  totalRemainingDays: number;
  totalDurationLabel: string;
  periodsSummaryLabel: string;
  earliestStart: Date | null;
  latestEnd: Date | null;
  timelineStatus: SuspensionTimelineStatus;
  timelineStatusLabel: string;
  expiryAlert: SuspensionExpiryAlert;
  totalFee: number;
  allLinks: Array<JobLinkItem & { jobIndex: number; periodLabel: string }>;
  latestLink: JobLinkItem | null;
  hasMissingLinks: boolean;
  hasUnknownPeriod: boolean;
  hasYearEstimate: boolean;
  isTwoYearsOrMore: boolean;
  profileTypes: string[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function makeLocalDate(year: number, month1To12: number, day: number): Date | null {
  if (year < 2000 || year > 2099) return null;
  if (month1To12 < 1 || month1To12 > 12) return null;
  if (day < 1 || day > 31) return null;
  const maxDay = daysInMonth(year, month1To12 - 1);
  const clampedDay = Math.min(day, maxDay);
  const d = new Date(year, month1To12 - 1, clampedDay);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeYear(rawYear: number): number {
  if (rawYear >= 0 && rawYear < 100) {
    return 2000 + rawYear;
  }
  return rawYear;
}

function toUtcDayStamp(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

export function diffInclusiveDays(start: Date, end: Date): number {
  const diff = Math.round((toUtcDayStamp(end) - toUtcDayStamp(start)) / MS_PER_DAY);
  return Math.max(1, diff + 1);
}

export function formatShortDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function isSuspensionJobType(loaiHs?: string): boolean {
  const normalized = removeVietnameseTones((loaiHs || '').trim().toLowerCase());
  if (!normalized) return false;
  return (
    normalized.includes('tam ngung') ||
    normalized.includes('tamngung') ||
    /\btnkd\b/.test(normalized)
  );
}

function decomposeIntervalCalendar(start: Date, end: Date): {
  years: number;
  months: number;
  days: number;
} {
  // Advance end by +1 day so inclusive intervals like 01/01/2027..31/12/2027 => exactly 1 year 0 months 0 days
  const endExclusive = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);

  let years = endExclusive.getFullYear() - start.getFullYear();
  let months = endExclusive.getMonth() - start.getMonth();
  let days = endExclusive.getDate() - start.getDate();

  if (days < 0) {
    const prevMonthLastDay = new Date(
      endExclusive.getFullYear(),
      endExclusive.getMonth(),
      0
    ).getDate();
    days += prevMonthLastDay;
    months -= 1;
  }

  if (months < 0) {
    months += 12;
    years -= 1;
  }

  if (years < 0) {
    return { years: 0, months: 0, days: diffInclusiveDays(start, end) };
  }

  return { years, months, days };
}

export function mergeDateIntervals(intervals: DateInterval[]): DateInterval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort(
    (a, b) => toUtcDayStamp(a.start) - toUtcDayStamp(b.start)
  );

  const merged: DateInterval[] = [];
  for (const current of sorted) {
    if (merged.length === 0) {
      merged.push({ ...current });
      continue;
    }
    const last = merged[merged.length - 1];
    const lastEndStamp = toUtcDayStamp(last.end);
    const currentStartStamp = toUtcDayStamp(current.start);
    // Merge overlapping intervals (leave adjacent intervals separate? Wait: adjacent e.g. 31/12/2025 & 01/01/2026
    // actually sum identically whether merged or not, and merging consecutive 01/01/2025..31/12/2025 + 01/01/2026..31/12/2026
    // produces exact 01/01/2025..31/12/2026 = 2 năm!)
    if (currentStartStamp <= lastEndStamp + MS_PER_DAY) {
      if (toUtcDayStamp(current.end) > lastEndStamp) {
        last.end = current.end;
        last.days = diffInclusiveDays(last.start, last.end);
      }
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

export function sumCalendarComponents(
  intervals: DateInterval[],
  extraYears = 0,
  extraMonths = 0,
  extraDays = 0
): { years: number; months: number; days: number; totalDays: number } {
  let years = extraYears;
  let months = extraMonths;
  let days = extraDays;
  let totalDays = extraYears * 365 + extraMonths * 30 + extraDays;

  for (const interval of intervals) {
    const part = decomposeIntervalCalendar(interval.start, interval.end);
    years += part.years;
    months += part.months;
    days += part.days;
    totalDays += interval.days;
  }

  if (days >= 30) {
    months += Math.floor(days / 30);
    days = days % 30;
  }
  if (months >= 12) {
    years += Math.floor(months / 12);
    months = months % 12;
  }

  return { years, months, days, totalDays };
}

export function formatVietnameseDuration(
  years: number,
  months: number,
  days: number,
  totalDays: number
): string {
  if (totalDays <= 0 && years === 0 && months === 0 && days === 0) {
    return 'Chưa rõ';
  }
  const parts: string[] = [];
  if (years > 0) parts.push(`${years} năm`);
  if (months > 0) parts.push(`${months} tháng`);
  if (days > 0 && !(years > 0 && months === 0 && days <= 1 && totalDays % 365 <= 1)) {
    parts.push(`${days} ngày`);
  }
  if (parts.length === 0) {
    return `${totalDays} ngày`;
  }
  return parts.join(' ');
}

function getPrecisionLabel(precision: SuspensionPeriodPrecision): string {
  switch (precision) {
    case 'exact':
      return 'Đúng theo ngày';
    case 'month':
      return 'Theo tháng/năm';
    case 'duration':
      return 'Theo thời lượng ghi';
    case 'year_estimate':
      return 'Ước tính theo năm';
    default:
      return 'Chưa rõ thời gian';
  }
}

interface RawFieldParseResult {
  precision: SuspensionPeriodPrecision;
  intervals: DateInterval[];
  durationOnlyYears: number;
  durationOnlyMonths: number;
  durationOnlyDays: number;
  rawLabel?: string;
}

const PRECISION_RANK: Record<SuspensionPeriodPrecision, number> = {
  unknown: 0,
  year_estimate: 1,
  duration: 2,
  month: 3,
  exact: 4,
};

function parseFieldPeriod(rawText?: string): RawFieldParseResult | null {
  const text = (rawText || '').trim();
  if (!text) return null;

  const normalized = removeVietnameseTones(text.toLowerCase());

  // 1) Exact date ranges:
  // Supports: 01/01/2027-31/12/2027, 01/01/2027 - 31/12/2027, 01.01.2027 den 31.12.2027,
  // tu 01/01/2027 toi 31/12/2027, 01/01/27-31/12/27, 2027-01-01 - 2027-12-31
  const exactIntervals: DateInterval[] = [];

  // 1a) DD/MM/YYYY (or DD.MM.YYYY or DD-MM-YYYY or 2-digit YY) range
  const dmyRangeRegex =
    /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\s*(?:-|–|—|~|->|=>|den|toi|to)\s*(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?!\d)/gi;
  let match: RegExpExecArray | null;
  while ((match = dmyRangeRegex.exec(normalized)) !== null) {
    const d1 = Number(match[1]);
    const m1 = Number(match[2]);
    const y1 = normalizeYear(Number(match[3]));
    const d2 = Number(match[4]);
    const m2 = Number(match[5]);
    const y2 = normalizeYear(Number(match[6]));

    // Skip if it looks like YYYY-MM-DD (first part is 4 digits — already excluded by \d{1,2})
    const start = makeLocalDate(y1, m1, d1);
    const end = makeLocalDate(y2, m2, d2);
    if (start && end) {
      const [s, e] = toUtcDayStamp(start) <= toUtcDayStamp(end) ? [start, end] : [end, start];
      exactIntervals.push({ start: s, end: e, days: diffInclusiveDays(s, e) });
    }
  }

  // 1b) ISO YYYY-MM-DD range
  const isoRangeRegex =
    /(?<!\d)(\d{4})[./-](\d{1,2})[./-](\d{1,2})\s*(?:-|–|—|~|->|=>|den|toi|to)\s*(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/gi;
  while ((match = isoRangeRegex.exec(normalized)) !== null) {
    const start = makeLocalDate(Number(match[1]), Number(match[2]), Number(match[3]));
    const end = makeLocalDate(Number(match[4]), Number(match[5]), Number(match[6]));
    if (start && end) {
      const [s, e] = toUtcDayStamp(start) <= toUtcDayStamp(end) ? [start, end] : [end, start];
      exactIntervals.push({ start: s, end: e, days: diffInclusiveDays(s, e) });
    }
  }

  // 1c) Vietnamese prose date range: "ngay 01 thang 01 nam 2027 den ngay 31 thang 12 nam 2027"
  const proseRangeRegex =
    /ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})\s*(?:-|–|den|toi)\s*(?:ngay\s*)?(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})/gi;
  while ((match = proseRangeRegex.exec(normalized)) !== null) {
    const start = makeLocalDate(Number(match[3]), Number(match[2]), Number(match[1]));
    const end = makeLocalDate(Number(match[6]), Number(match[5]), Number(match[4]));
    if (start && end) {
      const [s, e] = toUtcDayStamp(start) <= toUtcDayStamp(end) ? [start, end] : [end, start];
      exactIntervals.push({ start: s, end: e, days: diffInclusiveDays(s, e) });
    }
  }

  if (exactIntervals.length > 0) {
    return {
      precision: 'exact',
      intervals: mergeDateIntervals(exactIntervals),
      durationOnlyYears: 0,
      durationOnlyMonths: 0,
      durationOnlyDays: 0,
    };
  }

  // 2) Month/Year range: "01/2026 - 12/2026", "T1/2026 - T6/2026", "thang 1/2026 den thang 12/2026"
  const monthIntervals: DateInterval[] = [];
  const monthRangeRegex =
    /(?:thang\s*|t)?(\d{1,2})\s*[./-]\s*(20\d{2})\s*(?:-|–|—|~|den|toi|to)\s*(?:thang\s*|t)?(\d{1,2})\s*[./-]\s*(20\d{2})/gi;
  while ((match = monthRangeRegex.exec(normalized)) !== null) {
    const m1 = Number(match[1]);
    const y1 = Number(match[2]);
    const m2 = Number(match[3]);
    const y2 = Number(match[4]);
    if (m1 >= 1 && m1 <= 12 && m2 >= 1 && m2 <= 12) {
      const start = makeLocalDate(y1, m1, 1);
      const end = makeLocalDate(y2, m2, daysInMonth(y2, m2 - 1));
      if (start && end) {
        const [s, e] = toUtcDayStamp(start) <= toUtcDayStamp(end) ? [start, end] : [end, start];
        monthIntervals.push({ start: s, end: e, days: diffInclusiveDays(s, e) });
      }
    }
  }

  if (monthIntervals.length > 0) {
    return {
      precision: 'month',
      intervals: mergeDateIntervals(monthIntervals),
      durationOnlyYears: 0,
      durationOnlyMonths: 0,
      durationOnlyDays: 0,
    };
  }

  // 3) Explicit duration expressions: "1 nam", "06 thang", "6 thang", "180 ngay", "1 nam 6 thang"
  let durYears = 0;
  let durMonths = 0;
  let durDays = 0;
  let matchedDuration = false;

  const yearDurMatch = /(?<!\d)(\d{1,2})(?:[.,](5))?\s*nam\b/i.exec(normalized);
  if (yearDurMatch) {
    const val = Number(yearDurMatch[1]);
    if (val >= 1 && val <= 10) {
      durYears += val;
      if (yearDurMatch[2] === '5') durMonths += 6;
      matchedDuration = true;
    }
  }
  const monthDurMatch = /(?<!\d)(\d{1,2})\s*thang\b/i.exec(normalized);
  if (monthDurMatch) {
    const val = Number(monthDurMatch[1]);
    if (val >= 1 && val <= 60) {
      durMonths += val;
      matchedDuration = true;
    }
  }
  const dayDurMatch = /(?<!\d)(\d{1,4})\s*ngay\b/i.exec(normalized);
  if (dayDurMatch) {
    const val = Number(dayDurMatch[1]);
    if (val >= 1 && val <= 2000) {
      durDays += val;
      matchedDuration = true;
    }
  }

  if (matchedDuration) {
    const labelParts: string[] = [];
    if (durYears > 0) labelParts.push(`${durYears} năm`);
    if (durMonths > 0) labelParts.push(`${durMonths} tháng`);
    if (durDays > 0) labelParts.push(`${durDays} ngày`);
    return {
      precision: 'duration',
      intervals: [],
      durationOnlyYears: durYears,
      durationOnlyMonths: durMonths,
      durationOnlyDays: durDays,
      rawLabel: `Thời lượng ${labelParts.join(' ')}`,
    };
  }

  // 4) Year range or single year mention: "Tam ngung 2026-2027", "Tam ngung 2027", "TN nam 2025"
  const yearRangeRegex = /(?<!\d)(20[1-3]\d)\s*(?:-|–|—|den|toi)\s*(20[1-3]\d)(?!\d)/gi;
  const yearIntervals: DateInterval[] = [];
  while ((match = yearRangeRegex.exec(normalized)) !== null) {
    const y1 = Number(match[1]);
    const y2 = Number(match[2]);
    if (y1 <= y2 && y2 - y1 <= 5) {
      const start = makeLocalDate(y1, 1, 1);
      const end = makeLocalDate(y2, 12, 31);
      if (start && end) {
        yearIntervals.push({ start, end, days: diffInclusiveDays(start, end) });
      }
    }
  }
  if (yearIntervals.length > 0) {
    return {
      precision: 'year_estimate',
      intervals: mergeDateIntervals(yearIntervals),
      durationOnlyYears: 0,
      durationOnlyMonths: 0,
      durationOnlyDays: 0,
    };
  }

  // Single year(s) like "Tạm ngưng 2027", "TN 2025, 2026" (avoid currency like 2020.000 or 2020k)
  const singleYearRegex = /(?<![\d.,])(20[1-3]\d)(?![\d.,kK])/g;
  const foundYears = new Set<number>();
  while ((match = singleYearRegex.exec(normalized)) !== null) {
    const y = Number(match[1]);
    if (y >= 2010 && y <= 2035) {
      foundYears.add(y);
    }
  }
  if (foundYears.size > 0) {
    const yIntervals: DateInterval[] = [];
    Array.from(foundYears)
      .sort((a, b) => a - b)
      .forEach((y) => {
        const start = makeLocalDate(y, 1, 1);
        const end = makeLocalDate(y, 12, 31);
        if (start && end) {
          yIntervals.push({ start, end, days: diffInclusiveDays(start, end) });
        }
      });
    if (yIntervals.length > 0) {
      return {
        precision: 'year_estimate',
        intervals: mergeDateIntervals(yIntervals),
        durationOnlyYears: 0,
        durationOnlyMonths: 0,
        durationOnlyDays: 0,
      };
    }
  }

  return null;
}

export function parseJobSuspensionPeriod(job: JobRecord): ParsedSuspensionPeriod {
  const fromContent = parseFieldPeriod(job.noi_dung);
  const fromNote = parseFieldPeriod(job.ghi_chu);

  let chosen: RawFieldParseResult | null = null;
  let source: ParsedSuspensionPeriod['source'] = 'none';

  if (fromContent && fromNote) {
    const rankContent = PRECISION_RANK[fromContent.precision];
    const rankNote = PRECISION_RANK[fromNote.precision];

    if (rankContent > rankNote) {
      chosen = fromContent;
      source = 'noi_dung';
    } else if (rankNote > rankContent) {
      chosen = fromNote;
      source = 'ghi_chu';
    } else if (fromContent.intervals.length > 0 || fromNote.intervals.length > 0) {
      // Same precision with date intervals: combine & deduplicate overlapping intervals from both fields
      const merged = mergeDateIntervals([...fromContent.intervals, ...fromNote.intervals]);
      chosen = {
        precision: fromContent.precision,
        intervals: merged,
        durationOnlyYears: 0,
        durationOnlyMonths: 0,
        durationOnlyDays: 0,
      };
      source = 'both';
    } else {
      chosen = fromContent;
      source = 'noi_dung';
    }
  } else if (fromContent) {
    chosen = fromContent;
    source = 'noi_dung';
  } else if (fromNote) {
    chosen = fromNote;
    source = 'ghi_chu';
  }

  if (!chosen) {
    return {
      precision: 'unknown',
      source: 'none',
      intervals: [],
      durationOnlyYears: 0,
      durationOnlyMonths: 0,
      durationOnlyDays: 0,
      totalDays: 0,
      years: 0,
      months: 0,
      days: 0,
      periodLabel: 'Chưa rõ thời gian',
      durationLabel: 'Chưa rõ',
      precisionLabel: getPrecisionLabel('unknown'),
      earliestStart: null,
      latestEnd: null,
    };
  }

  const summed = sumCalendarComponents(
    chosen.intervals,
    chosen.durationOnlyYears,
    chosen.durationOnlyMonths,
    chosen.durationOnlyDays
  );

  const periodLabel =
    chosen.intervals.length > 0
      ? chosen.intervals
          .map((iv) => `${formatShortDate(iv.start)} – ${formatShortDate(iv.end)}`)
          .join('; ')
      : chosen.rawLabel || formatVietnameseDuration(summed.years, summed.months, summed.days, summed.totalDays);

  const earliestStart = chosen.intervals.length > 0 ? chosen.intervals[0].start : null;
  const latestEnd =
    chosen.intervals.length > 0 ? chosen.intervals[chosen.intervals.length - 1].end : null;

  return {
    precision: chosen.precision,
    source,
    intervals: chosen.intervals,
    durationOnlyYears: chosen.durationOnlyYears,
    durationOnlyMonths: chosen.durationOnlyMonths,
    durationOnlyDays: chosen.durationOnlyDays,
    totalDays: summed.totalDays,
    years: summed.years,
    months: summed.months,
    days: summed.days,
    periodLabel,
    durationLabel: formatVietnameseDuration(
      summed.years,
      summed.months,
      summed.days,
      summed.totalDays
    ),
    precisionLabel: getPrecisionLabel(chosen.precision),
    earliestStart,
    latestEnd,
  };
}

function getTimelineStatus(
  mergedIntervals: DateInterval[]
): { status: SuspensionTimelineStatus; label: string } {
  if (mergedIntervals.length === 0) {
    return { status: 'unknown', label: 'Chưa rõ mốc ngày' };
  }

  const now = new Date();
  const todayStamp = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

  const isActive = mergedIntervals.some(
    (iv) => todayStamp >= toUtcDayStamp(iv.start) && todayStamp <= toUtcDayStamp(iv.end)
  );
  if (isActive) {
    return { status: 'active', label: 'Đang tạm ngưng' };
  }

  const hasUpcoming = mergedIntervals.some((iv) => toUtcDayStamp(iv.start) > todayStamp);
  if (hasUpcoming) {
    return { status: 'upcoming', label: 'Sắp tạm ngưng' };
  }

  return { status: 'ended', label: 'Đã hết hạn tạm ngưng' };
}

export function extractSuspensionJobs(jobs: JobRecord[]): SuspensionJobItem[] {
  const result: SuspensionJobItem[] = [];
  jobs.forEach((job, originalIndex) => {
    if (!isSuspensionJobType(job.loai_hs)) return;
    const links = getJobLinks(job).filter((item) => isSafeHttpUrl(item.url));
    result.push({
      job,
      originalIndex,
      progress: getEffectiveProgress(job),
      fee: parseFee(job.phi),
      links,
      period: parseJobSuspensionPeriod(job),
    });
  });
  return result;
}

export function computeSuspensionExpiryAlert(
  latestEnd: Date | null,
  warningDays: SuspensionWarningDays = 30
): SuspensionExpiryAlert {
  if (!latestEnd) {
    return {
      level: 'unknown',
      daysUntilEnd: null,
      endDate: null,
      endDateLabel: '',
      label: 'Chưa rõ mốc ngày',
      shortLabel: 'Chưa rõ ngày',
      needsContact: false,
    };
  }

  const now = new Date();
  const todayStamp = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const endStamp = toUtcDayStamp(latestEnd);
  const daysUntilEnd = Math.round((endStamp - todayStamp) / MS_PER_DAY);
  const endDateLabel = formatShortDate(latestEnd);

  if (daysUntilEnd < 0) {
    const overdueDays = Math.abs(daysUntilEnd);
    return {
      level: 'expired',
      daysUntilEnd,
      endDate: latestEnd,
      endDateLabel,
      label: `Quá hạn ${overdueDays.toLocaleString('vi-VN')} ngày`,
      shortLabel: `Quá hạn ${overdueDays.toLocaleString('vi-VN')} ngày`,
      needsContact: true,
    };
  }

  if (daysUntilEnd === 0) {
    return {
      level: 'expiring_soon',
      daysUntilEnd: 0,
      endDate: latestEnd,
      endDateLabel,
      label: 'Hết hạn hôm nay',
      shortLabel: 'Hết hạn hôm nay',
      needsContact: true,
    };
  }

  if (daysUntilEnd <= warningDays) {
    return {
      level: 'expiring_soon',
      daysUntilEnd,
      endDate: latestEnd,
      endDateLabel,
      label: `Còn ${daysUntilEnd} ngày hết hạn`,
      shortLabel: `Còn ${daysUntilEnd} ngày`,
      needsContact: true,
    };
  }

  return {
    level: 'ok',
    daysUntilEnd,
    endDate: latestEnd,
    endDateLabel,
    label: `Còn ${daysUntilEnd.toLocaleString('vi-VN')} ngày`,
    shortLabel: `Còn ${daysUntilEnd.toLocaleString('vi-VN')} ngày`,
    needsContact: false,
  };
}

export function buildCustomerReminderMessage(group: SuspensionCompanySummary): string {
  const greeting = group.ten_khach
    ? `Kính gửi Anh/Chị ${group.ten_khach},`
    : 'Kính gửi Quý khách hàng,';
  const companyRef = `${group.ten_cty}${group.mst ? ` (MST: ${group.mst})` : ''}`;
  const alert = group.expiryAlert;

  let statusLine = '';
  if (alert.level === 'expired') {
    statusLine = `Hồ sơ tạm ngưng kinh doanh của ${companyRef} đã hết hạn vào ngày ${alert.endDateLabel} (đã quá hạn ${Math.abs(
      alert.daysUntilEnd ?? 0
    ).toLocaleString('vi-VN')} ngày).`;
  } else if (alert.level === 'expiring_soon' && alert.daysUntilEnd === 0) {
    statusLine = `Hồ sơ tạm ngưng kinh doanh của ${companyRef} sẽ hết hạn vào hôm nay (${alert.endDateLabel}).`;
  } else if (alert.level === 'expiring_soon') {
    statusLine = `Hồ sơ tạm ngưng kinh doanh của ${companyRef} sắp hết hạn vào ngày ${alert.endDateLabel} (còn ${alert.daysUntilEnd} ngày).`;
  } else if (alert.endDateLabel) {
    statusLine = `Hồ sơ tạm ngưng kinh doanh của ${companyRef} hiện có thời hạn đến hết ngày ${alert.endDateLabel}.`;
  } else {
    statusLine = `Bên em xin trao đổi về thời hạn tạm ngưng kinh doanh của ${companyRef}.`;
  }

  const durationLine =
    group.totalDays > 0
      ? `Tổng thời gian đã tạm ngưng: ${group.totalDurationLabel}${
          group.isNonContinuous
            ? ` (không liên tục, chuỗi liên tục dài nhất: ${group.longestContinuousDurationLabel})`
            : ''
        }.`
      : '';

  const twoYearNote = group.isTwoYearsOrMore
    ? 'Lưu ý: Doanh nghiệp đã tạm ngưng liên tục từ 2 năm trở lên, Anh/Chị vui lòng trao đổi sớm để bên em tư vấn phương án phù hợp quy định.'
    : '';

  const closing =
    'Anh/Chị vui lòng phản hồi sớm để bên em hỗ trợ làm thủ tục gia hạn tạm ngưng hoặc chuẩn bị hoạt động trở lại kịp thời hạn nhé. Trân trọng!';

  return [greeting, statusLine, durationLine, twoYearNote, closing]
    .filter(Boolean)
    .join('\n');
}

export function buildRenewalJobDraft(group: SuspensionCompanySummary): JobRecord {
  const latestJob = group.jobs[group.jobs.length - 1]?.job;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  let nextStart = today;
  if (group.latestEnd) {
    const daysUntilEnd = group.expiryAlert.daysUntilEnd ?? -999;
    // Continue seamlessly from latestEnd + 1 day if expiring soon or recently expired (<= 30 days)
    if (daysUntilEnd >= -30) {
      nextStart = new Date(
        group.latestEnd.getFullYear(),
        group.latestEnd.getMonth(),
        group.latestEnd.getDate() + 1
      );
    }
  }

  const nextEnd = new Date(
    nextStart.getFullYear() + 1,
    nextStart.getMonth(),
    nextStart.getDate() - 1
  );

  const rangeStr = `${formatShortDate(nextStart)}-${formatShortDate(nextEnd)}`;
  const isFullCalendarYear =
    nextStart.getMonth() === 0 &&
    nextStart.getDate() === 1 &&
    nextEnd.getMonth() === 11 &&
    nextEnd.getDate() === 31 &&
    nextStart.getFullYear() === nextEnd.getFullYear();

  return {
    mst: group.mst,
    ten_cty: group.ten_cty,
    ten_khach: group.ten_khach,
    fone: group.fone,
    nhan_vien: latestJob?.nhan_vien || '',
    loai_hs: latestJob?.loai_hs?.trim() || 'Tạm ngưng',
    phi: latestJob?.phi ?? '',
    ngay_nhan: getTodayIsoDate(),
    ngay_kt: '',
    noi_dung: isFullCalendarYear
      ? `Gia hạn tạm ngưng ${nextStart.getFullYear()}`
      : `Gia hạn tạm ngưng ${rangeStr}`,
    ghi_chu: rangeStr,
    tien_do: 'Chưa bắt đầu',
    link_hs: '',
    links_hs: [],
  };
}

export function buildSuspensionCompanySummaries(
  suspensionJobs: SuspensionJobItem[],
  warningDays: SuspensionWarningDays = 30
): SuspensionCompanySummary[] {
  const groups = new Map<string, SuspensionJobItem[]>();

  for (const item of suspensionJobs) {
    const mstKey = (item.job.mst || '').trim() || `KHONG-MST-${item.originalIndex}`;
    const existing = groups.get(mstKey);
    if (existing) existing.push(item);
    else groups.set(mstKey, [item]);
  }

  const summaries: SuspensionCompanySummary[] = [];

  for (const [mstKey, items] of groups.entries()) {
    // Sort jobs chronologically (earliest suspension start or ngay_nhan first)
    const sortedItems = [...items].sort((a, b) => {
      const aTime =
        a.period.earliestStart?.getTime() ??
        parseDateToLocal(a.job.ngay_nhan)?.getTime() ??
        0;
      const bTime =
        b.period.earliestStart?.getTime() ??
        parseDateToLocal(b.job.ngay_nhan)?.getTime() ??
        0;
      return aTime - bTime;
    });

    const allIntervals: DateInterval[] = [];
    let extraYears = 0;
    let extraMonths = 0;
    let extraDays = 0;
    let totalFee = 0;
    let hasUnknownPeriod = false;
    let hasYearEstimate = false;
    const profileTypeSet = new Set<string>();

    const allLinks: Array<JobLinkItem & { jobIndex: number; periodLabel: string }> = [];
    const seenUrls = new Set<string>();

    // Prefer the most recent job metadata for company name / customer / phone
    let tenCty = '';
    let tenKhach = '';
    let fone = '';
    let latestLink: JobLinkItem | null = null;

    for (const item of sortedItems) {
      totalFee += item.fee;
      if (item.job.loai_hs?.trim()) profileTypeSet.add(item.job.loai_hs.trim());
      if (item.job.ten_cty?.trim()) tenCty = item.job.ten_cty.trim();
      if (item.job.ten_khach?.trim()) tenKhach = item.job.ten_khach.trim();
      if (item.job.fone?.trim()) fone = item.job.fone.trim();

      if (item.period.precision === 'unknown') hasUnknownPeriod = true;
      if (item.period.precision === 'year_estimate') hasYearEstimate = true;

      if (item.period.intervals.length > 0) {
        allIntervals.push(...item.period.intervals);
      } else {
        extraYears += item.period.durationOnlyYears;
        extraMonths += item.period.durationOnlyMonths;
        extraDays += item.period.durationOnlyDays;
      }

      for (const link of item.links) {
        latestLink = link;
        if (!seenUrls.has(link.url)) {
          seenUrls.add(link.url);
          allLinks.push({
            ...link,
            jobIndex: item.originalIndex,
            periodLabel: item.period.periodLabel,
          });
        }
      }
    }

    const mergedIntervals = mergeDateIntervals(allIntervals);
    const now = new Date();
    const todayStamp = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

    // Build continuous chains from merged intervals
    const chains: SuspensionChain[] = mergedIntervals.map((iv, idx) => {
      const cal = decomposeIntervalCalendar(iv.start, iv.end);
      const durationLabel = formatVietnameseDuration(cal.years, cal.months, cal.days, iv.days);
      const isTwoYears = cal.years >= 2 || iv.days >= 730;
      const isCurrentActive =
        todayStamp >= toUtcDayStamp(iv.start) && todayStamp <= toUtcDayStamp(iv.end);
      return {
        chainIndex: idx + 1,
        start: iv.start,
        end: iv.end,
        days: iv.days,
        years: cal.years,
        months: cal.months,
        remainingDays: cal.days,
        periodLabel: `${formatShortDate(iv.start)} – ${formatShortDate(iv.end)}`,
        durationLabel,
        isTwoYearsOrMore: isTwoYears,
        isCurrentActive,
      };
    });

    // Build active-operation gaps between consecutive chains
    const gaps: SuspensionActivityGap[] = [];
    for (let i = 1; i < chains.length; i++) {
      const prevEnd = chains[i - 1].end;
      const nextStart = chains[i].start;
      const gapStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() + 1);
      const gapEnd = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate() - 1);
      if (toUtcDayStamp(gapStart) <= toUtcDayStamp(gapEnd)) {
        const gapDays = diffInclusiveDays(gapStart, gapEnd);
        const cal = decomposeIntervalCalendar(gapStart, gapEnd);
        const durationLabel = formatVietnameseDuration(cal.years, cal.months, cal.days, gapDays);
        const periodLabel = `${formatShortDate(gapStart)} – ${formatShortDate(gapEnd)}`;
        gaps.push({
          start: gapStart,
          end: gapEnd,
          days: gapDays,
          years: cal.years,
          months: cal.months,
          remainingDays: cal.days,
          periodLabel,
          durationLabel,
          summaryLabel: `${periodLabel} (${durationLabel})`,
        });
      }
    }

    // Annotate each job with its chain index and exact gap before it
    let runningMaxEnd: Date | null = null;
    let hasDatedBefore = false;
    const annotatedJobs: SuspensionJobItem[] = sortedItems.map((item) => {
      const itemStart = item.period.earliestStart;
      const itemEnd = item.period.latestEnd;

      if (!itemStart || !itemEnd) {
        return {
          ...item,
          chainIndex: undefined,
          gapBefore: null,
          relationToPrevLabel: 'Chưa rõ mốc ngày',
        };
      }

      const startStamp = toUtcDayStamp(itemStart);
      const endStamp = toUtcDayStamp(itemEnd);

      // Find which continuous chain contains this job's start date
      const matchedChain = chains.find(
        (c) => startStamp >= toUtcDayStamp(c.start) && startStamp <= toUtcDayStamp(c.end)
      );

      let gapBefore: SuspensionActivityGap | null = null;
      let relationToPrevLabel = 'Đợt đầu tiên';

      if (hasDatedBefore && runningMaxEnd) {
        const prevEndStamp = toUtcDayStamp(runningMaxEnd);
        if (startStamp > prevEndStamp + MS_PER_DAY) {
          const gapStart = new Date(
            runningMaxEnd.getFullYear(),
            runningMaxEnd.getMonth(),
            runningMaxEnd.getDate() + 1
          );
          const gapEnd = new Date(
            itemStart.getFullYear(),
            itemStart.getMonth(),
            itemStart.getDate() - 1
          );
          const gapDays = diffInclusiveDays(gapStart, gapEnd);
          const cal = decomposeIntervalCalendar(gapStart, gapEnd);
          const durationLabel = formatVietnameseDuration(cal.years, cal.months, cal.days, gapDays);
          const periodLabel = `${formatShortDate(gapStart)} – ${formatShortDate(gapEnd)}`;
          gapBefore = {
            start: gapStart,
            end: gapEnd,
            days: gapDays,
            years: cal.years,
            months: cal.months,
            remainingDays: cal.days,
            periodLabel,
            durationLabel,
            summaryLabel: `${periodLabel} (${durationLabel})`,
          };
          relationToPrevLabel = `Gián đoạn ${durationLabel} (${periodLabel})`;
        } else {
          relationToPrevLabel = 'Liên tiếp';
        }
      }

      hasDatedBefore = true;
      if (!runningMaxEnd || endStamp > toUtcDayStamp(runningMaxEnd)) {
        runningMaxEnd = itemEnd;
      }

      return {
        ...item,
        chainIndex: matchedChain?.chainIndex,
        gapBefore,
        relationToPrevLabel,
      };
    });

    const totals = sumCalendarComponents(
      mergedIntervals,
      extraYears,
      extraMonths,
      extraDays
    );
    const totalDurationLabel = formatVietnameseDuration(
      totals.years,
      totals.months,
      totals.days,
      totals.totalDays
    );

    const isNonContinuous = chains.length > 1;
    const continuityLabel =
      chains.length > 1
        ? `Không liên tục (${chains.length} chuỗi)`
        : chains.length === 1
        ? 'Liên tục'
        : 'Chưa rõ mốc ngày';

    // Longest continuous chain (or fallback to longest single duration-only job)
    let longestContinuousChain: SuspensionChain | null = null;
    for (const c of chains) {
      if (!longestContinuousChain || c.days > longestContinuousChain.days) {
        longestContinuousChain = c;
      }
    }

    let longestContinuousDays = longestContinuousChain?.days ?? 0;
    let longestContinuousYears = longestContinuousChain?.years ?? 0;
    let longestContinuousDurationLabel = longestContinuousChain?.durationLabel ?? 'Chưa rõ';

    if (!longestContinuousChain) {
      let bestDurationItem: SuspensionJobItem | null = null;
      for (const item of annotatedJobs) {
        if (
          item.period.totalDays > 0 &&
          (!bestDurationItem || item.period.totalDays > bestDurationItem.period.totalDays)
        ) {
          bestDurationItem = item;
        }
      }
      if (bestDurationItem) {
        longestContinuousDays = bestDurationItem.period.totalDays;
        longestContinuousYears = bestDurationItem.period.years;
        longestContinuousDurationLabel = bestDurationItem.period.durationLabel;
      }
    }

    const periodsSummaryLabel =
      chains.length > 1
        ? chains
            .map((c) => `Chuỗi ${c.chainIndex}: ${c.periodLabel} (${c.durationLabel})`)
            .join('; ')
        : chains.length === 1
        ? chains[0].periodLabel
        : sortedItems
            .map((i) => i.period.periodLabel)
            .filter((lbl) => lbl && lbl !== 'Chưa rõ thời gian')
            .join('; ') || 'Chưa rõ thời gian';

    const gapsSummaryLabel = gaps.map((g) => g.summaryLabel).join('; ');

    const earliestStart = mergedIntervals.length > 0 ? mergedIntervals[0].start : null;
    const latestEnd =
      mergedIntervals.length > 0
        ? mergedIntervals[mergedIntervals.length - 1].end
        : null;

    const timeline = getTimelineStatus(mergedIntervals);
    const expiryAlert = computeSuspensionExpiryAlert(latestEnd, warningDays);
    // Warning strictly evaluates longest continuous suspension chain >= 2 years
    const isTwoYearsOrMore =
      longestContinuousYears >= 2 || longestContinuousDays >= 730;

    summaries.push({
      mst: mstKey.startsWith('KHONG-MST-') ? '' : mstKey,
      ten_cty: tenCty || '(Chưa rõ tên công ty)',
      ten_khach: tenKhach,
      fone,
      jobs: annotatedJobs,
      jobCount: annotatedJobs.length,
      mergedIntervals,
      chains,
      gaps,
      isNonContinuous,
      continuityLabel,
      gapsSummaryLabel,
      longestContinuousDays,
      longestContinuousYears,
      longestContinuousDurationLabel,
      longestContinuousChain,
      totalDays: totals.totalDays,
      totalYears: totals.years,
      totalMonths: totals.months,
      totalRemainingDays: totals.days,
      totalDurationLabel,
      periodsSummaryLabel,
      earliestStart,
      latestEnd,
      timelineStatus: timeline.status,
      timelineStatusLabel: timeline.label,
      expiryAlert,
      totalFee,
      allLinks,
      latestLink,
      hasMissingLinks: annotatedJobs.some((item) => item.links.length === 0),
      hasUnknownPeriod,
      hasYearEstimate,
      isTwoYearsOrMore,
      profileTypes: Array.from(profileTypeSet).sort((a, b) => a.localeCompare(b, 'vi')),
    });
  }

  // Default sort: longest total suspension duration first, then company name
  summaries.sort((a, b) => {
    if (b.totalDays !== a.totalDays) return b.totalDays - a.totalDays;
    return a.ten_cty.localeCompare(b.ten_cty, 'vi');
  });

  return summaries;
}
