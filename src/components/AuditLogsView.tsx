import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  History,
  Lock,
  RotateCcw,
  Search,
  User,
} from 'lucide-react';
import { AuditAction, AuditLogRecord, AuditModule } from '../types';
import { removeVietnameseTones } from '../utils/formatters';

interface AuditLogsViewProps {
  logs: AuditLogRecord[];
  isLoading: boolean;
}

type DatePreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | 'this_month'
  | 'last_month'
  | 'custom';

const ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Thêm mới',
  update: 'Cập nhật',
  progress: 'Đổi tiến độ',
  delete: 'Xóa hồ sơ',
  import: 'Import dữ liệu',
  member_add: 'Cấp quyền',
  member_remove: 'Thu hồi quyền',
};

const ACTION_OPTIONS: AuditAction[] = [
  'create',
  'update',
  'progress',
  'delete',
  'import',
  'member_add',
  'member_remove',
];

const MODULE_LABELS: Record<AuditModule, string> = {
  jobs: 'Công việc & KH',
  suspensions: 'Cty Tạm ngưng',
  accounting: 'Dịch vụ Kế toán',
  bank: 'Giao dịch Ngân hàng',
  mail: 'Mail ảo',
  members: 'Thành viên',
};

const MODULE_OPTIONS: AuditModule[] = [
  'jobs',
  'suspensions',
  'accounting',
  'bank',
  'mail',
  'members',
];

const RENDER_BATCH_SIZE = 250;

function formatDateTime(ms: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

function toLocalDateInputValue(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseLocalDateStart(ymd: string): number | null {
  if (!ymd) return null;
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0).getTime();
}

function parseLocalDateEnd(ymd: string): number | null {
  if (!ymd) return null;
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).getTime();
}

function getPresetDateRange(preset: Exclude<DatePreset, 'all' | 'custom'>): {
  from: string;
  to: string;
} {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case 'today': {
      const ymd = toLocalDateInputValue(today);
      return { from: ymd, to: ymd };
    }
    case 'yesterday': {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      const ymd = toLocalDateInputValue(y);
      return { from: ymd, to: ymd };
    }
    case '7d': {
      const from = new Date(today);
      from.setDate(from.getDate() - 6);
      return { from: toLocalDateInputValue(from), to: toLocalDateInputValue(today) };
    }
    case '30d': {
      const from = new Date(today);
      from.setDate(from.getDate() - 29);
      return { from: toLocalDateInputValue(from), to: toLocalDateInputValue(today) };
    }
    case 'this_month': {
      const from = new Date(today.getFullYear(), today.getMonth(), 1);
      const to = new Date(today.getFullYear(), today.getMonth() + 1, 0);
      return { from: toLocalDateInputValue(from), to: toLocalDateInputValue(to) };
    }
    case 'last_month': {
      const from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const to = new Date(today.getFullYear(), today.getMonth(), 0);
      return { from: toLocalDateInputValue(from), to: toLocalDateInputValue(to) };
    }
  }
}

