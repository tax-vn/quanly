import { SmtpAttachment, SmtpMessageSummary } from '../types';

const SMTP_DEV_BASE_URL = 'https://api.smtp.dev';

function buildHeaders(apiKey: string, includeJson = true): HeadersInit {
  const headers: Record<string, string> = {
    'X-API-KEY': apiKey.trim(),
    Accept: 'application/json',
  };
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function extractArray(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload as Record<string, unknown>[];
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.member)) return obj.member as Record<string, unknown>[];
    if (Array.isArray(obj['hydra:member'])) {
      return obj['hydra:member'] as Record<string, unknown>[];
    }
  }
  return [];
}

function normalizeHtml(raw: unknown): string {
  if (!raw) return '';
  if (Array.isArray(raw)) {
    return raw.map((part) => String(part ?? '')).join('\n');
  }
  return String(raw);
}

function normalizeAttachments(raw: unknown): SmtpAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: String(item.id || idx),
      filename: String(item.filename || item.name || `tep-dinh-kem-${idx + 1}`),
      contentType: String(item.contentType || item.mimeType || 'application/octet-stream'),
      size: typeof item.size === 'number' ? item.size : Number(item.size) || 0,
      downloadUrl: typeof item.downloadUrl === 'string' ? item.downloadUrl : undefined,
    }));
}

function normalizeMessage(raw: Record<string, unknown>): SmtpMessageSummary {
  const fromObj =
    raw.from && typeof raw.from === 'object'
      ? (raw.from as Record<string, unknown>)
      : null;

  const toAddresses: string[] = Array.isArray(raw.to)
    ? raw.to
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            return String(obj.address || '').trim();
          }
          return '';
        })
        .filter(Boolean)
    : [];

  const attachments = normalizeAttachments(raw.attachments);
  const dateVal = raw.createdAt || raw.date || raw.updatedAt || '';

  return {
    id: String(raw.id || ''),
    fromName: fromObj ? String(fromObj.name || '').trim() : '',
    fromAddress: fromObj
      ? String(fromObj.address || '').trim()
      : typeof raw.from === 'string'
        ? raw.from
        : '',
    toAddresses,
    subject: String(raw.subject || '').trim() || '(Không có tiêu đề)',
    intro: String(raw.intro || '').trim(),
    text: String(raw.text || '').trim(),
    html: normalizeHtml(raw.html),
    dateIso: dateVal ? String(dateVal) : '',
    seen: Boolean(raw.seen),
    hasAttachments: Boolean(raw.hasAttachments) || attachments.length > 0,
    attachments,
    size: typeof raw.size === 'number' ? raw.size : Number(raw.size) || 0,
  };
}

function formatApiError(status: number, bodyText: string): string {
  if (status === 401 || status === 403) {
    return 'Khóa API SMTP.dev không hợp lệ hoặc đã hết hạn. Quản trị viên hãy kiểm tra lại trong Cài đặt SMTP.dev.';
  }
  if (status === 404) {
    return 'Không tìm thấy hòm thư hoặc bức thư này (có thể đã tự xóa sau 7 ngày trên SMTP.dev).';
  }
  if (status === 429) {
    return 'Hệ thống SMTP.dev đang giới hạn tần suất gọi API. Vui lòng đợi vài giây rồi thử lại.';
  }
  return `Lỗi SMTP.dev (HTTP ${status})${bodyText ? `: ${bodyText.slice(0, 140)}` : ''}`;
}

