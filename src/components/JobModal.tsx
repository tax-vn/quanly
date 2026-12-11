import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Building2,
  Cloud,
  Copy,
  ExternalLink,
  Link as LinkIcon,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  CompanyDirectoryEntry,
  JOB_PROGRESS_OPTIONS,
  JobLinkItem,
  JobProgress,
  JobRecord,
} from '../types';
import {
  formatFee,
  formatFeeInput,
  getEffectiveProgress,
  getJobLinks,
  isDebtProgress,
  isSafeHttpUrl,
  parseFee,
  removeVietnameseTones,
  toIsoDateString,
} from '../utils/formatters';
import { DrivePickerModal } from './DrivePickerModal';

const MAX_JOB_LINKS = 10;

interface JobModalProps {
  isOpen: boolean;
  editingJob: JobRecord | null;
  duplicatingJob?: JobRecord | null;
  companyDirectory: CompanyDirectoryEntry[];
  staffSuggestions: string[];
  profileTypeSuggestions: string[];
  driveAccessToken: string | null;
  driveAccountEmail?: string | null;
  isConnectingDrive: boolean;
  onConnectDrive: () => Promise<void>;
  onDisconnectDrive: () => Promise<void>;
  onDriveTokenExpired: () => void;
  onClose: () => void;
  onSave: (entry: JobRecord) => void;
}