function getActorKey(item: AuditLogRecord): string {
  const email = item.actorEmail?.trim().toLowerCase();
  if (email) return email;
  const name = item.actorName?.trim().toLowerCase();
  if (name) return `name:${name}`;
  return 'unknown';
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  logs,
  isLoading,
}) => {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [actorFilter, setActorFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [visibleCount, setVisibleCount] = useState<number>(RENDER_BATCH_SIZE);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const fromMs = useMemo(() => parseLocalDateStart(dateFrom), [dateFrom]);
  const toMs = useMemo(() => parseLocalDateEnd(dateTo), [dateTo]);

  const normalizedQuery = useMemo(
    () => removeVietnameseTones(deferredSearch.trim().toLowerCase()),
    [deferredSearch]
  );

  // Build unique actor directory from all logs
  const actorDirectory = useMemo(() => {
    const map = new Map<string, { key: string; name: string; email: string }>();
    for (const item of logs) {
      const key = getActorKey(item);
      const existing = map.get(key);
      const cleanName = item.actorName?.trim() || '';
      const cleanEmail = item.actorEmail?.trim() || '';
      if (!existing) {
        map.set(key, {
          key,
          name: cleanName || cleanEmail || 'Thành viên',
          email: cleanEmail,
        });
      } else if ((!existing.name || existing.name === existing.email) && cleanName) {
        existing.name = cleanName;
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [logs]);

  const matchesSearch = (item: AuditLogRecord): boolean => {
    if (!normalizedQuery) return true;
    const hay = removeVietnameseTones(
      [
        item.actorName,
        item.actorEmail,
        item.mst,
        item.ten_cty,
        item.summary,
        ACTION_LABELS[item.action],
        MODULE_LABELS[item.module],
      ]
        .join(' ')
        .toLowerCase()
    );
    return hay.includes(normalizedQuery);
  };

  const matchesDateRange = (item: AuditLogRecord): boolean => {
    if (fromMs === null && toMs === null) return true;
    if (!item.createdAtMs) return false;
    if (fromMs !== null && item.createdAtMs < fromMs) return false;
    if (toMs !== null && item.createdAtMs > toMs) return false;
    return true;
  };

  // Faceted counts for dropdown options + final filtered list
  const { filtered, moduleCounts, actionCounts, actorCounts, baseFilteredCount } = useMemo(() => {
    const mCounts: Record<string, number> = {};
    const aCounts: Record<string, number> = {};
    const uCounts: Record<string, number> = {};
    const result: AuditLogRecord[] = [];
    let baseCount = 0;

    for (const item of logs) {
      const okDate = matchesDateRange(item);
      if (!okDate) continue;
      const okSearch = matchesSearch(item);
      if (!okSearch) continue;

      const actorKey = getActorKey(item);
      const okModule = moduleFilter === 'all' || item.module === moduleFilter;
      const okAction = actionFilter === 'all' || item.action === actionFilter;
      const okActor = actorFilter === 'all' || actorKey === actorFilter;

      baseCount += 1;

      if (okAction && okActor) {
        mCounts[item.module] = (mCounts[item.module] || 0) + 1;
      }
      if (okModule && okActor) {
        aCounts[item.action] = (aCounts[item.action] || 0) + 1;
      }
      if (okModule && okAction) {
        uCounts[actorKey] = (uCounts[actorKey] || 0) + 1;
      }
      if (okModule && okAction && okActor) {
        result.push(item);
      }
    }

    return {
      filtered: result,
      moduleCounts: mCounts,
      actionCounts: aCounts,
      actorCounts: uCounts,
      baseFilteredCount: baseCount,
    };
  }, [logs, fromMs, toMs, normalizedQuery, moduleFilter, actionFilter, actorFilter]);

  // Reset rendered window and scroll to top when filters change
  useEffect(() => {
    setVisibleCount(RENDER_BATCH_SIZE);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [normalizedQuery, moduleFilter, actionFilter, actorFilter, fromMs, toMs]);

  const handleDatePresetChange = (next: DatePreset) => {
    setDatePreset(next);
    if (next === 'all') {
      setDateFrom('');
      setDateTo('');
    } else if (next !== 'custom') {
      const range = getPresetDateRange(next);
      setDateFrom(range.from);
      setDateTo(range.to);
    }
  };

  const handleDateFromChange = (val: string) => {
    setDateFrom(val);
    setDatePreset(val || dateTo ? 'custom' : 'all');
  };

  const handleDateToChange = (val: string) => {
    setDateTo(val);
    setDatePreset(dateFrom || val ? 'custom' : 'all');
  };

  const handleClearFilters = () => {
    setSearch('');
    setActionFilter('all');
    setModuleFilter('all');
    setActorFilter('all');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
  };

  const handleTableScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (visibleCount >= filtered.length) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 320) {
      setVisibleCount((prev) => Math.min(filtered.length, prev + RENDER_BATCH_SIZE));
    }
  };

  const visibleRows = useMemo(
    () => (visibleCount >= filtered.length ? filtered : filtered.slice(0, visibleCount)),
    [filtered, visibleCount]
  );

  const remainingToRender = Math.max(0, filtered.length - visibleRows.length);

  const getActionColor = (action: AuditAction) => {
    switch (action) {
      case 'create':
      case 'member_add':
        return 'text-[#16A34A]';
      case 'delete':
      case 'member_remove':
        return 'text-[#DC2626]';
      case 'update':
      case 'progress':
        return 'text-[#1D4ED8]';
      default:
        return 'text-[#475569]';
    }
  };

  const hasFilters = Boolean(
    search ||
      actionFilter !== 'all' ||
      moduleFilter !== 'all' ||
      actorFilter !== 'all' ||
      dateFrom ||
      dateTo
  );

  const formatNum = (n: number) => n.toLocaleString('vi-VN');

  return (
    <div className="h-[calc(100vh-4rem-12px)] min-h-[480px] flex flex-col">
      <div className="flex-1 min-h-0 bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Toolbar */}
        <div className="p-4 border-b border-[#E2E8F0] space-y-3">
          {/* Row 1: Search & quick reset */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm theo người thao tác, MST, tên công ty, nội dung..."
                className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] border border-transparent hover:border-[#BFDBFE] rounded-lg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Xóa lọc
              </button>
            )}
          </div>

          {/* Row 2: Date, Actor, Module, Action filters */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Time preset */}
            <div className="inline-flex items-center gap-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg pl-2.5 pr-1 py-0.5 focus-within:border-[#1D4ED8] focus-within:bg-white">
              <Calendar className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
              <select
                value={datePreset}
                onChange={(e) => handleDatePresetChange(e.target.value as DatePreset)}
                aria-label="Lọc nhanh theo thời gian"
                className="py-1.5 pr-1 text-xs font-medium bg-transparent text-[#0F172A] focus:outline-none cursor-pointer"
              >
                <option value="all">Tất cả thời gian</option>
                <option value="today">Hôm nay</option>
                <option value="yesterday">Hôm qua</option>
                <option value="7d">7 ngày qua</option>
                <option value="30d">30 ngày qua</option>
                <option value="this_month">Tháng này</option>
                <option value="last_month">Tháng trước</option>
                <option value="custom">Tùy chọn khoảng ngày</option>
              </select>
            </div>

            {/* Explicit date range */}
            <div className="inline-flex flex-wrap items-center gap-1.5 text-xs text-[#64748B]">
              <input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(e) => handleDateFromChange(e.target.value)}
                aria-label="Từ ngày"
                title="Từ ngày"
                className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] font-mono tabular-nums focus:outline-none focus:border-[#1D4ED8]"
              />
              <span aria-hidden="true">→</span>
              <input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(e) => handleDateToChange(e.target.value)}
                aria-label="Đến ngày"
                title="Đến ngày"
                className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] font-mono tabular-nums focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>

            {/* Actor filter */}
            <div className="inline-flex items-center gap-1.5 bg-white border border-[#E2E8F0] rounded-lg pl-2.5 pr-1 py-0.5 focus-within:border-[#1D4ED8] max-w-full">
              <User className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
              <select
                value={actorFilter}
                onChange={(e) => setActorFilter(e.target.value)}
                aria-label="Lọc theo người thực hiện"
                className="py-1.5 pr-1 text-xs bg-transparent text-[#0F172A] focus:outline-none cursor-pointer max-w-[240px]"
              >
                <option value="all">
                  Tất cả người thực hiện ({formatNum(baseFilteredCount)})
                </option>
                {actorDirectory.map((actor) => {
                  const cnt = actorCounts[actor.key] || 0;
                  const label =
                    actor.email && actor.name !== actor.email
                      ? `${actor.name} · ${actor.email}`
                      : actor.name;
                  return (
                    <option key={actor.key} value={actor.key}>
                      {label} ({formatNum(cnt)})
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Module filter */}
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              aria-label="Lọc theo phân hệ"
              className="px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả phân hệ</option>
              {MODULE_OPTIONS.map((key) => (
                <option key={key} value={key}>
                  {MODULE_LABELS[key]} ({formatNum(moduleCounts[key] || 0)})
                </option>
              ))}
            </select>

            {/* Action filter */}
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              aria-label="Lọc theo hành động"
              className="px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả hành động</option>
              {ACTION_OPTIONS.map((key) => (
                <option key={key} value={key}>
                  {ACTION_LABELS[key]} ({formatNum(actionCounts[key] || 0)})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Table */}
        <div
          ref={scrollContainerRef}
          onScroll={handleTableScroll}
          className="flex-1 min-h-0 overflow-auto"
        >
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10 bg-[#F8FAFC] border-b border-[#E2E8F0]">
              <tr className="text-[12px] font-semibold text-[#475569]">
                <th className="py-3 px-4 whitespace-nowrap">Thời Gian</th>
                <th className="py-3 px-4 whitespace-nowrap">Người Thực Hiện</th>
                <th className="py-3 px-4 whitespace-nowrap">Hành Động</th>
                <th className="py-3 px-4 whitespace-nowrap">Phân Hệ</th>
                <th className="py-3 px-4 whitespace-nowrap">Đối Tượng / MST</th>
                <th className="py-3 px-4 min-w-[240px]">Chi Tiết Thay Đổi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-[13px]">
              {isLoading && logs.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    {Array.from({ length: 6 }).map((__, col) => (
                      <td key={col} className="py-3.5 px-4">
                        <div className="h-3.5 bg-[#F1F5F9] rounded w-24" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 px-6 text-center">
                    <History className="w-8 h-8 text-[#94A3B8] mx-auto mb-2.5" />
                    <p className="text-sm font-medium text-[#0F172A]">
                      {logs.length === 0
                        ? 'Chưa có lịch sử thao tác nào được ghi nhận'
                        : 'Không tìm thấy bản ghi lịch sử phù hợp'}
                    </p>
                    <p className="text-xs text-[#64748B] mt-1">
                      Mọi thao tác thêm, sửa, đổi tiến độ, xóa hoặc import đều sẽ tự động lưu lại tại đây.
                    </p>
                  </td>
                </tr>
              ) : (
                <>
                  {visibleRows.map((item) => (
                    <tr
                      key={item.docId}
                      className="hover:bg-[#F8FAFC] transition-colors align-top"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-[#475569] whitespace-nowrap">
                        {formatDateTime(item.createdAtMs)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-medium text-[#0F172A]">
                          {item.actorName || 'Thành viên'}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B]">
                          {item.actorEmail}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`text-xs font-semibold ${getActionColor(item.action)}`}>
                          {ACTION_LABELS[item.action] || item.action}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#475569] whitespace-nowrap">
                        {MODULE_LABELS[item.module] || item.module}
                      </td>
                      <td className="py-3 px-4 max-w-[260px]">
                        {item.mst && (
                          <div className="font-mono tabular-nums text-xs font-semibold text-[#1D4ED8]">
                            {item.mst}
                          </div>
                        )}
                        <div
                          className="text-xs text-[#0F172A] truncate"
                          title={item.ten_cty}
                        >
                          {item.ten_cty || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#334155] leading-relaxed">
                        {item.summary}
                      </td>
                    </tr>
                  ))}

                  {remainingToRender > 0 && (
                    <tr>
                      <td colSpan={6} className="py-3 px-4 bg-[#F8FAFC] text-center">
                        <div className="inline-flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleCount((prev) =>
                                Math.min(filtered.length, prev + RENDER_BATCH_SIZE)
                              )
                            }
                            className="px-3.5 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-white hover:bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg transition-colors tabular-nums"
                          >
                            Xem thêm {formatNum(Math.min(RENDER_BATCH_SIZE, remainingToRender))} bản ghi (còn {formatNum(remainingToRender)})
                          </button>
                          <button
                            type="button"
                            onClick={() => setVisibleCount(filtered.length)}
                            className="px-3.5 py-1.5 text-xs font-medium text-[#475569] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors tabular-nums"
                          >
                            Hiển thị tất cả ({formatNum(filtered.length)})
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer note */}
        <div className="mt-auto shrink-0 px-4 py-3 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-[#16A34A]" />
            Lịch sử được khóa bất biến trên máy chủ Google (chỉ ghi mới, không ai có thể sửa hoặc xóa).
          </span>
          <span className="font-mono tabular-nums">
            Hiển thị {formatNum(filtered.length)} / {formatNum(logs.length)} bản ghi gần nhất
          </span>
        </div>
      </div>
    </div>
  );
};
