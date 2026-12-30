import * as XLSX from '@e965/xlsx';
import {
  NpwpRecord,
  TaxInvoiceKind,
  TaxInvoiceRecord,
  TaxInvoiceSummary,
  TaxInvoiceTotals,
} from '../types';

export const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const STANDARD_TAX_STATUSES = [
  'CREDITED',
  'APPROVED',
  'CANCELED',
  'AMENDED',
] as const;

export const DEFAULT_YEAR_KEYS = ['2025', '2026', '2027', 'draft'] as const;

export const ALL_YEARS_KEY = 'all';

/**
 * Canonical Coretax DJP export column order for FPM (Faktur Pajak Masukan): A1..S1
 */
export const FPM_CORETAX_HEADERS = [
  'NPWP Penjual',
  'Nama Penjual',
  'Nomor Faktur Pajak',
  'Tanggal Faktur Pajak',
  'Masa Pajak',
  'Tahun',
  'Masa Pajak Pengkreditkan',
  'Tahun Pajak Pengkreditan',
  'Status Faktur',
  'Harga Jual/Penggantian/DPP',
  'DPP Nilai Lain/DPP',
  'PPN',
  'PPnBM',
  'Perekam',
  'Referensi',
  'Nomor SP2D',
  'Valid',
  'Dilaporkan',
  'Dilaporkan oleh Penjual',
] as const;

/**
 * Canonical Coretax DJP export column order for FPK (Faktur Pajak Keluaran): A1..R1
 */
export const FPK_CORETAX_HEADERS = [
  'NPWP Pembeli / Identitas lainnya',
  'Nama Pembeli',
  'Kode Transaksi',
  'Nomor Faktur Pajak',
  'Tanggal Faktur Pajak',
  'Masa Pajak',
  'Tahun',
  'Status Faktur',
  'ESignStatus',
  'Harga Jual/Penggantian/DPP',
  'DPP Nilai Lain/DPP',
  'PPN',
  'PPnBM',
  'Penandatangan',
  'Referensi',
  'Metode Input',
  'Dilaporkan oleh Penjual',
  'Dilaporkan oleh Pemungut PPN',
] as const;

const MONTH_INDEX_MAP: Record<string, number> = {
  januari: 0,
  january: 0,
  jan: 0,
  februari: 1,
  february: 1,
  feb: 1,
  maret: 2,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  mei: 4,
  may: 4,
  juni: 5,
  june: 5,
  jun: 5,
  juli: 6,
  july: 6,
  jul: 6,
  agustus: 7,
  august: 7,
  agu: 7,
  agt: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  oktober: 9,
  october: 9,
  okt: 9,
  oct: 9,
  november: 10,
  nopember: 10,
  nov: 10,
  nop: 10,
  desember: 11,
  december: 11,
  des: 11,
  dec: 11,
};

export function normalizeTextKey(val: unknown): string {
  return String(val ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanNumericCodeString(val: unknown): string {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  // Remove Excel leading apostrophe used to force text format
  if (s.startsWith("'")) s = s.slice(1).trim();
  // If Excel converted a long numeric string into scientific notation, convert carefully
  if (/^\d+(\.\d+)?[eE]\+\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) {
      s = n.toFixed(0);
    }
  }
  return s;
}

export function cleanDigitsOnly(val: unknown): string {
  return cleanNumericCodeString(val).replace(/\D/g, '');
}

export function normalizeInvoiceNumber(val: unknown): string {
  return cleanNumericCodeString(val).replace(/\s+/g, '');
}

export function normalizeStatusFaktur(val: unknown): string {
  const raw = String(val ?? '').trim().toUpperCase();
  if (!raw) return 'APPROVED';
  if (raw.includes('CREDIT')) return 'CREDITED';
  if (raw.includes('APPROV')) return 'APPROVED';
  if (raw.includes('CANCEL') || raw.includes('BATAL')) return 'CANCELED';
  if (raw.includes('AMEND') || raw.includes('GANTI') || raw.includes('REPLAC')) return 'AMENDED';
  return raw;
}

export function normalizeMasaPajak(val: unknown): string {
  if (val === null || val === undefined) return '';
  const raw = String(val).trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (MONTH_INDEX_MAP[lower] !== undefined) {
    return INDONESIAN_MONTHS[MONTH_INDEX_MAP[lower]];
  }
  // Check numeric month (1..12)
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 1 && num <= 12) {
    return INDONESIAN_MONTHS[num - 1];
  }
  // Partial match
  for (const [key, idx] of Object.entries(MONTH_INDEX_MAP)) {
    if (key.length >= 3 && lower.startsWith(key)) {
      return INDONESIAN_MONTHS[idx];
    }
  }
  return raw;
}

export function getMonthOrder(masaPajak: string): number {
  const norm = normalizeMasaPajak(masaPajak).toLowerCase();
  const idx = MONTH_INDEX_MAP[norm];
  return idx !== undefined ? idx : 99;
}

export function parseLocalizedNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (val === null || val === undefined) return 0;
  let s = String(val).trim();
  if (!s || s === '-') return 0;
  s = s.replace(/[^\d.,-]/g, '');
  if (!s || s === '-') return 0;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    // Whichever appears last is the decimal separator
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      // Indonesian style: 6.673.581.982,00
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US style: 6,673,581,982.00
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      s = parts[0] + '.' + parts[1];
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = s.split('.');
    // If multiple dots or 3 trailing digits, treat dots as thousand separators
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      s = s.replace(/\./g, '');
    }
  }

  const parsed = Number(s);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function parseExcelDateString(val: unknown): {
  displayDate: string;
  monthIndex?: number;
  year?: number;
} {
  if (val === null || val === undefined || val === '') {
    return { displayDate: '' };
  }

  // Excel serial number
  if (typeof val === 'number' && val > 20000 && val < 80000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const dd = String(parsed.d).padStart(2, '0');
      const mm = String(parsed.m).padStart(2, '0');
      return {
        displayDate: `${dd}/${mm}/${parsed.y}`,
        monthIndex: parsed.m - 1,
        year: parsed.y,
      };
    }
  }

  const s = String(val).trim();
  if (!s) return { displayDate: '' };

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        displayDate: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`,
        monthIndex: m - 1,
        year: y,
      };
    }
  }

  // YYYY-MM-DD
  const ymdMatch = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (ymdMatch) {
    const y = Number(ymdMatch[1]);
    const m = Number(ymdMatch[2]);
    const d = Number(ymdMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        displayDate: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`,
        monthIndex: m - 1,
        year: y,
      };
    }
  }

  return { displayDate: s };
}

