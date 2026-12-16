import { auth } from '../firebase';
import {
  AccountingClient,
  AccountingDebt,
  BankAllocationTargetType,
  BankTransaction,
  BankWebhookStatusInfo,
  JobRecord,
  NormalizedBankWebhookEvent,
} from '../types';
import { normalizeMst } from './accountingHelpers';
import { getEffectiveProgress, getJobDebtInfo, removeVietnameseTones } from './formatters';

export class StaticHostingWebhookError extends Error {
  readonly isStaticHostingError = true;
  constructor(message: string) {
    super(message);
    this.name = 'StaticHostingWebhookError';
  }
}

export function normalizeBankWebhookBridgeUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      'Đường dẫn cầu nối Webhook không hợp lệ (cần bắt đầu bằng https://, ví dụ: https://bank-webhook.xxx.workers.dev).'
    );
  }

  const isLocal =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocal) {
    throw new Error('Đường dẫn cầu nối Webhook bắt buộc phải dùng giao thức bảo mật https://.');
  }

  const cleanPath = parsed.pathname
    .replace(/\/+$/, '')
    .replace(/\/api\/webhooks\/bankopenapi$/i, '')
    .replace(/\/api\/bank-webhooks\/(status|inbox|simulate|import-json)$/i, '');
  return `${parsed.origin}${cleanPath}`;
}

function buildBankWebhookEndpoint(routePath: string, bridgeBaseUrl?: string): string {
  const cleanBase = normalizeBankWebhookBridgeUrl(bridgeBaseUrl);
  if (!cleanBase) return routePath;
  return `${cleanBase}${routePath}`;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Phiên đăng nhập Google chưa sẵn sàng. Vui lòng tải lại trang.');
  }
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function parseWebhookApiResponse<T>(
  res: Response,
  hasCustomBridge: boolean,
  fallbackLabel: string
): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405 || res.status === 200) {
      if (hasCustomBridge) {
        throw new Error(
          'Đường dẫn cầu nối Webhook chưa đúng hoặc chưa Deploy mã Cloudflare Worker. Vui lòng kiểm tra lại link Worker.'
        );
      }
      throw new StaticHostingWebhookError(
        'Tên miền tĩnh (GitHub Pages) không hỗ trợ nhận request POST trực tiếp (lỗi HTTP 405). Hãy gắn cầu nối Cloudflare Worker miễn phí trong mục "Cấu hình & Test Webhook".'
      );
    }
    throw new Error(`${fallbackLabel} (HTTP ${res.status})`);
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(data.error || `${fallbackLabel} (HTTP ${res.status})`));
  }
  return data as T;
}

export async function fetchBankWebhookStatus(
  bridgeBaseUrl?: string
): Promise<BankWebhookStatusInfo> {
  const headers = await getAuthHeaders();
  const endpoint = buildBankWebhookEndpoint('/api/bank-webhooks/status', bridgeBaseUrl);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'GET',
      headers,
    });
  } catch {
    throw new Error(
      bridgeBaseUrl?.trim()
        ? 'Không thể kết nối tới đường dẫn cầu nối Webhook. Kiểm tra lại Worker đã Deploy đúng trên Cloudflare chưa.'
        : 'Không thể kết nối máy chủ Webhook.'
    );
  }
  const data = await parseWebhookApiResponse<Record<string, unknown>>(
    res,
    Boolean(bridgeBaseUrl?.trim()),
    'Không thể tải trạng thái Webhook'
  );
  const fallbackOrigin = bridgeBaseUrl?.trim()
    ? normalizeBankWebhookBridgeUrl(bridgeBaseUrl)
    : window.location.origin;
  return {
    configured: Boolean(data.configured),
    apiKeyConfigured:
      typeof data.apiKeyConfigured === 'boolean' ? data.apiKeyConfigured : undefined,
    kvBound: typeof data.kvBound === 'boolean' ? data.kvBound : undefined,
    runtime:
      data.runtime === 'cloudflare-worker' || data.runtime === 'node-server'
        ? data.runtime
        : undefined,
    endpointPath: String(data.endpointPath || '/api/webhooks/bankopenapi'),
    webhookUrl: String(data.webhookUrl || `${fallbackOrigin}/api/webhooks/bankopenapi`),
    inboxCount: typeof data.inboxCount === 'number' ? data.inboxCount : 0,
    lastReceivedAtIso:
      typeof data.lastReceivedAtIso === 'string' ? data.lastReceivedAtIso : null,
    recentLogs: Array.isArray(data.recentLogs)
      ? (data.recentLogs as BankWebhookStatusInfo['recentLogs'])
      : undefined,
  };
}

