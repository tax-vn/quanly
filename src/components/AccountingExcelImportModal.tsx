import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { ExcelImportParseResult } from '../utils/accountingHelpers';
import { formatDateDisplay, formatFee } from '../utils/formatters';

interface AccountingExcelImportModalProps {
  isOpen: boolean;
  parseResult: ExcelImportParseResult | null;
  onClose: () => void;
  onConfirmImport: (
    result: ExcelImportParseResult,
    webMergeMode: 'merge' | 'replace'
  ) => Promise<void>;
}

export const AccountingExcelImportModal: React.FC<AccountingExcelImportModalProps> = ({
  isOpen,
  parseResult,
  onClose,
  onConfirmImport,
}) => {
  const [webMergeMode, setWebMergeMode] = useState<'merge' | 'replace'>('merge');
  const [isImporting, setIsImporting] = useState(false);

  if (!isOpen || !parseResult) return null;

  const handleConfirm = async () => {
    if (parseResult.clients.length === 0) return;
    setIsImporting(true);
    try {
      await onConfirmImport(parseResult, webMergeMode);
      onClose();
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
      <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#0F172A] truncate">
                Xem trước Nhập Excel Khách hàng & Tài khoản
              </h2>
              <p className="text-xs text-[#64748B] truncate">
                Tệp: {parseResult.filename}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="px-5 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-2 sm:grid-cols-5 gap-3 shrink-0">
          <div>
            <div className="text-[11px] text-[#64748B]">Thêm mới MST</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[#16A34A]">
              {parseResult.newCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#64748B]">Cập nhật MST đã có</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[#1D4ED8]">
              {parseResult.updateCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#64748B]">Có Mã số Token</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
              {parseResult.totalWithTokenCode}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#64748B]">Tài khoản web</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
              {parseResult.totalWebAccounts}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#64748B]">DN có hạn Token</div>
            <div className="text-lg font-bold font-mono tabular-nums text-[#B45309]">
              {parseResult.totalTokensWithExpiry}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {parseResult.duplicateTokenCodes.length > 0 && (
            <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Phát hiện {parseResult.duplicateTokenCodes.length} Mã số Token trùng nhau giữa nhiều MST:
                </span>
              </div>
              <div className="text-[11px] text-[#92400E] font-mono">
                {parseResult.duplicateTokenCodes.slice(0, 12).join(', ')}
                {parseResult.duplicateTokenCodes.length > 12
                  ? ` (+${parseResult.duplicateTokenCodes.length - 12} mã khác)`
                  : ''}
              </div>
              <div className="text-[11px] text-[#92400E]">
                Bạn vẫn có thể nhập và chỉnh sửa lại sau, nhưng nên kiểm tra để tránh dán trùng tem vật lý lên USB.
              </div>
            </div>
          )}

          {parseResult.warnings.length > 0 && (
            <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-lg space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Có {parseResult.skippedRows} dòng bỏ qua do thiếu MST:
                </span>
              </div>
              <ul className="text-[11px] text-[#92400E] list-disc pl-5 space-y-0.5">
                {parseResult.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Merge mode selector */}
          {parseResult.updateCount > 0 && (
            <div className="p-3.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-2">
              <div className="text-xs font-semibold text-[#0F172A]">
                Chế độ xử lý tài khoản web cho {parseResult.updateCount} doanh nghiệp đã tồn tại:
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#334155]">
                  <input
                    type="radio"
                    name="webMergeMode"
                    checked={webMergeMode === 'merge'}
                    onChange={() => setWebMergeMode('merge')}
                    className="accent-[#1D4ED8]"
                  />
                  <span>
                    <strong>Gộp & cập nhật theo tên cổng</strong> (giữ lại tài khoản cũ không có trong file)
                  </span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#334155]">
                  <input
                    type="radio"
                    name="webMergeMode"
                    checked={webMergeMode === 'replace'}
                    onChange={() => setWebMergeMode('replace')}
                    className="accent-[#1D4ED8]"
                  />
                  <span>
                    <strong>Thay thế</strong> danh sách tài khoản web bằng đúng dữ liệu trong file
                  </span>
                </label>
              </div>
            </div>
          )}

          {parseResult.clients.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-[#CBD5E1] rounded-lg">
              <p className="text-sm font-medium text-[#0F172A]">
                Không đọc được dòng dữ liệu hợp lệ nào có cột MST
              </p>
              <p className="text-xs text-[#64748B] mt-1">
                Vui lòng tải file Excel mẫu (2 sheet Khach_Hang & Tai_Khoan_Web) hoặc đảm bảo file có cột tiêu đề &ldquo;MST&rdquo;.
              </p>
            </div>
          ) : (
            <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
              <div className="overflow-x-auto max-h-[340px]">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#64748B] uppercase">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap">Hành động</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">MST</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Mã & Nơi cất Token</th>
                      <th className="py-2.5 px-3">Doanh nghiệp</th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-right">Phí / Kỳ</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Hạn Token</th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-right">TK Web</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] text-xs">
                    {parseResult.clients.slice(0, 100).map((c) => {
                      const normCode = c.token_code.trim().toUpperCase();
                      const isDupCode =
                        Boolean(normCode) && parseResult.duplicateTokenCodes.includes(normCode);
                      return (
                        <tr key={c.normalizedMst} className="hover:bg-[#F8FAFC]">
                          <td className="py-2.5 px-3 whitespace-nowrap font-semibold">
                            {c.isExisting ? (
                              <span className="text-[#1D4ED8]">Cập nhật</span>
                            ) : (
                              <span className="text-[#16A34A]">Thêm mới</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-[#0F172A] whitespace-nowrap">
                            {c.mst}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {c.token_code ? (
                              <span
                                className={`inline-block font-mono font-semibold px-1.5 py-0.5 rounded border text-[11px] ${
                                  isDupCode
                                    ? 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                                    : 'bg-[#F8FAFC] text-[#0F172A] border-[#CBD5E1]'
                                }`}
                                title={isDupCode ? 'Mã số Token này đang trùng với MST khác' : undefined}
                              >
                                {c.token_code}
                              </span>
                            ) : (
                              <span className="text-[#94A3B8]">—</span>
                            )}
                            {c.token_noi_giu && (
                              <div className="text-[11px] text-[#64748B] truncate max-w-[160px] mt-0.5">
                                {c.token_noi_giu}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 max-w-[260px]">
                            <div className="font-medium text-[#0F172A] truncate">
                              {c.ten_cty}
                            </div>
                            {(c.ten_khach || c.sdt || c.nhan_vien) && (
                              <div className="text-[11px] text-[#64748B] truncate">
                                {[c.ten_khach, c.sdt, c.nhan_vien ? `NV: ${c.nhan_vien}` : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {c.phi_dich_vu > 0 ? `${formatFee(c.phi_dich_vu)} đ` : '—'}
                          <span className="text-[11px] text-[#64748B] font-sans ml-1">
                            /{c.chu_ky_phi}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-mono tabular-nums text-[#334155]">
                          {c.token_ngay_het_han ? (
                            <div>
                              <div>{formatDateDisplay(c.token_ngay_het_han)}</div>
                              {c.token_nha_cung_cap && (
                                <div className="text-[11px] font-sans text-[#64748B]">
                                  {c.token_nha_cung_cap}
                                </div>
                              )}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                            {c.web_accounts.length} cổng
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {parseResult.clients.length > 100 && (
                <div className="px-3 py-2 bg-[#F8FAFC] border-t border-[#E2E8F0] text-[11px] text-[#64748B]">
                  Hiển thị 100 / {parseResult.clients.length} doanh nghiệp. Toàn bộ sẽ được nhập khi bạn xác nhận.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1.5 text-xs text-[#15803D]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Tự động đồng bộ lên đám mây theo từng MST không trùng lặp.</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={isImporting || parseResult.clients.length === 0}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {isImporting
                  ? 'Đang nhập dữ liệu...'
                  : `Xác nhận nhập ${parseResult.clients.length} doanh nghiệp`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
