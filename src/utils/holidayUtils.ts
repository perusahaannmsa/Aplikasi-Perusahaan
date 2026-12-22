/**
 * Indonesian Public Holidays & Weekend Checker Utility
 * Digunakan untuk validasi tanggal transaksi voucher kas, absensi harian, dan cuti karyawan.
 * Mendukung deteksi otomatis bergulir 2 tahun ke depan dari server/API kalender nasional Indonesia
 * yang disimpan di cache lokal sehingga tidak perlu pembaruan manual setiap tahun.
 */
import { apiFetch } from "./backendApi";

export type HolidayCategory = 'national' | 'cuti_bersama' | 'weekend' | 'workday';

export interface HolidayDetailInfo {
  dateYMD: string;
  isRedDate: boolean;
  isWeekend: boolean;
  isSunday: boolean;
  isSaturday: boolean;
  isNationalHoliday: boolean;
  isCutiBersama: boolean;
  category: HolidayCategory;
  shortLabel: string | null;
  holidayName: string | null;
  dayName: string;
  formattedDateIndonesian: string;
  reason: string | null;
}

export interface HolidayListEntry {
  dateYMD: string;
  dayName: string;
  name: string;
  category: 'national' | 'cuti_bersama';
  formattedDateIndonesian: string;
}

export interface HolidayCheckResult {
  isHolidayOrWeekend: boolean;
  isWeekend: boolean;
  isNationalHoliday: boolean;
  isCutiBersama?: boolean;
  category?: HolidayCategory;
  dayName: string;
  formattedDateIndonesian: string;
  reason: string | null;
  suggestedNextWorkday: string; // YYYY-MM-DD
  suggestedPrevWorkday: string; // YYYY-MM-DD
}

// Hari Libur Nasional Tahunan Tetap (Bulan-Tanggal: MM-DD)
export const FIXED_ANNUAL_HOLIDAYS: Record<string, string> = {
  "01-01": "Tahun Baru Masehi",
  "05-01": "Hari Buruh Internasional",
  "06-01": "Hari Lahir Pancasila",
  "08-17": "Hari Kemerdekaan Republik Indonesia",
  "12-25": "Hari Raya Natal",
};

