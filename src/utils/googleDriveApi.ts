/**
 * Client-side Google Drive API v3 helper using the in-memory OAuth access token.
 * All requests run directly from the browser with `Authorization: Bearer <token>`.
 */

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  createdTime?: string;
  webViewLink?: string;
  webContentLink?: string;
  iconLink?: string;
  parents?: string[];
  ownerName?: string;
  ownerEmail?: string;
  shared?: boolean;
  isFolder: boolean;
  isAnyoneViewer: boolean;
}

export interface DriveResolvedDownloadFile {
  file: DriveFileItem;
  folderPath: string;
}

export interface DriveStorageQuota {
  limitBytes: number;
  usageBytes: number;
  usageInDriveBytes: number;
  usageInDriveTrashBytes: number;
  usedPct: number;
  usedPctLabel: string;
  userDisplayName: string;
  userEmail: string;
}

export type DriveFileCategory = 'all' | 'folders' | 'pdf' | 'spreadsheets' | 'documents' | 'images';

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Phiên kết nối Google Drive đã hết hạn. Vui lòng kết nối lại.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

interface RawDriveFile {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  createdTime?: string;
  webViewLink?: string;
  webContentLink?: string;
  iconLink?: string;
  parents?: string[];
  owners?: Array<{ displayName?: string; emailAddress?: string }>;
  shared?: boolean;
  permissions?: Array<{ id?: string; type?: string; role?: string }>;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function mapRawDriveFile(raw: RawDriveFile): DriveFileItem {
  const mimeType = raw.mimeType || 'application/octet-stream';
  const owner = raw.owners?.[0];
  const isAnyoneViewer = Array.isArray(raw.permissions)
    ? raw.permissions.some((p) => p.type === 'anyone')
    : false;
  return {
    id: raw.id || '',
    name: raw.name || '(Không có tên)',
    mimeType,
    sizeBytes: raw.size ? Number(raw.size) || 0 : 0,
    modifiedTime: raw.modifiedTime || '',
    createdTime: raw.createdTime,
    webViewLink:
      raw.webViewLink ||
      (mimeType === DRIVE_FOLDER_MIME
        ? `https://drive.google.com/drive/folders/${raw.id}`
        : `https://drive.google.com/file/d/${raw.id}/view`),
    webContentLink: raw.webContentLink,
    iconLink: raw.iconLink,
    parents: raw.parents,
    ownerName: owner?.displayName,
    ownerEmail: owner?.emailAddress,
    shared: Boolean(raw.shared),
    isFolder: mimeType === DRIVE_FOLDER_MIME,
    isAnyoneViewer,
  };
}

async function driveFetch(
  accessToken: string,
  url: string,
  init?: RequestInit
): Promise<Response> {
  const headers = new Headers(init?.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }

  if (!res.ok) {
    let errDetail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error?.message) {
        errDetail = data.error.message;
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(`Google Drive lỗi: ${errDetail}`);
  }

  return res;
}

export async function fetchDriveAbout(accessToken: string): Promise<DriveStorageQuota> {
  const url =
    'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)';
  const res = await driveFetch(accessToken, url);
  const data = (await res.json()) as {
    user?: { displayName?: string; emailAddress?: string };
    storageQuota?: {
      limit?: string;
      usage?: string;
      usageInDrive?: string;
      usageInDriveTrash?: string;
    };
  };

  const limitBytes = Number(data.storageQuota?.limit || 0);
  const usageBytes = Number(data.storageQuota?.usage || 0);
  const usageInDriveBytes = Number(data.storageQuota?.usageInDrive || 0);
  const usageInDriveTrashBytes = Number(data.storageQuota?.usageInDriveTrash || 0);

  const usedPct = limitBytes > 0 ? Math.min(100, (usageBytes / limitBytes) * 100) : 0;
  const usedPctLabel =
    limitBytes <= 0
      ? 'Không giới hạn'
      : usedPct === 0
      ? '0%'
      : usedPct < 0.1
      ? '< 0,1%'
      : `${usedPct.toFixed(1).replace('.', ',')}%`;

  return {
    limitBytes,
    usageBytes,
    usageInDriveBytes,
    usageInDriveTrashBytes,
    usedPct,
    usedPctLabel,
    userDisplayName: data.user?.displayName || '',
    userEmail: data.user?.emailAddress || '',
  };
}

export async function listDriveFiles(
  accessToken: string,
  options?: {
    parentId?: string | null;
    searchQuery?: string;
    category?: DriveFileCategory;
    pageToken?: string;
    pageSize?: number;
  }
): Promise<{ files: DriveFileItem[]; nextPageToken: string | null }> {
  const clauses: string[] = ['trashed = false'];
  const search = options?.searchQuery?.trim();
  const category = options?.category || 'all';

  // When searching globally, search across all of Drive; otherwise browse inside parentId
  if (!search) {
    const parent = options?.parentId || 'root';
    clauses.push(`'${escapeDriveQueryValue(parent)}' in parents`);
  } else {
    const safeSearch = escapeDriveQueryValue(search);
    clauses.push(`name contains '${safeSearch}'`);
  }

  if (category === 'folders') {
    clauses.push(`mimeType = '${DRIVE_FOLDER_MIME}'`);
  } else if (category === 'pdf') {
    clauses.push(`mimeType = 'application/pdf'`);
  } else if (category === 'spreadsheets') {
    clauses.push(
      `(mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or mimeType = 'application/vnd.ms-excel' or mimeType = 'text/csv')`
    );
  } else if (category === 'documents') {
    clauses.push(
      `(mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' or mimeType = 'application/msword')`
    );
  } else if (category === 'images') {
    clauses.push(`mimeType contains 'image/'`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,createdTime,webViewLink,webContentLink,iconLink,parents,owners(displayName,emailAddress),shared,permissions(id,type,role))',
    orderBy: 'folder,modifiedTime desc',
    pageSize: String(options?.pageSize || 50),
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  if (options?.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const res = await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  const data = (await res.json()) as {
    files?: RawDriveFile[];
    nextPageToken?: string;
  };

  return {
    files: (data.files || []).map(mapRawDriveFile),
    nextPageToken: data.nextPageToken || null,
  };
}

export async function createDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string | null
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: name.trim(),
    mimeType: DRIVE_FOLDER_MIME,
  };
  if (parentId && parentId !== 'root') {
    metadata.parents = [parentId];
  }

  const params = new URLSearchParams({
    fields:
      'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,webContentLink,parents,owners(displayName,emailAddress),shared',
  });

  const res = await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    }
  );
  const raw = (await res.json()) as RawDriveFile;
  return mapRawDriveFile(raw);
}