export async function fetchSmtpDomains(apiKey: string): Promise<string[]> {
  const res = await fetch(`${SMTP_DEV_BASE_URL}/domains`, {
    headers: buildHeaders(apiKey, false),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(formatApiError(res.status, text));
  }
  const data = await res.json();
  const list = extractArray(data);
  const domains: string[] = [];
  list.forEach((item) => {
    const name = typeof item === 'string' ? item : String(item.domain || '');
    if (name.trim()) domains.push(name.trim().toLowerCase());
  });
  return Array.from(new Set(domains));
}

export interface SmtpAccountItem {
  id: string;
  address: string;
  inboxId: string;
  isActive: boolean;
  createdAt?: string;
}

export interface AccountMailboxesMap {
  inboxId: string;
  sentId: string;
}

export async function fetchAccountMailboxes(
  apiKey: string,
  accountId: string
): Promise<AccountMailboxesMap> {
  const res = await fetch(
    `${SMTP_DEV_BASE_URL}/accounts/${encodeURIComponent(accountId)}/mailboxes`,
    { headers: buildHeaders(apiKey, false) }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(formatApiError(res.status, text));
  }
  const data = await res.json();
  const boxes = extractArray(data);
  const inbox =
    boxes.find((b) => String(b.path || '').toUpperCase() === 'INBOX') || boxes[0];
  const sent = boxes.find((b) => {
    const path = String(b.path || '').toLowerCase();
    const specialUse = String(b.specialUse || '').toLowerCase();
    return path === 'sent' || path.includes('sent') || specialUse === '\\sent';
  });
  return {
    inboxId: inbox ? String(inbox.id || '') : '',
    sentId: sent ? String(sent.id || '') : '',
  };
}

export async function fetchAccountInboxId(
  apiKey: string,
  accountId: string
): Promise<string> {
  const { inboxId } = await fetchAccountMailboxes(apiKey, accountId);
  return inboxId;
}

export interface SendSmtpAttachmentInput {
  filename: string;
  contentType: string;
  contentBase64: string;
}

export interface SendSmtpMessageInput {
  accountId: string;
  fromAddress: string;
  fromName?: string;
  to: Array<{ address: string; name?: string }>;
  cc?: Array<{ address: string; name?: string }>;
  bcc?: Array<{ address: string; name?: string }>;
  subject: string;
  text: string;
  attachments?: SendSmtpAttachmentInput[];
}

function escapeHtmlForEmail(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseErrorDetail(bodyText: string): string {
  if (!bodyText) return '';
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return parsed.detail.trim();
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
    if (Array.isArray(parsed.violations) && parsed.violations.length > 0) {
      const first = parsed.violations[0] as Record<string, unknown>;
      if (typeof first?.message === 'string') return first.message;
    }
  } catch {
    // Plain text fallback
  }
  return bodyText.slice(0, 180);
}

export async function sendSmtpMessage(
  apiKey: string,
  input: SendSmtpMessageInput
): Promise<void> {
  const htmlBody = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#0f172a;">${escapeHtmlForEmail(
    input.text
  ).replace(/\r?\n/g, '<br/>')}</div>`;

  const payload: Record<string, unknown> = {
    from: {
      address: input.fromAddress.trim().toLowerCase(),
      name: input.fromName?.trim() || null,
    },
    to: input.to.map((r) => ({
      address: r.address.trim().toLowerCase(),
      name: r.name?.trim() || null,
    })),
    subject: input.subject.trim(),
    text: input.text,
    html: htmlBody,
  };

  if (input.cc && input.cc.length > 0) {
    payload.cc = input.cc.map((r) => ({
      address: r.address.trim().toLowerCase(),
      name: r.name?.trim() || null,
    }));
  }

  if (input.bcc && input.bcc.length > 0) {
    payload.bcc = input.bcc.map((r) => ({
      address: r.address.trim().toLowerCase(),
      name: r.name?.trim() || null,
    }));
  }

  if (input.attachments && input.attachments.length > 0) {
    payload.attachments = input.attachments.map((att) => ({
      filename: att.filename,
      contentType: att.contentType || 'application/octet-stream',
      content: att.contentBase64,
      disposition: 'attachment',
    }));
  }

  const res = await fetch(
    `${SMTP_DEV_BASE_URL}/accounts/${encodeURIComponent(input.accountId)}/messages/send`,
    {
      method: 'POST',
      headers: buildHeaders(apiKey, true),
      body: JSON.stringify(payload),
    }
  );

  if (res.status === 204 || res.ok) {
    return;
  }

  const text = await res.text().catch(() => '');
  const detail = parseErrorDetail(text);

  if (res.status === 403) {
    throw new Error(
      `SMTP.dev từ chối gửi thư (HTTP 403). Tài khoản/tên miền của bạn có thể chưa bật quyền gửi thư ra ngoài hoặc chưa xác thực DNS (SPF/DKIM).${detail ? ` Chi tiết: ${detail}` : ''}`
    );
  }
  if (res.status === 422 || res.status === 400) {
    throw new Error(
      `Dữ liệu gửi thư chưa hợp lệ.${detail ? ` Chi tiết: ${detail}` : ''}`
    );
  }
  throw new Error(formatApiError(res.status, detail));
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp "${file.name}"`));
    reader.readAsDataURL(file);
  });
}