// Database Hari Libur Nasional & Cuti Bersama Resmi Indonesia (Multi-Tahun)
export const NATIONAL_HOLIDAYS_INDONESIA: Record<string, string> = {
  // 2024
  "2024-01-01": "Tahun Baru 2024 Masehi",
  "2024-02-08": "Isra Mikraj Nabi Muhammad SAW",
  "2024-02-09": "Cuti Bersama Tahun Baru Imlek 2575",
  "2024-02-10": "Tahun Baru Imlek 2575 Kongzili",
  "2024-03-11": "Hari Suci Nyepi Tahun Baru Saka 1946",
  "2024-03-12": "Cuti Bersama Hari Suci Nyepi",
  "2024-03-29": "Wafat Yesus Kristus",
  "2024-03-31": "Hari Paskah",
  "2024-04-08": "Cuti Bersama Hari Raya Idul Fitri 1445 H",
  "2024-04-09": "Cuti Bersama Hari Raya Idul Fitri 1445 H",
  "2024-04-10": "Hari Raya Idul Fitri 1445 Hijriah",
  "2024-04-11": "Hari Raya Idul Fitri 1445 Hijriah",
  "2024-04-12": "Cuti Bersama Hari Raya Idul Fitri 1445 H",
  "2024-04-15": "Cuti Bersama Hari Raya Idul Fitri 1445 H",
  "2024-05-01": "Hari Buruh Internasional",
  "2024-05-09": "Kenaikan Yesus Kristus",
  "2024-05-10": "Cuti Bersama Kenaikan Yesus Kristus",
  "2024-05-23": "Hari Raya Waisak 2568 BE",
  "2024-05-24": "Cuti Bersama Hari Raya Waisak",
  "2024-06-01": "Hari Lahir Pancasila",
  "2024-06-17": "Hari Raya Idul Adha 1445 Hijriah",
  "2024-06-18": "Cuti Bersama Hari Raya Idul Adha",
  "2024-07-07": "Tahun Baru Islam 1446 Hijriah",
  "2024-08-17": "Hari Kemerdekaan RI Ke-79",
  "2024-09-16": "Maulid Nabi Muhammad SAW",
  "2024-12-25": "Hari Raya Natal",
  "2024-12-26": "Cuti Bersama Hari Raya Natal",

  // 2025 (SKB 3 Menteri Resmi)
  "2025-01-01": "Tahun Baru 2025 Masehi",
  "2025-01-27": "Isra Mikraj Nabi Muhammad SAW",
  "2025-01-28": "Cuti Bersama Tahun Baru Imlek 2576 Kongzili",
  "2025-01-29": "Tahun Baru Imlek 2576 Kongzili",
  "2025-03-28": "Cuti Bersama Hari Suci Nyepi (Tahun Baru Saka 1947)",
  "2025-03-29": "Hari Suci Nyepi (Tahun Baru Saka 1947)",
  "2025-03-31": "Hari Raya Idul Fitri 1446 Hijriah",
  "2025-04-01": "Hari Raya Idul Fitri 1446 Hijriah",
  "2025-04-02": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-03": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-04": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-07": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-18": "Wafat Yesus Kristus",
  "2025-04-20": "Kebangkitan Yesus Kristus (Paskah)",
  "2025-05-01": "Hari Buruh Internasional",
  "2025-05-12": "Hari Raya Waisak 2569 BE",
  "2025-05-13": "Cuti Bersama Hari Raya Waisak 2569 BE",
  "2025-05-29": "Kenaikan Yesus Kristus",
  "2025-05-30": "Cuti Bersama Kenaikan Yesus Kristus",
  "2025-06-01": "Hari Lahir Pancasila",
  "2025-06-06": "Hari Raya Idul Adha 1446 Hijriah",
  "2025-06-09": "Cuti Bersama Hari Raya Idul Adha 1446 H",
  "2025-06-27": "Tahun Baru Islam 1447 Hijriah",
  "2025-08-17": "Proklamasi Kemerdekaan RI Ke-80",
  "2025-09-05": "Maulid Nabi Muhammad SAW",
  "2025-12-25": "Kelahiran Yesus Kristus (Hari Raya Natal)",
  "2025-12-26": "Cuti Bersama Kelahiran Yesus Kristus (Natal)",

  // 2026 (SKB 3 Menteri Nomor 1497/2025, 2/2025, 5/2025 — Resmi)
  "2026-01-01": "Tahun Baru 2026 Masehi",
  "2026-01-16": "Isra Mikraj Nabi Muhammad SAW",
  "2026-02-16": "Cuti Bersama Tahun Baru Imlek 2577 Kongzili",
  "2026-02-17": "Tahun Baru Imlek 2577 Kongzili",
  "2026-03-18": "Cuti Bersama Hari Suci Nyepi (Tahun Baru Saka 1948)",
  "2026-03-19": "Hari Suci Nyepi (Tahun Baru Saka 1948)",
  "2026-03-20": "Cuti Bersama Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-21": "Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-22": "Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-23": "Cuti Bersama Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-24": "Cuti Bersama Hari Raya Idulfitri 1447 Hijriah",
  "2026-04-03": "Wafat Yesus Kristus (Jumat Agung)",
  "2026-04-05": "Kebangkitan Yesus Kristus (Paskah)",
  "2026-05-01": "Hari Buruh Internasional",
  "2026-05-14": "Kenaikan Yesus Kristus",
  "2026-05-15": "Cuti Bersama Kenaikan Yesus Kristus",
  "2026-05-27": "Hari Raya Iduladha 1447 Hijriah",
  "2026-05-28": "Cuti Bersama Hari Raya Iduladha 1447 Hijriah",
  "2026-05-31": "Hari Raya Waisak 2570 BE",
  "2026-06-01": "Hari Lahir Pancasila",
  "2026-06-16": "Tahun Baru Islam 1 Muharam 1448 Hijriah",
  "2026-08-17": "Proklamasi Kemerdekaan RI Ke-81",
  "2026-08-25": "Maulid Nabi Muhammad SAW",
  "2026-12-24": "Cuti Bersama Kelahiran Yesus Kristus (Natal)",
  "2026-12-25": "Kelahiran Yesus Kristus (Hari Raya Natal)",

  // 2027 (SKB 3 Menteri Nomor 1205/2026, 3/2026, 2/2026 — Resmi)
  "2027-01-01": "Tahun Baru 2027 Masehi",
  "2027-01-05": "Isra Mikraj Nabi Muhammad SAW 1448 H",
  "2027-02-05": "Cuti Bersama Tahun Baru Imlek 2578 Kongzili",
  "2027-02-06": "Tahun Baru Imlek 2578 Kongzili",
  "2027-03-08": "Hari Suci Nyepi (Tahun Baru Saka 1949)",
  "2027-03-09": "Cuti Bersama Hari Raya Idulfitri 1448 H",
  "2027-03-10": "Hari Raya Idulfitri 1448 Hijriah",
  "2027-03-11": "Hari Raya Idulfitri 1448 Hijriah",
  "2027-03-12": "Cuti Bersama Hari Raya Idulfitri 1448 H",
  "2027-03-15": "Cuti Bersama Hari Raya Idulfitri 1448 H",
  "2027-03-25": "Cuti Bersama Wafat Yesus Kristus",
  "2027-03-26": "Wafat Yesus Kristus",
  "2027-03-28": "Kebangkitan Yesus Kristus (Paskah)",
  "2027-05-01": "Hari Buruh Internasional",
  "2027-05-06": "Kenaikan Yesus Kristus",
  "2027-05-17": "Hari Raya Iduladha 1448 Hijriah",
  "2027-05-18": "Cuti Bersama Hari Raya Iduladha 1448 H",
  "2027-05-19": "Cuti Bersama Hari Raya Waisak 2571 BE",
  "2027-05-20": "Hari Raya Waisak 2571 BE",
  "2027-06-01": "Hari Lahir Pancasila",
  "2027-06-06": "Tahun Baru Islam 1 Muharam 1449 H",
  "2027-08-15": "Maulid Nabi Muhammad SAW",
  "2027-08-17": "Proklamasi Kemerdekaan RI Ke-82",
  "2027-12-24": "Cuti Bersama Kelahiran Yesus Kristus (Natal)",
  "2027-12-25": "Kelahiran Yesus Kristus (Hari Raya Natal)",
  "2027-12-26": "Isra Mikraj Nabi Muhammad SAW 1449 H",

  // 2028
  "2028-01-01": "Tahun Baru 2028 Masehi",
  "2028-01-26": "Tahun Baru Imlek 2579 Kongzili",
  "2028-02-23": "Isra Mikraj Nabi Muhammad SAW",
  "2028-02-28": "Hari Raya Idul Fitri 1449 Hijriah",
  "2028-02-29": "Hari Raya Idul Fitri 1449 Hijriah",
  "2028-03-17": "Hari Suci Nyepi Tahun Baru Saka 1950",
  "2028-04-14": "Wafat Yesus Kristus",
  "2028-05-01": "Hari Buruh Internasional",
  "2028-05-09": "Hari Raya Waisak 2572 BE",
  "2028-05-25": "Kenaikan Yesus Kristus",
  "2028-06-01": "Hari Lahir Pancasila",
  "2028-06-05": "Hari Raya Idul Adha 1449 Hijriah",
  "2028-06-25": "Tahun Baru Islam 1450 Hijriah",
  "2028-08-17": "Hari Kemerdekaan RI Ke-83",
  "2028-09-03": "Maulid Nabi Muhammad SAW",
  "2028-12-25": "Hari Raya Natal",

  // 2029
  "2029-01-01": "Tahun Baru 2029 Masehi",
  "2029-02-13": "Tahun Baru Imlek 2580 Kongzili",
  "2029-02-16": "Hari Raya Idul Fitri 1450 Hijriah",
  "2029-02-17": "Hari Raya Idul Fitri 1450 Hijriah",
  "2029-03-15": "Hari Suci Nyepi Tahun Baru Saka 1951",
  "2029-03-30": "Wafat Yesus Kristus",
  "2029-05-01": "Hari Buruh Internasional",
  "2029-05-10": "Kenaikan Yesus Kristus",
  "2029-05-25": "Hari Raya Idul Adha 1450 Hijriah",
  "2029-05-27": "Hari Raya Waisak 2573 BE",
  "2029-06-01": "Hari Lahir Pancasila",
  "2029-06-14": "Tahun Baru Islam 1451 Hijriah",
  "2029-08-17": "Hari Kemerdekaan RI Ke-84",
  "2029-08-23": "Maulid Nabi Muhammad SAW",
  "2029-12-25": "Hari Raya Natal",

  // 2030
  "2030-01-01": "Tahun Baru 2030 Masehi",
  "2030-02-02": "Tahun Baru Imlek 2581 Kongzili",
  "2030-02-05": "Hari Raya Idul Fitri 1451 Hijriah",
  "2030-02-06": "Hari Raya Idul Fitri 1451 Hijriah",
  "2030-03-05": "Hari Suci Nyepi Tahun Baru Saka 1952",
  "2030-04-19": "Wafat Yesus Kristus",
  "2030-05-01": "Hari Buruh Internasional",
  "2030-05-30": "Kenaikan Yesus Kristus",
  "2030-06-01": "Hari Lahir Pancasila",
  "2030-08-17": "Hari Kemerdekaan RI Ke-85",
  "2030-12-25": "Hari Raya Natal",
};

