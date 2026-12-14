import {
  AppearanceSettings,
  BgPresetKey,
  FontFamilyKey,
  FontSizeKey,
  LogoDisplayMode,
} from '../types';

export const APPEARANCE_STORAGE_KEY = 'hsdn_appearance_settings_v1';
export const MAX_BRAND_IMAGE_CHARS = 65000;
export const DEFAULT_BRAND_NAME = 'Hồ Sơ Doanh Nghiệp';
export const DEFAULT_BRAND_SUBTITLE = 'Hệ thống quản lý công việc & tạm ngưng nội bộ';

export interface BgPresetOption {
  key: Exclude<BgPresetKey, 'custom'>;
  label: string;
  description: string;
  bgColor: string;
  surfaceColor: string;
  sidebarColor: string;
  swatchRing: string;
}

export const BG_PRESETS: BgPresetOption[] = [
  {
    key: 'slate',
    label: 'Xám sáng chuẩn',
    description: 'Trung tính, rõ nét cho bảng biểu',
    bgColor: '#F8FAFC',
    surfaceColor: '#FFFFFF',
    sidebarColor: '#FFFFFF',
    swatchRing: '#CBD5E1',
  },
  {
    key: 'white',
    label: 'Trắng tinh giản',
    description: 'Sáng tối đa, phân tách bằng viền mảnh',
    bgColor: '#FFFFFF',
    surfaceColor: '#FFFFFF',
    sidebarColor: '#F8FAFC',
    swatchRing: '#CBD5E1',
  },
  {
    key: 'blue',
    label: 'Xanh dương dịu',
    description: 'Tông xanh văn phòng nhẹ mắt',
    bgColor: '#EFF6FF',
    surfaceColor: '#FFFFFF',
    sidebarColor: '#F8FBFF',
    swatchRing: '#93C5FD',
  },
  {
    key: 'mint',
    label: 'Xanh ngọc mát',
    description: 'Thanh thoát, giảm chói màn hình',
    bgColor: '#ECFDF5',
    surfaceColor: '#FFFFFF',
    sidebarColor: '#F6FEF9',
    swatchRing: '#86EFAC',
  },
  {
    key: 'warm',
    label: 'Kem giấy ấm',
    description: 'Dịu mắt khi làm việc buổi tối',
    bgColor: '#FAF6EF',
    surfaceColor: '#FFFDF9',
    sidebarColor: '#F6F0E6',
    swatchRing: '#E2D4BC',
  },
  {
    key: 'mist',
    label: 'Xám khói dịu',
    description: 'Tương phản cao với khung thẻ trắng',
    bgColor: '#E8EEF5',
    surfaceColor: '#FFFFFF',
    sidebarColor: '#F4F7FA',
    swatchRing: '#94A3B8',
  },
];

export interface FontOption {
  key: FontFamilyKey;
  label: string;
  tagline: string;
  cssFamily: string;
}

