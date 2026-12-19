/**
 * Client-side Google Sheets API v4 & Drive spreadsheet listing helper.
 * Uses the in-memory OAuth access token via `Authorization: Bearer <token>`.
 */

export const GOOGLE_SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const SPREADSHEET_ID_RE = /^[a-zA-Z0-9_-]{10,120}$/;

export class SheetsAuthExpiredError extends Error {
  constructor(
    message = 'Phiên kết nối Google đã hết hạn. Vui lòng kết nối lại tài khoản Google.'
  ) {
    super(message);
    this.name = 'SheetsAuthExpiredError';
  }
}

export class SheetsPermissionError extends Error {
  constructor(
    message = 'Tài khoản chưa được cấp quyền Google Sheets. Vui lòng bấm Kết nối lại và chấp thuận quyền Google Sheets.'
  ) {
    super(message);
    this.name = 'SheetsPermissionError';
  }
}

export interface SheetFileItem {
  id: string;
  name: string;
  modifiedTime: string;
  webViewLink: string;
  ownerName?: string;
}

export interface SheetTabMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: SheetTabMeta[];
}

export interface SheetValuesResult {
  range: string;
  values: string[][];
}

export function columnIndexToLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

export function quoteSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export function parseSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (SPREADSHEET_ID_RE.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (match && SPREADSHEET_ID_RE.test(match[1])) {
      return match[1];
    }
  } catch {
    // Not a URL
  }
  return null;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function isSafeSpreadsheetUrl(url: string | undefined, spreadsheetId: string): string {
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.toString();
      }
    } catch {
      // Fallback below
    }
  }
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

async function sheetsFetch(
  accessToken: string,
  url: string,
  init?: RequestInit
): Promise<Response> {
  const headers = new Headers(init?.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    throw new SheetsAuthExpiredError();
  }

  if (res.status === 403) {
    let detail = '';
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      detail = data?.error?.message || '';
    } catch {
      // Ignore parse errors
    }
    throw new SheetsPermissionError(
      detail && detail.toLowerCase().includes('insufficient')
        ? 'Tài khoản hiện tại chưa được cấp quyền Google Sheets. Vui lòng kết nối lại và đồng ý cấp quyền Google Sheets.'
        : detail ||
            'Không đủ quyền truy cập bảng tính này. Vui lòng kiểm tra quyền chia sẻ hoặc kết nối lại tài khoản Google.'
    );
  }

  if (!res.ok) {
    let errDetail = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      if (data?.error?.message) {
        errDetail = data.error.message;
      }
    } catch {
      // Ignore parse errors
    }
    throw new Error(errDetail);
  }

  return res;
}