// Tahun yang sudah terverifikasi SKB 3 Menteri resmi di kode bawaan
export const OFFICIAL_BUILTIN_YEARS = new Set<number>([2024, 2025, 2026, 2027]);

const DYNAMIC_HOLIDAY_CACHE_KEY = "nmsa_dynamic_holidays_v1";
const CLIENT_SYNC_TTL_MS = 30 * 24 * 60 * 60 * 1000; // Auto-cek ulang tiap 30 hari atau saat tahun baru masuk rentang 2 tahun ke depan

export interface DynamicHolidayCacheMeta {
  holidays: Record<string, string>;
  lastSyncedAt: string | null;
  lastSyncedMs: number;
  nextAutoCheckAt: string | null;
  coveredYears: number[];
  onlineOfficialYears: number[];
  sources: string[];
  schemaVersion: number;
}

export interface HolidaySyncStatus {
  lastSyncedAt: string | null;
  nextAutoCheckAt: string | null;
  rollingStartYear: number;
  rollingEndYear: number;
  coveredYears: number[];
  onlineOfficialYears: number[];
  sources: string[];
  totalDynamicDates: number;
  updatedCount?: number;
  ok: boolean;
  message?: string;
}

let dynamicCacheLoaded = false;
let dynamicCache: DynamicHolidayCacheMeta = {
  holidays: {},
  lastSyncedAt: null,
  lastSyncedMs: 0,
  nextAutoCheckAt: null,
  coveredYears: [],
  onlineOfficialYears: [],
  sources: [],
  schemaVersion: 1,
};

