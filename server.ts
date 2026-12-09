import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BREVO_BASE_URL = 'https://api.brevo.com/v3';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TOTAL_BASE64_LEN = 15 * 1024 * 1024; // ~11 MB binary

function loadFirebaseWebApiKey(): string {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        apiKey?: string;
      };
      if (parsed.apiKey) return String(parsed.apiKey).trim();
    }
  } catch {
    // Ignore config read errors
  }
  return (process.env.FIREBASE_WEB_API_KEY || '').trim();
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
      return parsed.message.trim();
    }
    if (typeof parsed.code === 'string' && parsed.code.trim()) {
      return parsed.code.trim();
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
  const caller = await verifyFirebaseIdToken(match[1].trim());
  if (!caller) {
    res.status(401).json({
      error: 'Không thể xác thực tài khoản Google. Vui lòng tải lại trang và thử lại.',
    });
    return;
  }
  next();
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
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '20mb' }));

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
            { method: 'GET', headers }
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
          const filename = String(att.filename || '').trim().slice(0, 200);
          const contentBase64 = String(att.contentBase64 || '').trim();
          if (!filename || !contentBase64) continue;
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
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