export async function findOrCreateDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string | null
): Promise<{ folder: DriveFileItem; created: boolean }> {
  const parent = parentId || 'root';
  const safeName = escapeDriveQueryValue(name.trim());
  const q = [
    'trashed = false',
    `mimeType = '${DRIVE_FOLDER_MIME}'`,
    `name = '${safeName}'`,
    `'${escapeDriveQueryValue(parent)}' in parents`,
  ].join(' and ');

  const params = new URLSearchParams({
    q,
    fields:
      'files(id,name,mimeType,size,modifiedTime,createdTime,webViewLink,parents,owners(displayName,emailAddress),shared)',
    pageSize: '1',
  });

  const res = await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  const data = (await res.json()) as { files?: RawDriveFile[] };
  if (data.files && data.files.length > 0) {
    return { folder: mapRawDriveFile(data.files[0]), created: false };
  }

  const createdFolder = await createDriveFolder(accessToken, name.trim(), parent);
  return { folder: createdFolder, created: true };
}

export async function uploadFileToDrive(
  accessToken: string,
  file: File | Blob,
  fileName: string,
  mimeType: string,
  parentId?: string | null
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: fileName,
  };
  if (parentId && parentId !== 'root') {
    metadata.parents = [parentId];
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append(
    'file',
    file instanceof File
      ? file
      : new File([file], fileName, { type: mimeType || 'application/octet-stream' })
  );

  const params = new URLSearchParams({
    uploadType: 'multipart',
    fields:
      'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,webContentLink,parents,owners(displayName,emailAddress),shared',
  });

  const res = await driveFetch(
    accessToken,
    `https://www.googleapis.com/upload/drive/v3/files?${params.toString()}`,
    {
      method: 'POST',
      body: form,
    }
  );
  const raw = (await res.json()) as RawDriveFile;
  return mapRawDriveFile(raw);
}

export async function renameDriveFile(
  accessToken: string,
  fileId: string,
  newName: string
): Promise<DriveFileItem> {
  const params = new URLSearchParams({
    fields:
      'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,webContentLink,parents,owners(displayName,emailAddress),shared',
  });
  const res = await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
  const raw = (await res.json()) as RawDriveFile;
  return mapRawDriveFile(raw);
}