const holidayListeners = new Set<() => void>();
let inFlightHolidaySync: Promise<HolidaySyncStatus> | null = null;
let lastFailedSyncAttemptMs = 0;
const FAILED_SYNC_COOLDOWN_MS = 10 * 60 * 1000;

function notifyHolidayListeners(): void {
  holidayListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeHolidayUpdates(listener: () => void): () => void {
  holidayListeners.add(listener);
  return () => {
    holidayListeners.delete(listener);
  };
}

function getCurrentJakartaYearClient(): number {
  try {
    const str = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
    }).format(new Date());
    const y = Number(str);
    if (Number.isFinite(y) && y >= 2020) return y;
  } catch {
    // fallback
  }
  return new Date().getFullYear();
}

function normalizeYmdClient(rawKey: string): string | null {
  const clean = String(rawKey || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  if (/^\d{8}$/.test(clean)) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
  }
  const m = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return null;
}

function ensureDynamicCacheLoaded(): DynamicHolidayCacheMeta {
  if (dynamicCacheLoaded) return dynamicCache;
  dynamicCacheLoaded = true;
  if (typeof window === "undefined") return dynamicCache;
  try {
    const raw = window.localStorage.getItem(DYNAMIC_HOLIDAY_CACHE_KEY);
    if (!raw) return dynamicCache;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.holidays === "object" && parsed.holidays !== null) {
      dynamicCache = {
        holidays: parsed.holidays,
        lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : null,
        lastSyncedMs: Number(parsed.lastSyncedMs || 0),
        nextAutoCheckAt: typeof parsed.nextAutoCheckAt === "string" ? parsed.nextAutoCheckAt : null,
        coveredYears: Array.isArray(parsed.coveredYears)
          ? parsed.coveredYears.map(Number).filter(Number.isFinite)
          : [],
        onlineOfficialYears: Array.isArray(parsed.onlineOfficialYears)
          ? parsed.onlineOfficialYears.map(Number).filter(Number.isFinite)
          : [],
        sources: Array.isArray(parsed.sources) ? parsed.sources.map(String) : [],
        schemaVersion: 1,
      };
    }
  } catch {
    // ignore storage errors
  }
  return dynamicCache;
}

function persistDynamicCache(next: DynamicHolidayCacheMeta): void {
  dynamicCache = next;
  dynamicCacheLoaded = true;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DYNAMIC_HOLIDAY_CACHE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  notifyHolidayListeners();
}

function getMergedHolidayName(dateYMD: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYMD)) return null;
  const cache = ensureDynamicCacheLoaded();
  const year = Number(dateYMD.slice(0, 4));
  const builtinName = NATIONAL_HOLIDAYS_INDONESIA[dateYMD] || null;
  const onlineName = cache.holidays[dateYMD] || null;

  if (OFFICIAL_BUILTIN_YEARS.has(year)) {
    // 2024–2027: Utamakan redaksi resmi SKB 3 Menteri bawaan, tapi tetap terima tambahan tanggal baru dari online
    if (builtinName) return builtinName;
    if (onlineName) return onlineName;
  } else {
    // 2028+: Utamakan data SKB resmi yang terdeteksi otomatis secara online dibanding estimasi statis
    if (onlineName) return onlineName;
    if (builtinName) return builtinName;
  }

  const mmdd = dateYMD.slice(5);
  return FIXED_ANNUAL_HOLIDAYS[mmdd] || null;
}

