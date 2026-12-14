import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import QRCode from 'qrcode';
import { areNamesSimilar } from './utils/nameConsolidation';
export { areNamesSimilar, toTitleCase, findDuplicateNameClusters, applyNameConsolidation } from './utils/nameConsolidation';
export { 
  checkIsHolidayOrWeekend, 
  formatDateWithDayIndonesian, 
  getNextWorkday, 
  getPreviousWorkday, 
  getDefaultTransactionDate,
  type HolidayCheckResult 
} from './utils/holidayUtils';
export {
  calculateTaxDueDate,
  syncInvoiceSubmissionToAgenda,
  syncSpecialTransactionToAgenda,
  removeSpecialTransactionFromAgenda,
  formatTransactionsSummaryNote,
  isExplicitBuktiPotongInvoice,
  isInvoiceDjpReported,
  isAutoDjpBupotAgendaItem,
  filterOutAutoDjpBupotAgendaItems,
  DJP_BUKTI_POTONG_CUTOFF_DATE,
  DJP_BUKTI_POTONG_CUTOFF_ISO,
  INDONESIAN_MONTHS
} from './utils/agendaTaxSync';
export {
  normalizeEntityString,
  extractCoreTokens,
  isVendorOrCompanyMatch,
} from './utils/entityMatch';
export {
  findBupotExemptCompanyMatch,
  findPph23ObligatedCompanyMatch,
  isSubmissionBupotExempt,
  removeCompanyMatchFromList,
  addCompanyToBupotExemptList,
  addCompanyToPph23ObligatedList,
  BUPOT_EXEMPT_REASON_PRESETS,
  PPH23_SERVICE_TYPE_PRESETS,
} from './utils/bupotExemption';
import {
  resolveF1SignersForSubmission,
  resolveF2SignersForSubmission,
  resolveSignatureStyleForSubmission,
  resolveF2ApprovedByForSubmission,
} from './utils/companySigners';
export {
  resolveF1SignersForSubmission,
  resolveF2SignersForSubmission,
  resolveSignatureStyleForSubmission,
  resolveF2ApprovedByForSubmission,
};

export interface PdfInputSource {
  bytes: Uint8Array;
  type: string;
  name: string;
}

function wrapText(text: string, maxWidth: number, font: any, fontSize: number): string[] {
  if (!text) return [];
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const sanitizedPara = sanitizeString(para);
    const words = sanitizedPara.split(' ');
    let currentLine = '';

    for (const word of words) {
      if (!word) continue;
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      const width = font.widthOfTextAtSize(testLine, fontSize);
      if (width > maxWidth) {
        if (currentLine) {
          lines.push(currentLine);
        }
        currentLine = word;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
  }
  return lines;
}

export function sanitizeString(str: string | null | undefined): string {
  if (!str) return '';
  
  // 1. Map smart punctuation and other common symbols to standard ASCII equivalents
  const conversionMap: { [key: string]: string } = {
    '“': '"',
    '”': '"',
    '‘': "'",
    '’': "'",
    '–': '-',
    '—': '-',
    '…': '...',
    '•': '*',
    '™': 'TM',
    '®': '(R)',
    '©': '(C)',
    '′': "'",
    '″': '"',
  };
  
  let result = '';
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (conversionMap[char] !== undefined) {
      result += conversionMap[char];
    } else {
      result += char;
    }
  }
  
  // 2. Filter out anything that is not in the standard safe range of WinAnsi
  // Safe characters are from 32 to 126, and from 160 to 255.
  let cleanResult = '';
  for (let i = 0; i < result.length; i++) {
    const code = result.charCodeAt(i);
    if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) {
      cleanResult += result[i];
    } else {
      // Replaces control characters or emojis with clean spacing
      if (code !== 10 && code !== 13 && code !== 9) {
        cleanResult += ' ';
      }
    }
  }
  
  return cleanResult;
}

export function cleanSingleLine(text: string | null | undefined): string {
  if (!text) return '';
  const flattened = text.replace(/[\r\n\t]+/g, ' ');
  return sanitizeString(flattened);
}

export interface ResolvedCompanyHeaderMeta {
  companyId: string;
  name: string;
  subtitle: string;
  address: string;
  contact: string;
  logoUrl: string;
  monogram: string;
  isNmsa: boolean;
  isNh: boolean;
}

export const DEFAULT_NMSA_LOGO_URL = 'https://i.postimg.cc/h4xHWqwV/Gemini-Generated-Image-2xaj9v2xaj9v2xaj.png';
export const DEFAULT_NH_LOGO_URL = 'https://i.postimg.cc/T2CnPKZL/Logo-NH-New.jpg';
const DEFAULT_NMSA_KOP_URL = '/kop-surat-nmsa-full.png';

const CORPORATE_IMAGE_REMAP_RULES: Array<{
  primaryUrl: string;
  fallbackUrls: string[];
  matchesLegacy: (url: string) => boolean;
}> = [
  {
    primaryUrl: DEFAULT_NMSA_LOGO_URL,
    fallbackUrls: [
      'https://i.postimg.cc/2jhxf7wS/Logo-Nusantara-Mineral-Abadi.webp',
      'https://i.ibb.co.com/TqgprgPT/Logo-Nusantara-Mineral-Abadi.webp',
    ],
    matchesLegacy: (u) =>
      (/ibb\.co/i.test(u) && /TqgprgPT|Logo-Nusantara-Mineral-Abadi/i.test(u)) ||
      /2jhxf7wS\/Logo-Nusantara-Mineral-Abadi/i.test(u),
  },
  {
    primaryUrl: DEFAULT_NH_LOGO_URL,
    fallbackUrls: [
      'https://i.postimg.cc/TwQfrv6j/Screenshot-2026-12-14-104845.png',
      'https://i.ibb.co.com/gFHNJ1JD/LOGO-NH.png',
    ],
    matchesLegacy: (u) =>
      (/ibb\.co/i.test(u) && /gFHNJ1JD|LOGO-NH/i.test(u)) ||
      /TwQfrv6j\/Screenshot-2026-12-14-104845/i.test(u),
  },
  {
    primaryUrl: 'https://i.postimg.cc/cLQhMMKH/Kop-Surat-NMSA.png',
    fallbackUrls: ['https://i.ibb.co.com/N26djkQX/Kop-Surat-NMSA.png', '/kop-surat-nmsa-full.png'],
    matchesLegacy: (u) => /ibb\.co/i.test(u) && /N26djkQX|Kop-Surat-NMSA/i.test(u),
  },
  {
    primaryUrl: 'https://i.postimg.cc/CxKDDwpC/Kop-Surat-NH.png',
    fallbackUrls: ['https://i.ibb.co.com/DNprY3f/Kop-Surat-NH.gif'],
    matchesLegacy: (u) => /ibb\.co/i.test(u) && /DNprY3f|Kop-Surat-NH/i.test(u),
  },
  {
    primaryUrl: 'https://i.postimg.cc/Y2VTTCbt/Kop-Surat-IPN.jpg',
    fallbackUrls: ['https://i.ibb.co.com/rKtpGn60/Kop-Surat-IPN.jpg'],
    matchesLegacy: (u) => /ibb\.co/i.test(u) && /rKtpGn60|Kop-Surat-IPN/i.test(u),
  },
];

export function normalizeCorporateImageUrl(url?: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  for (const rule of CORPORATE_IMAGE_REMAP_RULES) {
    if (rule.matchesLegacy(trimmed)) {
      return rule.primaryUrl;
    }
  }
  return trimmed;
}

export function getCorporateImageFallbackUrls(url?: string): string[] {
  const normalized = normalizeCorporateImageUrl(url);
  if (!normalized) return [];
  const results: string[] = [];
  for (const rule of CORPORATE_IMAGE_REMAP_RULES) {
    if (normalized === rule.primaryUrl || rule.matchesLegacy(url || '')) {
      for (const fb of rule.fallbackUrls) {
        if (fb && fb !== normalized && !results.includes(fb)) {
          results.push(fb);
        }
      }
    }
  }
  return results;
}

export function handleCorporateImageError(img: HTMLImageElement, extraFallbackUrl?: string): void {
  const currentAttrSrc = (img.getAttribute('src') || img.src || '').trim();
  const basePrimary = (img.dataset.primarySrc || normalizeCorporateImageUrl(currentAttrSrc) || currentAttrSrc).trim();
  if (!img.dataset.primarySrc && basePrimary) {
    img.dataset.primarySrc = basePrimary;
  }

  const fallbacks = getCorporateImageFallbackUrls(basePrimary);
  if (extraFallbackUrl && extraFallbackUrl.trim() && extraFallbackUrl.trim() !== basePrimary && !fallbacks.includes(extraFallbackUrl.trim())) {
    fallbacks.push(extraFallbackUrl.trim());
  }

  const idx = Number(img.dataset.fallbackIdx || '0');
  if (idx < fallbacks.length) {
    img.dataset.fallbackIdx = String(idx + 1);
    img.src = fallbacks[idx];
  }
}

