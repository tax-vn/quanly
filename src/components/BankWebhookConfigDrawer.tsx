import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ExternalLink,
  FileJson,
  FlaskConical,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react';
import {
  BankWebhookStatusInfo,
  MemberRole,
  NormalizedBankWebhookEvent,
} from '../types';
import {
  fetchBankWebhookStatus,
  importBankWebhookJson,
  normalizeBankWebhookBridgeUrl,
  ReconcilableDebtCandidate,
  simulateBankWebhook,
  StaticHostingWebhookError,
} from '../utils/bankWebhookApi';
import { buildCloudflareBankWebhookWorkerCode } from '../utils/cloudflareBankWebhookWorkerTemplate';
import { formatFee } from '../utils/formatters';

interface BankWebhookConfigDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  userRole: MemberRole;
  webhookBridgeUrl: string;
  onSaveWebhookBridgeUrl: (bridgeUrl: string) => Promise<void>;
  openDebtCandidates: ReconcilableDebtCandidate[];
  onEventsImported: (events: NormalizedBankWebhookEvent[]) => Promise<number>;
  onNotify: (
    title: string,
    tone?: 'success' | 'error' | 'warning' | 'info',
    description?: string
  ) => void;
}

type DrawerTab = 'setup' | 'simulate' | 'import_json';

