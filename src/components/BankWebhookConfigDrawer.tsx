import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FileJson,
  FlaskConical,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react';
import { BankWebhookStatusInfo, NormalizedBankWebhookEvent } from '../types';
import {
  fetchBankWebhookStatus,
  importBankWebhookJson,
  ReconcilableDebtCandidate,
  simulateBankWebhook,
} from '../utils/bankWebhookApi';
import { formatFee } from '../utils/formatters';

interface BankWebhookConfigDrawerProps {
  isOpen: boolean;
  onClose: () => void;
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
  openDebtCandidates,
  onEventsImported,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>('setup');
  const [statusInfo, setStatusInfo] = useState<BankWebhookStatusInfo | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  const loadStatus = async () => {
    setLoadingStatus(true);
    try {
      const info = await fetchBankWebhookStatus();
      setStatusInfo(info);
    } catch (err) {
      onNotify(
        'Không thể kiểm tra trạng thái Webhook',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void loadStatus();
  }, [isOpen]);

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

  const webhookUrl =
    statusInfo?.webhookUrl || `${window.location.origin}/api/webhooks/bankopenapi`;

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
      const result = await simulateBankWebhook({
        amount: numericAmount,
        content: simContent.trim(),
        reference: simReference.trim(),
        accountNumber: simAccount.trim(),
        eventType: simEventType,
      });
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
      const res = await importBankWebhookJson(rawJsonText.trim());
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
              Chuẩn Standard Webhooks (HMAC-SHA256) · Chống trùng theo webhook-id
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
              {/* Server verification status */}
              <div className="pb-5 border-b border-[#E2E8F0] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#334155]">
                    Trạng thái xác thực chữ ký trên máy chủ
                  </span>
                  <button
                    type="button"
                    onClick={loadStatus}
                    disabled={loadingStatus}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
                    />
                    <span>Kiểm tra lại</span>
                  </button>
                </div>

                {statusInfo?.configured ? (
                  <div className="p-3.5 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] flex items-start gap-3">
                    <ShieldCheck className="w-5 h-5 text-[#16A34A] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#166534] space-y-1">
                      <div className="font-semibold">
                        Đã cấu hình BANKOPENAPI_WEBHOOK_SECRET trên máy chủ
                      </div>
                      <p className="text-[#15803D] leading-relaxed">
                        Mọi sự kiện gửi từ BankOpenAPI sẽ được kiểm tra chữ ký{' '}
                        <code className="font-mono">webhook-signature</code> và cửa sổ chống phát lại 5 phút trước khi lưu.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-[#D97706] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#92400E] space-y-1">
                      <div className="font-semibold">
                        Chưa thiết lập Signing Secret (BANKOPENAPI_WEBHOOK_SECRET)
                      </div>
                      <p className="leading-relaxed">
                        Để nhận giao dịch thật từ BankOpenAPI, hãy thêm biến môi trường bí mật{' '}
                        <code className="font-mono font-semibold">BANKOPENAPI_WEBHOOK_SECRET</code>{' '}
                        với giá trị <code className="font-mono">whsec_...</code> trong phần Cài đặt Secrets của ứng dụng. Bạn vẫn có thể dùng tab{' '}
                        <strong>Test Webhook</strong> để chạy thử toàn bộ luồng đối soát ngay lúc này.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Endpoint URL */}
              <div className="pb-5 border-b border-[#E2E8F0] space-y-2.5">
                <label className="block text-xs font-semibold text-[#334155]">
                  URL Endpoint Webhook (dán vào Dashboard BankOpenAPI)
                </label>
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
                  Phương thức <span className="font-mono text-[#334155]">POST</span> · Định dạng{' '}
                  <span className="font-mono text-[#334155]">application/json</span> · Hỗ trợ xoay vòng Secret 24 giờ theo chuẩn Standard Webhooks.
                </p>
              </div>

              {/* 3-step setup guide */}
              <div className="pb-5 border-b border-[#E2E8F0] space-y-3">
                <h3 className="text-xs font-semibold text-[#334155]">
                  Hướng dẫn thiết lập trên BankOpenAPI (3 bước)
                </h3>
                <ol className="space-y-2.5 text-xs text-[#334155] leading-relaxed">
                  <li className="flex items-start gap-2.5">
                    <span className="font-mono text-[11px] font-semibold text-[#1D4ED8] mt-0.5 shrink-0">
                      01.
                    </span>
                    <span>
                      Đăng nhập bảng điều khiển <strong>BankOpenAPI</strong>, mở mục{' '}
                      <strong>Webhook → Thêm Endpoint</strong> và dán URL Endpoint ở trên.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="font-mono text-[11px] font-semibold text-[#1D4ED8] mt-0.5 shrink-0">
                      02.
                    </span>
                    <span>
                      Chọn các sự kiện cần theo dõi:{' '}
                      <code className="font-mono text-[#0F172A]">transaction.received</code> (biến động tiền vào) và/hoặc{' '}
                      <code className="font-mono text-[#0F172A]">payment_request.paid</code> (thanh toán VietQR).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="font-mono text-[11px] font-semibold text-[#1D4ED8] mt-0.5 shrink-0">
                      03.
                    </span>
                    <span>
                      Sao chép <strong>Signing Secret</strong> (bắt đầu bằng{' '}
                      <code className="font-mono text-[#0F172A]">whsec_...</code>) và lưu vào biến{' '}
                      <code className="font-mono text-[#0F172A]">BANKOPENAPI_WEBHOOK_SECRET</code> trong phần{' '}
                      <strong>Settings → Secrets</strong>. Khóa bí mật không bao giờ lộ xuống trình duyệt.
                    </span>
                  </li>
                </ol>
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
                Công cụ này tạo một sự kiện chuẩn BankOpenAPI, <strong>ký mã hóa HMAC-SHA256 thật trên máy chủ</strong>, xác thực chữ ký Standard Webhooks và đẩy vào bảng Giao dịch Ngân hàng (gắn nhãn <em>Thử nghiệm</em>, có thể xóa sau khi kiểm tra).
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
