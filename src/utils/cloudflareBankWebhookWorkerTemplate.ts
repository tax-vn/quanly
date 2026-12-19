import firebaseConfig from '../../firebase-applet-config.json';

/**
 * Generates a ready-to-deploy, zero-dependency Cloudflare Worker script
 * that receives BankOpenAPI Standard Webhooks (POST /api/webhooks/bankopenapi)
 * AND optionally pulls missed/recent transactions from BankOpenAPI REST API
 * (GET https://app.bankopenapi.com/api/v1/transactions?type=credit&limit=50)
 * when BANKOPENAPI_API_KEY is configured in Cloudflare Secrets.
 */
export function buildCloudflareBankWebhookWorkerCode(): string {
  const firebaseWebApiKey = String(firebaseConfig.apiKey || '').trim();
  const firebaseProjectId = String(firebaseConfig.projectId || '').trim();
  const firebaseDatabaseId = String(
    (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
      'ai-studio-qunlhstmngngdoan-46146824-70d1-416f-b3a4-4c681fd4852a'
  ).trim();

  return `// Cầu nối miễn phí Cloudflare Worker cho BankOpenAPI (Webhook + Kéo giao dịch qua API)
// 1. Cloudflare -> Workers & Pages -> Create Worker (VD: bank-webhook) -> Edit code -> dán mã này -> Deploy
// 2. Tạo KV Namespace (Storage & Databases -> KV) -> Worker -> Settings -> Bindings -> Add KV Namespace -> Variable name: BANK_INBOX
// 3. Worker -> Settings -> Variables and Secrets -> Add Secret:
//    - BANKOPENAPI_WEBHOOK_SECRET = whsec_... (từ mục Webhook trên BankOpenAPI)
//    - BANKOPENAPI_API_KEY = boa_live_... (khuyến nghị thêm để nút "Đồng bộ hộp thư" kéo được cả các giao dịch đã về trước đó!)

const FIREBASE_WEB_API_KEY = '${firebaseWebApiKey}';
const FIREBASE_PROJECT_ID = '${firebaseProjectId}';
const FIREBASE_DATABASE_ID = '${firebaseDatabaseId}';
const BOOTSTRAP_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';
const BANKOPENAPI_API_BASE = 'https://app.bankopenapi.com/api/v1';
const WEBHOOK_TOLERANCE_SECONDS = 300;
const MAX_INBOX_EVENTS = 500;
const MAX_DELIVERY_LOGS = 20;
const KV_INBOX_KEY = 'bankopenapi_inbox_v1';
const KV_LOGS_KEY = 'bankopenapi_logs_v1';

// Bộ nhớ tạm dự phòng (chỉ sống trong 1 isolate ngắn hạn — bắt buộc gắn KV BANK_INBOX để lưu bền vững 24/7)
const memoryInbox = new Map();
const memoryLogs = [];

function isAllowedOrigin(origin) {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    if (u.protocol === 'https:') {
      return (
        u.hostname.endsWith('.github.io') ||
        u.hostname === 'dulieu.io.vn' ||
        u.hostname.endsWith('.dulieu.io.vn') ||
        u.hostname === 'dulieu.top' ||
        u.hostname.endsWith('.dulieu.top') ||
        u.hostname.endsWith('.run.app') ||
        u.hostname.endsWith('.usercontent.goog') ||
        u.hostname.endsWith('.googleusercontent.com')
      );
    }
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

function corsHeaders(origin) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
  };
  if (isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function jsonResponse(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin),
    },
  });
}

function base64ToBytes(b64) {
  // Hỗ trợ cả base64 chuẩn và base64url (không có dấu '=' ở cuối)
  let normalized = String(b64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4 !== 0) {
    normalized += '=';
  }
  const bin = atob(normalized);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function constantTimeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function decodeWebhookSecretBytes(secret) {
  const trimmed = String(secret || '').trim();
  if (trimmed.startsWith('whsec_')) {
    const body = trimmed.slice(6);
    try {
      return base64ToBytes(body);
    } catch {
      return new TextEncoder().encode(body);
    }
  }
  return new TextEncoder().encode(trimmed);
}

async function computeStandardWebhookSignature(secret, webhookId, webhookTimestamp, rawBody) {
  const keyBytes = decodeWebhookSecretBytes(secret);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signedPayload = webhookId + '.' + webhookTimestamp + '.' + rawBody;
  const sigBuf = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(signedPayload)
  );
  return 'v1,' + bytesToBase64(new Uint8Array(sigBuf));
}

async function verifyStandardWebhookSignature(secret, webhookId, webhookTimestamp, webhookSignature, rawBody) {
  if (!secret) {
    return { ok: false, reason: 'Chưa cấu hình BANKOPENAPI_WEBHOOK_SECRET trên Worker.' };
  }
  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return { ok: false, reason: 'Thiếu header Standard Webhooks (webhook-id, webhook-timestamp, webhook-signature).' };
  }
  const tsSec = Number(webhookTimestamp);
  if (!Number.isFinite(tsSec) || tsSec <= 0) {
    return { ok: false, reason: 'Header webhook-timestamp không hợp lệ.' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsSec) > WEBHOOK_TOLERANCE_SECONDS) {
    return { ok: false, reason: 'Timestamp webhook vượt quá ngưỡng an toàn 5 phút.' };
  }

  let expectedFull;
  try {
    expectedFull = await computeStandardWebhookSignature(secret, webhookId, webhookTimestamp, rawBody);
  } catch {
    return { ok: false, reason: 'Định dạng BANKOPENAPI_WEBHOOK_SECRET không hợp lệ.' };
  }
  const expectedSig = expectedFull.slice(3);

  const candidates = String(webhookSignature).trim().split(/\\s+/);
  for (const entry of candidates) {
    const commaIdx = entry.indexOf(',');
    if (commaIdx <= 0) continue;
    const version = entry.slice(0, commaIdx).trim();
    const providedSig = entry.slice(commaIdx + 1).trim();
    if (version !== 'v1' || !providedSig) continue;
    if (constantTimeEqualStrings(providedSig, expectedSig)) {
      return { ok: true };
    }
  }
  return { ok: false, reason: 'Chữ ký webhook-signature không khớp với BANKOPENAPI_WEBHOOK_SECRET.' };
}

function parseBankAmount(val) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.min(1000000000000, Math.round(val)));
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[^\\d.-]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) {
      return Math.max(0, Math.min(1000000000000, Math.round(n)));
    }
  }
  return 0;
}

function randomHex(len) {
  const arr = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, len);
}

function sanitizeEventId(raw, prefix) {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  if (cleaned) return cleaned;
  return prefix + '_' + Date.now() + '_' + randomHex(8);
}

function extractAccountNumber(data, payload) {
  const candidates = [
    data && data.accountNumber,
    data && data.bankAccountNumber,
    data && data.receivingAccountNumber,
    data && data.subAccount,
    data && typeof data.bankAccount === 'string' ? data.bankAccount : null,
    data && data.bankAccount && typeof data.bankAccount === 'object' ? data.bankAccount.accountNumber : null,
    payload && payload.accountNumber,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim().slice(0, 64);
    if (typeof c === 'number' && Number.isFinite(c)) return String(c).slice(0, 64);
  }
  return '';
}

function normalizeBankPayload(payload, headerEventId, options) {
  const data =
    payload && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? payload.data
      : payload || {};

  const eventType = String(
    (payload && (payload.type || payload.event)) || data.type || 'transaction.received'
  ).trim().slice(0, 64);

  const eventId = sanitizeEventId(headerEventId || (payload && payload.id) || data.id || '', 'evt');
  const transactionId = sanitizeEventId(
    data.id || data.transactionId || data.txnId || (payload && payload.id) || eventId,
    'txn'
  );
  const amount = parseBankAmount(
    data.amountReceived ?? data.amount ?? data.transferAmount ?? (payload && payload.amount) ?? 0
  );
  const content = String(
    data.content ?? data.description ?? data.memo ?? data.remark ?? data.transferContent ?? (payload && payload.content) ?? ''
  ).trim().slice(0, 1000);
  const reference = String(
    data.reference ?? data.bankReference ?? data.referenceCode ?? data.orderCode ?? data.code ?? (payload && payload.reference) ?? ''
  ).trim().slice(0, 120);
  const accountNumber = extractAccountNumber(data, payload);
  const rawDate = String(
    data.transactedAt ?? data.paidAt ?? data.transactionDate ?? data.createdAt ?? (payload && payload.createdAt) ?? new Date().toISOString()
  ).trim().slice(0, 64);
  const parsedDate = new Date(rawDate);
  const transactedAt = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();

  const isTest =
    options && options.isTestOverride !== undefined
      ? Boolean(options.isTestOverride)
      : (payload && payload.livemode === false) || data.livemode === false || eventType.toLowerCase().includes('test');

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
    signatureVerified: Boolean(options && options.signatureVerified),
  };
}

async function readDeliveryLogs(env) {
  if (env && env.BANK_INBOX && typeof env.BANK_INBOX.get === 'function') {
    try {
      const stored = await env.BANK_INBOX.get(KV_LOGS_KEY, 'json');
      if (Array.isArray(stored)) return stored.slice(0, MAX_DELIVERY_LOGS);
    } catch {}
    return [];
  }
  return memoryLogs.slice(0, MAX_DELIVERY_LOGS);
}

async function appendDeliveryLog(env, entry) {
  const cleanEntry = {
    atIso: new Date().toISOString(),
    status: Number(entry.status) || 200,
    eventType: String(entry.eventType || '').slice(0, 64),
    eventId: String(entry.eventId || '').slice(0, 100),
    amount: parseBankAmount(entry.amount || 0),
    reason: String(entry.reason || '').slice(0, 200),
    persistedToKv: Boolean(env && env.BANK_INBOX && typeof env.BANK_INBOX.put === 'function'),
  };
  try {
    const existing = await readDeliveryLogs(env);
    const next = [cleanEntry, ...existing].slice(0, MAX_DELIVERY_LOGS);
    if (env && env.BANK_INBOX && typeof env.BANK_INBOX.put === 'function') {
      await env.BANK_INBOX.put(KV_LOGS_KEY, JSON.stringify(next));
    } else {
      memoryLogs.unshift(cleanEntry);
      if (memoryLogs.length > MAX_DELIVERY_LOGS) memoryLogs.length = MAX_DELIVERY_LOGS;
    }
  } catch {}
}

async function readInboxEvents(env) {
  if (env && env.BANK_INBOX && typeof env.BANK_INBOX.get === 'function') {
    try {
      const stored = await env.BANK_INBOX.get(KV_INBOX_KEY, 'json');
      if (Array.isArray(stored)) {
        return stored;
      }
    } catch {}
    return [];
  }
  return Array.from(memoryInbox.values()).sort((a, b) =>
    String(b.receivedAtIso || '').localeCompare(String(a.receivedAtIso || ''))
  );
}

async function storeInboxEvent(env, event) {
  const existing = await readInboxEvents(env);
  if (
    existing.some(
      (it) =>
        it &&
        (it.eventId === event.eventId ||
          (event.transactionId && it.transactionId === event.transactionId))
    )
  ) {
    return { duplicate: true };
  }
  const next = [event, ...existing]
    .sort((a, b) => String(b.transactedAt || b.receivedAtIso || '').localeCompare(String(a.transactedAt || a.receivedAtIso || '')))
    .slice(0, MAX_INBOX_EVENTS);

  if (env && env.BANK_INBOX && typeof env.BANK_INBOX.put === 'function') {
    await env.BANK_INBOX.put(KV_INBOX_KEY, JSON.stringify(next));
  } else {
    memoryInbox.clear();
    for (const item of next) {
      memoryInbox.set(item.eventId, item);
    }
  }
  return { duplicate: false };
}

async function pullBankOpenApiTransactions(apiKey) {
  if (!apiKey) return { events: [], error: null };
  try {
    const res = await fetch(BANKOPENAPI_API_BASE + '/transactions?type=credit&limit=50', {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      return { events: [], error: 'BankOpenAPI API trả về HTTP ' + res.status };
    }
    const json = await res.json().catch(() => ({}));
    const list = Array.isArray(json && json.data)
      ? json.data
      : Array.isArray(json && json.transactions)
      ? json.transactions
      : Array.isArray(json)
      ? json
      : [];

    const events = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      // Bỏ qua giao dịch tiền ra (debit) nếu API trả lẫn
      const txDir = String(item.type || item.direction || '').toLowerCase();
      if (txDir === 'debit' || txDir === 'out' || txDir === 'outgoing') continue;

      const normalized = normalizeBankPayload(
        {
          type: 'transaction.received',
          id: item.id || item.transactionId || '',
          livemode: apiKey.startsWith('boa_test_') ? false : item.livemode,
          data: item,
        },
        '',
        { signatureVerified: true }
      );
      if (normalized.amount > 0) {
        events.push(normalized);
      }
    }
    return { events, error: null };
  } catch (err) {
    return { events: [], error: 'Không thể gọi BankOpenAPI API: ' + (err && err.message ? err.message : 'Lỗi mạng') };
  }
}

async function verifyFirebaseIdToken(idToken, apiKey) {
  if (!apiKey || !idToken) return null;
  try {
    const res = await fetch(
      'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const u = data && data.users && data.users[0];
    if (!u || !u.localId || !u.email || !u.emailVerified) return null;
    return { uid: u.localId, email: String(u.email).toLowerCase() };
  } catch {
    return null;
  }
}

async function verifyOfficeMember(caller, idToken, env) {
  if (caller.email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) return true;
  const projectId = (env && env.FIREBASE_PROJECT_ID) || FIREBASE_PROJECT_ID;
  const dbId = (env && env.FIREBASE_DATABASE_ID) || FIREBASE_DATABASE_ID;
  if (!projectId || !dbId) return false;
  const memberId = String(caller.email).toLowerCase().replace(/[^a-z0-9]/g, '_');
  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(projectId) +
    '/databases/' +
    encodeURIComponent(dbId) +
    '/documents/allowedMembers/' +
    encodeURIComponent(memberId);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + idToken, Accept: 'application/json' },
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function requireOfficeUser(request, env, origin) {
  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\\s+(.+)$/i);
  if (!match) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Phiên đăng nhập chưa hợp lệ. Vui lòng đăng nhập lại bằng Google.' },
        401,
        origin
      ),
    };
  }
  const idToken = match[1].trim();
  const fbKey = (env && env.FIREBASE_WEB_API_KEY) || FIREBASE_WEB_API_KEY;
  const caller = await verifyFirebaseIdToken(idToken, fbKey);
  if (!caller) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Không thể xác thực tài khoản Google. Vui lòng tải lại trang và thử lại.' },
        401,
        origin
      ),
    };
  }
  const allowed = await verifyOfficeMember(caller, idToken, env);
  if (!allowed) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Tài khoản này chưa được cấp quyền truy cập hệ thống văn phòng.' },
        403,
        origin
      ),
    };
  }
  return { ok: true, caller };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\\/+$/, '') || '/';
    const configuredSecret = String((env && env.BANKOPENAPI_WEBHOOK_SECRET) || '').trim();
    const configuredApiKey = String((env && env.BANKOPENAPI_API_KEY) || '').trim();
    const kvBound = Boolean(env && env.BANK_INBOX && typeof env.BANK_INBOX.get === 'function');

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === 'GET' && (pathname === '/' || pathname === '/api/health')) {
      return jsonResponse(
        {
          ok: true,
          service: 'bankopenapi-webhook-worker',
          configured: Boolean(configuredSecret),
          apiKeyConfigured: Boolean(configuredApiKey),
          kvBound,
        },
        200,
        origin
      );
    }

    // 1. Public BankOpenAPI Webhook Receiver
    if (pathname === '/api/webhooks/bankopenapi') {
      if (request.method === 'GET') {
        return jsonResponse(
          {
            ok: true,
            ready: true,
            method: 'POST',
            configured: Boolean(configuredSecret),
            apiKeyConfigured: Boolean(configuredApiKey),
            kvBound,
          },
          200,
          origin
        );
      }
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405, origin);
      }

      const rawBody = await request.text();
      let payload = {};
      if (rawBody && rawBody.trim()) {
        try {
          const parsed = JSON.parse(rawBody);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            payload = parsed;
          }
        } catch {
          await appendDeliveryLog(env, { status: 400, reason: 'Payload JSON không hợp lệ' });
          return jsonResponse({ error: 'Payload JSON không hợp lệ.' }, 400, origin);
        }
      }

      const webhookId = (request.headers.get('webhook-id') || request.headers.get('svix-id') || '').trim();
      const webhookTimestamp = (request.headers.get('webhook-timestamp') || request.headers.get('svix-timestamp') || '').trim();
      const webhookSignature = (request.headers.get('webhook-signature') || request.headers.get('svix-signature') || '').trim();

      const bodyData =
        payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
          ? payload.data
          : payload;
      const eventTypeLower = String(payload.type || payload.event || bodyData.type || '').trim().toLowerCase();
      const probeAmount = parseBankAmount(
        bodyData.amountReceived ?? bodyData.amount ?? bodyData.transferAmount ?? payload.amount ?? 0
      );
      const isLikelyUrlProbe =
        probeAmount <= 0 &&
        (eventTypeLower === '' ||
          eventTypeLower.includes('ping') ||
          eventTypeLower.includes('test') ||
          eventTypeLower.includes('verify') ||
          eventTypeLower.includes('check') ||
          eventTypeLower.includes('health'));

      if (!webhookSignature && isLikelyUrlProbe) {
        await appendDeliveryLog(env, {
          status: 200,
          eventType: eventTypeLower || 'url.probe',
          eventId: webhookId,
          amount: 0,
          reason: 'Kiểm tra URL thành công (probe)',
        });
        return jsonResponse({ ok: true, received: false, ping: true, configured: Boolean(configuredSecret) }, 200, origin);
      }

      if (!configuredSecret) {
        if (isLikelyUrlProbe || payload.livemode === false || bodyData.livemode === false) {
          await appendDeliveryLog(env, {
            status: 200,
            eventType: eventTypeLower || 'url.probe',
            eventId: webhookId,
            amount: probeAmount,
            reason: 'Chưa gắn BANKOPENAPI_WEBHOOK_SECRET (bỏ qua lưu)',
          });
          return jsonResponse(
            {
              ok: true,
              received: false,
              ping: true,
              configured: false,
              message: 'Endpoint đã thông POST. Hãy thêm BANKOPENAPI_WEBHOOK_SECRET vào Cloudflare Secrets.',
            },
            200,
            origin
          );
        }
        await appendDeliveryLog(env, {
          status: 503,
          eventType: eventTypeLower || 'transaction.received',
          eventId: webhookId,
          amount: probeAmount,
          reason: 'Thiếu BANKOPENAPI_WEBHOOK_SECRET trên Cloudflare Worker',
        });
        return jsonResponse(
          { error: 'Worker chưa cấu hình BANKOPENAPI_WEBHOOK_SECRET trong Cloudflare Secrets.' },
          503,
          origin
        );
      }

      const verification = await verifyStandardWebhookSignature(
        configuredSecret,
        webhookId,
        webhookTimestamp,
        webhookSignature,
        rawBody
      );
      if (!verification.ok) {
        await appendDeliveryLog(env, {
          status: 401,
          eventType: eventTypeLower || 'unknown',
          eventId: webhookId,
          amount: probeAmount,
          reason: verification.reason || 'Chữ ký không khớp',
        });
        return jsonResponse({ error: verification.reason || 'Chữ ký Webhook không hợp lệ.' }, 401, origin);
      }

      const normalized = normalizeBankPayload(payload, webhookId, { signatureVerified: true });
      const { duplicate } = await storeInboxEvent(env, normalized);

      await appendDeliveryLog(env, {
        status: 200,
        eventType: normalized.eventType,
        eventId: normalized.transactionId,
        amount: normalized.amount,
        reason: duplicate
          ? 'Trùng sự kiện (đã lưu trước đó)'
          : kvBound
          ? 'Đã xác thực & lưu vào KV BANK_INBOX'
          : 'Đã xác thực (chỉ lưu RAM tạm vì chưa gắn KV BANK_INBOX!)',
      });

      return jsonResponse(
        {
          received: true,
          duplicate,
          persistedToKv: kvBound,
          eventId: normalized.eventId,
          transactionId: normalized.transactionId,
        },
        200,
        origin
      );
    }

    // 2. Authenticated office routes
    if (pathname === '/api/bank-webhooks/status' && request.method === 'GET') {
      const authCheck = await requireOfficeUser(request, env, origin);
      if (!authCheck.ok) return authCheck.response;

      const events = await readInboxEvents(env);
      const recentLogs = await readDeliveryLogs(env);
      return jsonResponse(
        {
          configured: Boolean(configuredSecret),
          apiKeyConfigured: Boolean(configuredApiKey),
          kvBound,
          runtime: 'cloudflare-worker',
          endpointPath: '/api/webhooks/bankopenapi',
          webhookUrl: url.origin + '/api/webhooks/bankopenapi',
          inboxCount: events.length,
          lastReceivedAtIso: (events[0] && events[0].receivedAtIso) || null,
          recentLogs,
        },
        200,
        origin
      );
    }

    if (pathname === '/api/bank-webhooks/inbox' && request.method === 'GET') {
      const authCheck = await requireOfficeUser(request, env, origin);
      if (!authCheck.ok) return authCheck.response;

      const storedEvents = await readInboxEvents(env);
      let apiPulledCount = 0;
      let apiSyncError = null;

      // Nếu đã cấu hình BANKOPENAPI_API_KEY, tự động kéo thêm các giao dịch tiền vào từ BankOpenAPI API
      const mergedMap = new Map();
      for (const ev of storedEvents) {
        if (!ev) continue;
        const key = ev.transactionId || ev.eventId;
        if (key) mergedMap.set(key, ev);
      }

      if (configuredApiKey) {
        const pulled = await pullBankOpenApiTransactions(configuredApiKey);
        apiSyncError = pulled.error;
        for (const ev of pulled.events) {
          const key = ev.transactionId || ev.eventId;
          if (key && !mergedMap.has(key)) {
            mergedMap.set(key, ev);
            apiPulledCount += 1;
            await storeInboxEvent(env, ev);
          }
        }
      }

      const events = Array.from(mergedMap.values()).sort((a, b) =>
        String(b.transactedAt || b.receivedAtIso || '').localeCompare(String(a.transactedAt || a.receivedAtIso || ''))
      );

      return jsonResponse(
        {
          configured: Boolean(configuredSecret),
          apiKeyConfigured: Boolean(configuredApiKey),
          kvBound,
          apiPulledCount,
          apiSyncError,
          events,
        },
        200,
        origin
      );
    }

    if (pathname === '/api/bank-webhooks/simulate' && request.method === 'POST') {
      const authCheck = await requireOfficeUser(request, env, origin);
      if (!authCheck.ok) return authCheck.response;

      let body = {};
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Dữ liệu JSON không hợp lệ.' }, 400, origin);
      }

      const amount = parseBankAmount(body.amount);
      const content = String(body.content || '').trim().slice(0, 500);
      const reference = String(body.reference || '').trim().slice(0, 120);
      const accountNumber = String(body.accountNumber || '').trim().slice(0, 64);
      const eventType =
        body.eventType === 'payment_request.paid' ? 'payment_request.paid' : 'transaction.received';

      if (amount <= 0) {
        return jsonResponse({ error: 'Số tiền giao dịch thử nghiệm phải lớn hơn 0.' }, 400, origin);
      }
      if (!content) {
        return jsonResponse({ error: 'Vui lòng nhập nội dung chuyển khoản thử nghiệm.' }, 400, origin);
      }

      const eventId = 'evt_test_' + Date.now() + '_' + randomHex(8);
      const txId = 'txn_test_' + Date.now() + '_' + randomHex(8);
      const nowIso = new Date().toISOString();
      const payloadObj =
        eventType === 'payment_request.paid'
          ? {
              type: 'payment_request.paid',
              id: eventId,
              livemode: false,
              data: { id: txId, amountReceived: amount, content, reference, accountNumber, paidAt: nowIso },
            }
          : {
              type: 'transaction.received',
              id: eventId,
              livemode: false,
              data: { id: txId, amount, content, reference, accountNumber, transactedAt: nowIso },
            };

      const rawBody = JSON.stringify(payloadObj);
      const ts = String(Math.floor(Date.now() / 1000));
      const simSecret = configuredSecret || 'whsec_' + bytesToBase64(crypto.getRandomValues(new Uint8Array(24)));
      const signature = await computeStandardWebhookSignature(simSecret, eventId, ts, rawBody);
      const verification = await verifyStandardWebhookSignature(simSecret, eventId, ts, signature, rawBody);
      if (!verification.ok) {
        return jsonResponse({ error: verification.reason || 'Lỗi kiểm thử chữ ký.' }, 500, origin);
      }

      const normalized = normalizeBankPayload(payloadObj, eventId, {
        isTestOverride: true,
        signatureVerified: true,
      });
      await storeInboxEvent(env, normalized);

      return jsonResponse(
        {
          ok: true,
          usedConfiguredSecret: Boolean(configuredSecret),
          verified: true,
          event: normalized,
        },
        200,
        origin
      );
    }

    if (pathname === '/api/bank-webhooks/import-json' && request.method === 'POST') {
      const authCheck = await requireOfficeUser(request, env, origin);
      if (!authCheck.ok) return authCheck.response;

      let body = {};
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Dữ liệu JSON không hợp lệ.' }, 400, origin);
      }

      const rawJson = typeof body.rawJson === 'string' ? body.rawJson.trim() : '';
      if (!rawJson || rawJson.length > 50000) {
        return jsonResponse({ error: 'Chuỗi JSON Webhook không hợp lệ hoặc quá lớn.' }, 400, origin);
      }

      let parsed;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        return jsonResponse({ error: 'Không thể đọc JSON. Vui lòng kiểm tra cú pháp JSON.' }, 400, origin);
      }

      const items = Array.isArray(parsed)
        ? parsed.filter((it) => it && typeof it === 'object' && !Array.isArray(it))
        : parsed && typeof parsed === 'object'
        ? [parsed]
        : [];

      if (items.length === 0 || items.length > 50) {
        return jsonResponse({ error: 'Vui lòng dán 1 đến 50 sự kiện JSON hợp lệ từ BankOpenAPI.' }, 400, origin);
      }

      const imported = [];
      let duplicates = 0;
      for (const item of items) {
        const normalized = normalizeBankPayload(item, '', { signatureVerified: false });
        if (normalized.amount <= 0) continue;
        const { duplicate } = await storeInboxEvent(env, normalized);
        if (duplicate) duplicates += 1;
        imported.push(normalized);
      }

      if (imported.length === 0) {
        return jsonResponse({ error: 'Không tìm thấy giao dịch nào có số tiền (amount) hợp lệ trong JSON.' }, 400, origin);
      }

      return jsonResponse(
        {
          ok: true,
          importedCount: imported.length - duplicates,
          duplicateCount: duplicates,
          events: imported,
        },
        200,
        origin
      );
    }

    return jsonResponse({ error: 'Not found' }, 404, origin);
  },
};
`;
}