export async function fetchBankWebhookInbox(bridgeBaseUrl?: string): Promise<{
  configured: boolean;
  apiKeyConfigured?: boolean;
  kvBound?: boolean;
  apiPulledCount?: number;
  apiSyncError?: string | null;
  events: NormalizedBankWebhookEvent[];
}> {
  const headers = await getAuthHeaders();
  const endpoint = buildBankWebhookEndpoint('/api/bank-webhooks/inbox', bridgeBaseUrl);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'GET',
      headers,
    });
  } catch {
    throw new Error(
      bridgeBaseUrl?.trim()
        ? 'Không thể kết nối tới cầu nối Webhook để đồng bộ giao dịch.'
        : 'Không thể kết nối máy chủ để đồng bộ hộp thư Webhook.'
    );
  }
  const data = await parseWebhookApiResponse<Record<string, unknown>>(
    res,
    Boolean(bridgeBaseUrl?.trim()),
    'Không thể đồng bộ hộp thư Webhook'
  );
  const events = Array.isArray(data.events)
    ? (data.events as NormalizedBankWebhookEvent[])
    : [];
  return {
    configured: Boolean(data.configured),
    apiKeyConfigured:
      typeof data.apiKeyConfigured === 'boolean' ? data.apiKeyConfigured : undefined,
    kvBound: typeof data.kvBound === 'boolean' ? data.kvBound : undefined,
    apiPulledCount:
      typeof data.apiPulledCount === 'number' ? data.apiPulledCount : undefined,
    apiSyncError:
      typeof data.apiSyncError === 'string' ? data.apiSyncError : null,
    events,
  };
}

export async function simulateBankWebhook(
  input: {
    amount: number;
    content: string;
    reference?: string;
    accountNumber?: string;
    eventType?: 'transaction.received' | 'payment_request.paid';
  },
  bridgeBaseUrl?: string
): Promise<{
  usedConfiguredSecret: boolean;
  verified: boolean;
  event: NormalizedBankWebhookEvent;
}> {
  const headers = await getAuthHeaders();
  const endpoint = buildBankWebhookEndpoint('/api/bank-webhooks/simulate', bridgeBaseUrl);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error(
      bridgeBaseUrl?.trim()
        ? 'Không thể kết nối tới cầu nối Webhook để chạy thử nghiệm.'
        : 'Không thể kết nối máy chủ để giả lập Webhook.'
    );
  }
  const data = await parseWebhookApiResponse<Record<string, unknown>>(
    res,
    Boolean(bridgeBaseUrl?.trim()),
    'Không thể giả lập Webhook'
  );
  return {
    usedConfiguredSecret: Boolean(data.usedConfiguredSecret),
    verified: Boolean(data.verified),
    event: data.event as NormalizedBankWebhookEvent,
  };
}

export async function importBankWebhookJson(
  rawJson: string,
  bridgeBaseUrl?: string
): Promise<{
  importedCount: number;
  duplicateCount: number;
  events: NormalizedBankWebhookEvent[];
}> {
  const headers = await getAuthHeaders();
  const endpoint = buildBankWebhookEndpoint('/api/bank-webhooks/import-json', bridgeBaseUrl);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rawJson }),
    });
  } catch {
    throw new Error(
      bridgeBaseUrl?.trim()
        ? 'Không thể kết nối tới cầu nối Webhook để nhập JSON.'
        : 'Không thể kết nối máy chủ để nhập JSON Webhook.'
    );
  }
  const data = await parseWebhookApiResponse<Record<string, unknown>>(
    res,
    Boolean(bridgeBaseUrl?.trim()),
    'Không thể nhập JSON Webhook'
  );
  return {
    importedCount: typeof data.importedCount === 'number' ? data.importedCount : 0,
    duplicateCount: typeof data.duplicateCount === 'number' ? data.duplicateCount : 0,
    events: Array.isArray(data.events) ? (data.events as NormalizedBankWebhookEvent[]) : [],
  };
}

