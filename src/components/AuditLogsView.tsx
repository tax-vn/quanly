import React, { useDeferredValue, useMemo, useState } from 'react';
import { History, Lock, RotateCcw, Search } from 'lucide-react';
import { AuditAction, AuditLogRecord, AuditModule } from '../types';
import { removeVietnameseTones } from '../utils/formatters';

interface AuditLogsViewProps {
  logs: AuditLogRecord[];
  isLoading: boolean;
}

const ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Thêm mới',
  update: 'Cập nhật',
  progress: 'Đổi tiến độ',
  delete: 'Xóa hồ sơ',
  import: 'Import dữ liệu',
  member_add: 'Cấp quyền',
  member_remove: 'Thu hồi quyền',
};

const MODULE_LABELS: Record<AuditModule, string> = {
  jobs: 'Công việc & KH',
  suspensions: 'Cty Tạm ngưng',
  accounting: 'Dịch vụ Kế toán',
  bank: 'Giao dịch Ngân hàng',
  mail: 'Mail ảo',
  members: 'Thành viên',
};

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

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({ logs, isLoading }) => {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');

  const filtered = useMemo(() => {
    const q = removeVietnameseTones(deferredSearch.trim().toLowerCase());
    return logs.filter((item) => {
      if (actionFilter !== 'all' && item.action !== actionFilter) return false;
      if (moduleFilter !== 'all' && item.module !== moduleFilter) return false;
      if (q) {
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
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, deferredSearch, actionFilter, moduleFilter]);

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

  const hasFilters = Boolean(search || actionFilter !== 'all' || moduleFilter !== 'all');

  return (
    <div className="h-[calc(100vh-4rem-12px)] min-h-[480px] flex flex-col">
      <div className="flex-1 min-h-0 bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
        {/* Toolbar */}
        <div className="p-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo người thao tác, MST, tên công ty..."
              className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              aria-label="Lọc theo phân hệ"
              className="px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả phân hệ</option>
              <option value="jobs">Công việc & KH</option>
              <option value="suspensions">Cty Tạm ngưng</option>
              <option value="accounting">Dịch vụ Kế toán</option>
              <option value="bank">Giao dịch Ngân hàng</option>
              <option value="mail">Mail ảo</option>
              <option value="members">Thành viên</option>
            </select>

            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              aria-label="Lọc theo hành động"
              className="px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả hành động</option>
              <option value="create">Thêm mới</option>
              <option value="update">Cập nhật</option>
              <option value="progress">Đổi tiến độ</option>
              <option value="delete">Xóa hồ sơ</option>
              <option value="import">Import dữ liệu</option>
              <option value="member_add">Cấp quyền</option>
              <option value="member_remove">Thu hồi quyền</option>
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setActionFilter('all');
                  setModuleFilter('all');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-lg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Xóa lọc
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 min-h-0 overflow-auto">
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
                filtered.map((item) => (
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
                ))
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
            Hiển thị {filtered.length} / {logs.length} bản ghi gần nhất
          </span>
        </div>
      </div>
    </div>
  );
};
