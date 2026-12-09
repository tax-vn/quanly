import { auth } from '../firebase';
import { SendSmtpAttachmentInput } from './smtpDevApi';

export interface BrevoAccountInfo {
  email: string;
  companyName: string;
}

export interface SendBrevoEmailInput {
  fromAddress: string;
  fromName?: string;
  to: Array<{ address: string; name?: string }>;
  cc?: Array<{ address: string; name?: string }>;
  bcc?: Array<{ address: string; name?: string }>;
  subject: string;
  text: string;
  attachments?: SendSmtpAttachmentInput[];
}

export function normalizeBrevoProxyUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      'Đường dẫn cầu nối Brevo không hợp lệ (cần bắt đầu bằng https://, ví dụ: https://brevo-proxy.xxx.workers.dev).'
    );
  }

  const isLocal =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocal) {
    throw new Error('Đường dẫn cầu nối Brevo bắt buộc phải dùng giao thức bảo mật https://.');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/api\/brevo\/(verify|send)$/i, '');
  return `${parsed.origin}${cleanPath}`;
}

function buildBrevoEndpoint(routePath: string, proxyBaseUrl?: string): string {
  const cleanBase = normalizeBrevoProxyUrl(proxyBaseUrl);
  if (!cleanBase) return routePath;
  return `${cleanBase}${routePath}`;
}

async function getAuthHeaders(): Promise<HeadersInit> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Bạn chưa đăng nhập Google. Vui lòng đăng nhập lại trước khi thực hiện.');
  }
  const idToken = await currentUser.getIdToken();
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

async function parseProxyResponse<T>(res: Response, hasCustomProxy: boolean): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      if (hasCustomProxy) {
        throw new Error(
          'Đường dẫn cầu nối Brevo chưa đúng hoặc chưa triển khai (Deploy) mã Cloudflare Worker. Vui lòng kiểm tra lại đường link cầu nối.'
        );
      }
      throw new Error(
        'Trang GitHub Pages cần dán thêm "Đường dẫn cầu nối Brevo (Cloudflare Worker)" bên dưới để gửi mail thật qua Brevo. Bấm "Hướng dẫn tạo cầu nối miễn phí (3 bước)" ngay trong khung này.'
      );
    }
    throw new Error(
      `Máy chủ cầu nối trả về phản hồi không hợp lệ (HTTP ${res.status}). Vui lòng kiểm tra lại và thử lại.`
    );
  }

  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : `Lỗi kết nối Brevo (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function verifyBrevoApiKey(
  apiKey: string,
  proxyBaseUrl?: string
): Promise<BrevoAccountInfo> {
  const headers = await getAuthHeaders();
  const endpoint = buildBrevoEndpoint('/api/brevo/verify', proxyBaseUrl);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ apiKey: apiKey.trim() }),
    });
  } catch {
    throw new Error(
      proxyBaseUrl?.trim()
        ? 'Không thể kết nối tới đường dẫn cầu nối Brevo. Hãy kiểm tra bạn đã bấm Deploy Worker trên Cloudflare và sao chép đúng link https://...workers.dev chưa.'
        : 'Không thể kết nối máy chủ trung gian Brevo. Vui lòng thử lại.'
    );
  }

  const data = await parseProxyResponse<{ email?: string; companyName?: string }>(
    res,
    Boolean(proxyBaseUrl?.trim())
  );
  return {
    email: String(data.email || ''),
    companyName: String(data.companyName || ''),
  };
}

export async function sendBrevoEmail(
  apiKey: string,
  input: SendBrevoEmailInput,
  proxyBaseUrl?: string
): Promise<{ messageId: string }> {
  const headers = await getAuthHeaders();
  const endpoint = buildBrevoEndpoint('/api/brevo/send', proxyBaseUrl);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        apiKey: apiKey.trim(),
        fromAddress: input.fromAddress,
        fromName: input.fromName,
        to: input.to,
        cc: input.cc,
        bcc: input.bcc,
        subject: input.subject,
        text: input.text,
        attachments: input.attachments,
      }),
    });
  } catch {
    throw new Error(
      proxyBaseUrl?.trim()
        ? 'Không thể kết nối tới đường dẫn cầu nối Brevo. Hãy kiểm tra lại link Cloudflare Worker trong Mail ảo → Cài đặt.'
        : 'Không thể kết nối máy chủ gửi thư Brevo. Vui lòng thử lại.'
    );
  }

  const data = await parseProxyResponse<{ messageId?: string }>(
    res,
    Boolean(proxyBaseUrl?.trim())
  );
  return {
    messageId: String(data.messageId || `brevo_${Date.now()}`),
  };
}
