import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  Cloud,
  ExternalLink,
  Eye,
  EyeOff,
  FileX2,
  Globe,
  KeyRound,
  Link2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCOUNTING_CLIENT_STATUS_OPTIONS,
  ACCOUNTING_WEB_GROUP_OPTIONS,
  AccountingClient,
  AccountingClientStatus,
  AccountingFilingCycle,
  AccountingWebAccount,
  AccountingWebAccountGroup,
  CompanyDirectoryEntry,
  JobRecord,
  TOKEN_HOLDER_OPTIONS,
  TokenHolderType,
} from '../types';
import {
  addYearsToIsoDate,
  createWebAccountId,
  DEFAULT_WEB_PORTAL_PRESETS,
  normalizeMst,
  TOKEN_PROVIDER_SUGGESTIONS,
} from '../utils/accountingHelpers';
import {
  formatFee,
  getTodayIsoDate,
  isSafeHttpUrl,
  parseFee,
  removeVietnameseTones,
} from '../utils/formatters';
import {
  addDaysLocal,
  buildLinkedDissolutionMap,
  buildLinkedSuspensionMap,
  closureOutcomeToClientStatus,
  dateToIso,
} from '../utils/taxSuspensionTracker';
import { DrivePickerModal } from './DrivePickerModal';

interface AccountingClientModalProps {
  isOpen: boolean;
  editingClient: AccountingClient | null;
  prefillDraft?: Partial<AccountingClient> | null;
  initialTab?: 'general' | 'token' | 'accounts';
  companyDirectory: CompanyDirectoryEntry[];
  jobs?: JobRecord[];
  staffSuggestions: string[];
  tokenLocationSuggestions?: string[];
  driveAccessToken?: string | null;
  driveAccountEmail?: string | null;
  isConnectingDrive?: boolean;
  onConnectDrive?: () => Promise<void>;
  onDisconnectDrive?: () => Promise<void>;
  onDriveTokenExpired?: () => void;
  onClose: () => void;
  onSave: (entry: AccountingClient) => Promise<void> | void;
}

function emptyClient(): AccountingClient {
  return {
    mst: '',
    ten_cty: '',
    ten_khach: '',
    sdt: '',
    email: '',
    dia_chi: '',
    nhan_vien: '',
    trang_thai: 'Đang phục vụ',
    ngay_bat_dau: '',
    tam_ngung_tu: '',
    tam_ngung_den: '',
    ngay_hoat_dong_lai: '',
    ngay_giai_the: '',
    ly_do_ngung: '',
    ky_ke_khai: 'Quý',
    chu_ky_phi: 'Quý',
    phi_dich_vu: 0,
    custom_tax_types: [],
    ghi_chu: '',
    drive_link: '',
    token_code: '',
    token_nha_cung_cap: '',
    token_serial: '',
    token_pin: '',
    token_ngay_cap: '',
    token_ngay_het_han: '',
    token_noi_giu: 'Văn phòng giữ',
    token_ghi_chu: '',
    web_accounts: [],
  };
}

