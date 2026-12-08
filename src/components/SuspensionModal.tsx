import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Save, X } from 'lucide-react';
import { CompanyDirectoryEntry, SuspensionRecord } from '../types';
import {
  formatFee,
  formatFeeInput,
  parseFee,
  removeVietnameseTones,
  toIsoDateString,
} from '../utils/formatters';

interface SuspensionModalProps {
  isOpen: boolean;
  editingItem: SuspensionRecord | null;
  companyDirectory: CompanyDirectoryEntry[];
  statusSuggestions: string[];
  onClose: () => void;
  onSave: (entry: SuspensionRecord) => void;
}

export const SuspensionModal: React.FC<SuspensionModalProps> = ({
  isOpen,
  editingItem,
  companyDirectory,
  statusSuggestions,
  onClose,
  onSave,
}) => {
  const [idVal, setIdVal] = useState('');
  const [box, setBox] = useState('');
  const [mst, setMst] = useState('');
  const [tenCty, setTenCty] = useState('');
  const [khach, setKhach] = useState('');
  const [sdt, setSdt] = useState('');
  const [ngay, setNgay] = useState('');
  const [phiStr, setPhiStr] = useState('');
  const [ghichu, setGhichu] = useState('');
  const [trangthai, setTrangthai] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activeSuggestField, setActiveSuggestField] = useState<'mst' | 'ten_cty' | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) return;
    if (editingItem) {
      setIdVal(editingItem.id || '');
      setBox(editingItem.box || '');
      setMst(editingItem.mst || '');
      setTenCty(editingItem.ten_cty || '');
      setKhach(editingItem.khach || '');
      setSdt(editingItem.sdt || '');
      setNgay(toIsoDateString(editingItem.ngay) || editingItem.ngay || '');
      setPhiStr(parseFee(editingItem.phi) > 0 ? formatFee(editingItem.phi) : '');
      setGhichu(editingItem.ghichu || '');
      setTrangthai(editingItem.trangthai || '');
    } else {
      const today = new Date();
      const isoToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(today.getDate()).padStart(2, '0')}`;
      setIdVal('');
      setBox('');
      setMst('');
      setTenCty('');
      setKhach('');
      setSdt('');
      setNgay(isoToday);
      setPhiStr('');
      setGhichu('');
      setTrangthai('Đang tạm ngưng');
    }
    setErrorMsg('');
    setActiveSuggestField(null);
  }, [isOpen, editingItem]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const suggestions = useMemo(() => {
    if (!activeSuggestField) return [];
    const rawQuery = activeSuggestField === 'mst' ? mst : tenCty;
    const query = removeVietnameseTones(rawQuery.trim().toLowerCase());
    if (!query) return companyDirectory.slice(0, 6);

    return companyDirectory
      .filter((item) => {
        const haystack = removeVietnameseTones(
          `${item.mst} ${item.ten_cty} ${item.ten_khach}`.toLowerCase()
        );
        return haystack.includes(query);
      })
      .slice(0, 6);
  }, [activeSuggestField, mst, tenCty, companyDirectory]);

  if (!isOpen) return null;

  const applySuggestion = (item: CompanyDirectoryEntry) => {
    setMst(item.mst);
    setTenCty(item.ten_cty);
    if (item.ten_khach) setKhach(item.ten_khach);
    if (item.sdt) setSdt(item.sdt);
    setActiveSuggestField(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMst = mst.trim();
    const cleanTenCty = tenCty.trim();

    if (!cleanMst || !cleanTenCty) {
      setErrorMsg('Vui lòng nhập đầy đủ Mã Số Thuế và Tên Công Ty.');
      return;
    }

    const numericFee = parseFee(phiStr);
    onSave({
      id: idVal.trim(),
      box: box.trim(),
      mst: cleanMst,
      ten_cty: cleanTenCty,
      khach: khach.trim(),
      sdt: sdt.trim(),
      ngay: ngay.trim(),
      phi: numericFee > 0 ? formatFee(numericFee) : '',
      ghichu: ghichu.trim(),
      trangthai: trangthai.trim(),
    });
  };

  const renderSuggestionDropdown = () => {
    if (!activeSuggestField || suggestions.length === 0) return null;
    return (
      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#CBD5E1] rounded-lg shadow-lg z-30 max-h-56 overflow-y-auto py-1">
        <div className="px-3 py-1.5 text-[11px] font-medium text-[#64748B] border-b border-[#F1F5F9]">
          Gợi ý từ danh bạ 2 phân hệ (chọn để tự điền)
        </div>
        {suggestions.map((item) => (
          <button
            key={item.mst}
            type="button"
            onMouseDown={(ev) => {
              ev.preventDefault();
              applySuggestion(item);
            }}
            className="w-full px-3 py-2 text-left hover:bg-[#EFF6FF] transition-colors flex items-start justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono tabular-nums text-xs font-semibold text-[#1D4ED8]">
                  {item.mst}
                </span>
                <span className="text-xs font-medium text-[#0F172A] truncate">
                  {item.ten_cty}
                </span>
              </div>
              {(item.ten_khach || item.sdt) && (
                <div className="text-[11px] text-[#64748B] mt-0.5 truncate">
                  {[item.ten_khach, item.sdt].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
            <span className="text-[10px] font-medium text-[#64748B] shrink-0 mt-0.5">
              {item.source === 'both'
                ? 'Cả 2 mục'
                : item.source === 'jobs'
                ? 'Công việc'
                : 'Tạm ngưng'}
            </span>
          </button>
        ))}
      </div>
    );
  };

  const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(ngay) || ngay === '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="suspension-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-white border border-[#E2E8F0] rounded-xl shadow-xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-4 h-4 text-[#1D4ED8]" />
            <h3
              id="suspension-modal-title"
              className="text-base font-semibold text-[#0F172A]"
            >
              {editingItem ? 'Cập nhật công ty tạm ngưng' : 'Thêm công ty tạm ngưng mới'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="px-4 py-3 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">ID</label>
              <input
                type="text"
                value={idVal}
                onChange={(e) => setIdVal(e.target.value)}
                placeholder="Mã ID"
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">Box</label>
              <input
                type="text"
                value={box}
                onChange={(e) => setBox(e.target.value)}
                placeholder="Số hộp/Box"
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="md:col-span-6 relative">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Mã Số Thuế <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={mst}
                onChange={(e) => setMst(e.target.value)}
                onFocus={() => setActiveSuggestField('mst')}
                onBlur={() => setTimeout(() => setActiveSuggestField(null), 150)}
                placeholder="Nhập MST để tự gợi ý..."
                autoComplete="off"
                required
                className="w-full px-3 py-2 text-[13px] font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
              {activeSuggestField === 'mst' && renderSuggestionDropdown()}
            </div>

            <div className="md:col-span-12 relative">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Tên Công Ty <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={tenCty}
                onChange={(e) => setTenCty(e.target.value)}
                onFocus={() => setActiveSuggestField('ten_cty')}
                onBlur={() => setTimeout(() => setActiveSuggestField(null), 150)}
                placeholder="Nhập tên công ty..."
                autoComplete="off"
                required
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
              {activeSuggestField === 'ten_cty' && renderSuggestionDropdown()}
            </div>

            <div className="md:col-span-6">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Khách Hàng
              </label>
              <input
                type="text"
                value={khach}
                onChange={(e) => setKhach(e.target.value)}
                placeholder="Tên khách hàng"
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="md:col-span-6">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Số Điện Thoại
              </label>
              <input
                type="text"
                value={sdt}
                onChange={(e) => setSdt(e.target.value)}
                placeholder="Số điện thoại"
                className="w-full px-3 py-2 text-[13px] font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Ngày
              </label>
              <input
                type={isIsoDate ? 'date' : 'text'}
                value={ngay}
                onChange={(e) => setNgay(e.target.value)}
                placeholder="YYYY-MM-DD"
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Phí (VNĐ)
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={phiStr}
                  onChange={(e) => setPhiStr(formatFeeInput(e.target.value))}
                  placeholder="0"
                  className="w-full pl-3 pr-12 py-2 text-[13px] text-right font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#64748B] pointer-events-none">
                  VNĐ
                </span>
              </div>
            </div>

            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Trạng Thái (Tạm Ngưng)
              </label>
              <input
                type="text"
                list="suspension-status-suggestions"
                value={trangthai}
                onChange={(e) => setTrangthai(e.target.value)}
                placeholder="VD: Đang tạm ngưng..."
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
              <datalist id="suspension-status-suggestions">
                {Array.from(
                  new Set([
                    'Đang tạm ngưng',
                    'Sắp hết hạn tạm ngưng',
                    'Đã hoạt động lại',
                    'Đang làm thủ tục giải thể',
                    ...statusSuggestions,
                  ])
                ).map((st) => (
                  <option key={st} value={st} />
                ))}
              </datalist>
            </div>

            <div className="md:col-span-12">
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                Ghi Chú
              </label>
              <textarea
                rows={2}
                value={ghichu}
                onChange={(e) => setGhichu(e.target.value)}
                placeholder="Ghi chú thêm về hồ sơ tạm ngưng..."
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-[#E2E8F0] flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#334155] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC] rounded-lg transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              Lưu & Đồng bộ Cloud
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