export async function listGoogleSpreadsheets(
  accessToken: string,
  options?: { search?: string; pageToken?: string; pageSize?: number }
): Promise<{ files: SheetFileItem[]; nextPageToken: string | null }> {
  const qParts = [
    `mimeType = '${GOOGLE_SPREADSHEET_MIME}'`,
    'trashed = false',
  ];
  const search = options?.search?.trim();
  if (search) {
    qParts.push(`name contains '${escapeDriveQueryValue(search)}'`);
  }

  const params = new URLSearchParams({
    q: qParts.join(' and '),
    pageSize: String(options?.pageSize ?? 30),
    orderBy: 'modifiedTime desc',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    fields:
      'nextPageToken,files(id,name,modifiedTime,webViewLink,owners(displayName))',
  });
  if (options?.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const res = await sheetsFetch(accessToken, `${DRIVE_FILES_API}?${params.toString()}`);
  const data = (await res.json()) as {
    nextPageToken?: string;
    files?: Array<{
      id?: string;
      name?: string;
      modifiedTime?: string;
      webViewLink?: string;
      owners?: Array<{ displayName?: string }>;
    }>;
  };

  const files: SheetFileItem[] = (data.files || [])
    .filter((f) => Boolean(f.id))
    .map((f) => ({
      id: f.id!,
      name: f.name || '(Không có tên)',
      modifiedTime: f.modifiedTime || '',
      webViewLink: isSafeSpreadsheetUrl(f.webViewLink, f.id!),
      ownerName: f.owners?.[0]?.displayName,
    }));

  return {
    files,
    nextPageToken: data.nextPageToken || null,
  };
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMetadata> {
  if (!SPREADSHEET_ID_RE.test(spreadsheetId)) {
    throw new Error('Mã bảng tính Google Sheets không hợp lệ.');
  }

  const params = new URLSearchParams({
    fields:
      'spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))',
  });

  const res = await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?${params.toString()}`
  );
  const data = (await res.json()) as {
    spreadsheetId?: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  };

  const id = data.spreadsheetId || spreadsheetId;
  const sheets: SheetTabMeta[] = (data.sheets || []).map((s, idx) => ({
    sheetId: s.properties?.sheetId ?? idx,
    title: s.properties?.title || `Sheet ${idx + 1}`,
    rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
    columnCount: s.properties?.gridProperties?.columnCount ?? 26,
  }));

  return {
    spreadsheetId: id,
    title: data.properties?.title || '(Không có tiêu đề)',
    spreadsheetUrl: isSafeSpreadsheetUrl(data.spreadsheetUrl, id),
    sheets,
  };
}

export async function readSheetValues(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  a1Range = 'A1:Z200'
): Promise<SheetValuesResult> {
  if (!SPREADSHEET_ID_RE.test(spreadsheetId)) {
    throw new Error('Mã bảng tính Google Sheets không hợp lệ.');
  }
  const fullRange = `${quoteSheetTitle(sheetTitle)}!${a1Range}`;
  const params = new URLSearchParams({
    valueRenderOption: 'FORMATTED_VALUE',
  });
  const res = await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}?${params.toString()}`
  );
  const data = (await res.json()) as { range?: string; values?: unknown[][] };
  const values: string[][] = Array.isArray(data.values)
    ? data.values.map((row) =>
        Array.isArray(row) ? row.map((cell) => String(cell ?? '')) : []
      )
    : [];
  return {
    range: data.range || fullRange,
    values,
  };
}

export async function updateSheetCell(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  rowIndex: number,
  colIndex: number,
  value: string
): Promise<void> {
  if (!SPREADSHEET_ID_RE.test(spreadsheetId)) {
    throw new Error('Mã bảng tính Google Sheets không hợp lệ.');
  }
  const cellRef = `${columnIndexToLetter(colIndex)}${rowIndex + 1}`;
  const fullRange = `${quoteSheetTitle(sheetTitle)}!${cellRef}`;
  const params = new URLSearchParams({ valueInputOption: 'RAW' });
  await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}?${params.toString()}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        range: fullRange,
        values: [[value]],
      }),
    }
  );
}

export async function batchUpdateSheetCells(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  updates: Array<{ rowIndex: number; colIndex: number; value: string }>
): Promise<void> {
  if (!SPREADSHEET_ID_RE.test(spreadsheetId)) {
    throw new Error('Mã bảng tính Google Sheets không hợp lệ.');
  }
  if (updates.length === 0) return;

  const quoted = quoteSheetTitle(sheetTitle);
  const data = updates.map((u) => ({
    range: `${quoted}!${columnIndexToLetter(u.colIndex)}${u.rowIndex + 1}`,
    values: [[u.value]],
  }));

  await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data,
      }),
    }
  );
}

export async function appendSheetRow(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  rowValues: string[]
): Promise<void> {
  if (!SPREADSHEET_ID_RE.test(spreadsheetId)) {
    throw new Error('Mã bảng tính Google Sheets không hợp lệ.');
  }
  const fullRange = `${quoteSheetTitle(sheetTitle)}!A1`;
  const params = new URLSearchParams({
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
  });
  await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}:append?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        values: [rowValues],
      }),
    }
  );
}

export async function appendSheetRows(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  rows: Array<Array<string | number>>
): Promise<void> {
  if (!SPREADSHEET_ID_RE.test(spreadsheetId)) {
    throw new Error('Mã bảng tính Google Sheets không hợp lệ.');
  }
  if (rows.length === 0) return;

  const fullRange = `${quoteSheetTitle(sheetTitle)}!A1`;
  const params = new URLSearchParams({
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
  });
  const safeRows = rows.map((row) =>
    row.map((cell) => (typeof cell === 'number' ? cell : String(cell ?? '')))
  );
  await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}:append?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        values: safeRows,
      }),
    }
  );
}

export async function batchUpdateSheetRows(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  updates: Array<{ rowIndex: number; values: Array<string | number> }>
): Promise<void> {
  if (!SPREADSHEET_ID_RE.test(spreadsheetId)) {
    throw new Error('Mã bảng tính Google Sheets không hợp lệ.');
  }
  if (updates.length === 0) return;

  const quoted = quoteSheetTitle(sheetTitle);
  const data = updates.map((u) => {
    const endCol = columnIndexToLetter(Math.max(0, u.values.length - 1));
    return {
      range: `${quoted}!A${u.rowIndex + 1}:${endCol}${u.rowIndex + 1}`,
      values: [u.values.map((v) => (typeof v === 'number' ? v : String(v ?? '')))],
    };
  });

  await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data,
      }),
    }
  );
}