export function resolveCompanyHeaderMeta(submissionOrCompany?: any): ResolvedCompanyHeaderMeta {
  let activeProfile: any = null;
  let savedCompanies: any[] = [];
  let activeIdStorage = '';
  let activeNameStorage = '';
  let activeLogoStorage = '';

  if (typeof window !== 'undefined') {
    try {
      const rawActive = localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_PROFILE');
      if (rawActive) activeProfile = JSON.parse(rawActive);
    } catch {}
    try {
      const rawSaved = localStorage.getItem('NUSANTARA_SAVED_COMPANIES');
      if (rawSaved) {
        const parsed = JSON.parse(rawSaved);
        if (Array.isArray(parsed)) savedCompanies = parsed;
      }
    } catch {}
    try {
      activeIdStorage = (localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_ID') || '').trim().toLowerCase();
      activeNameStorage = (localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_NAME') || '').trim();
      activeLogoStorage = (localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_LOGO_URL') || '').trim();
    } catch {}
  }

  const subId = (submissionOrCompany?.companyId || submissionOrCompany?.id && submissionOrCompany?.code ? (submissionOrCompany.companyId || submissionOrCompany.id) : submissionOrCompany?.companyId || '')
    .toString()
    .toLowerCase()
    .trim();
  const subName = (submissionOrCompany?.companyName || submissionOrCompany?.fullName || submissionOrCompany?.name || '')
    .toString()
    .trim();
  const subCodeHint = (
    submissionOrCompany?.kode ||
    submissionOrCompany?.nomorMemo ||
    submissionOrCompany?.nomorPinjaman ||
    submissionOrCompany?.noSppd ||
    ''
  )
    .toString()
    .toUpperCase();

  let resolvedId = subId || activeIdStorage;
  if (!resolvedId && subCodeHint) {
    if (subCodeHint.includes('/NH/') || subCodeHint.includes('-NH') || subCodeHint.includes('NH-')) {
      resolvedId = 'nh';
    } else if (subCodeHint.includes('IM-ANH') || subCodeHint.includes('/ANH/')) {
      resolvedId = 'anh';
    }
  }
  if (!resolvedId) {
    resolvedId = 'nmsa';
  }

  const matchedSaved = savedCompanies.find((c: any) => {
    const cid = (c?.id || c?.code || '').toString().toLowerCase().trim();
    const cname = (c?.name || c?.fullName || '').toString().toLowerCase().trim();
    return (cid && cid === resolvedId) || (subName && cname && cname === subName.toLowerCase());
  });

  const activeMatchesTarget =
    activeProfile &&
    ((activeProfile.id || activeProfile.code || '').toString().toLowerCase().trim() === resolvedId || !subId);

  const effectiveName = (
    subName ||
    matchedSaved?.fullName ||
    matchedSaved?.name ||
    (activeMatchesTarget ? (activeProfile?.fullName || activeProfile?.name) : '') ||
    (resolvedId === activeIdStorage ? activeNameStorage : '') ||
    ''
  ).trim();

  const lowerId = resolvedId.toLowerCase();
  const lowerName = effectiveName.toLowerCase();

  const isNh =
    lowerId === 'nh' ||
    (lowerId.includes('halid') && !lowerId.includes('agro')) ||
    (lowerName.includes('nusantara halid') && !lowerName.includes('agro'));

  const isAnh =
    lowerId === 'anh' ||
    lowerName.includes('agro nusantara halid');

  const isNmsa =
    !isNh &&
    !isAnh &&
    (lowerId === 'nmsa' ||
      lowerName.includes('mineral sukses abadi') ||
      (!lowerId && !lowerName));

  const explicitLogo = (
    submissionOrCompany?.companyLogoUrl ||
    submissionOrCompany?.companyHeaderUrl ||
    submissionOrCompany?.logoUrl ||
    ''
  )
    .toString()
    .trim();

  let resolvedLogo = explicitLogo;
  if (!resolvedLogo) {
    if (matchedSaved?.logoUrl) {
      resolvedLogo = String(matchedSaved.logoUrl).trim();
    } else if (activeMatchesTarget && activeProfile?.logoUrl) {
      resolvedLogo = String(activeProfile.logoUrl).trim();
    } else if (resolvedId === activeIdStorage && activeLogoStorage) {
      resolvedLogo = activeLogoStorage;
    }
  }

  resolvedLogo = normalizeCorporateImageUrl(resolvedLogo);

  // Never let legacy NMSA kop surat leak onto non-NMSA companies
  if (!isNmsa && resolvedLogo === DEFAULT_NMSA_KOP_URL) {
    resolvedLogo = '';
  }

  if (!resolvedLogo) {
    if (isNh) {
      resolvedLogo = DEFAULT_NH_LOGO_URL;
    } else if (isNmsa) {
      resolvedLogo = DEFAULT_NMSA_KOP_URL;
    }
  }

  if (isNh) {
    const displayName = effectiveName && effectiveName.toUpperCase().includes('PT')
      ? effectiveName.toUpperCase()
      : 'PT. NUSANTARA HALID';
    return {
      companyId: resolvedId,
      name: displayName,
      subtitle: 'Wisma NH Building Lt. 1',
      address: 'Jl. Raya Pasar Minggu No. 2 B/C Pancoran, Jakarta Selatan',
      contact: 'Email: ptnusantarahalid77@gmail.com | Telp: 021.79182832',
      logoUrl: resolvedLogo,
      monogram: 'NH',
      isNmsa: false,
      isNh: true,
    };
  }

  if (isAnh) {
    const displayName = effectiveName && effectiveName.toUpperCase().includes('PT')
      ? effectiveName.toUpperCase()
      : 'PT. AGRO NUSANTARA HALID';
    return {
      companyId: resolvedId,
      name: displayName,
      subtitle: 'AGROINDUSTRY & PLANTATION CONTRACTOR',
      address: 'Wisma NH Building Lt. 1, Jl. Raya Pasar Minggu No. 2 B/C, Jakarta Selatan',
      contact: 'Jakarta Selatan, DKI Jakarta 12780',
      logoUrl: resolvedLogo,
      monogram: 'ANH',
      isNmsa: false,
      isNh: false,
    };
  }

  if (isNmsa) {
    return {
      companyId: 'nmsa',
      name: 'PT. NUSANTARA MINERAL SUKSES ABADI',
      subtitle: 'MINING & GENERAL CONTRACTOR - BATUBARA & MINERAL',
      address: 'Wisma NH Building No. 2B - C Lt. 1, Jl. Raya Pasar Minggu, Jakarta Selatan 12780',
      contact: 'Email: nusantaramineralsuksesabadi@gmail.com | Phone: 021.27533169',
      logoUrl: resolvedLogo || DEFAULT_NMSA_KOP_URL,
      monogram: 'N',
      isNmsa: true,
      isNh: false,
    };
  }

  const finalName = (effectiveName || resolvedId.toUpperCase()).toUpperCase();
  const words = finalName.replace(/^PT\.?\s+/i, '').split(/\s+/).filter(Boolean);
  const monogram = words.slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() || resolvedId.slice(0, 2).toUpperCase();

  return {
    companyId: resolvedId,
    name: finalName.startsWith('PT') ? finalName : `PT. ${finalName}`,
    subtitle: (matchedSaved?.defaultJenis || 'GENERAL CONTRACTOR & SUPPLIER').toString().toUpperCase(),
    address: (matchedSaved?.defaultLokasi ? `Kantor: ${matchedSaved.defaultLokasi}` : 'Jakarta Selatan, DKI Jakarta'),
    contact: '',
    logoUrl: resolvedLogo,
    monogram,
    isNmsa: false,
    isNh: false,
  };
}

export interface ResolvedVoucherCompanyMeta {
  companyId: string;
  name: string;
  logoUrl: string;
  isNh: boolean;
  isNmsa: boolean;
}

export function resolveVoucherCompanyMeta(
  submissionOrCompany?: any,
  userProfile?: any
): ResolvedVoucherCompanyMeta {
  let savedCompanies: any[] = [];
  let activeIdStorage = '';
  let activeNameStorage = '';
  let activeLogoStorage = '';

  if (typeof window !== 'undefined') {
    try {
      const rawSaved = localStorage.getItem('NUSANTARA_SAVED_COMPANIES');
      if (rawSaved) {
        const parsed = JSON.parse(rawSaved);
        if (Array.isArray(parsed)) savedCompanies = parsed;
      }
    } catch {}
    try {
      activeIdStorage = (localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_ID') || '').trim().toLowerCase();
      activeNameStorage = (localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_NAME') || '').trim();
      activeLogoStorage = (localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_LOGO_URL') || '').trim();
    } catch {}
  }

  const subId = (submissionOrCompany?.companyId || '').toString().toLowerCase().trim();
  const subName = (submissionOrCompany?.companyName || submissionOrCompany?.fullName || submissionOrCompany?.name || '')
    .toString()
    .trim();
  const codeHint = (
    submissionOrCompany?.kode ||
    submissionOrCompany?.nomorMemo ||
    submissionOrCompany?.nomorPinjaman ||
    submissionOrCompany?.noSppd ||
    ''
  )
    .toString()
    .toUpperCase();

  let resolvedId = subId;
  if (!resolvedId && codeHint) {
    if (codeHint.includes('/NH/') || codeHint.includes('-NH') || codeHint.includes('NH-')) {
      resolvedId = 'nh';
    } else if (codeHint.includes('IM-ANH') || codeHint.includes('/ANH/')) {
      resolvedId = 'anh';
    }
  }
  if (!resolvedId) {
    resolvedId = (userProfile?.companyId || activeIdStorage || 'nmsa').toString().toLowerCase().trim();
  }

  const matchedSaved = savedCompanies.find((c: any) => {
    const cid = (c?.id || c?.code || '').toString().toLowerCase().trim();
    const cname = (c?.name || c?.fullName || '').toString().toLowerCase().trim();
    return (cid && cid === resolvedId) || (subName && cname && cname === subName.toLowerCase());
  });

  const profileCompId = (userProfile?.companyId || '').toString().toLowerCase().trim();
  const profileMatches =
    Boolean(userProfile) && (profileCompId === resolvedId || (!subId && !codeHint && !profileCompId));

  const effectiveName = (
    subName ||
    matchedSaved?.fullName ||
    matchedSaved?.name ||
    (profileMatches ? (userProfile?.companyDetails?.fullName || userProfile?.companyDetails?.name || userProfile?.companyName) : '') ||
    (resolvedId === activeIdStorage ? activeNameStorage : '') ||
    ''
  ).trim();

  const lowerId = resolvedId.toLowerCase();
  const lowerName = effectiveName.toLowerCase();

  const isNh =
    lowerId === 'nh' ||
    (lowerId.includes('halid') && !lowerId.includes('agro')) ||
    (lowerName.includes('nusantara halid') && !lowerName.includes('agro'));

  const isAnh = lowerId === 'anh' || lowerName.includes('agro nusantara halid');

  const isNmsa =
    !isNh &&
    !isAnh &&
    (lowerId === 'nmsa' || lowerName.includes('mineral sukses abadi') || (!lowerId && !lowerName));

  let resolvedLogo = normalizeCorporateImageUrl(
    submissionOrCompany?.companyLogoUrl || submissionOrCompany?.logoUrl || ''
  );

  if (!resolvedLogo && matchedSaved?.logoUrl) {
    resolvedLogo = normalizeCorporateImageUrl(String(matchedSaved.logoUrl));
  }
  if (!resolvedLogo && profileMatches) {
    resolvedLogo = normalizeCorporateImageUrl(userProfile?.companyDetails?.logoUrl || userProfile?.companyLogoUrl || '');
  }
  if (!resolvedLogo && resolvedId === activeIdStorage && activeLogoStorage) {
    resolvedLogo = normalizeCorporateImageUrl(activeLogoStorage);
  }

  if (resolvedLogo === DEFAULT_NMSA_KOP_URL) {
    resolvedLogo = '';
  }

  if (!resolvedLogo) {
    if (isNh) {
      resolvedLogo = DEFAULT_NH_LOGO_URL;
    } else if (isNmsa) {
      resolvedLogo = DEFAULT_NMSA_LOGO_URL;
    }
  }

  const finalName =
    effectiveName ||
    (isNh
      ? 'PT. Nusantara Halid'
      : isAnh
      ? 'PT. Agro Nusantara Halid'
      : isNmsa
      ? 'PT Nusantara Mineral Sukses Abadi'
      : resolvedId.toUpperCase());

  return {
    companyId: resolvedId || 'nmsa',
    name: finalName,
    logoUrl: resolvedLogo || DEFAULT_NMSA_LOGO_URL,
    isNh,
    isNmsa,
  };
}

const cachedCorporateLogoBytesMap = new Map<string, Uint8Array>();
const cachedCorporateLogoDataUrlMap = new Map<string, string>();

async function blobToNormalizedPngBytes(blob: Blob): Promise<Uint8Array | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    const ab = await blob.arrayBuffer();
    return ab.byteLength > 0 ? new Uint8Array(ab) : null;
  }

  // Convert PNG/JPG/WebP/SVG cleanly to PNG via offscreen canvas so pdf-lib & jsPDF always succeed
  try {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = (err) => reject(err);
        image.src = objectUrl;
      });
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (width > 0 && height > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const pngBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/png')
          );
          if (pngBlob) {
            const arr = await pngBlob.arrayBuffer();
            if (arr.byteLength > 0) return new Uint8Array(arr);
          }
        }
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch (convErr) {
    console.warn('Canvas PNG normalization warning, falling back to raw bytes:', convErr);
  }

  const rawAb = await blob.arrayBuffer();
  return rawAb.byteLength > 0 ? new Uint8Array(rawAb) : null;
}

export async function fetchLogoAsPngBytes(logoUrl: string): Promise<Uint8Array | null> {
  const cleanUrl = normalizeCorporateImageUrl(logoUrl);
  if (!cleanUrl) return null;

  const cached = cachedCorporateLogoBytesMap.get(cleanUrl);
  if (cached) return cached;

  // Browser environment
  if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
    const urlsToTry = [cleanUrl, ...getCorporateImageFallbackUrls(cleanUrl)];
    const candidateUrls: string[] = [];
    for (const u of urlsToTry) {
      if (/^https?:\/\//i.test(u)) {
        candidateUrls.push(u, `/api/image-proxy?url=${encodeURIComponent(u)}`);
      } else {
        candidateUrls.push(u);
      }
    }

    for (const candidate of candidateUrls) {
      try {
        const res = await window.fetch(candidate);
        if (!res.ok) continue;
        const blob = await res.blob();
        if (!blob || blob.size === 0) continue;
        const pngBytes = await blobToNormalizedPngBytes(blob);
        if (pngBytes && pngBytes.byteLength > 0) {
          cachedCorporateLogoBytesMap.set(cleanUrl, pngBytes);
          return pngBytes;
        }
      } catch (err) {
        console.warn(`Logo fetch attempt failed (${candidate}):`, err);
      }
    }
  }

  // Node.js SSR / Background task fallback for local /public assets
  if (typeof window === 'undefined' && typeof process !== 'undefined' && process.cwd && cleanUrl.startsWith('/')) {
    try {
      const fsPkg = 'fs';
      const pathPkg = 'path';
      const fs = await import(/* @vite-ignore */ fsPkg);
      const path = await import(/* @vite-ignore */ pathPkg);
      const fullPath = path.join(process.cwd(), 'public', cleanUrl.replace(/^\/+/, ''));
      if (fs.existsSync(fullPath)) {
        const bytes = new Uint8Array(fs.readFileSync(fullPath));
        cachedCorporateLogoBytesMap.set(cleanUrl, bytes);
        return bytes;
      }
    } catch {}
  }

  return null;
}

export async function fetchLogoAsDataUrl(logoUrl: string): Promise<{ dataUrl: string; aspect: number } | null> {
  const cleanUrl = (logoUrl || '').trim();
  if (!cleanUrl) return null;

  const pngBytes = await fetchLogoAsPngBytes(cleanUrl);
  if (!pngBytes) return null;

  let dataUrl = cachedCorporateLogoDataUrlMap.get(cleanUrl) || '';
  if (!dataUrl) {
    const blob = new Blob([pngBytes], { type: 'image/png' });
    dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
    if (dataUrl) {
      cachedCorporateLogoDataUrlMap.set(cleanUrl, dataUrl);
    }
  }
  if (!dataUrl) return null;

  let aspect = 4.6389;
  if (typeof window !== 'undefined') {
    try {
      aspect = await new Promise<number>((resolve) => {
        const img = new Image();
        img.onload = () => {
          resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 4.6389);
        };
        img.onerror = () => resolve(4.6389);
        img.src = dataUrl;
      });
    } catch {}
  }

  return { dataUrl, aspect };
}

export async function getCorporateLogoPngBytes(submissionOrCompany?: any): Promise<Uint8Array | null> {
  const meta = resolveCompanyHeaderMeta(submissionOrCompany);
  if (!meta.logoUrl) return null;
  return fetchLogoAsPngBytes(meta.logoUrl);
}

export async function getQrCodePngBytes(url: string, size = 160): Promise<Uint8Array | null> {
  try {
    const dataUrl = await QRCode.toDataURL(url, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' },
    });
    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(base64, 'base64'));
    } else {
      const binaryStr = atob(base64);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      return bytes;
    }
  } catch (err) {
    console.warn('QR Code generation failed for PDF:', err);
    return null;
  }
}

export function formatDisplayItemTitle(itemTitle: string): string {
  if (!itemTitle) return '-';
  const lower = itemTitle.toLowerCase();
  
  if (lower.includes('rumah - bandara') || lower.includes('jkt - bandara') || (lower.includes('transport') && (lower.includes('bandara') || lower.includes('stasiun')) && !lower.includes('hotel'))) {
    return 'Transport Rumah - Bandara PP';
  }
  if ((lower.includes('hotel') && lower.includes('bandara')) || lower.includes('taksi') || lower.includes('taxi') || lower.includes('perjalanan:') || lower.includes('antar jemput')) {
    return 'Transport Bandara - Hotel PP';
  }
  if (lower.includes('uang makan') || lower.includes('makan')) {
    const daysMatch = itemTitle.match(/(\d+\s*Hari)/i);
    return daysMatch ? `Uang Makan (${daysMatch[1]})` : 'Uang Makan / Hari';
  }
  if (lower.includes('uang saku') || lower.includes('saku')) {
    const daysMatch = itemTitle.match(/(\d+\s*Hari)/i);
    return daysMatch ? `Uang Saku (${daysMatch[1]})` : 'Uang Saku';
  }
  if (lower.includes('tiket pesawat') || lower.includes('pesawat')) {
    return 'Tiket Pesawat PP';
  }
  if (lower.includes('kereta') || lower.includes('kai')) {
    return 'Tiket Kereta Api';
  }
  if (lower.includes('penginapan') || lower.includes('hotel')) {
    return 'Penginapan / Hotel';
  }
  return itemTitle;
}

async function drawCorporateHeader(
  pdfDoc: PDFDocument,
  page: any,
  fontBold: any,
  fontRegular: any,
  x: number,
  y: number,
  maxW: number = 240,
  submissionOrCompany?: any
): Promise<void> {
  const meta = resolveCompanyHeaderMeta(submissionOrCompany);
  const logoBytes = meta.logoUrl ? await fetchLogoAsPngBytes(meta.logoUrl) : null;

  if (logoBytes) {
    try {
      let logoImg: any = null;
      try {
        logoImg = await pdfDoc.embedPng(logoBytes);
      } catch {
        logoImg = await pdfDoc.embedJpg(logoBytes);
      }

      if (logoImg) {
        const aspect = logoImg.width / Math.max(1, logoImg.height);
        const lockedHeight = 68;
        const maxBannerWidth = Math.max(maxW, 280);
        let targetH = lockedHeight;
        let targetW = targetH * aspect;
        if (targetW > maxBannerWidth) {
          targetW = maxBannerWidth;
          targetH = targetW / aspect;
        }

        // If the uploaded image is a wide kop-surat banner (e.g. NMSA or LOGO-NH banner), render banner cleanly
        if (aspect >= 1.8) {
          page.drawImage(logoImg, {
            x,
            y: y + 18 - targetH,
            width: targetW,
            height: targetH,
          });
          return;
        }

        // If the logo is a compact/square emblem, draw logo at locked 68pt height + company typography beside it
        const iconH = lockedHeight;
        const iconW = iconH * aspect;
        page.drawImage(logoImg, {
          x,
          y: y + 18 - iconH,
          width: iconW,
          height: iconH,
        });

        const textX = x + iconW + 8;
        const maxTextWidth = Math.max(80, 355 - textX);
        const drawTruncatedText = (txt: string, drawY: number, size: number, fontObj: any, col: any) => {
          let line = cleanSingleLine(txt);
          while (line.length > 3 && fontObj.widthOfTextAtSize(line, size) > maxTextWidth) {
            line = line.slice(0, -4).trim() + '...';
          }
          page.drawText(line, { x: textX, y: drawY, size, font: fontObj, color: col });
        };

        drawTruncatedText(meta.name, y - 10, 10.5, fontBold, rgb(15 / 255, 23 / 255, 42 / 255));
        if (meta.subtitle) {
          drawTruncatedText(meta.subtitle, y - 21, 7.0, fontBold, rgb(71 / 255, 85 / 255, 105 / 255));
        }
        if (meta.address) {
          drawTruncatedText(meta.address, y - 31, 6.4, fontRegular, rgb(100 / 255, 116 / 255, 139 / 255));
        }
        return;
      }
    } catch (e) {
      console.warn('Embedding company logo failed, drawing vector header:', e);
    }
  }

  // Graceful Corporate Vector Emblem & Brand Header matched dynamically to the active/submission company
  const badgeBorder = meta.isNh ? rgb(22 / 255, 163 / 255, 74 / 255) : rgb(180 / 255, 83 / 255, 9 / 255);
  const badgeBg = meta.isNh ? rgb(220 / 255, 252 / 255, 231 / 255) : rgb(254 / 255, 243 / 255, 199 / 255);
  const badgeText = meta.isNh ? rgb(21 / 255, 128 / 255, 61 / 255) : rgb(180 / 255, 83 / 255, 9 / 255);

  page.drawRectangle({
    x,
    y: y - 36,
    width: 36,
    height: 36,
    borderColor: badgeBorder,
    borderWidth: 1.5,
    color: badgeBg,
  });
  const monoText = cleanSingleLine(meta.monogram).slice(0, 3);
  const monoSize = monoText.length > 1 ? 14 : 20;
  const monoW = fontBold.widthOfTextAtSize(monoText, monoSize);
  page.drawText(monoText, {
    x: x + (36 - monoW) / 2,
    y: y - (monoText.length > 1 ? 23 : 26),
    size: monoSize,
    font: fontBold,
    color: badgeText,
  });

  page.drawText(cleanSingleLine(meta.name), {
    x: x + 44,
    y: y - 12,
    size: 11.2,
    font: fontBold,
    color: rgb(15 / 255, 23 / 255, 42 / 255),
  });
  if (meta.subtitle) {
    page.drawText(cleanSingleLine(meta.subtitle), {
      x: x + 44,
      y: y - 22,
      size: 7.2,
      font: fontBold,
      color: rgb(71 / 255, 85 / 255, 105 / 255),
    });
  }
  if (meta.address) {
    page.drawText(cleanSingleLine(meta.address), {
      x: x + 44,
      y: y - 31,
      size: 6.4,
      font: fontRegular,
      color: rgb(100 / 255, 116 / 255, 139 / 255),
    });
  }
  if (meta.contact) {
    page.drawText(cleanSingleLine(meta.contact), {
      x: x + 44,
      y: y - 39,
      size: 6.2,
      font: fontRegular,
      color: rgb(100 / 255, 116 / 255, 139 / 255),
    });
  }
}

