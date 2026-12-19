import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BREVO_BASE_URL = 'https://api.brevo.com/v3';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TOTAL_BASE64_LEN = 15 * 1024 * 1024; // ~11 MB binary
const WEBHOOK_TOLERANCE_SECONDS = 300; // 5-minute replay protection window
const MAX_INBOX_EVENTS = 500;
const EPHEMERAL_SIM_SECRET = `whsec_${crypto.randomBytes(24).toString('base64')}`;
const BOOTSTRAP_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';
const OUTBOUND_TIMEOUT_MS = 15_000;
const MEMBER_CACHE_TTL_MS = 30_000;
const BASE64_RE = /^[A-Za-z0-9+/=\r\n]+$/;

const DATA_DIR = path.resolve(__dirname, '.data');
const WEBHOOK_INBOX_FILE = path.resolve(DATA_DIR, 'bank_webhook_inbox.json');

interface RawBodyRequest extends Request {
  rawBody?: string;
}

interface NormalizedBankWebhookEvent {
  eventId: string;
  transactionId: string;
  eventType: string;
  amount: number;
  content: string;
  reference: string;
  accountNumber: string;
  transactedAt: string;
  receivedAtIso: string;
  isTest: boolean;
  signatureVerified: boolean;
}

const webhookInboxMap = new Map<string, NormalizedBankWebhookEvent>();

function loadPersistedWebhookInbox(): void {
  try {
    if (!WEBHOOK_INBOX_FILE.startsWith(DATA_DIR + path.sep)) return;
    if (!fs.existsSync(WEBHOOK_INBOX_FILE)) return;
    const raw = fs.readFileSync(WEBHOOK_INBOX_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const ev = item as Partial<NormalizedBankWebhookEvent>;
      if (typeof ev.eventId !== 'string' || !ev.eventId.trim()) continue;
      webhookInboxMap.set(ev.eventId, {
        eventId: ev.eventId.slice(0, 120),
        transactionId: String(ev.transactionId || ev.eventId).slice(0, 120),
        eventType: String(ev.eventType || 'transaction.received').slice(0, 64),
        amount: typeof ev.amount === 'number' && Number.isFinite(ev.amount) ? Math.max(0, ev.amount) : 0,
        content: String(ev.content || '').slice(0, 1000),
        reference: String(ev.reference || '').slice(0, 120),
        accountNumber: String(ev.accountNumber || '').slice(0, 64),
        transactedAt: String(ev.transactedAt || ev.receivedAtIso || new Date().toISOString()).slice(0, 64),
        receivedAtIso: String(ev.receivedAtIso || new Date().toISOString()).slice(0, 64),
        isTest: Boolean(ev.isTest),
        signatureVerified: Boolean(ev.signatureVerified),
      });
    }
  } catch {
    // Ignore corrupt or unavailable local cache
  }
}

