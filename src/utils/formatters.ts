import { DeadlineInfo, JobDebtInfo, JobLinkItem, JobProgress, JobRecord } from '../types';

export function removeVietnameseTones(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function parseFee(val: unknown): number {
  if (typeof val === 'number' && !Number.isNaN(val)) {
    return Math.round(val);
  }
  if (!val) return 0;
  const cleaned = String(val).replace(/[^\d-]/g, '');
  const parsed = parseInt(cleaned, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function formatFee(val: unknown): string {
  const num = parseFee(val);
  return num.toLocaleString('vi-VN');
}

export function formatFeeInput(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  const num = parseInt(digits, 10);
  if (Number.isNaN(num)) return '';
  return num.toLocaleString('vi-VN');
}

export function parseDateToLocal(dateStr?: string): Date | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;

  // Handle YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const date = new Date(year, month, day);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  // Handle DD/MM/YYYY or DD-MM-YYYY
  const vnMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (vnMatch) {
    const day = Number(vnMatch[1]);
    const month = Number(vnMatch[2]) - 1;
    const year = Number(vnMatch[3]);
    const date = new Date(year, month, day);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  return null;
}

export function toIsoDateString(dateStr?: string): string {
  const parsed = parseDateToLocal(dateStr);
  if (!parsed) return '';
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateDisplay(dateStr?: string): string {
  if (!dateStr) return '';
  const parsed = parseDateToLocal(dateStr);
  if (!parsed) return dateStr;
  const d = String(parsed.getDate()).padStart(2, '0');
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const y = parsed.getFullYear();
  return `${d}/${m}/${y}`;
}

export function getEffectiveProgress(job: JobRecord): JobProgress {
  if (
    job.tien_do === 'Chưa bắt đầu' ||
    job.tien_do === 'Đang xử lý' ||
    job.tien_do === 'Hoàn thành' ||
    job.tien_do === 'Đã trả KQ' ||
    job.tien_do === 'Ghi công nợ'
  ) {
    return job.tien_do;
  }
  return 'Đang xử lý';
}

export function isDebtProgress(progress: JobProgress): boolean {
  return progress === 'Ghi công nợ' || progress === 'Đã trả KQ';
}

export function getJobDebtInfo(job: JobRecord): JobDebtInfo {
  const progress = getEffectiveProgress(job);
  const isDebt = isDebtProgress(progress);
  const totalFee = Math.max(0, parseFee(job.phi));
  const rawPaid = Math.max(0, parseFee(job.da_thu));
  const paidAmount =
    progress === 'Hoàn thành'
      ? totalFee
      : totalFee > 0
      ? Math.min(totalFee, rawPaid)
      : rawPaid;
  const remainingDebt = isDebt ? Math.max(0, totalFee - paidAmount) : 0;
  const paidPct =
    totalFee > 0 ? Math.min(100, Math.round((paidAmount / totalFee) * 100)) : 0;

  return {
    isDebt,
    totalFee,
    paidAmount,
    remainingDebt,
    paidPct,
  };
}

export function getDeadlineInfo(job: JobRecord): DeadlineInfo {
  const progress = getEffectiveProgress(job);
  if (
    progress === 'Hoàn thành' ||
    progress === 'Đã trả KQ' ||
    progress === 'Ghi công nợ'
  ) {
    return {
      level: 'done',
      label: progress,
      daysDiff: null,
    };
  }

  const dueDate = parseDateToLocal(job.ngay_kt);
  if (!dueDate) {
    return {
      level: 'none',
      label: 'Chưa hẹn ngày',
      daysDiff: null,
    };
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const msPerDay = 24 * 60 * 60 * 1000;
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / msPerDay);

  if (diffDays < 0) {
    return {
      level: 'overdue',
      label: `Quá hạn ${Math.abs(diffDays)} ngày`,
      daysDiff: diffDays,
    };
  }
  if (diffDays === 0) {
    return {
      level: 'soon',
      label: 'Hạn hôm nay',
      daysDiff: 0,
    };
  }
  if (diffDays <= 3) {
    return {
      level: 'soon',
      label: `Còn ${diffDays} ngày`,
      daysDiff: diffDays,
    };
  }
  return {
    level: 'normal',
    label: `Còn ${diffDays} ngày`,
    daysDiff: diffDays,
  };
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getJobLinks(job: JobRecord): JobLinkItem[] {
  const result: JobLinkItem[] = [];
  const seen = new Set<string>();

  if (Array.isArray(job.links_hs) && job.links_hs.length > 0) {
    for (const item of job.links_hs) {
      const url = (item?.url || '').trim();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      result.push({
        label: (item?.label || '').trim(),
        url,
      });
    }
  }

  const primary = (job.link_hs || '').trim();
  if (primary && !seen.has(primary)) {
    result.unshift({ label: '', url: primary });
  }

  return result.slice(0, 10);
}

export function getTodayStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function getTodayIsoDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}