export async function generateF1PdfBytes(
  submission: any,
  grandTotal: number,
  customSigners?: Array<{ title: string; name: string; role: string }>
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.27, 841.89]);
  
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
  const fontMonoBold = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const pageWidth = 595.27;
  const margin = 40;
  const contentWidth = pageWidth - margin * 2; // 515.27 pt

  // ================= 1. HEADER BLOCK (LOGO + CODE + TANGGAL + QR CODE) =================
  const headerTopY = 805;

  // 1a. Draw Official Logo on Top Left (Dynamic per company)
  await drawCorporateHeader(pdfDoc, page, fontBold, fontRegular, margin, headerTopY, 240, submission);

  // 1b. Right Header: Voucher Code Box, Date & QR Code
  const qrSize = 48;
  const qrX = margin + contentWidth - qrSize;
  const qrY = headerTopY - 42;

  // Generate & Embed Verification QR Code
  const origin = typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'https://ais-dev-plekddulaqivufl6olm5y6-493574025735.asia-southeast1.run.app';
  const cleanSlug = (submission.jenisPengajuan || 'transaksi')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  const voucherCompanyMeta = resolveVoucherCompanyMeta(submission);
  const qrParams = new URLSearchParams();
  qrParams.set('id', String(submission.id || ''));
  qrParams.set('kode', String(submission.kode || ''));
  qrParams.set('transaksi', cleanSlug);
  qrParams.set('nominal', String(grandTotal));
  if (voucherCompanyMeta.companyId) qrParams.set('companyId', voucherCompanyMeta.companyId);
  if (voucherCompanyMeta.name) qrParams.set('companyName', voucherCompanyMeta.name);
  if (
    voucherCompanyMeta.logoUrl &&
    !voucherCompanyMeta.logoUrl.startsWith('data:') &&
    voucherCompanyMeta.logoUrl.length <= 1000
  ) {
    qrParams.set('companyLogoUrl', voucherCompanyMeta.logoUrl);
  }
  if (submission.updatedAt) qrParams.set('v', String(submission.updatedAt));
  const shareUrl = `${origin}/shared-view?${qrParams.toString()}`;
  
  const qrBytes = await getQrCodePngBytes(shareUrl, 150);
  if (qrBytes) {
    try {
      const qrImg = await pdfDoc.embedPng(qrBytes);
      page.drawRectangle({
        x: qrX - 2,
        y: qrY - 2,
        width: qrSize + 4,
        height: qrSize + 4,
        borderColor: rgb(0, 0, 0),
        borderWidth: 1.0,
        color: rgb(1, 1, 1),
      });
      page.drawImage(qrImg, {
        x: qrX,
        y: qrY,
        width: qrSize,
        height: qrSize,
      });
    } catch (e) {
      console.warn('QR code embed failed:', e);
    }
  }

  // Voucher Code Box (Framed Box with mono font)
  const codeBoxW = 135;
  const codeBoxH = 24;
  const codeBoxX = qrX - codeBoxW - 10;
  const codeBoxY = headerTopY - 20;

  page.drawRectangle({
    x: codeBoxX,
    y: codeBoxY,
    width: codeBoxW,
    height: codeBoxH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.2,
    color: rgb(248 / 255, 250 / 255, 252 / 255),
  });

  const kodeText = cleanSingleLine(submission.kode || '-');
  const kodeW = fontMonoBold.widthOfTextAtSize(kodeText, 10);
  page.drawText(kodeText, {
    x: codeBoxX + (codeBoxW - kodeW) / 2,
    y: codeBoxY + 7,
    size: 10,
    font: fontMonoBold,
    color: rgb(0, 0, 0),
  });

  // Date under Code Box
  const tglText = `Tanggal : ${cleanSingleLine(formatDateIndonesian(submission.tanggal))}`;
  const tglW = fontRegular.widthOfTextAtSize(tglText, 8.5);
  page.drawText(tglText, {
    x: codeBoxX + codeBoxW - tglW,
    y: codeBoxY - 14,
    size: 8.5,
    font: fontRegular,
    color: rgb(0, 0, 0),
  });

  // ================= 2. DOCUMENT TITLE BLOCK =================
  const titleBoxY = 726;
  const titleBoxH = 26;

  page.drawRectangle({
    x: margin,
    y: titleBoxY,
    width: contentWidth,
    height: titleBoxH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 2.0,
    color: rgb(1, 1, 1),
  });

  const titleText = 'BUKTI PENGELUARAN KAS / BANK';
  const titleW = fontBold.widthOfTextAtSize(titleText, 11);
  page.drawText(titleText, {
    x: margin + (contentWidth - titleW) / 2,
    y: titleBoxY + 8,
    size: 11,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  // ================= 3. METADATA FIELDS AREA =================
  let metaY = 705;
  const labelX = margin + 6;
  const colonX = margin + 145;
  const valX = margin + 158;
  const metaLineH = 16.5;

  // Dibayarkan Kepada
  page.drawText('Dibayarkan Kepada', { x: labelX, y: metaY, size: 9.5, font: fontBold });
  page.drawText(':', { x: colonX, y: metaY, size: 9.5, font: fontBold });
  page.drawText(cleanSingleLine(submission.dibayarkanKepada || '-'), { x: valX, y: metaY, size: 9.5, font: fontBold });
  metaY -= metaLineH;

  // Pemegang Petty Cash (if applicable)
  if (submission.isPettyCash && submission.pettyCashCustodian) {
    page.drawText('Pemegang Petty Cash', { x: labelX, y: metaY, size: 9.0, font: fontBold });
    page.drawText(':', { x: colonX, y: metaY, size: 9.0, font: fontBold });
    page.drawText(cleanSingleLine(submission.pettyCashCustodian), {
      x: valX,
      y: metaY,
      size: 9.0,
      font: fontBold,
      color: rgb(109 / 255, 40 / 255, 217 / 255),
    });
    metaY -= metaLineH;
  }

  // Jenis Pengajuan
  page.drawText('Jenis Pengajuan', { x: labelX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(':', { x: colonX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(cleanSingleLine(submission.jenisPengajuan || '-'), { x: valX, y: metaY, size: 9.0, font: fontRegular });
  metaY -= metaLineH;

  // Kode
  page.drawText('Kode', { x: labelX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(':', { x: colonX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(cleanSingleLine(submission.kode || '-'), { x: valX, y: metaY, size: 9.0, font: fontMonoBold });
  metaY -= metaLineH;

  // Dibayarkan dengan
  page.drawText('Dibayarkan dengan', { x: labelX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(':', { x: colonX, y: metaY, size: 9.0, font: fontBold });

  // Checkbox Tunai
  page.drawRectangle({
    x: valX,
    y: metaY - 2,
    width: 22,
    height: 12,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.0,
    color: rgb(248 / 255, 250 / 255, 252 / 255),
  });
  if (submission.dibayarkanDengan === 'Tunai') {
    page.drawText('X', { x: valX + 7, y: metaY + 1, size: 8.5, font: fontBold });
  }
  page.drawText('Tunai', { x: valX + 28, y: metaY + 1, size: 9.0, font: fontRegular });

  // Checkbox Cek / Transfer
  const cekBoxX = valX + 85;
  page.drawRectangle({
    x: cekBoxX,
    y: metaY - 2,
    width: 22,
    height: 12,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.0,
    color: rgb(248 / 255, 250 / 255, 252 / 255),
  });
  if (submission.dibayarkanDengan === 'Cek/Transfer') {
    page.drawText('X', { x: cekBoxX + 7, y: metaY + 1, size: 8.5, font: fontBold });
  }
  page.drawText('Cek / Transfer', { x: cekBoxX + 28, y: metaY + 1, size: 9.0, font: fontRegular });

  metaY -= 14;

  // ================= 4. TABLE VOUCHER (JENIS PENGAJUAN / JUMLAH) =================
  const colDividerX = margin + 355; // Left col: 355pt, Right col: 160.27pt
  const tableHeaderH = 24;
  const tableTopY = metaY;

  // Table Header Box with stone-100 shading (#F5F5F4)
  page.drawRectangle({
    x: margin,
    y: tableTopY - tableHeaderH,
    width: contentWidth,
    height: tableHeaderH,
    color: rgb(245 / 255, 245 / 255, 244 / 255),
    borderColor: rgb(0, 0, 0),
    borderWidth: 2.0,
  });

  page.drawText('JENIS PENGAJUAN', {
    x: margin + 14,
    y: tableTopY - 16,
    size: 8.5,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  const jmlHeaderTxt = 'JUMLAH';
  const jmlHeaderW = fontBold.widthOfTextAtSize(jmlHeaderTxt, 8.5);
  page.drawText(jmlHeaderTxt, {
    x: margin + contentWidth - jmlHeaderW - 16,
    y: tableTopY - 16,
    size: 8.5,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  // Vertical divider in header
  page.drawLine({
    start: { x: colDividerX, y: tableTopY },
    end: { x: colDividerX, y: tableTopY - tableHeaderH },
    thickness: 1.5,
    color: rgb(0, 0, 0),
  });

  // Calculate row wrapping & heights
  let curTableY = tableTopY - tableHeaderH;
  const items = submission.items || [];
  const maxTableContentHeight = 245;

  const rawRows = items.map((it: any) => {
    const wrapped = wrapText(cleanSingleLine(it.item || '-'), 330, fontBold, 8.5);
    const minH = items.length <= 2 ? 38 : items.length <= 4 ? 28 : 20;
    const h = Math.max(minH, wrapped.length * 12 + 10);
    return { wrapped, rawH: h, it };
  });

  const totalRawH = rawRows.reduce((sum: number, r: any) => sum + r.rawH, 0);
  const scale = totalRawH > maxTableContentHeight
    ? Math.max(0.55, maxTableContentHeight / totalRawH)
    : 1.0;
  const fontSize = Math.max(7.0, 8.5 * scale);
  const lineSpacing = Math.max(8.5, 12 * scale);

  for (let i = 0; i < rawRows.length; i++) {
    const { wrapped, rawH, it } = rawRows[i];
    const rowH = Math.max(16, rawH * scale);

    // Row background (white)
    page.drawRectangle({
      x: margin,
      y: curTableY - rowH,
      width: contentWidth,
      height: rowH,
      color: rgb(1, 1, 1),
    });

    // Horizontal bottom line of row
    page.drawLine({
      start: { x: margin, y: curTableY - rowH },
      end: { x: margin + contentWidth, y: curTableY - rowH },
      thickness: 1.0,
      color: rgb(0, 0, 0),
    });

    // Vertical column divider
    page.drawLine({
      start: { x: colDividerX, y: curTableY },
      end: { x: colDividerX, y: curTableY - rowH },
      thickness: 1.0,
      color: rgb(0, 0, 0),
    });

    // Left cell text (Item description)
    const textOffsetY = scale < 0.75 ? 10 : items.length <= 2 ? 18 : 13;
    for (let l = 0; l < wrapped.length; l++) {
      page.drawText(wrapped[l], {
        x: margin + 14,
        y: curTableY - textOffsetY - l * lineSpacing,
        size: fontSize,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
    }

    // Right cell text: "Rp" on left, Amount formatted on right
    page.drawText('Rp', {
      x: colDividerX + 12,
      y: curTableY - textOffsetY,
      size: fontSize,
      font: fontMonoBold,
      color: rgb(0, 0, 0),
    });

    const valTxt = formatRupiah(it.total || 0);
    const valW = fontMonoBold.widthOfTextAtSize(valTxt, fontSize);
    page.drawText(valTxt, {
      x: margin + contentWidth - valW - 14,
      y: curTableY - textOffsetY,
      size: fontSize,
      font: fontMonoBold,
      color: rgb(0, 0, 0),
    });

    curTableY -= rowH;
  }

  // Total Row
  const totalRowH = 24;
  page.drawRectangle({
    x: margin,
    y: curTableY - totalRowH,
    width: colDividerX - margin,
    height: totalRowH,
    color: rgb(245 / 255, 245 / 255, 244 / 255),
  });

  page.drawRectangle({
    x: colDividerX,
    y: curTableY - totalRowH,
    width: margin + contentWidth - colDividerX,
    height: totalRowH,
    color: rgb(250 / 255, 250 / 255, 250 / 255),
  });

  // Top line of total
  page.drawLine({
    start: { x: margin, y: curTableY },
    end: { x: margin + contentWidth, y: curTableY },
    thickness: 2.0,
    color: rgb(0, 0, 0),
  });

  // Bottom line of total
  page.drawLine({
    start: { x: margin, y: curTableY - totalRowH },
    end: { x: margin + contentWidth, y: curTableY - totalRowH },
    thickness: 2.0,
    color: rgb(0, 0, 0),
  });

  // Vertical divider in total
  page.drawLine({
    start: { x: colDividerX, y: curTableY },
    end: { x: colDividerX, y: curTableY - totalRowH },
    thickness: 2.0,
    color: rgb(0, 0, 0),
  });

  // TOTAL label centered in left cell
  const totalLabel = 'TOTAL';
  const totalLabelW = fontBold.widthOfTextAtSize(totalLabel, 9.0);
  page.drawText(totalLabel, {
    x: margin + (colDividerX - margin - totalLabelW) / 2,
    y: curTableY - 16,
    size: 9.0,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  // Total amount in right cell
  page.drawText('Rp', {
    x: colDividerX + 12,
    y: curTableY - 16,
    size: 9.5,
    font: fontMonoBold,
    color: rgb(0, 0, 0),
  });

  const grandTotalTxt = formatRupiah(grandTotal);
  const grandTotalW = fontMonoBold.widthOfTextAtSize(grandTotalTxt, 9.5);
  page.drawText(grandTotalTxt, {
    x: margin + contentWidth - grandTotalW - 14,
    y: curTableY - 16,
    size: 9.5,
    font: fontMonoBold,
    color: rgb(0, 0, 0),
  });

  // Crisp Solid Outer Border Rectangle for Entire Table (0 pixel gaps guaranteed)
  const fullTableH = tableTopY - (curTableY - totalRowH);
  page.drawRectangle({
    x: margin,
    y: curTableY - totalRowH,
    width: contentWidth,
    height: fullTableH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 2.0,
  });

  curTableY -= totalRowH;

  // ================= 5. TERBILANG BOX =================
  const terbilangY = curTableY - 8;
  const rawTerbilang = `"${numberToTerbilang(grandTotal)}"`;
  const wrappedTerbilang = wrapText(rawTerbilang, 415, fontOblique, 8.5);
  const terbilangH = Math.max(26, wrappedTerbilang.length * 12 + 12);

  page.drawRectangle({
    x: margin,
    y: terbilangY - terbilangH,
    width: contentWidth,
    height: terbilangH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.0,
    color: rgb(250 / 255, 250 / 255, 249 / 255),
  });

  page.drawText('Terbilang :', {
    x: margin + 10,
    y: terbilangY - 16,
    size: 8.5,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  for (let t = 0; t < Math.min(wrappedTerbilang.length, 2); t++) {
    page.drawText(wrappedTerbilang[t], {
      x: margin + 75,
      y: terbilangY - 16 - t * 11,
      size: 8.5,
      font: fontOblique,
      color: rgb(0, 0, 0),
    });
  }

  // ================= 5B. NOTE BOX (BELOW TERBILANG, ABOVE SIGNATURES WITH SPACING) =================
  const noteBoxTopY = terbilangY - terbilangH - 12;
  const rawNoteText = submission.notes && submission.notes.trim() !== '' ? cleanSingleLine(submission.notes) : '';
  const wrappedNoteLines = rawNoteText ? wrapText(rawNoteText, contentWidth - 78, fontRegular, 8.0) : [];
  const visibleNoteLines = wrappedNoteLines.slice(0, 4);
  const noteBoxH = visibleNoteLines.length > 0 ? Math.max(32, visibleNoteLines.length * 11 + 14) : 34;

  page.drawRectangle({
    x: margin,
    y: noteBoxTopY - noteBoxH,
    width: contentWidth,
    height: noteBoxH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.0,
    color: rgb(250 / 255, 250 / 255, 249 / 255),
  });

  page.drawText('Note :', {
    x: margin + 10,
    y: noteBoxTopY - 15,
    size: 8.5,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  for (let n = 0; n < visibleNoteLines.length; n++) {
    page.drawText(visibleNoteLines[n], {
      x: margin + 52,
      y: noteBoxTopY - 15 - n * 11,
      size: 8.0,
      font: fontRegular,
      color: rgb(40 / 255, 40 / 255, 40 / 255),
    });
  }

  curTableY = noteBoxTopY - noteBoxH - 16;

  // ================= 6. SIGNATURES BLOCK (DYNAMIC 1 TO 8 SIGNERS, PER-COMPANY ISOLATED) =================
  const resolvedF1Raw = resolveF1SignersForSubmission(submission, {
    customSigners: customSigners as any,
  });
  let signers = resolvedF1Raw
    .filter((s: any) => s.enabled !== false)
    .map((s: any) => ({
      title: cleanSingleLine(s.title).toUpperCase(),
      name: cleanSingleLine(s.name).toUpperCase(),
      role: cleanSingleLine(s.role).toUpperCase(),
    }));

  if (signers.length === 0) {
    signers = resolvedF1Raw.map((s: any) => ({
      title: cleanSingleLine(s.title).toUpperCase(),
      name: cleanSingleLine(s.name).toUpperCase(),
      role: cleanSingleLine(s.role).toUpperCase(),
    }));
  }

  const sigStyle = resolveSignatureStyleForSubmission(submission);
  const isMultiRow = signers.length > 4;
  const row1 = isMultiRow ? signers.slice(0, 4) : signers;
  const row2 = isMultiRow ? signers.slice(4, 8) : [];

  const drawF1SignerRow = (rowSigners: Array<{ title: string; name: string; role: string }>, topY: number, isTableMode: boolean): number => {
    const rCount = Math.max(1, rowSigners.length);
    const colW = isMultiRow ? contentWidth / 4 : contentWidth / rCount;
    const totalRowW = colW * rCount;
    const startX = margin + (contentWidth - totalRowW) / 2;

    const fitTextSize = (txt: string, font: any, maxSize: number, minSize: number, maxW: number): number => {
      let sz = maxSize;
      while (sz > minSize && font.widthOfTextAtSize(txt, sz) > maxW) {
        sz -= 0.4;
      }
      return sz;
    };

    if (isTableMode) {
      const hdrH = 18;
      const spaceH = isMultiRow ? 46 : 54;
      const footerH = 34;
      const boxH = hdrH + spaceH + footerH;

      // Outer border
      page.drawRectangle({
        x: startX,
        y: topY - boxH,
        width: totalRowW,
        height: boxH,
        borderColor: rgb(0, 0, 0),
        borderWidth: 1.5,
        color: rgb(1, 1, 1),
      });

      // Header bottom border
      page.drawLine({
        start: { x: startX, y: topY - hdrH },
        end: { x: startX + totalRowW, y: topY - hdrH },
        thickness: 1.3,
        color: rgb(0, 0, 0),
      });

      // Signature space bottom border
      page.drawLine({
        start: { x: startX, y: topY - hdrH - spaceH },
        end: { x: startX + totalRowW, y: topY - hdrH - spaceH },
        thickness: 1.3,
        color: rgb(0, 0, 0),
      });

      rowSigners.forEach((s, idx) => {
        const colX = startX + idx * colW;
        if (idx > 0) {
          page.drawLine({
            start: { x: colX, y: topY },
            end: { x: colX, y: topY - boxH },
            thickness: 1.3,
            color: rgb(0, 0, 0),
          });
        }

        const titleSz = fitTextSize(s.title, fontBold, 8.2, 6.0, colW - 8);
        const titleW = fontBold.widthOfTextAtSize(s.title, titleSz);
        page.drawText(s.title, {
          x: colX + (colW - titleW) / 2,
          y: topY - 12.5,
          size: titleSz,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        const nameSz = fitTextSize(s.name, fontBold, 8.5, 5.8, colW - 10);
        const nameW = fontBold.widthOfTextAtSize(s.name, nameSz);
        page.drawText(s.name, {
          x: colX + (colW - nameW) / 2,
          y: topY - hdrH - spaceH - 12,
          size: nameSz,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        page.drawLine({
          start: { x: colX + 10, y: topY - hdrH - spaceH - 15 },
          end: { x: colX + colW - 10, y: topY - hdrH - spaceH - 15 },
          thickness: 0.8,
          color: rgb(0, 0, 0),
        });

        const roleSz = fitTextSize(s.role, fontBold, 7.0, 5.2, colW - 10);
        const roleW = fontBold.widthOfTextAtSize(s.role, roleSz);
        page.drawText(s.role, {
          x: colX + (colW - roleW) / 2,
          y: topY - hdrH - spaceH - 25,
          size: roleSz,
          font: fontBold,
          color: rgb(0, 0, 0),
        });
      });

      return topY - boxH - 14;
    }

    // Line style
    const sigBoxH = isMultiRow ? 54 : 64;
    rowSigners.forEach((s, idx) => {
      const colX = startX + idx * colW;
      const titleSz = fitTextSize(s.title, fontBold, 8.5, 6.2, colW - 8);
      const titleW = fontBold.widthOfTextAtSize(s.title, titleSz);
      page.drawText(s.title, {
        x: colX + (colW - titleW) / 2,
        y: topY,
        size: titleSz,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      const sigLineY = topY - sigBoxH;
      const nameSz = fitTextSize(s.name, fontBold, 9.0, 6.0, colW - 10);
      const nameW = fontBold.widthOfTextAtSize(s.name, nameSz);
      page.drawText(s.name, {
        x: colX + (colW - nameW) / 2,
        y: sigLineY + 3,
        size: nameSz,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      page.drawLine({
        start: { x: colX + 12, y: sigLineY },
        end: { x: colX + colW - 12, y: sigLineY },
        thickness: 1.0,
        color: rgb(0, 0, 0),
      });

      const roleSz = fitTextSize(s.role, fontRegular, 7.5, 5.5, colW - 10);
      const roleW = fontRegular.widthOfTextAtSize(s.role, roleSz);
      page.drawText(s.role, {
        x: colX + (colW - roleW) / 2,
        y: sigLineY - 11,
        size: roleSz,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
    });

    return topY - sigBoxH - 22;
  };

  let currentSigY = drawF1SignerRow(row1, curTableY, sigStyle === 'table');
  if (row2.length > 0) {
    currentSigY = drawF1SignerRow(row2, currentSigY, sigStyle === 'table');
  }

  // ================= 7. DEDICATED SHEET: LEMBAR RINCIAN PEMBAYARAN BERTAHAP / CICILAN (PAGE 2) =================
  const isCicilan = isCicilanSubmission(submission);

  if (isCicilan) {
    // 1. Subtle 1-line note on Page 1 (keeps F1 pristine and uncrowded)
    const f1NoticeY = currentSigY - 14;
    page.drawText('* Transaksi Pembayaran Bertahap / Cicilan (Rincian pembayaran lengkap pada Lembar ke-2)', {
      x: margin,
      y: Math.max(18, f1NoticeY),
      size: 7.2,
      font: fontOblique,
      color: rgb(180 / 255, 83 / 255, 9 / 255),
    });

    // 2. Add Page 2: LEMBAR RINCIAN PEMBAYARAN BERTAHAP / CICILAN
    const page2 = pdfDoc.addPage([595.27, 841.89]);
    
    // Header (Dynamic per company)
    await drawCorporateHeader(pdfDoc, page2, fontBold, fontRegular, margin, headerTopY, 240, submission);

    // QR & Code Box
    if (qrBytes) {
      try {
        const qrImg2 = await pdfDoc.embedPng(qrBytes);
        page2.drawRectangle({
          x: qrX - 2,
          y: qrY - 2,
          width: qrSize + 4,
          height: qrSize + 4,
          borderColor: rgb(0, 0, 0),
          borderWidth: 1.0,
          color: rgb(1, 1, 1),
        });
        page2.drawImage(qrImg2, {
          x: qrX,
          y: qrY,
          width: qrSize,
          height: qrSize,
        });
      } catch (_) {}
    }

    page2.drawRectangle({
      x: codeBoxX,
      y: codeBoxY,
      width: codeBoxW,
      height: codeBoxH,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.2,
      color: rgb(248 / 255, 250 / 255, 252 / 255),
    });

    page2.drawText(kodeText, {
      x: codeBoxX + (codeBoxW - kodeW) / 2,
      y: codeBoxY + 7,
      size: 10,
      font: fontMonoBold,
      color: rgb(0, 0, 0),
    });

    page2.drawText(tglText, {
      x: codeBoxX + codeBoxW - tglW,
      y: codeBoxY - 14,
      size: 8.5,
      font: fontRegular,
      color: rgb(0, 0, 0),
    });

    const lampTxt = 'Lampiran Lembar Ke-2';
    const lampW = fontBold.widthOfTextAtSize(lampTxt, 7.5);
    page2.drawText(lampTxt, {
      x: codeBoxX + codeBoxW - lampW,
      y: codeBoxY - 24,
      size: 7.5,
      font: fontBold,
      color: rgb(180 / 255, 83 / 255, 9 / 255),
    });

    // Title Box
    page2.drawRectangle({
      x: margin,
      y: titleBoxY,
      width: contentWidth,
      height: titleBoxH,
      borderColor: rgb(0, 0, 0),
      borderWidth: 2.0,
      color: rgb(245 / 255, 245 / 255, 244 / 255),
    });

    const title2Text = 'LEMBAR RINCIAN PEMBAYARAN BERTAHAP / CICILAN';
    const title2W = fontBold.widthOfTextAtSize(title2Text, 10.5);
    page2.drawText(title2Text, {
      x: margin + (contentWidth - title2W) / 2,
      y: titleBoxY + 8,
      size: 10.5,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    // Metadata area on Page 2
    let mY = 705;
    const mLabelX = margin + 6;
    const mColonX = margin + 140;
    const mValX = margin + 152;
    const mLineH = 15;

    page2.drawText('Dibayarkan Kepada', { x: mLabelX, y: mY, size: 9.0, font: fontBold });
    page2.drawText(':', { x: mColonX, y: mY, size: 9.0, font: fontBold });
    page2.drawText(cleanSingleLine(submission.dibayarkanKepada || '-'), { x: mValX, y: mY, size: 9.0, font: fontBold });
    mY -= mLineH;

    page2.drawText('Jenis Pengajuan', { x: mLabelX, y: mY, size: 8.5, font: fontBold });
    page2.drawText(':', { x: mColonX, y: mY, size: 8.5, font: fontBold });
    page2.drawText(cleanSingleLine(submission.jenisPengajuan || '-'), { x: mValX, y: mY, size: 8.5, font: fontRegular });
    mY -= mLineH;

    page2.drawText('Status Transaksi', { x: mLabelX, y: mY, size: 8.5, font: fontBold });
    page2.drawText(':', { x: mColonX, y: mY, size: 8.5, font: fontBold });
    page2.drawText(submission.status === 'Lunas' ? 'LUNAS (100%)' : 'DP / CICILAN BERJALAN', { 
      x: mValX, 
      y: mY, 
      size: 8.5, 
      font: fontBold,
      color: submission.status === 'Lunas' ? rgb(6 / 255, 95 / 255, 70 / 255) : rgb(180 / 255, 83 / 255, 9 / 255)
    });

    if (submission.cicilanNotes) {
      mY -= mLineH;
      page2.drawText('Keterangan Termin', { x: mLabelX, y: mY, size: 8.5, font: fontBold });
      page2.drawText(':', { x: mColonX, y: mY, size: 8.5, font: fontBold });
      page2.drawText(cleanSingleLine(submission.cicilanNotes), { x: mValX, y: mY, size: 8.5, font: fontOblique });
    }

    mY -= 12;

    // Financial KPI Summary (3 Cards)
    const totalVoucher = grandTotal || 0;
    const rawPaid = submission.status === 'Lunas' 
      ? totalVoucher 
      : (typeof submission.dpAmount === 'number' ? submission.dpAmount : 0);
    
    const historyPayments: any[] = Array.isArray(submission.riwayatCicilan) && submission.riwayatCicilan.length > 0
      ? submission.riwayatCicilan
      : (rawPaid > 0 ? [{
          id: 'init_pay',
          tanggal: submission.tanggal,
          nominal: rawPaid,
          sisaSetelahBayar: Math.max(0, totalVoucher - rawPaid),
          keterangan: submission.cicilanNotes || 'Pembayaran DP / Termin Ke-1',
        }] : []);

    const totalPaid = submission.status === 'Lunas'
      ? totalVoucher
      : Math.max(rawPaid, historyPayments.reduce((s: number, r: any) => s + (Number(r.nominal) || 0), 0));

    const remainingBalance = Math.max(0, totalVoucher - totalPaid);
    const percentPaid = totalVoucher > 0 ? Math.min(100, Math.round((totalPaid / totalVoucher) * 100)) : 100;

    const cardGap = 8;
    const cardW = (contentWidth - cardGap * 2) / 3;
    const cardH = 42;
    const cardY = mY - cardH;

    // Card 1: Total Nilai Tagihan
    page2.drawRectangle({
      x: margin,
      y: cardY,
      width: cardW,
      height: cardH,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.0,
      color: rgb(248 / 255, 250 / 255, 252 / 255),
    });
    page2.drawText('TOTAL NILAI TAGIHAN', { x: margin + 8, y: cardY + cardH - 12, size: 7.5, font: fontBold, color: rgb(71 / 255, 85 / 255, 105 / 255) });
    const totTxt = `Rp ${formatRupiah(totalVoucher)}`;
    page2.drawText(totTxt, { x: margin + 8, y: cardY + 10, size: 10, font: fontMonoBold, color: rgb(0, 0, 0) });

    // Card 2: Total Terbayar
    const card2X = margin + cardW + cardGap;
    page2.drawRectangle({
      x: card2X,
      y: cardY,
      width: cardW,
      height: cardH,
      borderColor: rgb(6 / 255, 95 / 255, 70 / 255),
      borderWidth: 1.0,
      color: rgb(236 / 255, 253 / 255, 245 / 255),
    });
    page2.drawText(`TOTAL TERBAYAR (${percentPaid}%)`, { x: card2X + 8, y: cardY + cardH - 12, size: 7.5, font: fontBold, color: rgb(6 / 255, 95 / 255, 70 / 255) });
    const paidTxt = `Rp ${formatRupiah(totalPaid)}`;
    page2.drawText(paidTxt, { x: card2X + 8, y: cardY + 10, size: 10, font: fontMonoBold, color: rgb(6 / 255, 95 / 255, 70 / 255) });

    // Card 3: Sisa Belum Lunas
    const card3X = card2X + cardW + cardGap;
    const isLunasClean = remainingBalance === 0;
    page2.drawRectangle({
      x: card3X,
      y: cardY,
      width: cardW,
      height: cardH,
      borderColor: isLunasClean ? rgb(6 / 255, 95 / 255, 70 / 255) : rgb(159 / 255, 18 / 255, 57 / 255),
      borderWidth: 1.0,
      color: isLunasClean ? rgb(236 / 255, 253 / 255, 245 / 255) : rgb(255 / 255, 241 / 255, 242 / 255),
    });
    page2.drawText('SISA TAGIHAN', { 
      x: card3X + 8, 
      y: cardY + cardH - 12, 
      size: 7.5, 
      font: fontBold, 
      color: isLunasClean ? rgb(6 / 255, 95 / 255, 70 / 255) : rgb(159 / 255, 18 / 255, 57 / 255) 
    });
    const sisaTxt = `Rp ${formatRupiah(remainingBalance)}`;
    page2.drawText(sisaTxt, { 
      x: card3X + 8, 
      y: cardY + 10, 
      size: 10, 
      font: fontMonoBold, 
      color: isLunasClean ? rgb(6 / 255, 95 / 255, 70 / 255) : rgb(159 / 255, 18 / 255, 57 / 255) 
    });

    // History Table on Page 2
    // History Table on Page 2 (6 Kolom: NO, TANGGAL, TAHAP, NOMINAL, SISA, CATATAN)
    let p2TableY = cardY - 14;
    const p2HeaderH = 22;
    page2.drawRectangle({
      x: margin,
      y: p2TableY - p2HeaderH,
      width: contentWidth,
      height: p2HeaderH,
      color: rgb(245 / 255, 245 / 255, 244 / 255),
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.5,
    });

    const cNoW = 24;
    const cTglW = 76;
    const cTahapW = 110;
    const cNomW = 95;
    const cSisaW = 90;
    const cCatatanW = contentWidth - (cNoW + cTglW + cTahapW + cNomW + cSisaW);

    const xNo = margin;
    const xTgl = xNo + cNoW;
    const xTahap = xTgl + cTglW;
    const xNom = xTahap + cTahapW;
    const xSisa = xNom + cNomW;
    const xCatatan = xSisa + cSisaW;

    page2.drawText('NO', { x: xNo + 6, y: p2TableY - 15, size: 7.5, font: fontBold });
    page2.drawText('TANGGAL BAYAR', { x: xTgl + 6, y: p2TableY - 15, size: 7.5, font: fontBold });
    page2.drawText('TAHAP / TERMIN', { x: xTahap + 6, y: p2TableY - 15, size: 7.5, font: fontBold });
    page2.drawText('NOMINAL DIBAYAR', { x: xNom + 8, y: p2TableY - 15, size: 7.5, font: fontBold });
    page2.drawText('SISA TAGIHAN', { x: xSisa + 8, y: p2TableY - 15, size: 7.5, font: fontBold });
    page2.drawText('CATATAN', { x: xCatatan + 6, y: p2TableY - 15, size: 7.5, font: fontBold });

    // Vertical dividers in header
    [xTgl, xTahap, xNom, xSisa, xCatatan].forEach(divX => {
      page2.drawLine({
        start: { x: divX, y: p2TableY },
        end: { x: divX, y: p2TableY - p2HeaderH },
        thickness: 1.0,
        color: rgb(0, 0, 0),
      });
    });

    p2TableY -= p2HeaderH;
    // Adaptive row height so many rows fit comfortably on 1 page:
    const rowH = historyPayments.length > 12 ? 17 : (historyPayments.length > 6 ? 20 : 23);
    const rowFontSize = historyPayments.length > 12 ? 7 : 7.5;

    historyPayments.forEach((pItem: any, idx: number) => {
      page2.drawRectangle({
        x: margin,
        y: p2TableY - rowH,
        width: contentWidth,
        height: rowH,
        color: idx % 2 === 0 ? rgb(1, 1, 1) : rgb(250 / 255, 250 / 255, 250 / 255),
      });

      page2.drawLine({
        start: { x: margin, y: p2TableY - rowH },
        end: { x: margin + contentWidth, y: p2TableY - rowH },
        thickness: 0.8,
        color: rgb(0, 0, 0),
      });

      [xTgl, xTahap, xNom, xSisa, xCatatan].forEach(divX => {
        page2.drawLine({
          start: { x: divX, y: p2TableY },
          end: { x: divX, y: p2TableY - rowH },
          thickness: 0.8,
          color: rgb(0, 0, 0),
        });
      });

      // Stage Title (Hanya berisi pembayaran ke 1 atau DP, atau cicilan ke 2 dst)
      const isFirst = idx === 0;
      const isLunasRow = pItem.sisaSetelahBayar === 0;
      const rawKet = (pItem.keterangan || '').trim();
      let cleanTahap = '';
      if (isFirst) {
        cleanTahap = /dp|uang muka/i.test(rawKet) ? 'Pembayaran DP / Termin 1' : 'Pembayaran Ke-1 (DP)';
      } else {
        cleanTahap = isLunasRow ? `Cicilan Ke-${idx + 1} (Pelunasan)` : `Cicilan Ke-${idx + 1}`;
      }

      // Catatan (Bukti lampiran & info)
      let cleanCatatan = '';
      if (pItem.buktiPembayaran?.name) {
        cleanCatatan = `Bukti: ${pItem.buktiPembayaran.name}`;
      } else if (rawKet && !rawKet.toLowerCase().includes('cicilan') && !rawKet.toLowerCase().includes('termin') && !rawKet.toLowerCase().includes('dp')) {
        cleanCatatan = rawKet;
      } else {
        cleanCatatan = isLunasRow ? 'Pelunasan penuh terlampir' : 'Bukti transfer terlampir';
      }

      // Clip catatan string if exceeding column width
      let displayCatatan = cleanSingleLine(cleanCatatan);
      while (displayCatatan.length > 5 && fontRegular.widthOfTextAtSize(displayCatatan, rowFontSize - 0.5) > (cCatatanW - 12)) {
        displayCatatan = displayCatatan.slice(0, -4) + '...';
      }

      page2.drawText(String(idx + 1), { x: xNo + 8, y: p2TableY - (rowH * 0.65), size: rowFontSize, font: fontBold });
      page2.drawText(cleanSingleLine(formatDateIndonesian(pItem.tanggal)), { x: xTgl + 6, y: p2TableY - (rowH * 0.65), size: rowFontSize, font: fontRegular });
      page2.drawText(cleanSingleLine(cleanTahap), { x: xTahap + 6, y: p2TableY - (rowH * 0.65), size: rowFontSize, font: fontBold });
      
      const pNomTxt = `Rp ${formatRupiah(pItem.nominal)}`;
      const pNomW = fontMonoBold.widthOfTextAtSize(pNomTxt, rowFontSize + 0.5);
      page2.drawText(pNomTxt, { x: xNom + cNomW - pNomW - 6, y: p2TableY - (rowH * 0.65), size: rowFontSize + 0.5, font: fontMonoBold, color: rgb(6 / 255, 95 / 255, 70 / 255) });

      const pSisaTxt = `Rp ${formatRupiah(pItem.sisaSetelahBayar)}`;
      const pSisaW = fontMonoBold.widthOfTextAtSize(pSisaTxt, rowFontSize + 0.5);
      page2.drawText(pSisaTxt, { x: xSisa + cSisaW - pSisaW - 6, y: p2TableY - (rowH * 0.65), size: rowFontSize + 0.5, font: fontMonoBold, color: rgb(159 / 255, 18 / 255, 57 / 255) });

      page2.drawText(displayCatatan, { x: xCatatan + 6, y: p2TableY - (rowH * 0.65), size: rowFontSize - 0.5, font: fontRegular, color: rgb(80 / 255, 80 / 255, 80 / 255) });

      p2TableY -= rowH;
    });

    // Summary Total row in table
    const p2TotalRowH = 22;
    page2.drawRectangle({
      x: margin,
      y: p2TableY - p2TotalRowH,
      width: contentWidth,
      height: p2TotalRowH,
      color: rgb(245 / 255, 245 / 255, 244 / 255),
    });

    page2.drawLine({
      start: { x: margin, y: p2TableY - p2TotalRowH },
      end: { x: margin + contentWidth, y: p2TableY - p2TotalRowH },
      thickness: 1.5,
      color: rgb(0, 0, 0),
    });

    [xTgl, xTahap, xNom, xSisa, xCatatan].forEach(divX => {
      page2.drawLine({
        start: { x: divX, y: p2TableY },
        end: { x: divX, y: p2TableY - p2TotalRowH },
        thickness: 1.0,
        color: rgb(0, 0, 0),
      });
    });

    page2.drawText('TOTAL TERBAYAR AKUMULATIF', { x: xTgl + 6, y: p2TableY - 15, size: 7.5, font: fontBold });
    
    const p2GrandPaidTxt = `Rp ${formatRupiah(totalPaid)}`;
    const p2GrandPaidW = fontMonoBold.widthOfTextAtSize(p2GrandPaidTxt, 8.0);
    page2.drawText(p2GrandPaidTxt, { x: xNom + cNomW - p2GrandPaidW - 6, y: p2TableY - 15, size: 8.0, font: fontMonoBold, color: rgb(6 / 255, 95 / 255, 70 / 255) });

    const p2GrandSisaTxt = `Rp ${formatRupiah(remainingBalance)}`;
    const p2GrandSisaW = fontMonoBold.widthOfTextAtSize(p2GrandSisaTxt, 8.0);
    page2.drawText(p2GrandSisaTxt, { x: xSisa + cSisaW - p2GrandSisaW - 6, y: p2TableY - 15, size: 8.0, font: fontMonoBold, color: rgb(159 / 255, 18 / 255, 57 / 255) });

    const statNote = remainingBalance === 0 ? 'Lunas Sepenuhnya' : 'Sisa Menunggu Pelunasan';
    page2.drawText(statNote, { x: xCatatan + 6, y: p2TableY - 15, size: 7.0, font: fontBold, color: remainingBalance === 0 ? rgb(6 / 255, 95 / 255, 70 / 255) : rgb(159 / 255, 18 / 255, 57 / 255) });

    // Table outer border
    page2.drawRectangle({
      x: margin,
      y: p2TableY - p2TotalRowH,
      width: contentWidth,
      height: (cardY - 14) - (p2TableY - p2TotalRowH),
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.5,
    });

    p2TableY -= p2TotalRowH + 16;

    // Legal / Note Box
    page2.drawRectangle({
      x: margin,
      y: p2TableY - 26,
      width: contentWidth,
      height: 26,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.0,
      color: rgb(250 / 255, 250 / 255, 249 / 255),
    });
    page2.drawText('Catatan Validasi Kas: Rincian ini adalah rekaman resmi atas tahapan pembayaran transaksi bertahap.', {
      x: margin + 8,
      y: p2TableY - 11,
      size: 7.5,
      font: fontBold,
      color: rgb(30 / 255, 30 / 255, 30 / 255),
    });
    page2.drawText('Seluruh mutasi telah diverifikasi dan disahkan sesuai regulasi keuangan kas/bank perusahaan.', {
      x: margin + 8,
      y: p2TableY - 21,
      size: 7.0,
      font: fontRegular,
      color: rgb(70 / 255, 70 / 255, 70 / 255),
    });
  }

  return await pdfDoc.save();
}


export async function generateF2PdfBytes(
  submission: any,
  grandTotal: number,
  customSigners?: Array<{ title: string; name: string; role: string; enabled?: boolean }>,
  showApproved: boolean = false
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.27, 841.89]);
  
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);
  const fontMonoBold = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const pageWidth = 595.27;
  const margin = 40;
  const contentWidth = pageWidth - margin * 2; // 515.27 pt

  // ================= 1. HEADER BLOCK (LOGO + CODE + TANGGAL + QR CODE) =================
  const headerTopY = 805;

  // 1a. Draw Official Logo on Top Left (Dynamic per company)
  await drawCorporateHeader(pdfDoc, page, fontBold, fontRegular, margin, headerTopY, 240, submission);

  // 1b. Right Header: Voucher Code Box & Date (Barcode / QR removed for clean F2 appearance)
  const codeBoxW = 140;
  const codeBoxH = 24;
  const codeBoxX = margin + contentWidth - codeBoxW;
  const codeBoxY = headerTopY - 20;

  page.drawRectangle({
    x: codeBoxX,
    y: codeBoxY,
    width: codeBoxW,
    height: codeBoxH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.2,
    color: rgb(248 / 255, 250 / 255, 252 / 255),
  });

  const kodeText = cleanSingleLine(submission.kode || '-');
  const kodeW = fontMonoBold.widthOfTextAtSize(kodeText, 10);
  page.drawText(kodeText, {
    x: codeBoxX + (codeBoxW - kodeW) / 2,
    y: codeBoxY + 7,
    size: 10,
    font: fontMonoBold,
    color: rgb(0, 0, 0),
  });

  // Date under Code Box
  const tglText = `Tanggal : ${cleanSingleLine(formatDateIndonesian(submission.tanggal))}`;
  const tglW = fontRegular.widthOfTextAtSize(tglText, 8.5);
  page.drawText(tglText, {
    x: codeBoxX + codeBoxW - tglW,
    y: codeBoxY - 14,
    size: 8.5,
    font: fontRegular,
    color: rgb(0, 0, 0),
  });

  // ================= 2. DOCUMENT TITLE BLOCK =================
  const titleBoxY = 726;
  const titleBoxH = 26;

  page.drawRectangle({
    x: margin,
    y: titleBoxY,
    width: contentWidth,
    height: titleBoxH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 2.0,
    color: rgb(217 / 255, 217 / 255, 217 / 255), // #D9D9D9 matching App UI
  });

  const titleText = 'FORMULIR PENGAJUAN DANA';
  const titleW = fontBold.widthOfTextAtSize(titleText, 11);
  page.drawText(titleText, {
    x: margin + (contentWidth - titleW) / 2,
    y: titleBoxY + 8,
    size: 11,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  // ================= 3. METADATA FIELDS BOX =================
  const metaBoxY = 648;
  const metaBoxH = 68;
  page.drawRectangle({
    x: margin,
    y: metaBoxY,
    width: contentWidth,
    height: metaBoxH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.2,
    color: rgb(1, 1, 1),
  });

  let metaY = metaBoxY + metaBoxH - 16;
  const metaLabelX = margin + 14;
  const metaColonX = margin + 140;
  const metaValX = margin + 152;
  const metaLineH = 14.5;

  // Lokasi
  page.drawText('Lokasi', { x: metaLabelX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(':', { x: metaColonX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(cleanSingleLine(submission.lokasi || 'Jakarta'), { x: metaValX, y: metaY, size: 9.0, font: fontRegular });
  metaY -= metaLineH;

  // Tanggal
  page.drawText('Tanggal', { x: metaLabelX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(':', { x: metaColonX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(cleanSingleLine(formatDateIndonesian(submission.tanggal)), { x: metaValX, y: metaY, size: 9.0, font: fontRegular });
  metaY -= metaLineH;

  // Jenis Pengajuan
  page.drawText('Jenis Pengajuan', { x: metaLabelX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(':', { x: metaColonX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(cleanSingleLine(submission.jenisPengajuan || '-'), { x: metaValX, y: metaY, size: 9.0, font: fontRegular });
  metaY -= metaLineH;

  // Kode
  page.drawText('Kode', { x: metaLabelX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(':', { x: metaColonX, y: metaY, size: 9.0, font: fontBold });
  page.drawText(cleanSingleLine(submission.kode || '-'), { x: metaValX, y: metaY, size: 9.0, font: fontMonoBold });

  // ================= 4. TABLE ITEMS (5 COLUMNS) =================
  // Column widths matching PrintDocument.tsx proportions (5%, 41%, 8%, 24%, 22%):
  const colWNo = 26;
  const colWDesc = 211;
  const colWVol = 41;
  const colWTotal = 124;
  const colWKet = contentWidth - (colWNo + colWDesc + colWVol + colWTotal); // 113.27pt

  const colX0 = margin;
  const colX1 = colX0 + colWNo;
  const colX2 = colX1 + colWDesc;
  const colX3 = colX2 + colWVol;
  const colX4 = colX3 + colWTotal;

  const tableTopY = metaBoxY - 12;
  const tableHeaderH = 24;

  // Table header background (shaded #D9D9D9/30 -> rgb(238, 238, 238))
  page.drawRectangle({
    x: margin,
    y: tableTopY - tableHeaderH,
    width: contentWidth,
    height: tableHeaderH,
    color: rgb(238 / 255, 238 / 255, 238 / 255),
    borderColor: rgb(0, 0, 0),
    borderWidth: 2.0,
  });

  // Vertical dividers in header
  page.drawLine({ start: { x: colX1, y: tableTopY }, end: { x: colX1, y: tableTopY - tableHeaderH }, thickness: 1.2, color: rgb(0, 0, 0) });
  page.drawLine({ start: { x: colX2, y: tableTopY }, end: { x: colX2, y: tableTopY - tableHeaderH }, thickness: 1.2, color: rgb(0, 0, 0) });
  page.drawLine({ start: { x: colX3, y: tableTopY }, end: { x: colX3, y: tableTopY - tableHeaderH }, thickness: 1.2, color: rgb(0, 0, 0) });
  page.drawLine({ start: { x: colX4, y: tableTopY }, end: { x: colX4, y: tableTopY - tableHeaderH }, thickness: 1.2, color: rgb(0, 0, 0) });

  // Header Titles
  const noHdrTxt = 'NO';
  const noHdrW = fontBold.widthOfTextAtSize(noHdrTxt, 8.5);
  page.drawText(noHdrTxt, { x: colX0 + (colWNo - noHdrW) / 2, y: tableTopY - 16, size: 8.5, font: fontBold });

  page.drawText('ITEM DETIL (INVOICE / DESKRIPSI)', { x: colX1 + 8, y: tableTopY - 16, size: 8.0, font: fontBold });

  const volHdrTxt = 'VOL';
  const volHdrW = fontBold.widthOfTextAtSize(volHdrTxt, 8.5);
  page.drawText(volHdrTxt, { x: colX2 + (colWVol - volHdrW) / 2, y: tableTopY - 16, size: 8.5, font: fontBold });

  const totHdrTxt = 'TOTAL (RP)';
  const totHdrW = fontBold.widthOfTextAtSize(totHdrTxt, 8.0);
  page.drawText(totHdrTxt, { x: colX3 + (colWTotal - totHdrW) / 2, y: tableTopY - 16, size: 8.0, font: fontBold });

  page.drawText('KETERANGAN', { x: colX4 + 8, y: tableTopY - 16, size: 8.0, font: fontBold });

  // Rows Calculation & Dynamic Scaling
  let curTableY = tableTopY - tableHeaderH;
  const items = submission.items || [];
  const maxTableContentHeight = 270;

  const rawRows = items.map((it: any) => {
    const displayTitle = formatDisplayItemTitle(cleanSingleLine(it.item || '-'));
    const descWrapped = wrapText(displayTitle, colWDesc - 16, fontBold, 8.0);
    const ketWrapped = wrapText(cleanSingleLine(it.keterangan || '-'), colWKet - 16, fontRegular, 7.5);
    const linesNeeded = Math.max(descWrapped.length, ketWrapped.length, 1);
    const minH = items.length <= 3 ? 34 : items.length <= 6 ? 24 : 18;
    const rawH = Math.max(minH, linesNeeded * 11 + 10);
    return { descWrapped, ketWrapped, rawH, it };
  });

  const totalRawH = rawRows.reduce((sum: number, r: any) => sum + r.rawH, 0);
  const scale = totalRawH > maxTableContentHeight
    ? Math.max(0.52, maxTableContentHeight / totalRawH)
    : 1.0;
  const fontSize = Math.max(6.5, 8.0 * scale);
  const lineSpacing = Math.max(7.8, 11 * scale);

  for (let i = 0; i < rawRows.length; i++) {
    const { descWrapped, ketWrapped, rawH, it } = rawRows[i];
    const rowH = Math.max(16, rawH * scale);

    // Row Background (white)
    page.drawRectangle({
      x: margin,
      y: curTableY - rowH,
      width: contentWidth,
      height: rowH,
      color: rgb(1, 1, 1),
    });

    // Horizontal Row Border
    page.drawLine({
      start: { x: margin, y: curTableY - rowH },
      end: { x: margin + contentWidth, y: curTableY - rowH },
      thickness: 1.0,
      color: rgb(0, 0, 0),
    });

    // Vertical Column Dividers
    page.drawLine({ start: { x: colX1, y: curTableY }, end: { x: colX1, y: curTableY - rowH }, thickness: 1.0, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: colX2, y: curTableY }, end: { x: colX2, y: curTableY - rowH }, thickness: 1.0, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: colX3, y: curTableY }, end: { x: colX3, y: curTableY - rowH }, thickness: 1.0, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: colX4, y: curTableY }, end: { x: colX4, y: curTableY - rowH }, thickness: 1.0, color: rgb(0, 0, 0) });

    const textOffsetY = scale < 0.75 ? 10 : (items.length <= 3 ? 17 : 13);

    // Col 1: NO
    const noTxt = String(i + 1);
    const noW = fontMono.widthOfTextAtSize(noTxt, fontSize);
    page.drawText(noTxt, {
      x: colX0 + (colWNo - noW) / 2,
      y: curTableY - textOffsetY,
      size: fontSize,
      font: fontMono,
      color: rgb(0, 0, 0),
    });

    // Col 2: Item Description
    for (let l = 0; l < descWrapped.length; l++) {
      page.drawText(descWrapped[l], {
        x: colX1 + 8,
        y: curTableY - textOffsetY - l * lineSpacing,
        size: fontSize,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
    }

    // Col 3: Volume
    const volTxt = cleanSingleLine(it.jumlahVolume || '-');
    const volW = fontRegular.widthOfTextAtSize(volTxt, fontSize);
    page.drawText(volTxt, {
      x: colX2 + (colWVol - volW) / 2,
      y: curTableY - textOffsetY,
      size: fontSize,
      font: fontRegular,
      color: rgb(0, 0, 0),
    });

    // Col 4: Total (Rp)
    const valTxt = formatRupiah(it.total || 0);
    const valW = fontMonoBold.widthOfTextAtSize(valTxt, fontSize);
    page.drawText(valTxt, {
      x: colX4 - valW - 8,
      y: curTableY - textOffsetY,
      size: fontSize,
      font: fontMonoBold,
      color: rgb(0, 0, 0),
    });

    // Col 5: Keterangan
    for (let k = 0; k < ketWrapped.length; k++) {
      page.drawText(ketWrapped[k], {
        x: colX4 + 8,
        y: curTableY - textOffsetY - k * lineSpacing,
        size: Math.max(5.8, fontSize * 0.92),
        font: fontOblique,
        color: rgb(75 / 255, 85 / 255, 99 / 255),
      });
    }

    curTableY -= rowH;
  }

  // Total Row
  const totalRowH = 24;
  // Cols 1-3 background
  page.drawRectangle({
    x: margin,
    y: curTableY - totalRowH,
    width: colX3 - margin,
    height: totalRowH,
    color: rgb(245 / 255, 245 / 255, 244 / 255),
  });
  // Col 4 background (total highlight)
  page.drawRectangle({
    x: colX3,
    y: curTableY - totalRowH,
    width: colWTotal,
    height: totalRowH,
    color: rgb(254 / 255, 243 / 255, 199 / 255), // warm amber-50 tint
  });
  // Col 5 background
  page.drawRectangle({
    x: colX4,
    y: curTableY - totalRowH,
    width: colWKet,
    height: totalRowH,
    color: rgb(245 / 255, 245 / 255, 244 / 255),
  });

  // Top & bottom line of Total Row
  page.drawLine({ start: { x: margin, y: curTableY }, end: { x: margin + contentWidth, y: curTableY }, thickness: 2.0, color: rgb(0, 0, 0) });
  page.drawLine({ start: { x: margin, y: curTableY - totalRowH }, end: { x: margin + contentWidth, y: curTableY - totalRowH }, thickness: 2.0, color: rgb(0, 0, 0) });

  // Dividers in Total Row
  page.drawLine({ start: { x: colX3, y: curTableY }, end: { x: colX3, y: curTableY - totalRowH }, thickness: 1.5, color: rgb(0, 0, 0) });
  page.drawLine({ start: { x: colX4, y: curTableY }, end: { x: colX4, y: curTableY - totalRowH }, thickness: 1.5, color: rgb(0, 0, 0) });

  // Total Label
  const totLabel = 'TOTAL PENYERAHAN';
  const totLabelW = fontBold.widthOfTextAtSize(totLabel, 8.5);
  page.drawText(totLabel, {
    x: margin + (colX3 - margin - totLabelW) / 2,
    y: curTableY - 16,
    size: 8.5,
    font: fontBold,
    color: rgb(0, 0, 0),
  });

  // Total Amount
  const grandTotTxt = formatRupiah(grandTotal);
  const grandTotW = fontMonoBold.widthOfTextAtSize(grandTotTxt, 9.5);
  page.drawText(grandTotTxt, {
    x: colX4 - grandTotW - 8,
    y: curTableY - 16,
    size: 9.5,
    font: fontMonoBold,
    color: rgb(0, 0, 0),
  });

  // Full Crisp Outer Border Rectangle
  const fullTableH = tableTopY - (curTableY - totalRowH);
  page.drawRectangle({
    x: margin,
    y: curTableY - totalRowH,
    width: contentWidth,
    height: fullTableH,
    borderColor: rgb(0, 0, 0),
    borderWidth: 2.0,
  });

  curTableY -= totalRowH;

  // ================= 5. SIGNATURES BLOCK (PER-COMPANY ISOLATED, MATCHING F2SignaturesBlock) =================
  const f2Signers = resolveF2SignersForSubmission(submission, {
    customSigners: customSigners as any,
  });
  const f2SigStyle = resolveSignatureStyleForSubmission(submission);
  const f2ApprovedMode = resolveF2ApprovedByForSubmission(submission);

  const isSigner1Active = f2Signers[0] ? f2Signers[0].enabled !== false : true;
  const isSigner2Active = f2Signers[1] ? f2Signers[1].enabled !== false : false;

  const primarySigner = isSigner1Active ? f2Signers[0] : (isSigner2Active ? f2Signers[1] : f2Signers[0]);
  const s1Title = cleanSingleLine(primarySigner?.title || 'Diajukan').toUpperCase();
  const s1Name = cleanSingleLine(primarySigner?.name || '').toUpperCase();
  const s1Role = cleanSingleLine(primarySigner?.role || '').toUpperCase();

  const s2Title = cleanSingleLine(f2Signers[1]?.title || 'Diverifikasi').toUpperCase();
  const s2Name = cleanSingleLine(f2Signers[1]?.name || '').toUpperCase();
  const s2Role = cleanSingleLine(f2Signers[1]?.role || '').toUpperCase();

  const sigTopY = curTableY - (scale < 0.75 ? 12 : 18);
  const sigTableW = Math.min(380, contentWidth - 40);
  const sigTableX = margin + (contentWidth - sigTableW) / 2;
  const sigHdrH = 20;
  const sigSpaceH = 46;
  const sigFooterH = 34;
  const sigTotalH = sigHdrH + sigSpaceH + sigFooterH;

  const effectiveShowApproved = showApproved || f2ApprovedMode !== 'none';
  const isDualSigners = effectiveShowApproved && f2ApprovedMode !== 'none' && isSigner1Active && isSigner2Active;

  if (!isSigner1Active && !isSigner2Active) {
    // No signers active
    curTableY = sigTopY - 12;
  } else if (!isDualSigners) {
    // 1 Signer Centered
    const singleW = 200;
    const singleX = margin + (contentWidth - singleW) / 2;

    if (f2SigStyle === 'table') {
      // Outer table border
      page.drawRectangle({
        x: singleX,
        y: sigTopY - sigTotalH,
        width: singleW,
        height: sigTotalH,
        borderColor: rgb(0, 0, 0),
        borderWidth: 1.5,
        color: rgb(1, 1, 1),
      });

      // Header divider
    page.drawLine({
      start: { x: singleX, y: sigTopY - sigHdrH },
      end: { x: singleX + singleW, y: sigTopY - sigHdrH },
      thickness: 1.2,
      color: rgb(0, 0, 0),
    });

    // Space divider
    page.drawLine({
      start: { x: singleX, y: sigTopY - sigHdrH - sigSpaceH },
      end: { x: singleX + singleW, y: sigTopY - sigHdrH - sigSpaceH },
      thickness: 1.0,
      color: rgb(0, 0, 0),
    });
    }

    // Title
    const titleW = fontBold.widthOfTextAtSize(s1Title, 8.5);
    page.drawText(s1Title, {
      x: singleX + (singleW - titleW) / 2,
      y: sigTopY - 14,
      size: 8.5,
      font: fontBold,
    });

    // Name
    const nameW = fontBold.widthOfTextAtSize(s1Name, 9.0);
    page.drawText(s1Name, {
      x: singleX + (singleW - nameW) / 2,
      y: sigTopY - sigHdrH - sigSpaceH - 12,
      size: 9.0,
      font: fontBold,
    });

    // Thin underline
    page.drawLine({
      start: { x: singleX + 25, y: sigTopY - sigHdrH - sigSpaceH - 15 },
      end: { x: singleX + singleW - 25, y: sigTopY - sigHdrH - sigSpaceH - 15 },
      thickness: 0.8,
      color: rgb(0, 0, 0),
    });

    // Role
    const roleW = fontRegular.widthOfTextAtSize(s1Role, 7.5);
    page.drawText(s1Role, {
      x: singleX + (singleW - roleW) / 2,
      y: sigTopY - sigHdrH - sigSpaceH - 25,
      size: 7.5,
      font: fontRegular,
    });

    curTableY = sigTopY - sigTotalH - 12;
  } else {
    // 2 Signers Table or Line
    const colHalfW = sigTableW / 2;

    if (f2SigStyle === 'table') {
      // Outer table border
      page.drawRectangle({
        x: sigTableX,
        y: sigTopY - sigTotalH,
        width: sigTableW,
        height: sigTotalH,
        borderColor: rgb(0, 0, 0),
        borderWidth: 1.5,
        color: rgb(1, 1, 1),
      });

      // Vertical center divider
      page.drawLine({
        start: { x: sigTableX + colHalfW, y: sigTopY },
        end: { x: sigTableX + colHalfW, y: sigTopY - sigTotalH },
        thickness: 1.2,
        color: rgb(0, 0, 0),
      });

      // Header horizontal line
      page.drawLine({
        start: { x: sigTableX, y: sigTopY - sigHdrH },
        end: { x: sigTableX + sigTableW, y: sigTopY - sigHdrH },
        thickness: 1.2,
        color: rgb(0, 0, 0),
      });

      // Space horizontal line
      page.drawLine({
        start: { x: sigTableX, y: sigTopY - sigHdrH - sigSpaceH },
        end: { x: sigTableX + sigTableW, y: sigTopY - sigHdrH - sigSpaceH },
        thickness: 1.0,
        color: rgb(0, 0, 0),
      });
    }

    // --- Signer 1 (Left Col) ---
    const t1W = fontBold.widthOfTextAtSize(s1Title, 8.5);
    page.drawText(s1Title, {
      x: sigTableX + (colHalfW - t1W) / 2,
      y: sigTopY - 14,
      size: 8.5,
      font: fontBold,
    });

    const n1W = fontBold.widthOfTextAtSize(s1Name, 9.0);
    page.drawText(s1Name, {
      x: sigTableX + (colHalfW - n1W) / 2,
      y: sigTopY - sigHdrH - sigSpaceH - 12,
      size: 9.0,
      font: fontBold,
    });

    page.drawLine({
      start: { x: sigTableX + 25, y: sigTopY - sigHdrH - sigSpaceH - 15 },
      end: { x: sigTableX + colHalfW - 25, y: sigTopY - sigHdrH - sigSpaceH - 15 },
      thickness: 0.8,
      color: rgb(0, 0, 0),
    });

    const r1W = fontRegular.widthOfTextAtSize(s1Role, 7.5);
    page.drawText(s1Role, {
      x: sigTableX + (colHalfW - r1W) / 2,
      y: sigTopY - sigHdrH - sigSpaceH - 25,
      size: 7.5,
      font: fontRegular,
    });

    // --- Signer 2 (Right Col) ---
    const t2W = fontBold.widthOfTextAtSize(s2Title, 8.5);
    page.drawText(s2Title, {
      x: sigTableX + colHalfW + (colHalfW - t2W) / 2,
      y: sigTopY - 14,
      size: 8.5,
      font: fontBold,
    });

    const n2W = fontBold.widthOfTextAtSize(s2Name, 9.0);
    page.drawText(s2Name, {
      x: sigTableX + colHalfW + (colHalfW - n2W) / 2,
      y: sigTopY - sigHdrH - sigSpaceH - 12,
      size: 9.0,
      font: fontBold,
    });

    page.drawLine({
      start: { x: sigTableX + colHalfW + 25, y: sigTopY - sigHdrH - sigSpaceH - 15 },
      end: { x: sigTableX + sigTableW - 25, y: sigTopY - sigHdrH - sigSpaceH - 15 },
      thickness: 0.8,
      color: rgb(0, 0, 0),
    });

    const r2W = fontRegular.widthOfTextAtSize(s2Role, 7.5);
    page.drawText(s2Role, {
      x: sigTableX + colHalfW + (colHalfW - r2W) / 2,
      y: sigTopY - sigHdrH - sigSpaceH - 25,
      size: 7.5,
      font: fontRegular,
    });

    curTableY = sigTopY - sigTotalH - 12;
  }

  // ================= 6. NOTES BLOCK =================
  if (submission.notes && submission.notes.trim() !== '') {
    const noteTopY = curTableY;
    page.drawText('NOTE :', {
      x: margin,
      y: noteTopY,
      size: 8.0,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    const noteBoxY = noteTopY - 26;
    page.drawRectangle({
      x: margin,
      y: noteBoxY,
      width: contentWidth,
      height: 22,
      borderColor: rgb(0, 0, 0),
      borderWidth: 1.0,
      color: rgb(250 / 255, 250 / 255, 249 / 255),
    });

    page.drawText(cleanSingleLine(submission.notes), {
      x: margin + 8,
      y: noteBoxY + 6,
      size: 7.5,
      font: fontRegular,
      color: rgb(40 / 255, 40 / 255, 40 / 255),
    });
  }

  return await pdfDoc.save();
}

export function formatRupiah(value: number | string): string {
  const num = typeof value === 'number' ? value : parseFloat(String(value).replace(/[^0-9.-]+/g, ''));
  if (isNaN(num)) return '0';
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(num);
}

export function formatCurrency(value: number | string): string {
  return `Rp ${formatRupiah(value)}`;
}

export interface VolumeAnalysisResult {
  type: 'qty' | 'price' | 'volume' | 'custom' | 'empty';
  badgeLabel: string;
  formattedText: string;
  rawValue: string;
}

/**
 * Intelligent detector for "Jumlah / Volume" input:
 * - 2 digits or < 100 / explicit piece units -> Type: 'qty' (Pcs / Quantity)
 * - Thousands (>= 1000, dots, Rp) -> Type: 'price' (Satuan Harga / Tarif)
 * - Volume / liquid keywords (liter, ltr, ml, m3, galon, drum, etc.) -> Type: 'volume'
 * - Custom units (1 Bulan, 1 Paket, 1 Lot, etc.) -> Type: 'custom'
 */
export function analyzeVolumeInput(val: string | null | undefined): VolumeAnalysisResult {
  if (!val || !val.trim()) {
    return { type: 'empty', badgeLabel: 'Jumlah / Vol', formattedText: '-', rawValue: '' };
  }
  const clean = val.trim();

  // 1. Check Volume / Liquid / Mass keywords (Liter, Ltr, ML, M3, Kubik, Galon, Drum, Kl, etc.)
  const isVolumeUnit = /(?:^|\s|\d)(?:liter|ltr|lt\b|l\b|ml\b|mili(?:liter)?|cc\b|m3\b|m³\b|kubik|cbm|galon|gallon|drum|tangki|jerigen|jeriken|kl\b|kiloliter|ton\b|kg\b|kilo(?:gram)?|gram|gr\b)(?:$|\s|\b)/i.test(clean);
  if (isVolumeUnit) {
    return {
      type: 'volume',
      badgeLabel: 'Volume',
      formattedText: clean,
      rawValue: clean
    };
  }

  // 2. Check if Currency / Nominal in thousands, has Rp/IDR, or large number >= 1000
  const hasCurrencySymbol = /^(rp\.?|idr)\s*/i.test(clean);
  const hasThousandDots = /^\d{1,3}(\.\d{3})+(\,\d+)?$/.test(clean);
  const hasThousandCommas = /^\d{1,3}(\,\d{3})+(\.\d+)?$/.test(clean);
  const hasKOrRbSuffix = /^\d+(\.\d+)?\s*(k|rb|ribu|jt|juta)$/i.test(clean);
  const isPureNumber = /^\d+$/.test(clean);
  const numericVal = isPureNumber ? Number(clean) : NaN;
  const isThousandsOrHigher = !isNaN(numericVal) && numericVal >= 1000;

  if (hasCurrencySymbol || hasThousandDots || hasThousandCommas || hasKOrRbSuffix || isThousandsOrHigher) {
    let num = NaN;
    if (hasKOrRbSuffix) {
      const match = clean.match(/^(\d+(?:\.\d+)?)\s*(k|rb|ribu|jt|juta)$/i);
      if (match) {
        const base = parseFloat(match[1]);
        const unit = match[2].toLowerCase();
        if (unit === 'k' || unit === 'rb' || unit === 'ribu') num = base * 1000;
        else if (unit === 'jt' || unit === 'juta') num = base * 1000000;
      }
    } else {
      const digitsOnly = clean.replace(/[^0-9]/g, '');
      num = Number(digitsOnly);
    }

    const formatted = !isNaN(num) && num > 0 ? `Rp ${num.toLocaleString('id-ID')}` : clean;
    return {
      type: 'price',
      badgeLabel: 'Satuan Harga',
      formattedText: formatted,
      rawValue: clean
    };
  }

  // 3. Explicit quantity unit suffix (pcs, box, unit, lembar, buah, etc.)
  const isExplicitQty = /^\d+\s*(pcs|pc|bh|biji|buah|unit|box|set|roll|lembar|lbr|btg|btl|botol|pack|pak|zak|dus|bt|sak|qty|quantity|pax|org|orang)$/i.test(clean);
  if (isExplicitQty) {
    return {
      type: 'qty',
      badgeLabel: 'Pcs / Qty',
      formattedText: clean,
      rawValue: clean
    };
  }

  // 4. Pure integer number < 100 (1 or 2 digits) or < 1000 -> Auto-format as Pcs
  if (isPureNumber) {
    return {
      type: 'qty',
      badgeLabel: 'Pcs / Qty',
      formattedText: `${clean} Pcs`,
      rawValue: clean
    };
  }

  // 5. Custom text / unit (e.g. 1 Bulan, 1 Paket, 1 Lot, 1 Ls, etc.)
  return {
    type: 'custom',
    badgeLabel: clean,
    formattedText: clean,
    rawValue: clean
  };
}

const INDONESIAN_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export function formatDateIndonesian(dateString: string): string {
  if (!dateString) return '';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;

  const day = date.getDate().toString().padStart(2, '0');
  const month = INDONESIAN_MONTHS[date.getMonth()];
  const year = date.getFullYear();

  return `${day} ${month} ${year}`;
}

export function numberToTerbilang(angka: number): string {
  const nominal = Math.floor(Math.abs(angka));
  if (nominal === 0) return 'Nol Rupiah';
  
  const prefix = angka < 0 ? 'Minus ' : '';
  const hasil = terbilangHelper(nominal).replace(/\s+/g, ' ').trim();
  return hasil ? prefix + hasil + ' Rupiah' : 'Nol Rupiah';
}

function terbilangHelper(nominal: number): string {
  const huruf = [
    '', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 
    'Enam', 'Tujuh', 'Delapan', 'Sembilan', 'Sepuluh', 'Sebelas'
  ];
  
  if (nominal < 12) {
    return ' ' + huruf[nominal];
  } else if (nominal < 20) {
    return terbilangHelper(nominal - 10) + ' Belas';
  } else if (nominal < 100) {
    return terbilangHelper(Math.floor(nominal / 10)) + ' Puluh' + terbilangHelper(nominal % 10);
  } else if (nominal < 200) {
    return ' Seratus' + terbilangHelper(nominal - 100);
  } else if (nominal < 1000) {
    return terbilangHelper(Math.floor(nominal / 100)) + ' Ratus' + terbilangHelper(nominal % 100);
  } else if (nominal < 2000) {
    return ' Seribu' + terbilangHelper(nominal - 1000);
  } else if (nominal < 1000000) {
    return terbilangHelper(Math.floor(nominal / 1000)) + ' Ribu' + terbilangHelper(nominal % 1000);
  } else if (nominal < 1000000000) {
    return terbilangHelper(Math.floor(nominal / 1000000)) + ' Juta' + terbilangHelper(nominal % 1000000);
  } else if (nominal < 1000000000000) {
    return terbilangHelper(Math.floor(nominal / 1000000000)) + ' Milyar' + terbilangHelper(nominal % 1000000000);
  } else if (nominal < 1000000000000000) {
    return terbilangHelper(Math.floor(nominal / 1000000000000)) + ' Triliun' + terbilangHelper(nominal % 1000000000000);
  }
  return '';
}

export async function compressImage(
  imageBytes: Uint8Array,
  mimeType: string,
  maxWidthOrHeight: number = 1000,
  quality: number = 0.70
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  // If it's not a common web image, return unchanged
  if (!mimeType.startsWith('image/') || mimeType.includes('gif')) {
    return { bytes: imageBytes, mimeType };
  }

  return new Promise((resolve) => {
    try {
      const blob = new Blob([imageBytes], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      
      img.onload = () => {
        URL.revokeObjectURL(url);
        
        // Calculate new dimensions preserving aspect ratio
        let width = img.width;
        let height = img.height;
        
        if (width > maxWidthOrHeight || height > maxWidthOrHeight) {
          if (width > height) {
            height = Math.round((height * maxWidthOrHeight) / width);
            width = maxWidthOrHeight;
          } else {
            width = Math.round((width * maxWidthOrHeight) / height);
            height = maxWidthOrHeight;
          }
        }
        
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        
        if (!ctx) {
          console.warn('Could not get 2D context for canvas compression');
          resolve({ bytes: imageBytes, mimeType });
          return;
        }
        
        // Fill white background (useful for transparent PNG conversion to JPG)
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        
        // Draw image
        ctx.drawImage(img, 0, 0, width, height);
        
        // Convert to highly compact JPEG format
        const outputMime = 'image/jpeg';
        const dataUrl = canvas.toDataURL(outputMime, quality);
        const base64Str = dataUrl.split(',')[1];
        const binaryStr = window.atob(base64Str);
        const outBytes = new Uint8Array(binaryStr.length);
        
        for (let i = 0; i < binaryStr.length; i++) {
          outBytes[i] = binaryStr.charCodeAt(i);
        }
        
        console.log(`[Image Compression] Standardised & compressed image: ${(imageBytes.length / 1024).toFixed(1)} KB -> ${(outBytes.length / 1024).toFixed(1)} KB`);
        resolve({ bytes: outBytes, mimeType: outputMime });
      };
      
      img.onerror = (err) => {
        console.warn('Failed to load image for compression fallback:', err);
        URL.revokeObjectURL(url);
        resolve({ bytes: imageBytes, mimeType });
      };
      
      img.src = url;
    } catch (e) {
      console.warn('Error during image compress execution:', e);
      resolve({ bytes: imageBytes, mimeType });
    }
  });
}

export async function convertImageToPdf(imageBytes: Uint8Array, mimeType: string): Promise<Uint8Array> {
  // Perform automatic compression and standardization
  let processedBytes = imageBytes;
  let processedMime = mimeType;
  try {
    const compressed = await compressImage(imageBytes, mimeType, 1200, 0.7);
    processedBytes = compressed.bytes;
    processedMime = compressed.mimeType;
  } catch (err) {
    console.warn('Failed image compression step inside pdf converter:', err);
  }

  const pdfDoc = await PDFDocument.create();
  let image;
  try {
    if (processedMime === 'image/png' || processedMime.includes('png')) {
      image = await pdfDoc.embedPng(processedBytes);
    } else {
      image = await pdfDoc.embedJpg(processedBytes);
    }
  } catch (err) {
    console.warn('Failed to embed image in PDF directly, attempting to embed as JPEG anyway:', err);
    try {
      image = await pdfDoc.embedJpg(processedBytes);
    } catch (e2) {
      throw new Error('Format gambar tidak didukung atau rusak.');
    }
  }

  // Get image dimensions
  const dims = image.scale(1);
  
  // Standard A4 dimensions in points: 595.27 x 841.89
  const a4Width = 595.27;
  const a4Height = 841.89;
  
  // Create page with A4 dimensions
  const page = pdfDoc.addPage([a4Width, a4Height]);
  
  // Calculate scaling factor to fit image on page with some margins (e.g. 20pt)
  const margin = 20;
  const maxWidth = a4Width - (margin * 2);
  const maxHeight = a4Height - (margin * 2);
  
  let scale = 1;
  if (dims.width > maxWidth || dims.height > maxHeight) {
    const scaleX = maxWidth / dims.width;
    const scaleY = maxHeight / dims.height;
    scale = Math.min(scaleX, scaleY);
  }
  
  const width = dims.width * scale;
  const height = dims.height * scale;
  
  // Center image on the page
  const x = (a4Width - width) / 2;
  const y = (a4Height - height) / 2;
  
  page.drawImage(image, {
    x,
    y,
    width,
    height,
  });
  
  return await pdfDoc.save();
}

export async function mergeFilesToSinglePdf(
  files: (File | { name: string; bytes?: Uint8Array; base64?: string; type?: string })[],
  customFileName?: string
): Promise<{ bytes: Uint8Array; name: string; mime: string }> {
  if (!files || files.length === 0) {
    throw new Error('Tidak ada berkas yang dipilih.');
  }

  const helperGetBytes = async (item: File | { name: string; bytes?: Uint8Array; base64?: string; type?: string }): Promise<{ bytes: Uint8Array; name: string; mime: string }> => {
    let name = item.name || 'file';
    let mime = (item as any).type || '';
    let bytes: Uint8Array;

    if (item instanceof File) {
      bytes = new Uint8Array(await item.arrayBuffer());
      mime = item.type || '';
    } else if (item.bytes) {
      bytes = item.bytes;
    } else if (item.base64) {
      const base64Data = item.base64.includes(',') ? item.base64.split(',')[1] : item.base64;
      const binaryStr = window.atob(base64Data);
      bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      if (item.base64.startsWith('data:')) {
        mime = item.base64.split(';')[0].split(':')[1] || mime;
      }
    } else {
      throw new Error(`Data berkas ${name} tidak valid.`);
    }

    if (!mime) {
      const lower = name.toLowerCase();
      if (lower.endsWith('.pdf')) mime = 'application/pdf';
      else if (lower.endsWith('.png')) mime = 'image/png';
      else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) mime = 'image/jpeg';
      else if (lower.endsWith('.webp')) mime = 'image/webp';
    }

    return { bytes, name, mime };
  };

  const cleanOutputName = (name: string): string => {
    const raw = (name || 'BuktiPembayaran_Gabungan').trim();
    return raw.toLowerCase().endsWith('.pdf') ? raw : `${raw}.pdf`;
  };

  // If single file, convert to PDF if image or return PDF bytes
  if (files.length === 1) {
    const { bytes, name, mime } = await helperGetBytes(files[0]);
    const outName = customFileName ? cleanOutputName(customFileName) : cleanOutputName(name.replace(/\.[^/.]+$/, ''));
    if (mime.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(name)) {
      const pdfBytes = await convertImageToPdf(bytes, mime);
      return { bytes: pdfBytes, name: outName, mime: 'application/pdf' };
    }
    // If it's already a PDF, return it as application/pdf
    return { bytes, name: outName, mime: 'application/pdf' };
  }

  // Multiple files -> merge all into a single unified PDF
  const mergedPdf = await PDFDocument.create();
  let addedPagesCount = 0;

  for (const file of files) {
    try {
      const { bytes, name, mime } = await helperGetBytes(file);
      if (mime.includes('pdf') || name.toLowerCase().endsWith('.pdf')) {
        try {
          const srcPdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
          const pageIndices = srcPdf.getPageIndices();
          if (pageIndices.length > 0) {
            const copiedPages = await mergedPdf.copyPages(srcPdf, pageIndices);
            copiedPages.forEach((page) => {
              mergedPdf.addPage(page);
              addedPagesCount++;
            });
          }
        } catch (pdfErr) {
          console.warn(`[Merge PDF] Gagal membaca halaman PDF ${name}:`, pdfErr);
        }
      } else if (mime.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(name)) {
        try {
          const pdfBytesFromImg = await convertImageToPdf(bytes, mime || 'image/jpeg');
          const srcPdf = await PDFDocument.load(pdfBytesFromImg);
          const copiedPages = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
          copiedPages.forEach((page) => {
            mergedPdf.addPage(page);
            addedPagesCount++;
          });
        } catch (imgErr) {
          console.warn(`[Merge PDF] Gagal mengonversi gambar ${name} ke PDF:`, imgErr);
        }
      }
    } catch (itemErr) {
      console.warn('[Merge PDF] Gagal memproses berkas:', itemErr);
    }
  }

  if (addedPagesCount === 0) {
    // If no pages were added (e.g. invalid formats), create a blank page with error notice
    const page = mergedPdf.addPage([595.27, 841.89]);
    console.warn('[Merge PDF] Tidak ada halaman yang berhasil digabungkan, membuat dokumen fallback.');
  }

  const finalPdfBytes = await mergedPdf.save();
  const outName = customFileName ? cleanOutputName(customFileName) : cleanOutputName(`BuktiPembayaran_Gabungan_${Date.now()}`);

  return {
    bytes: finalPdfBytes,
    name: outName,
    mime: 'application/pdf',
  };
}

/**
 * Unified helper to check if a submission is Petty Cash across ALL menus & views.
 * Strictly checks that the submission contains "Petty Cash" or "Kas Kecil" in:
 * - jenisPengajuan (e.g. "Petty Cash", "Pengisian Petty Cash Lapangan", "Kas Kecil")
 * - items description (item name / keterangan)
 * - notes / deskripsi pengeluaran
 * - transaction code (kode) specifically for Petty Cash
 */
export function isPettyCashSubmission(sub: any): boolean {
  if (!sub) return false;

  // 1. Check Jenis Pengajuan
  const jenis = (sub.jenisPengajuan || sub.jenis || '').toLowerCase();
  if (jenis.includes('petty cash') || jenis.includes('kas kecil') || jenis.includes('pettycash')) {
    return true;
  }

  // 2. Check general notes / deskripsi pengeluaran
  const notes = (sub.notes || sub.deskripsi || sub.keterangan || '').toLowerCase();
  if (notes.includes('petty cash') || notes.includes('kas kecil') || notes.includes('pettycash')) {
    return true;
  }

  // 3. Check items description / keterangan (isi deskripsi pengeluaran per item)
  if (sub.items && Array.isArray(sub.items)) {
    const hasPcItem = sub.items.some((i: any) => {
      const itemDesc = (i.item || i.namaItem || i.uraian || '').toLowerCase();
      const itemKet = (i.keterangan || '').toLowerCase();
      return itemDesc.includes('petty cash') || itemDesc.includes('kas kecil') || itemDesc.includes('pettycash') ||
             itemKet.includes('petty cash') || itemKet.includes('kas kecil') || itemKet.includes('pettycash');
    });
    if (hasPcItem) return true;
  }

  // 4. Check specific Petty Cash voucher codes
  const kode = (sub.kode || '').toLowerCase();
  if (
    kode.includes('/pc/') || 
    kode.includes('-pc-') || 
    kode.endsWith('/pc') || 
    kode.startsWith('pc-') || 
    kode.includes('bkk-pc') ||
    kode.includes('petty-cash') ||
    kode.includes('pettycash')
  ) {
    return true;
  }

  // 5. Check if dedicated Petty Cash file is attached with explicit petty cash naming
  if (sub.pettyCashFile?.name) {
    const fileName = sub.pettyCashFile.name.toLowerCase();
    if (fileName.includes('petty') || fileName.includes('kas kecil')) {
      return true;
    }
  }

  return false;
}

/**
 * Unified helper to check if a submission is an SPPD (Perjalanan Dinas) transaction across ALL views.
 * Detects based on jenisPengajuan, notes, kode, or item descriptions containing SPPD / Perjalanan Dinas.
 */
export function isSppdSubmission(sub: any): boolean {
  if (!sub) return false;
  
  const jenis = (sub.jenisPengajuan || sub.jenis || '').toLowerCase();
  if (jenis.includes('sppd') || jenis.includes('perjalanan dinas') || jenis.includes('biaya dinas') || jenis.includes('dinas luar') || jenis.includes('tugas dinas')) return true;
  
  const notes = (sub.notes || sub.deskripsi || sub.keterangan || '').toLowerCase();
  if (notes.includes('sppd') || notes.includes('perjalanan dinas') || notes.includes('surat perintah tugas') || notes.includes('dinas luar') || notes.includes('biaya dinas')) return true;
  
  const kode = (sub.kode || '').toLowerCase();
  if (kode.includes('/sppd') || kode.includes('-sppd') || kode.includes('sppd-') || kode.includes('bkk-sppd') || kode.includes('perjalanan-dinas')) return true;
  
  if (sub.sppdNumber || sub.noSppd || sub.sppdData) return true;
  
  // Also check items description / keterangan
  if (sub.items && Array.isArray(sub.items)) {
    const hasSppdItem = sub.items.some((i: any) => {
      const itemDesc = (i.item || i.namaItem || i.uraian || '').toLowerCase();
      const itemKet = (i.keterangan || '').toLowerCase();
      return itemDesc.includes('sppd') || itemDesc.includes('perjalanan dinas') || itemDesc.includes('uang makan dinas') || 
             itemDesc.includes('uang saku dinas') || itemDesc.includes('tiket dinas') || 
             itemKet.includes('sppd') || itemKet.includes('perjalanan dinas') || itemKet.includes('biaya dinas');
    });
    if (hasSppdItem) return true;
  }
  return false;
}

/**
 * Unified helper to check if a transaction is an installment / DP transaction (Jenis Cicilan).
 * Rule:
 * 1. Transactions are NOT installments by default.
 * 2. Only if the transaction's status is explicitly 'DP / Cicilan'
 *    OR if it has genuine multi-stage installment history (> 1 payments)
 *    OR if it has an active partial installment payment with remaining balance (sisaSetelahBayar > 0 and status !== 'Lunas')
 *    does it qualify as a Cicilan transaction.
 * 3. Normal single payments (such as Lunas 100% or Belum Lunas standard vouchers) are NOT cicilan
 *    and must NOT show the installment breakdown sheet.
 */
export function isCicilanSubmission(sub: any): boolean {
  if (!sub) return false;

  // 1. Explicit status 'DP / Cicilan'
  if (sub.status === 'DP / Cicilan') {
    return true;
  }

  // 2. Genuine multi-stage installment history (2 or more installment records)
  if (Array.isArray(sub.riwayatCicilan) && sub.riwayatCicilan.length > 1) {
    return true;
  }

  // 3. Single installment record with active remaining unpaid balance (and not marked Lunas)
  if (
    Array.isArray(sub.riwayatCicilan) && 
    sub.riwayatCicilan.length === 1 && 
    sub.status !== 'Lunas' &&
    typeof sub.riwayatCicilan[0]?.sisaSetelahBayar === 'number' && 
    sub.riwayatCicilan[0].sisaSetelahBayar > 0
  ) {
    return true;
  }

  return false;
}

/**
 * Retrieve SPPD employee / traveler name safely
 */
export function getSppdEmployeeName(sub: any): string {
  if (!sub) return '';
  if (sub.sppdData?.namaPegawai) return sub.sppdData.namaPegawai;
  if (sub.sppdData?.namaPekerja) return sub.sppdData.namaPekerja;
  if (sub.dibayarkanKepada && typeof sub.dibayarkanKepada === 'string' && sub.dibayarkanKepada.trim()) {
    return sub.dibayarkanKepada.trim();
  }
  return '';
}

/**
 * Retrieve custodian name safely with fallback to recipient and optional normalization against known holders
 */
export function getPettyCashCustodian(sub: any, knownHolders?: string[]): string {
  if (!sub) return '';
  let raw = '';
  if (sub.pettyCashCustodian && typeof sub.pettyCashCustodian === 'string' && sub.pettyCashCustodian.trim()) {
    raw = sub.pettyCashCustodian.trim();
  } else if (sub.dibayarkanKepada && typeof sub.dibayarkanKepada === 'string' && sub.dibayarkanKepada.trim()) {
    raw = sub.dibayarkanKepada.trim();
  }
  if (!raw) return '';

  // If known registered holders provided, resolve to the canonical registered holder if similar
  if (knownHolders && knownHolders.length > 0) {
    const matched = knownHolders.find(h => areNamesSimilar(h, raw).isMatch);
    if (matched) return matched;
  }
  return raw;
}

/**
 * Unified helper to check if a submission is an Invoice across ALL views.
 */
export function isInvoiceSubmission(sub: any): boolean {
  if (!sub) return false;
  if (typeof sub.isInvoice === 'boolean') return sub.isInvoice;
  const jenis = (sub.jenisPengajuan || sub.jenis || '').toLowerCase();
  const isTagihanJenis = jenis.includes('tagihan') || jenis.includes('invoice') || jenis.includes('inv');
  const hasInvoiceFile = !!sub.googleDriveFiles?.some(
    (f: any) => f.docType === 'invoice_vendor' || 
         (f.name || '').toLowerCase().includes('invoice') || 
         (f.name || '').toLowerCase().includes('tagihan')
  );
  const isInvoiceNote = (sub.notes || '').toLowerCase().includes('invoice') || 
                        (sub.notes || '').toLowerCase().includes('tagihan') || 
                        (sub.notes || '').toLowerCase().includes('inv/');
  const isInvoiceItem = sub.items?.some((i: any) => 
    (i.item || '').toLowerCase().includes('invoice') || 
    (i.item || '').toLowerCase().includes('tagihan') ||
    (i.keterangan || '').toLowerCase().includes('invoice') ||
    (i.keterangan || '').toLowerCase().includes('tagihan')
  );
  const hasInvoiceNo = Boolean(sub.invoiceNumber && String(sub.invoiceNumber).trim().length > 0);
  const hasVendorNpwp = Boolean(sub.vendorNpwp && String(sub.vendorNpwp).trim().length > 0);
  const hasBupot = Boolean(sub.bupotNumber && String(sub.bupotNumber).trim().length > 0);

  const match = isTagihanJenis || hasInvoiceFile || isInvoiceNote || isInvoiceItem || hasInvoiceNo || hasVendorNpwp || hasBupot;
  if (match) {
    const isTax = 
      jenis.includes('pembayaran pajak') ||
      jenis.includes('ssp ') ||
      (sub.dibayarkanKepada || '').toLowerCase().includes('kas negara') ||
      (sub.dibayarkanKepada || '').toLowerCase().includes('djp') ||
      (sub.notes || '').toLowerCase().includes('setor pajak') ||
      (sub.notes || '').toLowerCase().includes('ebilling');
    if (isTax) return false;
  }
  return match;
}

/**
 * Standard sorting helper for submissions: latest date first, with sequence & ID tiebreakers
 */
export function sortSubmissionsDescending<T extends { tanggal?: string; kode?: string; createdAt?: string; id?: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const dateA = a.tanggal || '';
    const dateB = b.tanggal || '';
    if (dateA !== dateB) {
      return dateB.localeCompare(dateA);
    }
    const suffixA = a.kode ? parseInt(a.kode.split('/').pop() || '0', 10) : 0;
    const suffixB = b.kode ? parseInt(b.kode.split('/').pop() || '0', 10) : 0;
    if (!isNaN(suffixA) && !isNaN(suffixB) && suffixA !== suffixB) {
      return suffixB - suffixA;
    }
    const timeC = a.createdAt || '';
    const timeD = b.createdAt || '';
    if (timeC !== timeD) {
      return timeD.localeCompare(timeC);
    }
    return (b.id || '').localeCompare(a.id || '');
  });
}

// Entity matching functions moved to ./utils/entityMatch and re-exported at the top of this file.

/**
 * Standarisasi format nama folder transaksi Google Drive di seluruh aplikasi:
 * Format: "{cleanKode} - Pembayaran-{cleanJenis}+{cleanPenerima}" 
 * Atau untuk Invoice: "{cleanKode} - Pembayaran-{cleanInv}"
 * Contoh hasil: "BKK-NMSA-X-26-1025 - Pembayaran-Tiket Pesawat+Traveloka"
 */
export function getStandardDriveFolderName(sub: {
  kode?: string;
  jenisPengajuan?: string;
  dibayarkanKepada?: string;
  isInvoice?: boolean;
  invoiceNumber?: string;
  pettyCashCustodian?: string;
  isPettyCash?: boolean;
}): string {
  const cleanKode = (sub.kode || '').trim().replace(/[\/\\?%*:|"<>.]/g, '-');
  const cleanJenis = (sub.jenisPengajuan || (sub.isPettyCash ? 'Petty Cash' : 'Pengajuan')).trim().replace(/[\/\\?%*:|"<>.]/g, '');
  const cleanPenerima = (
    sub.dibayarkanKepada || 
    (sub.isPettyCash ? sub.pettyCashCustodian : '') || 
    'Penerima'
  ).trim().replace(/[\/\\?%*:|"<>.]/g, '');

  let txBaseName = '';
  if (sub.isInvoice && sub.invoiceNumber) {
    const cleanInv = sub.invoiceNumber.trim().replace(/[\/\\?%*:|"<>.]/g, '');
    txBaseName = `Pembayaran-${cleanInv}`;
  } else {
    txBaseName = `Pembayaran-${cleanJenis}+${cleanPenerima}`;
  }

  return cleanKode ? `${cleanKode} - ${txBaseName}` : txBaseName;
}

/**
 * Format nama folder versi legacy lama (sebelum standar kode):
 * Contoh: "Tiket Pesawat - Traveloka"
 */
export function getLegacyDriveFolderName(sub: {
  jenisPengajuan?: string;
  dibayarkanKepada?: string;
}): string {
  const cleanJenis = (sub.jenisPengajuan || 'Non-Kategori').trim().replace(/[\/\\?%*:|"<>.]/g, '');
  const cleanPenerima = (sub.dibayarkanKepada || 'Penerima').trim().replace(/[\/\\?%*:|"<>.]/g, '');
  return `${cleanJenis} - ${cleanPenerima}`;
}