export const BankWebhookConfigDrawer: React.FC<BankWebhookConfigDrawerProps> = ({
  isOpen,
  onClose,
  userRole,
  webhookBridgeUrl,
  onSaveWebhookBridgeUrl,
  openDebtCandidates,
  onEventsImported,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>('setup');
  const [statusInfo, setStatusInfo] = useState<BankWebhookStatusInfo | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [isStaticHosting, setIsStaticHosting] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Bridge URL config state
  const [bridgeInput, setBridgeInput] = useState(webhookBridgeUrl || '');
  const [isSavingBridge, setIsSavingBridge] = useState(false);
  const [showWorkerGuide, setShowWorkerGuide] = useState(false);

  // Simulator form state
  const [selectedCandidateKey, setSelectedCandidateKey] = useState('');
  const [simAmount, setSimAmount] = useState('1500000');
  const [simContent, setSimContent] = useState('');
  const [simReference, setSimReference] = useState('');
  const [simAccount, setSimAccount] = useState('19036888999012');
  const [simEventType, setSimEventType] = useState<
    'transaction.received' | 'payment_request.paid'
  >('transaction.received');
  const [isSimulating, setIsSimulating] = useState(false);

  // Manual JSON import state
  const [rawJsonText, setRawJsonText] = useState('');
  const [isImportingJson, setIsImportingJson] = useState(false);

  useEffect(() => {
    setBridgeInput(webhookBridgeUrl || '');
  }, [webhookBridgeUrl, isOpen]);

  const loadStatus = async (overrideBridge?: string) => {
    const activeBridge =
      overrideBridge !== undefined ? overrideBridge : webhookBridgeUrl;
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const info = await fetchBankWebhookStatus(activeBridge);
      setStatusInfo(info);
      setIsStaticHosting(false);
    } catch (err) {
      setStatusInfo(null);
      if (err instanceof StaticHostingWebhookError) {
        setIsStaticHosting(true);
        setShowWorkerGuide(true);
        setStatusError(err.message);
      } else {
        setIsStaticHosting(false);
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể kết nối tới cầu nối Webhook.';
        setStatusError(msg);
      }
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadStatus();
  }, [isOpen, webhookBridgeUrl]);

  // Pre-fill simulator with first open debt candidate if empty
  useEffect(() => {
    if (!isOpen) return;
    if (!simContent && openDebtCandidates.length > 0) {
      const first = openDebtCandidates[0];
      setSelectedCandidateKey(first.key);
      setSimAmount(String(first.remainingDebt || first.totalFee || 1500000));
      setSimContent(`MST ${first.mst} thanh toan ${first.label}`);
      setSimReference(first.reconciliationCode);
    } else if (!simContent) {
      setSimContent('MST 0101234567 thanh toan phi dich vu ke toan');
      setSimReference('KT0101234567');
    }
  }, [isOpen, openDebtCandidates, simContent]);

  if (!isOpen) return null;

  const normalizedSavedBridge = (() => {
    try {
      return normalizeBankWebhookBridgeUrl(webhookBridgeUrl);
    } catch {
      return '';
    }
  })();

  const webhookUrl = statusInfo?.webhookUrl
    ? statusInfo.webhookUrl
    : normalizedSavedBridge
    ? `${normalizedSavedBridge}/api/webhooks/bankopenapi`
    : isStaticHosting
    ? ''
    : `${window.location.origin}/api/webhooks/bankopenapi`;

  const copyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify(`Đã sao chép ${label}`, 'success');
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      onNotify('Không thể sao chép vào clipboard', 'error');
    }
  };

  const handleCopyWorkerCode = () => {
    const code = buildCloudflareBankWebhookWorkerCode();
    void copyText('worker_code', code, 'mã Cloudflare Worker BankOpenAPI');
  };

  const handleSaveBridge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (userRole !== 'admin') {
      onNotify('Chỉ Quản trị viên (Admin) mới được đổi đường dẫn cầu nối', 'warning');
      return;
    }

    let cleanUrl = '';
    try {
      cleanUrl = normalizeBankWebhookBridgeUrl(bridgeInput);
    } catch (err) {
      onNotify(
        'Đường dẫn cầu nối chưa hợp lệ',
        'error',
        err instanceof Error ? err.message : undefined
      );
      return;
    }

    setIsSavingBridge(true);
    try {
      // Verify reachability before saving when non-empty
      if (cleanUrl) {
        const info = await fetchBankWebhookStatus(cleanUrl);
        setStatusInfo(info);
        setIsStaticHosting(false);
        setStatusError(null);
      }
      await onSaveWebhookBridgeUrl(cleanUrl);
      setBridgeInput(cleanUrl);
      if (!cleanUrl) {
        await loadStatus('');
      }
      onNotify(
        cleanUrl
          ? 'Đã kết nối & lưu cầu nối Webhook thành công'
          : 'Đã xóa cầu nối tùy chỉnh',
        'success',
        cleanUrl
          ? `URL Endpoint mới: ${cleanUrl}/api/webhooks/bankopenapi`
          : 'Hệ thống sẽ sử dụng máy chủ mặc định.'
      );
    } catch (err) {
      onNotify(
        'Không thể kết nối cầu nối Webhook',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsSavingBridge(false);
    }
  };

  const handleSelectCandidate = (key: string) => {
    setSelectedCandidateKey(key);
    const cand = openDebtCandidates.find((c) => c.key === key);
    if (!cand) return;
    setSimAmount(String(cand.remainingDebt || cand.totalFee || 1000000));
    setSimContent(`MST ${cand.mst} chuyen khoan ${cand.label}`);
    setSimReference(cand.reconciliationCode);
  };

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(simAmount.replace(/[^\d]/g, ''));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      onNotify('Số tiền thử nghiệm phải lớn hơn 0', 'warning');
      return;
    }
    if (!simContent.trim()) {
      onNotify('Vui lòng nhập nội dung chuyển khoản thử nghiệm', 'warning');
      return;
    }

    setIsSimulating(true);
    try {
      const result = await simulateBankWebhook(
        {
          amount: numericAmount,
          content: simContent.trim(),
          reference: simReference.trim(),
          accountNumber: simAccount.trim(),
          eventType: simEventType,
        },
        webhookBridgeUrl
      );
      await onEventsImported([result.event]);
      await loadStatus();
      onNotify(
        'Đã nhận giao dịch Webhook thử nghiệm',
        'success',
        `Xác thực chữ ký Standard Webhooks thành công · +${formatFee(result.event.amount)} đ`
      );
      onClose();
    } catch (err) {
      onNotify(
        'Không thể chạy thử nghiệm Webhook',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsSimulating(false);
    }
  };

  const handleImportJson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawJsonText.trim()) {
      onNotify('Vui lòng dán nội dung JSON từ nhật ký BankOpenAPI', 'warning');
      return;
    }
    setIsImportingJson(true);
    try {
      const res = await importBankWebhookJson(rawJsonText.trim(), webhookBridgeUrl);
      const synced = await onEventsImported(res.events);
      await loadStatus();
      onNotify(
        'Đã nhập dữ liệu JSON Webhook',
        'success',
        `Thêm mới ${synced} giao dịch vào danh sách chờ đối soát.`
      );
      setRawJsonText('');
      onClose();
    } catch (err) {
      onNotify(
        'Lỗi nhập JSON Webhook',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsImportingJson(false);
    }
  };

  const samplePayload = JSON.stringify(
    {
      type: 'transaction.received',
      id: 'evt_6Hs1Nc8Vr3Kq5Wm2Zt9Ld4Jp',
      data: {
        id: 'txn_8Jd3Rv6Ty1Lm9Qc4Wn7Bp2Xk',
        amount: 2500000,
        content: 'MST 0101234567 thanh toan phi ke toan',
        reference: 'KT0101234567',
        accountNumber: '19036888999012',
        transactedAt: new Date().toISOString(),
      },
    },
    null,
    2
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-[#0F172A]/40 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Cấu hình Webhook BankOpenAPI"
        className="relative z-10 w-full max-w-xl bg-white h-full border-l border-[#E2E8F0] shadow-xl flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#0F172A] truncate">
              Kết nối Webhook BankOpenAPI
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Chuẩn Standard Webhooks (HMAC-SHA256) · Hỗ trợ cả GitHub Pages &amp; Máy chủ riêng
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng ngăn kéo cấu hình"
            className="p-2 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] shrink-0">
          <div className="grid grid-cols-3 gap-1 p-1 bg-[#E2E8F0]/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'setup'
                  ? 'bg-white text-[#1D4ED8] shadow-xs font-semibold'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Webhook className="w-3.5 h-3.5 shrink-0" />
              <span>Cài đặt</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('simulate')}
              className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'simulate'
                  ? 'bg-white text-[#1D4ED8] shadow-xs font-semibold'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5 shrink-0" />
              <span>Test Webhook</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('import_json')}
              className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'import_json'
                  ? 'bg-white text-[#1D4ED8] shadow-xs font-semibold'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <FileJson className="w-3.5 h-3.5 shrink-0" />
              <span>Nhập JSON</span>
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {activeTab === 'setup' && (
            <>
              {/* Bridge URL section (essential for GitHub Pages / custom static domains) */}
              <form
                onSubmit={handleSaveBridge}
                className="pb-5 border-b border-[#E2E8F0] space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#334155]">
                    Cầu nối nhận Webhook (dành cho tên miền GitHub Pages)
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowWorkerGuide((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D4ED8] hover:text-[#1E40AF] shrink-0"
                  >
                    <span>Hướng dẫn tạo miễn phí (4 bước)</span>
                    {showWorkerGuide ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {isStaticHosting && !normalizedSavedBridge && (
                  <div className="p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#991B1B] space-y-1 leading-relaxed">
                      <div className="font-semibold">
                        Vì sao BankOpenAPI báo lỗi HTTP 405 trên tên miền này?
                      </div>
                      <p>
                        Trang <span className="font-mono font-semibold">{window.location.hostname}</span> đang chạy trên{' '}
                        <strong>GitHub Pages (web tĩnh)</strong> nên máy chủ GitHub từ chối mọi request{' '}
                        <code className="font-mono">POST</code> (trả về HTTP 405). Hãy tạo cầu nối{' '}
                        <strong>Cloudflare Worker miễn phí</strong> bên dưới (mất ~2 phút) và dán link{' '}
                        <code className="font-mono">https://...workers.dev</code> vào ô này.
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Globe className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="url"
                      value={bridgeInput}
                      onChange={(e) => setBridgeInput(e.target.value)}
                      disabled={userRole !== 'admin'}
                      placeholder="https://bank-webhook.xxx.workers.dev"
                      className="w-full pl-9 pr-3 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                    />
                  </div>
                  {userRole === 'admin' && (
                    <button
                      type="submit"
                      disabled={isSavingBridge}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      {isSavingBridge ? 'Đang kiểm tra...' : 'Kiểm tra & Lưu'}
                    </button>
                  )}
                </div>

                <p className="text-[11px] text-[#64748B] leading-relaxed">
                  {userRole === 'admin'
                    ? 'Để trống nếu ứng dụng đang chạy trực tiếp trên máy chủ Node/Cloud Run. Khi chạy trên GitHub Pages, bắt buộc dán link Cloudflare Worker.'
                    : 'Chỉ Quản trị viên (Admin) mới có quyền thay đổi đường dẫn cầu nối Webhook.'}
                </p>

                {showWorkerGuide && (
                  <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] space-y-2.5 text-xs text-[#334155]">
                    <div className="font-semibold text-[#0F172A]">
                      Thiết lập Cloudflare Worker nhận BankOpenAPI Webhook (Miễn phí, làm 1 lần):
                    </div>
                    <ol className="list-decimal pl-4 space-y-2 text-[11.5px] leading-relaxed text-[#475569]">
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
                        → chọn <strong>Workers &amp; Pages → Create → Create Worker</strong> → đặt tên (VD:{' '}
                        <code className="font-mono text-[#0F172A]">bank-webhook</code>) → bấm{' '}
                        <strong>Deploy</strong> → bấm <strong>Edit code</strong>, xóa hết code mẫu, dán mã bên dưới vào rồi bấm{' '}
                        <strong>Deploy</strong>.
                      </li>
                      <li>
                        Sao chép link Worker (dạng{' '}
                        <code className="font-mono text-[#0F172A]">
                          https://bank-webhook.xxx.workers.dev
                        </code>
                        ), dán vào ô <strong>Cầu nối nhận Webhook</strong> phía trên và bấm{' '}
                        <strong>Kiểm tra &amp; Lưu</strong>.
                      </li>
                      <li>
                        Sao chép <strong>URL Endpoint Webhook</strong> vừa tạo bên dưới (đuôi{' '}
                        <code className="font-mono text-[#0F172A]">/api/webhooks/bankopenapi</code>) dán vào{' '}
                        <strong>BankOpenAPI → Thêm endpoint → Kiểm tra URL</strong> (sẽ báo thông HTTP 200 ngay) và lưu endpoint.
                      </li>
                      <li>
                        Trong Cloudflare Worker, mở <strong>Settings</strong> để thêm các mục sau:
                        <div className="mt-1 pl-2 border-l-2 border-[#CBD5E1] space-y-1.5 text-[#334155]">
                          <div>
                            • <strong>Variables and Secrets → Add Secret</strong>: Tên{' '}
                            <code className="font-mono font-semibold text-[#0F172A]">
                              BANKOPENAPI_WEBHOOK_SECRET
                            </code>{' '}
                            = khóa <code className="font-mono">whsec_...</code> lấy từ mục Webhook trên BankOpenAPI.
                          </div>
                          <div>
                            • <strong>Variables and Secrets → Add Secret (Khuyến nghị)</strong>: Tên{' '}
                            <code className="font-mono font-semibold text-[#0F172A]">
                              BANKOPENAPI_API_KEY
                            </code>{' '}
                            = khóa <code className="font-mono">boa_live_...</code> lấy từ mục API Keys trên BankOpenAPI để nút <strong>Đồng bộ hộp thư</strong> kéo được cả các giao dịch đã về trước đó.
                          </div>
                          <div>
                            • <strong>Bindings → Add KV Namespace (Bắt buộc cho Webhook)</strong>: tạo 1 KV miễn phí tại{' '}
                            <em>Storage &amp; Databases → KV</em> rồi gắn vào Worker với Variable name chính xác là{' '}
                            <code className="font-mono font-semibold text-[#0F172A]">BANK_INBOX</code>. Nếu chưa gắn KV, giao dịch đẩy vào RAM tạm sẽ bị xóa khi Worker ngủ.
                          </div>
                        </div>
                      </li>
                    </ol>
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={handleCopyWorkerCode}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                          copiedKey === 'worker_code'
                            ? 'bg-[#F0FDF4] text-[#15803D] border-[#86EFAC]'
                            : 'bg-white text-[#1D4ED8] hover:bg-[#EFF6FF] border-[#BFDBFE]'
                        }`}
                      >
                        {copiedKey === 'worker_code' ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Đã sao chép mã Cloudflare Worker mới nhất!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Sao chép mã Cloudflare Worker (bản mới)</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </form>

              {/* Server verification status */}
              <div className="pb-5 border-b border-[#E2E8F0] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#334155]">
                    Trạng thái kết nối &amp; chẩn đoán đồng bộ
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadStatus()}
                    disabled={loadingStatus}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
                    />
                    <span>Kiểm tra lại</span>
                  </button>
                </div>

                {statusError && !statusInfo ? (
                  <div className="p-3.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#92400E] leading-relaxed">
                      <div className="font-semibold">Chưa kết nối được cầu nối Webhook</div>
                      <p className="mt-0.5">{statusError}</p>
                    </div>
                  </div>
                ) : statusInfo?.configured ? (
                  <div className="p-3.5 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#166534] space-y-1">
                      <div className="font-semibold">
                        Đã bật xác thực Webhook (
                        {statusInfo.runtime === 'cloudflare-worker'
                          ? 'Cloudflare Worker'
                          : 'Máy chủ Node'}
                        ) · Hộp thư hiện có {statusInfo.inboxCount} giao dịch
                      </div>
                      <p className="text-[#15803D] leading-relaxed">
                        Đã có <code className="font-mono">BANKOPENAPI_WEBHOOK_SECRET</code>
                        {statusInfo.apiKeyConfigured
                          ? ' và đã bật kéo lịch sử qua BANKOPENAPI_API_KEY.'
                          : '.'}
                      </p>
                    </div>
                  </div>
                ) : statusInfo ? (
                  <div className="p-3.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#92400E] space-y-1">
                      <div className="font-semibold">
                        Cầu nối đã thông · Chưa thêm Signing Secret (BANKOPENAPI_WEBHOOK_SECRET)
                      </div>
                      <p className="leading-relaxed">
                        Bạn đã có thể bấm <strong>Kiểm tra URL</strong> trên BankOpenAPI ngay bây giờ. Sau khi tạo xong endpoint trên BankOpenAPI, hãy lưu khóa{' '}
                        <code className="font-mono">whsec_...</code> vào biến bí mật{' '}
                        <code className="font-mono font-semibold">BANKOPENAPI_WEBHOOK_SECRET</code>{' '}
                        {statusInfo.runtime === 'cloudflare-worker'
                          ? 'trong Cloudflare Worker → Settings → Variables and Secrets.'
                          : 'trong Settings → Secrets của ứng dụng.'}
                      </p>
                    </div>
                  </div>
                ) : null}

                {statusInfo?.runtime === 'cloudflare-worker' && statusInfo.kvBound === false && (
                  <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] flex items-start gap-2.5 text-xs text-[#991B1B]">
                    <Database className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                    <div className="leading-relaxed">
                      <strong>Chưa gắn bộ nhớ KV (BANK_INBOX):</strong> Đây là nguyên nhân phổ biến nhất khiến giao dịch đã về BankOpenAPI nhưng bấm <em>Đồng bộ hộp thư</em> không thấy! Hãy vào Cloudflare → Worker → <em>Settings → Bindings → Add KV Namespace</em> đặt tên biến là{' '}
                      <code className="font-mono font-semibold">BANK_INBOX</code>.
                    </div>
                  </div>
                )}

                {statusInfo && statusInfo.apiKeyConfigured === false && (
                  <div className="p-3 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] flex items-start gap-2.5 text-xs text-[#1E3A8A]">
                    <KeyRound className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" />
                    <div className="leading-relaxed">
                      <strong>Muốn đồng bộ cả các giao dịch đã chuyển trước đó?</strong> Thêm Secret{' '}
                      <code className="font-mono font-semibold">BANKOPENAPI_API_KEY</code> (khóa{' '}
                      <code className="font-mono">boa_live_...</code> từ BankOpenAPI) vào{' '}
                      {statusInfo.runtime === 'cloudflare-worker'
                        ? 'Cloudflare Worker (và cập nhật mã Worker bản mới nhất ở trên)'
                        : 'Settings → Secrets'}
                      . Khi đó mỗi lần bấm <strong>Đồng bộ hộp thư</strong> hệ thống sẽ kéo trực tiếp danh sách tiền vào từ BankOpenAPI.
                    </div>
                  </div>
                )}

                {statusInfo && statusInfo.recentLogs && statusInfo.recentLogs.length > 0 && (
                  <div className="rounded-lg border border-[#E2E8F0] overflow-hidden">
                    <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569] flex items-center justify-between">
                      <span>Nhật ký Webhook gửi tới cầu nối gần nhất</span>
                      <span className="font-mono text-[#64748B]">
                        {statusInfo.recentLogs.length} bản ghi
                      </span>
                    </div>
                    <div className="divide-y divide-[#F1F5F9] max-h-40 overflow-y-auto">
                      {statusInfo.recentLogs.slice(0, 8).map((log, idx) => {
                        const isOk = log.status >= 200 && log.status < 300;
                        const timeStr = (() => {
                          const d = new Date(log.atIso);
                          return Number.isNaN(d.getTime())
                            ? log.atIso
                            : `${String(d.getHours()).padStart(2, '0')}:${String(
                                d.getMinutes()
                              ).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')} ${String(
                                d.getDate()
                              ).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
                        })();
                        return (
                          <div
                            key={`${log.atIso}_${idx}`}
                            className="px-3 py-2 text-[11px] flex items-start justify-between gap-2 bg-white"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`font-mono font-semibold ${
                                    isOk ? 'text-[#16A34A]' : 'text-[#DC2626]'
                                  }`}
                                >
                                  HTTP {log.status}
                                </span>
                                <span className="font-mono text-[#334155]">
                                  {log.eventType || 'webhook'}
                                </span>
                                {log.amount > 0 && (
                                  <span className="font-mono font-semibold text-[#0F172A]">
                                    +{formatFee(log.amount)}đ
                                  </span>
                                )}
                              </div>
                              <div className="text-[#64748B] mt-0.5 truncate" title={log.reason}>
                                {log.reason}
                              </div>
                            </div>
                            <span className="font-mono text-[10.5px] text-[#94A3B8] shrink-0">
                              {timeStr}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Endpoint URL */}
              <div className="pb-5 border-b border-[#E2E8F0] space-y-2.5">
                <label className="block text-xs font-semibold text-[#334155]">
                  URL Endpoint Webhook (dán vào BankOpenAPI → Thêm endpoint)
                </label>
                {webhookUrl ? (
                  <>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={webhookUrl}
                        className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('url', webhookUrl, 'URL Webhook')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'url' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            <span>Đã chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-[#64748B]" />
                            <span>Sao chép</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-[11.5px] text-[#64748B] leading-relaxed">
                      Phương thức <span className="font-mono text-[#334155]">POST</span> · Sự kiện nên chọn:{' '}
                      <span className="font-mono text-[#334155]">transaction.received</span>,{' '}
                      <span className="font-mono text-[#334155]">payment_request.paid</span>.
                    </p>
                  </>
                ) : (
                  <div className="p-3 rounded-lg bg-[#F8FAFC] border border-dashed border-[#CBD5E1] text-xs text-[#64748B] leading-relaxed">
                    Hãy dán và lưu <strong>Cầu nối nhận Webhook (Cloudflare Worker)</strong> ở mục đầu tiên để sinh ra URL Endpoint hỗ trợ <code className="font-mono">POST</code> hợp lệ cho BankOpenAPI.
                  </div>
                )}
              </div>

              {/* Reconciliation syntax conventions */}
              <div className="space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#334155]">
                  <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
                  <span>Cú pháp nội dung chuyển khoản giúp nhận diện tự động</span>
                </div>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  Hệ thống tự động quét <strong>Mã số thuế 10–13 số</strong> (có hoặc không có dấu gạch ngang) và <strong>mã đối soát</strong> trong nội dung chuyển khoản của khách hàng:
                </p>
                <div className="space-y-2 text-xs">
                  <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-[#0F172A] truncate">
                        MST 0101234567 phi ke toan Q4
                      </div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Ghi trực tiếp MST công ty — tự động khớp cả Công nợ Kế toán &amp; Hồ sơ
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyText('ex1', 'MST 0101234567 phi ke toan Q4', 'cú pháp mẫu')
                      }
                      className="text-xs font-medium text-[#1D4ED8] hover:underline shrink-0"
                    >
                      {copiedKey === 'ex1' ? 'Đã chép' : 'Chép'}
                    </button>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-[#0F172A] truncate">
                        KT0101234567-2026Q4 chuyen khoan
                      </div>
                      <div className="text-[11px] text-[#64748B] mt-0.5">
                        Kèm mã đối soát kỳ thu — khớp chính xác đúng kỳ công nợ
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyText('ex2', 'KT0101234567-2026Q4 chuyen khoan', 'mã đối soát mẫu')
                      }
                      className="text-xs font-medium text-[#1D4ED8] hover:underline shrink-0"
                    >
                      {copiedKey === 'ex2' ? 'Đã chép' : 'Chép'}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'simulate' && (
            <form onSubmit={handleRunSimulation} className="space-y-4">
              <div className="p-3.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E3A8A] leading-relaxed">
                Công cụ này tạo một sự kiện chuẩn BankOpenAPI, <strong>ký mã hóa HMAC-SHA256 thật trên cầu nối/máy chủ</strong>, xác thực chữ ký Standard Webhooks và đẩy vào bảng Giao dịch Ngân hàng (gắn nhãn <em>Thử nghiệm</em>, có thể xóa sau khi kiểm tra).
              </div>

              {openDebtCandidates.length > 0 && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Chọn nhanh một khoản đang nợ để điền mẫu
                  </label>
                  <select
                    value={selectedCandidateKey}
                    onChange={(e) => handleSelectCandidate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  >
                    <option value="">-- Nhập thủ công --</option>
                    {openDebtCandidates.slice(0, 60).map((cand) => (
                      <option key={cand.key} value={cand.key}>
                        {cand.mst} · {cand.ten_cty} · {cand.label} (Nợ{' '}
                        {formatFee(cand.remainingDebt)}đ)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Loại sự kiện Webhook
                  </label>
                  <select
                    value={simEventType}
                    onChange={(e) =>
                      setSimEventType(
                        e.target.value as 'transaction.received' | 'payment_request.paid'
                      )
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  >
                    <option value="transaction.received">transaction.received</option>
                    <option value="payment_request.paid">payment_request.paid</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Số tiền nhận (VND)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    step={1000}
                    required
                    value={simAmount}
                    onChange={(e) => setSimAmount(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-[#334155]">
                  Nội dung chuyển khoản (content)
                </label>
                <textarea
                  rows={3}
                  required
                  value={simContent}
                  onChange={(e) => setSimContent(e.target.value)}
                  placeholder="Ví dụ: MST 0101234567 thanh toan phi ke toan Q4"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Mã tham chiếu (reference)
                  </label>
                  <input
                    type="text"
                    value={simReference}
                    onChange={(e) => setSimReference(e.target.value)}
                    placeholder="KT0101234567-2026Q4"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-[#334155]">
                    Số tài khoản nhận (accountNumber)
                  </label>
                  <input
                    type="text"
                    value={simAccount}
                    onChange={(e) => setSimAccount(e.target.value)}
                    placeholder="19036888999012"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={isSimulating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isSimulating ? 'Đang ký & gửi...' : 'Gửi giao dịch thử nghiệm'}</span>
                </button>
              </div>
            </form>
          )}

          {activeTab === 'import_json' && (
            <form onSubmit={handleImportJson} className="space-y-4">
              <div className="text-xs text-[#475569] leading-relaxed">
                Dán nguyên văn JSON của 1 sự kiện (hoặc mảng tối đa 50 sự kiện) sao chép từ mục{' '}
                <strong>Delivery Logs</strong> trên BankOpenAPI. Hệ thống tự động chống trùng theo{' '}
                <code className="font-mono text-[#0F172A]">id</code>.
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[#334155]">
                    Nội dung JSON Payload
                  </label>
                  <button
                    type="button"
                    onClick={() => setRawJsonText(samplePayload)}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    Chèn mẫu JSON BankOpenAPI
                  </button>
                </div>
                <textarea
                  rows={11}
                  value={rawJsonText}
                  onChange={(e) => setRawJsonText(e.target.value)}
                  placeholder={samplePayload}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] focus:outline-none focus:bg-white focus:border-[#1D4ED8]"
                />
              </div>

              <div className="pt-1 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-[#475569] bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isImportingJson}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg disabled:opacity-60"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  <span>{isImportingJson ? 'Đang nhập...' : 'Nhập vào danh sách đối soát'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </aside>
    </div>
  );
};
