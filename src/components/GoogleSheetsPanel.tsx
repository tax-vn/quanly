import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Table2,
  Undo2,
  X,
} from 'lucide-react';
import {
  AccountingClient,
  AccountingDebt,
  AccountingTaxFiling,
  JobRecord,
  SuspensionRecord,
  ToastItem,
} from '../types';
import {
  appendSheetRow,
  batchUpdateSheetCells,
  columnIndexToLetter,
  createSpreadsheetWithData,
  getSpreadsheetMetadata,
  listGoogleSpreadsheets,
  parseSpreadsheetId,
  readSheetValues,
  SheetFileItem,
  SheetsAuthExpiredError,
  SheetsPermissionError,
  SpreadsheetMetadata,
} from '../utils/googleSheetsApi';
import { formatWebAccountsForSheet } from '../utils/sheetsSyncEngine';

type ExportDatasetKey =
  | 'blank'
  | 'jobs'
  | 'suspensions'
  | 'accounting_clients'
  | 'accounting_tax'
  | 'accounting_debt';

interface GoogleSheetsPanelProps {
  accessToken: string;
  jobs: JobRecord[];
  suspensions: SuspensionRecord[];
  accountingClients: AccountingClient[];
  accountingTaxFilings: AccountingTaxFiling[];
  accountingDebts: AccountingDebt[];
  onTokenExpired: () => void;
  onReconnect: () => Promise<void>;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function cellKey(rowIndex: number, colIndex: number): string {
  return `${rowIndex}:${colIndex}`;
}

export const GoogleSheetsPanel: React.FC<GoogleSheetsPanelProps> = ({
  accessToken,
  jobs,
  suspensions,
  accountingClients,
  accountingTaxFilings,
  accountingDebts,
  onTokenExpired,
  onReconnect,
  onNotify,
}) => {
  // Spreadsheet list state
  const [spreadsheets, setSpreadsheets] = useState<SheetFileItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  // Open by URL/ID
  const [urlInput, setUrlInput] = useState('');

  // Active spreadsheet & sheet state
  const [activeSpreadsheetId, setActiveSpreadsheetId] = useState<string | null>(null);
  const [meta, setMeta] = useState<SpreadsheetMetadata | null>(null);
  const [activeSheetTitle, setActiveSheetTitle] = useState<string>('');
  const [rows, setRows] = useState<string[][]>([]);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);