export const AccountingClientModal: React.FC<AccountingClientModalProps> = ({
  isOpen,
  editingClient,
  prefillDraft = null,
  initialTab = 'general',
  companyDirectory,
  jobs = [],
  staffSuggestions,
  tokenLocationSuggestions = TOKEN_HOLDER_OPTIONS,
  driveAccessToken = null,
  driveAccountEmail = null,
  isConnectingDrive = false,
  onConnectDrive,
  onDisconnectDrive,
  onDriveTokenExpired,
  onClose,
  onSave,
}) => {
  const [form, setForm] = useState<AccountingClient>(emptyClient);
  const [feeInput, setFeeInput] = useState('');
  const [activeTab, setActiveTab] = useState<'general' | 'token' | 'accounts'>('general');
  const [showTokenPin, setShowTokenPin] = useState(false);
  const [visibleAccSecrets, setVisibleAccSecrets] = useState<Record<string, boolean>>({});
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setShowTokenPin(false);
    setVisibleAccSecrets({});
    setShowSuggestions(false);
    setDrivePickerOpen(false);
    setErrorMsg(null);
    if (editingClient) {
      setForm({
        ...emptyClient(),
        ...editingClient,
        tam_ngung_tu: editingClient.tam_ngung_tu || '',
        tam_ngung_den: editingClient.tam_ngung_den || '',
        ngay_hoat_dong_lai: editingClient.ngay_hoat_dong_lai || '',
        ngay_giai_the: editingClient.ngay_giai_the || '',
        ly_do_ngung: editingClient.ly_do_ngung || '',
        drive_link: editingClient.drive_link || '',
        web_accounts: (editingClient.web_accounts || []).map((a) => ({ ...a })),
        custom_tax_types: [...(editingClient.custom_tax_types || [])],
      });
      setFeeInput(editingClient.phi_dich_vu ? formatFee(editingClient.phi_dich_vu) : '');
    } else if (prefillDraft) {
      const merged: AccountingClient = {
        ...emptyClient(),
        ...prefillDraft,
        tam_ngung_tu: prefillDraft.tam_ngung_tu || '',
        tam_ngung_den: prefillDraft.tam_ngung_den || '',
        ngay_hoat_dong_lai: prefillDraft.ngay_hoat_dong_lai || '',
        ngay_giai_the: prefillDraft.ngay_giai_the || '',
        ly_do_ngung: prefillDraft.ly_do_ngung || '',
        drive_link: prefillDraft.drive_link || '',
        web_accounts: (prefillDraft.web_accounts || []).map((a) => ({ ...a })),
        custom_tax_types: [...(prefillDraft.custom_tax_types || [])],
      };
      setForm(merged);
      setFeeInput(merged.phi_dich_vu ? formatFee(merged.phi_dich_vu) : '');
    } else {
      setForm(emptyClient());
      setFeeInput('');
    }
  }, [isOpen, editingClient, prefillDraft, initialTab]);

  const linkedSuspensionMap = useMemo(
    () => (jobs.length > 0 ? buildLinkedSuspensionMap(jobs) : new Map()),
    [jobs]
  );

  const linkedSuspension = useMemo(() => {
    const nm = normalizeMst(form.mst);
    if (!nm) return null;
    return linkedSuspensionMap.get(nm) || null;
  }, [linkedSuspensionMap, form.mst]);

  const linkedDissolutionMap = useMemo(
    () => (jobs.length > 0 ? buildLinkedDissolutionMap(jobs) : new Map()),
    [jobs]
  );

  const linkedDissolution = useMemo(() => {
    const nm = normalizeMst(form.mst);
    if (!nm) return null;
    return linkedDissolutionMap.get(nm) || null;
  }, [linkedDissolutionMap, form.mst]);

  const mstSuggestions = useMemo(() => {
    const q = removeVietnameseTones(form.mst.trim().toLowerCase());
    if (!q || q.length < 2) return [];
    return companyDirectory
      .filter((entry) => {
        const hay = removeVietnameseTones(`${entry.mst} ${entry.ten_cty}`.toLowerCase());
        return hay.includes(q);
      })
      .slice(0, 6);
  }, [companyDirectory, form.mst]);

  if (!isOpen) return null;

  const handleSelectDirectory = (entry: CompanyDirectoryEntry) => {
    setForm((prev) => ({
      ...prev,
      mst: entry.mst,
      ten_cty: entry.ten_cty || prev.ten_cty,
      ten_khach: entry.ten_khach || prev.ten_khach,
      sdt: entry.sdt || prev.sdt,
    }));
    setShowSuggestions(false);
  };

  const handleAddAccount = (preset?: {
    nhom: AccountingWebAccountGroup;
    ten_trang: string;
    url: string;
  }) => {
    if (form.web_accounts.length >= 20) return;
    const newAcc: AccountingWebAccount = {
      id: createWebAccountId(),
      nhom: preset?.nhom || 'Thuế điện tử',
      ten_trang: preset?.ten_trang || '',
      url: preset?.url || '',
      ten_dang_nhap: form.mst.trim() || '',
      mat_khau: '',
      ma_pin: '',
      ghi_chu: '',
    };
    setForm((prev) => ({
      ...prev,
      web_accounts: [...prev.web_accounts, newAcc],
    }));
  };

  const handleUpdateAccount = (
    id: string,
    field: keyof AccountingWebAccount,
    value: string
  ) => {
    setForm((prev) => ({
      ...prev,
      web_accounts: prev.web_accounts.map((acc) =>
        acc.id === id ? { ...acc, [field]: value } : acc
      ),
    }));
  };

  const handleRemoveAccount = (id: string) => {
    setForm((prev) => ({
      ...prev,
      web_accounts: prev.web_accounts.filter((acc) => acc.id !== id),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.mst.trim()) {
      setErrorMsg('Vui lòng nhập Mã số thuế (MST).');
      setActiveTab('general');
      return;
    }
    if (!form.ten_cty.trim()) {
      setErrorMsg('Vui lòng nhập Tên doanh nghiệp.');
      setActiveTab('general');
      return;
    }

    setErrorMsg(null);
    setIsSaving(true);
    try {
      await onSave({
        ...form,
        mst: form.mst.trim(),
        ten_cty: form.ten_cty.trim(),
        phi_dich_vu: parseFee(feeInput),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45">
      <div className="bg-white border border-[#E2E8F0] rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              {editingClient ? 'Chỉnh sửa Khách hàng Kế toán' : 'Thêm Khách hàng Kế toán'}
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Lưu hồ sơ doanh nghiệp, thời hạn Chữ ký số (Token) và kho tài khoản trang web.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="px-5 pt-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center gap-1 shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('general')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'general'
                ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white rounded-t-lg'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Thông tin & Phí dịch vụ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('token')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'token'
                ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white rounded-t-lg'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Chữ ký số (Token)</span>
            {form.token_ngay_het_han && (
              <span className="font-mono text-[11px] text-[#475569]">
                · {form.token_ngay_het_han}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('accounts')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'accounts'
                ? 'border-[#1D4ED8] text-[#1D4ED8] bg-white rounded-t-lg'
                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Tài khoản trang web ({form.web_accounts.length})</span>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto flex flex-col">
          <div className="p-5 space-y-4 flex-1">
            {errorMsg && (
              <div className="px-3.5 py-2.5 text-xs font-medium text-[#DC2626] bg-[#FFF1F2] border border-[#FECDD3] rounded-lg">
                {errorMsg}
              </div>
            )}

            {/* TAB 1: GENERAL & BILLING */}
            {activeTab === 'general' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                  <div className="sm:col-span-4 relative">
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Mã số thuế (MST) <span className="text-[#DC2626]">*</span>
                    </label>
                    <input
                      type="text"
                      value={form.mst}
                      onFocus={() => setShowSuggestions(true)}
                      onBlur={() => window.setTimeout(() => setShowSuggestions(false), 180)}
                      onChange={(e) => {
                        setForm((prev) => ({ ...prev, mst: e.target.value }));
                        setShowSuggestions(true);
                      }}
                      placeholder="VD: 0312345678"
                      className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                    />
                    {showSuggestions && mstSuggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto divide-y divide-[#F1F5F9]">
                        {mstSuggestions.map((item) => (
                          <button
                            key={item.mst}
                            type="button"
                            onMouseDown={() => handleSelectDirectory(item)}
                            className="w-full text-left px-3 py-2 hover:bg-[#EFF6FF] transition-colors"
                          >
                            <div className="font-mono text-xs font-semibold text-[#1D4ED8]">
                              {item.mst}
                            </div>
                            <div className="text-xs text-[#0F172A] truncate">
                              {item.ten_cty}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-8">
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Tên doanh nghiệp <span className="text-[#DC2626]">*</span>
                    </label>
                    <input
                      type="text"
                      value={form.ten_cty}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, ten_cty: e.target.value }))
                      }
                      placeholder="CÔNG TY TNHH..."
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Người liên hệ / Khách hàng
                    </label>
                    <input
                      type="text"
                      value={form.ten_khach}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, ten_khach: e.target.value }))
                      }
                      placeholder="Anh/Chị..."
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Số điện thoại / Zalo
                    </label>
                    <input
                      type="text"
                      value={form.sdt}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, sdt: e.target.value }))
                      }
                      placeholder="0909..."
                      className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Email doanh nghiệp
                    </label>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, email: e.target.value }))
                      }
                      placeholder="ketoan@congty.vn"
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Nhân viên phụ trách
                    </label>
                    <input
                      type="text"
                      list="accounting-staff-datalist"
                      value={form.nhan_vien}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, nhan_vien: e.target.value }))
                      }
                      placeholder="Chọn hoặc nhập tên NV"
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <datalist id="accounting-staff-datalist">
                      {staffSuggestions.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Trạng thái hợp đồng
                    </label>
                    <select
                      value={form.trang_thai}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          trang_thai: e.target.value as AccountingClientStatus,
                        }))
                      }
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    >
                      {ACCOUNTING_CLIENT_STATUS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Ngày bắt đầu dịch vụ
                    </label>
                    <input
                      type="date"
                      value={form.ngay_bat_dau}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, ngay_bat_dau: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                {/* Suspension & Resumption Date Tracking */}
                <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                      <CalendarClock className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                      <span>Mốc Tạm ngưng & Hoạt động trở lại (Kê khai thuế)</span>
                    </div>
                    {form.trang_thai === 'Tạm dừng' && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            trang_thai: 'Đang phục vụ',
                            ngay_hoat_dong_lai: prev.ngay_hoat_dong_lai || getTodayIsoDate(),
                          }))
                        }
                        className="text-[11px] font-semibold text-[#16A34A] hover:underline"
                      >
                        Đánh dấu hoạt động trở lại
                      </button>
                    )}
                  </div>

                  {linkedSuspension && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-white border border-[#CBD5E1] text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Link2 className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                        <span className="text-[#334155] truncate">
                          Liên kết từ Thống kê Tạm ngưng:{' '}
                          <strong className="font-mono tabular-nums text-[#0F172A]">
                            {linkedSuspension.periodsSummaryLabel}
                          </strong>
                          {linkedSuspension.expiryAlert.level !== 'unknown' && (
                            <span
                              className={`ml-1.5 font-semibold ${
                                linkedSuspension.expiryAlert.level === 'expired'
                                  ? 'text-[#DC2626]'
                                  : linkedSuspension.expiryAlert.level === 'expiring_soon'
                                  ? 'text-[#D97706]'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              · {linkedSuspension.expiryAlert.label}
                            </span>
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const latestChain =
                            linkedSuspension.chains.length > 0
                              ? linkedSuspension.chains[linkedSuspension.chains.length - 1]
                              : null;
                          const startDate = latestChain?.start || linkedSuspension.earliestStart;
                          const endDate = latestChain?.end || linkedSuspension.latestEnd;
                          const isExpired = linkedSuspension.expiryAlert.level === 'expired';
                          setForm((prev) => ({
                            ...prev,
                            tam_ngung_tu: dateToIso(startDate) || prev.tam_ngung_tu,
                            tam_ngung_den: dateToIso(endDate) || prev.tam_ngung_den,
                            ngay_hoat_dong_lai:
                              isExpired && endDate
                                ? prev.ngay_hoat_dong_lai || dateToIso(addDaysLocal(endDate, 1))
                                : prev.ngay_hoat_dong_lai,
                            trang_thai: isExpired ? 'Đang phục vụ' : 'Tạm dừng',
                          }));
                        }}
                        className="px-2.5 py-1 text-[11px] font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded border border-[#BFDBFE] transition-colors whitespace-nowrap shrink-0"
                      >
                        Áp dụng mốc liên kết
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Tạm ngưng từ ngày
                      </label>
                      <input
                        type="date"
                        value={form.tam_ngung_tu || ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, tam_ngung_tu: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Tạm ngưng đến ngày
                      </label>
                      <input
                        type="date"
                        value={form.tam_ngung_den || ''}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, tam_ngung_den: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Ngày hoạt động trở lại
                      </label>
                      <input
                        type="date"
                        value={form.ngay_hoat_dong_lai || ''}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            ngay_hoat_dong_lai: e.target.value,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-[#64748B] leading-relaxed">
                    Hệ thống tự gộp mốc từ <strong>Thống kê Tạm ngưng</strong> và ngày nhập tay. Nếu nhập <strong>Ngày hoạt động trở lại</strong> sớm hơn hạn tạm ngưng, bảng Kê khai Thuế tự động mở lại nghĩa vụ nộp tờ khai từ kỳ tương ứng.
                  </p>
                </div>

                {/* Dissolution / Abandonment info */}
                {(linkedDissolution ||
                  form.trang_thai === 'Đang giải thể' ||
                  form.trang_thai === 'Đã giải thể' ||
                  form.trang_thai === 'Bỏ luôn' ||
                  form.trang_thai === 'Ngừng dịch vụ' ||
                  Boolean(form.ngay_giai_the) ||
                  Boolean(form.ly_do_ngung)) && (
                  <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                        <FileX2 className="w-3.5 h-3.5 text-[#4338CA] shrink-0" />
                        <span>Thông tin Giải thể / Bỏ luôn / Ngừng dịch vụ</span>
                      </div>
                    </div>

                    {linkedDissolution && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-white border border-[#C7D2FE] text-xs">
                        <div className="text-[#334155] min-w-0">
                          Phát hiện hồ sơ <strong>{linkedDissolution.latestJob.loai_hs}</strong>{' '}
                          <span className="font-mono text-[#4338CA] tabular-nums">
                            (#{linkedDissolution.latestJob.stt} · {linkedDissolution.latestJob.tien_do})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextStatus = closureOutcomeToClientStatus(linkedDissolution.outcome);
                            setForm((prev) => ({
                              ...prev,
                              trang_thai: nextStatus,
                              ngay_giai_the:
                                prev.ngay_giai_the ||
                                linkedDissolution.effectiveDate ||
                                getTodayIsoDate(),
                            }));
                          }}
                          className="px-2.5 py-1 text-[11px] font-semibold text-[#4338CA] bg-[#EEF2FF] hover:bg-[#E0E7FF] rounded border border-[#C7D2FE] transition-colors whitespace-nowrap shrink-0"
                        >
                          Áp dụng ({closureOutcomeToClientStatus(linkedDissolution.outcome)})
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium text-[#475569] mb-1">
                          Ngày giải thể / ngừng
                        </label>
                        <input
                          type="date"
                          value={form.ngay_giai_the || ''}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, ngay_giai_the: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                        />
                      </div>
                      <div className="sm:col-span-8">
                        <label className="block text-[11px] font-medium text-[#475569] mb-1">
                          Lý do giải thể / bỏ luôn
                        </label>
                        <input
                          type="text"
                          maxLength={500}
                          value={form.ly_do_ngung || ''}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, ly_do_ngung: e.target.value }))
                          }
                          placeholder="VD: Đã nộp hồ sơ giải thể, đang chờ quyết toán thuế..."
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#F1F5F9]">
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Kỳ kê khai thuế
                    </label>
                    <select
                      value={form.ky_ke_khai}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          ky_ke_khai: e.target.value as AccountingFilingCycle,
                        }))
                      }
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    >
                      <option value="Quý">Theo Quý</option>
                      <option value="Tháng">Theo Tháng</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Chu kỳ thu phí dịch vụ
                    </label>
                    <select
                      value={form.chu_ky_phi}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          chu_ky_phi: e.target.value as AccountingFilingCycle,
                        }))
                      }
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    >
                      <option value="Quý">Thu theo Quý</option>
                      <option value="Tháng">Thu theo Tháng</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Phí dịch vụ định kỳ (VNĐ / kỳ)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={feeInput}
                      onChange={(e) => {
                        const num = parseFee(e.target.value);
                        setFeeInput(num > 0 ? formatFee(num) : '');
                      }}
                      placeholder="VD: 3.000.000"
                      className="w-full px-3 py-2 text-[13px] font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Địa chỉ doanh nghiệp
                  </label>
                  <input
                    type="text"
                    value={form.dia_chi}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, dia_chi: e.target.value }))
                    }
                    placeholder="Địa chỉ trụ sở (tùy chọn)"
                    className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-xs font-medium text-[#334155]">
                      Link Google Drive lưu trữ dữ liệu kế toán
                    </label>
                    {form.drive_link && isSafeHttpUrl(form.drive_link) && (
                      <a
                        href={form.drive_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline"
                      >
                        <span>Mở thư mục Drive</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={form.drive_link || ''}
                      maxLength={1000}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, drive_link: e.target.value }))
                      }
                      placeholder="https://drive.google.com/drive/folders/..."
                      className="flex-1 min-w-0 px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    {onConnectDrive && onDisconnectDrive && onDriveTokenExpired && (
                      <button
                        type="button"
                        onClick={() => setDrivePickerOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Cloud className="w-3.5 h-3.5 shrink-0" />
                        <span>Chọn từ Drive</span>
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Ghi chú hợp đồng / nghiệp vụ
                  </label>
                  <textarea
                    rows={2}
                    value={form.ghi_chu}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, ghi_chu: e.target.value }))
                    }
                    placeholder="Lưu ý riêng về chứng từ, hóa đơn, báo cáo..."
                    className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>
            )}

            {/* TAB 2: USB TOKEN / DIGITAL SIGNATURE */}
            {activeTab === 'token' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Mã số Token (nhãn dán lên USB)
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={form.token_code}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, token_code: e.target.value }))
                      }
                      placeholder="VD: T01, VP-12, K1-08..."
                      className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Nơi cất / giữ thiết bị Token (tự do)
                    </label>
                    <input
                      type="text"
                      list="modal-token-location-datalist"
                      maxLength={120}
                      value={form.token_noi_giu}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          token_noi_giu: e.target.value as TokenHolderType,
                        }))
                      }
                      placeholder="VD: Hộp 1 - Bàn Lan, Khách hàng giữ..."
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <datalist id="modal-token-location-datalist">
                      {tokenLocationSuggestions.map((opt) => (
                        <option key={opt} value={opt} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Nhà cung cấp Chữ ký số (CA)
                    </label>
                    <input
                      type="text"
                      list="token-providers-datalist"
                      value={form.token_nha_cung_cap}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, token_nha_cung_cap: e.target.value }))
                      }
                      placeholder="VD: Viettel-CA, VNPT-CA, Vina-CA..."
                      className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <datalist id="token-providers-datalist">
                      {TOKEN_PROVIDER_SUGGESTIONS.map((p) => (
                        <option key={p} value={p} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Số Serial chứng thư CA
                    </label>
                    <input
                      type="text"
                      value={form.token_serial}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, token_serial: e.target.value }))
                      }
                      placeholder="VD: 5401-0123-ABCD"
                      className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Mã PIN Token
                  </label>
                  <div className="relative">
                    <input
                      type={showTokenPin ? 'text' : 'password'}
                      value={form.token_pin}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, token_pin: e.target.value }))
                      }
                      placeholder="Nhập mã PIN đăng nhập Token"
                      className="w-full pl-3 pr-9 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowTokenPin((v) => !v)}
                      aria-label={showTokenPin ? 'Ẩn mã PIN' : 'Hiện mã PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A]"
                    >
                      {showTokenPin ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#F1F5F9]">
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Ngày cấp / gia hạn gần nhất
                    </label>
                    <input
                      type="date"
                      value={form.token_ngay_cap}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, token_ngay_cap: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">
                      Ngày hết hạn Token (dùng để cảnh báo 30/45 ngày)
                    </label>
                    <input
                      type="date"
                      value={form.token_ngay_het_han}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, token_ngay_het_han: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[#64748B]">Cộng nhanh:</span>
                      {[1, 2, 3].map((yrs) => (
                        <button
                          key={yrs}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              token_ngay_het_han: addYearsToIsoDate(
                                prev.token_ngay_het_han || prev.token_ngay_cap,
                                yrs
                              ),
                            }))
                          }
                          className="px-2 py-0.5 text-[11px] font-medium text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded border border-[#BFDBFE] transition-colors whitespace-nowrap"
                        >
                          +{yrs} năm
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">
                    Ghi chú Chữ ký số
                  </label>
                  <textarea
                    rows={2}
                    value={form.token_ghi_chu}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, token_ghi_chu: e.target.value }))
                    }
                    placeholder="VD: Gói 3 năm, token cắm ở máy số 2, hoặc khách ký từ xa qua Ultraview..."
                    className="w-full px-3 py-2 text-[13px] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>
            )}

            {/* TAB 3: WEB PORTAL CREDENTIALS */}
            {activeTab === 'accounts' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#F1F5F9]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-[#64748B] mr-1">Thêm nhanh cổng:</span>
                    {DEFAULT_WEB_PORTAL_PRESETS.map((preset) => (
                      <button
                        key={preset.ten_trang}
                        type="button"
                        disabled={form.web_accounts.length >= 20}
                        onClick={() => handleAddAccount(preset)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] border border-[#E2E8F0] rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3" />
                        <span>{preset.ten_trang}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={form.web_accounts.length >= 20}
                    onClick={() => handleAddAccount()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm dòng trống</span>
                  </button>
                </div>

                {form.web_accounts.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-[#CBD5E1] rounded-lg bg-[#F8FAFC]/60">
                    <Globe className="w-7 h-7 text-[#94A3B8] mx-auto mb-2" />
                    <p className="text-xs font-medium text-[#334155]">
                      Chưa có tài khoản trang web nào cho doanh nghiệp này
                    </p>
                    <p className="text-[11px] text-[#64748B] mt-1">
                      Bấm các nút thêm nhanh phía trên (Thuế ĐT, Hóa đơn ĐT, BHXH...) để lưu tài khoản đăng nhập.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {form.web_accounts.map((acc, idx) => {
                      const isVisible = Boolean(visibleAccSecrets[acc.id]);
                      return (
                        <div
                          key={acc.id}
                          className="p-3.5 border border-[#E2E8F0] rounded-lg bg-[#F8FAFC]/50 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#0F172A]">
                              Tài khoản #{idx + 1}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setVisibleAccSecrets((prev) => ({
                                    ...prev,
                                    [acc.id]: !prev[acc.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 text-xs text-[#475569] hover:text-[#1D4ED8]"
                              >
                                {isVisible ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                                <span>{isVisible ? 'Ẩn MK' : 'Hiện MK'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveAccount(acc.id)}
                                className="inline-flex items-center gap-1 text-xs text-[#DC2626] hover:underline"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Xóa</span>
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                            <div className="sm:col-span-4">
                              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                                Nhóm cổng
                              </label>
                              <select
                                value={acc.nhom}
                                onChange={(e) =>
                                  handleUpdateAccount(
                                    acc.id,
                                    'nhom',
                                    e.target.value as AccountingWebAccountGroup
                                  )
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
                              >
                                {ACCOUNTING_WEB_GROUP_OPTIONS.map((g) => (
                                  <option key={g} value={g}>
                                    {g}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-4">
                              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                                Tên trang web
                              </label>
                              <input
                                type="text"
                                value={acc.ten_trang}
                                onChange={(e) =>
                                  handleUpdateAccount(acc.id, 'ten_trang', e.target.value)
                                }
                                placeholder="VD: Thuế điện tử eTax"
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
                              />
                            </div>
                            <div className="sm:col-span-4">
                              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                                Đường dẫn (URL)
                              </label>
                              <input
                                type="text"
                                value={acc.url}
                                onChange={(e) =>
                                  handleUpdateAccount(acc.id, 'url', e.target.value)
                                }
                                placeholder="https://..."
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#E2E8F0] rounded-md"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                            <div className="sm:col-span-4">
                              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                                Tên đăng nhập
                              </label>
                              <input
                                type="text"
                                value={acc.ten_dang_nhap}
                                onChange={(e) =>
                                  handleUpdateAccount(acc.id, 'ten_dang_nhap', e.target.value)
                                }
                                placeholder="MST hoặc tài khoản"
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#E2E8F0] rounded-md"
                              />
                            </div>
                            <div className="sm:col-span-4">
                              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                                Mật khẩu
                              </label>
                              <input
                                type={isVisible ? 'text' : 'password'}
                                value={acc.mat_khau}
                                onChange={(e) =>
                                  handleUpdateAccount(acc.id, 'mat_khau', e.target.value)
                                }
                                placeholder="Nhập mật khẩu"
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#E2E8F0] rounded-md"
                              />
                            </div>
                            <div className="sm:col-span-4">
                              <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                                Mã PIN / Ghi chú ngắn
                              </label>
                              <input
                                type={isVisible ? 'text' : 'password'}
                                value={acc.ma_pin}
                                onChange={(e) =>
                                  handleUpdateAccount(acc.id, 'ma_pin', e.target.value)
                                }
                                placeholder="Mã PIN (nếu có)"
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-[#E2E8F0] rounded-md"
                              />
                            </div>
                          </div>

                          <div>
                            <input
                              type="text"
                              value={acc.ghi_chu}
                              onChange={(e) =>
                                handleUpdateAccount(acc.id, 'ghi_chu', e.target.value)
                              }
                              placeholder="Ghi chú thêm cho tài khoản này (VD: Tài khoản phân quyền nộp tờ khai...)"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {isSaving
                ? 'Đang lưu...'
                : editingClient
                ? 'Lưu thay đổi'
                : 'Thêm khách hàng'}
            </button>
          </div>
        </form>
      </div>

      {onConnectDrive && onDisconnectDrive && onDriveTokenExpired && (
        <DrivePickerModal
          isOpen={drivePickerOpen}
          accessToken={driveAccessToken}
          driveAccountEmail={driveAccountEmail}
          isConnecting={isConnectingDrive}
          initialQuery={form.mst.trim() || form.ten_cty.trim()}
          onConnectDrive={onConnectDrive}
          onDisconnectDrive={onDisconnectDrive}
          onTokenExpired={onDriveTokenExpired}
          onSelectLink={(url) => {
            setForm((prev) => ({ ...prev, drive_link: url }));
          }}
          onClose={() => setDrivePickerOpen(false)}
        />
      )}
    </div>
  );
};