export const JobModal: React.FC<JobModalProps> = ({
  isOpen,
  editingJob,
  duplicatingJob = null,
  companyDirectory,
  staffSuggestions,
  profileTypeSuggestions,
  driveAccessToken,
  driveAccountEmail,
  isConnectingDrive,
  onConnectDrive,
  onDisconnectDrive,
  onDriveTokenExpired,
  onClose,
  onSave,
}) => {
  const [mst, setMst] = useState('');
  const [tenCty, setTenCty] = useState('');
  const [tenKhach, setTenKhach] = useState('');
  const [fone, setFone] = useState('');
  const [nhanVien, setNhanVien] = useState('');
  const [loaiHs, setLoaiHs] = useState('');
  const [phiStr, setPhiStr] = useState('');
  const [ngayNhan, setNgayNhan] = useState('');
  const [ngayKt, setNgayKt] = useState('');
  const [tienDo, setTienDo] = useState<JobProgress>('Đang xử lý');
  const [daThuStr, setDaThuStr] = useState('');
  const [ngayThu, setNgayThu] = useState('');
  const [ghiChuNo, setGhiChuNo] = useState('');
  const [noiDung, setNoiDung] = useState('');
  const [linksHs, setLinksHs] = useState<JobLinkItem[]>([{ label: '', url: '' }]);
  const [ghiChu, setGhiChu] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activeSuggestField, setActiveSuggestField] = useState<'mst' | 'ten_cty' | null>(
    null
  );
  const [drivePickerTarget, setDrivePickerTarget] = useState<number | 'append' | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) return;
    const sourceJob = editingJob || duplicatingJob || null;
    if (sourceJob) {
      setMst(sourceJob.mst || '');
      setTenCty(sourceJob.ten_cty || '');
      setTenKhach(sourceJob.ten_khach || '');
      setFone(sourceJob.fone || '');
      setNhanVien(sourceJob.nhan_vien || '');
      setLoaiHs(sourceJob.loai_hs || '');
      setPhiStr(parseFee(sourceJob.phi) > 0 ? formatFee(sourceJob.phi) : '');
      setNgayNhan(toIsoDateString(sourceJob.ngay_nhan) || sourceJob.ngay_nhan || '');
      setNgayKt(toIsoDateString(sourceJob.ngay_kt) || sourceJob.ngay_kt || '');
      setTienDo(getEffectiveProgress(sourceJob));
      if (editingJob) {
        setDaThuStr(parseFee(editingJob.da_thu) > 0 ? formatFee(editingJob.da_thu) : '');
        setNgayThu(toIsoDateString(editingJob.ngay_thu) || editingJob.ngay_thu || '');
      } else {
        setDaThuStr('');
        setNgayThu('');
      }
      setGhiChuNo(sourceJob.ghi_chu_no || '');
      setNoiDung(sourceJob.noi_dung || '');
      const existingLinks = getJobLinks(sourceJob).map((item) => ({
        label: item.label,
        url: item.url,
      }));
      setLinksHs(existingLinks.length > 0 ? existingLinks : [{ label: '', url: '' }]);
      setGhiChu(sourceJob.ghi_chu || '');
    } else {
      const today = new Date();
      const isoToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(
        2,
        '0'
      )}-${String(today.getDate()).padStart(2, '0')}`;
      setMst('');
      setTenCty('');
      setTenKhach('');
      setFone('');
      setNhanVien('');
      setLoaiHs('');
      setPhiStr('');
      setNgayNhan(isoToday);
      setNgayKt('');
      setTienDo('Đang xử lý');
      setDaThuStr('');
      setNgayThu('');
      setGhiChuNo('');
      setNoiDung('');
      setLinksHs([{ label: '', url: '' }]);
      setGhiChu('');
    }
    setErrorMsg('');
    setActiveSuggestField(null);
    setDrivePickerTarget(null);
  }, [isOpen, editingJob, duplicatingJob]);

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
    if (item.ten_khach) setTenKhach(item.ten_khach);
    if (item.sdt) setFone(item.sdt);
    setActiveSuggestField(null);
  };

  const updateLinkRow = (idx: number, field: 'label' | 'url', value: string) => {
    setLinksHs((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item))
    );
  };

  const handleAddLinkRow = () => {
    setLinksHs((prev) => {
      if (prev.length >= MAX_JOB_LINKS) return prev;
      return [...prev, { label: '', url: '' }];
    });
  };

  const handleRemoveLinkRow = (idx: number) => {
    setLinksHs((prev) => {
      if (prev.length <= 1) return [{ label: '', url: '' }];
      return prev.filter((_, i) => i !== idx);
    });
  };

  const handleDriveLinkSelected = (url: string, name: string) => {
    const cleanUrl = url.trim();
    const cleanName = name.trim().slice(0, 160);
    setLinksHs((prev) => {
      if (typeof drivePickerTarget === 'number' && prev[drivePickerTarget]) {
        return prev.map((item, idx) =>
          idx === drivePickerTarget
            ? {
                label: item.label.trim() ? item.label : cleanName,
                url: cleanUrl,
              }
            : item
        );
      }
      const emptyIdx = prev.findIndex((item) => !item.url.trim());
      if (emptyIdx !== -1) {
        return prev.map((item, idx) =>
          idx === emptyIdx
            ? {
                label: item.label.trim() ? item.label : cleanName,
                url: cleanUrl,
              }
            : item
        );
      }
      if (prev.length >= MAX_JOB_LINKS) return prev;
      return [...prev, { label: cleanName, url: cleanUrl }];
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMst = mst.trim();
    const cleanTenCty = tenCty.trim();

    if (!cleanMst || !cleanTenCty) {
      setErrorMsg('Vui lòng nhập đầy đủ Mã Số Thuế và Tên Công Ty.');
      return;
    }

    const cleanedLinks: JobLinkItem[] = [];
    const seenUrls = new Set<string>();

    for (let i = 0; i < linksHs.length; i++) {
      const cleanLabel = linksHs[i].label.trim().slice(0, 160);
      const cleanUrl = linksHs[i].url.trim();
      if (!cleanUrl && !cleanLabel) continue;
      if (!cleanUrl && cleanLabel) {
        setErrorMsg(
          `Link tải hồ sơ dòng ${i + 1}: Vui lòng dán đường dẫn URL hoặc xóa dòng trống.`
        );
        return;
      }
      try {
        const parsed = new URL(cleanUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          setErrorMsg(
            `Link tải hồ sơ dòng ${i + 1} phải bắt đầu bằng http:// hoặc https://`
          );
          return;
        }
      } catch {
        setErrorMsg(
          `Link tải hồ sơ dòng ${i + 1} không đúng định dạng URL hợp lệ.`
        );
        return;
      }
      if (!seenUrls.has(cleanUrl) && cleanedLinks.length < MAX_JOB_LINKS) {
        seenUrls.add(cleanUrl);
        cleanedLinks.push({ label: cleanLabel, url: cleanUrl });
      }
    }

    onSave({
      mst: cleanMst,
      ten_cty: cleanTenCty,
      ten_khach: tenKhach.trim(),
      fone: fone.trim(),
      nhan_vien: nhanVien.trim(),
      loai_hs: loaiHs.trim(),
      phi: parseFee(phiStr),
      ngay_nhan: ngayNhan,
      ngay_kt: ngayKt,
      noi_dung: noiDung.trim(),
      link_hs: cleanedLinks[0]?.url || '',
      links_hs: cleanedLinks,
      ghi_chu: ghiChu.trim(),
      tien_do: tienDo,
      da_thu: parseFee(daThuStr),
      ngay_thu: ngayThu,
      ghi_chu_no: ghiChuNo.trim(),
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="job-modal-title"
    >
      <div className="w-full max-w-3xl max-h-[90vh] bg-white border border-[#E2E8F0] rounded-xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            {duplicatingJob && !editingJob ? (
              <Copy className="w-4 h-4 text-[#1D4ED8]" />
            ) : (
              <Building2 className="w-4 h-4 text-[#1D4ED8]" />
            )}
            <h3 id="job-modal-title" className="text-base font-semibold text-[#0F172A]">
              {editingJob
                ? 'Cập nhật hồ sơ công việc'
                : duplicatingJob
                ? 'Nhân bản hồ sơ công việc'
                : 'Thêm hồ sơ công việc mới'}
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          {duplicatingJob && !editingJob && (
            <div className="px-4 py-3 text-xs text-[#1E40AF] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg flex items-start gap-2.5">
              <Copy className="w-4 h-4 shrink-0 mt-0.5 text-[#1D4ED8]" />
              <span>
                Đang nhân bản từ hồ sơ của{' '}
                <strong className="font-semibold">{duplicatingJob.ten_cty}</strong> (MST:{' '}
                <span className="font-mono">{duplicatingJob.mst}</span>). Sửa lại các nội dung
                cần thay đổi rồi bấm <strong>Lưu hồ sơ</strong> để tạo dòng mới.
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="px-4 py-3 text-xs font-medium text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg">
              {errorMsg}
            </div>
          )}

          {/* Section 1: Customer info */}
          <div className="space-y-4">
            <div className="pb-2 border-b border-[#E2E8F0] flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[#334155]">
                Thông tin doanh nghiệp & khách hàng
              </h4>
              {companyDirectory.length > 0 && (
                <span className="text-[11px] text-[#64748B]">
                  Gõ MST hoặc Tên công ty để tự động điền
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-4 relative">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Mã Số Thuế <span className="text-[#DC2626]">*</span>
                </label>
                <input
                  type="text"
                  value={mst}
                  onChange={(e) => setMst(e.target.value)}
                  onFocus={() => setActiveSuggestField('mst')}
                  onBlur={() => setTimeout(() => setActiveSuggestField(null), 150)}
                  placeholder="Nhập MST..."
                  autoComplete="off"
                  required
                  className="w-full px-3 py-2 text-[13px] font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
                {activeSuggestField === 'mst' && renderSuggestionDropdown()}
              </div>

              <div className="md:col-span-8 relative">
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
                  Tên Khách Hàng / Người liên hệ
                </label>
                <input
                  type="text"
                  value={tenKhach}
                  onChange={(e) => setTenKhach(e.target.value)}
                  placeholder="Người đại diện hoặc liên hệ"
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
              </div>

              <div className="md:col-span-6">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Số Điện Thoại
                </label>
                <input
                  type="text"
                  value={fone}
                  onChange={(e) => setFone(e.target.value)}
                  placeholder="Số điện thoại liên hệ"
                  className="w-full px-3 py-2 text-[13px] font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Job details */}
          <div className="space-y-4">
            <div className="pb-2 border-b border-[#E2E8F0]">
              <h4 className="text-xs font-semibold text-[#334155]">
                Thông tin công việc & tiến độ
              </h4>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Nhân Viên Thực Hiện
                </label>
                <input
                  type="text"
                  list="staff-suggestions-list"
                  value={nhanVien}
                  onChange={(e) => setNhanVien(e.target.value)}
                  placeholder="Tên nhân viên"
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
                <datalist id="staff-suggestions-list">
                  {staffSuggestions.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Loại Hồ Sơ
                </label>
                <input
                  type="text"
                  list="profile-type-suggestions-list"
                  value={loaiHs}
                  onChange={(e) => setLoaiHs(e.target.value)}
                  placeholder="VD: Báo cáo thuế, Thay đổi GPKD..."
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
                <datalist id="profile-type-suggestions-list">
                  {profileTypeSuggestions.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Số Tiền Phí (VNĐ)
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
                  Tiến Độ
                </label>
                <select
                  value={tienDo}
                  onChange={(e) => setTienDo(e.target.value as JobProgress)}
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                >
                  {JOB_PROGRESS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Ngày Nhận
                </label>
                <input
                  type="date"
                  value={ngayNhan}
                  onChange={(e) => setNgayNhan(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Ngày Kết Thúc / Trả KQ
                </label>
                <input
                  type="date"
                  value={ngayKt}
                  onChange={(e) => setNgayKt(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
              </div>

              {(isDebtProgress(tienDo) || parseFee(daThuStr) > 0 || ghiChuNo.trim()) && (
                <div className="md:col-span-12 p-4 bg-[#FFF1F2]/70 border border-[#FECDD3] rounded-lg space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#BE123C]">
                        <Banknote className="w-4 h-4 shrink-0" />
                        <span>Thông tin theo dõi công nợ & thu tiền</span>
                      </div>
                      <p className="text-[11px] text-[#64748B] mt-0.5">
                        Tiến độ &ldquo;Đã trả KQ&rdquo; và &ldquo;Ghi công nợ&rdquo; vẫn tính phí chưa thu vào công nợ cho đến khi chuyển sang &ldquo;Hoàn thành&rdquo;.
                      </p>
                    </div>
                    <div className="text-xs font-medium text-[#475569]">
                      Còn nợ:{' '}
                      <strong className="font-mono tabular-nums text-[#DC2626]">
                        {tienDo === 'Hoàn thành'
                          ? '0 VNĐ (Đã thu đủ)'
                          : `${formatFee(Math.max(0, parseFee(phiStr) - parseFee(daThuStr)))} VNĐ`}
                      </strong>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Số tiền đã thu trước (VNĐ)
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          value={daThuStr}
                          onChange={(e) => setDaThuStr(formatFeeInput(e.target.value))}
                          placeholder="0"
                          className="w-full pl-3 pr-11 py-1.5 text-xs text-right font-mono tabular-nums bg-white border border-[#FECDD3] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#BE123C] focus:ring-2 focus:ring-[#BE123C]/15"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[#64748B] pointer-events-none">
                          VNĐ
                        </span>
                      </div>
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Ngày thu gần nhất
                      </label>
                      <input
                        type="date"
                        value={ngayThu}
                        onChange={(e) => setNgayThu(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#FECDD3] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#BE123C] focus:ring-2 focus:ring-[#BE123C]/15"
                      />
                    </div>
                    <div className="md:col-span-5">
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Ghi chú công nợ / Lịch hẹn trả
                      </label>
                      <input
                        type="text"
                        value={ghiChuNo}
                        onChange={(e) => setGhiChuNo(e.target.value)}
                        placeholder="VD: Hẹn cuối tháng chuyển khoản..."
                        maxLength={500}
                        className="w-full px-3 py-1.5 text-xs bg-white border border-[#FECDD3] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#BE123C] focus:ring-2 focus:ring-[#BE123C]/15"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="md:col-span-12">
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Nội Dung Công Việc
                </label>
                <textarea
                  rows={2}
                  value={noiDung}
                  onChange={(e) => setNoiDung(e.target.value)}
                  placeholder="Mô tả chi tiết nội dung công việc cần thực hiện..."
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
              </div>
            </div>
          </div>

          {/* Section 3: Extras */}
          <div className="space-y-4">
            <div className="pb-2 border-b border-[#E2E8F0]">
              <h4 className="text-xs font-semibold text-[#334155]">Bổ sung & lưu trữ</h4>
            </div>

            <div className="space-y-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <label className="block text-xs font-medium text-[#334155]">
                    Link Tải Hồ Sơ{' '}
                    <span className="text-[11px] font-normal text-[#64748B]">
                      ({linksHs.filter((l) => l.url.trim()).length}/{MAX_JOB_LINKS} link)
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDrivePickerTarget('append')}
                      disabled={
                        linksHs.length >= MAX_JOB_LINKS &&
                        linksHs.every((item) => item.url.trim() !== '')
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-md transition-colors disabled:opacity-50"
                    >
                      <Cloud className="w-3 h-3" />
                      <span>Chọn từ Google Drive</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAddLinkRow}
                      disabled={linksHs.length >= MAX_JOB_LINKS}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#334155] bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] rounded-md transition-colors disabled:opacity-50"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Thêm link</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {linksHs.map((item, idx) => {
                    const validUrl = isSafeHttpUrl(item.url.trim());
                    return (
                      <div
                        key={idx}
                        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
                      >
                        <input
                          type="text"
                          value={item.label}
                          onChange={(e) => updateLinkRow(idx, 'label', e.target.value)}
                          placeholder={`Tên tài liệu ${idx + 1} (tùy chọn)`}
                          maxLength={160}
                          className="w-full sm:w-48 px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                        />
                        <div className="relative flex-1 min-w-0">
                          <LinkIcon className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="url"
                            value={item.url}
                            onChange={(e) => updateLinkRow(idx, 'url', e.target.value)}
                            placeholder="https://drive.google.com/..."
                            maxLength={1000}
                            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setDrivePickerTarget(idx)}
                            title="Chọn tệp/thư mục từ Google Drive"
                            aria-label={`Chọn Google Drive cho link ${idx + 1}`}
                            className="p-1.5 text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                          >
                            <Cloud className="w-3.5 h-3.5" />
                          </button>
                          {validUrl && (
                            <a
                              href={item.url.trim()}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Mở liên kết trong tab mới"
                              aria-label={`Mở link ${idx + 1}`}
                              className="p-1.5 text-[#475569] hover:text-[#1D4ED8] hover:bg-[#EFF6FF] rounded-md transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveLinkRow(idx)}
                            title={linksHs.length > 1 ? 'Xóa dòng link này' : 'Xóa nội dung link'}
                            aria-label={`Xóa link ${idx + 1}`}
                            disabled={
                              linksHs.length === 1 && !item.url.trim() && !item.label.trim()
                            }
                            className="p-1.5 text-[#475569] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1.5">
                  Ghi Chú
                </label>
                <input
                  type="text"
                  value={ghiChu}
                  onChange={(e) => setGhiChu(e.target.value)}
                  placeholder="Ghi chú thêm..."
                  className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
              </div>
            </div>
          </div>

          {/* Footer inside form so Enter submits properly */}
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
              {duplicatingJob && !editingJob ? 'Lưu dòng nhân bản' : 'Lưu hồ sơ'}
            </button>
          </div>
        </form>
      </div>

      <DrivePickerModal
        isOpen={drivePickerTarget !== null}
        accessToken={driveAccessToken}
        driveAccountEmail={driveAccountEmail}
        isConnecting={isConnectingDrive}
        initialQuery={mst.trim()}
        onConnectDrive={onConnectDrive}
        onDisconnectDrive={onDisconnectDrive}
        onTokenExpired={onDriveTokenExpired}
        onSelectLink={handleDriveLinkSelected}
        onClose={() => setDrivePickerTarget(null)}
      />
    </div>
  );
};