// --- SMART MST & PAYMENT CODE EXTRACTION ---

export interface ExtractedBankIdentifiers {
  detectedMst: string;
  detectedCode: string;
  mstCandidates: string[];
  codeCandidates: string[];
}

function canonicalMstDigits(mst: string): string {
  return mst.replace(/\D/g, '');
}

export function extractBankIdentifiers(
  content: string,
  reference = '',
  knownMsts?: Set<string>
): ExtractedBankIdentifiers {
  const combined = `${content || ''} ${reference || ''}`.trim();
  const mstCandidates: string[] = [];
  const seenMst = new Set<string>();

  const pushMst = (raw: string) => {
    const clean = normalizeMst(raw);
    if (!clean || seenMst.has(clean)) return;
    seenMst.add(clean);
    mstCandidates.push(clean);
  };

  // 1. Explicit 13-digit branch tax code with dash: 0101234567-001
  const dashedRe = /\b(\d{10}-\d{3})\b/g;
  let m: RegExpExecArray | null;
  while ((m = dashedRe.exec(combined)) !== null) {
    pushMst(m[1]);
  }

  // 2. Explicit MST keyword prefix: MST 0101234567 or MST:0101234567001
  const prefixedRe = /(?:MST|MASOTHUE|MA\s*SO\s*THUE)\s*[:.#-]?\s*(\d{10}(?:-?\d{3})?)/gi;
  while ((m = prefixedRe.exec(combined)) !== null) {
    const raw = m[1];
    if (raw.length === 13 && !raw.includes('-')) {
      pushMst(`${raw.slice(0, 10)}-${raw.slice(10)}`);
      pushMst(raw);
    } else {
      pushMst(raw);
    }
  }

  // 3. Standalone 10-digit or 13-digit numbers (skip Vietnamese mobile numbers 09/08/07/05/03 unless in knownMsts)
  const digitsRe = /(?<!\d)(\d{10}|\d{13})(?!\d)/g;
  const knownNormalized = new Set<string>();
  const knownDigitsOnly = new Map<string, string>();
  if (knownMsts) {
    knownMsts.forEach((km) => {
      const n = normalizeMst(km);
      if (!n) return;
      knownNormalized.add(n);
      knownDigitsOnly.set(canonicalMstDigits(n), n);
    });
  }

  while ((m = digitsRe.exec(combined)) !== null) {
    const token = m[1];
    const matchedKnown = knownDigitsOnly.get(token);
    if (matchedKnown) {
      pushMst(matchedKnown);
      continue;
    }
    if (token.length === 13) {
      pushMst(`${token.slice(0, 10)}-${token.slice(10)}`);
      continue;
    }
    // Avoid mistaking 10-digit mobile phone numbers (03x, 05x, 07x, 08x, 09x) for MST unless matched above
    const isLikelyPhone = /^0[35789]\d{8}$/.test(token);
    if (!isLikelyPhone) {
      pushMst(token);
    }
  }

  // Prefer a candidate that exists in our office directory
  let detectedMst = '';
  if (knownMsts && mstCandidates.length > 0) {
    const exactKnown = mstCandidates.find(
      (cand) =>
        knownNormalized.has(cand) || knownDigitsOnly.has(canonicalMstDigits(cand))
    );
    if (exactKnown) {
      detectedMst = knownDigitsOnly.get(canonicalMstDigits(exactKnown)) || exactKnown;
    }
  }
  if (!detectedMst && mstCandidates.length > 0) {
    detectedMst = mstCandidates[0];
  }

  // 4. Reconciliation payment codes: KT-2026Q4, HS-1234, TT4XW2PN, DK-..., or explicit reference
  const codeCandidates: string[] = [];
  const seenCode = new Set<string>();
  const pushCode = (raw: string) => {
    const clean = raw.trim().toUpperCase().slice(0, 60);
    if (!clean || seenCode.has(clean)) return;
    seenCode.add(clean);
    codeCandidates.push(clean);
  };

  if (reference && reference.trim()) {
    pushCode(reference);
  }
  const codeRe = /\b((?:KT|HS|TT|CN|DK)[-_]?[A-Z0-9]{3,20}(?:[-_][A-Z0-9]{1,10})?)\b/gi;
  while ((m = codeRe.exec(combined)) !== null) {
    pushCode(m[1]);
  }

  return {
    detectedMst,
    detectedCode: codeCandidates[0] || '',
    mstCandidates,
    codeCandidates,
  };
}

// --- UNIFIED DEBT CANDIDATES & SUGGESTION ENGINE ---

export interface ReconcilableDebtCandidate {
  key: string; // `${targetType}:${targetId}`
  targetType: BankAllocationTargetType;
  targetId: string;
  mst: string;
  mstDigits: string;
  ten_cty: string;
  ten_khach: string;
  nhan_vien: string;
  label: string;
  periodOrDate: string;
  totalFee: number;
  paidAmount: number;
  remainingDebt: number;
  statusLabel: string;
  reconciliationCode: string;
  accountingDebt?: AccountingDebt;
  job?: JobRecord;
}

export interface BankMatchSuggestion {
  candidate: ReconcilableDebtCandidate;
  score: number;
  reason: string;
  matchKind: 'exact_mst_amount' | 'mst_group_sum' | 'code_match' | 'mst_match' | 'company_amount' | 'amount_only';
  suggestedVat8?: boolean;
}

export interface BankTransactionMatchSummary {
  detectedMst: string;
  detectedCode: string;
  matchedCompanyName: string;
  bestReason: string;
  confidence: 'high' | 'medium' | 'low' | 'none';
  suggestions: BankMatchSuggestion[];
  totalOpenDebtForMst: number;
  openCountForMst: number;
  suggestedVat8?: boolean;
}

export function buildReconciliationCode(
  targetType: BankAllocationTargetType,
  mst: string,
  periodOrId: string
): string {
  const cleanMst = normalizeMst(mst).replace(/[^A-Z0-9]/g, '');
  const cleanSuffix = periodOrId.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 12);
  const prefix = targetType === 'accounting_debt' ? 'KT' : 'HS';
  return `${prefix}${cleanMst}${cleanSuffix ? `-${cleanSuffix}` : ''}`;
}