export async function listSmtpAccounts(
  apiKey: string,
  maxPages = 3
): Promise<SmtpAccountItem[]> {
  const results: SmtpAccountItem[] = [];
  const seen = new Set<string>();

  for (let page = 1; page <= maxPages; page++) {
    const res = await fetch(`${SMTP_DEV_BASE_URL}/accounts?page=${page}`, {
      headers: buildHeaders(apiKey, false),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(formatApiError(res.status, text));
    }
    const data = await res.json();
    const list = extractArray(data);
    if (list.length === 0) break;

    for (const raw of list) {
      const id = String(raw.id || '').trim();
      const address = String(raw.address || '').trim().toLowerCase();
      if (!id || !address || seen.has(address)) continue;
      seen.add(address);

      const rawBoxes = Array.isArray(raw.mailboxes)
        ? (raw.mailboxes as Record<string, unknown>[])
        : [];
      const inbox =
        rawBoxes.find((b) => String(b.path || '').toUpperCase() === 'INBOX') ||
        rawBoxes[0];

      results.push({
        id,
        address,
        inboxId: inbox ? String(inbox.id || '') : '',
        isActive: raw.isActive !== false,
        createdAt: raw.createdAt ? String(raw.createdAt) : undefined,
      });
    }

    if (list.length < 30) break;
  }

  return results;
}

export async function getOrCreateSmtpAccount(
  apiKey: string,
  address: string,
  password: string
): Promise<{ accountId: string; inboxId: string; address: string; existed: boolean }> {
  const cleanAddress = address.trim().toLowerCase();

  // 1. Try creating a new SMTP.dev account
  const createRes = await fetch(`${SMTP_DEV_BASE_URL}/accounts`, {
    method: 'POST',
    headers: buildHeaders(apiKey, true),
    body: JSON.stringify({
      address: cleanAddress,
      password: password || 'Misa1601*',
      isActive: true,
    }),
  });

  if (createRes.ok) {
    const data = (await createRes.json()) as Record<string, unknown>;
    const accountId = String(data.id || '');
    const boxes = Array.isArray(data.mailboxes)
      ? (data.mailboxes as Record<string, unknown>[])
      : [];
    const inbox =
      boxes.find((b) => String(b.path || '').toUpperCase() === 'INBOX') || boxes[0];
    const inboxId = inbox
      ? String(inbox.id || '')
      : await fetchAccountInboxId(apiKey, accountId);

    if (!accountId || !inboxId) {
      throw new Error('Đã tạo tài khoản nhưng không lấy được mã hộp thư INBOX.');
    }
    return { accountId, inboxId, address: cleanAddress, existed: false };
  }

  if (createRes.status === 401 || createRes.status === 403) {
    const text = await createRes.text().catch(() => '');
    throw new Error(formatApiError(createRes.status, text));
  }

  // 2. Fallback: look up existing account by address
  const searchRes = await fetch(
    `${SMTP_DEV_BASE_URL}/accounts?address=${encodeURIComponent(cleanAddress)}`,
    { headers: buildHeaders(apiKey, false) }
  );
  if (!searchRes.ok) {
    const text = await searchRes.text().catch(() => '');
    throw new Error(formatApiError(searchRes.status, text));
  }

  const searchData = await searchRes.json();
  const accounts = extractArray(searchData);
  const matched =
    accounts.find(
      (a) => String(a.address || '').trim().toLowerCase() === cleanAddress
    ) || accounts[0];

  if (!matched) {
    const createText = await createRes.text().catch(() => '');
    throw new Error(
      `Không thể tạo mới hoặc tìm thấy hòm thư "${cleanAddress}". ${createText.slice(0, 120)}`
    );
  }

  const accountId = String(matched.id || '');
  const inboxId = await fetchAccountInboxId(apiKey, accountId);
  if (!accountId || !inboxId) {
    throw new Error('Tìm thấy tài khoản nhưng không lấy được mã hộp thư INBOX.');
  }
  return { accountId, inboxId, address: cleanAddress, existed: true };
}

export async function fetchInboxMessages(
  apiKey: string,
  accountId: string,
  inboxId: string
): Promise<SmtpMessageSummary[]> {
  const res = await fetch(
    `${SMTP_DEV_BASE_URL}/accounts/${encodeURIComponent(accountId)}/mailboxes/${encodeURIComponent(inboxId)}/messages`,
    { headers: buildHeaders(apiKey, false) }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(formatApiError(res.status, text));
  }
  const data = await res.json();
  const list = extractArray(data).map(normalizeMessage);
  return list.sort((a, b) => {
    const ta = a.dateIso ? Date.parse(a.dateIso) : 0;
    const tb = b.dateIso ? Date.parse(b.dateIso) : 0;
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });
}

export async function fetchMessageDetail(
  apiKey: string,
  accountId: string,
  inboxId: string,
  messageId: string
): Promise<SmtpMessageSummary> {
  const res = await fetch(
    `${SMTP_DEV_BASE_URL}/accounts/${encodeURIComponent(accountId)}/mailboxes/${encodeURIComponent(inboxId)}/messages/${encodeURIComponent(messageId)}`,
    { headers: buildHeaders(apiKey, false) }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(formatApiError(res.status, text));
  }
  const data = (await res.json()) as Record<string, unknown>;
  return normalizeMessage(data);
}

export async function deleteSmtpMessage(
  apiKey: string,
  accountId: string,
  inboxId: string,
  messageId: string
): Promise<void> {
  const res = await fetch(
    `${SMTP_DEV_BASE_URL}/accounts/${encodeURIComponent(accountId)}/mailboxes/${encodeURIComponent(inboxId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'DELETE',
      headers: buildHeaders(apiKey, false),
    }
  );
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => '');
    throw new Error(formatApiError(res.status, text));
  }
}

export async function downloadSmtpAttachment(
  apiKey: string,
  accountId: string,
  inboxId: string,
  messageId: string,
  attachment: SmtpAttachment
): Promise<void> {
  const defaultPath = `/accounts/${encodeURIComponent(accountId)}/mailboxes/${encodeURIComponent(inboxId)}/messages/${encodeURIComponent(messageId)}/attachment/${encodeURIComponent(attachment.id)}`;
  const safePath =
    attachment.downloadUrl &&
    attachment.downloadUrl.startsWith('/') &&
    !attachment.downloadUrl.startsWith('//')
      ? attachment.downloadUrl
      : defaultPath;

  const res = await fetch(`${SMTP_DEV_BASE_URL}${safePath}`, {
    headers: {
      'X-API-KEY': apiKey.trim(),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(formatApiError(res.status, text));
  }
  const blob = await res.blob();
  triggerBlobDownload(blob, attachment.filename || 'tep-dinh-kem');
}

export async function downloadSmtpMessageEml(
  apiKey: string,
  accountId: string,
  inboxId: string,
  messageId: string,
  subject: string
): Promise<void> {
  const res = await fetch(
    `${SMTP_DEV_BASE_URL}/accounts/${encodeURIComponent(accountId)}/mailboxes/${encodeURIComponent(inboxId)}/messages/${encodeURIComponent(messageId)}/download`,
    {
      headers: {
        'X-API-KEY': apiKey.trim(),
      },
    }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(formatApiError(res.status, text));
  }
  const blob = await res.blob();
  const safeName = (subject || 'email')
    .replace(/[^a-zA-Z0-9_\-\u00C0-\u024F\u1E00-\u1EFF ]/g, '')
    .trim()
    .slice(0, 60);
  triggerBlobDownload(blob, `${safeName || 'email'}.eml`);
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Smart OTP & Action Link Extraction ---
function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLikelyFalsePositiveNumber(code: string, mstToIgnore?: string): boolean {
  if (mstToIgnore && mstToIgnore.includes(code)) return true;
  // Years like 2024, 2025, 2026
  const num = Number(code);
  if (/^\d{4}$/.test(code) && num >= 1990 && num <= 2040) return true;
  // Round currency chunks like 0000, 100000
  if (/^0+$/.test(code) || /^[1-9]0{4,}$/.test(code)) return true;
  return false;
}

export interface ExtractedQuickActions {
  otpCodes: string[];
  actionLinks: Array<{ label: string; url: string }>;
}

export function extractOtpAndLinks(
  subject: string,
  textContent: string,
  htmlContent: string,
  mstToIgnore?: string
): ExtractedQuickActions {
  const plainFromHtml = htmlContent ? stripHtmlTags(htmlContent) : '';
  const combined = [subject, textContent, plainFromHtml].filter(Boolean).join('\n');

  const codes: string[] = [];
  const pushCode = (candidate: string) => {
    const clean = candidate.trim();
    if (!clean || clean.length < 4 || clean.length > 12) return;
    if (isLikelyFalsePositiveNumber(clean, mstToIgnore)) return;
    if (!codes.includes(clean)) codes.push(clean);
  };

  // Tier 1: Explicit keyword-anchored OTP / verification / lookup codes
  const keywordRegex =
    /(?:mã\s*(?:otp|xác\s*thực|xác\s*nhận|bảo\s*mật|kích\s*hoạt|đăng\s*nhập|tra\s*cứu|bí\s*mật|số)|otp|verification\s*code|security\s*code|passcode|pin\s*code|confirm(?:ation)?\s*code|code)\s*(?:là|của\s*bạn\s*là|is)?\s*[:\-–]?\s*["'`([]?\s*([A-Z0-9]{4,10})\b/gi;

  let m: RegExpExecArray | null;
  while ((m = keywordRegex.exec(combined)) !== null) {
    const val = m[1];
    // Must contain at least one digit so plain words aren't captured
    if (/\d/.test(val)) {
      pushCode(val);
    }
  }

  // Tier 2: Standalone 6-digit codes if none found via keyword
  if (codes.length === 0) {
    const standalone6 = /(?<![\d.\-/])\b(\d{6})\b(?![\d.\-/])/g;
    while ((m = standalone6.exec(combined)) !== null) {
      pushCode(m[1]);
      if (codes.length >= 3) break;
    }
  }

  // Tier 3: Safe http/https activation, verification, or e-invoice links
  const urlRegex = /https?:\/\/[^\s"'<>()]+/gi;
  const actionLinks: Array<{ label: string; url: string }> = [];
  const seenUrls = new Set<string>();
  const linkKeywords: Array<{ test: RegExp; label: string }> = [
    { test: /verify|xac-?thuc|confirm|activate|kich-?hoat/i, label: 'Liên kết xác thực / kích hoạt' },
    { test: /reset|password|mat-?khau/i, label: 'Đặt lại mật khẩu' },
    { test: /hoadon|invoice|meinvoice|tracuu|einvoice/i, label: 'Tra cứu hóa đơn điện tử' },
    { test: /thuedientu|gdt\.gov\.vn|dichvucong|etax/i, label: 'Cổng Thuế / Dịch vụ công' },
    { test: /misa|amis|esign/i, label: 'Hệ thống MISA / Chữ ký số' },
  ];

  while ((m = urlRegex.exec(combined)) !== null) {
    const rawUrl = m[0].replace(/[.,;!?]+$/, '');
    if (seenUrls.has(rawUrl)) continue;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;
      // Ignore tracking pixels / static asset URLs
      if (/\.(png|jpg|jpeg|gif|svg|css|js|ico|woff2?)$/i.test(parsed.pathname)) continue;
      const matchedRule = linkKeywords.find((rule) => rule.test.test(rawUrl));
      if (matchedRule) {
        seenUrls.add(rawUrl);
        actionLinks.push({ label: matchedRule.label, url: parsed.toString() });
        if (actionLinks.length >= 3) break;
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  return {
    otpCodes: codes.slice(0, 6),
    actionLinks,
  };
}

// --- Storage Size & Retention Helpers ---
export function estimateBytes(value: string): number {
  if (!value) return 0;
  try {
    return new TextEncoder().encode(value).length;
  } catch {
    return value.length * 2;
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes < 1024 * 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024 * 1024 * 1024)).toFixed(2)} TB`;
}

export function getSevenDayRetentionInfo(dateIso: string): {
  label: string;
  urgent: boolean;
} {
  if (!dateIso) return { label: 'Lưu 7 ngày', urgent: false };
  const receivedMs = Date.parse(dateIso);
  if (Number.isNaN(receivedMs)) return { label: 'Lưu 7 ngày', urgent: false };
  const expiresMs = receivedMs + 7 * 24 * 60 * 60 * 1000;
  const diffMs = expiresMs - Date.now();
  if (diffMs <= 0) {
    return { label: 'Sắp bị xóa (hết 7 ngày)', urgent: true };
  }
  const hoursLeft = Math.ceil(diffMs / (60 * 60 * 1000));
  if (hoursLeft <= 24) {
    return { label: `Còn ${hoursLeft} giờ`, urgent: true };
  }
  const daysLeft = Math.ceil(hoursLeft / 24);
  return { label: `Còn ${daysLeft} ngày`, urgent: daysLeft <= 2 };
}

export function mailboxAddressToDocId(address: string): string {
  const clean = address
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 110);
  return `mb_${clean || 'unknown'}`;
}

export function savedEmailToDocId(address: string, smtpMessageId: string): string {
  const safeAddr = address
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 48);
  const safeMsg = smtpMessageId
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 64);
  return `em_${safeAddr}_${safeMsg}`;
}