export const FONT_OPTIONS: FontOption[] = [
  {
    key: 'plus_jakarta',
    label: 'Plus Jakarta Sans',
    tagline: 'Hiện đại, sắc nét (Mặc định)',
    cssFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    key: 'be_vietnam',
    label: 'Be Vietnam Pro',
    tagline: 'Thiết kế tối ưu dấu tiếng Việt',
    cssFamily: '"Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    key: 'manrope',
    label: 'Manrope',
    tagline: 'Hình học cân đối, gọn gàng',
    cssFamily: '"Manrope", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    key: 'lexend',
    label: 'Lexend',
    tagline: 'Tối ưu đọc lâu, hạn chế mỏi mắt',
    cssFamily: '"Lexend", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    key: 'nunito_sans',
    label: 'Nunito Sans',
    tagline: 'Mềm mại, thân thiện dễ nhìn',
    cssFamily: '"Nunito Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    key: 'noto_serif',
    label: 'Noto Serif',
    tagline: 'Chân chữ trang trọng, cổ điển',
    cssFamily: '"Noto Serif", Georgia, "Times New Roman", serif',
  },
  {
    key: 'system',
    label: 'Font hệ thống',
    tagline: 'Gọn nhẹ theo máy tính / điện thoại (Segoe UI, SF Pro)',
    cssFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
];

export interface FontSizeOption {
  key: FontSizeKey;
  label: string;
  percentLabel: string;
  rootPx: string;
}

export const FONT_SIZE_OPTIONS: FontSizeOption[] = [
  { key: 'sm', label: 'Nhỏ gọn', percentLabel: '88%', rootPx: '14px' },
  { key: 'base', label: 'Tiêu chuẩn', percentLabel: '100%', rootPx: '16px' },
  { key: 'lg', label: 'Thoải mái', percentLabel: '106%', rootPx: '17px' },
  { key: 'xl', label: 'Cỡ lớn', percentLabel: '115%', rootPx: '18.5px' },
];

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  bgPreset: 'slate',
  bgColor: '#F8FAFC',
  surfaceColor: '#FFFFFF',
  sidebarColor: '#FFFFFF',
  fontFamily: 'plus_jakarta',
  fontSize: 'base',
  brandName: DEFAULT_BRAND_NAME,
  brandSubtitle: DEFAULT_BRAND_SUBTITLE,
  logoDisplayMode: 'icon_and_text',
  brandLogoUrl: '',
  brandIconUrl: '',
};

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const VALID_BG_PRESETS: BgPresetKey[] = ['slate', 'white', 'blue', 'mint', 'warm', 'mist', 'custom'];
const VALID_FONTS: FontFamilyKey[] = [
  'plus_jakarta',
  'be_vietnam',
  'manrope',
  'lexend',
  'nunito_sans',
  'noto_serif',
  'system',
];
const VALID_FONT_SIZES: FontSizeKey[] = ['sm', 'base', 'lg', 'xl'];
const VALID_LOGO_MODES: LogoDisplayMode[] = ['icon_and_text', 'logo_only'];
const DATA_IMAGE_RE =
  /^data:image\/(png|jpeg|jpg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/;

export function normalizeHexColor(val: unknown, fallback: string): string {
  const s = String(val || '').trim().toUpperCase();
  return HEX_COLOR_RE.test(s) ? s : fallback;
}

export function isValidBrandImageUrl(val: string): boolean {
  if (!val) return true;
  if (val.length > MAX_BRAND_IMAGE_CHARS) return false;
  if (/^https:\/\/.{1,2000}$/.test(val)) return true;
  if (DATA_IMAGE_RE.test(val)) return true;
  return false;
}

export function sanitizeAppearanceSettings(
  raw?: Partial<AppearanceSettings> | null
): AppearanceSettings {
  const input = raw || {};
  const bgPreset: BgPresetKey = VALID_BG_PRESETS.includes(input.bgPreset as BgPresetKey)
    ? (input.bgPreset as BgPresetKey)
    : DEFAULT_APPEARANCE_SETTINGS.bgPreset;

  const presetDef = BG_PRESETS.find((p) => p.key === bgPreset);
  const bgColor = normalizeHexColor(
    input.bgColor,
    presetDef?.bgColor || DEFAULT_APPEARANCE_SETTINGS.bgColor
  );
  const surfaceColor = normalizeHexColor(
    input.surfaceColor,
    presetDef?.surfaceColor || DEFAULT_APPEARANCE_SETTINGS.surfaceColor
  );
  const sidebarColor = normalizeHexColor(
    input.sidebarColor,
    presetDef?.sidebarColor || DEFAULT_APPEARANCE_SETTINGS.sidebarColor
  );

  const fontFamily: FontFamilyKey = VALID_FONTS.includes(input.fontFamily as FontFamilyKey)
    ? (input.fontFamily as FontFamilyKey)
    : DEFAULT_APPEARANCE_SETTINGS.fontFamily;

  const fontSize: FontSizeKey = VALID_FONT_SIZES.includes(input.fontSize as FontSizeKey)
    ? (input.fontSize as FontSizeKey)
    : DEFAULT_APPEARANCE_SETTINGS.fontSize;

  const logoDisplayMode: LogoDisplayMode = VALID_LOGO_MODES.includes(
    input.logoDisplayMode as LogoDisplayMode
  )
    ? (input.logoDisplayMode as LogoDisplayMode)
    : DEFAULT_APPEARANCE_SETTINGS.logoDisplayMode;

  const brandName = String(input.brandName ?? DEFAULT_BRAND_NAME)
    .trim()
    .slice(0, 80);
  const brandSubtitle = String(input.brandSubtitle ?? DEFAULT_BRAND_SUBTITLE)
    .trim()
    .slice(0, 140);

  const rawLogo = String(input.brandLogoUrl ?? '').trim();
  const rawIcon = String(input.brandIconUrl ?? '').trim();

  return {
    bgPreset,
    bgColor,
    surfaceColor,
    sidebarColor,
    fontFamily,
    fontSize,
    brandName: brandName || DEFAULT_BRAND_NAME,
    brandSubtitle,
    logoDisplayMode,
    brandLogoUrl: isValidBrandImageUrl(rawLogo) ? rawLogo : '',
    brandIconUrl: isValidBrandImageUrl(rawIcon) ? rawIcon : '',
    updatedByEmail: input.updatedByEmail,
    updatedByName: input.updatedByName,
    updatedAtMs: input.updatedAtMs,
  };
}

export function loadCachedAppearanceSettings(): AppearanceSettings {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE_SETTINGS;
    return sanitizeAppearanceSettings(JSON.parse(raw) as Partial<AppearanceSettings>);
  } catch {
    return DEFAULT_APPEARANCE_SETTINGS;
  }
}