function getMergedHolidayEntriesForYear(year: number): Map<string, string> {
  const cache = ensureDynamicCacheLoaded();
  const prefix = `${year}-`;
  const map = new Map<string, string>();
  const isOfficialBuiltin = OFFICIAL_BUILTIN_YEARS.has(year);

  if (isOfficialBuiltin) {
    Object.entries(NATIONAL_HOLIDAYS_INDONESIA).forEach(([ymd, name]) => {
      if (ymd.startsWith(prefix)) map.set(ymd, name);
    });
    Object.entries(cache.holidays).forEach(([ymd, name]) => {
      if (ymd.startsWith(prefix) && !map.has(ymd)) map.set(ymd, name);
    });
  } else {
    Object.entries(NATIONAL_HOLIDAYS_INDONESIA).forEach(([ymd, name]) => {
      if (ymd.startsWith(prefix)) map.set(ymd, name);
    });
    Object.entries(cache.holidays).forEach(([ymd, name]) => {
      if (ymd.startsWith(prefix)) map.set(ymd, name);
    });
  }

  Object.entries(FIXED_ANNUAL_HOLIDAYS).forEach(([mmdd, name]) => {
    const ymd = `${year}-${mmdd}`;
    if (!map.has(ymd)) map.set(ymd, name);
  });

  return map;
}

export function getHolidayYearSourceInfo(year: number): {
  status: 'official_builtin' | 'auto_online' | 'projected_fixed';
  label: string;
  description: string;
} {
  const cache = ensureDynamicCacheLoaded();
  if (OFFICIAL_BUILTIN_YEARS.has(year)) {
    return {
      status: 'official_builtin',
      label: 'SKB 3 Menteri Resmi',
      description: `Data resmi pemerintah tahun ${year} + deteksi otomatis revisi/cuti bersama baru.`,
    };
  }
  if (cache.onlineOfficialYears.includes(year)) {
    return {
      status: 'auto_online',
      label: 'Deteksi Otomatis Online',
      description: `Tanggal libur nasional & cuti bersama ${year} ditarik otomatis dari kalender Indonesia online.`,
    };
  }
  return {
    status: 'projected_fixed',
    label: 'Otomatis + Estimasi',
    description: `Hari libur tetap nasional & estimasi ${year}. Akan otomatis diperbarui saat SKB resmi diterbitkan.`,
  };
}

export function getHolidaySyncStatus(): HolidaySyncStatus {
  const cache = ensureDynamicCacheLoaded();
  const currentYear = getCurrentJakartaYearClient();
  const rollingEndYear = currentYear + 2;
  const coveredSet = new Set<number>([...OFFICIAL_BUILTIN_YEARS, ...cache.coveredYears]);
  return {
    lastSyncedAt: cache.lastSyncedAt,
    nextAutoCheckAt: cache.nextAutoCheckAt,
    rollingStartYear: currentYear,
    rollingEndYear,
    coveredYears: Array.from(coveredSet).sort((a, b) => a - b),
    onlineOfficialYears: cache.onlineOfficialYears,
    sources: cache.sources.length > 0 ? cache.sources : ['builtin-skb'],
    totalDynamicDates: Object.keys(cache.holidays).length,
    ok: true,
  };
}

async function fetchDirectGuangreiFallback(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      "https://raw.githubusercontent.com/guangrei/Json-Indonesia-holidays/master/calendar.json",
      { signal: controller.signal }
    );
    if (!res.ok) return out;
    const raw = await res.json();
    if (!raw || typeof raw !== "object") return out;
    for (const [k, v] of Object.entries(raw)) {
      const ymd = normalizeYmdClient(k);
      if (!ymd || !v || typeof v !== "object") continue;
      const entry = v as any;
      const summary = Array.isArray(entry.summary)
        ? entry.summary.filter(Boolean).join(" / ")
        : typeof entry.summary === "string"
        ? entry.summary
        : typeof entry.name === "string"
        ? entry.name
        : "";
      const cleanName = String(summary || "").trim();
      if (!cleanName) continue;
      if (entry.holiday === true || entry.is_national_holiday === true || cleanName.toLowerCase().includes("cuti bersama")) {
        out[ymd] = cleanName;
      }
    }
  } catch {
    // offline or blocked
  } finally {
    clearTimeout(timer);
  }
  return out;
}

/**
 * Sinkronisasi otomatis hari libur nasional & cuti bersama Indonesia secara bergulir
 * untuk rentang 2 tahun ke depan (tahun ini s/d tahun + 2).
 * Aman dipanggil saat aplikasi dibuka: hanya menghubungi server jika cache > 30 hari,
 * tahun dalam rentang 2 tahun ke depan belum tercakup, atau force = true.
 */
