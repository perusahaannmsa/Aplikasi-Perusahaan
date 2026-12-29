import { AttendanceRecord, EmployeeLeaveLetter, Worker } from '../types';
import { normalizePersonName } from './loanUtils';
import { getHolidayDetails } from './holidayUtils';

export const DEFAULT_ANNUAL_LEAVE_QUOTA = 12;
export const STORAGE_KEY_ATTENDANCE_RECORDS = 'absensi_uang_makan_records';

export interface LeaveSignerColumn {
  key: 'pemohon' | 'mengetahui1' | 'mengetahui2' | 'menyetujui';
  label: string;
  name: string;
  role: string;
}

export interface UnexcusedAbsenceSummary {
  absenTanpaKeteranganDays: number;
  absenTanpaKeteranganDates: string[];
  manualCutiAbsenDays: number;
  manualCutiAbsenDates: string[];
  unfilledDays: number;
  unfilledDates: string[];
  totalTrackedCompanyDaysInYear: number;
  matchedWorkerId?: string;
}

export interface AnnualLeaveSummary {
  quota: number;
  usedLeaveDays: number;
  usedLettersCount: number;
  pendingLettersCount: number;
  absenTanpaKeteranganDays: number;
  absenTanpaKeteranganDates: string[];
  manualCutiAbsenDays: number;
  manualCutiAbsenDates: string[];
  unfilledDays: number;
  unfilledDates: string[];
  requestDays: number;
  rawRemaining: number;
  clampedRemaining: number;
}

export const getJakartaTodayIso = (): string => {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (_) {}
  return new Date().toISOString().slice(0, 10);
};

export const getHolidayName = (dateYmd: string): string | null => {
  return getHolidayDetails(dateYmd).holidayName;
};

export const isHolidayOrWeekend = (dateYmd: string): boolean => {
  return getHolidayDetails(dateYmd).isRedDate;
};

export const countWorkingDaysMonFri = (startIso?: string, endIso?: string): number => {
  if (!startIso || !endIso || !/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) {
    return 0;
  }
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return 0;

  const calendarDiff = Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  if (calendarDiff > 400) return calendarDiff;

  let working = 0;
  const cur = new Date(s);
  while (cur <= e) {
    const ymd = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(
      cur.getDate()
    ).padStart(2, '0')}`;
    if (!isHolidayOrWeekend(ymd)) {
      working++;
    }
    cur.setDate(cur.getDate() + 1);
  }
  return working > 0 ? working : calendarDiff;
};

export const expandDateRangeYmd = (startIso?: string, endIso?: string): string[] => {
  if (!startIso || !endIso || !/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) {
    return [];
  }
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return [];
  const diff = Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24));
  if (diff > 180) return [];
  const out: string[] = [];
  const cur = new Date(s);
  while (cur <= e) {
    const ymd = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(
      cur.getDate()
    ).padStart(2, '0')}`;
    if (!isHolidayOrWeekend(ymd)) {
      out.push(ymd);
    }
    cur.setDate(cur.getDate() + 1);
  }
  return out;
};

export const isLeaveLetterCountedAsUsed = (letter?: EmployeeLeaveLetter | null): boolean => {
  if (!letter || letter.isBlankTemplate) return false;
  const st = String(letter.status || '').trim();
  if (st === 'Ditolak' || st === 'Draft' || st === 'Menunggu Persetujuan') return false;
  if (letter.source === 'employee_link' && st !== 'Disetujui' && st !== 'Selesai') return false;
  return true;
};