export async function trashDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }
  );
}

/**
 * Sets Google Drive General Access to "Anyone with the link -> Viewer" (role: reader, type: anyone)
 * and returns the canonical shareable webViewLink.
 */
export async function enableAnyoneViewerSharing(
  accessToken: string,
  fileId: string,
  fallbackLink?: string
): Promise<{ webViewLink: string }> {
  await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/permissions?supportsAllDrives=true`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );

  const infoRes = await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?fields=webViewLink&supportsAllDrives=true`
  );
  const info = (await infoRes.json()) as { webViewLink?: string };
  return {
    webViewLink: info.webViewLink || fallbackLink || `https://drive.google.com/file/d/${fileId}/view`,
  };
}

export async function expandDriveItemsForDownload(
  accessToken: string,
  items: DriveFileItem[],
  options?: {
    signal?: AbortSignal;
    maxFiles?: number;
    maxDepth?: number;
    onProgress?: (info: {
      scannedFolders: number;
      foundFiles: number;
      currentFolderName: string;
    }) => void;
  }
): Promise<{
  files: DriveResolvedDownloadFile[];
  truncated: boolean;
  scannedFolders: number;
}> {
  const maxFiles = options?.maxFiles ?? 500;
  const maxDepth = options?.maxDepth ?? 10;
  const signal = options?.signal;

  const resolved: DriveResolvedDownloadFile[] = [];
  const seenFileIds = new Set<string>();
  const visitedFolderIds = new Set<string>();
  let truncated = false;
  let scannedFolders = 0;

  const checkAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
  };

  const scanFolder = async (folder: DriveFileItem, pathPrefix: string, depth: number) => {
    checkAborted();
    if (depth > maxDepth || visitedFolderIds.has(folder.id)) return;
    visitedFolderIds.add(folder.id);
    scannedFolders += 1;

    const currentPath = pathPrefix ? `${pathPrefix} / ${folder.name}` : folder.name;
    options?.onProgress?.({
      scannedFolders,
      foundFiles: resolved.length,
      currentFolderName: currentPath,
    });

    const subfolders: DriveFileItem[] = [];
    let pageToken: string | null = null;

    do {
      checkAborted();
      const q = [
        'trashed = false',
        `'${escapeDriveQueryValue(folder.id)}' in parents`,
      ].join(' and ');

      const params = new URLSearchParams({
        q,
        fields:
          'nextPageToken,files(id,name,mimeType,size,modifiedTime,createdTime,webViewLink,webContentLink,iconLink,parents,owners(displayName,emailAddress),shared,permissions(id,type,role))',
        orderBy: 'folder,name',
        pageSize: '100',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const res = await driveFetch(
        accessToken,
        `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
        { signal }
      );
      const data = (await res.json()) as {
        files?: RawDriveFile[];
        nextPageToken?: string;
      };

      const batch = (data.files || []).map(mapRawDriveFile);
      for (const child of batch) {
        if (child.isFolder) {
          subfolders.push(child);
        } else {
          if (resolved.length >= maxFiles) {
            truncated = true;
            break;
          }
          if (!seenFileIds.has(child.id)) {
            seenFileIds.add(child.id);
            resolved.push({ file: child, folderPath: currentPath });
          }
        }
      }

      options?.onProgress?.({
        scannedFolders,
        foundFiles: resolved.length,
        currentFolderName: currentPath,
      });

      if (truncated) break;
      pageToken = data.nextPageToken || null;
    } while (pageToken);

    if (!truncated && depth < maxDepth) {
      for (const sub of subfolders) {
        if (truncated) break;
        await scanFolder(sub, currentPath, depth + 1);
      }
    }
  };

  for (const item of items) {
    checkAborted();
    if (item.isFolder) {
      if (!truncated) {
        await scanFolder(item, '', 0);
      }
    } else {
      if (resolved.length >= maxFiles) {
        truncated = true;
        break;
      }
      if (!seenFileIds.has(item.id)) {
        seenFileIds.add(item.id);
        resolved.push({ file: item, folderPath: '' });
      }
    }
  }

  return { files: resolved, truncated, scannedFolders };
}

export async function downloadDriveFile(
  accessToken: string,
  file: DriveFileItem,
  options?: { signal?: AbortSignal }
): Promise<void> {
  let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    file.id
  )}?alt=media&supportsAllDrives=true`;
  let downloadName = file.name;

  // Google Workspace native docs must be exported rather than fetched via alt=media
  if (file.mimeType === 'application/vnd.google-apps.document') {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      file.id
    )}/export?mimeType=application/vnd.openxmlformats-officedocument.wordprocessingml.document`;
    if (!downloadName.toLowerCase().endsWith('.docx')) downloadName += '.docx';
  } else if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      file.id
    )}/export?mimeType=application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`;
    if (!downloadName.toLowerCase().endsWith('.xlsx')) downloadName += '.xlsx';
  } else if (file.mimeType === 'application/vnd.google-apps.presentation') {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      file.id
    )}/export?mimeType=application/vnd.openxmlformats-officedocument.presentationml.presentation`;
    if (!downloadName.toLowerCase().endsWith('.pptx')) downloadName += '.pptx';
  } else if (file.mimeType.startsWith('application/vnd.google-apps.')) {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      file.id
    )}/export?mimeType=application/pdf`;
    if (!downloadName.toLowerCase().endsWith('.pdf')) downloadName += '.pdf';
  }

  const res = await driveFetch(accessToken, url, { signal: options?.signal });
  const blob = await res.blob();
  if (options?.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
}

export function getDriveFileTypeLabel(mimeType: string): string {
  if (mimeType === DRIVE_FOLDER_MIME) return 'Thư mục';
  if (mimeType === 'application/pdf') return 'PDF';
  if (
    mimeType === 'application/vnd.google-apps.spreadsheet' ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv'
  ) {
    return 'Bảng tính';
  }
  if (
    mimeType === 'application/vnd.google-apps.document' ||
    mimeType.includes('wordprocessingml') ||
    mimeType === 'application/msword'
  ) {
    return 'Tài liệu';
  }
  if (
    mimeType === 'application/vnd.google-apps.presentation' ||
    mimeType.includes('presentation')
  ) {
    return 'Trình chiếu';
  }
  if (mimeType.startsWith('image/')) return 'Hình ảnh';
  if (mimeType.includes('zip') || mimeType.includes('rar') || mimeType.includes('compressed')) {
    return 'Tệp nén';
  }
  if (mimeType.includes('xml')) return 'XML';
  if (mimeType === 'application/json') return 'JSON';
  return 'Tệp';
}

export const DRIVE_BACKUP_FOLDER_NAME = 'Hồ Sơ Doanh Nghiệp - Sao Lưu';

export async function findDriveFolderByName(
  accessToken: string,
  name: string,
  parentId?: string | null
): Promise<DriveFileItem | null> {
  const parent = parentId || 'root';
  const safeName = escapeDriveQueryValue(name.trim());
  const q = [
    'trashed = false',
    `mimeType = '${DRIVE_FOLDER_MIME}'`,
    `name = '${safeName}'`,
    `'${escapeDriveQueryValue(parent)}' in parents`,
  ].join(' and ');

  const params = new URLSearchParams({
    q,
    fields:
      'files(id,name,mimeType,size,modifiedTime,createdTime,webViewLink,parents,owners(displayName,emailAddress),shared)',
    pageSize: '1',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  const data = (await res.json()) as { files?: RawDriveFile[] };
  if (data.files && data.files.length > 0) {
    return mapRawDriveFile(data.files[0]);
  }
  return null;
}

export async function listDriveBackupFiles(
  accessToken: string,
  options?: { includeAllDriveJson?: boolean }
): Promise<{ folder: DriveFileItem | null; files: DriveFileItem[] }> {
  const folder = await findDriveFolderByName(accessToken, DRIVE_BACKUP_FOLDER_NAME, 'root');
  const clauses: string[] = [
    'trashed = false',
    `(mimeType = 'application/json' or name contains '.json')`,
  ];

  if (!options?.includeAllDriveJson) {
    if (!folder) {
      return { folder: null, files: [] };
    }
    clauses.push(`'${escapeDriveQueryValue(folder.id)}' in parents`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields:
      'files(id,name,mimeType,size,modifiedTime,createdTime,webViewLink,webContentLink,parents,owners(displayName,emailAddress),shared)',
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await driveFetch(
    accessToken,
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );
  const data = (await res.json()) as { files?: RawDriveFile[] };
  return {
    folder,
    files: (data.files || []).map(mapRawDriveFile).filter((f) => !f.isFolder),
  };
}

export async function fetchDriveFileText(
  accessToken: string,
  fileId: string
): Promise<string> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media&supportsAllDrives=true`;
  const res = await driveFetch(accessToken, url);
  return res.text();
}