export function formatIdCurrencyNumber(value: number, showDashForZero = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (showDashForZero && Math.abs(safe) < 0.005) return '-';
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function buildTaxInvoiceId(kind: TaxInvoiceKind, nomorFakturPajak: string, fallbackSeed = ''): string {
  const cleanNo = normalizeInvoiceNumber(nomorFakturPajak).replace(/[^a-zA-Z0-9]/g, '');
  if (cleanNo) {
    return `${kind}_${cleanNo}`;
  }
  const safeSeed = fallbackSeed.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24) || Math.random().toString(36).slice(2, 10);
  return `${kind}_row_${Date.now()}_${safeSeed}`;
}

export function buildTaxBucketDocId(kind: TaxInvoiceKind, yearKey: string): string {
  const safeYear = String(yearKey || 'draft')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return `faktur_pajak_${kind}_${safeYear || 'draft'}`;
}

export function getTaxBucketDisplayLabel(kind: TaxInvoiceKind, yearKey: string): string {
  const prefix = kind === 'keluaran' ? 'FP Keluaran' : 'FP Masukan';
  if (yearKey === 'draft') return `${prefix} (Draft)`;
  return `${prefix} ${yearKey}`;
}

export function getTaxRecapTitle(
  kind: TaxInvoiceKind,
  yearKey: string,
  monthFilter: string
): string {
  const base = kind === 'keluaran' ? 'Faktur Pajak Keluaran' : 'Faktur Pajak Masukan';
  const yearPart =
    yearKey === 'all'
      ? 'Semua Tahun (Awal–Akhir)'
      : yearKey === 'draft'
      ? '(Draft)'
      : `Tahun ${yearKey}`;
  if (!monthFilter || monthFilter === 'ALL') {
    if (kind === 'keluaran' && yearKey !== 'all') {
      return `${base} ${yearPart} Semua Bulan`;
    }
    return `${base} ${yearPart}`;
  }
  return `${base} ${yearPart} Masa ${monthFilter}`;
}

function normalizeCompanyNameForNpwpLookup(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(pt|cv|ud|tbk|persero|perusahaan perseroan|kantor jasa penilai publik|kjpp|kantor akuntan publik|kap)\b/g, ' ')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type TaxTotalDisplayMode =
  | 'ALL'
  | 'CREDITED_APPROVED'
  | 'CREDITED'
  | 'APPROVED'
  | 'CANCELED'
  | 'AMENDED';

export const TAX_TOTAL_MODE_OPTIONS: Array<{ value: TaxTotalDisplayMode; label: string }> = [
  { value: 'ALL', label: 'Semua Status' },
  { value: 'CREDITED_APPROVED', label: 'Credited + Approved' },
  { value: 'CREDITED', label: 'Hanya Credited' },
  { value: 'APPROVED', label: 'Hanya Approved' },
  { value: 'CANCELED', label: 'Hanya Canceled' },
  { value: 'AMENDED', label: 'Hanya Amended' },
];

export function computeDisplayedTotal(
  summary: TaxInvoiceSummary,
  mode: TaxTotalDisplayMode
): { label: string; totals: TaxInvoiceTotals } {
  switch (mode) {
    case 'CREDITED':
      return { label: 'Total Pajak (Credited)', totals: summary.credited };
    case 'APPROVED':
      return { label: 'Total Pajak (Approved)', totals: summary.approved };
    case 'CANCELED':
      return { label: 'Total Pajak (Canceled)', totals: summary.canceled };
    case 'AMENDED':
      return { label: 'Total Pajak (Amended)', totals: summary.amended };
    case 'CREDITED_APPROVED':
      return {
        label: 'Total Pajak (Credited + Approved)',
        totals: {
          hargaJual: summary.credited.hargaJual + summary.approved.hargaJual,
          dppNilaiLain: summary.credited.dppNilaiLain + summary.approved.dppNilaiLain,
          ppn: summary.credited.ppn + summary.approved.ppn,
          count: summary.credited.count + summary.approved.count,
        },
      };
    case 'ALL':
    default:
      return { label: 'Total Pajak Semua Status', totals: summary.allStatusSum };
  }
}

/**
 * Detects masked company names exported from Coretax (e.g., "ARTHA************",
 * "TENAG******************", "HMS B**************", "ARTHA DXXXXX XXXXX").
 */
export function isMaskedCompanyName(name: string): boolean {
  const s = String(name || '').trim();
  if (!s) return false;
  // Two or more asterisks or bullet mask characters
  if (/[*•]{2,}/.test(s)) return true;
  // Two or more consecutive X/x at end of word or entire token (e.g. DXXXXX, XXXXX)
  if (/(?:^|\s)[A-Za-z]*[Xx]{3,}(?:\s|$)/.test(s)) return true;
  // Multiple single-word X masks like "XXX"
  if (/\b[Xx]{2,}\b/.test(s)) return true;
  return false;
}