export const getLocalAttendanceRecords = (): AttendanceRecord[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ATTENDANCE_RECORDS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const getSignerFlags = (letter: Partial<EmployeeLeaveLetter>) => {
  const hasExplicitFlags =
    typeof letter.showPemohonTtd === 'boolean' ||
    typeof letter.showMengetahui1 === 'boolean' ||
    typeof letter.showMengetahui2 === 'boolean' ||
    typeof letter.showMenyetujui === 'boolean';

  if (hasExplicitFlags) {
    return {
      showPemohonTtd: letter.showPemohonTtd !== false,
      showMengetahui1: letter.showMengetahui1 !== false,
      showMengetahui2: letter.showMengetahui2 !== false,
      showMenyetujui: letter.showMenyetujui !== false,
    };
  }

  if (typeof letter.signerCount === 'number') {
    const c = Math.max(0, Math.min(4, letter.signerCount));
    if (c === 0) {
      return { showPemohonTtd: false, showMengetahui1: false, showMengetahui2: false, showMenyetujui: false };
    }
    if (c === 1) {
      return { showPemohonTtd: false, showMengetahui1: false, showMengetahui2: false, showMenyetujui: true };
    }
    if (c === 2) {
      return { showPemohonTtd: true, showMengetahui1: false, showMengetahui2: false, showMenyetujui: true };
    }
    if (c === 3) {
      return { showPemohonTtd: true, showMengetahui1: true, showMengetahui2: false, showMenyetujui: true };
    }
  }

  return {
    showPemohonTtd: true,
    showMengetahui1: true,
    showMengetahui2: true,
    showMenyetujui: true,
  };
};

export const applySignerCountPreset = (
  letter: EmployeeLeaveLetter,
  count: 0 | 1 | 2 | 3 | 4
): EmployeeLeaveLetter => {
  const preset =
    count === 0
      ? { showPemohonTtd: false, showMengetahui1: false, showMengetahui2: false, showMenyetujui: false }
      : count === 1
      ? { showPemohonTtd: false, showMengetahui1: false, showMengetahui2: false, showMenyetujui: true }
      : count === 2
      ? { showPemohonTtd: true, showMengetahui1: false, showMengetahui2: false, showMenyetujui: true }
      : count === 3
      ? { showPemohonTtd: true, showMengetahui1: true, showMengetahui2: false, showMenyetujui: true }
      : { showPemohonTtd: true, showMengetahui1: true, showMengetahui2: true, showMenyetujui: true };

  return {
    ...letter,
    signerCount: count,
    ...preset,
  };
};

export const getActiveLeaveSigners = (letter: EmployeeLeaveLetter): LeaveSignerColumn[] => {
  const isBlank = Boolean(letter.isBlankTemplate);
  const flags = getSignerFlags(letter);
  const cols: LeaveSignerColumn[] = [];

  if (flags.showPemohonTtd) {
    const pemohonName =
      !isBlank && letter.tampilkanNamaPemohonDiTtd !== false && letter.namaKaryawan.trim()
        ? letter.namaKaryawan.trim()
        : '';
    const pemohonRole =
      !isBlank && letter.tampilkanNamaPemohonDiTtd !== false
        ? (letter.jabatanPemohon || letter.divisi || '').trim()
        : '';
    cols.push({
      key: 'pemohon',
      label: letter.labelPemohon?.trim() || 'Pemohon',
      name: pemohonName,
      role: pemohonRole,
    });
  }

  if (flags.showMengetahui1) {
    cols.push({
      key: 'mengetahui1',
      label: letter.mengetahui1Label?.trim() || 'Mengetahui',
      name: letter.mengetahui1Nama !== undefined ? letter.mengetahui1Nama : 'Sri Ekowati',
      role: letter.mengetahui1Jabatan !== undefined ? letter.mengetahui1Jabatan : 'Manager Keuangan',
    });
  }

  if (flags.showMengetahui2) {
    cols.push({
      key: 'mengetahui2',
      label: letter.mengetahui2Label?.trim() || 'Mengetahui',
      name: letter.mengetahui2Nama !== undefined ? letter.mengetahui2Nama : 'Harijon',
      role: letter.mengetahui2Jabatan !== undefined ? letter.mengetahui2Jabatan : 'Dir. Keuangan',
    });
  }

  if (flags.showMenyetujui) {
    cols.push({
      key: 'menyetujui',
      label: letter.menyetujuiLabel?.trim() || 'Menyetujui',
      name: letter.menyetujuiNama !== undefined ? letter.menyetujuiNama : 'H. Andi Nursyam Halid',
      role: letter.menyetujuiJabatan !== undefined ? letter.menyetujuiJabatan : 'Direktur Utama',
    });
  }

  return cols;
};

const isExcusedStatusText = (raw: string): boolean => {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return false;
  return ['sakit', 'izin', 'ijin', 'cuti', 'meeting', 'dinas', 'sppd', 'libur', 'wfh'].some((k) =>
    s.includes(k)
  );
};

const isDashOrEmptyStatus = (raw: string): boolean => {
  const s = String(raw || '').trim().toLowerCase();
  return !s || s === '-' || s === '–' || s === '—' || s === 'n/a';
};

const isExplicitUnexcusedStatus = (raw: string): boolean => {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return false;
  return s === 'alfa' || s === 'alpa' || s === 'alpha' || s === 'mangkir';
};

/**
 * Menghitung hari yang memotong jatah cuti tahunan dari data Absensi Harian:
 * - Ditandai `Cuti` di Absensi Harian
 * - Ditandai eksplisit `Alfa` / `Alpa` / `Alpha` / `Mangkir`
 * Tanda `-`, kosong, atau `Absen` tanpa tanda Alfa TIDAK dihitung dan TIDAK memotong jatah cuti.
 */
export const computeUnexcusedAbsencesForYear = (params: {
  worker?: Pick<Worker, 'id' | 'name' | 'deactivatedDate'> | null;
  workerName?: string;
  year: string;
  attendanceRecords: AttendanceRecord[];
  leaveLetters: EmployeeLeaveLetter[];
  excludeLetterId?: string;
  todayIso?: string;
}): UnexcusedAbsenceSummary => {
  const {
    worker,
    workerName = '',
    year,
    attendanceRecords = [],
    leaveLetters = [],
    excludeLetterId,
    todayIso = getJakartaTodayIso(),
  } = params;

  const targetName = normalizePersonName(worker?.name || workerName || '');
  const targetWorkerId = String(worker?.id || '').trim();

  if (!targetName && !targetWorkerId) {
    return {
      absenTanpaKeteranganDays: 0,
      absenTanpaKeteranganDates: [],
      manualCutiAbsenDays: 0,
      manualCutiAbsenDates: [],
      unfilledDays: 0,
      unfilledDates: [],
      totalTrackedCompanyDaysInYear: 0,
    };
  }

  const matchedRecord = attendanceRecords.find((r) => {
    if (!r) return false;
    if (targetWorkerId && String(r.workerId || '').trim() === targetWorkerId) return true;
    if (targetName && r.workerName && normalizePersonName(r.workerName) === targetName) return true;
    return false;
  });

  // 1. Kumpulkan tanggal yang sudah tercakup Surat Cuti yang sah (menghindari potong ganda)
  const coveredLeaveDates = new Set<string>();
  leaveLetters.forEach((l) => {
    if (!l || l.id === excludeLetterId || !isLeaveLetterCountedAsUsed(l)) return;
    if (normalizePersonName(l.namaKaryawan || '') !== targetName) return;
    const expanded = expandDateRangeYmd(l.tanggalMulai, l.tanggalSelesai);
    expanded.forEach((d) => {
      if (d.startsWith(`${year}-`)) coveredLeaveDates.add(d);
    });
  });

  // 2. Kumpulkan seluruh hari kerja aktif yang memang tercatat di Absensi Harian pada tahun target
  const companyActiveDates = new Set<string>();
  attendanceRecords.forEach((r) => {
    if (!r) return;
    Object.entries(r.attendance || {}).forEach(([d, val]) => {
      if (val === true && d.startsWith(`${year}-`) && d <= todayIso && !isHolidayOrWeekend(d)) {
        companyActiveDates.add(d);
      }
    });
    Object.entries(r.customStatus || {}).forEach(([d, val]) => {
      if (val && !isDashOrEmptyStatus(String(val)) && d.startsWith(`${year}-`) && d <= todayIso && !isHolidayOrWeekend(d)) {
        companyActiveDates.add(d);
      }
    });
  });

  if (!matchedRecord) {
    return {
      absenTanpaKeteranganDays: 0,
      absenTanpaKeteranganDates: [],
      manualCutiAbsenDays: 0,
      manualCutiAbsenDates: [],
      unfilledDays: 0,
      unfilledDates: [],
      totalTrackedCompanyDaysInYear: companyActiveDates.size,
    };
  }

  // Tanggal paling awal karyawan memiliki aktivitas di absensi (agar karyawan baru tidak terpotong bulan sebelum masuk)
  const workerKnownDates: string[] = [];
  Object.entries(matchedRecord.attendance || {}).forEach(([d, v]) => {
    if (v === true && /^\d{4}-\d{2}-\d{2}$/.test(d)) workerKnownDates.push(d);
  });
  Object.entries(matchedRecord.customStatus || {}).forEach(([d, v]) => {
    if (v && !isDashOrEmptyStatus(String(v)) && /^\d{4}-\d{2}-\d{2}$/.test(d)) workerKnownDates.push(d);
  });
  Object.keys(matchedRecord.dateUpdatedAt || {}).forEach((d) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) workerKnownDates.push(d);
  });
  workerKnownDates.sort();
  const workerEarliestInYear = workerKnownDates.find((d) => d.startsWith(`${year}-`)) || null;

  // Cek juga tanggal yang secara eksplisit ditandai Cuti / Alfa / Alpa pada record karyawan
  const candidateDates = new Set<string>(companyActiveDates);
  Object.entries(matchedRecord.customStatus || {}).forEach(([d, val]) => {
    if (val && !isDashOrEmptyStatus(String(val)) && d.startsWith(`${year}-`) && d <= todayIso && !isHolidayOrWeekend(d)) {
      candidateDates.add(d);
    }
  });

  const absenTanpaKeteranganDates: string[] = [];
  const manualCutiAbsenDates: string[] = [];
  const unfilledDates: string[] = [];
  const deactivatedDate = worker?.deactivatedDate && /^\d{4}-\d{2}-\d{2}$/.test(worker.deactivatedDate)
    ? worker.deactivatedDate
    : null;

  Array.from(candidateDates)
    .sort()
    .forEach((d) => {
      if (d > todayIso || isHolidayOrWeekend(d)) return;
      if (deactivatedDate && d >= deactivatedDate) return;
      if (coveredLeaveDates.has(d)) return;

      const isPresent = matchedRecord.attendance?.[d] === true;
      const customRaw = String(matchedRecord.customStatus?.[d] || '').trim();
      const customLower = customRaw.toLowerCase();
      const reasonRaw = String(matchedRecord.reasons?.[d] || '').trim();

      if (isPresent) return;

      if (customLower === 'cuti') {
        manualCutiAbsenDates.push(d);
        return;
      }

      if (isExcusedStatusText(customRaw) || isExcusedStatusText(reasonRaw)) {
        return;
      }

      if (isExplicitUnexcusedStatus(customRaw)) {
        absenTanpaKeteranganDates.push(d);
        return;
      }

      // Tanda "-", kosong, atau "Absen" biasa (bukan Alfa/Alpa) TIDAK memotong jatah cuti tahunan.
      if (workerEarliestInYear && d >= workerEarliestInYear && companyActiveDates.has(d)) {
        unfilledDates.push(d);
      }
    });

  return {
    absenTanpaKeteranganDays: absenTanpaKeteranganDates.length,
    absenTanpaKeteranganDates,
    manualCutiAbsenDays: manualCutiAbsenDates.length,
    manualCutiAbsenDates,
    unfilledDays: unfilledDates.length,
    unfilledDates,
    totalTrackedCompanyDaysInYear: companyActiveDates.size,
    matchedWorkerId: matchedRecord.workerId,
  };
};

