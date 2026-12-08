import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Link2,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  CompanyDirectoryEntry,
  SavedEmailRecord,
  SmtpDevSettings,
  VirtualMailbox,
} from '../types';
import { fetchSmtpDomains, formatBytes } from '../utils/smtpDevApi';

// --- 1. Admin SMTP.dev Connection Settings Modal ---
interface SmtpSettingsModalProps {
  isOpen: boolean;
  initialSettings: SmtpDevSettings | null;
  onClose: () => void;
  onSave: (settings: {
    apiKey: string;
    defaultDomain: string;
    defaultPassword: string;
  }) => Promise<void>;
}

export const SmtpSettingsModal: React.FC<SmtpSettingsModalProps> = ({
  isOpen,
  initialSettings,
  onClose,
  onSave,
}) => {
  const [apiKey, setApiKey] = useState('');
  const [defaultDomain, setDefaultDomain] = useState('dulieu.io.vn');
  const [defaultPassword, setDefaultPassword] = useState('Misa1601*');
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifiedDomains, setVerifiedDomains] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    setApiKey(initialSettings?.apiKey || '');
    setDefaultDomain(initialSettings?.defaultDomain || 'dulieu.io.vn');
    setDefaultPassword(initialSettings?.defaultPassword || 'Misa1601*');
    setShowKey(false);
    setErrorMsg(null);
    setVerifiedDomains([]);
  }, [isOpen, initialSettings]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = apiKey.trim();
    if (!cleanKey) {
      setErrorMsg('Vui lòng nhập khóa API SMTP.dev (bắt đầu bằng smtplabs_...).');
      return;
    }

    setTesting(true);
    setErrorMsg(null);
    try {
      const domains = await fetchSmtpDomains(cleanKey);
      setVerifiedDomains(domains);
      const chosenDomain =
        defaultDomain.trim().toLowerCase() || domains[0] || 'dulieu.io.vn';
      await onSave({
        apiKey: cleanKey,
        defaultDomain: chosenDomain,
        defaultPassword: defaultPassword.trim() || 'Misa1601*',
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Không thể kết nối tới SMTP.dev. Vui lòng kiểm tra lại khóa API.'
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smtp-settings-title"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h3 id="smtp-settings-title" className="text-sm font-semibold text-[#0F172A]">
                Cài đặt kết nối SMTP.dev
              </h3>
              <p className="text-xs text-[#64748B]">
                Lưu bảo mật trên Firebase Cloud để cả văn phòng dùng chung
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] flex items-start gap-2 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            <span>
              Khóa API được lưu riêng trên kho Firebase nội bộ, không ghi trong mã nguồn GitHub. Chỉ Quản trị viên mới có quyền thay đổi cài đặt này.
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Khóa API SMTP.dev (X-API-KEY) <span className="text-[#DC2626]">*</span>
            </label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="smtplabs_..."
                required
                className="w-full pl-3 pr-10 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Ẩn khóa API' : 'Hiện khóa API'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A]"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#334155]">
                Tên miền mặc định
              </label>
              <input
                type="text"
                value={defaultDomain}
                onChange={(e) => setDefaultDomain(e.target.value)}
                placeholder="dulieu.io.vn"
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#334155]">
                Mật khẩu mặc định khi tạo mail
              </label>
              <input
                type="text"
                value={defaultPassword}
                onChange={(e) => setDefaultPassword(e.target.value)}
                placeholder="Misa1601*"
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
          </div>

          {verifiedDomains.length > 0 && (
            <div className="text-xs text-[#16A34A] flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Đã xác thực tên miền: {verifiedDomains.join(', ')}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{testing ? 'Đang kiểm tra & lưu...' : 'Kiểm tra kết nối & Lưu'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// --- 2. Create / Connect / Edit Mailbox Modal ---
interface ConnectMailboxModalProps {
  isOpen: boolean;
  editingMailbox: VirtualMailbox | null;
  availableDomains: string[];
  defaultDomain: string;
  defaultPassword: string;
  companyDirectory: CompanyDirectoryEntry[];
  onClose: () => void;
  onSubmitConnect: (input: {
    prefix: string;
    domain: string;
    password: string;
    companyName: string;
    note: string;
    editingMailbox: VirtualMailbox | null;
  }) => Promise<void>;
}

export const ConnectMailboxModal: React.FC<ConnectMailboxModalProps> = ({
  isOpen,
  editingMailbox,
  availableDomains,
  defaultDomain,
  defaultPassword,
  companyDirectory,
  onClose,
  onSubmitConnect,
}) => {
  const [prefix, setPrefix] = useState('');
  const [domain, setDomain] = useState(defaultDomain || 'dulieu.io.vn');
  const [password, setPassword] = useState(defaultPassword || 'Misa1601*');
  const [companyName, setCompanyName] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const domainOptions = useMemo(() => {
    const list = new Set<string>(availableDomains);
    if (defaultDomain) list.add(defaultDomain);
    if (editingMailbox?.domain) list.add(editingMailbox.domain);
    if (list.size === 0) list.add('dulieu.io.vn');
    return Array.from(list);
  }, [availableDomains, defaultDomain, editingMailbox]);

  useEffect(() => {
    if (!isOpen) return;
    if (editingMailbox) {
      setPrefix(editingMailbox.prefix);
      setDomain(editingMailbox.domain);
      setPassword(defaultPassword || 'Misa1601*');
      setCompanyName(editingMailbox.companyName || '');
      setNote(editingMailbox.note || '');
    } else {
      setPrefix('');
      setDomain(defaultDomain || domainOptions[0] || 'dulieu.io.vn');
      setPassword(defaultPassword || 'Misa1601*');
      setCompanyName('');
      setNote('');
    }
    setErrorMsg(null);
  }, [isOpen, editingMailbox, defaultDomain, defaultPassword, domainOptions]);

  // Suggest matching company when MST prefix is entered
  const matchedCompany = useMemo(() => {
    const clean = prefix.trim();
    if (!clean || editingMailbox) return null;
    return companyDirectory.find((c) => c.mst === clean) || null;
  }, [prefix, companyDirectory, editingMailbox]);

  useEffect(() => {
    if (matchedCompany && !companyName.trim()) {
      setCompanyName(matchedCompany.ten_cty);
    }
  }, [matchedCompany, companyName]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrefix = prefix.trim().toLowerCase();
    if (!cleanPrefix) {
      setErrorMsg('Vui lòng nhập tiền tố email (ví dụ: MST 0313091206).');
      return;
    }
    if (!/^[a-z0-9._\-+]+$/i.test(cleanPrefix)) {
      setErrorMsg('Tiền tố email chỉ được chứa chữ cái không dấu, số, dấu chấm, gạch nối hoặc gạch dưới.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await onSubmitConnect({
        prefix: cleanPrefix,
        domain: domain.trim().toLowerCase(),
        password: password.trim() || defaultPassword || 'Misa1601*',
        companyName: companyName.trim(),
        note: note.trim(),
        editingMailbox,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể kết nối hòm thư lúc này.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-mailbox-title"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4" />
            </div>
            <div>
              <h3 id="connect-mailbox-title" className="text-sm font-semibold text-[#0F172A]">
                {editingMailbox
                  ? 'Cập nhật nhãn hòm thư ảo'
                  : 'Tạo hoặc kết nối hòm thư ảo'}
              </h3>
              <p className="text-xs text-[#64748B]">
                {editingMailbox
                  ? editingMailbox.address
                  : 'Tự động kết nối nếu đã tồn tại trên SMTP.dev hoặc tạo mới hoàn toàn'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-7 space-y-1.5">
              <label className="block text-xs font-medium text-[#334155]">
                Tiền tố / Mã số thuế <span className="text-[#DC2626]">*</span>
              </label>
              <input
                type="text"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                disabled={Boolean(editingMailbox)}
                placeholder="vd: 0313091206"
                required
                className="w-full px-3 py-2 text-[13px] font-mono bg-white disabled:bg-[#F8FAFC] disabled:text-[#64748B] border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>

            <div className="sm:col-span-5 space-y-1.5">
              <label className="block text-xs font-medium text-[#334155]">
                Tên miền
              </label>
              <select
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                disabled={Boolean(editingMailbox)}
                className="w-full px-3 py-2 text-[13px] font-mono bg-white disabled:bg-[#F8FAFC] disabled:text-[#64748B] border border-[#CBD5E1] rounded-lg text-[#1D4ED8] font-medium focus:outline-none focus:border-[#1D4ED8]"
              >
                {domainOptions.map((d) => (
                  <option key={d} value={d}>
                    @{d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!editingMailbox && prefix.trim() && (
            <div className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] flex items-center justify-between gap-2">
              <span>Địa chỉ đầy đủ:</span>
              <span className="font-mono font-semibold text-[#1D4ED8] truncate">
                {prefix.trim().toLowerCase()}@{domain}
              </span>
            </div>
          )}

          {matchedCompany && (
            <div className="px-3 py-2 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E40AF] flex items-center gap-2">
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Đã nhận diện từ danh bạ: <strong>{matchedCompany.ten_cty}</strong>
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Tên công ty / Nhãn gợi nhớ (tùy chọn)
            </label>
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Ví dụ: Công ty TNHH Thương Mại ABC"
              className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          {!editingMailbox && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#334155]">
                Mật khẩu hòm thư (khi tạo mới trên SMTP.dev)
              </label>
              <input
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Ghi chú nội bộ (tùy chọn)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: Nhận OTP MISA & Hóa đơn đầu vào"
              className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'Đang xử lý...'
                  : editingMailbox
                    ? 'Lưu thay đổi'
                    : 'Kết nối / Tạo hòm thư'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// --- 3. Firebase Saved Emails Storage Cleanup Modal ---
type CleanupScope = 'older_30' | 'older_90' | 'older_180' | 'current_mailbox' | 'all';

interface StorageCleanupModalProps {
  isOpen: boolean;
  savedEmails: SavedEmailRecord[];
  activeMailbox: VirtualMailbox | null;
  onClose: () => void;
  onConfirmCleanup: (emailsToDelete: SavedEmailRecord[], reasonLabel: string) => Promise<void>;
}

export const StorageCleanupModal: React.FC<StorageCleanupModalProps> = ({
  isOpen,
  savedEmails,
  activeMailbox,
  onClose,
  onConfirmCleanup,
}) => {
  const [scope, setScope] = useState<CleanupScope>('older_30');
  const [cleaning, setCleaning] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setScope('older_30');
      setCleaning(false);
    }
  }, [isOpen]);

  const totalBytes = useMemo(
    () => savedEmails.reduce((sum, e) => sum + (e.sizeBytes || 0), 0),
    [savedEmails]
  );

  const options = useMemo(() => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    const older30 = savedEmails.filter((e) => now - e.savedAtMs >= 30 * dayMs);
    const older90 = savedEmails.filter((e) => now - e.savedAtMs >= 90 * dayMs);
    const older180 = savedEmails.filter((e) => now - e.savedAtMs >= 180 * dayMs);
    const currentMb = activeMailbox
      ? savedEmails.filter(
          (e) => e.mailboxAddress.toLowerCase() === activeMailbox.address.toLowerCase()
        )
      : [];

    const calcBytes = (arr: SavedEmailRecord[]) =>
      arr.reduce((sum, e) => sum + (e.sizeBytes || 0), 0);

    const list: Array<{
      key: CleanupScope;
      label: string;
      description: string;
      items: SavedEmailRecord[];
      bytes: number;
    }> = [
      {
        key: 'older_30',
        label: 'Thư đã lưu cũ hơn 30 ngày',
        description: 'Xóa các thư lưu trước 30 ngày gần đây, giữ lại thư mới lưu.',
        items: older30,
        bytes: calcBytes(older30),
      },
      {
        key: 'older_90',
        label: 'Thư đã lưu cũ hơn 90 ngày (3 tháng)',
        description: 'Phù hợp dọn dẹp định kỳ sau mỗi kỳ kê khai thuế theo quý.',
        items: older90,
        bytes: calcBytes(older90),
      },
      {
        key: 'older_180',
        label: 'Thư đã lưu cũ hơn 6 tháng (180 ngày)',
        description: 'Chỉ xóa các thư lưu trữ đã rất lâu để giảm dung lượng.',
        items: older180,
        bytes: calcBytes(older180),
      },
    ];

    if (activeMailbox) {
      list.push({
        key: 'current_mailbox',
        label: `Toàn bộ thư đã lưu của ${activeMailbox.address}`,
        description: activeMailbox.companyName
          ? `Chỉ xóa thư đã lưu thuộc ${activeMailbox.companyName}.`
          : 'Chỉ xóa thư đã lưu thuộc hòm thư đang mở.',
        items: currentMb,
        bytes: calcBytes(currentMb),
      });
    }

    list.push({
      key: 'all',
      label: 'Làm sạch toàn bộ kho thư đã lưu',
      description: 'Xóa tất cả thư đang lưu trên Firebase để giải phóng 100% bộ nhớ.',
      items: savedEmails,
      bytes: totalBytes,
    });

    return list;
  }, [savedEmails, activeMailbox, totalBytes]);

  if (!isOpen) return null;

  const selectedOption = options.find((o) => o.key === scope) || options[0];

  const handleConfirm = async () => {
    if (!selectedOption || selectedOption.items.length === 0) return;
    setCleaning(true);
    try {
      await onConfirmCleanup(selectedOption.items, `Dọn dẹp bộ nhớ (${selectedOption.label})`);
      onClose();
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-cleanup-title"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h3 id="storage-cleanup-title" className="text-sm font-semibold text-[#0F172A]">
                Dọn dẹp bộ nhớ kho thư Firebase
              </h3>
              <p className="text-xs text-[#64748B] font-mono tabular-nums">
                Đang sử dụng: {savedEmails.length} thư · {formatBytes(totalBytes)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <p className="text-xs text-[#475569] leading-relaxed">
            Chọn phạm vi thư đã lưu bạn muốn dọn dẹp khỏi Firebase Cloud. Thao tác này không ảnh hưởng đến dữ liệu hồ sơ công việc hay công ty tạm ngưng, và sẽ được ghi lại trong Lịch sử thao tác.
          </p>

          <div className="space-y-2">
            {options.map((opt) => {
              const active = scope === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setScope(opt.key)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors flex items-start justify-between gap-3 ${
                    active
                      ? 'border-[#DC2626] bg-[#FEF2F2]/60'
                      : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#0F172A]">
                      {opt.label}
                    </div>
                    <div className="text-[11.5px] text-[#64748B] mt-0.5">
                      {opt.description}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <div
                      className={`text-xs font-semibold ${
                        opt.items.length > 0 ? 'text-[#DC2626]' : 'text-[#94A3B8]'
                      }`}
                    >
                      {opt.items.length} thư
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {formatBytes(opt.bytes)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-3 flex items-center justify-between gap-3 border-t border-[#E2E8F0]">
            <div className="text-xs text-[#475569] font-mono tabular-nums">
              {selectedOption && selectedOption.items.length > 0 ? (
                <>
                  Sẽ giải phóng:{' '}
                  <strong className="text-[#DC2626]">
                    {selectedOption.items.length} thư ({formatBytes(selectedOption.bytes)})
                  </strong>
                </>
              ) : (
                <span className="text-[#94A3B8]">Không có thư nào thuộc mục này</span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={cleaning || !selectedOption || selectedOption.items.length === 0}
                onClick={handleConfirm}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{cleaning ? 'Đang dọn dẹp...' : 'Xóa & Giải phóng'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