function persistWebhookInbox(): void {
  try {
    if (!WEBHOOK_INBOX_FILE.startsWith(DATA_DIR + path.sep)) return;
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const items = Array.from(webhookInboxMap.values())
      .sort((a, b) => b.receivedAtIso.localeCompare(a.receivedAtIso))
      .slice(0, MAX_INBOX_EVENTS);
    const tmpPath = `${WEBHOOK_INBOX_FILE}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(items), 'utf8');
    fs.renameSync(tmpPath, WEBHOOK_INBOX_FILE);
  } catch {
    // Non-fatal on read-only environments; in-memory map remains intact
  }
}

function storeWebhookEvent(event: NormalizedBankWebhookEvent): { duplicate: boolean } {
  if (webhookInboxMap.has(event.eventId)) {
    return { duplicate: true };
  }
  webhookInboxMap.set(event.eventId, event);
  if (webhookInboxMap.size > MAX_INBOX_EVENTS) {
    const sorted = Array.from(webhookInboxMap.values()).sort((a, b) =>
      b.receivedAtIso.localeCompare(a.receivedAtIso)
    );
    webhookInboxMap.clear();
    for (const item of sorted.slice(0, MAX_INBOX_EVENTS)) {
      webhookInboxMap.set(item.eventId, item);
    }
  }
  persistWebhookInbox();
  return { duplicate: false };
}

const BANKOPENAPI_API_BASE = 'https://app.bankopenapi.com/api/v1';

interface WebhookDeliveryLogEntry {
  atIso: string;
  status: number;
  eventType: string;
  eventId: string;
  amount: number;
  reason: string;
  persistedToKv: boolean;
}

const webhookDeliveryLogs: WebhookDeliveryLogEntry[] = [];

function recordWebhookDeliveryLog(entry: Omit<WebhookDeliveryLogEntry, 'atIso' | 'persistedToKv'>): void {
  webhookDeliveryLogs.unshift({
    atIso: new Date().toISOString(),
    status: entry.status,
    eventType: String(entry.eventType || '').slice(0, 64),
    eventId: String(entry.eventId || '').slice(0, 100),
    amount: parseBankAmount(entry.amount),
    reason: String(entry.reason || '').slice(0, 200),
    persistedToKv: true,
  });
  if (webhookDeliveryLogs.length > 20) {
    webhookDeliveryLogs.length = 20;
  }
}

function getConfiguredBankWebhookSecret(): string {
  return (process.env.BANKOPENAPI_WEBHOOK_SECRET || '').trim();
}

function getConfiguredBankApiKey(): string {
  return (process.env.BANKOPENAPI_API_KEY || '').trim();
}

function decodeStandardWebhookSecret(secret: string): Buffer {
  const trimmed = secret.trim();
  if (trimmed.startsWith('whsec_')) {
    let body = trimmed.slice(6).replace(/-/g, '+').replace(/_/g, '/');
    while (body.length % 4 !== 0) {
      body += '=';
    }
    return Buffer.from(body, 'base64');
  }
  return Buffer.from(trimmed, 'utf8');
}

function computeStandardWebhookSignature(
  secret: string,
  webhookId: string,
  webhookTimestamp: string,
  rawBody: string
): string {
  const key = decodeStandardWebhookSecret(secret);
  const signedPayload = `${webhookId}.${webhookTimestamp}.${rawBody}`;
  const digest = crypto.createHmac('sha256', key).update(signedPayload, 'utf8').digest('base64');
  return `v1,${digest}`;
}

function verifyStandardWebhookSignature(params: {
  secret: string;
  webhookId: string;
  webhookTimestamp: string;
  webhookSignature: string;
  rawBody: string;
}): { ok: boolean; reason?: string } {
  const { secret, webhookId, webhookTimestamp, webhookSignature, rawBody } = params;
  if (!secret) {
    return { ok: false, reason: 'Chưa cấu hình BANKOPENAPI_WEBHOOK_SECRET trên máy chủ.' };
  }
  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return { ok: false, reason: 'Thiếu header xác thực Standard Webhooks (webhook-id, webhook-timestamp, webhook-signature).' };
  }

  const tsSec = Number(webhookTimestamp);
  if (!Number.isFinite(tsSec) || tsSec <= 0) {
    return { ok: false, reason: 'Header webhook-timestamp không hợp lệ.' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsSec) > WEBHOOK_TOLERANCE_SECONDS) {
    return { ok: false, reason: 'Timestamp webhook vượt quá ngưỡng an toàn 5 phút.' };
  }

  const expectedFull = computeStandardWebhookSignature(secret, webhookId, webhookTimestamp, rawBody);
  const expectedSig = expectedFull.slice(3); // remove "v1,"
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  // Support secret rotation: header can carry multiple space-separated signatures ("v1,sig1 v1,sig2")
  const candidates = webhookSignature.trim().split(/\s+/);
  for (const entry of candidates) {
    const commaIdx = entry.indexOf(',');
    if (commaIdx <= 0) continue;
    const version = entry.slice(0, commaIdx).trim();
    const providedSig = entry.slice(commaIdx + 1).trim();
    if (version !== 'v1' || !providedSig) continue;
    const providedBuf = Buffer.from(providedSig, 'utf8');
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return { ok: true };
    }
  }

  return { ok: false, reason: 'Chữ ký webhook-signature không khớp.' };
}

function parseBankAmount(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.min(1_000_000_000_000, Math.round(val)));
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^\d.-]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) {
      return Math.max(0, Math.min(1_000_000_000_000, Math.round(n)));
    }
  }
  return 0;
}

function sanitizeWebhookIdForEvent(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  if (cleaned) return cleaned;
  return `${fallbackPrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeBankOpenApiPayload(
  payload: Record<string, unknown>,
  headerEventId: string,
  options: { isTestOverride?: boolean; signatureVerified: boolean }
): NormalizedBankWebhookEvent {
  const data =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : payload;

  const eventType = String(
    payload.type || payload.event || data.type || 'transaction.received'
  )
    .trim()
    .slice(0, 64);

  const rawEventId = String(headerEventId || payload.id || data.id || '').trim();
  const eventId = sanitizeWebhookIdForEvent(rawEventId, 'evt');

  const rawTxId = String(
    data.id || data.transactionId || data.txnId || payload.id || eventId
  ).trim();
  const transactionId = sanitizeWebhookIdForEvent(rawTxId, 'txn');

  const amount = parseBankAmount(
    data.amountReceived ?? data.amount ?? data.transferAmount ?? payload.amount ?? 0
  );

  const content = String(
    data.content ??
      data.description ??
      data.memo ??
      data.remark ??
      data.transferContent ??
      payload.content ??
      ''
  )
    .trim()
    .slice(0, 1000);

  const reference = String(
    data.reference ??
      data.bankReference ??
      data.referenceCode ??
      data.orderCode ??
      data.code ??
      payload.reference ??
      ''
  )
    .trim()
    .slice(0, 120);

  const bankAccountObj =
    data.bankAccount && typeof data.bankAccount === 'object' && !Array.isArray(data.bankAccount)
      ? (data.bankAccount as Record<string, unknown>)
      : null;
  const rawAccountCandidate =
    data.accountNumber ??
    data.bankAccountNumber ??
    data.receivingAccountNumber ??
    data.subAccount ??
    (typeof data.bankAccount === 'string' ? data.bankAccount : bankAccountObj?.accountNumber) ??
    payload.accountNumber ??
    '';
  const accountNumber = String(rawAccountCandidate || '')
    .trim()
    .slice(0, 64);

  const rawTransactedAt = String(
    data.transactedAt ??
      data.paidAt ??
      data.transactionDate ??
      data.createdAt ??
      payload.createdAt ??
      new Date().toISOString()
  )
    .trim()
    .slice(0, 64);

  const parsedDate = new Date(rawTransactedAt);
  const transactedAt = Number.isNaN(parsedDate.getTime())
    ? new Date().toISOString()
    : parsedDate.toISOString();

  const isTest =
    options.isTestOverride !== undefined
      ? options.isTestOverride
      : payload.livemode === false ||
        data.livemode === false ||
        eventType.toLowerCase().includes('test');

  return {
    eventId,
    transactionId,
    eventType,
    amount,
    content,
    reference,
    accountNumber,
    transactedAt,
    receivedAtIso: new Date().toISOString(),
    isTest,
    signatureVerified: options.signatureVerified,
  };
}

interface FirebaseAppletRuntimeConfig {
  apiKey: string;
  projectId: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseConfig: FirebaseAppletRuntimeConfig | null = null;

function loadFirebaseRuntimeConfig(): FirebaseAppletRuntimeConfig {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  let apiKey = (process.env.FIREBASE_WEB_API_KEY || '').trim();
  let projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  let firestoreDatabaseId = (
    process.env.FIREBASE_DATABASE_ID ||
    'ai-studio-qunlhstmngngdoan-46146824-70d1-416f-b3a4-4c681fd4852a'
  ).trim();
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        apiKey?: string;
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      if (parsed.apiKey) apiKey = String(parsed.apiKey).trim();
      if (parsed.projectId) projectId = String(parsed.projectId).trim();
      if (parsed.firestoreDatabaseId) {
        firestoreDatabaseId = String(parsed.firestoreDatabaseId).trim();
      }
    }
  } catch {
    // Ignore config read errors
  }
  cachedFirebaseConfig = { apiKey, projectId, firestoreDatabaseId };
  return cachedFirebaseConfig;
}

function loadFirebaseWebApiKey(): string {
  return loadFirebaseRuntimeConfig().apiKey;
}

function emailToMemberDocId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

function sanitizeAttachmentFilename(raw: unknown): string {
  return String(raw || '')
    .replace(/[\r\n\0-\x1f\x7f/\\]+/g, '_')
    .trim()
    .slice(0, 200);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractBrevoError(bodyText: string): string {
  if (!bodyText) return '';
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim().slice(0, 180);
    }
    if (typeof parsed.code === 'string' && parsed.code.trim()) {
      return parsed.code.trim().slice(0, 80);
    }
  } catch {
    // Plain text fallback
  }
  return bodyText.slice(0, 180);
}

interface VerifiedCaller {
  uid: string;
  email: string;
}

interface CachedMembership {
  allowed: boolean;
  expiresAt: number;
}

const membershipCache = new Map<string, CachedMembership>();

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedCaller | null> {
  const firebaseApiKey = loadFirebaseWebApiKey();
  if (!firebaseApiKey || !idToken) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
      }>;
    };
    const u = data.users?.[0];
    if (!u?.localId || !u?.email || !u.emailVerified) return null;
    return { uid: u.localId, email: u.email.toLowerCase() };
  } catch {
    return null;
  }
}

