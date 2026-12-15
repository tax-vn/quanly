import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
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
import { SuspensionRecord } from '../types';
import {
  formatDateDisplay,
  formatFee,
  parseDateToLocal,
  parseFee,
  removeVietnameseTones,
} from '../utils/formatters';
import {
  exportJsonBackup,
  exportSuspensionsToCsv,
  exportSuspensionsToExcel,
} from '../utils/exportUtils';

type SortField = 'mst' | 'ten_cty' | 'ngay' | 'phi' | 'box';
type SortDir = 'asc' | 'desc';

interface SuspensionsViewProps {
  suspensions: SuspensionRecord[];
  isLoading: boolean;
  onAdd: () => void;
  onEdit: (originalIndex: number) => void;
  onDelete: (originalIndex: number) => void;
  onBulkDelete: (itemsToDelete: SuspensionRecord[], onDone?: () => void) => void;
  onImportFile: (file: File) => void;
  onExportNotify: (label: string) => void;
}

export const SuspensionsView: React.FC<SuspensionsViewProps> = ({
  suspensions,
  isLoading,
  onAdd,
  onEdit,
  onDelete,
  onBulkDelete,
  onImportFile,
  onExportNotify,
}) => {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [boxFilter, setBoxFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const statusOptions = useMemo(() => {
    const set = new Set<string>();
    suspensions.forEach((s) => {
      if (s.trangthai?.trim()) set.add(s.trangthai.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [suspensions]);

  const boxOptions = useMemo(() => {
    const set = new Set<string>();
    suspensions.forEach((s) => {
      if (s.box?.trim()) set.add(s.box.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [suspensions]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (statusFilter !== 'all') count++;
    if (boxFilter !== 'all') count++;
    if (dateFrom) count++;
    if (dateTo) count++;
    return count;
  }, [statusFilter, boxFilter, dateFrom, dateTo]);

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setBoxFilter('all');
    setDateFrom('');
    setDateTo('');
    setSortField(null);
  };

  const filteredItems = useMemo(() => {
    const query = removeVietnameseTones(deferredSearch.trim().toLowerCase());
    const fromDateObj = dateFrom ? parseDateToLocal(dateFrom) : null;
    const toDateObj = dateTo ? parseDateToLocal(dateTo) : null;

    const mapped = suspensions
      .map((row, originalIndex) => ({ row, originalIndex }))
      .filter(({ row }) => {
        if (statusFilter !== 'all' && (row.trangthai?.trim() || '') !== statusFilter) {
          return false;
        }
        if (boxFilter !== 'all' && (row.box?.trim() || '') !== boxFilter) {
          return false;
        }
        if (fromDateObj || toDateObj) {
          const parsedDate = parseDateToLocal(row.ngay);
          if (!parsedDate) return false;
          if (fromDateObj && parsedDate.getTime() < fromDateObj.getTime()) return false;
          if (toDateObj && parsedDate.getTime() > toDateObj.getTime()) return false;
        }
        if (query) {
          const combined = [
            row.id,
            row.box,
            row.mst,
            row.ten_cty,
            row.khach,
            row.sdt,
            row.ngay,
            formatDateDisplay(row.ngay),
            formatFee(row.phi),
            row.ghichu,
            row.trangthai,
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
        } else if (sortField === 'ngay') {
          const da = parseDateToLocal(a.row.ngay)?.getTime() ?? 0;
          const db = parseDateToLocal(b.row.ngay)?.getTime() ?? 0;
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
  }, [suspensions, deferredSearch, statusFilter, boxFilter, dateFrom, dateTo, sortField, sortDir]);

  const totalFee = useMemo(
    () => filteredItems.reduce((sum, item) => sum + parseFee(item.row.phi), 0),
    [filteredItems]
  );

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

  const getStatusTextColor = (status?: string) => {
    const normalized = removeVietnameseTones((status || '').toLowerCase());
    if (normalized.includes('hoat dong') || normalized.includes('xong') || normalized.includes('hoan thanh')) {
      return 'text-[#16A34A]';
    }
    if (normalized.includes('giai the') || normalized.includes('khoa') || normalized.includes('huy')) {
      return 'text-[#DC2626]';
    }
    return 'text-[#D97706]';
  };

  const handleExportExcel = () => {
    setExportMenuOpen(false);
    exportSuspensionsToExcel(filteredItems.map((i) => i.row));
    onExportNotify(`Đã xuất Excel (${filteredItems.length} công ty tạm ngưng)`);
  };

  const handleExportCsv = () => {
    setExportMenuOpen(false);
    exportSuspensionsToCsv(filteredItems.map((i) => i.row));
    onExportNotify(`Đã xuất CSV (${filteredItems.length} công ty tạm ngưng)`);
  };

  const handleExportJson = () => {
    setExportMenuOpen(false);
    exportJsonBackup(suspensions, 'backup_tamngung');
    onExportNotify(`Đã sao lưu JSON (${suspensions.length} công ty tạm ngưng)`);
  };

  return (
    <div className="h-[calc(100vh-4rem-12px)] min-h-[480px] bg-white border-x border-t border-[#E2E8F0] rounded-t-xl overflow-hidden flex flex-col">
      {/* Toolbar */}
      <div className="p-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm MST, ID, Box, tên công ty, khách hàng, trạng thái..."
            className="w-full pl-9 pr-3 py-2 text-[13px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 transition-all"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
              disabled={suspensions.length === 0}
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
                      {suspensions.length} bản ghi gốc (data.json)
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
        <div className="px-4 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Trạng thái tạm ngưng
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả trạng thái</option>
              {statusOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">
              Box lưu hồ sơ
            </label>
            <select
              value={boxFilter}
              onChange={(e) => setBoxFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="all">Tất cả Box</option>
              {boxOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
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
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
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
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          {(activeFilterCount > 0 || search) && (
            <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between pt-1">
              <span className="text-xs text-[#64748B]">
                Hiển thị <strong className="text-[#0F172A]">{filteredItems.length}</strong> /{' '}
                {suspensions.length} doanh nghiệp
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
          .filter((s) => Boolean(s.docId));
        const selectedItems = suspensions.filter((s) => Boolean(s.docId && selectedIds[s.docId]));
        const allSelected =
          selectableFiltered.length > 0 &&
          selectableFiltered.every((s) => Boolean(selectedIds[s.docId!]));

        const toggleAll = () => {
          setSelectedIds((prev) => {
            const next = { ...prev };
            if (allSelected) {
              selectableFiltered.forEach((s) => delete next[s.docId!]);
            } else {
              selectableFiltered.forEach((s) => {
                next[s.docId!] = true;
              });
            }
            return next;
          });
        };

        if (selectedItems.length === 0) return null;
        return (
          <div className="px-4 py-2.5 bg-[#FFF1F2] border-b border-[#FECDD3] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[#BE123C]">
              <span className="font-semibold">
                Đã chọn <span className="font-mono tabular-nums">{selectedItems.length}</span> công ty tạm ngưng
              </span>
              {!allSelected && selectableFiltered.length > selectedItems.length && (
                <button
                  type="button"
                  onClick={toggleAll}
                  className="text-[#1D4ED8] hover:underline font-medium"
                >
                  Chọn tất cả {selectableFiltered.length} dòng đang lọc
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedIds({})}
                className="px-2.5 py-1 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
              >
                Bỏ chọn
              </button>
              <button
                type="button"
                onClick={() => onBulkDelete(selectedItems, () => setSelectedIds({}))}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-md transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Xóa {selectedItems.length} dòng đã chọn</span>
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
                    .filter((s) => Boolean(s.docId));
                  const allSelected =
                    selectableFiltered.length > 0 &&
                    selectableFiltered.every((s) => Boolean(selectedIds[s.docId!]));
                  if (selectableFiltered.length === 0) return null;
                  return (
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => {
                        setSelectedIds((prev) => {
                          const next = { ...prev };
                          if (allSelected) {
                            selectableFiltered.forEach((s) => delete next[s.docId!]);
                          } else {
                            selectableFiltered.forEach((s) => {
                              next[s.docId!] = true;
                            });
                          }
                          return next;
                        });
                      }}
                      aria-label="Chọn tất cả công ty tạm ngưng đang hiển thị"
                      className="accent-[#1D4ED8] cursor-pointer"
                    />
                  );
                })()}
              </th>
              <th className="py-3 px-2 text-center whitespace-nowrap w-11">STT</th>
              <th className="py-3 px-3 whitespace-nowrap">ID</th>
              <th className="py-3 px-3 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('box')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                >
                  Box {renderSortIcon('box')}
                </button>
              </th>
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
              <th className="py-3 px-3 whitespace-nowrap">Khách</th>
              <th className="py-3 px-3 whitespace-nowrap">SĐT</th>
              <th className="py-3 px-3 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('ngay')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                >
                  Ngày {renderSortIcon('ngay')}
                </button>
              </th>
              <th className="py-3 px-3 text-right whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => toggleSort('phi')}
                  className="inline-flex items-center gap-1 hover:text-[#0F172A] ml-auto"
                >
                  Phí (VNĐ) {renderSortIcon('phi')}
                </button>
              </th>
              <th className="py-3 px-3 min-w-[180px]">Ghi Chú</th>
              <th className="py-3 px-3 whitespace-nowrap">Trạng Thái</th>
              <th className="py-3 px-3 text-center whitespace-nowrap w-24">Thao Tác</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[#E2E8F0] text-[13px]">
            {isLoading && suspensions.length === 0 ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx} className="animate-pulse">
                  {Array.from({ length: 13 }).map((__, col) => (
                    <td key={col} className="py-3.5 px-3">
                      <div className="h-3.5 bg-[#F1F5F9] rounded w-16" />
                    </td>
                  ))}
                </tr>
              ))
            ) : suspensions.length === 0 ? (
              <tr>
                <td colSpan={13} className="py-14 px-6 text-center">
                  <p className="text-sm font-semibold text-[#0F172A]">
                    Chưa có danh sách công ty tạm ngưng
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 mb-5">
                    Thêm doanh nghiệp tạm ngưng mới, Import từ file data.json cũ hoặc kết nối GitHub để đồng bộ.
                  </p>
                  <div className="flex items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={onAdd}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Thêm công ty tạm ngưng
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
                <td colSpan={13} className="py-12 px-6 text-center">
                  <p className="text-sm font-medium text-[#0F172A]">
                    Không tìm thấy doanh nghiệp nào khớp với điều kiện lọc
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
              filteredItems.map(({ row, originalIndex }, idx) => {
                const isChecked = Boolean(row.docId && selectedIds[row.docId]);
                return (
                <tr
                  key={`${row.mst}-${row.id || originalIndex}`}
                  className={`transition-colors align-middle ${
                    isChecked ? 'bg-[#EFF6FF]/70' : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <td className="py-3 pl-3 pr-1 text-center">
                    {row.docId && (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() =>
                          setSelectedIds((prev) => {
                            const next = { ...prev };
                            if (next[row.docId!]) delete next[row.docId!];
                            else next[row.docId!] = true;
                            return next;
                          })
                        }
                        aria-label={`Chọn ${row.ten_cty}`}
                        className="accent-[#1D4ED8] cursor-pointer"
                      />
                    )}
                  </td>
                  <td className="py-3 px-2 text-center font-mono tabular-nums text-xs text-[#64748B]">
                    {idx + 1}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[#475569] whitespace-nowrap">
                    {row.id || '—'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[#334155] whitespace-nowrap">
                    {row.box || '—'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums font-medium text-[#1D4ED8] whitespace-nowrap">
                    {row.mst}
                  </td>
                  <td className="py-3 px-3 font-medium text-[#0F172A] min-w-[240px] max-w-[380px]">
                    <div className="line-clamp-2" title={row.ten_cty}>
                      {row.ten_cty}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-[#334155] whitespace-nowrap">
                    {row.khach || '—'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[#334155] whitespace-nowrap">
                    {row.sdt || '—'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[#475569] whitespace-nowrap">
                    {formatDateDisplay(row.ngay) || '—'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                    {formatFee(row.phi)}
                  </td>
                  <td className="py-3 px-3 text-xs text-[#64748B] min-w-[200px] max-w-[320px] leading-snug">
                    {row.ghichu || '—'}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <span className={`text-xs font-semibold ${getStatusTextColor(row.trangthai)}`}>
                      {row.trangthai || '—'}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-center whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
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
              })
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
              doanh nghiệp đang hiển thị
              {filteredItems.length !== suspensions.length && (
                <span> (trên tổng {suspensions.length} doanh nghiệp)</span>
              )}
            </span>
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