/**
 * Normalizes NPWP digits for reliable matching across 15-digit and 16-digit (leading 0) formats.
 */
export function normalizeNpwpForMatch(npwp: string): string {
  const digits = cleanDigitsOnly(npwp);
  if (!digits) return '';
  if (digits.length === 16 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export function lookupCompanyNameByNpwp(
  npwp: string,
  npwpRecords: NpwpRecord[]
): string {
  const targetKey = normalizeNpwpForMatch(npwp);
  if (!targetKey || targetKey.length < 10 || !npwpRecords.length) return '';

  const exact = npwpRecords.find((r) => {
    const k = normalizeNpwpForMatch(r.npwpNumber || '');
    return k && k === targetKey && r.companyName && !isMaskedCompanyName(r.companyName);
  });
  if (exact?.companyName) return String(exact.companyName).trim();

  return '';
}

export function syncTaxInvoicesWithNpwpMaster(params: {
  records: TaxInvoiceRecord[];
  npwpRecords: NpwpRecord[];
  autoRegisterMissing?: boolean;
}): {
  updatedRecords: TaxInvoiceRecord[];
  newNpwpRecords: NpwpRecord[];
  unmaskedCount: number;
  filledNpwpCount: number;
  hasRecordChanges: boolean;
} {
  const { records, npwpRecords, autoRegisterMissing = true } = params;
  const nowIso = new Date().toISOString();

  // Build quick map of known clean names from NPWP master
  const masterNameByNpwp = new Map<string, string>();
  const existingMasterNpwpKeys = new Set<string>();
  const existingMasterNameKeys = new Set<string>();

  for (const r of npwpRecords) {
    const nk = normalizeNpwpForMatch(r.npwpNumber || '');
    const nm = String(r.companyName || '').trim();
    if (nk) existingMasterNpwpKeys.add(nk);
    if (nm) existingMasterNameKeys.add(normalizeCompanyNameForNpwpLookup(nm));
    if (nk && nm && !isMaskedCompanyName(nm) && !masterNameByNpwp.has(nk)) {
      masterNameByNpwp.set(nk, nm);
    }
  }

  // Also collect clean (unmasked) names found inside the imported/current invoice batch
  // e.g. row 10 has ARTHA**** while row 12 has ARTHA DAYA COALINDO with the same NPWP
  const cleanNameByNpwpFromBatch = new Map<string, string>();
  for (const rec of records) {
    const nk = normalizeNpwpForMatch(rec.npwp || '');
    const nm = String(rec.nama || '').trim();
    if (nk && nm && !isMaskedCompanyName(nm)) {
      const existing = cleanNameByNpwpFromBatch.get(nk);
      if (!existing || nm.length > existing.length) {
        cleanNameByNpwpFromBatch.set(nk, nm);
      }
    }
  }

  let unmaskedCount = 0;
  let filledNpwpCount = 0;
  let hasRecordChanges = false;
  const pendingNewByNpwp = new Map<string, NpwpRecord>();

  const updatedRecords = records.map((rec) => {
    let nextNpwp = cleanNumericCodeString(rec.npwp || '');
    let nextNama = String(rec.nama || '').trim();
    let changed = false;

    // 1. If NPWP is missing (common in Coretax FP Masukan), lookup by company name
    if (!nextNpwp && nextNama && !isMaskedCompanyName(nextNama)) {
      const matchedNpwp = lookupVendorNpwpFromRecords(nextNama, npwpRecords);
      if (matchedNpwp) {
        nextNpwp = matchedNpwp;
        filledNpwpCount++;
        changed = true;
      }
    }

    const nk = normalizeNpwpForMatch(nextNpwp);

    // 2. If name is masked (**** or XXX) or blank, replace using Daftar NPWP first, then clean batch sibling
    if (nk && (!nextNama || isMaskedCompanyName(nextNama))) {
      const fromMaster = masterNameByNpwp.get(nk);
      const fromBatch = cleanNameByNpwpFromBatch.get(nk);
      const replacement = fromMaster || fromBatch;
      if (replacement && replacement !== nextNama) {
        nextNama = replacement;
        unmaskedCount++;
        changed = true;
      }
    }

    // 3. Auto-register missing NPWP into Daftar NPWP so admin can review/edit masked names later
    if (autoRegisterMissing && nk && nk.length >= 10 && !existingMasterNpwpKeys.has(nk) && !pendingNewByNpwp.has(nk)) {
      const candidateName = masterNameByNpwp.get(nk) || cleanNameByNpwpFromBatch.get(nk) || nextNama || `NPWP ${nextNpwp}`;
      const isStillMasked = isMaskedCompanyName(candidateName);
      pendingNewByNpwp.set(nk, {
        id: `npwp_coretax_${nk}`,
        companyName: candidateName,
        npwpNumber: nextNpwp,
        taxStatus: 'PKP',
        notes: isStillMasked
          ? 'Auto-import dari Coretax — nama masih disamarkan (* / XXX), silakan ubah manual ke nama lengkap perusahaan.'
          : 'Auto-import dari Rekap Faktur Pajak Coretax.',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    if (changed) {
      hasRecordChanges = true;
      return { ...rec, npwp: nextNpwp, nama: nextNama, updatedAt: nowIso };
    }
    return rec;
  });

  // Update newly queued records with cleanest name if a later row revealed a cleaner name
  const newNpwpRecords = Array.from(pendingNewByNpwp.values()).map((entry) => {
    const nk = normalizeNpwpForMatch(entry.npwpNumber);
    const cleaner = cleanNameByNpwpFromBatch.get(nk);
    if (cleaner && isMaskedCompanyName(entry.companyName)) {
      return {
        ...entry,
        companyName: cleaner,
        notes: 'Auto-import dari Rekap Faktur Pajak Coretax.',
      };
    }
    return entry;
  });

  return {
    updatedRecords,
    newNpwpRecords,
    unmaskedCount,
    filledNpwpCount,
    hasRecordChanges,
  };
}

export function lookupVendorNpwpFromRecords(
  vendorName: string,
  npwpRecords: NpwpRecord[]
): string {
  const targetRaw = String(vendorName || '').trim().toLowerCase();
  if (!targetRaw || !npwpRecords.length || isMaskedCompanyName(vendorName)) return '';

  // 1. Exact lowercase match
  const exact = npwpRecords.find(
    (r) => String(r.companyName || '').trim().toLowerCase() === targetRaw
  );
  if (exact?.npwpNumber) return cleanNumericCodeString(exact.npwpNumber);

  // 2. Normalized legal-prefix-stripped match
  const targetNorm = normalizeCompanyNameForNpwpLookup(vendorName);
  if (!targetNorm || targetNorm.length < 3) return '';

  const normExact = npwpRecords.find(
    (r) => normalizeCompanyNameForNpwpLookup(r.companyName || '') === targetNorm
  );
  if (normExact?.npwpNumber) return cleanNumericCodeString(normExact.npwpNumber);

  // 3. Contains match (prefer closest length)
  const partialMatches = npwpRecords
    .map((r) => ({
      rec: r,
      norm: normalizeCompanyNameForNpwpLookup(r.companyName || ''),
    }))
    .filter(
      (x) =>
        x.norm.length >= 4 &&
        (x.norm.includes(targetNorm) || targetNorm.includes(x.norm))
    )
    .sort((a, b) => Math.abs(a.norm.length - targetNorm.length) - Math.abs(b.norm.length - targetNorm.length));

  if (partialMatches[0]?.rec?.npwpNumber) {
    return cleanNumericCodeString(partialMatches[0].rec.npwpNumber);
  }

  return '';
}

function createEmptyTotals(): TaxInvoiceTotals {
  return { hargaJual: 0, dppNilaiLain: 0, ppn: 0, count: 0 };
}

function addToTotals(target: TaxInvoiceTotals, rec: TaxInvoiceRecord): void {
  target.hargaJual += Number(rec.hargaJual) || 0;
  target.dppNilaiLain += Number(rec.dppNilaiLain) || 0;
  target.ppn += Number(rec.ppn) || 0;
  target.count += 1;
}

export function computeTaxInvoiceSummary(records: TaxInvoiceRecord[]): TaxInvoiceSummary {
  const total = createEmptyTotals();
  const credited = createEmptyTotals();
  const approved = createEmptyTotals();
  const canceled = createEmptyTotals();
  const amended = createEmptyTotals();
  const other = createEmptyTotals();

  for (const rec of records) {
    addToTotals(total, rec);
    const st = normalizeStatusFaktur(rec.statusFaktur);
    if (st === 'CREDITED') addToTotals(credited, rec);
    else if (st === 'APPROVED') addToTotals(approved, rec);
    else if (st === 'CANCELED') addToTotals(canceled, rec);
    else if (st === 'AMENDED') addToTotals(amended, rec);
    else addToTotals(other, rec);
  }

  const allStatusSum: TaxInvoiceTotals = {
    hargaJual: credited.hargaJual + approved.hargaJual + canceled.hargaJual + amended.hargaJual + other.hargaJual,
    dppNilaiLain: credited.dppNilaiLain + approved.dppNilaiLain + canceled.dppNilaiLain + amended.dppNilaiLain + other.dppNilaiLain,
    ppn: credited.ppn + approved.ppn + canceled.ppn + amended.ppn + other.ppn,
    count: credited.count + approved.count + canceled.count + amended.count + other.count,
  };

  return {
    total,
    credited,
    approved,
    canceled,
    amended,
    other,
    allStatusSum,
  };
}

export function sortTaxInvoices(records: TaxInvoiceRecord[]): TaxInvoiceRecord[] {
  return [...records].sort((a, b) => {
    const yearDiff = (Number(a.tahun) || 0) - (Number(b.tahun) || 0);
    if (yearDiff !== 0) return yearDiff;
    const monthDiff = getMonthOrder(a.masaPajak) - getMonthOrder(b.masaPajak);
    if (monthDiff !== 0) return monthDiff;
    const dateA = a.tanggalFakturPajak || '';
    const dateB = b.tanggalFakturPajak || '';
    if (dateA && dateB && dateA !== dateB) {
      const pA = parseExcelDateString(dateA);
      const pB = parseExcelDateString(dateB);
      if (pA.displayDate !== pB.displayDate && pA.displayDate.includes('/') && pB.displayDate.includes('/')) {
        const [dA, mA, yA] = pA.displayDate.split('/').map(Number);
        const [dB, mB, yB] = pB.displayDate.split('/').map(Number);
        const tA = new Date(yA, (mA || 1) - 1, dA || 1).getTime();
        const tB = new Date(yB, (mB || 1) - 1, dB || 1).getTime();
        if (tA !== tB) return tA - tB;
      }
    }
    return String(a.nomorFakturPajak || '').localeCompare(String(b.nomorFakturPajak || ''));
  });
}

export interface ParsedCoretaxSheet {
  sheetName: string;
  detectedKind: TaxInvoiceKind;
  detectedFormatLabel: string;
  detectedYearKey: string;
  detectedYears: string[];
  rows: TaxInvoiceRecord[];
  matchedNpwpCount: number;
  skippedSummaryRows: number;
}

export interface ParsedCoretaxWorkbook {
  fileName: string;
  sheets: ParsedCoretaxSheet[];
  totalRows: number;
  totalMatchedNpwp: number;
}

interface ColumnIndexMap {
  npwp: number;
  nama: number;
  kodeTransaksi: number;
  nomorFakturPajak: number;
  tanggalFakturPajak: number;
  masaPajak: number;
  tahun: number;
  masaPajakPengkreditkan: number;
  tahunPajakPengkreditkan: number;
  statusFaktur: number;
  eSignStatus: number;
  hargaJual: number;
  dppNilaiLain: number;
  ppn: number;
  ppnbm: number;
  penandatanganOrPerekam: number;
  referensi: number;
  nomorSp2d: number;
  metodeInput: number;
  valid: number;
  dilaporkan: number;
  dilaporkanOlehPenjual: number;
  dilaporkanOlehPemungut: number;
}

function detectColumns(headerRow: unknown[]): {
  map: ColumnIndexMap;
  kindHint: TaxInvoiceKind | null;
  matchScore: number;
} {
  const map: ColumnIndexMap = {
    npwp: -1,
    nama: -1,
    kodeTransaksi: -1,
    nomorFakturPajak: -1,
    tanggalFakturPajak: -1,
    masaPajak: -1,
    tahun: -1,
    masaPajakPengkreditkan: -1,
    tahunPajakPengkreditkan: -1,
    statusFaktur: -1,
    eSignStatus: -1,
    hargaJual: -1,
    dppNilaiLain: -1,
    ppn: -1,
    ppnbm: -1,
    penandatanganOrPerekam: -1,
    referensi: -1,
    nomorSp2d: -1,
    metodeInput: -1,
    valid: -1,
    dilaporkan: -1,
    dilaporkanOlehPenjual: -1,
    dilaporkanOlehPemungut: -1,
  };

  let keluaranScore = 0;
  let masukanScore = 0;
  let matchScore = 0;

  headerRow.forEach((cell, idx) => {
    const h = normalizeTextKey(cell);
    if (!h) return;

    if (h.includes('npwp') && h.includes('pembeli')) {
      map.npwp = idx;
      keluaranScore += 3;
      matchScore += 2;
    } else if (h.includes('npwp') && h.includes('penjual')) {
      map.npwp = idx;
      masukanScore += 3;
      matchScore += 2;
    } else if (h.startsWith('npwp') && map.npwp === -1) {
      map.npwp = idx;
      matchScore += 1;
    } else if (h.includes('nama pembeli') || h === 'pembeli') {
      map.nama = idx;
      keluaranScore += 3;
      matchScore += 2;
    } else if (h.includes('nama penjual') || h === 'penjual') {
      map.nama = idx;
      masukanScore += 3;
      matchScore += 2;
    } else if (h.includes('kode transaksi')) {
      map.kodeTransaksi = idx;
      keluaranScore += 1;
      matchScore += 1;
    } else if (h.includes('nomor faktur') || h === 'no faktur' || h === 'nsfp') {
      map.nomorFakturPajak = idx;
      matchScore += 3;
    } else if (h.includes('tanggal faktur') || h === 'tgl faktur') {
      map.tanggalFakturPajak = idx;
      matchScore += 1;
    } else if (h.includes('masa pajak pengkredit') || h.includes('masa pengkredit')) {
      map.masaPajakPengkreditkan = idx;
      masukanScore += 2;
      matchScore += 1;
    } else if (h.includes('tahun pajak pengkredit') || h.includes('tahun pengkredit')) {
      map.tahunPajakPengkreditkan = idx;
      masukanScore += 2;
      matchScore += 1;
    } else if (h === 'masa pajak' || h.includes('masa pajak')) {
      if (map.masaPajak === -1) map.masaPajak = idx;
      matchScore += 2;
    } else if (h === 'tahun' || h === 'tahun pajak') {
      if (map.tahun === -1) map.tahun = idx;
      matchScore += 2;
    } else if (h.includes('status faktur') || h === 'status') {
      if (map.statusFaktur === -1) map.statusFaktur = idx;
      matchScore += 2;
    } else if (h.includes('esignstatus') || h.includes('e sign') || h.includes('esign')) {
      map.eSignStatus = idx;
      keluaranScore += 1;
    } else if (h.includes('harga jual') || h.includes('penggantian')) {
      map.hargaJual = idx;
      matchScore += 3;
    } else if (h.includes('dpp nilai lain') || (h.includes('dpp') && map.dppNilaiLain === -1 && map.hargaJual !== idx)) {
      map.dppNilaiLain = idx;
      matchScore += 2;
    } else if (h === 'ppn' || h.startsWith('ppn ') && !h.includes('ppnbm') && !h.includes('pemungut')) {
      if (map.ppn === -1) map.ppn = idx;
      matchScore += 2;
    } else if (h.includes('ppnbm')) {
      map.ppnbm = idx;
    } else if (h.includes('penandatangan')) {
      map.penandatanganOrPerekam = idx;
      keluaranScore += 1;
    } else if (h.includes('perekam')) {
      map.penandatanganOrPerekam = idx;
      masukanScore += 2;
    } else if (h.includes('referensi') || h === 'ref') {
      if (map.referensi === -1) map.referensi = idx;
      matchScore += 1;
    } else if (h.includes('sp2d')) {
      map.nomorSp2d = idx;
      masukanScore += 2;
    } else if (h.includes('metode input')) {
      map.metodeInput = idx;
      keluaranScore += 1;
    } else if (h === 'valid') {
      map.valid = idx;
      masukanScore += 1;
    } else if (h.includes('dilaporkan oleh pemungut')) {
      map.dilaporkanOlehPemungut = idx;
      keluaranScore += 1;
    } else if (h.includes('dilaporkan oleh penjual')) {
      map.dilaporkanOlehPenjual = idx;
    } else if (h === 'dilaporkan') {
      map.dilaporkan = idx;
      masukanScore += 1;
    }
  });

  // Explicit positional check for canonical Coretax A1..S1 (FPM) vs A1..R1 (FPK)
  const colA = normalizeTextKey(headerRow[0]);
  const colB = normalizeTextKey(headerRow[1]);
  const colC = normalizeTextKey(headerRow[2]);
  const colI = normalizeTextKey(headerRow[8]);
  const colN = normalizeTextKey(headerRow[13]);

  if (
    colA.includes('npwp penjual') ||
    colB.includes('nama penjual') ||
    colC.includes('nomor faktur') && colN.includes('perekam')
  ) {
    masukanScore += 8;
  } else if (
    colA.includes('npwp pembeli') ||
    colB.includes('nama pembeli') ||
    (colC.includes('kode transaksi') && colI.includes('esign')) ||
    colN.includes('penandatangan')
  ) {
    keluaranScore += 8;
  }

  const kindHint: TaxInvoiceKind | null =
    masukanScore > keluaranScore
      ? 'masukan'
      : keluaranScore > masukanScore
      ? 'keluaran'
      : null;

  return { map, kindHint, matchScore };
}

function detectKindFromSheetOrFile(sheetName: string, fileName: string): TaxInvoiceKind | null {
  const combined = `${sheetName} ${fileName}`.toLowerCase();
  if (
    combined.includes('masukan') ||
    /\bfpm\b/.test(combined) ||
    combined.includes('fpm_') ||
    combined.includes('fpm-') ||
    /\bfp[\s_-]*m\b/.test(combined)
  ) {
    return 'masukan';
  }
  if (
    combined.includes('keluaran') ||
    /\bfpk\b/.test(combined) ||
    combined.includes('fpk_') ||
    combined.includes('fpk-') ||
    /\bfp[\s_-]*k\b/.test(combined)
  ) {
    return 'keluaran';
  }
  return null;
}

function detectYearKeyFromSheetOrRows(sheetName: string, rows: TaxInvoiceRecord[], fallbackYearKey: string): string {
  const lower = sheetName.toLowerCase();
  if (lower.includes('draft')) return 'draft';
  const yMatch = sheetName.match(/\b(202\d|203\d)\b/);
  if (yMatch) return yMatch[1];
  // Use most frequent year in parsed rows
  const counts = new Map<number, number>();
  for (const r of rows) {
    if (r.tahun >= 2000 && r.tahun <= 2100) {
      counts.set(r.tahun, (counts.get(r.tahun) || 0) + 1);
    }
  }
  if (counts.size > 0) {
    let bestYear = 0;
    let bestCount = -1;
    counts.forEach((c, y) => {
      if (c > bestCount) {
        bestCount = c;
        bestYear = y;
      }
    });
    if (bestYear) return String(bestYear);
  }
  return fallbackYearKey;
}

const SUMMARY_STOP_WORDS = new Set([
  'total',
  'credited',
  'approved',
  'canceled',
  'cancelled',
  'amended',
  'total pajak semua status',
  'paraf',
  'grand total',
]);

export async function parseCoretaxExcelFile(
  file: File,
  options: {
    defaultKind: TaxInvoiceKind;
    defaultYearKey: string;
    npwpRecords?: NpwpRecord[];
    companyId?: string;
  }
): Promise<ParsedCoretaxWorkbook> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', raw: true });
  const nowIso = new Date().toISOString();
  const npwpRecords = options.npwpRecords || [];
  const sheets: ParsedCoretaxSheet[] = [];
  let totalRows = 0;
  let totalMatchedNpwp = 0;

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const matrix: unknown[][] = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      defval: '',
      blankrows: false,
      raw: true,
    });
    if (!matrix || matrix.length === 0) continue;

    // Scan first 10 rows for the best header match
    let bestHeaderIdx = -1;
    let bestDetection: ReturnType<typeof detectColumns> | null = null;
    const scanLimit = Math.min(matrix.length, 10);
    for (let i = 0; i < scanLimit; i++) {
      const det = detectColumns(matrix[i] || []);
      if (
        det.matchScore >= 5 &&
        det.map.nomorFakturPajak !== -1 &&
        (!bestDetection || det.matchScore > bestDetection.matchScore)
      ) {
        bestDetection = det;
        bestHeaderIdx = i;
      }
    }

    if (bestHeaderIdx === -1 || !bestDetection) continue;

    const { map, kindHint } = bestDetection;
    const detectedKind: TaxInvoiceKind =
      kindHint ||
      detectKindFromSheetOrFile(sheetName, file.name) ||
      options.defaultKind;

    const parsedRows: TaxInvoiceRecord[] = [];
    let matchedNpwpCount = 0;
    let skippedSummaryRows = 0;
    const isDraftSheet = sheetName.toLowerCase().includes('draft');

    for (let r = bestHeaderIdx + 1; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const firstCellNorm = normalizeTextKey(row[0]);
      const statusCellNorm = map.statusFaktur !== -1 ? normalizeTextKey(row[map.statusFaktur]) : '';
      const namaCell = map.nama !== -1 ? String(row[map.nama] ?? '').trim() : '';
      const nomorRaw = map.nomorFakturPajak !== -1 ? row[map.nomorFakturPajak] : '';
      const nomorFakturPajak = normalizeInvoiceNumber(nomorRaw);

      // Skip summary rows at bottom of recap sheets
      if (
        SUMMARY_STOP_WORDS.has(firstCellNorm) ||
        (!nomorFakturPajak && SUMMARY_STOP_WORDS.has(statusCellNorm))
      ) {
        skippedSummaryRows++;
        continue;
      }

      if (!nomorFakturPajak && !namaCell) {
        continue;
      }
      if (!nomorFakturPajak) {
        // Likely a subtotal/footer or empty separator row
        skippedSummaryRows++;
        continue;
      }

      let npwp = map.npwp !== -1 ? cleanNumericCodeString(row[map.npwp]) : '';
      let resolvedNama = namaCell;

      // Auto-fill missing NPWP from Master NPWP by matching vendor name
      if (!npwp && resolvedNama && npwpRecords.length > 0) {
        const matched = lookupVendorNpwpFromRecords(resolvedNama, npwpRecords);
        if (matched) {
          npwp = matched;
          matchedNpwpCount++;
        }
      }

      // Auto-unmask Coretax masked company names (**** / XXX) using Master NPWP
      if (npwp && (!resolvedNama || isMaskedCompanyName(resolvedNama)) && npwpRecords.length > 0) {
        const cleanName = lookupCompanyNameByNpwp(npwp, npwpRecords);
        if (cleanName) {
          resolvedNama = cleanName;
          matchedNpwpCount++;
        }
      }

      const dateInfo =
        map.tanggalFakturPajak !== -1
          ? parseExcelDateString(row[map.tanggalFakturPajak])
          : { displayDate: '' };

      let masaPajak =
        map.masaPajak !== -1 ? normalizeMasaPajak(row[map.masaPajak]) : '';
      if (!masaPajak && dateInfo.monthIndex !== undefined) {
        masaPajak = INDONESIAN_MONTHS[dateInfo.monthIndex];
      }

      let tahun = map.tahun !== -1 ? Number(cleanDigitsOnly(row[map.tahun])) : 0;
      if (!tahun || tahun < 2000 || tahun > 2100) {
        tahun = dateInfo.year || Number(options.defaultYearKey) || new Date().getFullYear();
      }

      const hargaJual = map.hargaJual !== -1 ? parseLocalizedNumber(row[map.hargaJual]) : 0;
      const dppNilaiLain =
        map.dppNilaiLain !== -1 ? parseLocalizedNumber(row[map.dppNilaiLain]) : 0;
      const ppn = map.ppn !== -1 ? parseLocalizedNumber(row[map.ppn]) : 0;
      const ppnbm = map.ppnbm !== -1 ? parseLocalizedNumber(row[map.ppnbm]) : 0;

      const statusFaktur =
        map.statusFaktur !== -1 ? normalizeStatusFaktur(row[map.statusFaktur]) : 'APPROVED';

      const referensi =
        map.referensi !== -1 ? String(row[map.referensi] ?? '').trim() : '';

      const recYearKey = isDraftSheet
        ? 'draft'
        : options.defaultYearKey === 'draft' && workbook.SheetNames.length === 1
        ? String(tahun)
        : String(tahun);

      parsedRows.push({
        id: buildTaxInvoiceId(detectedKind, nomorFakturPajak, `${r}_${resolvedNama}`),
        kind: detectedKind,
        yearKey: recYearKey,
        npwp,
        nama: resolvedNama,
        kodeTransaksi:
          map.kodeTransaksi !== -1 ? String(row[map.kodeTransaksi] ?? '').trim() : '',
        nomorFakturPajak,
        tanggalFakturPajak: dateInfo.displayDate,
        masaPajak,
        tahun,
        masaPajakPengkreditkan:
          map.masaPajakPengkreditkan !== -1
            ? String(row[map.masaPajakPengkreditkan] ?? '').trim()
            : '',
        tahunPajakPengkreditkan:
          map.tahunPajakPengkreditkan !== -1
            ? String(row[map.tahunPajakPengkreditkan] ?? '').trim()
            : '',
        statusFaktur,
        eSignStatus:
          map.eSignStatus !== -1 ? String(row[map.eSignStatus] ?? '').trim() : '',
        hargaJual,
        dppNilaiLain,
        ppn,
        ppnbm,
        penandatanganOrPerekam:
          map.penandatanganOrPerekam !== -1
            ? String(row[map.penandatanganOrPerekam] ?? '').trim()
            : '',
        referensi,
        nomorSp2d:
          map.nomorSp2d !== -1 ? String(row[map.nomorSp2d] ?? '').trim() : '',
        metodeInput:
          map.metodeInput !== -1 ? String(row[map.metodeInput] ?? '').trim() : '',
        valid: map.valid !== -1 ? String(row[map.valid] ?? '').trim() : '',
        dilaporkan:
          map.dilaporkan !== -1 ? String(row[map.dilaporkan] ?? '').trim() : '',
        dilaporkanOlehPenjual:
          map.dilaporkanOlehPenjual !== -1
            ? String(row[map.dilaporkanOlehPenjual] ?? '').trim()
            : '',
        dilaporkanOlehPemungut:
          map.dilaporkanOlehPemungut !== -1
            ? String(row[map.dilaporkanOlehPemungut] ?? '').trim()
            : '',
        isDraft: isDraftSheet,
        companyId: options.companyId,
        importedFrom: file.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    if (parsedRows.length === 0) continue;

    const detectedYearKey = detectYearKeyFromSheetOrRows(
      sheetName,
      parsedRows,
      options.defaultYearKey === 'all' ? String(new Date().getFullYear()) : options.defaultYearKey
    );

    const detectedYearsSet = new Set<string>();
    const normalizedRows = parsedRows.map((row) => {
      const rowYearKey = isDraftSheet
        ? 'draft'
        : row.tahun >= 2000 && row.tahun <= 2100
        ? String(row.tahun)
        : detectedYearKey;
      detectedYearsSet.add(rowYearKey);
      return {
        ...row,
        yearKey: rowYearKey,
        isDraft: rowYearKey === 'draft',
      };
    });

    const detectedFormatLabel =
      detectedKind === 'masukan'
        ? 'Format FPM — Masukan (Kolom A–S)'
        : 'Format FPK — Keluaran (Kolom A–R)';

    sheets.push({
      sheetName,
      detectedKind,
      detectedFormatLabel,
      detectedYearKey,
      detectedYears: Array.from(detectedYearsSet).sort(),
      rows: normalizedRows,
      matchedNpwpCount,
      skippedSummaryRows,
    });
    totalRows += normalizedRows.length;
    totalMatchedNpwp += matchedNpwpCount;
  }

  return {
    fileName: file.name,
    sheets,
    totalRows,
    totalMatchedNpwp,
  };
}

/**
 * Exports filtered tax invoices into an Excel (.xlsx) file matching the user's
 * Rekap Faktur Pajak NMSA layout (title banner, header columns, Total row,
 * status breakdown, and Paraf box).
 */
export function exportTaxInvoiceRecapExcel(params: {
  kind: TaxInvoiceKind;
  yearKey: string;
  monthFilter: string;
  records: TaxInvoiceRecord[];
  totalDisplayMode?: TaxTotalDisplayMode;
}): void {
  const { kind, yearKey, monthFilter, records, totalDisplayMode = 'ALL' } = params;
  const sorted = sortTaxInvoices(records);
  const summary = computeTaxInvoiceSummary(sorted);
  const displayedTotal = computeDisplayedTotal(summary, totalDisplayMode);
  const title = getTaxRecapTitle(kind, yearKey, monthFilter);

  const npwpHeader =
    kind === 'keluaran' ? 'NPWP Pembeli / Identitas lainnya' : 'NPWP Penjual';
  const nameHeader = kind === 'keluaran' ? 'Nama Pembeli' : 'Nama Penjual';

  const aoa: unknown[][] = [];
  aoa.push([title]);
  aoa.push([
    'No',
    npwpHeader,
    nameHeader,
    'Nomor Faktur Pajak',
    'Masa Pajak',
    'Tahun',
    'Status Faktur',
    'Harga Jual/Penggantian/DPP',
    'DPP Nilai Lain/DPP',
    'PPN',
    'Referensi',
  ]);

  sorted.forEach((rec, idx) => {
    aoa.push([
      idx + 1,
      rec.npwp || '',
      rec.nama || '',
      rec.nomorFakturPajak || '',
      rec.masaPajak || '',
      rec.tahun || '',
      rec.statusFaktur || '',
      rec.hargaJual || 0,
      rec.dppNilaiLain || 0,
      rec.ppn || 0,
      rec.referensi || '',
    ]);
  });

  // Total row
  const totalRowIdx = aoa.length;
  aoa.push([
    'Total',
    '',
    '',
    '',
    '',
    '',
    '',
    summary.total.hargaJual,
    summary.total.dppNilaiLain,
    summary.total.ppn,
    '',
  ]);

  aoa.push([]); // Spacer row

  const statusRows: Array<{ label: string; totals: TaxInvoiceTotals }> = [
    { label: 'Credited', totals: summary.credited },
    { label: 'Approved', totals: summary.approved },
    { label: 'Canceled', totals: summary.canceled },
    { label: 'Amended', totals: summary.amended },
  ];

  const summaryStartIdx = aoa.length;
  statusRows.forEach((st, i) => {
    aoa.push([
      '',
      '',
      '',
      '',
      '',
      '',
      st.label,
      st.totals.hargaJual,
      st.totals.dppNilaiLain,
      st.totals.ppn,
      i === 0 ? 'Paraf' : '',
    ]);
  });

  if (summary.other.count > 0) {
    aoa.push([
      '',
      '',
      '',
      '',
      '',
      '',
      'Status Lainnya',
      summary.other.hargaJual,
      summary.other.dppNilaiLain,
      summary.other.ppn,
      '',
    ]);
  }

  aoa.push([
    '',
    '',
    '',
    '',
    '',
    '',
    displayedTotal.label,
    displayedTotal.totals.hargaJual,
    displayedTotal.totals.dppNilaiLain,
    displayedTotal.totals.ppn,
    '',
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 10 } },
    { s: { r: totalRowIdx, c: 0 }, e: { r: totalRowIdx, c: 6 } },
    { s: { r: summaryStartIdx, c: 10 }, e: { r: aoa.length - 1, c: 10 } },
  ];

  ws['!cols'] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 42 },
    { wch: 24 },
    { wch: 13 },
    { wch: 8 },
    { wch: 14 },
    { wch: 24 },
    { wch: 22 },
    { wch: 18 },
    { wch: 38 },
  ];

  // Format numeric cells with comma decimals & preserve text formatting for NPWP/Nomor Faktur
  const numCols = [7, 8, 9];
  for (let r = 2; r < aoa.length; r++) {
    for (const c of numCols) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (ws[addr] && typeof ws[addr].v === 'number') {
        ws[addr].z = '#,##0.00';
      }
    }
    if (r < totalRowIdx) {
      for (const tc of [1, 3]) {
        const addr = XLSX.utils.encode_cell({ r, c: tc });
        if (ws[addr]) {
          ws[addr].t = 's';
          ws[addr].v = String(ws[addr].v ?? '');
        }
      }
    }
  }

  const sheetTabName =
    yearKey === 'all'
      ? `${kind === 'keluaran' ? 'FPK' : 'FPM'} Semua Tahun`
      : yearKey === 'draft'
      ? `${kind === 'keluaran' ? 'FPK' : 'FPM'} (Draft)`
      : `${kind === 'keluaran' ? 'FPK' : 'FPM'} ${yearKey}`;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetTabName.slice(0, 31));

  const yearSlug = yearKey === 'all' ? 'Semua_Tahun' : yearKey;
  const monthSlug = !monthFilter || monthFilter === 'ALL' ? 'Semua_Bulan' : monthFilter;
  const fileName = `Rekap_Faktur_Pajak_${kind === 'keluaran' ? 'Keluaran' : 'Masukan'}_${yearSlug}_${monthSlug}.xlsx`;
  XLSX.writeFile(wb, fileName);
}