export function buildReconcilableDebtCandidates(
  accountingDebts: AccountingDebt[],
  jobs: JobRecord[]
): ReconcilableDebtCandidate[] {
  const list: ReconcilableDebtCandidate[] = [];

  for (const d of accountingDebts) {
    if (!d.docId) continue;
    const totalFee = Math.max(0, d.tong_phi || 0);
    const paidAmount = Math.max(0, d.da_thu || 0);
    const remainingDebt = Math.max(0, totalFee - paidAmount);
    list.push({
      key: `accounting_debt:${d.docId}`,
      targetType: 'accounting_debt',
      targetId: d.docId,
      mst: d.mst || '',
      mstDigits: canonicalMstDigits(d.mst || ''),
      ten_cty: d.ten_cty || '',
      ten_khach: d.ten_khach || '',
      nhan_vien: d.nhan_vien || '',
      label: `Phí KT · ${d.periodLabel || d.periodKey}`,
      periodOrDate: d.han_thu || d.periodKey || '',
      totalFee,
      paidAmount,
      remainingDebt,
      statusLabel: d.trang_thai,
      reconciliationCode: buildReconciliationCode('accounting_debt', d.mst, d.periodKey),
      accountingDebt: d,
    });
  }

  for (const j of jobs) {
    if (!j.docId) continue;
    const progress = getEffectiveProgress(j);
    const debtInfo = getJobDebtInfo(j);
    const totalFee = debtInfo.totalFee;
    const paidAmount = debtInfo.paidAmount;
    const remainingDebt =
      progress === 'Hoàn thành'
        ? 0
        : debtInfo.isDebt
        ? debtInfo.remainingDebt
        : Math.max(0, totalFee - paidAmount);
    if (totalFee <= 0 && !debtInfo.isDebt) continue;
    list.push({
      key: `job:${j.docId}`,
      targetType: 'job',
      targetId: j.docId,
      mst: j.mst || '',
      mstDigits: canonicalMstDigits(j.mst || ''),
      ten_cty: j.ten_cty || '',
      ten_khach: j.ten_khach || '',
      nhan_vien: j.nhan_vien || '',
      label: `Hồ sơ · ${j.loai_hs || 'Công việc'}`,
      periodOrDate: j.ngay_kt || j.ngay_nhan || '',
      totalFee,
      paidAmount,
      remainingDebt,
      statusLabel: progress,
      reconciliationCode: buildReconciliationCode('job', j.mst, j.docId.slice(-6)),
      job: j,
    });
  }

  return list;
}

