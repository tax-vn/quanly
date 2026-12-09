import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  Link2,
  Paperclip,
  Save,
  Send,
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
import {
  fetchSmtpDomains,
  fileToBase64,
  formatBytes,
  SendSmtpAttachmentInput,
} from '../utils/smtpDevApi';
import { normalizeBrevoProxyUrl, verifyBrevoApiKey } from '../utils/brevoApi';
import { buildCloudflareBrevoWorkerCode } from '../utils/cloudflareBrevoWorkerTemplate';
import { FirebaseStorageSummary } from '../utils/storageStats';

// --- 1. Admin SMTP.dev & Brevo Connection Settings Modal ---
interface SmtpSettingsModalProps {
  isOpen: boolean;
  initialSettings: SmtpDevSettings | null;
  onClose: () => void;
  onSave: (settings: {
    apiKey: string;
    brevoApiKey?: string;
    brevoProxyUrl?: string;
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
  const [brevoApiKey, setBrevoApiKey] = useState('');
  const [brevoProxyUrl, setBrevoProxyUrl] = useState('');
  const [defaultDomain, setDefaultDomain] = useState('dulieu.io.vn');
  const [defaultPassword, setDefaultPassword] = useState('Misa1601*');
  const [showKey, setShowKey] = useState(false);
  const [showBrevoKey, setShowBrevoKey] = useState(false);
  const [showWorkerGuide, setShowWorkerGuide] = useState(false);
  const [copiedWorkerCode, setCopiedWorkerCode] = useState(false);
  const [testing, setTesting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifiedDomains, setVerifiedDomains] = useState<string[]>([]);
  const [verifiedBrevoEmail, setVerifiedBrevoEmail] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setApiKey(initialSettings?.apiKey || '');
    setBrevoApiKey(initialSettings?.brevoApiKey || '');
    setBrevoProxyUrl(initialSettings?.brevoProxyUrl || '');
    setDefaultDomain(initialSettings?.defaultDomain || 'dulieu.io.vn');
    setDefaultPassword(initialSettings?.defaultPassword || 'Misa1601*');
    setShowKey(false);
    setShowBrevoKey(false);
    setShowWorkerGuide(false);
    setCopiedWorkerCode(false);
    setErrorMsg(null);
    setVerifiedDomains([]);
    setVerifiedBrevoEmail(null);
  }, [isOpen, initialSettings]);

  if (!isOpen) return null;