export async function syncFutureHolidaysFromServer(options?: {
  force?: boolean;
  targetYear?: number;
}): Promise<HolidaySyncStatus> {
  if (typeof window === "undefined") {
    return getHolidaySyncStatus();
  }

  const currentYear = getCurrentJakartaYearClient();
  const fromYear = Math.min(currentYear, options?.targetYear || currentYear);
  const toYear = Math.max(currentYear + 2, options?.targetYear || currentYear);
  const cache = ensureDynamicCacheLoaded();
  const now = Date.now();

  const neededYears: number[] = [];
  for (let y = fromYear; y <= toYear; y++) neededYears.push(y);

  const isFresh =
    cache.lastSyncedMs > 0 &&
    now - cache.lastSyncedMs < CLIENT_SYNC_TTL_MS &&
    neededYears.every((y) => cache.coveredYears.includes(y) || OFFICIAL_BUILTIN_YEARS.has(y));

  if (!options?.force && isFresh) {
    return getHolidaySyncStatus();
  }

  if (!options?.force && lastFailedSyncAttemptMs > 0 && now - lastFailedSyncAttemptMs < FAILED_SYNC_COOLDOWN_MS) {
    return getHolidaySyncStatus();
  }

  if (inFlightHolidaySync) {
    return inFlightHolidaySync;
  }

  inFlightHolidaySync = (async (): Promise<HolidaySyncStatus> => {
    const query = `/api/holidays?from=${fromYear - 1}&to=${toYear}${options?.force ? "&force=1" : ""}`;
    try {
      const res = await apiFetch(query);
      if (res.ok) {
        const data = await res.json();
        const incomingRaw: Record<string, string> =
          data?.rawOnlineHolidays && typeof data.rawOnlineHolidays === "object"
            ? data.rawOnlineHolidays
            : data?.holidays && typeof data.holidays === "object"
            ? data.holidays
            : {};

        const mergedHolidays: Record<string, string> = { ...cache.holidays };
        let updatedCount = 0;
        Object.entries(incomingRaw).forEach(([k, v]) => {
          const ymd = normalizeYmdClient(k);
          const name = String(v || "").trim();
          if (!ymd || !name) return;
          if (mergedHolidays[ymd] !== name) updatedCount++;
          mergedHolidays[ymd] = name;
        });

        const nextCache: DynamicHolidayCacheMeta = {
          holidays: mergedHolidays,
          lastSyncedAt: typeof data?.fetchedAt === "string" ? data.fetchedAt : new Date(now).toISOString(),
          lastSyncedMs: now,
          nextAutoCheckAt:
            typeof data?.nextAutoCheckAt === "string"
              ? data.nextAutoCheckAt
              : new Date(now + CLIENT_SYNC_TTL_MS).toISOString(),
          coveredYears: Array.isArray(data?.coveredYears)
            ? Array.from(new Set([...data.coveredYears.map(Number).filter(Number.isFinite), ...neededYears])).sort((a, b) => a - b)
            : Array.from(new Set([...cache.coveredYears, ...neededYears])).sort((a, b) => a - b),
          onlineOfficialYears: Array.isArray(data?.onlineOfficialYears)
            ? data.onlineOfficialYears.map(Number).filter(Number.isFinite).sort((a: number, b: number) => a - b)
            : cache.onlineOfficialYears,
          sources: Array.isArray(data?.sources) ? data.sources.map(String) : ["server-api"],
          schemaVersion: 1,
        };

        persistDynamicCache(nextCache);
        return {
          ...getHolidaySyncStatus(),
          updatedCount,
          ok: true,
          message:
            updatedCount > 0
              ? `Berhasil memperbarui ${updatedCount} tanggal libur nasional/cuti bersama.`
              : `Kalender libur nasional sudah terbaru (cakupan otomatis ${currentYear}–${currentYear + 2}).`,
        };
      }
    } catch {
      // Fallback to direct GitHub Raw JSON if backend endpoint is temporarily unreachable
    }

    const fallbackOnline = await fetchDirectGuangreiFallback();
    const fallbackCount = Object.keys(fallbackOnline).length;
    if (fallbackCount > 0) {
      const mergedHolidays: Record<string, string> = { ...cache.holidays };
      let updatedCount = 0;
      const yearCounts = new Map<number, number>();

      Object.entries(fallbackOnline).forEach(([ymd, name]) => {
        if (mergedHolidays[ymd] !== name) updatedCount++;
        mergedHolidays[ymd] = name;
        const y = Number(ymd.slice(0, 4));
        if (Number.isFinite(y)) yearCounts.set(y, (yearCounts.get(y) || 0) + 1);
      });

      const onlineOfficialYears = Array.from(yearCounts.entries())
        .filter(([, count]) => count >= 8)
        .map(([y]) => y)
        .sort((a, b) => a - b);

      const nextCache: DynamicHolidayCacheMeta = {
        holidays: mergedHolidays,
        lastSyncedAt: new Date(now).toISOString(),
        lastSyncedMs: now,
        nextAutoCheckAt: new Date(now + CLIENT_SYNC_TTL_MS).toISOString(),
        coveredYears: Array.from(new Set([...cache.coveredYears, ...onlineOfficialYears, ...neededYears])).sort((a, b) => a - b),
        onlineOfficialYears: Array.from(new Set([...cache.onlineOfficialYears, ...onlineOfficialYears])).sort((a, b) => a - b),
        sources: ["github-indonesia-holidays"],
        schemaVersion: 1,
      };

      persistDynamicCache(nextCache);
      return {
        ...getHolidaySyncStatus(),
        updatedCount,
        ok: true,
        message: `Sinkronisasi cadangan berhasil (${fallbackCount} tanggal libur nasional dimuat).`,
      };
    }

    lastFailedSyncAttemptMs = now;
    return {
      ...getHolidaySyncStatus(),
      updatedCount: 0,
      ok: false,
      message: "Tidak dapat menjangkau sumber online. Menggunakan kalender SKB & hari libur tetap bawaan.",
    };
  })().finally(() => {
    inFlightHolidaySync = null;
  });

  return inFlightHolidaySync;
}

