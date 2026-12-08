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

async function parseProxyResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'Trang web tĩnh (như GitHub Pages) không có máy chủ trung gian để kết nối Brevo vì Brevo chặn gọi trực tiếp từ trình duyệt. Vui lòng mở bằng đường dẫn ứng dụng Cloud Run / AI Studio để dùng tính năng gửi mail thật qua Brevo.'
      );
    }
    throw new Error(
      `Máy chủ trung gian trả về phản hồi không hợp lệ (HTTP ${res.status}). Vui lòng tải lại trang và thử lại.`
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

export async function verifyBrevoApiKey(apiKey: string): Promise<BrevoAccountInfo> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/brevo/verify', {
    method: 'POST',
    headers,
    body: JSON.stringify({ apiKey: apiKey.trim() }),
  });

  const data = await parseProxyResponse<{ email?: string; companyName?: string }>(res);
  return {
    email: String(data.email || ''),
    companyName: String(data.companyName || ''),
  };
}

export async function sendBrevoEmail(
  apiKey: string,
  input: SendBrevoEmailInput
): Promise<{ messageId: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/brevo/send', {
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

  const data = await parseProxyResponse<{ messageId?: string }>(res);
  return {
    messageId: String(data.messageId || `brevo_${Date.now()}`),
  };
}