export async function ensureSheetTabsExist(
  accessToken: string,
  spreadsheetId: string,
  requiredTitles: string[]
): Promise<SpreadsheetMetadata> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const existingSet = new Set(meta.sheets.map((s) => s.title.toLowerCase()));
  const missing = requiredTitles.filter((t) => !existingSet.has(t.toLowerCase()));
  if (missing.length === 0) return meta;

  await sheetsFetch(
    accessToken,
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: missing.map((title) => ({
          addSheet: {
            properties: {
              title: title.slice(0, 80),
              gridProperties: { frozenRowCount: 1 },
            },
          },
        })),
      }),
    }
  );
  return getSpreadsheetMetadata(accessToken, spreadsheetId);
}

export async function createMultiSheetWorkbook(
  accessToken: string,
  options: {
    title: string;
    sheets: Array<{
      title: string;
      rows: Array<Array<string | number>>;
    }>;
  }
): Promise<{ spreadsheetId: string; title: string; spreadsheetUrl: string; sheetTitles: string[] }> {
  const cleanTitle = options.title.trim().slice(0, 180) || 'SoDongBo_QuanLyDoanhNghiep';
  const createRes = await sheetsFetch(accessToken, SHEETS_API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title: cleanTitle },
      sheets: options.sheets.map((s) => ({
        properties: {
          title: s.title.slice(0, 80),
          gridProperties: { frozenRowCount: 1 },
        },
      })),
    }),
  });

  const created = (await createRes.json()) as {
    spreadsheetId?: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{ properties?: { title?: string } }>;
  };

  const spreadsheetId = created.spreadsheetId;
  if (!spreadsheetId) {
    throw new Error('Google Sheets không trả về mã bảng tính sau khi tạo.');
  }

  const createdTitles = (created.sheets || []).map((s, idx) => s.properties?.title || options.sheets[idx]?.title || `Sheet${idx + 1}`);
  const data = options.sheets
    .map((s, idx) => {
      if (!s.rows.length) return null;
      const tabTitle = createdTitles[idx] || s.title;
      return {
        range: `${quoteSheetTitle(tabTitle)}!A1`,
        values: s.rows.map((row) =>
          row.map((cell) => (typeof cell === 'number' ? cell : String(cell ?? '')))
        ),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (data.length > 0) {
    // Chunk writes to stay well under payload limits for large offices
    const CHUNK_SIZE = 2;
    for (let i = 0; i < data.length; i += CHUNK_SIZE) {
      await sheetsFetch(
        accessToken,
        `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: data.slice(i, i + CHUNK_SIZE),
          }),
        }
      );
    }
  }

  return {
    spreadsheetId,
    title: created.properties?.title || cleanTitle,
    spreadsheetUrl: isSafeSpreadsheetUrl(created.spreadsheetUrl, spreadsheetId),
    sheetTitles: createdTitles,
  };
}

export async function createSpreadsheetWithData(
  accessToken: string,
  options: {
    title: string;
    sheetTitle: string;
    rows: Array<Array<string | number>>;
  }
): Promise<{ spreadsheetId: string; title: string; spreadsheetUrl: string }> {
  const cleanTitle = options.title.trim().slice(0, 180) || 'Bảng tính mới';
  const cleanSheetTitle = options.sheetTitle.trim().slice(0, 80) || 'DuLieu';

  const createRes = await sheetsFetch(accessToken, SHEETS_API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title: cleanTitle },
      sheets: [
        {
          properties: {
            title: cleanSheetTitle,
          },
        },
      ],
    }),
  });

  const created = (await createRes.json()) as {
    spreadsheetId?: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{ properties?: { title?: string } }>;
  };

  const spreadsheetId = created.spreadsheetId;
  if (!spreadsheetId) {
    throw new Error('Google Sheets không trả về mã bảng tính sau khi tạo.');
  }

  const actualSheetTitle =
    created.sheets?.[0]?.properties?.title || cleanSheetTitle;

  if (options.rows.length > 0) {
    const safeRows = options.rows.map((row) =>
      row.map((cell) => (typeof cell === 'number' ? cell : String(cell ?? '')))
    );
    const fullRange = `${quoteSheetTitle(actualSheetTitle)}!A1`;
    const params = new URLSearchParams({ valueInputOption: 'RAW' });
    await sheetsFetch(
      accessToken,
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(fullRange)}?${params.toString()}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          range: fullRange,
          values: safeRows,
        }),
      }
    );
  }

  return {
    spreadsheetId,
    title: created.properties?.title || cleanTitle,
    spreadsheetUrl: isSafeSpreadsheetUrl(created.spreadsheetUrl, spreadsheetId),
  };
}