  const handleCopyWorkerCode = () => {
    const code = buildCloudflareBrevoWorkerCode();
    navigator.clipboard?.writeText(code).then(() => {
      setCopiedWorkerCode(true);
      window.setTimeout(() => setCopiedWorkerCode(false), 2500);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = apiKey.trim();
    const cleanBrevoKey = brevoApiKey.trim();
    if (!cleanKey) {
      setErrorMsg('Vui lòng nhập khóa API SMTP.dev (bắt đầu bằng smtplabs_...).');
      return;
    }

    let cleanBrevoProxyUrl = '';
    try {
      cleanBrevoProxyUrl = normalizeBrevoProxyUrl(brevoProxyUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đường dẫn cầu nối Brevo không hợp lệ.');
      return;
    }

    setTesting(true);
    setErrorMsg(null);
    try {
      const domains = await fetchSmtpDomains(cleanKey);
      setVerifiedDomains(domains);

      if (cleanBrevoKey) {
        const brevoInfo = await verifyBrevoApiKey(cleanBrevoKey, cleanBrevoProxyUrl);
        setVerifiedBrevoEmail(brevoInfo.email || 'Đã xác thực');
      } else {
        setVerifiedBrevoEmail(null);
      }

      const chosenDomain =
        defaultDomain.trim().toLowerCase() || domains[0] || 'dulieu.io.vn';
      await onSave({
        apiKey: cleanKey,
        brevoApiKey: cleanBrevoKey,
        brevoProxyUrl: cleanBrevoProxyUrl,
        defaultDomain: chosenDomain,
        defaultPassword: defaultPassword.trim() || 'Misa1601*',
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Không thể kết nối tới SMTP.dev hoặc Brevo. Vui lòng kiểm tra lại khóa API.'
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
      <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] flex items-start gap-2 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            <span>
              Khóa API được lưu riêng trên kho Firebase nội bộ, không ghi trong mã nguồn GitHub. Chỉ Quản trị viên mới có quyền thay đổi cài đặt này.
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Khóa API SMTP.dev — Nhận thư (X-API-KEY) <span className="text-[#DC2626]">*</span>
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

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Khóa API Brevo — Gửi mail thật ra Gmail / Khách hàng (tùy chọn)
            </label>
            <div className="relative">
              <input
                type={showBrevoKey ? 'text' : 'password'}
                value={brevoApiKey}
                onChange={(e) => setBrevoApiKey(e.target.value)}
                placeholder="xkeysib-... (để trống nếu chỉ nhận thư trên SMTP.dev)"
                className="w-full pl-3 pr-10 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
              <button
                type="button"
                onClick={() => setShowBrevoKey((prev) => !prev)}
                aria-label={showBrevoKey ? 'Ẩn khóa Brevo' : 'Hiện khóa Brevo'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A]"
              >
                {showBrevoKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-[#64748B] leading-relaxed">
              Dán khóa API v3 lấy từ Brevo (Miễn phí 300 thư/ngày) sau khi đã xác thực tên miền <span className="font-mono">{defaultDomain || 'dulieu.io.vn'}</span>.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-[#334155]">
                Đường dẫn cầu nối Brevo (dành cho GitHub Pages)
              </label>
              <button
                type="button"
                onClick={() => setShowWorkerGuide((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8] hover:text-[#1E40AF]"
              >
                <span>Hướng dẫn tạo miễn phí (3 bước)</span>
                {showWorkerGuide ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="relative">
              <Globe className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={brevoProxyUrl}
                onChange={(e) => setBrevoProxyUrl(e.target.value)}
                placeholder="https://brevo-proxy.xxx.workers.dev"
                className="w-full pl-9 pr-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
            <p className="text-[11px] text-[#64748B] leading-relaxed">
              Dùng miễn phí qua Cloudflare Worker để gửi mail Brevo ngay trên trang GitHub Pages (để trống nếu chỉ chạy trên AI Studio / Cloud Run).
            </p>

            {showWorkerGuide && (
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] space-y-2.5 text-xs text-[#334155]">
                <div className="font-semibold text-[#0F172A]">
                  Cài đặt cầu nối Cloudflare Worker miễn phí (chỉ làm 1 lần):
                </div>
                <ol className="list-decimal pl-4 space-y-1.5 text-[11.5px] leading-relaxed text-[#475569]">
                  <li>
                    Mở{' '}
                    <a
                      href="https://dash.cloudflare.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#1D4ED8] font-medium hover:underline inline-flex items-center gap-0.5"
                    >
                      dash.cloudflare.com
                      <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    (đăng nhập miễn phí) → ở menu trái chọn{' '}
                    <strong>Compute (Workers) → Workers &amp; Pages → Create → Create Worker</strong> → đặt tên (VD:{' '}
                    <span className="font-mono">brevo-proxy</span>) → bấm <strong>Deploy</strong>.
                  </li>
                  <li>
                    Bấm <strong>Edit code</strong>, xóa hết đoạn mẫu có sẵn, bấm nút bên dưới để chép mã cầu nối, dán vào ô code rồi bấm <strong>Deploy</strong>.
                  </li>
                  <li>
                    Sao chép đường link dạng{' '}
                    <span className="font-mono text-[#0F172A]">https://brevo-proxy.xxx.workers.dev</span>{' '}
                    dán vào ô <strong>Đường dẫn cầu nối Brevo</strong> ở trên rồi bấm <strong>Kiểm tra kết nối &amp; Lưu</strong>.
                  </li>
                </ol>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={handleCopyWorkerCode}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                      copiedWorkerCode
                        ? 'bg-[#F0FDF4] text-[#15803D] border-[#86EFAC]'
                        : 'bg-white text-[#1D4ED8] hover:bg-[#EFF6FF] border-[#BFDBFE]'
                    }`}
                  >
                    {copiedWorkerCode ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Đã sao chép mã Cloudflare Worker!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Sao chép mã Cloudflare Worker</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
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
              <span>Đã xác thực SMTP.dev: {verifiedDomains.join(', ')}</span>
            </div>
          )}

          {verifiedBrevoEmail && (
            <div className="text-xs text-[#16A34A] flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Đã kết nối tài khoản Brevo: {verifiedBrevoEmail}</span>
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

// --- 3. Firebase Storage Statistics & Saved Emails Cleanup Modal ---
type CleanupScope = 'older_30' | 'older_90' | 'older_180' | 'current_mailbox' | 'all';

interface StorageCleanupModalProps {
  isOpen: boolean;
  savedEmails: SavedEmailRecord[];
  activeMailbox: VirtualMailbox | null;
  storageStats: FirebaseStorageSummary;
  initialTab?: 'stats' | 'cleanup';
  onClose: () => void;
  onConfirmCleanup: (emailsToDelete: SavedEmailRecord[], reasonLabel: string) => Promise<void>;
}

export const StorageCleanupModal: React.FC<StorageCleanupModalProps> = ({
  isOpen,
  savedEmails,
  activeMailbox,
  storageStats,
  initialTab = 'stats',
  onClose,
  onConfirmCleanup,
}) => {
  const [modalTab, setModalTab] = useState<'stats' | 'cleanup'>(initialTab);
  const [scope, setScope] = useState<CleanupScope>('older_30');
  const [cleaning, setCleaning] = useState(false);
  const [cleaningMailboxAddr, setCleaningMailboxAddr] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setModalTab(initialTab);
      setScope('older_30');
      setCleaning(false);
      setCleaningMailboxAddr(null);
    }
  }, [isOpen, initialTab]);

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
      description: 'Xóa tất cả thư đang lưu trên Firebase để giải phóng 100% bộ nhớ kho thư.',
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

  const handleQuickCleanMailbox = async (
    address: string,
    emails: SavedEmailRecord[]
  ) => {
    if (emails.length === 0) return;
    setCleaningMailboxAddr(address);
    try {
      await onConfirmCleanup(emails, `Dọn toàn bộ thư đã lưu của ${address}`);
    } finally {
      setCleaningMailboxAddr(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-cleanup-title"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h3 id="storage-cleanup-title" className="text-sm font-semibold text-[#0F172A]">
                Thống kê & Dọn dẹp dung lượng Firebase
              </h3>
              <p className="text-xs text-[#64748B] font-mono tabular-nums">
                Tổng kho Firebase: {formatBytes(storageStats.totalBytes)} / 1,00 GB ({storageStats.usedPctLabel})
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

        {/* Tab Switcher */}
        <div className="px-5 pt-3.5 pb-2 bg-[#F8FAFC]/70 border-b border-[#E2E8F0] shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#E2E8F0]/70 rounded-lg max-w-sm">
            <button
              type="button"
              onClick={() => setModalTab('stats')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                modalTab === 'stats'
                  ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Thống kê chi tiết
            </button>
            <button
              type="button"
              onClick={() => setModalTab('cleanup')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                modalTab === 'cleanup'
                  ? 'bg-white text-[#DC2626] shadow-xs font-semibold'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Dọn dẹp kho thư ({savedEmails.length})
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {modalTab === 'stats' ? (
            <>
              {/* Overall Quota Bar */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <span className="text-lg font-bold font-mono tabular-nums text-[#0F172A]">
                      {formatBytes(storageStats.totalBytes)}
                    </span>
                    <span className="text-xs text-[#64748B] font-mono tabular-nums ml-1.5">
                      / 1,00 GB miễn phí ({storageStats.usedPctLabel})
                    </span>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-[#475569]">
                    Tổng {storageStats.totalDocs} bản ghi · Còn trống {formatBytes(storageStats.remainingBytes)}
                  </span>
                </div>

                <div className="h-3 w-full bg-[#F1F5F9] rounded-full overflow-hidden flex">
                  {storageStats.collections
                    .filter((c) => c.bytes > 0)
                    .map((col) => {
                      const pctOfQuota = (col.bytes / storageStats.quotaBytes) * 100;
                      const displayWidth =
                        storageStats.usedPct < 2
                          ? Math.max(0.8, (col.sharePct / 100) * 8)
                          : Math.max(0.5, pctOfQuota);
                      return (
                        <div
                          key={col.key}
                          title={`${col.label}: ${formatBytes(col.bytes)} (${col.sharePct}%)`}
                          style={{
                            width: `${Math.min(100, displayWidth)}%`,
                            backgroundColor: col.color,
                          }}
                          className="h-full"
                        />
                      );
                    })}
                </div>
              </div>

              {/* Per-Collection Breakdown */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-[#334155]">
                  Phân bổ dung lượng theo từng kho dữ liệu Firebase
                </h4>
                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#F1F5F9]">
                  {storageStats.collections.map((col) => (
                    <div
                      key={col.key}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: col.color }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#0F172A] truncate">
                            {col.label}
                          </div>
                          <div className="text-[11px] text-[#64748B] truncate">
                            {col.description}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <div className="text-xs font-semibold text-[#0F172A]">
                          {formatBytes(col.bytes)}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {col.count} mục · {col.sharePct}%
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Top Mailboxes inside Saved Emails */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-[#334155]">
                    Dung lượng kho thư đã lưu theo từng hòm thư ({savedEmails.length} thư)
                  </h4>
                  {savedEmails.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setModalTab('cleanup')}
                      className="text-xs font-semibold text-[#DC2626] hover:underline"
                    >
                      Dọn theo thời gian →
                    </button>
                  )}
                </div>

                {storageStats.topSavedMailboxes.length === 0 ? (
                  <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#64748B] text-center">
                    Kho thư lưu vĩnh viễn hiện đang trống (0 B).
                  </div>
                ) : (
                  <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#F1F5F9] max-h-[210px] overflow-y-auto">
                    {storageStats.topSavedMailboxes.map((mb) => {
                      const isDeletingThis = cleaningMailboxAddr === mb.address;
                      return (
                        <div
                          key={mb.address}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-mono font-semibold text-[#1D4ED8] truncate">
                              {mb.address}
                            </div>
                            <div className="text-[11px] text-[#64748B] truncate">
                              {mb.companyName || 'Chưa gắn tên công ty'} · {mb.count} thư ({mb.sharePct}%)
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-xs font-mono tabular-nums font-semibold text-[#0F172A]">
                              {formatBytes(mb.bytes)}
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(cleaningMailboxAddr)}
                              onClick={() => handleQuickCleanMailbox(mb.address, mb.emails)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{isDeletingThis ? 'Đang xóa...' : 'Dọn'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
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
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 flex items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC]/60 shrink-0">
          {modalTab === 'cleanup' ? (
            <>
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
                  Đóng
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
            </>
          ) : (
            <>
              <span className="text-[11.5px] text-[#64748B]">
                Số liệu ước tính theo chuẩn kích thước tài liệu & chỉ mục Firestore.
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors"
              >
                Đóng
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// --- 4. Compose / Reply / Forward Email Modal (Outbound via SMTP.dev) ---
export interface ComposeDraft {
  mode: 'new' | 'reply' | 'forward';
  fromMailboxId?: string;
  to?: string;
  subject?: string;
  body?: string;
}

interface ComposeEmailModalProps {
  isOpen: boolean;
  mailboxes: VirtualMailbox[];
  activeMailbox: VirtualMailbox | null;
  draft: ComposeDraft | null;
  hasBrevoKey: boolean;
  canOpenSettings: boolean;
  onOpenSettings?: () => void;
  onClose: () => void;
  onSend: (input: {
    mailbox: VirtualMailbox;
    fromName: string;
    to: string[];
    cc: string[];
    bcc: string[];
    subject: string;
    text: string;
    attachments: SendSmtpAttachmentInput[];
    saveCopyToArchive: boolean;
  }) => Promise<void>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TOTAL_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

function parseRecipientInput(raw: string): { valid: string[]; invalid: string[] } {
  const parts = raw
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  parts.forEach((p) => {
    if (EMAIL_RE.test(p)) {
      if (!valid.includes(p)) valid.push(p);
    } else {
      invalid.push(p);
    }
  });
  return { valid, invalid };
}

export const ComposeEmailModal: React.FC<ComposeEmailModalProps> = ({
  isOpen,
  mailboxes,
  activeMailbox,
  draft,
  hasBrevoKey,
  canOpenSettings,
  onOpenSettings,
  onClose,
  onSend,
}) => {
  const [fromMailboxId, setFromMailboxId] = useState('');
  const [fromName, setFromName] = useState('');
  const [toRaw, setToRaw] = useState('');
  const [ccRaw, setCcRaw] = useState('');
  const [bccRaw, setBccRaw] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saveCopyToArchive, setSaveCopyToArchive] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const initialMb =
      mailboxes.find((m) => m.docId === draft?.fromMailboxId) ||
      activeMailbox ||
      mailboxes[0] ||
      null;
    setFromMailboxId(initialMb?.docId || '');
    setFromName(initialMb?.companyName || '');
    setToRaw(draft?.to || '');
    setCcRaw('');
    setBccRaw('');
    setShowCcBcc(false);
    setSubject(draft?.subject || '');
    setBody(draft?.body || '');
    setFiles([]);
    setSaveCopyToArchive(false);
    setSending(false);
    setErrorMsg(null);
  }, [isOpen, draft, activeMailbox, mailboxes]);

  const selectedMailbox = useMemo(
    () => mailboxes.find((m) => m.docId === fromMailboxId) || null,
    [mailboxes, fromMailboxId]
  );

  const totalAttachmentBytes = useMemo(
    () => files.reduce((sum, f) => sum + f.size, 0),
    [files]
  );

  if (!isOpen) return null;

  const handleMailboxChange = (nextId: string) => {
    setFromMailboxId(nextId);
    const mb = mailboxes.find((m) => m.docId === nextId);
    if (mb) {
      setFromName(mb.companyName || '');
    }
  };

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    if (picked.length === 0) return;
    const nextList = [...files, ...picked];
    const nextBytes = nextList.reduce((sum, f) => sum + f.size, 0);
    if (nextBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      setErrorMsg('Tổng dung lượng tệp đính kèm không được vượt quá 10 MB.');
    } else {
      setErrorMsg(null);
      setFiles(nextList);
    }
    e.target.value = '';
  };

  const handleRemoveFile = (index: number) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMailbox) {
      setErrorMsg('Vui lòng chọn hòm thư ảo dùng để gửi đi.');
      return;
    }

    const parsedTo = parseRecipientInput(toRaw);
    const parsedCc = parseRecipientInput(ccRaw);
    const parsedBcc = parseRecipientInput(bccRaw);

    if (parsedTo.valid.length === 0) {
      setErrorMsg('Vui lòng nhập ít nhất 1 địa chỉ email người nhận hợp lệ ở mục "Đến".');
      return;
    }

    const allInvalid = [...parsedTo.invalid, ...parsedCc.invalid, ...parsedBcc.invalid];
    if (allInvalid.length > 0) {
      setErrorMsg(`Địa chỉ email không đúng định dạng: ${allInvalid.join(', ')}`);
      return;
    }

    if (!subject.trim()) {
      setErrorMsg('Vui lòng nhập tiêu đề thư.');
      return;
    }

    if (!body.trim() && files.length === 0) {
      setErrorMsg('Vui lòng nhập nội dung thư hoặc đính kèm ít nhất 1 tệp.');
      return;
    }

    setSending(true);
    setErrorMsg(null);
    try {
      const encodedAttachments: SendSmtpAttachmentInput[] = [];
      for (const file of files) {
        const contentBase64 = await fileToBase64(file);
        encodedAttachments.push({
          filename: file.name,
          contentType: file.type || 'application/octet-stream',
          contentBase64,
        });
      }

      await onSend({
        mailbox: selectedMailbox,
        fromName: fromName.trim(),
        to: parsedTo.valid,
        cc: parsedCc.valid,
        bcc: parsedBcc.valid,
        subject: subject.trim(),
        text: body,
        attachments: encodedAttachments,
        saveCopyToArchive,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể gửi email lúc này. Vui lòng thử lại.'
      );
    } finally {
      setSending(false);
    }
  };

  const modalTitle =
    draft?.mode === 'reply'
      ? 'Trả lời thư'
      : draft?.mode === 'forward'
        ? 'Chuyển tiếp thư'
        : 'Soạn thư mới';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compose-email-title"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <Send className="w-4 h-4" />
            </div>
            <div>
              <h3 id="compose-email-title" className="text-sm font-semibold text-[#0F172A]">
                {modalTitle}
              </h3>
              <p className="text-xs text-[#64748B]">
                {hasBrevoKey
                  ? 'Gửi mail thật ra Gmail và khách hàng qua cổng Brevo'
                  : 'Chế độ gửi nội bộ SMTP.dev (thêm khóa Brevo để gửi ra Gmail)'}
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {hasBrevoKey ? (
            <div className="px-3 py-2 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] text-xs text-[#15803D] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Đang gửi bằng <strong>Brevo</strong> — Hỗ trợ gửi trực tiếp tới Gmail và mọi email khách hàng bằng tên miền của bạn.
              </span>
            </div>
          ) : (
            <div className="px-3 py-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex flex-wrap items-center justify-between gap-2">
              <span className="leading-relaxed">
                Chưa gắn khóa API <strong>Brevo</strong>: SMTP.dev chỉ cho gửi nội bộ giữa các hòm thư ảo. Để gửi ra Gmail/khách hàng, hãy dán khóa API Brevo trong mục Cài đặt.
              </span>
              {canOpenSettings && onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className="px-2.5 py-1 text-[11.5px] font-semibold text-[#92400E] bg-white hover:bg-[#FEF3C7] border border-[#F59E0B] rounded-md transition-colors whitespace-nowrap"
                >
                  Cài đặt Brevo
                </button>
              )}
            </div>
          )}

          {/* From Mailbox + Display Name */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-7 space-y-1.5">
              <label className="block text-xs font-medium text-[#334155]">
                Gửi từ hòm thư <span className="text-[#DC2626]">*</span>
              </label>
              <select
                value={fromMailboxId}
                onChange={(e) => handleMailboxChange(e.target.value)}
                required
                className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#1D4ED8] font-medium focus:outline-none focus:border-[#1D4ED8]"
              >
                {mailboxes.map((mb) => (
                  <option key={mb.docId} value={mb.docId}>
                    {mb.address}
                    {mb.companyName ? ` — ${mb.companyName}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-5 space-y-1.5">
              <label className="block text-xs font-medium text-[#334155]">
                Tên hiển thị người gửi
              </label>
              <input
                type="text"
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
                placeholder="Tùy chọn (VD: Kế toán ABC)"
                className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
              />
            </div>
          </div>

          {/* To + CC/BCC Toggle */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-[#334155]">
                Đến (To) <span className="text-[#DC2626]">*</span>
              </label>
              <button
                type="button"
                onClick={() => setShowCcBcc((prev) => !prev)}
                className="text-[11.5px] font-medium text-[#1D4ED8] hover:underline"
              >
                {showCcBcc ? 'Ẩn CC / BCC' : '+ Thêm CC / BCC'}
              </button>
            </div>
            <input
              type="text"
              value={toRaw}
              onChange={(e) => setToRaw(e.target.value)}
              placeholder="nguoinhan@gmail.com (nhiều địa chỉ cách nhau bằng dấu phẩy)"
              required
              className="w-full px-3 py-2 text-[13px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          {showCcBcc && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#334155]">
                  CC (Đồng gửi)
                </label>
                <input
                  type="text"
                  value={ccRaw}
                  onChange={(e) => setCcRaw(e.target.value)}
                  placeholder="cc@example.com"
                  className="w-full px-3 py-2 text-[12.5px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#334155]">
                  BCC (Đồng gửi ẩn)
                </label>
                <input
                  type="text"
                  value={bccRaw}
                  onChange={(e) => setBccRaw(e.target.value)}
                  placeholder="bcc@example.com"
                  className="w-full px-3 py-2 text-[12.5px] font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>
            </div>
          )}

          {/* Subject */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Tiêu đề <span className="text-[#DC2626]">*</span>
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Nhập tiêu đề email..."
              required
              className="w-full px-3 py-2 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>

          {/* Body */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#334155]">
              Nội dung thư
            </label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={8}
              placeholder="Nhập nội dung cần gửi..."
              className="w-full px-3 py-2.5 text-[13px] bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] leading-relaxed focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15 resize-y"
            />
          </div>

          {/* Attachments */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] border border-[#CBD5E1] rounded-lg cursor-pointer transition-colors">
                <Paperclip className="w-3.5 h-3.5" />
                <span>Đính kèm tệp (PDF, XML, Excel, ảnh...)</span>
                <input
                  type="file"
                  multiple
                  onChange={handleFilesSelected}
                  className="hidden"
                />
              </label>
              {files.length > 0 && (
                <span className="text-[11.5px] font-mono tabular-nums text-[#64748B]">
                  {files.length} tệp · {formatBytes(totalAttachmentBytes)} / 10 MB
                </span>
              )}
            </div>

            {files.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {files.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="inline-flex items-center gap-2 px-2.5 py-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-xs text-[#334155]"
                  >
                    <span className="truncate max-w-[200px] font-medium">{file.name}</span>
                    <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                      {formatBytes(file.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveFile(idx)}
                      aria-label={`Bỏ tệp ${file.name}`}
                      className="text-[#94A3B8] hover:text-[#DC2626]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-[#475569] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveCopyToArchive}
              onChange={(e) => setSaveCopyToArchive(e.target.checked)}
              className="rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
            />
            <span>Lưu bản sao thư đã gửi vào kho lưu trữ Firebase (có thể xóa dọn bất kỳ lúc nào)</span>
          </label>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C] leading-relaxed">
              {errorMsg}
            </div>
          )}

          <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-lg transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending ? 'Đang gửi thư...' : 'Gửi thư ngay'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