const INDONESIAN_DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const INDONESIAN_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

/**
 * Format string tanggal YYYY-MM-DD ke "Hari, DD Bulan YYYY"
 */
export function formatDateWithDayIndonesian(dateYMD: string): string {
  if (!dateYMD) return '';
  const parts = dateYMD.split('-').map(Number);
  if (parts.length !== 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) {
    return dateYMD;
  }
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (isNaN(d.getTime())) return dateYMD;
  const dayName = INDONESIAN_DAYS[d.getDay()];
  const dayNum = parts[2];
  const monthName = INDONESIAN_MONTHS[parts[1] - 1] || '';
  const yearNum = parts[0];
  return `${dayName}, ${dayNum} ${monthName} ${yearNum}`;
}

/**
 * Helper untuk konversi objek Date lokal ke YYYY-MM-DD string
 */
export function dateToYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Mengembalikan detail lengkap hari libur nasional, cuti bersama, dan akhir pekan Indonesia.
 */
export function getHolidayDetails(dateYMD: string): HolidayDetailInfo {
  const empty: HolidayDetailInfo = {
    dateYMD: dateYMD || '',
    isRedDate: false,
    isWeekend: false,
    isSunday: false,
    isSaturday: false,
    isNationalHoliday: false,
    isCutiBersama: false,
    category: 'workday',
    shortLabel: null,
    holidayName: null,
    dayName: '',
    formattedDateIndonesian: dateYMD || '',
    reason: null,
  };
  if (!dateYMD) return empty;
  const parts = dateYMD.split('-').map(Number);
  if (parts.length !== 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) {
    return empty;
  }

  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (isNaN(d.getTime())) return empty;

  const dayIndex = d.getDay();
  const dayName = INDONESIAN_DAYS[dayIndex] || '';
  const formattedDate = formatDateWithDayIndonesian(dateYMD);
  const isSunday = dayIndex === 0;
  const isSaturday = dayIndex === 6;
  const isWeekend = isSunday || isSaturday;

  let holidayName: string | null = getMergedHolidayName(dateYMD);
  let isNationalHoliday = false;
  let isCutiBersama = false;

  if (holidayName) {
    isCutiBersama = holidayName.toLowerCase().includes('cuti bersama');
    isNationalHoliday = !isCutiBersama;
  }

  const category: HolidayCategory = isNationalHoliday
    ? 'national'
    : isCutiBersama
    ? 'cuti_bersama'
    : isWeekend
    ? 'weekend'
    : 'workday';

  const shortLabel = isNationalHoliday
    ? 'Libur Nasional'
    : isCutiBersama
    ? 'Cuti Bersama'
    : isWeekend
    ? 'Akhir Pekan'
    : null;

  let reason: string | null = null;
  if (isCutiBersama && isWeekend) {
    reason = `${dayName} & ${holidayName}`;
  } else if (isCutiBersama) {
    reason = `${holidayName}`;
  } else if (isNationalHoliday && isWeekend) {
    reason = `${dayName} & Hari Libur Nasional (${holidayName})`;
  } else if (isNationalHoliday) {
    reason = `Hari Libur Nasional (${holidayName})`;
  } else if (isSunday) {
    reason = `Hari Minggu (Akhir Pekan)`;
  } else if (isSaturday) {
    reason = `Hari Sabtu (Akhir Pekan)`;
  }

  return {
    dateYMD,
    isRedDate: isWeekend || isNationalHoliday || isCutiBersama,
    isWeekend,
    isSunday,
    isSaturday,
    isNationalHoliday,
    isCutiBersama,
    category,
    shortLabel,
    holidayName,
    dayName,
    formattedDateIndonesian: formattedDate,
    reason,
  };
}

/**
 * Daftar seluruh Hari Libur Nasional & Cuti Bersama pada bulan tertentu (0-indexed month)
 */