function matchesWithVat8(baseAmount: number, receivedAmount: number): boolean {
  if (baseAmount <= 0 || receivedAmount <= 0) return false;
  return Math.abs(Math.round(baseAmount * 1.08) - receivedAmount) <= 10;
}

export function evaluateBankTransactionMatches(
  tx: Pick<BankTransaction, 'amount' | 'content' | 'reference' | 'detectedMst' | 'detectedCode'>,
  allCandidates: ReconcilableDebtCandidate[],
  accountingClients: AccountingClient[],
  knownMsts: Set<string>
): BankTransactionMatchSummary {
  const extracted = extractBankIdentifiers(tx.content, tx.reference, knownMsts);
  const detectedMst = tx.detectedMst || extracted.detectedMst;
  const detectedCode = tx.detectedCode || extracted.detectedCode;
  const detectedMstDigits = canonicalMstDigits(detectedMst);

  const normalizedContent = removeVietnameseTones(
    `${tx.content || ''} ${tx.reference || ''}`.toLowerCase()
  );

  // Open candidates first (remainingDebt > 0)
  const openCandidates = allCandidates.filter((c) => c.remainingDebt > 0);

  // Sum of open debt per MST (for detecting multi-period/multi-job lump transfers)
  const openByMst = new Map<string, ReconcilableDebtCandidate[]>();
  for (const c of openCandidates) {
    if (!c.mstDigits) continue;
    const arr = openByMst.get(c.mstDigits) || [];
    arr.push(c);
    openByMst.set(c.mstDigits, arr);
  }

  const mstOpenList = detectedMstDigits ? openByMst.get(detectedMstDigits) || [] : [];
  const totalOpenDebtForMst = mstOpenList.reduce((s, c) => s + c.remainingDebt, 0);
  const totalOpenVat8Exact =
    mstOpenList.length > 1 && matchesWithVat8(totalOpenDebtForMst, tx.amount);

  const suggestions: BankMatchSuggestion[] = [];

  for (const cand of openCandidates) {
    const mstMatches =
      Boolean(detectedMstDigits) &&
      Boolean(cand.mstDigits) &&
      (cand.mstDigits === detectedMstDigits ||
        cand.mstDigits.startsWith(detectedMstDigits) ||
        detectedMstDigits.startsWith(cand.mstDigits));

    const amountExact = tx.amount > 0 && cand.remainingDebt === tx.amount;
    const amountVat8Exact = !amountExact && matchesWithVat8(cand.remainingDebt, tx.amount);
    const codeUpper = cand.reconciliationCode.toUpperCase();
    const codeMatches =
      Boolean(detectedCode) &&
      (detectedCode.toUpperCase() === codeUpper ||
        normalizedContent.includes(codeUpper.toLowerCase()));

    if (mstMatches && amountExact) {
      suggestions.push({
        candidate: cand,
        score: 100,
        reason: 'Khớp chính xác MST & số tiền',
        matchKind: 'exact_mst_amount',
      });
      continue;
    }

    if (mstMatches && amountVat8Exact) {
      suggestions.push({
        candidate: cand,
        score: 98,
        reason: 'Khớp MST & số tiền (+thuế 8%)',
        matchKind: 'exact_mst_amount',
        suggestedVat8: true,
      });
      continue;
    }

    if (mstMatches && mstOpenList.length > 1 && totalOpenDebtForMst === tx.amount) {
      suggestions.push({
        candidate: cand,
        score: 95,
        reason: `Khớp MST & tổng ${mstOpenList.length} khoản đang nợ`,
        matchKind: 'mst_group_sum',
      });
      continue;
    }

    if (mstMatches && totalOpenVat8Exact) {
      suggestions.push({
        candidate: cand,
        score: 94,
        reason: `Khớp MST & tổng ${mstOpenList.length} khoản (+thuế 8%)`,
        matchKind: 'mst_group_sum',
        suggestedVat8: true,
      });
      continue;
    }

    if (codeMatches) {
      suggestions.push({
        candidate: cand,
        score: 90,
        reason: amountVat8Exact
          ? `Khớp mã đối soát ${cand.reconciliationCode} (+thuế 8%)`
          : `Khớp mã đối soát ${cand.reconciliationCode}`,
        matchKind: 'code_match',
        suggestedVat8: amountVat8Exact || undefined,
      });
      continue;
    }

    if (mstMatches) {
      suggestions.push({
        candidate: cand,
        score: 80,
        reason: 'Khớp MST trong nội dung CK',
        matchKind: 'mst_match',
      });
      continue;
    }

    // Company keyword + amount match (fallback if customer forgot MST)
    if ((amountExact || amountVat8Exact) && cand.ten_cty) {
      const companyWords = removeVietnameseTones(cand.ten_cty.toLowerCase())
        .replace(/\b(cong|ty|tnhh|co|phan|mtv|dich|vu|thuong|mai|dau|tu|sx|tm|dv)\b/g, ' ')
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3);
      const matchedKeyword = companyWords.some((w) => normalizedContent.includes(w));
      if (matchedKeyword) {
        suggestions.push({
          candidate: cand,
          score: amountExact ? 70 : 68,
          reason: amountExact
            ? 'Khớp tên công ty & đúng số tiền'
            : 'Khớp tên công ty & số tiền (+thuế 8%)',
          matchKind: 'company_amount',
          suggestedVat8: amountVat8Exact || undefined,
        });
        continue;
      }
      suggestions.push({
        candidate: cand,
        score: amountExact ? 45 : 42,
        reason: amountExact ? 'Trùng số tiền còn nợ' : 'Trùng số tiền còn nợ (+thuế 8%)',
        matchKind: 'amount_only',
        suggestedVat8: amountVat8Exact || undefined,
      });
    }
  }

  suggestions.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.candidate.periodOrDate.localeCompare(b.candidate.periodOrDate);
  });

  let matchedCompanyName = suggestions[0]?.candidate.ten_cty || '';
  if (!matchedCompanyName && detectedMstDigits) {
    const client = accountingClients.find(
      (c) => canonicalMstDigits(c.mst) === detectedMstDigits
    );
    if (client) matchedCompanyName = client.ten_cty;
    else {
      const anyCand = allCandidates.find((c) => c.mstDigits === detectedMstDigits);
      if (anyCand) matchedCompanyName = anyCand.ten_cty;
    }
  }

  const top = suggestions[0];
  let confidence: BankTransactionMatchSummary['confidence'] = 'none';
  if (top) {
    if (top.score >= 90) confidence = 'high';
    else if (top.score >= 70) confidence = 'medium';
    else confidence = 'low';
  }

  const bestReason = top
    ? top.reason
    : detectedMst
    ? matchedCompanyName
      ? 'Đã nhận diện MST · Không còn khoản nợ tồn'
      : 'Đã nhận diện MST · Chưa có trong danh sách nợ'
    : 'Chưa nhận diện MST/mã đối soát';

  return {
    detectedMst,
    detectedCode,
    matchedCompanyName,
    bestReason,
    confidence,
    suggestions: suggestions.slice(0, 12),
    totalOpenDebtForMst,
    openCountForMst: mstOpenList.length,
    suggestedVat8: Boolean(top?.suggestedVat8),
  };
}

export function formatBankDateTime(iso: string): { date: string; time: string; ymd: string } {
  if (!iso) return { date: '—', time: '', ymd: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: iso.slice(0, 10), time: '', ymd: iso.slice(0, 10) };
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return {
    date: `${dd}/${mm}/${yyyy}`,
    time: `${hh}:${min}`,
    ymd: `${yyyy}-${mm}-${dd}`,
  };
}
