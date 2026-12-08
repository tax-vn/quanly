import { GitHubConfig, JobRecord, SuspensionRecord } from '../types';

const CONFIG_KEY = 'qlhs_unified_gh_config';
const LEGACY_JOBS_CONFIG_KEY = 'qlcv_gh_config';
const LEGACY_SUSP_CONFIG_KEY = 'ghSyncConfig';
const LOCAL_JOBS_KEY = 'qlhs_local_jobs_cache';
const LOCAL_SUSP_KEY = 'qlhs_local_suspensions_cache';

export const DEFAULT_GITHUB_CONFIG: GitHubConfig = {
  owner: '',
  repo: '',
  token: '',
  jobsPath: 'database.json',
  suspensionsPath: 'data.json',
};

export function loadSavedGitHubConfig(): GitHubConfig {
  try {
    const unified = localStorage.getItem(CONFIG_KEY);
    if (unified) {
      const parsed = JSON.parse(unified);
      return {
        owner: parsed.owner || '',
        repo: parsed.repo || '',
        token: parsed.token || '',
        jobsPath: parsed.jobsPath || 'database.json',
        suspensionsPath: parsed.suspensionsPath || 'data.json',
      };
    }

    // Auto-migrate from either legacy single-file HTML config if present
    const legacyJobsRaw = localStorage.getItem(LEGACY_JOBS_CONFIG_KEY);
    const legacySuspRaw = localStorage.getItem(LEGACY_SUSP_CONFIG_KEY);
    const legacyJobs = legacyJobsRaw ? JSON.parse(legacyJobsRaw) : null;
    const legacySusp = legacySuspRaw ? JSON.parse(legacySuspRaw) : null;

    if (legacyJobs || legacySusp) {
      return {
        owner: legacyJobs?.owner || legacySusp?.owner || '',
        repo: legacyJobs?.repo || legacySusp?.repo || '',
        token: legacyJobs?.token || legacySusp?.token || '',
        jobsPath: legacyJobs?.path || 'database.json',
        suspensionsPath: legacySusp?.path || 'data.json',
      };
    }
  } catch {
    // Ignore corrupted storage
  }
  return { ...DEFAULT_GITHUB_CONFIG };
}

export function saveGitHubConfig(config: GitHubConfig): void {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
}

export function clearGitHubConfig(): void {
  localStorage.removeItem(CONFIG_KEY);
}

export function isConfigValid(config: GitHubConfig): boolean {
  return Boolean(
    config.owner.trim() && config.repo.trim() && config.token.trim()
  );
}

export function loadLocalJobs(): JobRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_JOBS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalJobs(data: JobRecord[]): void {
  try {
    localStorage.setItem(LOCAL_JOBS_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadLocalSuspensions(): SuspensionRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_SUSP_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalSuspensions(data: SuspensionRecord[]): void {
  try {
    localStorage.setItem(LOCAL_SUSP_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota issues
  }
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function decodeBase64Utf8(base64Str: string): string {
  const clean = base64Str.replace(/\n/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export type FetchFileResult<T> =
  | { status: 'ok'; data: T[]; sha: string }
  | { status: 'not_found' }
  | { status: 'error'; message: string; httpStatus?: number };

export async function fetchGitHubJsonFile<T>(
  config: GitHubConfig,
  filePath: string
): Promise<FetchFileResult<T>> {
  const cleanPath = filePath.replace(/^\/+/, '');
  const url = `https://api.github.com/repos/${encodeURIComponent(
    config.owner.trim()
  )}/${encodeURIComponent(config.repo.trim())}/contents/${cleanPath}`;

  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `token ${config.token.trim()}`,
        Accept: 'application/vnd.github.v3+json',
      },
      cache: 'no-store',
    });

    if (res.status === 404) {
      return { status: 'not_found' };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        status: 'error',
        httpStatus: res.status,
        message: 'Token GitHub không hợp lệ hoặc không đủ quyền truy cập Repo.',
      };
    }

    if (!res.ok) {
      return {
        status: 'error',
        httpStatus: res.status,
        message: `Không thể tải ${cleanPath} (Mã lỗi ${res.status}).`,
      };
    }

    const jsonRes = await res.json();
    const decoded = decodeBase64Utf8(jsonRes.content || '');
    const parsed = JSON.parse(decoded);

    return {
      status: 'ok',
      data: Array.isArray(parsed) ? (parsed as T[]) : [],
      sha: jsonRes.sha || '',
    };
  } catch (err) {
    return {
      status: 'error',
      message:
        err instanceof Error
          ? `Lỗi kết nối GitHub: ${err.message}`
          : 'Lỗi kết nối GitHub không xác định.',
    };
  }
}

export type PushFileResult =
  | { status: 'ok'; sha: string }
  | { status: 'conflict'; message: string }
  | { status: 'error'; message: string };

export async function pushGitHubJsonFile<T>(
  config: GitHubConfig,
  filePath: string,
  data: T[],
  sha: string | null,
  commitMessage: string
): Promise<PushFileResult> {
  const cleanPath = filePath.replace(/^\/+/, '');
  const url = `https://api.github.com/repos/${encodeURIComponent(
    config.owner.trim()
  )}/${encodeURIComponent(config.repo.trim())}/contents/${cleanPath}`;

  const contentStr = JSON.stringify(data, null, 2);
  const encodedContent = encodeBase64Utf8(contentStr);

  const body: Record<string, string> = {
    message: commitMessage,
    content: encodedContent,
  };
  if (sha) {
    body.sha = sha;
  }

  try {
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `token ${config.token.trim()}`,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (res.status === 409 || res.status === 422) {
      return {
        status: 'conflict',
        message:
          'Dữ liệu trên GitHub vừa được thay đổi ở thiết bị khác (xung đột phiên bản). Vui lòng tải lại bản mới nhất từ Cloud trước khi lưu.',
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        status: 'error',
        message: 'Token GitHub không có quyền ghi vào kho lưu trữ này.',
      };
    }

    if (!res.ok) {
      return {
        status: 'error',
        message: `Không thể lưu ${cleanPath} lên Cloud (Mã lỗi ${res.status}).`,
      };
    }

    const responseData = await res.json();
    return {
      status: 'ok',
      sha: responseData?.content?.sha || sha || '',
    };
  } catch (err) {
    return {
      status: 'error',
      message:
        err instanceof Error
          ? `Lỗi gửi dữ liệu lên GitHub: ${err.message}`
          : 'Lỗi mạng khi gửi dữ liệu lên GitHub.',
    };
  }
}
