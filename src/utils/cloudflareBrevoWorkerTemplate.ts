import firebaseConfig from '../../firebase-applet-config.json';

/**
 * Generates a ready-to-deploy, zero-dependency Cloudflare Worker script
 * that securely proxies Brevo API v3 requests for GitHub Pages deployments.
 * Every request is authenticated against Google Firebase Auth (accounts:lookup)
 * and restricted by a strict CORS origin allowlist.
 */
export function buildCloudflareBrevoWorkerCode(): string {
  const firebaseWebApiKey = String(firebaseConfig.apiKey || '').trim();
  const firebaseProjectId = String(firebaseConfig.projectId || '').trim();
  const firebaseDatabaseId = String(
    (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
      'ai-studio-qunlhstmngngdoan-46146824-70d1-416f-b3a4-4c681fd4852a'
  ).trim();

  return `// Cầu nối miễn phí Cloudflare Worker cho Brevo (dùng với GitHub Pages)
// Dán toàn bộ đoạn mã này vào Cloudflare -> Workers & Pages -> Create Worker -> Deploy

const BREVO_BASE_URL = 'https://api.brevo.com/v3';
const FIREBASE_WEB_API_KEY = '${firebaseWebApiKey}';
const FIREBASE_PROJECT_ID = '${firebaseProjectId}';
const FIREBASE_DATABASE_ID = '${firebaseDatabaseId}';
const BOOTSTRAP_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';
const EMAIL_RE = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
const BASE64_RE = /^[A-Za-z0-9+/=\\r\\n]+$/;
const MAX_TOTAL_BASE64_LEN = 15 * 1024 * 1024;

function sanitizeAttachmentFilename(raw) {
  return String(raw || '')
    .replace(/[\\x00-\\x1f\\x7f\\\\/]+/g, '_')
    .trim()
    .slice(0, 180);
}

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

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractBrevoError(bodyText) {
  if (!bodyText) return '';
  try {
    const parsed = JSON.parse(bodyText);
    if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim();
    if (typeof parsed.code === 'string' && parsed.code.trim()) return parsed.code.trim();
  } catch {}
  return String(bodyText).slice(0, 180);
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

function normalizeRecipients(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 50) return null;
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const address = String(item.address || '').trim().toLowerCase();
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 120) : undefined;
    if (!EMAIL_RE.test(address)) return null;
    out.push({ address, name });
  }
  return out;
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === 'GET' && (pathname === '/' || pathname === '/api/health')) {
      return jsonResponse({ ok: true, service: 'brevo-proxy-worker' }, 200, origin);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, origin);
    }

    const authHeader = request.headers.get('Authorization') || '';
    const match = authHeader.match(/^Bearer\\s+(.+)$/i);
    if (!match) {
      return jsonResponse(
        { error: 'Phiên đăng nhập chưa hợp lệ. Vui lòng đăng nhập lại bằng Google.' },
        401,
        origin
      );
    }

    const idToken = match[1].trim();
    const fbKey = (env && env.FIREBASE_WEB_API_KEY) || FIREBASE_WEB_API_KEY;
    const caller = await verifyFirebaseIdToken(idToken, fbKey);
    if (!caller) {
      return jsonResponse(
        { error: 'Không thể xác thực tài khoản Google. Vui lòng tải lại trang và thử lại.' },
        401,
        origin
      );
    }
    const allowed = await verifyOfficeMember(caller, idToken, env);
    if (!allowed) {
      return jsonResponse(
        { error: 'Tài khoản này chưa được cấp quyền truy cập hệ thống văn phòng.' },
        403,
        origin
      );
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Dữ liệu gửi lên không đúng định dạng JSON.' }, 400, origin);
    }

    if (pathname === '/api/brevo/verify') {
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      if (!apiKey || apiKey.length > 256) {
        return jsonResponse({ error: 'Khóa API Brevo không hợp lệ.' }, 400, origin);
      }

      const headers = { accept: 'application/json', 'api-key': apiKey };
      const accountRes = await fetch(BREVO_BASE_URL + '/account', { method: 'GET', headers });
      if (accountRes.ok) {
        const data = await accountRes.json();
        return jsonResponse(
          { email: String(data.email || ''), companyName: String(data.companyName || '') },
          200,
          origin
        );
      }

      if (accountRes.status === 403) {
        const txRes = await fetch(BREVO_BASE_URL + '/smtp/statistics/aggregatedReport', {
          method: 'GET',
          headers,
        });
        if (txRes.ok) {
          return jsonResponse(
            { email: 'Khóa giới hạn quyền (Transactional email)', companyName: '' },
            200,
            origin
          );
        }
        const txDetail = extractBrevoError(await txRes.text().catch(() => ''));
        return jsonResponse(
          {
            error:
              'Khóa API Brevo chưa được cấp quyền "Transactional email -> All".' +
              (txDetail ? ' (' + txDetail + ')' : ''),
          },
          403,
          origin
        );
      }

      const detail = extractBrevoError(await accountRes.text().catch(() => ''));
      if (accountRes.status === 401) {
        return jsonResponse(
          {
            error:
              'Khóa API Brevo không hợp lệ hoặc đã bị thu hồi.' +
              (detail ? ' (' + detail + ')' : ''),
          },
          401,
          origin
        );
      }
      return jsonResponse(
        { error: 'Lỗi kết nối Brevo (HTTP ' + accountRes.status + ')' + (detail ? ': ' + detail : '') },
        accountRes.status,
        origin
      );
    }

    if (pathname === '/api/brevo/send') {
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      const fromAddress = typeof body.fromAddress === 'string' ? body.fromAddress.trim().toLowerCase() : '';
      const fromName = typeof body.fromName === 'string' ? body.fromName.trim().slice(0, 120) : '';
      const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 500) : '';
      const text = typeof body.text === 'string' ? body.text.slice(0, 100000) : '';

      if (!apiKey || apiKey.length > 256) {
        return jsonResponse({ error: 'Thiếu khóa API Brevo hợp lệ.' }, 400, origin);
      }
      if (!EMAIL_RE.test(fromAddress)) {
        return jsonResponse({ error: 'Địa chỉ email người gửi không hợp lệ.' }, 400, origin);
      }
      if (!subject) {
        return jsonResponse({ error: 'Vui lòng nhập tiêu đề thư.' }, 400, origin);
      }

      const to = normalizeRecipients(body.to);
      const cc = normalizeRecipients(body.cc);
      const bcc = normalizeRecipients(body.bcc);
      if (!to || to.length === 0 || !cc || !bcc) {
        return jsonResponse({ error: 'Danh sách email người nhận không hợp lệ.' }, 400, origin);
      }

      const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
      if (rawAttachments.length > 20) {
        return jsonResponse({ error: 'Tối đa 20 tệp đính kèm cho mỗi thư.' }, 400, origin);
      }

      const brevoAttachments = [];
      let totalBase64Len = 0;
      for (const att of rawAttachments) {
        if (!att || typeof att !== 'object') continue;
        const filename = sanitizeAttachmentFilename(att.filename);
        const contentBase64 = String(att.contentBase64 || '').replace(/\\s+/g, '');
        if (!filename || !contentBase64) continue;
        if (!BASE64_RE.test(contentBase64)) {
          return jsonResponse({ error: 'Dữ liệu tệp đính kèm không hợp lệ.' }, 400, origin);
        }
        totalBase64Len += contentBase64.length;
        if (totalBase64Len > MAX_TOTAL_BASE64_LEN) {
          return jsonResponse({ error: 'Tổng dung lượng tệp đính kèm vượt quá 10 MB.' }, 400, origin);
        }
        brevoAttachments.push({ name: filename, content: contentBase64 });
      }

      const senderName = fromName || fromAddress.split('@')[0] || 'Văn phòng';
      const htmlContent =
        '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#0f172a;">' +
        escapeHtml(text).replace(/\\r?\\n/g, '<br/>') +
        '</div>';

      const payload = {
        sender: { email: fromAddress, name: senderName },
        replyTo: { email: fromAddress, name: senderName },
        to: to.map((r) => ({ email: r.address, ...(r.name ? { name: r.name } : {}) })),
        subject,
        textContent: text,
        htmlContent,
      };
      if (cc.length > 0) {
        payload.cc = cc.map((r) => ({ email: r.address, ...(r.name ? { name: r.name } : {}) }));
      }
      if (bcc.length > 0) {
        payload.bcc = bcc.map((r) => ({ email: r.address, ...(r.name ? { name: r.name } : {}) }));
      }
      if (brevoAttachments.length > 0) {
        payload.attachment = brevoAttachments;
      }

      const brevoRes = await fetch(BREVO_BASE_URL + '/smtp/email', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify(payload),
      });

      if (brevoRes.ok) {
        const data = await brevoRes.json().catch(() => ({}));
        return jsonResponse({ messageId: String(data.messageId || 'brevo_' + Date.now()) }, 200, origin);
      }

      const detail = extractBrevoError(await brevoRes.text().catch(() => ''));
      if (brevoRes.status === 401 || brevoRes.status === 403) {
        return jsonResponse(
          {
            error:
              'Brevo từ chối gửi thư (HTTP ' +
              brevoRes.status +
              '). Kiểm tra quyền "Transactional email -> All".' +
              (detail ? ' Chi tiết: ' + detail : ''),
          },
          brevoRes.status,
          origin
        );
      }
      if (brevoRes.status === 400 || brevoRes.status === 422) {
        return jsonResponse(
          {
            error:
              'Tên miền gửi "' +
              fromAddress +
              '" chưa được xác thực trên Brevo hoặc dữ liệu không hợp lệ.' +
              (detail ? ' Chi tiết: ' + detail : ''),
          },
          brevoRes.status,
          origin
        );
      }
      if (brevoRes.status === 429) {
        return jsonResponse(
          { error: 'Đã đạt giới hạn 300 thư/ngày của gói Brevo miễn phí.' },
          429,
          origin
        );
      }
      return jsonResponse(
        { error: 'Lỗi gửi thư qua Brevo (HTTP ' + brevoRes.status + ')' + (detail ? ': ' + detail : '') },
        brevoRes.status,
        origin
      );
    }

    return jsonResponse({ error: 'Not found' }, 404, origin);
  },
};
`;
}