  // Pending inline cell edits: map "row:col" -> new value
  const [pendingEdits, setPendingEdits] = useState<Map<string, string>>(new Map());
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);

  // Append row modal
  const [appendModalOpen, setAppendModalOpen] = useState(false);
  const [appendValues, setAppendValues] = useState<string[]>([]);
  const [appendingRow, setAppendingRow] = useState(false);

  // Create / export modal
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [exportDataset, setExportDataset] = useState<ExportDatasetKey>('accounting_clients');
  const [newSheetTitle, setNewSheetTitle] = useState('');
  const [creatingSheet, setCreatingSheet] = useState(false);

  const handleSheetsError = useCallback(
    (err: unknown, fallbackTitle: string) => {
      if (err instanceof SheetsAuthExpiredError) {
        onTokenExpired();
        onNotify(
          'Phiên kết nối Google đã hết hạn',
          'warning',
          'Vui lòng bấm Kết nối Google để tiếp tục sử dụng Google Sheets.'
        );
        return;
      }
      if (err instanceof SheetsPermissionError) {
        setNeedsPermission(true);
        onNotify('Cần cấp quyền Google Sheets', 'warning', err.message);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Đã xảy ra lỗi khi gọi Google Sheets.';
      onNotify(fallbackTitle, 'error', msg);
    },
    [onTokenExpired, onNotify]
  );

  const loadList = useCallback(
    async (opts?: { pageToken?: string; append?: boolean }) => {
      const isAppend = Boolean(opts?.append);
      if (isAppend) setLoadingMore(true);
      else setLoadingList(true);
      setListError(null);
      if (!isAppend) setNeedsPermission(false);
      try {
        const res = await listGoogleSpreadsheets(accessToken, {
          search: appliedSearch,
          pageToken: opts?.pageToken,
          pageSize: 30,
        });
        setSpreadsheets((prev) => (isAppend ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        if (err instanceof SheetsAuthExpiredError) {
          onTokenExpired();
          return;
        }
        if (err instanceof SheetsPermissionError) {
          setNeedsPermission(true);
          setListError(err.message);
          return;
        }
        setListError(
          err instanceof Error ? err.message : 'Không thể tải danh sách Google Sheets.'
        );
      } finally {
        if (isAppend) setLoadingMore(false);
        else setLoadingList(false);
      }
    },
    [accessToken, appliedSearch, onTokenExpired]
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadSheetData = useCallback(
    async (spreadsheetId: string, sheetTitle: string) => {
      setLoadingSheet(true);
      setSheetError(null);
      setPendingEdits(new Map());
      try {
        const result = await readSheetValues(accessToken, spreadsheetId, sheetTitle, 'A1:Z200');
        setRows(result.values);
      } catch (err) {
        if (err instanceof SheetsAuthExpiredError) {
          onTokenExpired();
          return;
        }
        if (err instanceof SheetsPermissionError) {
          setNeedsPermission(true);
          setSheetError(err.message);
          return;
        }
        setSheetError(err instanceof Error ? err.message : 'Không thể đọc dữ liệu trang tính.');
      } finally {
        setLoadingSheet(false);
      }
    },
    [accessToken, onTokenExpired]
  );

  const openSpreadsheet = useCallback(
    async (spreadsheetId: string) => {
      setActiveSpreadsheetId(spreadsheetId);
      setMeta(null);
      setActiveSheetTitle('');
      setRows([]);
      setPendingEdits(new Map());
      setSheetError(null);
      setLoadingSheet(true);
      try {
        const metadata = await getSpreadsheetMetadata(accessToken, spreadsheetId);
        setMeta(metadata);
        const firstTab = metadata.sheets[0]?.title || '';
        setActiveSheetTitle(firstTab);
        if (firstTab) {
          const result = await readSheetValues(accessToken, spreadsheetId, firstTab, 'A1:Z200');
          setRows(result.values);
        }
      } catch (err) {
        if (err instanceof SheetsAuthExpiredError) {
          onTokenExpired();
          return;
        }
        if (err instanceof SheetsPermissionError) {
          setNeedsPermission(true);
          setSheetError(err.message);
          return;
        }
        setSheetError(err instanceof Error ? err.message : 'Không thể mở bảng tính này.');
      } finally {
        setLoadingSheet(false);
      }
    },
    [accessToken, onTokenExpired]
  );

  const handleOpenByUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const id = parseSpreadsheetId(urlInput);
    if (!id) {
      onNotify(
        'Đường dẫn hoặc mã bảng tính chưa hợp lệ',
        'warning',
        'Hãy dán URL Google Sheets đầy đủ (https://docs.google.com/spreadsheets/d/...) hoặc mã ID.'
      );
      return;
    }
    setUrlInput('');
    void openSpreadsheet(id);
  };

  const handleTabSwitch = (sheetTitle: string) => {
    if (!activeSpreadsheetId || sheetTitle === activeSheetTitle) return;
    setActiveSheetTitle(sheetTitle);
    void loadSheetData(activeSpreadsheetId, sheetTitle);
  };

  // Determine grid dimensions (at least 1 row & 4 cols if empty)
  const colCount = useMemo(() => {
    const maxInRows = rows.reduce((max, r) => Math.max(max, r.length), 0);
    return Math.min(26, Math.max(4, maxInRows));
  }, [rows]);

  const handleCellChange = (rowIndex: number, colIndex: number, nextValue: string) => {
    const original = rows[rowIndex]?.[colIndex] ?? '';
    const key = cellKey(rowIndex, colIndex);
    setPendingEdits((prev) => {
      const next = new Map(prev);
      if (nextValue === original) {
        next.delete(key);
      } else {
        next.set(key, nextValue);
      }
      return next;
    });
  };

  const handleConfirmSaveEdits = async () => {
    if (!activeSpreadsheetId || !activeSheetTitle || pendingEdits.size === 0) return;
    setSavingEdits(true);
    try {
      const updates = Array.from(pendingEdits.entries()).map(([k, value]) => {
        const [rStr, cStr] = k.split(':');
        return {
          rowIndex: Number(rStr),
          colIndex: Number(cStr),
          value,
        };
      });
      await batchUpdateSheetCells(accessToken, activeSpreadsheetId, activeSheetTitle, updates);
      setRows((prev) => {
        const cloned = prev.map((r) => [...r]);
        for (const u of updates) {
          while (cloned.length <= u.rowIndex) cloned.push([]);
          while (cloned[u.rowIndex].length <= u.colIndex) cloned[u.rowIndex].push('');
          cloned[u.rowIndex][u.colIndex] = u.value;
        }
        return cloned;
      });
      setPendingEdits(new Map());
      setConfirmSaveOpen(false);
      onNotify(
        `Đã lưu ${updates.length} ô thay đổi lên Google Sheets`,
        'success',
        `${meta?.title || ''} · Trang "${activeSheetTitle}"`
      );
    } catch (err) {
      handleSheetsError(err, 'Không thể lưu thay đổi lên Google Sheets');
    } finally {
      setSavingEdits(false);
    }
  };

  const openAppendModal = () => {
    setAppendValues(Array.from({ length: colCount }, () => ''));
    setAppendModalOpen(true);
  };

  const handleConfirmAppendRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSpreadsheetId || !activeSheetTitle) return;
    setAppendingRow(true);
    try {
      const trimmedEnd = [...appendValues];
      while (trimmedEnd.length > 0 && trimmedEnd[trimmedEnd.length - 1] === '') {
        trimmedEnd.pop();
      }
      if (trimmedEnd.length === 0) {
        onNotify('Vui lòng nhập ít nhất 1 ô dữ liệu', 'warning');
        setAppendingRow(false);
        return;
      }
      await appendSheetRow(accessToken, activeSpreadsheetId, activeSheetTitle, trimmedEnd);
      setAppendModalOpen(false);
      onNotify(
        'Đã thêm dòng mới vào Google Sheets',
        'success',
        `Trang "${activeSheetTitle}"`
      );
      await loadSheetData(activeSpreadsheetId, activeSheetTitle);
    } catch (err) {
      handleSheetsError(err, 'Không thể thêm dòng mới vào Google Sheets');
    } finally {
      setAppendingRow(false);
    }
  };

  const buildExportPayload = useCallback(
    (dataset: ExportDatasetKey): { defaultTitle: string; sheetTitle: string; rows: Array<Array<string | number>> } => {
      const today = new Date();
      const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      if (dataset === 'jobs') {
        return {
          defaultTitle: `CongViec_${stamp}`,
          sheetTitle: 'CongViec',
          rows: [
            ['MST', 'Tên công ty', 'Khách hàng', 'SĐT', 'Nhân viên', 'Loại hồ sơ', 'Phí', 'Đã thu', 'Ngày nhận', 'Ngày hoàn thành', 'Tiến độ', 'Ghi chú'],
            ...jobs.map((j) => [
              j.mst || '',
              j.ten_cty || '',
              j.ten_khach || '',
              j.fone || '',
              j.nhan_vien || '',
              j.loai_hs || '',
              Number(j.phi) || 0,
              Number(j.da_thu) || 0,
              j.ngay_nhan || '',
              j.ngay_kt || '',
              j.tien_do || '',
              j.ghi_chu || '',
            ]),
          ],
        };
      }
      if (dataset === 'suspensions') {
        return {
          defaultTitle: `TamNgung_${stamp}`,
          sheetTitle: 'TamNgung',
          rows: [
            ['Box', 'MST', 'Tên công ty', 'Khách hàng', 'SĐT', 'Ngày', 'Phí', 'Trạng thái', 'Ghi chú'],
            ...suspensions.map((s) => [
              s.box || '',
              s.mst || '',
              s.ten_cty || '',
              s.khach || '',
              s.sdt || '',
              s.ngay || '',
              Number(s.phi) || 0,
              s.trangthai || '',
              s.ghichu || '',
            ]),
          ],
        };
      }
      if (dataset === 'accounting_clients') {
        return {
          defaultTitle: `KhachHangKeToan_${stamp}`,
          sheetTitle: 'KhachHangKeToan',
          rows: [
            [
              'MST',
              'Tên công ty',
              'Người liên hệ',
              'SĐT',
              'Email',
              'Địa chỉ',
              'Nhân viên',
              'Trạng thái',
              'Kỳ kê khai',
              'Chu kỳ phí',
              'Phí dịch vụ',
              'Mã Token',
              'Nhà cung cấp Token',
              'Serial Token',
              'Mã PIN Token',
              'Ngày cấp Token',
              'Hạn Token',
              'Nơi giữ Token',
              'Ghi chú Token',
              'Tài khoản & Mật khẩu Web',
              'Ghi chú',
            ],
            ...accountingClients.map((c) => [
              c.mst || '',
              c.ten_cty || '',
              c.ten_khach || '',
              c.sdt || '',
              c.email || '',
              c.dia_chi || '',
              c.nhan_vien || '',
              c.trang_thai || '',
              c.ky_ke_khai || '',
              c.chu_ky_phi || '',
              Number(c.phi_dich_vu) || 0,
              c.token_code || '',
              c.token_nha_cung_cap || '',
              c.token_serial || '',
              c.token_pin || '',
              c.token_ngay_cap || '',
              c.token_ngay_het_han || '',
              c.token_noi_giu || '',
              c.token_ghi_chu || '',
              formatWebAccountsForSheet(c.web_accounts),
              c.ghi_chu || '',
            ]),
          ],
        };
      }
      if (dataset === 'accounting_tax') {
        const flatRows: Array<Array<string | number>> = [
          ['MST', 'Tên công ty', 'Kỳ kê khai', 'Năm', 'Nhân viên', 'Loại tờ khai', 'Trạng thái', 'Ngày nộp', 'Số tiền thuế', 'Ghi chú'],
        ];
        for (const f of accountingTaxFilings) {
          for (const item of f.items || []) {
            flatRows.push([
              f.mst || '',
              f.ten_cty || '',
              f.periodKey || '',
              f.year || '',
              f.nhan_vien || '',
              item.label || item.code || '',
              item.status || '',
              item.ngay_nop || '',
              Number(item.so_tien_thue) || 0,
              item.ghi_chu || '',
            ]);
          }
        }
        return {
          defaultTitle: `ToKhaiThue_${stamp}`,
          sheetTitle: 'ToKhaiThue',
          rows: flatRows,
        };
      }
      if (dataset === 'accounting_debt') {
        return {
          defaultTitle: `CongNoKeToan_${stamp}`,
          sheetTitle: 'CongNoKeToan',
          rows: [
            ['MST', 'Tên công ty', 'Khách hàng', 'SĐT', 'Nhân viên', 'Kỳ', 'Hạn thu', 'Phí định kỳ', 'Phí phát sinh', 'Tổng phí', 'Đã thu', 'Còn nợ', 'Trạng thái', 'Ghi chú'],
            ...accountingDebts.map((d) => [
              d.mst || '',
              d.ten_cty || '',
              d.ten_khach || '',
              d.sdt || '',
              d.nhan_vien || '',
              d.periodLabel || d.periodKey || '',
              d.han_thu || '',
              Number(d.phi_dinh_ky) || 0,
              Number(d.phi_phat_sinh) || 0,
              Number(d.tong_phi) || 0,
              Number(d.da_thu) || 0,
              (Number(d.tong_phi) || 0) - (Number(d.da_thu) || 0),
              d.trang_thai || '',
              d.ghi_chu || '',
            ]),
          ],
        };
      }
      return {
        defaultTitle: `BangTinhMoi_${stamp}`,
        sheetTitle: 'Trang1',
        rows: [],
      };
    },
    [jobs, suspensions, accountingClients, accountingTaxFilings, accountingDebts]
  );

  const exportOptions: Array<{ key: ExportDatasetKey; label: string; countLabel: string }> = useMemo(
    () => [
      { key: 'accounting_clients', label: 'Khách hàng kế toán', countLabel: `${accountingClients.length} dòng` },
      { key: 'accounting_debt', label: 'Công nợ kế toán', countLabel: `${accountingDebts.length} dòng` },
      { key: 'accounting_tax', label: 'Theo dõi tờ khai thuế', countLabel: `${accountingTaxFilings.length} kỳ` },
      { key: 'jobs', label: 'Danh sách công việc', countLabel: `${jobs.length} dòng` },
      { key: 'suspensions', label: 'Hồ sơ tạm ngưng', countLabel: `${suspensions.length} dòng` },
      { key: 'blank', label: 'Bảng tính trống mới', countLabel: 'Tạo mới' },
    ],
    [accountingClients.length, accountingDebts.length, accountingTaxFilings.length, jobs.length, suspensions.length]
  );

  const openCreateModal = () => {
    const preset = buildExportPayload('accounting_clients');
    setExportDataset('accounting_clients');
    setNewSheetTitle(preset.defaultTitle);
    setCreateModalOpen(true);
  };

  const handleSelectExportDataset = (key: ExportDatasetKey) => {
    setExportDataset(key);
    setNewSheetTitle(buildExportPayload(key).defaultTitle);
  };

  const handleConfirmCreateSpreadsheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingSheet(true);
    try {
      const payload = buildExportPayload(exportDataset);
      const created = await createSpreadsheetWithData(accessToken, {
        title: newSheetTitle.trim() || payload.defaultTitle,
        sheetTitle: payload.sheetTitle,
        rows: payload.rows,
      });
      setCreateModalOpen(false);
      onNotify(
        'Đã tạo bảng tính Google Sheets mới',
        'success',
        created.title
      );
      await loadList();
      await openSpreadsheet(created.spreadsheetId);
    } catch (err) {
      handleSheetsError(err, 'Không thể tạo bảng tính Google Sheets');
    } finally {
      setCreatingSheet(false);
    }
  };

  const pendingEditSummary = useMemo(() => {
    return Array.from(pendingEdits.keys())
      .slice(0, 6)
      .map((k) => {
        const [r, c] = k.split(':').map(Number);
        return `${columnIndexToLetter(c)}${r + 1}`;
      });
  }, [pendingEdits]);

  const headerRow = rows[0] || [];

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {needsPermission && (
        <div className="shrink-0 bg-[#FFFBEB] border border-[#FCD34D] rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-[#92400E]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
            <span>
              Phiên kết nối Google hiện tại chưa có quyền truy cập <strong>Google Sheets</strong>. Bấm <strong>Kết nối lại</strong> để cấp quyền đọc/chỉnh sửa bảng tính.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void onReconnect()}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#D97706] hover:bg-[#B45309] rounded-lg transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Kết nối lại</span>
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Left: Spreadsheet List */}
        <div className="lg:col-span-4 xl:col-span-3 bg-white border border-[#E2E8F0] rounded-xl flex flex-col min-h-[280px] lg:min-h-0 overflow-hidden">
          <div className="p-3 border-b border-[#E2E8F0] space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                <FileSpreadsheet className="w-4 h-4 text-[#16A34A]" />
                <span>Bảng tính ({spreadsheets.length})</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void loadList()}
                  title="Tải lại danh sách"
                  className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg transition-colors"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>Tạo / Xuất</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedSearch(searchInput.trim());
              }}
              className="relative"
            >
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  if (!e.target.value.trim()) setAppliedSearch('');
                }}
                placeholder="Tìm tên bảng tính..."
                className="w-full h-[32px] pl-8 pr-3 text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
              />
            </form>

            <form onSubmit={handleOpenByUrl} className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Dán link hoặc mã ID Sheet..."
                  className="w-full h-[30px] pl-8 pr-2 text-[11.5px] bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <button
                type="submit"
                className="h-[30px] px-2.5 text-[11.5px] font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors shrink-0"
              >
                Mở
              </button>
            </form>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#F1F5F9]">
            {loadingList ? (
              <div className="p-6 flex items-center justify-center gap-2 text-xs text-[#64748B]">
                <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                <span>Đang tải danh sách bảng tính...</span>
              </div>
            ) : listError ? (
              <div className="p-4 text-xs text-[#B91C1C] space-y-2">
                <p className="leading-relaxed">{listError}</p>
                <button
                  type="button"
                  onClick={() => void loadList()}
                  className="inline-flex items-center gap-1 text-[#1D4ED8] font-medium hover:underline"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Thử lại</span>
                </button>
              </div>
            ) : spreadsheets.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <Table2 className="w-7 h-7 text-[#CBD5E1] mx-auto" />
                <p className="text-xs text-[#64748B]">
                  {appliedSearch
                    ? 'Không tìm thấy bảng tính khớp từ khóa.'
                    : 'Chưa có bảng tính Google Sheets nào trên tài khoản này.'}
                </p>
              </div>
            ) : (
              <>
                {spreadsheets.map((item) => {
                  const isSelected = activeSpreadsheetId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void openSpreadsheet(item.id)}
                      className={`w-full text-left px-3 py-2.5 flex items-start gap-2.5 transition-colors ${
                        isSelected
                          ? 'bg-[#EFF6FF] border-l-2 border-l-[#1D4ED8]'
                          : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <FileSpreadsheet className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-[#0F172A] truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-[#64748B] mt-0.5">
                          {formatDateTime(item.modifiedTime)}
                        </div>
                      </div>
                    </button>
                  );
                })}
                {nextPageToken && (
                  <div className="p-2.5 text-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void loadList({ pageToken: nextPageToken, append: true })}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline disabled:opacity-60"
                    >
                      {loadingMore ? 'Đang tải thêm...' : 'Tải thêm bảng tính'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right: Active Spreadsheet Preview & Editor */}
        <div className="lg:col-span-8 xl:col-span-9 bg-white border border-[#E2E8F0] rounded-xl flex flex-col min-h-[380px] lg:min-h-0 overflow-hidden">
          {!activeSpreadsheetId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-[#F0FDF4] text-[#16A34A] flex items-center justify-center">
                <FileSpreadsheet className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Chọn một bảng tính để xem &amp; chỉnh sửa
                </h3>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Chọn tệp ở danh sách bên trái, dán đường link Google Sheets, hoặc bấm <strong>Tạo / Xuất</strong> để xuất trực tiếp dữ liệu công việc, khách hàng và công nợ sang Google Sheets.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg transition-colors"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>Tạo / Xuất dữ liệu sang Google Sheets</span>
              </button>
            </div>
          ) : (
            <>
              {/* Active Sheet Header */}
              <div className="p-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                      {meta?.title || 'Đang mở bảng tính...'}
                    </h3>
                    {meta?.spreadsheetUrl && (
                      <a
                        href={meta.spreadsheetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#1D4ED8] hover:underline shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Mở trên Sheets</span>
                      </a>
                    )}
                  </div>
                  {meta && (
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      {meta.sheets.length} trang tính · Hiển thị tối đa 200 dòng × 26 cột (A1:Z200)
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {pendingEdits.size > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setPendingEdits(new Map())}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#475569] bg-[#F1F5F9] hover:bg-[#E2E8F0] rounded-lg transition-colors"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>Hoàn tác</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmSaveOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Lưu thay đổi ({pendingEdits.size} ô)</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={!activeSheetTitle || loadingSheet}
                    onClick={openAppendModal}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#15803D] bg-[#F0FDF4] hover:bg-[#DCFCE7] border border-[#BBF7D0] rounded-lg transition-colors disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm dòng</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeSheetTitle || loadingSheet}
                    onClick={() =>
                      activeSpreadsheetId &&
                      activeSheetTitle &&
                      void loadSheetData(activeSpreadsheetId, activeSheetTitle)
                    }
                    title="Tải lại dữ liệu trang tính"
                    className="p-1.5 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg border border-[#E2E8F0] transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingSheet ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Sheet Tabs Strip */}
              {meta && meta.sheets.length > 0 && (
                <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center gap-1.5 overflow-x-auto shrink-0">
                  {meta.sheets.map((tab) => {
                    const active = tab.title === activeSheetTitle;
                    return (
                      <button
                        key={tab.sheetId}
                        type="button"
                        onClick={() => handleTabSwitch(tab.title)}
                        className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-white text-[#1D4ED8] border border-[#CBD5E1] shadow-2xs'
                            : 'text-[#475569] hover:text-[#0F172A] hover:bg-white/60'
                        }`}
                      >
                        {tab.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Sheet Grid */}
              <div className="flex-1 overflow-auto">
                {loadingSheet ? (
                  <div className="p-10 flex items-center justify-center gap-2 text-xs text-[#64748B]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                    <span>Đang tải dữ liệu trang tính...</span>
                  </div>
                ) : sheetError ? (
                  <div className="p-6 text-center space-y-2">
                    <p className="text-xs text-[#B91C1C]">{sheetError}</p>
                    <button
                      type="button"
                      onClick={() =>
                        activeSpreadsheetId && void openSpreadsheet(activeSpreadsheetId)
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Thử lại</span>
                    </button>
                  </div>
                ) : (
                  <table className="w-full border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-[#F8FAFC]">
                      <tr>
                        <th className="w-10 px-2 py-1.5 text-center font-mono text-[11px] font-medium text-[#64748B] border-b border-r border-[#E2E8F0] bg-[#F1F5F9]">
                          #
                        </th>
                        {Array.from({ length: colCount }, (_, cIdx) => (
                          <th
                            key={cIdx}
                            className="min-w-[130px] px-2 py-1.5 text-center font-mono text-[11px] font-medium text-[#64748B] border-b border-r border-[#E2E8F0]"
                          >
                            {columnIndexToLetter(cIdx)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={colCount + 1}
                            className="p-8 text-center text-xs text-[#64748B]"
                          >
                            Trang tính này đang trống. Bấm <strong>Thêm dòng</strong> để nhập dữ liệu đầu tiên.
                          </td>
                        </tr>
                      ) : (
                        rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={rIdx === 0 ? 'bg-[#F8FAFC]/80 font-medium' : 'hover:bg-[#F8FAFC]/60'}
                          >
                            <td className="px-2 py-1 text-center font-mono text-[11px] text-[#64748B] border-b border-r border-[#E2E8F0] bg-[#F8FAFC]">
                              {rIdx + 1}
                            </td>
                            {Array.from({ length: colCount }, (_, cIdx) => {
                              const k = cellKey(rIdx, cIdx);
                              const isDirty = pendingEdits.has(k);
                              const displayValue = isDirty
                                ? pendingEdits.get(k)!
                                : (row[cIdx] ?? '');
                              return (
                                <td
                                  key={cIdx}
                                  className={`p-0 border-b border-r border-[#E2E8F0] ${
                                    isDirty ? 'bg-[#EFF6FF]' : ''
                                  }`}
                                >
                                  <input
                                    type="text"
                                    value={displayValue}
                                    onChange={(e) => handleCellChange(rIdx, cIdx, e.target.value)}
                                    aria-label={`Ô ${columnIndexToLetter(cIdx)}${rIdx + 1}`}
                                    className={`w-full px-2 py-1.5 text-xs bg-transparent focus:outline-none focus:bg-white focus:ring-1 focus:ring-inset focus:ring-[#1D4ED8] ${
                                      isDirty ? 'text-[#1D4ED8] font-medium' : 'text-[#0F172A]'
                                    }`}
                                  />
                                </td>
                              );
                            })}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Confirmation Modal: Save Cell Edits */}
      {confirmSaveOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Xác nhận cập nhật Google Sheets
                </h3>
                <p className="text-xs text-[#475569] leading-relaxed">
                  Bạn sắp ghi đè <strong>{pendingEdits.size} ô dữ liệu</strong> trên trang tính{' '}
                  <strong>{activeSheetTitle}</strong> của tệp{' '}
                  <strong>{meta?.title}</strong>
                  {pendingEditSummary.length > 0
                    ? ` (${pendingEditSummary.join(', ')}${pendingEdits.size > 6 ? ', ...' : ''})`
                    : ''}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmSaveOpen(false)}
                className="text-[#94A3B8] hover:text-[#475569]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                disabled={savingEdits}
                onClick={() => setConfirmSaveOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingEdits}
                onClick={() => void handleConfirmSaveEdits()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
              >
                {savingEdits && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận lưu</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Append Row */}
      {appendModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmAppendRow}
            className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Thêm dòng mới vào &ldquo;{activeSheetTitle}&rdquo;
                </h3>
                <p className="text-[11.5px] text-[#64748B]">
                  Dữ liệu sẽ được chèn vào dòng trống cuối bảng của tệp {meta?.title}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAppendModalOpen(false)}
                className="text-[#94A3B8] hover:text-[#475569]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
              {appendValues.map((val, idx) => (
                <label key={idx} className="space-y-1 text-xs">
                  <span className="text-[#475569] font-medium block truncate">
                    {columnIndexToLetter(idx)}
                    {headerRow[idx] ? ` · ${headerRow[idx]}` : ''}
                  </span>
                  <input
                    type="text"
                    value={val}
                    onChange={(e) =>
                      setAppendValues((prev) =>
                        prev.map((item, i) => (i === idx ? e.target.value : item))
                      )
                    }
                    className="w-full h-[34px] px-2.5 text-xs bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </label>
              ))}
            </div>
            <div className="px-5 py-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={appendingRow}
                onClick={() => setAppendModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={appendingRow}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 rounded-lg"
              >
                {appendingRow && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận thêm dòng</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Modal: Create / Export Spreadsheet */}
      {createModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmCreateSpreadsheet}
            className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Tạo / Xuất dữ liệu sang Google Sheets
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Tạo một tệp Google Sheets mới trực tiếp trên Google Drive của bạn.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="text-[#94A3B8] hover:text-[#475569]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-[#334155]">Chọn nguồn dữ liệu</span>
              <div className="grid grid-cols-1 gap-1.5">
                {exportOptions.map((opt) => {
                  const active = exportDataset === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => handleSelectExportDataset(opt.key)}
                      className={`px-3 py-2 text-xs rounded-lg border flex items-center justify-between transition-colors ${
                        active
                          ? 'bg-[#F0FDF4] border-[#16A34A] text-[#15803D] font-semibold'
                          : 'bg-white border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className="font-mono text-[11px] opacity-80">{opt.countLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[#334155]">Tên tệp Google Sheets</span>
              <input
                type="text"
                value={newSheetTitle}
                onChange={(e) => setNewSheetTitle(e.target.value)}
                required
                className="w-full h-[36px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
              <button
                type="button"
                disabled={creatingSheet}
                onClick={() => setCreateModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creatingSheet}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 rounded-lg"
              >
                {creatingSheet && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xác nhận tạo</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