export function saveCachedAppearanceSettings(settings: AppearanceSettings): void {
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

const OPTIONAL_GOOGLE_FONT_SPECS: Partial<Record<FontFamilyKey, string>> = {
  be_vietnam: 'Be+Vietnam+Pro:wght@400;500;600;700',
  manrope: 'Manrope:wght@400;500;600;700',
  lexend: 'Lexend:wght@400;500;600;700',
  nunito_sans: 'Nunito+Sans:wght@400;500;600;700',
  noto_serif: 'Noto+Serif:wght@400;500;600;700',
};

const loadedFontKeys = new Set<FontFamilyKey>(['plus_jakarta', 'system']);

export function ensureGoogleFontLoaded(fontKey: FontFamilyKey): void {
  if (typeof document === 'undefined') return;
  if (loadedFontKeys.has(fontKey)) return;
  const spec = OPTIONAL_GOOGLE_FONT_SPECS[fontKey];
  if (!spec) {
    loadedFontKeys.add(fontKey);
    return;
  }
  const linkId = `hsdn-gfont-${fontKey}`;
  if (!document.getElementById(linkId)) {
    const link = document.createElement('link');
    link.id = linkId;
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${spec}&display=swap`;
    document.head.appendChild(link);
  }
  loadedFontKeys.add(fontKey);
}

export function preloadAllPreviewFonts(): void {
  if (typeof document === 'undefined') return;
  const missingSpecs = (Object.entries(OPTIONAL_GOOGLE_FONT_SPECS) as Array<[FontFamilyKey, string]>)
    .filter(([key]) => !loadedFontKeys.has(key));
  if (missingSpecs.length === 0) return;

  const bundleId = 'hsdn-gfont-preview-bundle';
  if (!document.getElementById(bundleId)) {
    const families = missingSpecs.map(([, spec]) => `family=${spec}`).join('&');
    const link = document.createElement('link');
    link.id = bundleId;
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?${families}&display=swap`;
    document.head.appendChild(link);
  }
  missingSpecs.forEach(([key]) => loadedFontKeys.add(key));
}

export function applyAppearanceToDocument(settings: AppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const fontOpt = FONT_OPTIONS.find((f) => f.key === settings.fontFamily) || FONT_OPTIONS[0];
  const sizeOpt =
    FONT_SIZE_OPTIONS.find((s) => s.key === settings.fontSize) || FONT_SIZE_OPTIONS[1];

  ensureGoogleFontLoaded(fontOpt.key);

  root.style.setProperty('--app-bg-color', settings.bgColor);
  root.style.setProperty('--app-surface-color', settings.surfaceColor);
  root.style.setProperty('--app-sidebar-color', settings.sidebarColor);
  root.style.setProperty('--app-font-sans', fontOpt.cssFamily);
  root.style.setProperty('--app-root-font-size', sizeOpt.rootPx);

  // Sync browser tab title
  document.title = settings.brandName || DEFAULT_BRAND_NAME;

  // Sync favicon / brand icon dynamically
  const iconHref = settings.brandIconUrl || './favicon.svg';
  const iconType = settings.brandIconUrl
    ? settings.brandIconUrl.startsWith('data:image/png')
      ? 'image/png'
      : settings.brandIconUrl.startsWith('data:image/webp')
      ? 'image/webp'
      : settings.brandIconUrl.startsWith('data:image/jpeg')
      ? 'image/jpeg'
      : 'image/png'
    : 'image/svg+xml';

  const upsertIconLink = (rel: string) => {
    let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (!link) {
      link = document.createElement('link');
      link.rel = rel;
      document.head.appendChild(link);
    }
    link.type = iconType;
    link.href = iconHref;
  };
  upsertIconLink('icon');
  upsertIconLink('shortcut icon');
}

/**
 * Computes relative luminance (0..1) of a #RRGGBB color to help warn users
 * if they choose a very dark custom background on a light-text-optimized workspace.
 */
export function getHexLuminance(hex: string): number {
  const clean = normalizeHexColor(hex, '#F8FAFC').slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Compresses & rasterizes an uploaded image file (PNG/JPG/WebP/SVG/ICO)
 * onto an offscreen canvas so it stays sharp, preserves transparency,
 * strips any embedded SVG scripts, and stays safely under the Firestore limit.
 */
export async function compressBrandImageFile(
  file: File,
  options: { maxWidth: number; maxHeight: number; square?: boolean; maxChars?: number }
): Promise<string> {
  const maxChars = options.maxChars ?? 60000;
  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|svg|ico)$/i.test(file.name)) {
    throw new Error('Vui lòng chọn tệp hình ảnh hợp lệ (PNG, JPG, WebP, SVG, ICO).');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Dung lượng tệp vượt quá 5MB. Vui lòng chọn ảnh nhẹ hơn.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Không thể đọc tệp hình ảnh này. Vui lòng thử ảnh PNG hoặc JPG.'));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || options.maxWidth;
    const naturalH = img.naturalHeight || options.maxHeight;

    const renderToDataUrl = (scaleFactor: number, mime: 'image/webp' | 'image/png', quality?: number) => {
      const targetMaxW = Math.max(32, Math.round(options.maxWidth * scaleFactor));
      const targetMaxH = Math.max(32, Math.round(options.maxHeight * scaleFactor));

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý hình ảnh.');

      if (options.square) {
        const size = Math.min(targetMaxW, targetMaxH);
        canvas.width = size;
        canvas.height = size;
        ctx.clearRect(0, 0, size, size);
        // Fit image centered inside square without distortion
        const ratio = Math.min(size / naturalW, size / naturalH);
        const drawW = Math.round(naturalW * ratio);
        const drawH = Math.round(naturalH * ratio);
        const dx = Math.round((size - drawW) / 2);
        const dy = Math.round((size - drawH) / 2);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, dx, dy, drawW, drawH);
      } else {
        const ratio = Math.min(1, targetMaxW / naturalW, targetMaxH / naturalH);
        const drawW = Math.max(1, Math.round(naturalW * ratio));
        const drawH = Math.max(1, Math.round(naturalH * ratio));
        canvas.width = drawW;
        canvas.height = drawH;
        ctx.clearRect(0, 0, drawW, drawH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, drawW, drawH);
      }

      return quality !== undefined ? canvas.toDataURL(mime, quality) : canvas.toDataURL(mime);
    };

    // Try PNG first for crisp vector/logo transparency; fall back to WebP or downscale if > maxChars
    const attempts: Array<() => string> = [
      () => renderToDataUrl(1, 'image/png'),
      () => renderToDataUrl(1, 'image/webp', 0.9),
      () => renderToDataUrl(1, 'image/webp', 0.78),
      () => renderToDataUrl(0.75, 'image/webp', 0.78),
      () => renderToDataUrl(0.6, 'image/webp', 0.7),
      () => renderToDataUrl(0.5, 'image/png'),
    ];

    for (const run of attempts) {
      const dataUrl = run();
      if (dataUrl.length <= maxChars && isValidBrandImageUrl(dataUrl)) {
        return dataUrl;
      }
    }

    throw new Error('Hình ảnh sau khi nén vẫn quá lớn. Vui lòng chọn ảnh đơn giản hơn hoặc dán link ảnh HTTPS.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
