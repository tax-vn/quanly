import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Image as ImageIcon,
  Link2,
  Loader2,
  Palette,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import { AppearanceSettings, ToastItem } from '../types';
import {
  BG_PRESETS,
  compressBrandImageFile,
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_BRAND_NAME,
  FONT_OPTIONS,
  FONT_SIZE_OPTIONS,
  getHexLuminance,
  isValidBrandImageUrl,
  normalizeHexColor,
  preloadAllPreviewFonts,
} from '../utils/appearanceConfig';
import { BrandLockup, BrandLogo } from './BrandLogo';

interface AppearanceSettingsDrawerProps {
  isOpen: boolean;
  savedSettings: AppearanceSettings;
  onPreviewChange: (draft: AppearanceSettings) => void;
  onSave: (next: AppearanceSettings) => Promise<void>;
  onClose: () => void;
  onNotify: (title: string, tone?: ToastItem['tone'], description?: string) => void;
}

type DrawerTab = 'appearance' | 'branding';

export const AppearanceSettingsDrawer: React.FC<AppearanceSettingsDrawerProps> = ({
  isOpen,
  savedSettings,
  onPreviewChange,
  onSave,
  onClose,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>('appearance');
  const [draft, setDraft] = useState<AppearanceSettings>(savedSettings);
  const [customHexInput, setCustomHexInput] = useState(savedSettings.bgColor);
  const [logoUrlMode, setLogoUrlMode] = useState(false);
  const [logoUrlInput, setLogoUrlInput] = useState('');
  const [iconUrlMode, setIconUrlMode] = useState(false);
  const [iconUrlInput, setIconUrlInput] = useState('');
  const [processingSlot, setProcessingSlot] = useState<'logo' | 'icon' | null>(null);
  const [saving, setSaving] = useState(false);

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const iconInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      preloadAllPreviewFonts();
      setDraft(savedSettings);
      setCustomHexInput(savedSettings.bgColor);
      setLogoUrlMode(false);
      setIconUrlMode(false);
      setLogoUrlInput(
        savedSettings.brandLogoUrl.startsWith('https://') ? savedSettings.brandLogoUrl : ''
      );
      setIconUrlInput(
        savedSettings.brandIconUrl.startsWith('https://') ? savedSettings.brandIconUrl : ''
      );
    }
  }, [isOpen, savedSettings]);

  const updateDraft = (updater: (prev: AppearanceSettings) => AppearanceSettings) => {
    setDraft((prev) => {
      const next = updater(prev);
      onPreviewChange(next);
      return next;
    });
  };

  const isDirty = useMemo(() => {
    return (
      draft.bgPreset !== savedSettings.bgPreset ||
      draft.bgColor !== savedSettings.bgColor ||
      draft.surfaceColor !== savedSettings.surfaceColor ||
      draft.sidebarColor !== savedSettings.sidebarColor ||
      draft.fontFamily !== savedSettings.fontFamily ||
      draft.fontSize !== savedSettings.fontSize ||
      draft.brandName !== savedSettings.brandName ||
      draft.brandSubtitle !== savedSettings.brandSubtitle ||
      draft.logoDisplayMode !== savedSettings.logoDisplayMode ||
      draft.brandLogoUrl !== savedSettings.brandLogoUrl ||
      draft.brandIconUrl !== savedSettings.brandIconUrl
    );
  }, [draft, savedSettings]);

  const isDarkCustomBg = useMemo(
    () => draft.bgPreset === 'custom' && getHexLuminance(draft.bgColor) < 0.45,
    [draft.bgPreset, draft.bgColor]
  );

  if (!isOpen) return null;

  const handleCloseAndRevert = () => {
    if (saving) return;
    onPreviewChange(savedSettings);
    onClose();
  };

  const handleSelectBgPreset = (preset: (typeof BG_PRESETS)[number]) => {
    setCustomHexInput(preset.bgColor);
    updateDraft((prev) => ({
      ...prev,
      bgPreset: preset.key,
      bgColor: preset.bgColor,
      surfaceColor: preset.surfaceColor,
      sidebarColor: preset.sidebarColor,
    }));
  };

  const handleCustomBgColorChange = (rawHex: string) => {
    setCustomHexInput(rawHex);
    const normalized = normalizeHexColor(rawHex, '');
    if (normalized) {
      updateDraft((prev) => ({
        ...prev,
        bgPreset: 'custom',
        bgColor: normalized,
        surfaceColor: '#FFFFFF',
        sidebarColor: '#FFFFFF',
      }));
    }
  };

  const handleUploadImage = async (file: File | undefined, slot: 'logo' | 'icon') => {
    if (!file) return;
    setProcessingSlot(slot);
    try {
      const dataUrl = await compressBrandImageFile(file, {
        maxWidth: slot === 'logo' ? 320 : 128,
        maxHeight: slot === 'logo' ? 120 : 128,
        square: slot === 'icon',
        maxChars: 60000,
      });
      if (slot === 'logo') {
        updateDraft((prev) => ({
          ...prev,
          brandLogoUrl: dataUrl,
          brandIconUrl: prev.brandIconUrl || dataUrl,
        }));
        setLogoUrlMode(false);
        onNotify('Đã tải ảnh Logo thương hiệu', 'success', 'Xem trước trực tiếp trên thanh bên.');
      } else {
        updateDraft((prev) => ({
          ...prev,
          brandIconUrl: dataUrl,
        }));
        setIconUrlMode(false);
        onNotify('Đã tải Icon thương hiệu', 'success', 'Biểu tượng tab trình duyệt đã được cập nhật.');
      }
    } catch (err) {
      onNotify(
        slot === 'logo' ? 'Không thể xử lý ảnh Logo' : 'Không thể xử lý ảnh Icon',
        'error',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setProcessingSlot(null);
      if (logoInputRef.current) logoInputRef.current.value = '';
      if (iconInputRef.current) iconInputRef.current.value = '';
    }
  };

  const handleApplyExternalUrl = (slot: 'logo' | 'icon') => {
    const raw = (slot === 'logo' ? logoUrlInput : iconUrlInput).trim();
    if (!raw) {
      updateDraft((prev) => ({
        ...prev,
        ...(slot === 'logo' ? { brandLogoUrl: '' } : { brandIconUrl: '' }),
      }));
      if (slot === 'logo') setLogoUrlMode(false);
      else setIconUrlMode(false);
      return;
    }
    if (!raw.startsWith('https://') || !isValidBrandImageUrl(raw)) {
      onNotify(
        'Đường dẫn ảnh chưa hợp lệ',
        'warning',
        'Vui lòng dán đường dẫn bắt đầu bằng https:// (tối đa 2.000 ký tự).'
      );
      return;
    }
    if (slot === 'logo') {
      updateDraft((prev) => ({ ...prev, brandLogoUrl: raw }));
      setLogoUrlMode(false);
    } else {
      updateDraft((prev) => ({ ...prev, brandIconUrl: raw }));
      setIconUrlMode(false);
    }
    onNotify(
      slot === 'logo' ? 'Đã áp dụng link Logo thương hiệu' : 'Đã áp dụng link Icon thương hiệu',
      'success'
    );
  };

  const handleResetToDefault = () => {
    setCustomHexInput(DEFAULT_APPEARANCE_SETTINGS.bgColor);
    setLogoUrlInput('');
    setIconUrlInput('');
    setLogoUrlMode(false);
    setIconUrlMode(false);
    updateDraft(() => ({ ...DEFAULT_APPEARANCE_SETTINGS }));
    onNotify(
      'Đã đưa về giao diện mặc định (xem trước)',
      'info',
      'Bấm "Lưu thay đổi" để áp dụng đồng bộ cho toàn bộ văn phòng.'
    );
  };

  const handleConfirmSave = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } catch {
      // Error toast already shown by parent
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Tùy chỉnh giao diện và thương hiệu">
      {/* Light subtle backdrop so user can see live canvas changes behind drawer */}
      <div
        className="fixed inset-0 bg-[#0F172A]/20 transition-opacity"
        onClick={handleCloseAndRevert}
        aria-hidden="true"
      />

      <aside className="relative z-10 w-full max-w-[460px] h-full bg-white border-l border-[#E2E8F0] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <Palette className="w-[18px] h-[18px]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#0F172A] truncate">
                Giao diện &amp; Thương hiệu
              </h2>
              <p className="text-[11.5px] text-[#64748B] truncate">
                Xem trước trực tiếp · Đồng bộ toàn văn phòng khi lưu
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleCloseAndRevert}
            aria-label="Đóng bảng tùy chỉnh"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Tab Switcher */}
        <div className="px-5 pt-3.5 pb-2 border-b border-[#E2E8F0] shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F1F5F9] rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('appearance')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'appearance'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Type className="w-3.5 h-3.5 shrink-0" />
              <span>Màu nền · Font · Cỡ chữ</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('branding')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'branding'
                  ? 'bg-white text-[#1D4ED8] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Logo &amp; Icon thương hiệu</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {activeTab === 'appearance' ? (
            <>
              {/* 1. Background Color Presets + Custom Picker */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[#0F172A]">1. Màu nền giao diện</h3>
                  <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                    {draft.bgColor}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {BG_PRESETS.map((preset) => {
                    const selected = draft.bgPreset === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => handleSelectBgPreset(preset)}
                        className={`text-left p-2.5 rounded-lg border transition-colors ${
                          selected
                            ? 'border-[#1D4ED8] bg-[#EFF6FF]/50 ring-1 ring-[#1D4ED8]/25'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-5 h-5 rounded-md border shrink-0"
                              style={{
                                backgroundColor: preset.bgColor,
                                borderColor: preset.swatchRing,
                              }}
                            />
                            <span className="text-xs font-semibold text-[#0F172A] truncate">
                              {preset.label}
                            </span>
                          </div>
                          {selected && <Check className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />}
                        </div>
                        <p className="text-[11px] text-[#64748B] leading-snug">
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Custom Background Hex Color Picker */}
                <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <label
                      htmlFor="custom-bg-color-picker"
                      className="text-xs font-medium text-[#334155]"
                    >
                      Hoặc tự chọn màu nền bất kỳ
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="custom-bg-color-picker"
                        type="color"
                        value={normalizeHexColor(draft.bgColor, '#F8FAFC')}
                        onChange={(e) => handleCustomBgColorChange(e.target.value)}
                        className="w-7 h-7 rounded border border-[#CBD5E1] cursor-pointer bg-white p-0.5"
                      />
                      <input
                        type="text"
                        value={customHexInput}
                        onChange={(e) => handleCustomBgColorChange(e.target.value)}
                        placeholder="#F8FAFC"
                        maxLength={7}
                        className="w-22 px-2 py-1 text-xs font-mono uppercase bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                      />
                    </div>
                  </div>
                  {isDarkCustomBg && (
                    <div className="flex items-start gap-1.5 text-[11px] text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-2.5 py-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Màu nền hơi đậm — các bảng dữ liệu vẫn giữ nền trắng để đảm bảo chữ luôn dễ đọc.
                      </span>
                    </div>
                  )}
                </div>
              </section>

              <div className="border-t border-[#E2E8F0]" />

              {/* 2. Font Size Scale */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[#0F172A]">2. Cỡ chữ toàn giao diện</h3>
                  <span className="text-[11px] text-[#64748B]">
                    Tự co giãn đồng đều bảng &amp; menu
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {FONT_SIZE_OPTIONS.map((opt) => {
                    const selected = draft.fontSize === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => updateDraft((prev) => ({ ...prev, fontSize: opt.key }))}
                        className={`py-2.5 px-2 rounded-lg border text-center transition-colors ${
                          selected
                            ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="text-xs font-semibold whitespace-nowrap">{opt.label}</div>
                        <div className="text-[11px] font-mono tabular-nums opacity-75 mt-0.5">
                          {opt.percentLabel}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <div className="border-t border-[#E2E8F0]" />

              {/* 3. Font Family Selector */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[#0F172A]">3. Font chữ hiển thị</h3>
                  <span className="text-[11px] text-[#64748B]">Chuẩn dấu tiếng Việt</span>
                </div>

                <div className="space-y-2">
                  {FONT_OPTIONS.map((opt) => {
                    const selected = draft.fontFamily === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => updateDraft((prev) => ({ ...prev, fontFamily: opt.key }))}
                        className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                          selected
                            ? 'border-[#1D4ED8] bg-[#EFF6FF]/60 ring-1 ring-[#1D4ED8]/20'
                            : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-[13.5px] font-semibold text-[#0F172A]"
                            style={{ fontFamily: opt.cssFamily }}
                          >
                            {opt.label}
                          </span>
                          {selected && <Check className="w-4 h-4 text-[#1D4ED8] shrink-0" />}
                        </div>
                        <div
                          className="text-[11.5px] text-[#475569] mt-0.5"
                          style={{ fontFamily: opt.cssFamily }}
                        >
                          {opt.tagline} · Hồ sơ thuế GTGT — 1.500.000 VNĐ
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            </>
          ) : (
            <>
              {/* Live Brand Preview Box */}
              <section className="space-y-2">
                <h3 className="text-xs font-bold text-[#0F172A]">Xem trước nhận diện thương hiệu</h3>
                <div className="rounded-xl border border-[#E2E8F0] overflow-hidden bg-[#F8FAFC]">
                  {/* Mock Browser Tab Strip */}
                  <div className="px-3 pt-2 bg-[#E2E8F0]/70 flex items-center gap-2">
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-white rounded-t-lg border-t border-x border-[#CBD5E1] max-w-[240px]">
                      <BrandLogo
                        src={draft.brandIconUrl || undefined}
                        alt="Favicon"
                        className="w-4 h-4"
                      />
                      <span className="text-[11px] font-medium text-[#0F172A] truncate">
                        {draft.brandName.trim() || DEFAULT_BRAND_NAME}
                      </span>
                    </div>
                    <span className="text-[10.5px] text-[#64748B]">Tab trình duyệt</span>
                  </div>
                  {/* Mock Sidebar Header Strip */}
                  <div
                    className="px-4 py-3 border-t border-[#E2E8F0] flex items-center justify-between gap-3"
                    style={{ backgroundColor: draft.sidebarColor }}
                  >
                    <BrandLockup
                      brandName={draft.brandName}
                      brandLogoUrl={draft.brandLogoUrl}
                      brandIconUrl={draft.brandIconUrl}
                      logoDisplayMode={draft.logoDisplayMode}
                      size="sidebar"
                    />
                    <span className="text-[10.5px] text-[#64748B] shrink-0">Thanh menu</span>
                  </div>
                </div>
              </section>

              {/* Brand Name & Subtitle */}
              <section className="space-y-3">
                <h3 className="text-xs font-bold text-[#0F172A]">1. Tên &amp; khẩu hiệu thương hiệu</h3>
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="brand-name-input"
                      className="block text-[11.5px] font-medium text-[#334155] mb-1"
                    >
                      Tên thương hiệu / Văn phòng
                    </label>
                    <input
                      id="brand-name-input"
                      type="text"
                      value={draft.brandName}
                      maxLength={80}
                      onChange={(e) =>
                        updateDraft((prev) => ({ ...prev, brandName: e.target.value }))
                      }
                      placeholder={DEFAULT_BRAND_NAME}
                      className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="brand-subtitle-input"
                      className="block text-[11.5px] font-medium text-[#334155] mb-1"
                    >
                      Dòng mô tả (hiển thị tại màn hình đăng nhập)
                    </label>
                    <input
                      id="brand-subtitle-input"
                      type="text"
                      value={draft.brandSubtitle}
                      maxLength={140}
                      onChange={(e) =>
                        updateDraft((prev) => ({ ...prev, brandSubtitle: e.target.value }))
                      }
                      placeholder="Hệ thống quản lý công việc & tạm ngưng nội bộ"
                      className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-lg text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>
              </section>

              <div className="border-t border-[#E2E8F0]" />

              {/* Brand Logo Image */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[#0F172A]">2. Hình ảnh Logo thương hiệu</h3>
                  {draft.brandLogoUrl && (
                    <button
                      type="button"
                      onClick={() => updateDraft((prev) => ({ ...prev, brandLogoUrl: '' }))}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#DC2626] hover:underline"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Gỡ ảnh</span>
                    </button>
                  )}
                </div>
                <p className="text-[11.5px] text-[#64748B] leading-relaxed">
                  Hiển thị trên thanh menu bên trái và trang đăng nhập. Hỗ trợ PNG nền trong suốt, JPG, WebP hoặc SVG (tự động nén gọn sắc nét).
                </p>

                <div className="flex items-center gap-3 p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                  <div className="w-16 h-12 rounded-lg bg-white border border-[#E2E8F0] flex items-center justify-center p-1.5 shrink-0 overflow-hidden">
                    <BrandLogo
                      src={draft.brandLogoUrl || undefined}
                      alt="Logo xem trước"
                      wide={draft.logoDisplayMode === 'logo_only'}
                      className="max-w-full max-h-full"
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => void handleUploadImage(e.target.files?.[0], 'logo')}
                    />
                    <button
                      type="button"
                      disabled={processingSlot !== null}
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {processingSlot === 'logo' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>Tải ảnh Logo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLogoUrlMode((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Dán link ảnh</span>
                    </button>
                  </div>
                </div>

                {logoUrlMode && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={logoUrlInput}
                      onChange={(e) => setLogoUrlInput(e.target.value)}
                      placeholder="https://tenmien.vn/logo.png"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => handleApplyExternalUrl('logo')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap"
                    >
                      Áp dụng
                    </button>
                  </div>
                )}

                {/* Display Mode */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((prev) => ({ ...prev, logoDisplayMode: 'icon_and_text' }))
                    }
                    className={`px-3 py-2 rounded-lg border text-xs font-medium text-left transition-colors ${
                      draft.logoDisplayMode === 'icon_and_text'
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="font-semibold">Logo + Tên thương hiệu</div>
                    <div className="text-[11px] opacity-80 mt-0.5">Biểu tượng kèm chữ bên cạnh</div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((prev) => ({ ...prev, logoDisplayMode: 'logo_only' }))
                    }
                    className={`px-3 py-2 rounded-lg border text-xs font-medium text-left transition-colors ${
                      draft.logoDisplayMode === 'logo_only'
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="font-semibold">Chỉ hiện Logo ngang</div>
                    <div className="text-[11px] opacity-80 mt-0.5">Phù hợp logo đã có sẵn tên</div>
                  </button>
                </div>
              </section>

              <div className="border-t border-[#E2E8F0]" />

              {/* Brand Icon (Favicon) */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[#0F172A]">
                    3. Icon thương hiệu (Favicon tab)
                  </h3>
                  {draft.brandIconUrl && (
                    <button
                      type="button"
                      onClick={() => updateDraft((prev) => ({ ...prev, brandIconUrl: '' }))}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#DC2626] hover:underline"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Dùng mặc định</span>
                    </button>
                  )}
                </div>
                <p className="text-[11.5px] text-[#64748B] leading-relaxed">
                  Hiển thị trên tab trình duyệt, dấu trang và biểu tượng vuông thu gọn. Nên dùng ảnh hình vuông tỷ lệ 1:1.
                </p>

                <div className="flex items-center gap-3 p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                  <div className="w-12 h-12 rounded-lg bg-white border border-[#E2E8F0] flex items-center justify-center p-1.5 shrink-0 overflow-hidden">
                    <BrandLogo
                      src={draft.brandIconUrl || undefined}
                      alt="Icon xem trước"
                      className="w-9 h-9"
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                    <input
                      ref={iconInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon"
                      className="hidden"
                      onChange={(e) => void handleUploadImage(e.target.files?.[0], 'icon')}
                    />
                    <button
                      type="button"
                      disabled={processingSlot !== null}
                      onClick={() => iconInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {processingSlot === 'icon' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>Tải Icon vuông</span>
                    </button>
                    {draft.brandLogoUrl && draft.brandLogoUrl !== draft.brandIconUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((prev) => ({ ...prev, brandIconUrl: prev.brandLogoUrl }))
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Dùng chung Logo</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setIconUrlMode((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Link ảnh</span>
                    </button>
                  </div>
                </div>

                {iconUrlMode && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={iconUrlInput}
                      onChange={(e) => setIconUrlInput(e.target.value)}
                      placeholder="https://tenmien.vn/favicon.png"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => handleApplyExternalUrl('icon')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap"
                    >
                      Áp dụng
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={handleResetToDefault}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-white border border-transparent hover:border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Mặc định</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleCloseAndRevert}
              className="px-3.5 py-2 text-xs font-medium text-[#334155] bg-white hover:bg-[#F1F5F9] border border-[#CBD5E1] rounded-lg transition-colors whitespace-nowrap"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={saving || !isDirty}
              onClick={() => void handleConfirmSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{saving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