export function getHolidaysForMonth(year: number, monthIndex0: number): HolidayListEntry[] {
  const prefix = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}-`;
  const yearEntries = getMergedHolidayEntriesForYear(year);
  const list: HolidayListEntry[] = [];
  yearEntries.forEach((name, dateYMD) => {
    if (!dateYMD.startsWith(prefix)) return;
    const info = getHolidayDetails(dateYMD);
    list.push({
      dateYMD,
      dayName: info.dayName,
      name,
      category: info.isCutiBersama ? 'cuti_bersama' : 'national',
      formattedDateIndonesian: info.formattedDateIndonesian,
    });
  });
  return list.sort((a, b) => a.dateYMD.localeCompare(b.dateYMD));
}

/**
 * Daftar seluruh Hari Libur Nasional & Cuti Bersama dalam satu tahun penuh
 */
export function getHolidaysForYear(year: number): HolidayListEntry[] {
  const yearEntries = getMergedHolidayEntriesForYear(year);
  const list: HolidayListEntry[] = [];
  yearEntries.forEach((name, dateYMD) => {
    const info = getHolidayDetails(dateYMD);
    list.push({
      dateYMD,
      dayName: info.dayName,
      name,
      category: info.isCutiBersama ? 'cuti_bersama' : 'national',
      formattedDateIndonesian: info.formattedDateIndonesian,
    });
  });
  return list.sort((a, b) => a.dateYMD.localeCompare(b.dateYMD));
}

/**
 * Cek apakah sebuah tanggal tertentu adalah hari libur (Sabtu, Minggu, Libur Nasional, atau Cuti Bersama)
 */
export function checkIsHolidayOrWeekend(dateYMD: string): HolidayCheckResult {
  const detail = getHolidayDetails(dateYMD);
  if (!dateYMD || !detail.dayName) {
    return {
      isHolidayOrWeekend: false,
      isWeekend: false,
      isNationalHoliday: false,
      isCutiBersama: false,
      category: 'workday',
      dayName: detail.dayName,
      formattedDateIndonesian: detail.formattedDateIndonesian,
      reason: null,
      suggestedNextWorkday: '',
      suggestedPrevWorkday: '',
    };
  }

  return {
    isHolidayOrWeekend: detail.isRedDate,
    isWeekend: detail.isWeekend,
    isNationalHoliday: detail.isNationalHoliday,
    isCutiBersama: detail.isCutiBersama,
    category: detail.category,
    dayName: detail.dayName,
    formattedDateIndonesian: detail.formattedDateIndonesian,
    reason: detail.reason,
    suggestedNextWorkday: getNextWorkday(dateYMD),
    suggestedPrevWorkday: getPreviousWorkday(dateYMD),
  };
}

/**
 * Mencari hari kerja berikutnya (bukan Sabtu, Minggu, atau Tanggal Merah)
 */
export function getNextWorkday(startDateYMD: string): string {
  const parts = startDateYMD.split('-').map(Number);
  if (parts.length !== 3) return startDateYMD;
  
  let current = new Date(parts[0], parts[1] - 1, parts[2]);
  // Cek hingga 14 hari ke depan
  for (let i = 1; i <= 14; i++) {
    current.setDate(current.getDate() + 1);
    const ymd = dateToYMD(current);
    const day = current.getDay();
    const isWk = day === 0 || day === 6;
    const isNat = Boolean(getMergedHolidayName(ymd));
    if (!isWk && !isNat) {
      return ymd;
    }
  }
  return startDateYMD;
}

/**
 * Mencari hari kerja sebelumnya (bukan Sabtu, Minggu, atau Tanggal Merah)
 */
export function getPreviousWorkday(startDateYMD: string): string {
  const parts = startDateYMD.split('-').map(Number);
  if (parts.length !== 3) return startDateYMD;
  
  let current = new Date(parts[0], parts[1] - 1, parts[2]);
  // Cek hingga 14 hari ke belakang
  for (let i = 1; i <= 14; i++) {
    current.setDate(current.getDate() - 1);
    const ymd = dateToYMD(current);
    const day = current.getDay();
    const isWk = day === 0 || day === 6;
    const isNat = Boolean(getMergedHolidayName(ymd));
    if (!isWk && !isNat) {
      return ymd;
    }
  }
  return startDateYMD;
}

/**
 * Mendapatkan tanggal default untuk transaksi baru:
 * Jika hari ini adalah hari libur atau akhir pekan, kembalikan hari kerja terdekat yang valid.
 */
export function getDefaultTransactionDate(): { dateYMD: string; wasAdjusted: boolean; originalDateReason: string | null } {
  const today = new Date();
  const todayYMD = dateToYMD(today);
  const check = checkIsHolidayOrWeekend(todayYMD);
  
  if (check.isHolidayOrWeekend) {
    // Jika hari ini libur, defaultkan ke hari kerja sebelumnya (misal Jumat jika Sabtu/Minggu)
    // agar pembukuan tidak melompati tanggal berjalan, atau hari kerja berikutnya jika awal pekan
    return {
      dateYMD: check.suggestedPrevWorkday || todayYMD,
      wasAdjusted: true,
      originalDateReason: check.reason
    };
  }

  return {
    dateYMD: todayYMD,
    wasAdjusted: false,
    originalDateReason: null
  };
}
