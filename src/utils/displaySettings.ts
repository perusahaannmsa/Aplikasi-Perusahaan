export type DisplayTextScale = 'small' | 'normal' | 'large';
export type DisplayDensity = 'compact' | 'normal' | 'comfortable';
export type VoucherListViewStyle = 'auto' | 'cards' | 'table';
export type VoucherPageSize = 0 | 20 | 50 | 100;
export type CornerBorderStyle = 'theme' | 'sharp' | 'rounded';

export interface DisplaySettings {
  textScale: DisplayTextScale;
  density: DisplayDensity;
  voucherViewStyle: VoucherListViewStyle;
  voucherPageSize: VoucherPageSize;
  reduceMotion: boolean;
  showHeaderClock: boolean;
  showHomeBanners: boolean;
  showKpiSummary: boolean;
  cornerStyle: CornerBorderStyle;
}

export const DISPLAY_SETTINGS_STORAGE_KEY = 'NUSANTARA_DISPLAY_SETTINGS_V1';

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  textScale: 'normal',
  density: 'normal',
  voucherViewStyle: 'auto',
  voucherPageSize: 0,
  reduceMotion: false,
  showHeaderClock: true,
  showHomeBanners: true,
  showKpiSummary: true,
  cornerStyle: 'theme',
};

export function sanitizeDisplaySettings(raw: unknown): DisplaySettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DISPLAY_SETTINGS };
  const obj = raw as Record<string, unknown>;

  const textScale: DisplayTextScale =
    obj.textScale === 'small' || obj.textScale === 'normal' || obj.textScale === 'large'
      ? obj.textScale
      : DEFAULT_DISPLAY_SETTINGS.textScale;

  const density: DisplayDensity =
    obj.density === 'compact' || obj.density === 'normal' || obj.density === 'comfortable'
      ? obj.density
      : DEFAULT_DISPLAY_SETTINGS.density;

  const voucherViewStyle: VoucherListViewStyle =
    obj.voucherViewStyle === 'auto' || obj.voucherViewStyle === 'cards' || obj.voucherViewStyle === 'table'
      ? obj.voucherViewStyle
      : DEFAULT_DISPLAY_SETTINGS.voucherViewStyle;

  const pageSizeNum = Number(obj.voucherPageSize);
  const voucherPageSize: VoucherPageSize =
    pageSizeNum === 0 || pageSizeNum === 20 || pageSizeNum === 50 || pageSizeNum === 100
      ? (pageSizeNum as VoucherPageSize)
      : DEFAULT_DISPLAY_SETTINGS.voucherPageSize;

  const cornerStyle: CornerBorderStyle =
    obj.cornerStyle === 'theme' || obj.cornerStyle === 'sharp' || obj.cornerStyle === 'rounded'
      ? obj.cornerStyle
      : DEFAULT_DISPLAY_SETTINGS.cornerStyle;

  return {
    textScale,
    density,
    voucherViewStyle,
    voucherPageSize,
    reduceMotion: typeof obj.reduceMotion === 'boolean' ? obj.reduceMotion : DEFAULT_DISPLAY_SETTINGS.reduceMotion,
    showHeaderClock: typeof obj.showHeaderClock === 'boolean' ? obj.showHeaderClock : DEFAULT_DISPLAY_SETTINGS.showHeaderClock,
    showHomeBanners: typeof obj.showHomeBanners === 'boolean' ? obj.showHomeBanners : DEFAULT_DISPLAY_SETTINGS.showHomeBanners,
    showKpiSummary: typeof obj.showKpiSummary === 'boolean' ? obj.showKpiSummary : DEFAULT_DISPLAY_SETTINGS.showKpiSummary,
    cornerStyle,
  };
}

export function loadDisplaySettings(): DisplaySettings {
  try {
    const raw = localStorage.getItem(DISPLAY_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DISPLAY_SETTINGS };
    return sanitizeDisplaySettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DISPLAY_SETTINGS };
  }
}

export function saveDisplaySettings(settings: DisplaySettings): void {
  try {
    localStorage.setItem(DISPLAY_SETTINGS_STORAGE_KEY, JSON.stringify(sanitizeDisplaySettings(settings)));
  } catch {
    // Ignore storage quota errors
  }
}

export function getRootFontSizeForScale(scale: DisplayTextScale): string {
  switch (scale) {
    case 'small':
      return '14.4px';
    case 'large':
      return '17.6px';
    case 'normal':
    default:
      return '16px';
  }
}