export const computeAnnualLeaveSummary = (params: {
  worker?: Pick<Worker, 'id' | 'name' | 'deactivatedDate'> | null;
  workerName: string;
  year: string;
  quota?: number;
  requestDays?: number;
  leaveLetters: EmployeeLeaveLetter[];
  attendanceRecords: AttendanceRecord[];
  excludeLetterId?: string;
  todayIso?: string;
}): AnnualLeaveSummary => {
  const {
    worker,
    workerName,
    year,
    quota = DEFAULT_ANNUAL_LEAVE_QUOTA,
    requestDays = 0,
    leaveLetters = [],
    attendanceRecords = [],
    excludeLetterId,
    todayIso,
  } = params;

  const safeQuota = Number(quota) > 0 ? Number(quota) : DEFAULT_ANNUAL_LEAVE_QUOTA;
  const normApplicant = normalizePersonName(worker?.name || workerName || '');

  let usedLeaveDays = 0;
  let usedLettersCount = 0;
  let pendingLettersCount = 0;

  if (normApplicant) {
    leaveLetters.forEach((l) => {
      if (!l || l.id === excludeLetterId || l.isBlankTemplate) return;
      const lYear = (l.tanggalMulai || l.tanggalSurat || '').slice(0, 4);
      if (lYear !== year) return;
      if (normalizePersonName(l.namaKaryawan || '') !== normApplicant) return;

      if (l.status === 'Menunggu Persetujuan') {
        pendingLettersCount += 1;
        return;
      }

      if (!isLeaveLetterCountedAsUsed(l)) return;

      const daysTaken =
        typeof l.jumlahHariCuti === 'number' && l.jumlahHariCuti > 0
          ? l.jumlahHariCuti
          : countWorkingDaysMonFri(l.tanggalMulai, l.tanggalSelesai);
      usedLeaveDays += daysTaken;
      usedLettersCount += 1;
    });
  }

  const attendanceDeduction = computeUnexcusedAbsencesForYear({
    worker,
    workerName,
    year,
    attendanceRecords,
    leaveLetters,
    excludeLetterId,
    todayIso,
  });

  const totalUsed =
    usedLeaveDays +
    attendanceDeduction.absenTanpaKeteranganDays +
    attendanceDeduction.manualCutiAbsenDays;
  const safeRequestDays = Math.max(0, Number(requestDays) || 0);
  const rawRemaining = safeQuota - totalUsed - safeRequestDays;
  const clampedRemaining = Math.max(0, rawRemaining);

  return {
    quota: safeQuota,
    usedLeaveDays,
    usedLettersCount,
    pendingLettersCount,
    absenTanpaKeteranganDays: attendanceDeduction.absenTanpaKeteranganDays,
    absenTanpaKeteranganDates: attendanceDeduction.absenTanpaKeteranganDates,
    manualCutiAbsenDays: attendanceDeduction.manualCutiAbsenDays,
    manualCutiAbsenDates: attendanceDeduction.manualCutiAbsenDates,
    unfilledDays: attendanceDeduction.unfilledDays,
    unfilledDates: attendanceDeduction.unfilledDates,
    requestDays: safeRequestDays,
    rawRemaining,
    clampedRemaining,
  };
};