async function isAuthorizedOfficeMember(
  caller: VerifiedCaller,
  idToken: string
): Promise<boolean> {
  if (caller.email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }

  const cacheKey = `${caller.uid}:${caller.email}`;
  const cached = membershipCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.allowed;
  }

  const { projectId, firestoreDatabaseId } = loadFirebaseRuntimeConfig();
  if (!projectId || !firestoreDatabaseId) {
    return false;
  }

  const memberDocId = emailToMemberDocId(caller.email);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(
    firestoreDatabaseId
  )}/documents/allowedMembers/${encodeURIComponent(memberDocId)}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    });
    const allowed = res.ok;
    membershipCache.set(cacheKey, {
      allowed,
      expiresAt: Date.now() + MEMBER_CACHE_TTL_MS,
    });
    if (membershipCache.size > 500) {
      const now = Date.now();
      for (const [k, v] of membershipCache.entries()) {
        if (v.expiresAt <= now) membershipCache.delete(k);
      }
    }
    return allowed;
  } catch {
    return false;
  }
}

async function requireVerifiedFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({
      error: 'Phiên đăng nhập chưa hợp lệ. Vui lòng đăng nhập lại bằng Google.',
    });
    return;
  }
  const idToken = match[1].trim();
  const caller = await verifyFirebaseIdToken(idToken);
  if (!caller) {
    res.status(401).json({
      error: 'Không thể xác thực tài khoản Google. Vui lòng tải lại trang và thử lại.',
    });
    return;
  }
  const allowed = await isAuthorizedOfficeMember(caller, idToken);
  if (!allowed) {
    res.status(403).json({
      error: 'Tài khoản này chưa được cấp quyền truy cập hệ thống văn phòng.',
    });
    return;
  }
  next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

function createRateLimiter(options: { maxRequests: number; windowMs: number; label: string }) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const clientIp = (forwarded || req.socket.remoteAddress || 'unknown').slice(0, 80);
    const key = `${options.label}:${clientIp}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 1, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    } else {
      bucket.count += 1;
    }

    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }

    if (bucket.count > options.maxRequests) {
      res.status(429).json({
        error: 'Quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
      });
      return;
    }
    next();
  };
}

interface RecipientItem {
  address: string;
  name?: string;
}

function normalizeRecipients(raw: unknown): RecipientItem[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 50) return null;
  const out: RecipientItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as Record<string, unknown>;
    const address = String(obj.address || '').trim().toLowerCase();
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 120) : undefined;
    if (!EMAIL_RE.test(address)) return null;
    out.push({ address, name });
  }
  return out;
}

async function startServer(): Promise<void> {
  loadPersistedWebhookInbox();

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');

  // Baseline security headers (intentionally omits X-Frame-Options to preserve iframe embedding)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  // Route-scoped JSON body size limits: 20 MB only for email sends with attachments, 2 MB elsewhere
  const captureRawBody = (req: http.IncomingMessage, _res: http.ServerResponse, buf: Buffer) => {
    (req as RawBodyRequest).rawBody = buf.toString('utf8');
  };
  const largeJsonParser = express.json({ limit: '20mb', verify: captureRawBody });
  const standardJsonParser = express.json({ limit: '2mb', verify: captureRawBody });

  app.use('/api/brevo/send', largeJsonParser);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/brevo/send') {
      next();
      return;
    }
    standardJsonParser(req, res, next);
  });

  // Rate limiting on API routes
  app.use(
    '/api/webhooks/bankopenapi',
    createRateLimiter({ maxRequests: 120, windowMs: 60_000, label: 'webhook' })
  );
  app.use(
    '/api/brevo/send',
    createRateLimiter({ maxRequests: 25, windowMs: 60_000, label: 'brevo-send' })
  );
  app.use(
    '/api',
    createRateLimiter({ maxRequests: 90, windowMs: 60_000, label: 'api' })
  );

  // Allow cross-origin calls from GitHub Pages, custom domain, and Cloud Run
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = String(req.headers.origin || '');
    if (origin) {
      try {
        const u = new URL(origin);
        const allowed =
          (u.protocol === 'https:' &&
            (u.hostname.endsWith('.github.io') ||
              u.hostname === 'dulieu.io.vn' ||
              u.hostname.endsWith('.dulieu.io.vn') ||
              u.hostname === 'dulieu.top' ||
              u.hostname.endsWith('.dulieu.top') ||
              u.hostname.endsWith('.run.app') ||
              u.hostname.endsWith('.usercontent.goog') ||
              u.hostname.endsWith('.googleusercontent.com'))) ||
          (u.protocol === 'http:' &&
            (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
        if (allowed) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
        }
      } catch {
        // ignore invalid origin
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // --- BANKOPENAPI STANDARD WEBHOOKS ENDPOINT ---
  app.get('/api/webhooks/bankopenapi', (_req: Request, res: Response) => {
    res.status(200).json({
      ok: true,
      ready: true,
      method: 'POST',
      configured: Boolean(getConfiguredBankWebhookSecret()),
    });
  });

  app.post('/api/webhooks/bankopenapi', (req: Request, res: Response) => {
    const rawReq = req as RawBodyRequest;
    const secret = getConfiguredBankWebhookSecret();
    const webhookId = String(
      req.headers['webhook-id'] || req.headers['svix-id'] || ''
    ).trim();
    const webhookTimestamp = String(
      req.headers['webhook-timestamp'] || req.headers['svix-timestamp'] || ''
    ).trim();
    const webhookSignature = String(
      req.headers['webhook-signature'] || req.headers['svix-signature'] || ''
    ).trim();
    const rawBody =
      typeof rawReq.rawBody === 'string'
        ? rawReq.rawBody
        : JSON.stringify(req.body || {});

    const bodyObj =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const bodyData =
      bodyObj.data && typeof bodyObj.data === 'object' && !Array.isArray(bodyObj.data)
        ? (bodyObj.data as Record<string, unknown>)
        : bodyObj;
    const eventTypeLower = String(
      bodyObj.type || bodyObj.event || bodyData.type || ''
    )
      .trim()
      .toLowerCase();
    const probeAmount = parseBankAmount(
      bodyData.amountReceived ?? bodyData.amount ?? bodyData.transferAmount ?? bodyObj.amount ?? 0
    );
    const isLikelyUrlProbe =
      probeAmount <= 0 &&
      (eventTypeLower === '' ||
        eventTypeLower.includes('ping') ||
        eventTypeLower.includes('test') ||
        eventTypeLower.includes('verify') ||
        eventTypeLower.includes('check') ||
        eventTypeLower.includes('health'));

    // Allow BankOpenAPI's "Kiểm tra URL" reachability check to pass (HTTP 200)
    // WITHOUT storing any unverified data when there is no transaction payload.
    if (!webhookSignature && isLikelyUrlProbe) {
      recordWebhookDeliveryLog({
        status: 200,
        eventType: eventTypeLower || 'url.probe',
        eventId: webhookId,
        amount: 0,
        reason: 'Kiểm tra URL thành công (probe)',
      });
      res.status(200).json({
        ok: true,
        received: false,
        ping: true,
        configured: Boolean(secret),
      });
      return;
    }

    if (!secret) {
      if (isLikelyUrlProbe || bodyObj.livemode === false || bodyData.livemode === false) {
        recordWebhookDeliveryLog({
          status: 200,
          eventType: eventTypeLower || 'url.probe',
          eventId: webhookId,
          amount: probeAmount,
          reason: 'Chưa gắn BANKOPENAPI_WEBHOOK_SECRET (bỏ qua lưu)',
        });
        res.status(200).json({
          ok: true,
          received: false,
          ping: true,
          configured: false,
          message:
            'Endpoint đã thông POST. Hãy thêm BANKOPENAPI_WEBHOOK_SECRET để bắt đầu xác thực giao dịch thật.',
        });
        return;
      }
      recordWebhookDeliveryLog({
        status: 503,
        eventType: eventTypeLower || 'transaction.received',
        eventId: webhookId,
        amount: probeAmount,
        reason: 'Thiếu BANKOPENAPI_WEBHOOK_SECRET trên máy chủ',
      });
      res.status(503).json({
        error:
          'Máy chủ chưa cấu hình BANKOPENAPI_WEBHOOK_SECRET. Vui lòng thêm Signing Secret (whsec_...) vào Settings → Secrets.',
      });
      return;
    }

    const verification = verifyStandardWebhookSignature({
      secret,
      webhookId,
      webhookTimestamp,
      webhookSignature,
      rawBody,
    });
    if (!verification.ok) {
      recordWebhookDeliveryLog({
        status: 401,
        eventType: eventTypeLower || 'unknown',
        eventId: webhookId,
        amount: probeAmount,
        reason: verification.reason || 'Chữ ký không khớp',
      });
      res.status(401).json({ error: verification.reason || 'Chữ ký Webhook không hợp lệ.' });
      return;
    }

    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      recordWebhookDeliveryLog({
        status: 400,
        eventType: 'invalid',
        eventId: webhookId,
        amount: 0,
        reason: 'Payload JSON không hợp lệ',
      });
      res.status(400).json({ error: 'Payload JSON không hợp lệ.' });
      return;
    }

    const normalized = normalizeBankOpenApiPayload(
      req.body as Record<string, unknown>,
      webhookId,
      { signatureVerified: true }
    );
    const { duplicate } = storeWebhookEvent(normalized);
    recordWebhookDeliveryLog({
      status: 200,
      eventType: normalized.eventType,
      eventId: normalized.transactionId,
      amount: normalized.amount,
      reason: duplicate ? 'Trùng sự kiện (đã lưu trước đó)' : 'Đã xác thực & lưu thành công',
    });

    res.status(200).json({
      received: true,
      duplicate,
      eventId: normalized.eventId,
      transactionId: normalized.transactionId,
    });
  });

  // Authenticated status check for BankOpenAPI webhook configuration (never exposes secret)
  app.get(
    '/api/bank-webhooks/status',
    requireVerifiedFirebaseAuth,
    (req: Request, res: Response) => {
      const configured = Boolean(getConfiguredBankWebhookSecret());
      const apiKeyConfigured = Boolean(getConfiguredBankApiKey());
      const events = Array.from(webhookInboxMap.values()).sort((a, b) =>
        b.receivedAtIso.localeCompare(a.receivedAtIso)
      );
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
      const envAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
      const baseUrl = envAppUrl || (host ? `${proto}://${host}` : '');

      res.json({
        configured,
        apiKeyConfigured,
        kvBound: true,
        runtime: 'node-server',
        endpointPath: '/api/webhooks/bankopenapi',
        webhookUrl: baseUrl ? `${baseUrl}/api/webhooks/bankopenapi` : '/api/webhooks/bankopenapi',
        inboxCount: events.length,
        lastReceivedAtIso: events[0]?.receivedAtIso || null,
        recentLogs: webhookDeliveryLogs,
      });
    }
  );

  // Authenticated pull of verified webhook events + optional BankOpenAPI REST API pull
  app.get(
    '/api/bank-webhooks/inbox',
    requireVerifiedFirebaseAuth,
    async (_req: Request, res: Response) => {
      const apiKey = getConfiguredBankApiKey();
      let apiPulledCount = 0;
      let apiSyncError: string | null = null;

      if (apiKey) {
        try {
          const apiRes = await fetch(`${BANKOPENAPI_API_BASE}/transactions?type=credit&limit=50`, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
          });
          if (!apiRes.ok) {
            apiSyncError = `BankOpenAPI API trả về HTTP ${apiRes.status}`;
          } else {
            const json = (await apiRes.json().catch(() => ({}))) as Record<string, unknown>;
            const list = Array.isArray(json.data)
              ? json.data
              : Array.isArray(json.transactions)
              ? json.transactions
              : [];
            const existingTxIds = new Set(
              Array.from(webhookInboxMap.values()).map((e) => e.transactionId)
            );
            for (const item of list) {
              if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
              const obj = item as Record<string, unknown>;
              const dir = String(obj.type || obj.direction || '').toLowerCase();
              if (dir === 'debit' || dir === 'out' || dir === 'outgoing') continue;
              const normalized = normalizeBankOpenApiPayload(
                {
                  type: 'transaction.received',
                  id: obj.id || obj.transactionId || '',
                  livemode: apiKey.startsWith('boa_test_') ? false : obj.livemode,
                  data: obj,
                },
                '',
                { signatureVerified: true }
              );
              if (normalized.amount > 0 && !existingTxIds.has(normalized.transactionId)) {
                storeWebhookEvent(normalized);
                existingTxIds.add(normalized.transactionId);
                apiPulledCount += 1;
              }
            }
          }
        } catch (err) {
          apiSyncError = `Không thể gọi BankOpenAPI API: ${err instanceof Error ? err.message : 'Lỗi mạng'}`;
        }
      }

      const events = Array.from(webhookInboxMap.values()).sort((a, b) =>
        (b.transactedAt || b.receivedAtIso).localeCompare(a.transactedAt || a.receivedAtIso)
      );
      res.json({
        configured: Boolean(getConfiguredBankWebhookSecret()),
        apiKeyConfigured: Boolean(apiKey),
        kvBound: true,
        apiPulledCount,
        apiSyncError,
        events,
      });
    }
  );

  // Authenticated test simulator: constructs a real Standard Webhooks signed payload & verifies it
  app.post(
    '/api/bank-webhooks/simulate',
    requireVerifiedFirebaseAuth,
    (req: Request, res: Response) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const amount = parseBankAmount(body.amount);
      const content = String(body.content || '').trim().slice(0, 500);
      const reference = String(body.reference || '').trim().slice(0, 120);
      const accountNumber = String(body.accountNumber || '').trim().slice(0, 64);
      const eventType =
        body.eventType === 'payment_request.paid'
          ? 'payment_request.paid'
          : 'transaction.received';

      if (amount <= 0) {
        res.status(400).json({ error: 'Số tiền giao dịch thử nghiệm phải lớn hơn 0.' });
        return;
      }
      if (!content) {
        res.status(400).json({ error: 'Vui lòng nhập nội dung chuyển khoản thử nghiệm.' });
        return;
      }

      const eventId = `evt_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const txId = `txn_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const nowIso = new Date().toISOString();
      const payloadObj =
        eventType === 'payment_request.paid'
          ? {
              type: 'payment_request.paid',
              id: eventId,
              livemode: false,
              data: {
                id: txId,
                amountReceived: amount,
                content,
                reference,
                accountNumber,
                paidAt: nowIso,
              },
            }
          : {
              type: 'transaction.received',
              id: eventId,
              livemode: false,
              data: {
                id: txId,
                amount,
                content,
                reference,
                accountNumber,
                transactedAt: nowIso,
              },
            };

      const rawBody = JSON.stringify(payloadObj);
      const ts = String(Math.floor(Date.now() / 1000));
      const activeSecret = getConfiguredBankWebhookSecret() || EPHEMERAL_SIM_SECRET;
      const signature = computeStandardWebhookSignature(activeSecret, eventId, ts, rawBody);
      const verification = verifyStandardWebhookSignature({
        secret: activeSecret,
        webhookId: eventId,
        webhookTimestamp: ts,
        webhookSignature: signature,
        rawBody,
      });

      if (!verification.ok) {
        res.status(500).json({ error: verification.reason || 'Lỗi kiểm thử chữ ký.' });
        return;
      }

      const normalized = normalizeBankOpenApiPayload(payloadObj, eventId, {
        isTestOverride: true,
        signatureVerified: true,
      });
      storeWebhookEvent(normalized);

      res.json({
        ok: true,
        usedConfiguredSecret: Boolean(getConfiguredBankWebhookSecret()),
        verified: true,
        event: normalized,
      });
    }
  );

  // Authenticated manual JSON replay import from BankOpenAPI delivery logs
  app.post(
    '/api/bank-webhooks/import-json',
    requireVerifiedFirebaseAuth,
    (req: Request, res: Response) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const rawJson = typeof body.rawJson === 'string' ? body.rawJson.trim() : '';
      if (!rawJson || rawJson.length > 50_000) {
        res.status(400).json({ error: 'Chuỗi JSON Webhook không hợp lệ hoặc quá lớn.' });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        res.status(400).json({ error: 'Không thể đọc JSON. Vui lòng kiểm tra cú pháp JSON.' });
        return;
      }

      const items: Record<string, unknown>[] = Array.isArray(parsed)
        ? parsed.filter(
            (it): it is Record<string, unknown> =>
              Boolean(it && typeof it === 'object' && !Array.isArray(it))
          )
        : parsed && typeof parsed === 'object'
        ? [parsed as Record<string, unknown>]
        : [];

      if (items.length === 0 || items.length > 50) {
        res.status(400).json({
          error: 'Vui lòng dán 1 đến 50 sự kiện JSON hợp lệ từ BankOpenAPI.',
        });
        return;
      }

      const imported: NormalizedBankWebhookEvent[] = [];
      let duplicates = 0;
      for (const item of items) {
        const normalized = normalizeBankOpenApiPayload(item, '', {
          signatureVerified: false,
        });
        if (normalized.amount <= 0) continue;
        const { duplicate } = storeWebhookEvent(normalized);
        if (duplicate) {
          duplicates += 1;
        }
        imported.push(normalized);
      }

      if (imported.length === 0) {
        res.status(400).json({
          error: 'Không tìm thấy giao dịch nào có số tiền (amount) hợp lệ trong JSON.',
        });
        return;
      }

      res.json({
        ok: true,
        importedCount: imported.length - duplicates,
        duplicateCount: duplicates,
        events: imported,
      });
    }
  );

  // Verify Brevo API key (supports both Full and Restricted "Transactional email: All" keys)
  app.post(
    '/api/brevo/verify',
    requireVerifiedFirebaseAuth,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        if (!apiKey || apiKey.length > 256) {
          res.status(400).json({ error: 'Khóa API Brevo không hợp lệ.' });
          return;
        }

        const headers = {
          accept: 'application/json',
          'api-key': apiKey,
        };

        const accountRes = await fetch(`${BREVO_BASE_URL}/account`, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
        });

        if (accountRes.ok) {
          const data = (await accountRes.json()) as Record<string, unknown>;
          res.json({
            email: String(data.email || ''),
            companyName: String(data.companyName || ''),
          });
          return;
        }

        if (accountRes.status === 403) {
          const txRes = await fetch(
            `${BREVO_BASE_URL}/smtp/statistics/aggregatedReport`,
            { method: 'GET', headers, signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS) }
          );
          if (txRes.ok) {
            res.json({
              email: 'Khóa giới hạn quyền (Transactional email)',
              companyName: '',
            });
            return;
          }
          const txText = await txRes.text().catch(() => '');
          const txDetail = extractBrevoError(txText);
          res.status(403).json({
            error: `Khóa API Brevo chưa được cấp quyền "Transactional email → All".${txDetail ? ` (${txDetail})` : ''}`,
          });
          return;
        }

        const text = await accountRes.text().catch(() => '');
        const detail = extractBrevoError(text);
        if (accountRes.status === 401) {
          res.status(401).json({
            error: `Khóa API Brevo không hợp lệ hoặc đã bị thu hồi.${detail ? ` (${detail})` : ''}`,
          });
          return;
        }

        res.status(accountRes.status).json({
          error: `Lỗi kết nối Brevo (HTTP ${accountRes.status})${detail ? `: ${detail}` : ''}`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối máy chủ Brevo';
        res.status(502).json({ error: `Không thể kết nối tới Brevo: ${msg}` });
      }
    }
  );

  // Send transactional email via Brevo v3 REST API
  app.post(
    '/api/brevo/send',
    requireVerifiedFirebaseAuth,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        const fromAddress =
          typeof body.fromAddress === 'string'
            ? body.fromAddress.trim().toLowerCase()
            : '';
        const fromName =
          typeof body.fromName === 'string' ? body.fromName.trim().slice(0, 120) : '';
        const subject =
          typeof body.subject === 'string' ? body.subject.trim().slice(0, 500) : '';
        const text =
          typeof body.text === 'string' ? body.text.slice(0, 100000) : '';

        if (!apiKey || apiKey.length > 256) {
          res.status(400).json({ error: 'Thiếu khóa API Brevo hợp lệ.' });
          return;
        }
        if (!EMAIL_RE.test(fromAddress)) {
          res.status(400).json({ error: 'Địa chỉ email người gửi không hợp lệ.' });
          return;
        }
        if (!subject) {
          res.status(400).json({ error: 'Vui lòng nhập tiêu đề thư.' });
          return;
        }

        const to = normalizeRecipients(body.to);
        const cc = normalizeRecipients(body.cc);
        const bcc = normalizeRecipients(body.bcc);
        if (!to || to.length === 0 || !cc || !bcc) {
          res.status(400).json({ error: 'Danh sách email người nhận không hợp lệ.' });
          return;
        }

        const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
        if (rawAttachments.length > 20) {
          res.status(400).json({ error: 'Tối đa 20 tệp đính kèm cho mỗi thư.' });
          return;
        }

        const brevoAttachments: Array<{ name: string; content: string }> = [];
        let totalBase64Len = 0;
        for (const item of rawAttachments) {
          if (!item || typeof item !== 'object') {
            res.status(400).json({ error: 'Tệp đính kèm không hợp lệ.' });
            return;
          }
          const att = item as Record<string, unknown>;
          const filename = sanitizeAttachmentFilename(att.filename);
          const contentBase64 = String(att.contentBase64 || '').trim();
          if (!filename || !contentBase64) continue;
          if (!BASE64_RE.test(contentBase64)) {
            res.status(400).json({ error: 'Nội dung tệp đính kèm không đúng định dạng base64.' });
            return;
          }
          totalBase64Len += contentBase64.length;
          if (totalBase64Len > MAX_TOTAL_BASE64_LEN) {
            res.status(400).json({
              error: 'Tổng dung lượng tệp đính kèm vượt quá giới hạn 10 MB.',
            });
            return;
          }
          brevoAttachments.push({ name: filename, content: contentBase64 });
        }

        const senderName = fromName || fromAddress.split('@')[0] || 'Văn phòng';
        const htmlContent = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#0f172a;">${escapeHtml(
          text
        ).replace(/\r?\n/g, '<br/>')}</div>`;

        const payload: Record<string, unknown> = {
          sender: { email: fromAddress, name: senderName },
          replyTo: { email: fromAddress, name: senderName },
          to: to.map((r) => ({ email: r.address, ...(r.name ? { name: r.name } : {}) })),
          subject,
          textContent: text,
          htmlContent,
        };

        if (cc.length > 0) {
          payload.cc = cc.map((r) => ({
            email: r.address,
            ...(r.name ? { name: r.name } : {}),
          }));
        }
        if (bcc.length > 0) {
          payload.bcc = bcc.map((r) => ({
            email: r.address,
            ...(r.name ? { name: r.name } : {}),
          }));
        }
        if (brevoAttachments.length > 0) {
          payload.attachment = brevoAttachments;
        }

        const brevoRes = await fetch(`${BREVO_BASE_URL}/smtp/email`, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'api-key': apiKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
        });

        if (brevoRes.ok) {
          const data = (await brevoRes.json().catch(() => ({}))) as Record<
            string,
            unknown
          >;
          res.json({
            messageId: String(data.messageId || `brevo_${Date.now()}`),
          });
          return;
        }

        const errText = await brevoRes.text().catch(() => '');
        const detail = extractBrevoError(errText);

        if (brevoRes.status === 401 || brevoRes.status === 403) {
          res.status(brevoRes.status).json({
            error: `Brevo từ chối gửi thư (HTTP ${brevoRes.status}). Hãy kiểm tra khóa API Brevo có quyền "Transactional email → All" hoặc tài khoản Brevo đã kích hoạt gửi thư chưa.${detail ? ` Chi tiết: ${detail}` : ''}`,
          });
          return;
        }
        if (brevoRes.status === 400 || brevoRes.status === 422) {
          res.status(brevoRes.status).json({
            error: `Brevo báo lỗi dữ liệu hoặc tên miền gửi "${fromAddress}" chưa được xác thực (Authenticated) trên Brevo.${detail ? ` Chi tiết: ${detail}` : ''}`,
          });
          return;
        }
        if (brevoRes.status === 429) {
          res.status(429).json({
            error:
              'Đã đạt giới hạn gửi 300 thư/ngày của gói Brevo miễn phí. Vui lòng thử lại vào ngày mai.',
          });
          return;
        }

        res.status(brevoRes.status).json({
          error: `Lỗi gửi thư qua Brevo (HTTP ${brevoRes.status})${detail ? `: ${detail}` : ''}`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối Brevo';
        res.status(502).json({ error: `Không thể gửi thư qua Brevo: ${msg}` });
      }
    }
  );

  // Vite dev middleware or production static assets
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
