import React, { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { PettyCashHoldersModal } from "./PettyCashHoldersModal";
import { 
  Calendar, 
  Users, 
  CheckSquare, 
  FileText, 
  CloudUpload, 
  Download, 
  DownloadCloud,
  Plus, 
  Trash, 
  Edit, 
  Settings, 
  CheckCircle, 
  CheckCircle2,
  MoreVertical,
  X,
  ShieldCheck,
  Sun,
  AlertCircle, 
  Search, 
  TrendingUp, 
  TrendingDown, 
  DollarSign, 
  FolderPlus, 
  ArrowRight,
  Paperclip,
  ExternalLink,
  Database,
  Building,
  Globe,
  Upload,
  RefreshCw,
  LogOut,
  HelpCircle,
  FileCheck,
  Phone,
  MessageSquare,
  Lock,
  Unlock,
  Copy,
  Check,
  MapPin,
  AlertTriangle,
  User,
  Camera,
  CreditCard,
  Pencil,
  Image,
  Folder,
  LayoutDashboard,
  BarChart3,
  Clock,
  Zap,
  ChevronDown,
  ChevronUp,
  Cpu,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  PenTool,
  Activity,
  Briefcase,
  Building2,
  UserX,
  UserCheck,
  FileSignature
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { Worker, AttendanceRecord, WeeklyReport, PettyCashReport, PettyCashTransaction, TransactionType, BankStatementReport, Submission, EmployeePrivateProfile } from "../types";
import { INITIAL_WORKERS, INDONESIAN_DAYS, COMMON_CATEGORIES } from "../constantsAbsen";
import { triggerExcelDownload } from "../lib/excelGenerator";
import { triggerAttendanceExcelDownload, printWeeklyReportPDF, generateAttendanceExcelBlob, isWorkerIncludedForWeek } from "../lib/attendanceSheetGenerator";
import { getOrCreateFolder, getOrCreateNestedFolder, uploadFileToDrive, exportAttendanceToGoogleSheet } from "../lib/googleWorkspaceAbsen";
import { initAuth, googleSignIn, googleSignOut, getFreshGoogleToken, saveGoogleToken, saveAttendanceToFirestore, loadAttendanceFromFirestore, subscribeToAttendanceFromFirestore, clearLegacyAbsenRecordsForDates, hasLocalAttendanceCache, getAttendanceLastSyncAt, loadWorkersFromFirestore, saveWorkerToFirestore, saveWorkerToFirestoreWithStatus, deleteWorkerFromFirestore, deleteWorkerFromFirestoreWithStatus, syncWorkerIdChangesToFirestoreWithStatus, type WorkerFirestoreWriteResult, saveWorkersListToFirestore, subscribeToWorkersMasterFromFirestore, mergeWorkerListsSafely, getDeletedWorkerIds, saveDeletedWorkerIds, addDeletedWorkerId, removeDeletedWorkerId, hasAbsenAuthUser, saveDriveBackupSettingsToFirestore, loadDriveBackupSettingsFromFirestore } from "../lib/firebaseAbsen";
import { saveSubmissionToFirestore, saveAbsenDataToFirestore, ensureValidDriveToken, getActiveGoogleDriveAccount, getConnectedDrives, getStoredGoogleDriveToken, getMasterDriveEmail, executeDriveApiWithAutoRefresh, getOrRenewDriveToken, triggerGoogleDriveAutoRefresh, isFirestoreQuotaExceeded, markFirestoreQuotaExceeded, isFirestorePermissionDenied, markFirestorePermissionDenied, isFirestorePermissionError, getFirestoreQuotaMetrics, FirestoreQuotaMetrics, LOCKED_MASTER_DRIVE_EMAIL, getFirebaseAuthIdToken } from "../firebase";
import { googleDriveAutoBackup, BackupSyncLog, DriveAutoBackupSettings } from "../utils/googleDriveAutoBackup";
import { SignaturePad } from "./SignaturePad";
import { OnlineSignatureModal } from "./OnlineSignatureModal";
import { SelfSigningPortal } from "./SelfSigningPortal";
import { CopyAttendanceModal } from "./CopyAttendanceModal";
import { EmployeeActivityView, type EditableCellStatus } from "./EmployeeActivityView";
import { EmployeePrivateProfileModal } from "./EmployeePrivateProfileModal";
import { EmploymentContractModal, type NewEmployeeOnboardingDraft } from "./EmploymentContractModal";
import { getHolidayDetails, subscribeHolidayUpdates, syncFutureHolidaysFromServer } from "../utils/holidayUtils";
import { getDynamicReminderMessage } from "../utils/reminderMessageGenerator";
import { apiFetch } from "../utils/backendApi";
import { useWhatsAppBaileys, sendViaBaileys, triggerBaileysReminder } from "../utils/whatsappBaileys";
import {
  PettyCashCustodiansConfig,
  DEFAULT_LAPANGAN_ROLES,
  loadPettyCashCustodians,
  savePettyCashCustodians,
  getAllPettyCashHolders,
  getLapanganWorkerRole,
  isLapanganWorkerActive
} from "../utils/pettyCashCustodians";

// Utility to format Date as local YYYY-MM-DD
function formatLocalYYYYMMDD(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

type LocalRecordModification = {
  timestamp: number;
  workerId: string;
  date: string;
  isPresent?: boolean;
  customStatus?: "Sakit" | "Izin" | "Cuti" | "Meeting";
  reason?: string;
};

// Authoritative timestamp-aware merge for attendance records across local, server & Firestore
function mergeAttendanceRecordsAuthoritatively(
  localList: AttendanceRecord[],
  incomingList: AttendanceRecord[],
  options?: {
    localMods?: Map<string, LocalRecordModification>;
    localImmunityMs?: number;
    authoritativeCloud?: boolean;
    allowedWorkerIds?: Set<string>;
    deletedWorkerIds?: string[];
  }
): AttendanceRecord[] {
  const now = Date.now();
  const immunityMs = options?.localImmunityMs ?? 15000;
  const deletedSet = new Set(options?.deletedWorkerIds || []);
  const map = new Map<string, AttendanceRecord>();

  (localList || []).forEach((r) => {
    if (!r?.workerId || deletedSet.has(r.workerId)) return;
    if (options?.allowedWorkerIds && !options.allowedWorkerIds.has(r.workerId)) return;
    map.set(r.workerId, {
      ...r,
      attendance: { ...(r.attendance || {}) },
      dateUpdatedAt: { ...(r.dateUpdatedAt || {}) },
      customStatus: { ...(r.customStatus || {}) } as Record<string, "Sakit" | "Izin" | "Meeting">,
      reasons: { ...(r.reasons || {}) },
      signatures: { ...(r.signatures || {}) },
    });
  });

  (incomingList || []).forEach((r) => {
    if (!r?.workerId || deletedSet.has(r.workerId)) return;
    if (options?.allowedWorkerIds && !options.allowedWorkerIds.has(r.workerId)) return;
    const existing = map.get(r.workerId);
    if (!existing) {
      const cleanAtt: Record<string, boolean> = {};
      if (r.attendance) {
        Object.entries(r.attendance).forEach(([d, val]) => {
          if (val === true) cleanAtt[d] = true;
        });
      }
      map.set(r.workerId, {
        ...r,
        attendance: cleanAtt,
        dateUpdatedAt: { ...(r.dateUpdatedAt || {}) },
        customStatus: { ...(r.customStatus || {}) } as Record<string, "Sakit" | "Izin" | "Meeting">,
        reasons: { ...(r.reasons || {}) },
        signatures: { ...(r.signatures || {}) },
      });
      return;
    }

    const mergedAtt: Record<string, boolean> = { ...(existing.attendance || {}) };
    const mergedDateUpdatedAt: { [date: string]: number } = { ...(existing.dateUpdatedAt || {}) };
    const mergedCust = { ...(existing.customStatus || {}) } as Record<string, any>;
    const mergedReasons = { ...(existing.reasons || {}) };

    const allDates = new Set([
      ...Object.keys(existing.attendance || {}),
      ...Object.keys(existing.dateUpdatedAt || {}),
      ...Object.keys(existing.customStatus || {}),
      ...Object.keys(r.attendance || {}),
      ...Object.keys(r.dateUpdatedAt || {}),
      ...Object.keys(r.customStatus || {}),
    ]);

    allDates.forEach((d) => {
      const modKey = `${r.workerId}_${d}`;
      const mod = options?.localMods?.get(modKey);
      const incomingDateTs = Number(r.dateUpdatedAt?.[d] || 0);
      const localDateTs = Number(existing.dateUpdatedAt?.[d] || 0);

      if (mod && now - mod.timestamp < immunityMs && mod.timestamp >= incomingDateTs) {
        return;
      }

      const incomingPresent = r.attendance?.[d] === true;
      const incomingCust = r.customStatus?.[d];
      const incomingReason = r.reasons?.[d];

      if (incomingDateTs > localDateTs) {
        if (incomingPresent) mergedAtt[d] = true;
        else delete mergedAtt[d];

        if (incomingCust) mergedCust[d] = incomingCust;
        else delete mergedCust[d];

        if (incomingReason) mergedReasons[d] = incomingReason;
        else delete mergedReasons[d];

        mergedDateUpdatedAt[d] = incomingDateTs;
      } else if (localDateTs > incomingDateTs) {
        // Keep newer local cell state (including recent local unchecks)
      } else {
        // Both localDateTs and incomingDateTs are 0 (un-timestamped / legacy / self-attend):
        // NEVER delete existing attendance; preserve union of both sources
        if (incomingPresent) mergedAtt[d] = true;
        if (incomingCust && !mergedCust[d]) mergedCust[d] = incomingCust;
        if (incomingReason && !mergedReasons[d]) mergedReasons[d] = incomingReason;
      }
    });

    existing.attendance = mergedAtt;
    existing.dateUpdatedAt = mergedDateUpdatedAt;
    existing.customStatus = mergedCust as Record<string, "Sakit" | "Izin" | "Meeting">;
    existing.reasons = mergedReasons;
    if (r.signatures) {
      existing.signatures = { ...(existing.signatures || {}), ...r.signatures };
    }
    if (r.dailyAllowance) existing.dailyAllowance = r.dailyAllowance;
    if (r.allowanceRate) existing.allowanceRate = r.allowanceRate;
  });

  return Array.from(map.values());
}

function syncWeeklyReportsWithAttendance(
  reports: WeeklyReport[],
  updatedRecords: AttendanceRecord[],
  editedDates: string[],
  globalAllowance: number = 25000
): WeeklyReport[] {
  if (!Array.isArray(reports) || reports.length === 0 || !editedDates || editedDates.length === 0) {
    return reports;
  }
  const recordByWorker = new Map(updatedRecords.map((rec) => [rec.workerId, rec]));
  let changed = false;

  const nextReports = reports.map((rep) => {
    if (!rep?.weekStartDate || !rep?.weekEndDate) return rep;
    const overlappingDates = editedDates.filter(
      (d) => d >= rep.weekStartDate && d <= rep.weekEndDate
    );
    if (overlappingDates.length === 0) return rep;

    changed = true;
    const baseRecords = Array.isArray(rep.records) ? [...rep.records] : [];
    const seenWorkers = new Set<string>();

    const nextRepRecords = baseRecords.map((rr) => {
      seenWorkers.add(rr.workerId);
      const latest = recordByWorker.get(rr.workerId);
      if (!latest) return rr;

      const nextAtt: Record<string, boolean> = { ...(rr.attendance || {}) };
      const nextCust: Record<string, any> = { ...(rr.customStatus || {}) };
      const nextReasons: Record<string, string> = { ...(rr.reasons || {}) };

      overlappingDates.forEach((d) => {
        if (latest.attendance?.[d] === true) {
          nextAtt[d] = true;
        } else {
          delete nextAtt[d];
        }
        if (latest.customStatus?.[d]) {
          nextCust[d] = latest.customStatus[d];
        } else {
          delete nextCust[d];
        }
        if (latest.reasons?.[d]) {
          nextReasons[d] = latest.reasons[d];
        } else {
          delete nextReasons[d];
        }
      });

      return {
        ...rr,
        attendance: nextAtt,
        customStatus: nextCust,
        reasons: nextReasons,
      };
    });

    updatedRecords.forEach((latest) => {
      if (!seenWorkers.has(latest.workerId)) {
        const nextAtt: Record<string, boolean> = {};
        const nextCust: Record<string, any> = {};
        const nextReasons: Record<string, string> = {};
        overlappingDates.forEach((d) => {
          if (latest.attendance?.[d] === true) nextAtt[d] = true;
          if (latest.customStatus?.[d]) nextCust[d] = latest.customStatus[d];
          if (latest.reasons?.[d]) nextReasons[d] = latest.reasons[d];
        });
        const hasWeekData =
          Object.keys(nextAtt).length > 0 ||
          Object.keys(nextCust).length > 0 ||
          Object.keys(nextReasons).length > 0;
        if (hasWeekData) {
          nextRepRecords.push({
            ...latest,
            attendance: nextAtt,
            customStatus: nextCust,
            reasons: nextReasons,
          });
        }
      }
    });

    const totalCost = nextRepRecords.reduce((sum, rec) => {
      const presentDays = Object.keys(rec.attendance || {}).filter(
        (k) =>
          rec.attendance?.[k] === true &&
          k >= rep.weekStartDate &&
          k <= rep.weekEndDate &&
          (!rec.customStatus ||
            (rec.customStatus[k] !== "Meeting" &&
              rec.customStatus[k] !== "Izin" &&
              rec.customStatus[k] !== "Sakit" &&
              rec.customStatus[k] !== "Cuti"))
      ).length;
      return sum + presentDays * (rec.dailyAllowance || globalAllowance);
    }, 0);

    return {
      ...rep,
      totalAmount: totalCost,
      records: nextRepRecords,
    };
  });

  return changed ? nextReports : reports;
}

// Extract Year and Month Name in Indonesian with 01-12 prefix from a period or date string
function parseYearAndMonthFromPeriod(periodText: string): { targetYear: string; targetMonth: string } {
  const cleanPeriod = periodText || "";
  
  // 1. Try to extract 4-digit year
  const yearMatch = cleanPeriod.match(/\b(20\d{2})\b/);
  const targetYear = yearMatch ? yearMatch[1] : new Date().getFullYear().toString();
  
  // 2. Try to extract Indonesian month name
  const monthsIndo = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni", 
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  
  let monthIdx = -1;
  for (let i = 0; i < monthsIndo.length; i++) {
    if (cleanPeriod.toLowerCase().includes(monthsIndo[i].toLowerCase())) {
      monthIdx = i;
      break;
    }
  }
  
  // 3. If still empty, check English months
  if (monthIdx === -1) {
    const monthsEng = [
      "January", "February", "March", "April", "May", "June", 
      "July", "August", "September", "October", "November", "December"
    ];
    monthIdx = monthsEng.findIndex(m => cleanPeriod.toLowerCase().includes(m.toLowerCase()));
  }

  // 4. Check ISO numeric formats e.g. 2026-08 or 08/2026
  if (monthIdx === -1) {
    const isoMatch = cleanPeriod.match(/\b20\d{2}[-/](0[1-9]|1[0-2])\b/) || cleanPeriod.match(/\b(0[1-9]|1[0-2])[-/](20\d{2})\b/);
    if (isoMatch) {
      const num = parseInt(isoMatch[1] || isoMatch[2], 10);
      if (num >= 1 && num <= 12) monthIdx = num - 1;
    }
  }
  
  if (monthIdx === -1) {
    monthIdx = new Date().getMonth();
  }

  const monthNum = String(monthIdx + 1).padStart(2, "0");
  const targetMonth = `${monthNum} - ${monthsIndo[monthIdx]}`; // e.g. "08 - Agustus"
  
  return { targetYear, targetMonth };
}

// Dynamic, multi-format WhatsApp Attendance Reminder Generator (24 Distinct Layouts, Day-of-Week & Time-of-Day Aware)
function getDeterministicReminderMessage(name: string, workerId: string, url: string): string {
  return getDynamicReminderMessage(name, workerId, url);
}

// Helper to sort transactions putting "Saldo Awal" at the very top, and then the rest by date ascending
function sortTransactionsWithSaldoAwalFirst(txs: PettyCashTransaction[]): PettyCashTransaction[] {
  const isSaldoAwal = (t: PettyCashTransaction) => 
    (t.category === "Saldo Awal" || 
     t.description.toLowerCase().includes("saldo awal"));

  const saldoAwalTxs = txs.filter(isSaldoAwal);
  const otherTxs = txs.filter(t => !isSaldoAwal(t));

  // Sort other transactions by date ascending
  otherTxs.sort((a, b) => {
    const dateA = new Date(a.date).getTime();
    const dateB = new Date(b.date).getTime();
    if (isNaN(dateA)) return 1;
    if (isNaN(dateB)) return -1;
    return dateA - dateB;
  });

  return [...saldoAwalTxs, ...otherTxs];
}

// Helper to generate deterministic daily pin
function getAutomaticDailyPin(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const dateStr = `${year}-${month}-${day}`;
  
  let hash = 0;
  for (let i = 0; i < dateStr.length; i++) {
    hash = dateStr.charCodeAt(i) + ((hash << 5) - hash);
  }
  const pin = Math.abs(hash % 9000) + 1000; // 4-digit PIN between 1000 and 9999
  return String(pin);
}

// Utility to get current week's Monday and Friday dates
function getWeekRange(dateInput: Date) {
  const d = new Date(dateInput);
  const day = d.getDay();
  // Adjust so day 1 is Monday
  const diffToMonday = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diffToMonday));
  monday.setHours(0, 0, 0, 0);

  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  friday.setHours(23, 59, 59, 999);

  return {
    monday: formatLocalYYYYMMDD(monday),
    friday: formatLocalYYYYMMDD(friday),
  };
}

// Utility to get beautiful Indonesian date string
function getIndonesianDateStr(dateInput: Date): string {
  const days = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  const months = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  const dayName = days[dateInput.getDay()];
  const dateNum = dateInput.getDate();
  const monthName = months[dateInput.getMonth()];
  const yearNum = dateInput.getFullYear();
  return `${dayName}, ${dateNum} ${monthName} ${yearNum}`;
}

// Dynamic templates for "Already Attended Today" notification (20+ Unique variants per day & per employee)
const ALREADY_ATTENDED_TEMPLATES = [
  (name: string) => ({
    title: "Presensi Hari Ini Sudah Terverifikasi!",
    statusBadge: "Hadir • Wisma NH Pasar Minggu",
    message: `Terima kasih banyak, *${name}*! Data kehadiran Anda untuk hari ini telah resmi tercatat di dashboard kantor. Selamat bekerja dan utamakan keselamatan serta kesehatan! ✨💼`,
    tip: "Uang makan harian Anda telah terakumulasi secara otomatis di sistem rekap."
  }),
  (name: string) => ({
    title: "Terima Kasih Atas Kehadiran Anda!",
    statusBadge: "Sudah Check-In Hari Ini",
    message: `Halo *${name}*, Anda sudah melakukan presensi hari ini. Terima kasih atas kedisiplinan Anda datang langsung ke area kantor Wisma NH Pasar Minggu. Selamat bertugas! ☀️🚀`,
    tip: "Anda tidak perlu melakukan absen ulang melalui link ini untuk hari ini."
  }),
  (name: string) => ({
    title: "Kehadiran Berhasil Tercatat",
    statusBadge: "Terdaftar di System Admin",
    message: `Yth. *${name}*, sistem mencatat Anda sudah sukses menyelesaikan absen mandiri. Terima kasih telah hadir tepat waktu. Tetap semangat dan jaga stamina sepanjang hari! 💪🏢`,
    tip: "Laporan kehadiran Anda sudah langsung diperbarui untuk Mandor dan Admin."
  }),
  (name: string) => ({
    title: "Presensi Harian Lengkap",
    statusBadge: "Tercatat di Wisma NH",
    message: `Selamat bertugas *${name}*! Catatan kehadiran dan uang makan Anda sudah terekam aman. Terima kasih banyak atas dedikasi dan kontribusi Anda hari ini! 🏆✨`,
    tip: "Catatan ini sudah otomatis tercetak di daftar kehadiran harian."
  }),
  (name: string) => ({
    title: "Absensi Anda Sudah Aktif",
    statusBadge: "Presensi Mandiri Selesai",
    message: `Salam semangat *${name}*! Absen Anda hari ini sudah terekam sempurna. Terima kasih telah hadir di kantor Wisma NH Pasar Minggu dan siap memberikan performa terbaik! 🤝❤️`,
    tip: "Terima kasih atas kerja sama dan kedisiplinan Anda dalam melakukan absensi."
  }),
  (name: string) => ({
    title: "Status: SUDAH TERDRAFT HADIR",
    statusBadge: "Laporan Lokasi Valid",
    message: `Halo *${name}*! Presensi Anda hari ini sudah diterima oleh sistem. Terima kasih telah melakukan absen secara fisik di area kantor. Selamat menjalankan aktivitas pekerjaan Anda! 📈💼`,
    tip: "Catatan uang makan harian Anda aman dan dapat dicek oleh bagian keuangan."
  }),
  (name: string) => ({
    title: "Data Presensi Telah Masuk",
    statusBadge: "Absen Sukses Terverifikasi",
    message: `Pemberitahuan untuk *${name}*: Absensi harian Anda sudah selesai diproses. Terima kasih atas kehadiran Anda di kantor Wisma NH Pasar Minggu. Mari kita capai hasil kerja yang maksimal! 🔥🏢`,
    tip: "Tautan ini dapat ditutup. Besok Anda dapat melakukan absen kembali saat tiba di kantor."
  }),
  (name: string) => ({
    title: "Terima Kasih, Presensi Diterima!",
    statusBadge: "Kehadiran Tervalidasi",
    message: `Terima kasih, *${name}*! Kehadiran Anda hari ini telah terverifikasi secara resmi. Selamat melanjutkan aktivitas kerja dan selalu utamakan kondisi kesehatan tubuh! 🌟🏼`,
    tip: "Sistem mendeteksi dan mengunci titik kehadiran Anda secara akurat."
  }),
  (name: string) => ({
    title: "Konfirmasi Kehadiran Kantor",
    statusBadge: "Selesai • Wisma NH",
    message: `Yth. Rekan *${name}*, terima kasih sudah melakukan presensi hari ini. Kehadiran Anda di kantor sangat berharga demi kelancaran operasional tim. Selamat bekerja! 💼🏛️`,
    tip: "Rekapan harian Anda sudah siap untuk rekap bulanan/mingguan."
  }),
  (name: string) => ({
    title: "Pencatatan Hari Ini Selesai",
    statusBadge: "Terhubung ke Admin",
    message: `Semangat pagi *${name}*! Absensi kehadiran uang makan Anda hari ini telah tercatat. Terima kasih telah hadir secara langsung di kantor Wisma NH Pasar Minggu! 🌈👍`,
    tip: "Sistem telah memverifikasi lokasi dan jadwal Anda."
  }),
  (name: string) => ({
    title: "Laporan Presensi Sah & Valid 💎",
    statusBadge: "Sistem Terverifikasi",
    message: `Salam profesional *${name}*! Kehadiran Anda telah divalidasi oleh GPS Kantor Wisma NH Pasar Minggu. Selamat bekerja dan sukses untuk seluruh target hari ini! 🎯🚀`,
    tip: "Presensi Anda terlindungi oleh sistem keamanan verifikasi lokasi."
  }),
  (name: string) => ({
    title: "Apresiasi Kehadiran Kerja 🌟",
    statusBadge: "Kedisiplinan Terdaftar",
    message: `Terima kasih atas komitmen Anda, *${name}*! Kehadiran tepat waktu Anda adalah teladan bagi tim. Selamat menuntaskan agenda tugas dengan hasil memuaskan! 🏅👏`,
    tip: "Data log absensi tersimpan otomatis di pelaporan admin harian."
  }),
  (name: string) => ({
    title: "Selamat Bekerja, Rekan Kerja! ☕",
    statusBadge: "Presensi Terekam Perusahaan",
    message: `Halo *${name}*, proses check-in Anda sukses tanpa kendala. Terima kasih atas kehadiran Anda di Wisma NH Pasar Minggu. Mari jalani hari dengan energi positif! ⚡😃`,
    tip: "Sistem tidak memerlukan tindakan tambahan dari Anda hari ini."
  }),
  (name: string) => ({
    title: "Verifikasi Kehadiran Sukses ✨",
    statusBadge: "Status: Hadir Lapangan",
    message: `Kepada *${name}*, laporan kehadiran Anda telah terdaftar sempurna. Terima kasih atas kerja keras serta integritas Anda setiap hari! 🛡️💼`,
    tip: "Anda dapat menutup tautan ini dan melanjutkan aktivitas pekerjaan Anda."
  }),
  (name: string) => ({
    title: "Presensi Anda Aktif & Terkunci 🔐",
    statusBadge: "Laporan Harian Sah",
    message: `Hai *${name}*! Sistem mendeteksi Anda telah menyelesaikan presensi harian. Terima kasih telah hadir langsung di kantor Wisma NH. Selamat bertugas! 🚀🌟`,
    tip: "Tunjangan harian Anda telah dihitung secara otomatis oleh sistem."
  }),
  (name: string) => ({
    title: "Terima Kasih Atas Kedisiplinan Anda! 👏",
    statusBadge: "Presensi Mandiri Terpapar",
    message: `Yth. *${name}*, terima kasih sudah melakukan presensi hari ini. Kehadiran Anda di lokasi kantor sangat berarti bagi kemajuan bersama. Selamat bekerja! 🏢💐`,
    tip: "Tautan ini aman dan dapat diakses kembali kapan saja untuk melihat status."
  }),
  (name: string) => ({
    title: "Rekapitulasi Kehadiran Selesai 📊",
    statusBadge: "Data Terhubung Real-Time",
    message: `Selamat pagi/siang *${name}*! Kehadiran Anda sudah terekam di server rekap absensi. Terima kasih atas antusiasme dan kerja keras Anda hari ini! 🔥🌱`,
    tip: "Admin dan Mandor telah menerima pemberitahuan kehadiran Anda."
  }),
  (name: string) => ({
    title: "Salam Semangat Kerja! ☀️",
    statusBadge: "Sertifikasi Absen Sukses",
    message: `Halo *${name}*! Presensi mandiri Anda hari ini berhasil diverifikasi. Terima kasih atas kehadiran Anda di kantor Wisma NH Pasar Minggu. Jaga kesehatanselalu! 🍀💪`,
    tip: "Halaman ini merupakan bukti sah kehadiran harian Anda."
  })
];

export function getDynamicAlreadyAttendedInfo(name: string, workerId: string, dateYMD: string) {
  let hash = 0;
  const seed = `${workerId}_${dateYMD}_thankyou_v3_solvers`;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % ALREADY_ATTENDED_TEMPLATES.length;
  return ALREADY_ATTENDED_TEMPLATES[index](name || "Karyawan");
}

export function renderFormattedText(text: string) {
  const parts = text.split("*");
  return parts.map((part, index) => {
    if (index % 2 === 1) {
      return <strong key={index} className="text-white font-bold">{part}</strong>;
    }
    return part;
  });
}

// Fixed annual recurring holidays (MM-DD) for perpetual years (2026, 2027, 2028, 2029, 2030, etc.)
const FIXED_ANNUAL_HOLIDAYS_CLIENT: Record<string, string> = {
  "01-01": "Tahun Baru Masehi",
  "05-01": "Hari Buruh Internasional",
  "06-01": "Hari Lahir Pancasila",
  "08-17": "Hari Kemerdekaan Republik Indonesia",
  "12-25": "Hari Raya Natal",
};

// Fallback list of major national holidays in Indonesia (Multi-Year 2026-2032)
const FALLBACK_HOLIDAYS_CLIENT: Record<string, string> = {
  // 2026
  "2026-01-01": "Tahun Baru 2026 Masehi",
  "2026-01-29": "Tahun Baru Imlek 2577 Kongzili",
  "2026-02-15": "Isra Mikraj Nabi Muhammad SAW",
  "2026-03-11": "Hari Suci Nyepi Tahun Baru Saka 1948",
  "2026-03-20": "Wafat Yesus Kristus & Hari Raya Idul Fitri 1447 Hijriah",
  "2026-03-21": "Hari Raya Idul Fitri 1447 Hijriah",
  "2026-03-22": "Hari Raya Idul Fitri 1447 Hijriah",
  "2026-04-03": "Wafat Yesus Kristus",
  "2026-05-01": "Hari Buruh Internasional",
  "2026-05-14": "Kenaikan Yesus Kristus",
  "2026-05-27": "Hari Raya Waisak 2570 BE",
  "2026-05-28": "Hari Raya Idul Adha 1447 Hijriah",
  "2026-06-01": "Hari Lahir Pancasila",
  "2026-06-16": "Tahun Baru Islam 1448 Hijriah",
  "2026-08-17": "Hari Kemerdekaan Republik Indonesia",
  "2026-08-25": "Maulid Nabi Muhammad SAW",
  "2026-12-25": "Hari Raya Natal",
  // 2027
  "2027-01-01": "Tahun Baru 2027 Masehi",
  "2027-02-06": "Isra Mikraj Nabi Muhammad SAW",
  "2027-02-17": "Tahun Baru Imlek 2578 Kongzili",
  "2027-03-11": "Hari Suci Nyepi Tahun Baru Saka 1949",
  "2027-03-26": "Wafat Yesus Kristus",
  "2027-03-28": "Kenaikan Yesus Kristus",
  "2027-04-09": "Hari Raya Idul Fitri 1448 Hijriah",
  "2027-04-10": "Hari Raya Idul Fitri 1448 Hijriah",
  "2027-05-01": "Hari Buruh Internasional",
  "2027-05-20": "Hari Raya Waisak 2571 BE",
  "2027-05-27": "Kenaikan Yesus Kristus",
  "2027-06-01": "Hari Lahir Pancasila",
  "2027-06-16": "Hari Raya Idul Adha 1448 Hijriah",
  "2027-07-06": "Tahun Baru Islam 1449 Hijriah",
  "2027-08-17": "Hari Kemerdekaan Republik Indonesia",
  "2027-09-15": "Maulid Nabi Muhammad SAW",
  "2027-12-25": "Hari Raya Natal",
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
  "2028-08-17": "Hari Kemerdekaan Republik Indonesia",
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
  "2029-05-27": "Hari Raya Waisak 2573 BE",
  "2029-05-25": "Hari Raya Idul Adha 1450 Hijriah",
  "2029-06-01": "Hari Lahir Pancasila",
  "2029-06-14": "Tahun Baru Islam 1451 Hijriah",
  "2029-08-17": "Hari Kemerdekaan Republik Indonesia",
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
  "2030-08-17": "Hari Kemerdekaan Republik Indonesia",
  "2030-12-25": "Hari Raya Natal",
};

export function checkIsHolidayOrWeekendClient(dateYMD: string): { isHoliday: boolean; reason: string | null } {
  const detail = getHolidayDetails(dateYMD);
  return {
    isHoliday: detail.isRedDate,
    reason: detail.reason,
  };
}

// Dynamic templates for "Holiday / Tanggal Merah" notification (20+ Unique variants per day & per employee)
const HOLIDAY_TEMPLATES = [
  (name: string, dateStr: string, reason: string) => ({
    title: "Hari Ini Adalah Hari Libur! 🌴",
    statusBadge: "Tanggal Merah • Bebas Absen",
    message: `Halo *${name}*, hari ini (*${reason}*) adalah tanggal merah/hari libur resmi. Anda tidak perlu mengisi absensi mandiri. Selamat berlibur dan selamat beristirahat bersama keluarga tercinta! ☕✨`,
    tip: "Presensi harian dan tunjangan kerja Anda tetap aman. Sistem otomatis mencatat hari ini sebagai libur nasional."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Selamat Beristirahat di Hari Libur! ☀️",
    statusBadge: "Libur Resmi • Akhir Pekan",
    message: `Yth. *${name}*, hari ini (*${reason}*) adalah hari libur. Tidak ada kewajiban absen di lokasi kantor Wisma NH Pasar Minggu. Gunakan waktu ini untuk menikmati momen santai bersama kerabat! 🎉🏡`,
    tip: "Tautan absensi ini akan otomatis aktif kembali pada hari kerja berikutnya."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Pemberitahuan Hari Libur Kerja 🏖️",
    statusBadge: "Kalender Resmi: Libur",
    message: `Salam hangat *${name}*! Hari ini (*${reason}*) dinyatakan sebagai hari libur di kalender kerja. Terima kasih atas kerja keras Anda di hari-hari sebelumnya, selamat beristirahat! 🌟🏼`,
    tip: "Data absensi Anda tetap bersih dan rekap harian telah disesuaikan secara otomatis."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Informasi Tanggal Merah 📅",
    statusBadge: "Tanggal Merah Terdeteksi",
    message: `Halo *${name}*, sistem mendeteksi hari ini adalah *${reason}*. Seluruh kegiatan presensi mandiri ditiadakan. Selamat berlibur dan jaga selalu kondisi kesehatan Anda! ❤️🎈`,
    tip: "Halaman ini aman untuk ditutup. Nikmati waktu istirahat Anda sepenuhnya."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Selamat Hari Libur! 🎉",
    statusBadge: "Tidak Perlu Absen Hari Ini",
    message: `Kepada *${name}*, hari ini (*${reason}*) merupakan hari libur. Tidak diperlukan verifikasi lokasi GPS di hari libur. Sampai jumpa di hari kerja berikutnya dengan semangat baru! 🚀🔥`,
    tip: "Kewajiban absen akan kembali berlaku pada hari kerja resmi berikutnya."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Hari Libur Nasional / Akhir Pekan ☕",
    statusBadge: "Status: Hari Libur",
    message: `Halo *${name}*! Hari ini (*${reason}*) adalah hari libur. Terima kasih atas dedikasi kerja Anda, manfaatkan hari libur ini untuk recharge energi dan berkumpul dengan keluarga! 🌸🤝`,
    tip: "Sistem rekap absensi tidak akan menghitung hari ini sebagai tidak hadir."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Momen Santai Bersama Keluarga 🏡",
    statusBadge: "Bebas Tugas Hari Ini",
    message: `Selamat berlibur *${name}*! Kalender hari ini menandakan (*${reason}*). Tidak ada kewajiban presensi mandiri. Nikmati waktu luang dengan penuh kebahagiaan! 🌈✨`,
    tip: "Sistem otomatis mengecualikan jadwal presensi di hari libur resmi."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Hari Libur Terkonfirmasi 🌺",
    statusBadge: "Hari Libur Terdaftar",
    message: `Salam hangat untuk *${name}*! Hari ini (*${reason}*) adalah tanggal merah nasional. Selamat beristirahat dan memulihkan stamina sebelum kembali beraktivitas! 🍀☕`,
    tip: "Segala kewajiban absen dan verifikasi lokasi ditiadakan hari ini."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Pesan Spesial Hari Libur 🎈",
    statusBadge: "Bebas Absensi Harian",
    message: `Kepada Rekan *${name}*, hari ini adalah (*${reason}*). Nikmati hari libur ini dengan tenang, seluruh catatan presensi Anda dalam keadaan aman dan tertata. 🎈🤝`,
    tip: "Halaman ini dapat langsung Anda tutup."
  }),
  (name: string, dateStr: string, reason: string) => ({
    title: "Waktunya Recharging Energi! 🔋",
    statusBadge: "Libur Operasional",
    message: `Halo *${name}*! Hari ini (*${reason}*) adalah hari libur resmi kantor. Terima kasih atas performa luar biasa Anda di hari-hari kerja, selamat menikmati liburan! 🚀🥳`,
    tip: "Absensi mandiri akan dibuka kembali pada hari kerja normal mendatang."
  })
];

export function getDynamicHolidayInfo(name: string, workerId: string, dateYMD: string, reason: string) {
  let hash = 0;
  const seed = `${workerId}_${dateYMD}_holiday_notif_v3_multiyear`;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % HOLIDAY_TEMPLATES.length;
  return HOLIDAY_TEMPLATES[index](name || "Karyawan", dateYMD, reason || "Hari Libur");
}

// Helper to deduplicate weekly reports by period (weekStartDate) and sort newest -> oldest
export function deduplicateWeeklyReports(reports: WeeklyReport[]): WeeklyReport[] {
  if (!Array.isArray(reports)) return [];
  const map = new Map<string, WeeklyReport>();
  reports.forEach((r) => {
    if (!r) return;
    const periodKey = r.weekStartDate ? `${r.weekStartDate}_${r.weekEndDate || ''}` : (r.id || '');
    if (!periodKey) return;
    const existing = map.get(periodKey);
    if (!existing) {
      map.set(periodKey, r);
    } else {
      // If two records share the same period, keep the newer submission but merge links/data
      const timeExisting = new Date(existing.submittedAt || 0).getTime();
      const timeCurrent = new Date(r.submittedAt || 0).getTime();
      const [newer, older] = timeCurrent >= timeExisting ? [r, existing] : [existing, r];
      map.set(periodKey, {
        ...newer,
        id: newer.id || older.id,
        records: (newer.records && newer.records.length > 0) ? newer.records : older.records,
        sheetsUrl: newer.sheetsUrl || older.sheetsUrl,
        pdfDriveUrl: newer.pdfDriveUrl || older.pdfDriveUrl,
        driveFileId: newer.driveFileId || older.driveFileId,
        driveUrl: newer.driveUrl || older.driveUrl,
      });
    }
  });

  // Urutkan dari periode TERBARU ke TERLAMA (Newest to Oldest)
  return Array.from(map.values()).sort((a, b) => {
    const timeA = new Date(a.weekStartDate || a.submittedAt || 0).getTime();
    const timeB = new Date(b.weekStartDate || b.submittedAt || 0).getTime();
    return timeB - timeA; // Terbaru -> Terlama
  });
}

// Helper to automatically reconstruct weekly reports from attendance records across all recorded months/weeks
export function reconstructMissingWeeklyReports(
  records: AttendanceRecord[],
  existingReports: WeeklyReport[],
  workers: Worker[],
  globalAllowance: number = 25000
): WeeklyReport[] {
  if (!Array.isArray(records) || records.length === 0) return existingReports || [];

  // Gather all unique dates with attendance data
  const dateSet = new Set<string>();
  records.forEach((r) => {
    if (r.attendance) {
      Object.entries(r.attendance).forEach(([dStr, val]) => {
        if (val !== undefined && val !== null && dStr) {
          dateSet.add(dStr);
        }
      });
    }
  });

  if (dateSet.size === 0) return existingReports || [];

  // Group dates by Monday of the week
  const weekMap = new Map<string, { start: string; end: string; dates: string[] }>();
  dateSet.forEach((dStr) => {
    const parts = dStr.split('-');
    if (parts.length !== 3) return;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    const dateObj = new Date(y, m, d);
    if (isNaN(dateObj.getTime())) return;

    const day = dateObj.getDay();
    const diffToMonday = dateObj.getDate() - day + (day === 0 ? -6 : 1);
    const monObj = new Date(y, m, diffToMonday);

    const monY = monObj.getFullYear();
    const monM = String(monObj.getMonth() + 1).padStart(2, '0');
    const monD = String(monObj.getDate()).padStart(2, '0');
    const monStr = `${monY}-${monM}-${monD}`;

    const friObj = new Date(monObj);
    friObj.setDate(monObj.getDate() + 4);
    const friY = friObj.getFullYear();
    const friM = String(friObj.getMonth() + 1).padStart(2, '0');
    const friD = String(friObj.getDate()).padStart(2, '0');
    const friStr = `${friY}-${friM}-${friD}`;

    if (!weekMap.has(monStr)) {
      weekMap.set(monStr, { start: monStr, end: friStr, dates: [] });
    }
    weekMap.get(monStr)!.dates.push(dStr);
  });

  const existingPeriodStarts = new Set((existingReports || []).map((r) => r.weekStartDate).filter(Boolean));
  const newReports: WeeklyReport[] = [...(existingReports || [])];

  weekMap.forEach((info, monStr) => {
    // Only synthesize if not already in existing reports
    if (!existingPeriodStarts.has(monStr)) {
      const parts = monStr.split('-');
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const d = parseInt(parts[2], 10);

      const weekDates = [0, 1, 2, 3, 4].map((offset) => {
        const cur = new Date(y, m, d + offset);
        const cy = cur.getFullYear();
        const cm = String(cur.getMonth() + 1).padStart(2, '0');
        const cd = String(cur.getDate()).padStart(2, '0');
        return `${cy}-${cm}-${cd}`;
      });

      const activeHoWorkerIds = new Set(
        (workers || [])
          .filter((w) => w.isActive !== false && w.workerCategory !== "lapangan")
          .map((w) => w.id)
      );

      const reportRecords = (records || [])
        .filter((r) => activeHoWorkerIds.size === 0 || activeHoWorkerIds.has(r.workerId))
        .map((r) => {
          const weekAtt: Record<string, boolean> = {};
          const weekCust: Record<string, any> = {};
          const weekReas: Record<string, string> = {};
          weekDates.forEach((wd) => {
            if (r.attendance && r.attendance[wd] !== undefined) {
              weekAtt[wd] = Boolean(r.attendance[wd]);
            }
            if (r.customStatus && r.customStatus[wd]) {
              weekCust[wd] = r.customStatus[wd];
            }
            if (r.reasons && r.reasons[wd]) {
              weekReas[wd] = r.reasons[wd];
            }
          });
          return {
            ...r,
            attendance: weekAtt,
            customStatus: weekCust,
            reasons: weekReas,
          };
        });

      const totalCost = reportRecords.reduce((sum, r) => {
        const presentDays = weekDates.filter((k) => r.attendance?.[k] && (!r.customStatus || (r.customStatus[k] !== 'Meeting' && r.customStatus[k] !== 'Izin' && r.customStatus[k] !== 'Sakit'))).length;
        return sum + (presentDays * (r.dailyAllowance || globalAllowance));
      }, 0);

      const periodHash = Math.abs(monStr.split('-').reduce((acc, curr) => acc + parseInt(curr, 10), 0) * 1357).toString().padStart(6, '0').slice(-6);

      newReports.push({
        id: `REP-${periodHash}`,
        weekStartDate: info.start,
        weekEndDate: info.end,
        totalAmount: totalCost,
        records: reportRecords,
        isSubmitted: true,
        submittedAt: new Date(`${info.end}T17:00:00.000Z`).toISOString(),
        status: 'locked',
      });
    }
  });

  return deduplicateWeeklyReports(newReports);
}

interface AbsensiHarianNmsaProps {
  onClose?: () => void;
  pettyCashHolders?: string[];
  onUpdatePettyCashHolders?: (holders: string[]) => void;
  pettyCashReports?: PettyCashReport[];
  onUpdatePettyCashReports?: (reports: PettyCashReport[]) => void;
  submissions?: any[];
  onPostToVoucherHO?: (submission: any) => void;
  userProfile?: any;
  initialWorkerId?: string;
  initialSelfAttendanceMode?: boolean;
  onOpenWhatsApp?: () => void;
}

export function AbsensiHarianNmsa({ 
  onClose,
  pettyCashHolders: propPettyCashHolders,
  onUpdatePettyCashHolders,
  pettyCashReports: propPettyCashReports,
  onUpdatePettyCashReports,
  submissions,
  onPostToVoucherHO,
  userProfile,
  initialWorkerId: propInitialWorkerId,
  initialSelfAttendanceMode,
  onOpenWhatsApp
}: AbsensiHarianNmsaProps) {
  // Parse URL query parameters at the top of component to prevent TDZ ReferenceError
  const urlParams = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");

  // --- States ---
  const [workers, setWorkers] = useState<Worker[]>(() => {
    const deletedIds = getDeletedWorkerIds();
    let initial: Worker[] = [];
    try {
      const saved = localStorage.getItem("karyawan_uang_makan") || localStorage.getItem("workers_v1");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) initial = parsed;
      }
    } catch (_) {}
    const nonDeletedDefaults = INITIAL_WORKERS.filter(dw => !deletedIds.includes(dw.id));
    if (initial.length === 0) {
      return nonDeletedDefaults;
    }
    return mergeWorkerListsSafely(initial, nonDeletedDefaults, deletedIds);
  });

  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(() => {
    const saved = localStorage.getItem("absensi_uang_makan_records");
    return saved ? JSON.parse(saved) : [];
  });

  const [weeklyReports, setWeeklyReports] = useState<WeeklyReport[]>(() => {
    try {
      const saved = localStorage.getItem("laporan_uang_makan_log") || 
                    localStorage.getItem("weekly_reports_nmsa") || 
                    localStorage.getItem("weekly_reports");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return deduplicateWeeklyReports(parsed);
        }
      }
    } catch (e) {}
    return [];
  });

  const [pettyCashReports, setPettyCashReports] = useState<PettyCashReport[]>(() => {
    if (propPettyCashReports && propPettyCashReports.length > 0) return propPettyCashReports;
    const saved = localStorage.getItem("petty_cash_reports");
    return saved ? JSON.parse(saved) : [];
  });

  const [attendanceLogs, setAttendanceLogs] = useState<any[]>(() => {
    const saved = localStorage.getItem("attendance_logs_v1");
    return saved ? JSON.parse(saved) : [];
  });

  useEffect(() => {
    if (weeklyReports && weeklyReports.length > 0) {
      const deduped = deduplicateWeeklyReports(weeklyReports);
      if (deduped.length !== weeklyReports.length) {
        setWeeklyReports(deduped);
      }
      try {
        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(deduped));
        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(deduped));
        localStorage.setItem("weekly_reports", JSON.stringify(deduped));
      } catch (e) {}
    }
  }, [weeklyReports]);

  const [reportDisplayMode, setReportDisplayMode] = useState<'last3' | 'all'>('last3');

  // --- Copy / Restore Attendance from Google Drive & Historical Archive States ---
  const [isCopyAttendanceModalOpen, setIsCopyAttendanceModalOpen] = useState<boolean>(false);
  const [driveBackupsList, setDriveBackupsList] = useState<Array<{ id: string; name: string; mimeType: string; webViewLink?: string; createdTime?: string; modifiedTime?: string; size?: string }>>([]);
  const [isLoadingDriveBackups, setIsLoadingDriveBackups] = useState<boolean>(false);
  const [driveBackupScanError, setDriveBackupScanError] = useState<string>('');
  const [copyStatusMessage, setCopyStatusMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isCopyingData, setIsCopyingData] = useState<boolean>(false);
  const [copyModalActiveTab, setCopyModalActiveTab] = useState<'reports' | 'drive' | 'manual'>('reports');

  // Dropdown menu state untuk header "Daftar Kehadiran Harian Uang Makan"
  const [isAttendanceActionsOpen, setIsAttendanceActionsOpen] = useState<boolean>(false);
  const attendanceActionsRef = useRef<HTMLDivElement>(null);

  // Floating toast notification untuk status upload Google Drive (mengambang & otomatis hilang)
  const [driveUploadFloatingToast, setDriveUploadFloatingToast] = useState<{
    id: string;
    reportId: string;
    weekStart: string;
    weekEnd: string;
    pdfUrl?: string;
    isError?: boolean;
    message: string;
  } | null>(null);
  const [pendingFridayDriveConfirm, setPendingFridayDriveConfirm] = useState<{
    weekStart: string;
    weekEnd: string;
    isFriday: boolean;
    dayNameId: string;
    activeCount: number;
  } | null>(null);
  const [isSendingFridayDrive, setIsSendingFridayDrive] = useState<boolean>(false);

  // Auto-close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (attendanceActionsRef.current && !attendanceActionsRef.current.contains(event.target as Node)) {
        setIsAttendanceActionsOpen(false);
      }
    };
    if (isAttendanceActionsOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isAttendanceActionsOpen]);

  // Auto-reconstruct any missing weekly reports when attendance records are present
  useEffect(() => {
    if (attendanceRecords && attendanceRecords.length > 0) {
      const reconstructed = reconstructMissingWeeklyReports(attendanceRecords, weeklyReports, workers, globalAllowance);
      if (reconstructed.length > weeklyReports.length) {
        setWeeklyReports(reconstructed);
        try {
          localStorage.setItem("laporan_uang_makan_log", JSON.stringify(reconstructed));
          localStorage.setItem("weekly_reports_nmsa", JSON.stringify(reconstructed));
          localStorage.setItem("weekly_reports", JSON.stringify(reconstructed));
        } catch (_) {}
      }
    }
  }, [attendanceRecords]);

  // Handler when attendance data is copied or restored via CopyAttendanceModal
  const handleApplyCopiedAttendance = async (
    updatedRecords: AttendanceRecord[],
    reconstructedReport?: WeeklyReport,
    notificationMsg?: string
  ) => {
    setAttendanceRecords(updatedRecords);
    try {
      localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updatedRecords));
    } catch (_) {}

    let updatedReportsList = weeklyReports;
    if (reconstructedReport) {
      updatedReportsList = deduplicateWeeklyReports([reconstructedReport, ...weeklyReports]);
      setWeeklyReports(updatedReportsList);
      try {
        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updatedReportsList));
        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updatedReportsList));
        localStorage.setItem("weekly_reports", JSON.stringify(updatedReportsList));
      } catch (_) {}
    } else {
      // Re-evaluate missing reports
      const recompiled = reconstructMissingWeeklyReports(updatedRecords, weeklyReports, workers, globalAllowance);
      if (recompiled.length > weeklyReports.length) {
        updatedReportsList = recompiled;
        setWeeklyReports(recompiled);
        try {
          localStorage.setItem("laporan_uang_makan_log", JSON.stringify(recompiled));
          localStorage.setItem("weekly_reports_nmsa", JSON.stringify(recompiled));
          localStorage.setItem("weekly_reports", JSON.stringify(recompiled));
        } catch (_) {}
      }
    }

    // Immediately sync to server
    await syncStateToServer(
      workers,
      updatedRecords,
      updatedReportsList,
      pettyCashReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );

    // Save to Firestore
    try {
      await saveAttendanceToFirestore(updatedRecords, workers, updatedReportsList);
    } catch (_) {}

    setCopyStatusMessage({
      type: 'success',
      text: notificationMsg || 'Data absensi berhasil disalin dan dipulihkan ke absensi sistem!',
    });
    setTimeout(() => setCopyStatusMessage(null), 8000);
  };

  // Handler to reconstruct any missing weekly reports across all recorded dates
  const handleRecoverAllHistoricalReports = async () => {
    setIsCopyingData(true);
    try {
      const reconstructed = reconstructMissingWeeklyReports(
        attendanceRecords,
        weeklyReports,
        workers,
        globalAllowance
      );
      setWeeklyReports(reconstructed);
      try {
        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(reconstructed));
        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(reconstructed));
        localStorage.setItem("weekly_reports", JSON.stringify(reconstructed));
      } catch (_) {}

      await syncStateToServer(
        workers,
        attendanceRecords,
        reconstructed,
        pettyCashReports,
        attendancePin,
        signatures,
        pettyCashHolders,
        attendanceLogs,
        waMethod,
        autoReminderHour
      );

      setCopyStatusMessage({
        type: 'success',
        text: `Sukses! Seluruh riwayat absensi (${reconstructed.length} periode mingguan) berhasil dideteksi dan disinkronkan ke daftar laporan.`,
      });
      setTimeout(() => setCopyStatusMessage(null), 8000);
    } catch (err: any) {
      setCopyStatusMessage({
        type: 'error',
        text: `Gagal memulihkan riwayat: ${err?.message || err}`,
      });
      setTimeout(() => setCopyStatusMessage(null), 8000);
    } finally {
      setIsCopyingData(false);
    }
  };

  useEffect(() => {
    localStorage.setItem("attendance_logs_v1", JSON.stringify(attendanceLogs));
  }, [attendanceLogs]);

  useEffect(() => {
    if (attendanceRecords && attendanceRecords.length > 0) {
      try {
        localStorage.setItem("absensi_uang_makan_records", JSON.stringify(attendanceRecords));
      } catch (_) {}

      // Only auto-persist to Cloud Firestore & server after user has actually interacted with data
      if (lastUserInteractionTimeRef.current > 0) {
        const persistTimer = setTimeout(() => {
          saveAttendanceToFirestore(attendanceRecords, workers).catch(() => {});
          syncStateToServer(workers, attendanceRecords, weeklyReports).catch(() => {});
        }, 3000);
        return () => clearTimeout(persistTimer);
      }
    }
  }, [attendanceRecords, workers, weeklyReports]);

  useEffect(() => {
    if (workers && workers.length > 0) {
      localStorage.setItem("workers_v1", JSON.stringify(workers));
    }
  }, [workers]);

  const [pettyCashHolders, setPettyCashHolders] = useState<string[]>(() => {
    if (propPettyCashHolders && propPettyCashHolders.length > 0) return propPettyCashHolders;
    const saved = localStorage.getItem("petty_cash_holders_v2");
    return saved ? JSON.parse(saved) : ["Suryo Pranoto", "Muhammad Akbar", "Nurul Izza", "Andi Dhiya Salsabila"];
  });

  // Sync with props when props change
  useEffect(() => {
    if (propPettyCashHolders && propPettyCashHolders.length > 0) {
      setPettyCashHolders(propPettyCashHolders);
    }
  }, [propPettyCashHolders]);

  useEffect(() => {
    if (propPettyCashReports && propPettyCashReports.length > 0) {
      setPettyCashReports(propPettyCashReports);
    }
  }, [propPettyCashReports]);

  const [custodiansConfig, setCustodiansConfig] = useState<PettyCashCustodiansConfig>(() => loadPettyCashCustodians());
  const [newLapanganWorkerName, setNewLapanganWorkerName] = useState<string>("");
  const [newLapanganWorkerRole, setNewLapanganWorkerRole] = useState<string>("Staff Lapangan");
  const [editingLapanganTarget, setEditingLapanganTarget] = useState<{ originalName: string; name: string; role: string } | null>(null);
  const [workerActionFeedback, setWorkerActionFeedback] = useState<{
    type: "success" | "warning" | "info";
    text: string;
    subtext?: string;
  } | null>(null);

  useEffect(() => {
    const syncCustodians = (e?: Event) => {
      const customDetail = (e as CustomEvent)?.detail as PettyCashCustodiansConfig | undefined;
      if (customDetail && Array.isArray(customDetail.lapangan)) {
        setCustodiansConfig(customDetail);
      } else {
        setCustodiansConfig(loadPettyCashCustodians());
      }
    };
    window.addEventListener("nmsa-petty-cash-custodians-updated", syncCustodians);
    window.addEventListener("storage", syncCustodians);
    return () => {
      window.removeEventListener("nmsa-petty-cash-custodians-updated", syncCustodians);
      window.removeEventListener("storage", syncCustodians);
    };
  }, []);

  const [selectedUploadHolder, setSelectedUploadHolder] = useState<string>("semua");
  const [isHoldersModalOpen, setIsHoldersModalOpen] = useState<boolean>(false);

  const handleSaveHoldersFromNmsa = async (newHolders: string[]) => {
    setPettyCashHolders(newHolders);
    localStorage.setItem("petty_cash_holders_v2", JSON.stringify(newHolders));
    if (onUpdatePettyCashHolders) {
      onUpdatePettyCashHolders(newHolders);
    }
    await syncStateToServer(
      workers,
      attendanceRecords,
      weeklyReports,
      pettyCashReports,
      attendancePin,
      signatures,
      newHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );
  };

  // --- Google Drive Auto-Backup & Comprehensive Settings States ---
  const [showAutoBackupModal, setShowAutoBackupModal] = useState<boolean>(false);
  const [showSystemSettingsModal, setShowSystemSettingsModal] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<'schedule' | 'allowance' | 'attendance' | 'danger' | 'quota'>('schedule');
  const [driveUploadHour, setDriveUploadHour] = useState<string>(() => {
    return googleDriveAutoBackup.getSettings().uploadHour || '17:00';
  });
  const [geoRadiusSetting, setGeoRadiusSetting] = useState<string>(() => {
    return localStorage.getItem("office_geo_radius") || "100";
  });
  // Additional comprehensive attendance rules
  const [workStartTime, setWorkStartTime] = useState<string>(() => {
    return localStorage.getItem("app_work_start_time") || "08:00";
  });
  const [workEndTime, setWorkEndTime] = useState<string>(() => {
    return localStorage.getItem("app_work_end_time") || "17:00";
  });
  const [lateToleranceMinutes, setLateToleranceMinutes] = useState<string>(() => {
    return localStorage.getItem("app_late_tolerance_mins") || "30";
  });
  const [cutoffHour, setCutoffHour] = useState<string>(() => {
    return localStorage.getItem("app_cutoff_hour") || "14:00";
  });
  // Kebijakan PIN harian ditiadakan: absensi karyawan hanya berdasarkan kehadiran di sekitar kantor Wisma NH
  const requireDailyPin = false;
  const [workDaysMode, setWorkDaysMode] = useState<string>(() => {
    return localStorage.getItem("app_work_days_mode") || "5_days";
  });
  const [workerSearchQuery, setWorkerSearchQuery] = useState<string>("");
  const [workerFilterTab, setWorkerFilterTab] = useState<"all" | "active" | "inactive">("all");

  useEffect(() => {
    localStorage.setItem("app_work_start_time", workStartTime);
  }, [workStartTime]);
  useEffect(() => {
    localStorage.setItem("app_work_end_time", workEndTime);
  }, [workEndTime]);
  useEffect(() => {
    localStorage.setItem("app_late_tolerance_mins", lateToleranceMinutes);
  }, [lateToleranceMinutes]);
  useEffect(() => {
    localStorage.setItem("app_cutoff_hour", cutoffHour);
  }, [cutoffHour]);
  useEffect(() => {
    try { localStorage.setItem("app_require_daily_pin", "false"); } catch (_) {}
  }, []);
  useEffect(() => {
    localStorage.setItem("app_work_days_mode", workDaysMode);
  }, [workDaysMode]);
  const [autoBackupSettings, setAutoBackupSettings] = useState<DriveAutoBackupSettings>(() => googleDriveAutoBackup.getSettings());
  const [autoBackupLogs, setAutoBackupLogs] = useState<BackupSyncLog[]>(() => googleDriveAutoBackup.getLogs());
  const [isDriveAutoSyncing, setIsDriveAutoSyncing] = useState<boolean>(false);
  const [selectedReportForAction, setSelectedReportForAction] = useState<WeeklyReport | null>(null);
  const [actionMenuPosition, setActionMenuPosition] = useState<{
    top?: number;
    bottom?: number;
    right: number;
    isCentered?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!selectedReportForAction) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedReportForAction(null);
    };
    const handleScroll = () => {
      if (!actionMenuPosition?.isCentered) {
        setSelectedReportForAction(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [selectedReportForAction, actionMenuPosition]);

  useEffect(() => {
    const handleSettingsUpdated = (e: any) => {
      if (e.detail) setAutoBackupSettings(e.detail);
    };
    const handleLogAdded = () => {
      setAutoBackupLogs(googleDriveAutoBackup.getLogs());
    };
    const handleSyncStarted = () => setIsDriveAutoSyncing(true);
    const handleSyncCompleted = () => {
      setIsDriveAutoSyncing(false);
      setAutoBackupSettings(googleDriveAutoBackup.getSettings());
      setAutoBackupLogs(googleDriveAutoBackup.getLogs());
    };

    window.addEventListener('nmsa-drive-autobackup-settings-updated', handleSettingsUpdated);
    window.addEventListener('nmsa-drive-autobackup-log-added', handleLogAdded);
    window.addEventListener('nmsa-drive-autobackup-started', handleSyncStarted);
    window.addEventListener('nmsa-drive-autobackup-completed', handleSyncCompleted);

    return () => {
      window.removeEventListener('nmsa-drive-autobackup-settings-updated', handleSettingsUpdated);
      window.removeEventListener('nmsa-drive-autobackup-log-added', handleLogAdded);
      window.removeEventListener('nmsa-drive-autobackup-started', handleSyncStarted);
      window.removeEventListener('nmsa-drive-autobackup-completed', handleSyncCompleted);
    };
  }, []);

  // --- Bank Statement States ---
  const [activeSubTab, setActiveSubTabInternal] = useState<"pettycash" | "bankstatement">(() => {
    try {
      const saved = sessionStorage.getItem("nmsa_absen_active_subtab");
      if (saved === "pettycash" || saved === "bankstatement") return saved;
    } catch (e) {}
    return "pettycash";
  });

  const setActiveSubTab = (subtab: "pettycash" | "bankstatement") => {
    setActiveSubTabInternal(subtab);
    try { sessionStorage.setItem("nmsa_absen_active_subtab", subtab); } catch (e) {}
  };
  const [bankStatementFile, setBankStatementFile] = useState<File | null>(null);
  const [isParsingBankStatement, setIsParsingBankStatement] = useState<boolean>(false);
  const [bankStatementParseError, setBankStatementParseError] = useState<string | null>(null);
  const [bankStatements, setBankStatements] = useState<BankStatementReport[]>(() => {
    const saved = localStorage.getItem("bank_statement_reports");
    return saved ? JSON.parse(saved) : [];
  });
  const [activeBankStatement, setActiveBankStatement] = useState<BankStatementReport | null>(() => {
    const saved = localStorage.getItem("bank_statement_reports");
    if (saved) {
      const parsed = JSON.parse(saved);
      return parsed.length > 0 ? parsed[0] : null;
    }
    return null;
  });

  const [rkCompanies, setRkCompanies] = useState<{ name: string; banks: string[] }[]>(() => {
    const saved = localStorage.getItem("rk_companies");
    return saved ? JSON.parse(saved) : [
      { name: "PT. Nusantara Mineral Sukses Abadi", banks: ["BNI", "BCA", "Mandiri"] },
      { name: "PT. Nusantara Mineral Mandiri", banks: ["BCA", "BRI"] }
    ];
  });
  
  const [selectedRkCompany, setSelectedRkCompany] = useState<string>(() => {
    const saved = localStorage.getItem("selected_rk_company");
    return saved || "PT. Nusantara Mineral Sukses Abadi";
  });

  const [selectedRkBank, setSelectedRkBank] = useState<string>(() => {
    const saved = localStorage.getItem("selected_rk_bank");
    return saved || "BNI";
  });

  const [newRkCompanyName, setNewRkCompanyName] = useState<string>("");
  const [newRkBankName, setNewRkBankName] = useState<string>("");

  const [isDeleteConfirmModalOpen, setIsDeleteConfirmModalOpen] = useState<boolean>(false);
  const [bankStatementToDelete, setBankStatementToDelete] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem("bank_statement_reports", JSON.stringify(bankStatements));
  }, [bankStatements]);

  useEffect(() => {
    localStorage.setItem("rk_companies", JSON.stringify(rkCompanies));
  }, [rkCompanies]);

  useEffect(() => {
    localStorage.setItem("selected_rk_company", selectedRkCompany);
  }, [selectedRkCompany]);

  useEffect(() => {
    localStorage.setItem("selected_rk_bank", selectedRkBank);
  }, [selectedRkBank]);

  useEffect(() => {
    const comp = rkCompanies.find(c => c.name === selectedRkCompany);
    if (comp && comp.banks.length > 0) {
      if (!comp.banks.includes(selectedRkBank)) {
        setSelectedRkBank(comp.banks[0]);
      }
    } else {
      setSelectedRkBank("");
    }
  }, [selectedRkCompany, rkCompanies]);

  const handleAddCompany = () => {
    const trimmed = newRkCompanyName.trim();
    if (!trimmed) return;
    if (rkCompanies.some(c => c.name.toLowerCase() === trimmed.toLowerCase())) {
      alert("Nama Perusahaan (PT) sudah terdaftar.");
      return;
    }
    const updated = [...rkCompanies, { name: trimmed, banks: [] }];
    setRkCompanies(updated);
    setSelectedRkCompany(trimmed);
    setNewRkCompanyName("");
  };

  const handleDeleteCompany = (compName: string) => {
    if (window.confirm(`Apakah Anda yakin ingin menghapus PT "${compName}" beserta seluruh daftar banknya?`)) {
      const updated = rkCompanies.filter(c => c.name !== compName);
      setRkCompanies(updated);
      if (selectedRkCompany === compName) {
        setSelectedRkCompany(updated[0]?.name || "");
      }
    }
  };

  const handleAddBank = () => {
    const trimmed = newRkBankName.trim();
    if (!trimmed) return;
    if (!selectedRkCompany) {
      alert("Silakan pilih Perusahaan (PT) terlebih dahulu.");
      return;
    }
    const updated = rkCompanies.map(c => {
      if (c.name === selectedRkCompany) {
        if (c.banks.some(b => b.toLowerCase() === trimmed.toLowerCase())) {
          alert("Bank ini sudah terdaftar untuk perusahaan tersebut.");
          return c;
        }
        return { ...c, banks: [...c.banks, trimmed] };
      }
      return c;
    });
    setRkCompanies(updated);
    setSelectedRkBank(trimmed);
    setNewRkBankName("");
  };

  const handleDeleteBank = (compName: string, bankName: string) => {
    if (window.confirm(`Hapus bank "${bankName}" dari PT "${compName}"?`)) {
      const updated = rkCompanies.map(c => {
        if (c.name === compName) {
          return { ...c, banks: c.banks.filter(b => b !== bankName) };
        }
        return c;
      });
      setRkCompanies(updated);
    }
  };

  const filteredBankStatements = bankStatements.filter((report) => {
    const reportCompany = report.companyName || "PT. Nusantara Mineral Sukses Abadi";
    const reportBank = report.bankName || "BNI";
    return reportCompany === selectedRkCompany && reportBank === selectedRkBank;
  });

  // Automatically update activeBankStatement when selected company/bank or bankStatements changes
  useEffect(() => {
    const filtered = bankStatements.filter((report) => {
      const reportCompany = report.companyName || "PT. Nusantara Mineral Sukses Abadi";
      const reportBank = report.bankName || "BNI";
      return reportCompany === selectedRkCompany && reportBank === selectedRkBank;
    });
    if (filtered.length > 0) {
      // Find if activeBankStatement is in the filtered list, if not set to first
      const exists = filtered.find(f => f.id === activeBankStatement?.id);
      if (!exists) {
        setActiveBankStatement(filtered[0]);
      } else if (exists !== activeBankStatement) {
        setActiveBankStatement(exists);
      }
    } else {
      setActiveBankStatement(null);
    }
  }, [selectedRkCompany, selectedRkBank, bankStatements, activeBankStatement]);

  const handleUpdateTransactionPemakaian = (reportId: string, txIdx: number, value: string) => {
    setBankStatements((prev) =>
      prev.map((report) => {
        if (report.id === reportId) {
          const updatedTransactions = [...report.transactions];
          updatedTransactions[txIdx] = {
            ...updatedTransactions[txIdx],
            pemakaian: value,
          };
          return {
            ...report,
            transactions: updatedTransactions,
          };
        }
        return report;
      })
    );
  };

  // Self-profile editing states
  const [editBankName, setEditBankName] = useState<string>("");
  const [editBankAccount, setEditBankAccount] = useState<string>("");
  const [editPhoneNumber, setEditPhoneNumber] = useState<string>("");
  const [editNik, setEditNik] = useState<string>("");
  const [editPhotoUrl, setEditPhotoUrl] = useState<string>("");
  const [lastInitializedWorkerId, setLastInitializedWorkerId] = useState<string>("");
  const [editName, setEditName] = useState<string>("");
  const [editRole, setEditRole] = useState<string>("");
  const [profileSaveStatus, setProfileSaveStatus] = useState<"idle" | "saving" | "success" | "error">("idle");
  const [profileSaveMsg, setProfileSaveMsg] = useState<string>("");
  const [isEditingProfile, setIsEditingProfile] = useState<boolean>(false);
  const [hasVerifiedProfile, setHasVerifiedProfile] = useState<boolean>(false);
  const [sendingBotMsgId, setSendingBotMsgId] = useState<string | null>(null);
  const [isAgreedToDataVerification, setIsAgreedToDataVerification] = useState<boolean>(false);

  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    try {
      const savedDate = sessionStorage.getItem("nmsa_absen_selected_date");
      if (savedDate) {
        const d = new Date(savedDate);
        if (!isNaN(d.getTime())) return d;
      }
    } catch (_) {}
    return new Date();
  });

  // Save selectedDate to sessionStorage whenever it changes to prevent unwanted date resets
  useEffect(() => {
    try {
      sessionStorage.setItem("nmsa_absen_selected_date", selectedDate.toISOString());
    } catch (_) {}
  }, [selectedDate]);

  // View Lock state: Selalu mengunci tampilan, scroll, dan layout agar stabil tidak refresh saat input manual
  const isViewLocked = true;

  const [activeTab, setActiveTabInternal] = useState<"absen" | "keaktifan" | "workers" | "dashboard" | "pettycash" | "bot_reminder">(() => {
    try {
      const saved = sessionStorage.getItem("nmsa_absen_active_tab");
      if (saved && ["absen", "keaktifan", "workers", "dashboard", "pettycash", "bot_reminder"].includes(saved)) {
        return saved as any;
      }
    } catch (e) {}
    return "absen";
  });

  const setActiveTab = (tab: "absen" | "keaktifan" | "workers" | "dashboard" | "pettycash" | "bot_reminder") => {
    setActiveTabInternal(tab);
    try { sessionStorage.setItem("nmsa_absen_active_tab", tab); } catch (e) {}
  };
  const [activityCloudSyncing, setActivityCloudSyncing] = useState(false);
  const [activityLastSyncAt, setActivityLastSyncAt] = useState<string | null>(() => getAttendanceLastSyncAt());
  const [, setHolidaySyncVersion] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeHolidayUpdates(() => {
      setHolidaySyncVersion((v) => v + 1);
    });
    return unsubscribe;
  }, []);

  const selectedCalendarYear = selectedDate.getFullYear();

  useEffect(() => {
    syncFutureHolidaysFromServer({ targetYear: selectedCalendarYear }).catch(() => {});
  }, [selectedCalendarYear]);

  // State notifikasi banner pemulihan data Firebase (tanpa window.confirm/alert yang diblokir iframe)
  const [restoreBanner, setRestoreBanner] = useState<{
    type: "loading" | "success" | "error";
    message: string;
    latestDate?: string;
  } | null>(null);

  // Auto-dismiss restore banner after 7 seconds if successful
  useEffect(() => {
    if (restoreBanner?.type === "success") {
      const t = setTimeout(() => setRestoreBanner(null), 7000);
      return () => clearTimeout(t);
    }
  }, [restoreBanner]);

  // Friday Digital Signature & Server Verification States (Dinonaktifkan sesuai permintaan pengguna)
  const isFridayToday = false;
  const [fridaySignatureDraft, setFridaySignatureDraft] = useState<string | null>(null);
  const [fridayServerVerification, setFridayServerVerification] = useState<any | null>(null);
  const [globalAllowance, setGlobalAllowance] = useState<number>(() => {
    const saved = localStorage.getItem("global_allowance");
    return saved ? Number(saved) : 25000;
  });

  // --- Shared State Sync & Self-Attendance States ---
  const [serverSyncing, setServerSyncing] = useState<boolean>(false);
  const [lastSynced, setLastSynced] = useState<string>("");
  const [initialFetchDone, setInitialFetchDone] = useState<boolean>(false);

  // Dynamic daily pin security
  const [attendancePin, setAttendancePin] = useState<string>(() => getAutomaticDailyPin());
  const [selfInputPin, setSelfInputPin] = useState<string>("");

  // Self attendance worker details
  const [selfWorker, setSelfWorker] = useState<Worker | null>(null);
  const [selfAttendStatus, setSelfAttendStatus] = useState<"idle" | "success" | "error">("idle");
  const [selfAttendMessage, setSelfAttendMessage] = useState<string>("");
  const [selfIsAttendedToday, setSelfIsAttendedToday] = useState<boolean>(false);
  const [showSuccessModal, setShowSuccessModal] = useState<boolean>(false);
  const [liveTime, setLiveTime] = useState<string>("");

  // Worker reporting states
  const [showReportModal, setShowReportModal] = useState<boolean>(false);
  const [reportDescription, setReportDescription] = useState<string>("");
  const [reportSubmitStatus, setReportSubmitStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [reportSubmitMsg, setReportSubmitMsg] = useState<string>("");
  const [reportStatus, setReportStatus] = useState<string>("Sakit");
  const [manageStatusModal, setManageStatusModal] = useState<{ workerId: string; workerName: string; date: string; status: string; reason: string } | null>(null);
  const [manageStatusReasonInput, setManageStatusReasonInput] = useState<string>("");

  useEffect(() => {
    setManageStatusReasonInput(manageStatusModal?.reason || "");
  }, [manageStatusModal?.workerId, manageStatusModal?.date, manageStatusModal?.reason]);

  // Geolocation States for Workspace Verification
  const [userCoords, setUserCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<"idle" | "requesting" | "available" | "denied" | "error">("idle");
  const [geoErrorMsg, setGeoErrorMsg] = useState<string>("");
  const [geoDistance, setGeoDistance] = useState<number | null>(null);

  // Signatures for Friday Confirmation & Online Signing
  const [signatures, setSignatures] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem("weekly_signatures_v1");
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  });
  const [selfSignature, setSelfSignature] = useState<string | null>(null);
  const [showSignatureModal, setShowSignatureModal] = useState<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem("weekly_signatures_v1", JSON.stringify(signatures));
    } catch (e) {}
  }, [signatures]);

  const handleSaveSignature = async (id: string, signatureBase64: string | null) => {
    const updated = { ...signatures };
    if (signatureBase64) {
      updated[id] = signatureBase64;
    } else {
      delete updated[id];
    }
    setSignatures(updated);
    try {
      localStorage.setItem("weekly_signatures_v1", JSON.stringify(updated));
    } catch (e) {}

    await syncStateToServer(
      workers,
      attendanceRecords,
      weeklyReports,
      pettyCashReports,
      attendancePin,
      updated,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );
  };

  const handleBatchAutoSignAll = async (newSignatures: Record<string, string>) => {
    setSignatures(newSignatures);
    try {
      localStorage.setItem("weekly_signatures_v1", JSON.stringify(newSignatures));
    } catch (e) {}

    await syncStateToServer(
      workers,
      attendanceRecords,
      weeklyReports,
      pettyCashReports,
      attendancePin,
      newSignatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );
  };

  // Refs to hold latest state for non-leaking listeners & safe backup
  const attendanceRecordsRef = useRef(attendanceRecords);
  const workersRef = useRef(workers);
  const signaturesRef = useRef(signatures);
  const weeklyReportsRef = useRef(weeklyReports);
  const pettyCashReportsRef = useRef(pettyCashReports);
  const hasBackedUpOnOpenRef = useRef<boolean>(false);
  const lastUserInteractionTimeRef = useRef<number>(0);
  // Registry of recent manual edits (workerId_date => metadata) to prevent background sync from reverting edits
  const localRecordModificationsRef = useRef<Map<string, LocalRecordModification>>(new Map());
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const preservedScrollYRef = useRef<number>(0);
  const preservedTableScrollXRef = useRef<number>(0);

  // Preserve scroll coordinates to avoid visual jumping
  useEffect(() => {
    const handleScroll = () => {
      preservedScrollYRef.current = window.scrollY;
      if (tableContainerRef.current) {
        preservedTableScrollXRef.current = tableContainerRef.current.scrollLeft;
      }
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Khusus Karyawan Perusahaan HO (Absen & Uang Makan hanya berlaku untuk Karyawan HO)
  const hoWorkers = useMemo(() => {
    return workers.filter((w) => w.workerCategory !== "lapangan");
  }, [workers]);

  // Stabilkan urutan tampilan karyawan HO aktif agar baris tabel terkunci tidak melompat/berubah posisi saat re-render
  const stableActiveWorkers = useMemo(() => {
    return hoWorkers
      .filter((w) => w.isActive !== false)
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }, [hoWorkers]);

  // Peta nomor urut & kode tampilan berurutan (W01, W02, ...) khusus Karyawan HO aktif
  const activeHoSequenceMap = useMemo(() => {
    const map = new Map<string, { order: number; displayId: string }>();
    stableActiveWorkers.forEach((w, idx) => {
      const order = idx + 1;
      map.set(w.id, {
        order,
        displayId: "W" + String(order).padStart(2, "0"),
      });
    });
    return map;
  }, [stableActiveWorkers]);

  // Deteksi apakah ID karyawan aktif HO memiliki celah/longkap (mis. W06 -> W08) atau ada Nomor Karyawan yang belum terisi
  const hoIdSequenceGapInfo = useMemo(() => {
    const mappings: Array<{ oldId: string; newId: string; name: string; oldEmpNo?: string; newEmpNo: string }> = [];
    let hasIdGap = false;
    let hasMissingEmpNo = false;
    stableActiveWorkers.forEach((w, idx) => {
      const order = idx + 1;
      const expectedId = "W" + String(order).padStart(2, "0");
      const currentEmpNo = (w.employeeNumber || w.nik || "").trim();
      const suggestedEmpNo = currentEmpNo || `NMSA-${String(order).padStart(3, "0")}`;
      if (w.id !== expectedId) hasIdGap = true;
      if (!currentEmpNo) hasMissingEmpNo = true;
      if (w.id !== expectedId || !currentEmpNo) {
        mappings.push({
          oldId: w.id,
          newId: expectedId,
          name: w.name,
          oldEmpNo: currentEmpNo || undefined,
          newEmpNo: suggestedEmpNo,
        });
      }
    });
    return {
      hasGap: hasIdGap || hasMissingEmpNo,
      hasIdGap,
      hasMissingEmpNo,
      mappings,
    };
  }, [stableActiveWorkers]);

  const activeHoWorkerIds = useMemo(() => {
    return new Set(stableActiveWorkers.map((w) => w.id));
  }, [stableActiveWorkers]);

  useEffect(() => { attendanceRecordsRef.current = attendanceRecords; }, [attendanceRecords]);
  useEffect(() => { workersRef.current = workers; }, [workers]);
  useEffect(() => { signaturesRef.current = signatures; }, [signatures]);
  useEffect(() => { weeklyReportsRef.current = weeklyReports; }, [weeklyReports]);
  useEffect(() => { pettyCashReportsRef.current = pettyCashReports; }, [pettyCashReports]);

  // Pengunggahan berkas absensi ke Google Drive diubah menjadi manual sesuai instruksi pengguna

  // Bulk WA broadcast panel
  const [showBulkWA, setShowBulkWA] = useState<boolean>(false);
  const [bulkSentStatus, setBulkSentStatusState] = useState<Record<string, boolean>>(() => {
    try {
      const todayStr = formatLocalYYYYMMDD(new Date());
      const stored = localStorage.getItem(`manual_sent_${todayStr}`);
      return stored ? JSON.parse(stored) : {};
    } catch (e) {
      return {};
    }
  });

  const setBulkSentStatus = (updater: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => {
    setBulkSentStatusState(prev => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      try {
        const todayStr = formatLocalYYYYMMDD(new Date());
        localStorage.setItem(`manual_sent_${todayStr}`, JSON.stringify(next));
      } catch (e) {
        console.error(e);
      }
      return next;
    });
  };
  const [waMethod, setWaMethod] = useState<"desktop" | "web">(() => {
    return (localStorage.getItem("wa_method") as "desktop" | "web") || "desktop";
  });
  const [copiedWorkerMsgId, setCopiedWorkerMsgId] = useState<string | null>(null);
  const [copiedWorkerLinkId, setCopiedWorkerLinkId] = useState<string | null>(null);
  const [bulkViewMode, setBulkViewMode] = useState<"list" | "step">("list");
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(0);

  // WhatsApp Auto-Reminder Settings (100% FREE Workflow Assistant)
  const [autoReminderEnabled, setAutoReminderEnabled] = useState<boolean>(() => {
    return localStorage.getItem("wa_auto_reminder_enabled") !== "false"; // default to true (enabled)
  });
  const [autoReminderHour, setAutoReminderHour] = useState<string>(() => {
    return localStorage.getItem("wa_auto_reminder_hour") || "09:00";
  });

  // Late connection reminder states
  const [showLateReminderConfirm, setShowLateReminderConfirm] = useState<boolean>(false);
  const [lateReminderCount, setLateReminderCount] = useState<number>(0);
  const [lateReminderWorkers, setLateReminderWorkers] = useState<string[]>([]);
  const [isSendingLateReminder, setIsSendingLateReminder] = useState<boolean>(false);

  // Cron states (saved in the database store on the server)
  const [lastCronPing, setLastCronPing] = useState<string>("");
  const [lastCronStatus, setLastCronStatus] = useState<string>("");
  const [lastCronSentDate, setLastCronSentDate] = useState<string>("");
  const [isCronRunning, setIsCronRunning] = useState<boolean>(false);

  // Unattended Google Drive Attendance Auto-Backup (UptimeRobot 1x/hari) states
  const [autoDriveBackupFolderId, setAutoDriveBackupFolderId] = useState<string>(() => {
    try { return localStorage.getItem("nmsa_auto_drive_folder_id") || ""; } catch { return ""; }
  });
  const [autoDriveSkipWeekends, setAutoDriveSkipWeekends] = useState<boolean>(() => {
    try { return localStorage.getItem("nmsa_auto_drive_skip_weekends") !== "false"; } catch { return true; }
  });
  const [lastDriveBackupSentDate, setLastDriveBackupSentDate] = useState<string>("");
  const [lastDriveBackupPing, setLastDriveBackupPing] = useState<string>("");
  const [lastDriveBackupStatus, setLastDriveBackupStatus] = useState<string>("");
  const [lastDriveBackupUrl, setLastDriveBackupUrl] = useState<string>("");
  const [hasServerDriveAuth, setHasServerDriveAuth] = useState<boolean>(false);
  const [serverDriveAuthMode, setServerDriveAuthMode] = useState<string>("none");
  const [serviceAccountEmail, setServiceAccountEmail] = useState<string | null>(null);
  const [connectedDriveEmail, setConnectedDriveEmail] = useState<string | null>(null);
  const [isTestingDriveCron, setIsTestingDriveCron] = useState<boolean>(false);
  const [driveCronTestMessage, setDriveCronTestMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [copiedDriveCronUrl, setCopiedDriveCronUrl] = useState<boolean>(false);
  const [showDriveServerAuthSetup, setShowDriveServerAuthSetup] = useState<boolean>(false);
  const [oauthClientIdInput, setOauthClientIdInput] = useState<string>("");
  const [oauthClientSecretInput, setOauthClientSecretInput] = useState<string>("");
  const [oauthRefreshTokenInput, setOauthRefreshTokenInput] = useState<string>("");
  const [isSavingServerOAuth, setIsSavingServerOAuth] = useState<boolean>(false);
  const [generatedOAuthConnectUrl, setGeneratedOAuthConnectUrl] = useState<string>("");
  const [copiedOAuthRedirectUri, setCopiedOAuthRedirectUri] = useState<boolean>(false);
  const [serverOAuthMessage, setServerOAuthMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // --- Dashboard Collapsible/Dropdown Section States ---
  const [isDashMetricsOpen, setIsDashMetricsOpen] = useState<boolean>(false);
  const [isDashGpsOpen, setIsDashGpsOpen] = useState<boolean>(false);
  const [isDashWaOpen, setIsDashWaOpen] = useState<boolean>(false);

  // Activity ticks to reset the 1-minute auto-close timers on user clicks
  const [metricsActivityTick, setMetricsActivityTick] = useState<number>(0);
  const [gpsActivityTick, setGpsActivityTick] = useState<number>(0);
  const [waActivityTick, setWaActivityTick] = useState<number>(0);

  // Auto-close metrics panel after 1 minute of inactivity
  useEffect(() => {
    if (isDashMetricsOpen) {
      const timer = setTimeout(() => {
        setIsDashMetricsOpen(false);
      }, 60000);
      return () => clearTimeout(timer);
    }
  }, [isDashMetricsOpen, metricsActivityTick]);

  // Auto-close GPS logs panel after 1 minute of inactivity
  useEffect(() => {
    if (isDashGpsOpen) {
      const timer = setTimeout(() => {
        setIsDashGpsOpen(false);
      }, 60000);
      return () => clearTimeout(timer);
    }
  }, [isDashGpsOpen, gpsActivityTick]);

  // Auto-close WhatsApp panel after 1 minute of inactivity
  useEffect(() => {
    if (isDashWaOpen) {
      const timer = setTimeout(() => {
        setIsDashWaOpen(false);
      }, 60000);
      return () => clearTimeout(timer);
    }
  }, [isDashWaOpen, waActivityTick]);

  // Single unified WhatsApp Baileys state hook (no duplicate polling)
  const { state: baileysState, refreshStatus: refreshBaileysStatus } = useWhatsAppBaileys({
    enabled: !initialSelfAttendanceMode,
    activeUi: isDashWaOpen,
  });
  const isWaConnected = baileysState.isConnected;

  useEffect(() => {
    if (baileysState.lateReminderPending) {
      const todayYMD = baileysState.todayDate || new Date().toLocaleDateString("en-CA");
      const dismissed = localStorage.getItem(`wa_late_reminder_dismissed_${todayYMD}`);
      if (dismissed !== "true") {
        setLateReminderCount(baileysState.absentWorkersCount || 0);
        setLateReminderWorkers(baileysState.absentWorkersNames || []);
        setShowLateReminderConfirm(true);
      }
    } else {
      setShowLateReminderConfirm(false);
    }
  }, [
    baileysState.lateReminderPending,
    baileysState.todayDate,
    baileysState.absentWorkersCount,
    baileysState.absentWorkersNames,
  ]);

  useEffect(() => {
    localStorage.setItem("wa_auto_reminder_enabled", autoReminderEnabled ? "true" : "false");
  }, [autoReminderEnabled]);

  useEffect(() => {
    localStorage.setItem("wa_auto_reminder_hour", autoReminderHour);
  }, [autoReminderHour]);

  // Active Worker override for 1-click self attendance inside dashboard
  const [activeWorkerIdOverride, setActiveWorkerIdOverride] = useState<string | null>(null);

  // Get selfWorkerId if present in URL query params, prop, or override
  const queryWorkerId = urlParams.get("workerId") || urlParams.get("id");
  const selfWorkerId = activeWorkerIdOverride !== null
    ? (activeWorkerIdOverride || null)
    : (queryWorkerId || propInitialWorkerId || (initialSelfAttendanceMode ? (userProfile?.fullName || "W06") : null));

  // Automatically pre-fill the PIN if present in URL parameters
  useEffect(() => {
    const urlPin = urlParams.get("pin") || urlParams.get("code") || urlParams.get("pin_harian");
    if (urlPin) {
      setSelfInputPin(urlPin);
    }
  }, []);

  // --- Workspace Google Auth Simulation & Token ---
  // --- PWA Installation State ---
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstallBtn, setShowInstallBtn] = useState<boolean>(false);

  const [googleToken, setGoogleToken] = useState<string>(() => {
    return localStorage.getItem("g_access_token") || "";
  });
  const [googleUserEmail, setGoogleUserEmail] = useState<string>(() => {
    return localStorage.getItem("g_user_email") || "";
  });
  const [isDriveConnected, setIsDriveConnected] = useState<boolean>(!!googleToken);
  const [showTokenInput, setShowTokenInput] = useState<boolean>(false);
  const [tempToken, setTempToken] = useState<string>("");

  // --- Attendance UI State ---
  const { monday: weekStart, friday: weekEnd } = getWeekRange(selectedDate);
  const getDatesOfWeek = (): string[] => {
    const dates: string[] = [];
    const parts = weekStart.split("-");
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    const current = new Date(year, month, day);
    for (let i = 0; i < 5; i++) {
      dates.push(formatLocalYYYYMMDD(current));
      current.setDate(current.getDate() + 1);
    }
    return dates;
  };
  const getDatesForWeekStart = (startDateStr: string): string[] => {
    const dates: string[] = [];
    const parts = (startDateStr || "").split("-");
    if (parts.length < 3) return [];
    const current = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    for (let i = 0; i < 5; i++) {
      dates.push(formatLocalYYYYMMDD(current));
      current.setDate(current.getDate() + 1);
    }
    return dates;
  };
  const weekDates = getDatesOfWeek();

  // Karyawan HO yang tampil pada minggu terpilih:
  // - Karyawan aktif selalu tampil
  // - Karyawan yang dinonaktifkan di tengah minggu TETAP tampil di minggu penonaktifannya dan otomatis hilang minggu depan
  const stableWeekWorkers = useMemo(() => {
    const existingRep = (weeklyReports || []).find((rep) => rep.weekStartDate === weekStart);
    const combinedRecords = [
      ...(attendanceRecords || []),
      ...(existingRep?.records || []),
    ];
    return hoWorkers
      .filter((w) => isWorkerIncludedForWeek(w, weekStart, weekDates, combinedRecords))
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }, [hoWorkers, weekStart, weekDates, attendanceRecords, weeklyReports]);

  const weekIncludedHoWorkerIds = useMemo(() => {
    return new Set(stableWeekWorkers.map((w) => w.id));
  }, [stableWeekWorkers]);

  // --- PDF Petty Cash OCR States ---
  const [fileToUpload, setFileToUpload] = useState<File | null>(null);
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  
  // Interactive workspace for editing parsed transaction tables
  const [activeWorkspaceReport, setActiveWorkspaceReport] = useState<PettyCashReport | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<{ status: "idle" | "syncing" | "success" | "error"; msg?: string }>({ status: "idle" });

  // Resolve linked submission for active Petty Cash report
  const linkedSub = useMemo(() => {
    if (!activeWorkspaceReport || !submissions) return null;
    return submissions.find((s: any) => 
      s.id === activeWorkspaceReport.submissionId || 
      (s.kode && activeWorkspaceReport.submissionCode && s.kode === activeWorkspaceReport.submissionCode) ||
      (activeWorkspaceReport.id && s.id && activeWorkspaceReport.id.includes(s.id))
    );
  }, [activeWorkspaceReport, submissions]);

  // Collect all attached files from the active Petty Cash report and its linked submission
  const activeReportAttachedFiles = useMemo(() => {
    if (!activeWorkspaceReport) return [];
    const files: { name: string; url: string; type: string }[] = [];
    const addedUrls = new Set<string>();

    if (activeWorkspaceReport.driveUrl && !addedUrls.has(activeWorkspaceReport.driveUrl)) {
      files.push({
        name: activeWorkspaceReport.fileName || 'File Laporan Petty Cash',
        url: activeWorkspaceReport.driveUrl,
        type: 'LPJ/Laporan'
      });
      addedUrls.add(activeWorkspaceReport.driveUrl);
    }

    if (linkedSub) {
      if (linkedSub.pettyCashFile?.url && !addedUrls.has(linkedSub.pettyCashFile.url)) {
        files.push({
          name: linkedSub.pettyCashFile.name || 'LPJ Petty Cash Lapangan',
          url: linkedSub.pettyCashFile.url,
          type: 'LPJ File'
        });
        addedUrls.add(linkedSub.pettyCashFile.url);
      }

      if (linkedSub.googleDriveFileUrl && !addedUrls.has(linkedSub.googleDriveFileUrl)) {
        files.push({
          name: linkedSub.googleDriveFileName || 'Lampiran Pengajuan',
          url: linkedSub.googleDriveFileUrl,
          type: 'Lampiran'
        });
        addedUrls.add(linkedSub.googleDriveFileUrl);
      }

      if (linkedSub.buktiPembayaran?.url && !addedUrls.has(linkedSub.buktiPembayaran.url)) {
        files.push({
          name: linkedSub.buktiPembayaran.name || 'Bukti Pembayaran',
          url: linkedSub.buktiPembayaran.url,
          type: 'Bukti Bayar'
        });
        addedUrls.add(linkedSub.buktiPembayaran.url);
      }

      if (linkedSub.googleDriveFiles && Array.isArray(linkedSub.googleDriveFiles)) {
        linkedSub.googleDriveFiles.forEach((f: any) => {
          if (f.url && !addedUrls.has(f.url)) {
            files.push({
              name: f.name || 'File Lampiran',
              url: f.url,
              type: f.docType || 'Lampiran'
            });
            addedUrls.add(f.url);
          }
        });
      }
    }

    return files;
  }, [activeWorkspaceReport, linkedSub]);

  // Add transaction row form state
  const [newTxDate, setNewTxDate] = useState<string>("");
  const [newTxDesc, setNewTxDesc] = useState<string>("");
  const [newTxCat, setNewTxCat] = useState<string>("Material");
  const [newTxAmount, setNewTxAmount] = useState<number>(0);
  const [newTxWorker, setNewTxWorker] = useState<string>("");
  const [newTxType, setNewTxType] = useState<TransactionType>(TransactionType.EXPENSE);

  // Swap/Tukar Baris States
  const [swapStartIndex, setSwapStartIndex] = useState<number | null>(null);

  // Workers management settings state (Karyawan Perusahaan HO)
  const [newWorkerId, setNewWorkerId] = useState("");
  const [newWorkerEmployeeNumber, setNewWorkerEmployeeNumber] = useState("");
  const [addWorkerIdError, setAddWorkerIdError] = useState("");
  const [newWorkerName, setNewWorkerName] = useState("");
  const [newWorkerRole, setNewWorkerRole] = useState("");
  const [newWorkerDivision, setNewWorkerDivision] = useState("");
  const [newWorkerBankName, setNewWorkerBankName] = useState("");
  const [newWorkerBankAccount, setNewWorkerBankAccount] = useState("");
  const [newWorkerPhoneNumber, setNewWorkerPhoneNumber] = useState("");
  const [newWorkerNik, setNewWorkerNik] = useState("");

  // Editing Worker state
  const [showAddWorkerModal, setShowAddWorkerModal] = useState(false);
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [editWorkerId, setEditWorkerId] = useState("");
  const [editWorkerEmployeeNumber, setEditWorkerEmployeeNumber] = useState("");
  const [editWorkerIdError, setEditWorkerIdError] = useState("");
  const [editWorkerName, setEditWorkerName] = useState("");
  const [editWorkerRole, setEditWorkerRole] = useState("");
  const [editWorkerDivision, setEditWorkerDivision] = useState("");
  const [editWorkerBankName, setEditWorkerBankName] = useState("");
  const [editWorkerBankAccount, setEditWorkerBankAccount] = useState("");
  const [editWorkerPhoneNumber, setEditWorkerPhoneNumber] = useState("");
  const [editWorkerNik, setEditWorkerNik] = useState("");

  // Floating Action Menu & Firebase Quota Confirmation Modal states (Karyawan HO)
  const [openWorkerActionMenuId, setOpenWorkerActionMenuId] = useState<string | null>(null);
  const [workerActionMenuPos, setWorkerActionMenuPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [privateProfileWorker, setPrivateProfileWorker] = useState<Worker | null>(null);
  const [contractModalOpen, setContractModalOpen] = useState(false);
  const [contractInitialWorker, setContractInitialWorker] = useState<Worker | null>(null);
  const [contractOnboardingDraft, setContractOnboardingDraft] = useState<NewEmployeeOnboardingDraft | null>(null);
  const [skipPkwtForNewWorker, setSkipPkwtForNewWorker] = useState(false);
  const [pendingContractPrivateProfile, setPendingContractPrivateProfile] = useState<Partial<EmployeePrivateProfile> | null>(null);
  const [workerConfirmModal, setWorkerConfirmModal] = useState<{
    action: "deactivate" | "activate" | "delete";
    worker: Worker;
  } | null>(null);
  const [resequenceConfirmModalOpen, setResequenceConfirmModalOpen] = useState<boolean>(false);
  const [isSavingWorkerToFirebase, setIsSavingWorkerToFirebase] = useState<boolean>(false);

  const openWorkerActionDropdown = (workerId: string, triggerEl: HTMLElement) => {
    if (openWorkerActionMenuId === workerId) {
      setOpenWorkerActionMenuId(null);
      setWorkerActionMenuPos(null);
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < 220;
    setWorkerActionMenuPos({
      top: openUpward ? undefined : rect.bottom + 6,
      bottom: openUpward ? window.innerHeight - rect.top + 6 : undefined,
      right: Math.max(12, window.innerWidth - rect.right),
    });
    setOpenWorkerActionMenuId(workerId);
  };

  useEffect(() => {
    if (!openWorkerActionMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest(".worker-action-menu-root")) {
        setOpenWorkerActionMenuId(null);
        setWorkerActionMenuPos(null);
      }
    };
    const handleKeyOrScroll = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      setOpenWorkerActionMenuId(null);
      setWorkerActionMenuPos(null);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKeyOrScroll);
    window.addEventListener("scroll", handleKeyOrScroll, true);
    window.addEventListener("resize", handleKeyOrScroll);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKeyOrScroll);
      window.removeEventListener("scroll", handleKeyOrScroll, true);
      window.removeEventListener("resize", handleKeyOrScroll);
    };
  }, [openWorkerActionMenuId]);

  // Initialize Google Drive token sync on mount (decoupled from primary Firebase Auth)
  useEffect(() => {
    const unsubscribe = initAuth(
      (_user, token) => {
        setGoogleToken(token);
        const driveEmail = getActiveGoogleDriveAccount()?.email || LOCKED_MASTER_DRIVE_EMAIL;
        setGoogleUserEmail(driveEmail);
        setIsDriveConnected(true);
      },
      () => {
        const liveDriveTok = getStoredGoogleDriveToken(true);
        if (liveDriveTok) {
          setGoogleToken(liveDriveTok);
          setGoogleUserEmail(getActiveGoogleDriveAccount()?.email || LOCKED_MASTER_DRIVE_EMAIL);
          setIsDriveConnected(true);
        } else {
          setGoogleToken("");
          setGoogleUserEmail("");
          setIsDriveConnected(false);
        }
      }
    );
    return () => unsubscribe();
  }, []);

  // Automatically fetch unified Google Drive access token and refresh quota proactively on mount
  useEffect(() => {
    const fetchUnifiedDriveToken = async () => {
      try {
        const token = await triggerGoogleDriveAutoRefresh("menu-absensi-mount", true, false);
        if (token) {
          localStorage.setItem("g_access_token", token);
          setGoogleToken(token);
          setIsDriveConnected(true);
          const activeAccount = getActiveGoogleDriveAccount();
          setGoogleUserEmail(activeAccount?.email || getMasterDriveEmail());
        }
      } catch (err) {
        console.warn("Unified Drive Token fetch error:", err);
      }
    };
    fetchUnifiedDriveToken();

    // Listen for unified drive account switch across application
    const handleDriveSyncEvent = (e: any) => {
      const freshToken = e.detail?.accessToken || getStoredGoogleDriveToken(true);
      const activeAccount = e.detail?.activeAccount || getActiveGoogleDriveAccount();
      if (freshToken) {
        setGoogleToken(freshToken);
        setIsDriveConnected(true);
        setGoogleUserEmail(activeAccount?.email || LOCKED_MASTER_DRIVE_EMAIL);
      } else if (e.detail?.hasToken === false) {
        setGoogleToken("");
        setIsDriveConnected(false);
      }
    };

    window.addEventListener("nusantara-drive-updated", handleDriveSyncEvent);
    return () => window.removeEventListener("nusantara-drive-updated", handleDriveSyncEvent);
  }, []);

  // Automated background Google token check and refresh every 15 minutes
  useEffect(() => {
    const checkAndRefreshToken = async () => {
      try {
        const token = await ensureValidDriveToken(false);
        if (token) {
          localStorage.setItem("g_access_token", token);
          setGoogleToken(token);
          setIsDriveConnected(true);
          const activeAccount = getActiveGoogleDriveAccount();
          setGoogleUserEmail(activeAccount?.email || LOCKED_MASTER_DRIVE_EMAIL);
        }
      } catch (err) {
        console.warn("Background auto-refresh token check encountered:", err);
      }
    };

    const interval = setInterval(checkAndRefreshToken, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  // Helper to execute Google Drive / Sheets operations with active unified token & auto-renewal
  const executeWithAutoRefreshToken = async <T,>(actionFn: (activeToken: string) => Promise<T>): Promise<T> => {
    const targetEmail = getMasterDriveEmail() || LOCKED_MASTER_DRIVE_EMAIL;
    return executeDriveApiWithAutoRefresh(async (token) => {
      setGoogleToken(token);
      setIsDriveConnected(true);
      setGoogleUserEmail(getActiveGoogleDriveAccount()?.email || targetEmail);
      return await actionFn(token);
    }, {
      actionName: "Google Drive Absensi",
      interactiveIfRequired: true,
      targetEmail
    });
  };

  // Listen for PWA installation prompt
  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowInstallBtn(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    // Check if app is already installed / running in standalone mode
    if (window.matchMedia("(display-mode: standalone)").matches) {
      setShowInstallBtn(false);
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallPWA = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    console.log(`PWA install option: ${outcome}`);
    setDeferredPrompt(null);
    setShowInstallBtn(false);
  };

  // Save changes to localStorage on edit
  useEffect(() => {
    localStorage.setItem("karyawan_uang_makan", JSON.stringify(workers));
  }, [workers]);

  useEffect(() => {
    localStorage.setItem("absensi_uang_makan_records", JSON.stringify(attendanceRecords));
  }, [attendanceRecords]);

  useEffect(() => {
    localStorage.setItem("laporan_uang_makan_log", JSON.stringify(weeklyReports));
  }, [weeklyReports]);

  useEffect(() => {
    localStorage.setItem("petty_cash_reports", JSON.stringify(pettyCashReports));
  }, [pettyCashReports]);

  useEffect(() => {
    localStorage.setItem("petty_cash_holders_v2", JSON.stringify(pettyCashHolders));
  }, [pettyCashHolders]);

  useEffect(() => {
    if (pettyCashHolders.length > 0 && !pettyCashHolders.includes(selectedUploadHolder)) {
      setSelectedUploadHolder(pettyCashHolders[0]);
    }
  }, [pettyCashHolders, selectedUploadHolder]);

  useEffect(() => {
    if (selfWorker && lastInitializedWorkerId !== selfWorker.id) {
      setEditBankName(selfWorker.bankName || "");
      setEditBankAccount(selfWorker.bankAccount || "");
      setEditPhoneNumber(selfWorker.phoneNumber || "");
      setEditNik(selfWorker.nik || "");
      setEditPhotoUrl(selfWorker.photoUrl || "");
      setEditName(selfWorker.name || "");
      setEditRole(selfWorker.role || "");
      setLastInitializedWorkerId(selfWorker.id);
    }
  }, [selfWorker, lastInitializedWorkerId]);

  useEffect(() => {
    if (selfWorker) {
      const alreadyVerified = localStorage.getItem(`has_verified_profile_${selfWorker.id}`) === "true";
      if (alreadyVerified) {
        setHasVerifiedProfile(true);
      }
    }
  }, [selfWorker]);

  useEffect(() => {
    localStorage.setItem("global_allowance", globalAllowance.toString());
  }, [globalAllowance]);

  


  // Auto-generate and upload Weekly Report on Friday at end of office hours for Admin
  useEffect(() => {
    if (selfWorkerId) return; // Only admin runs this

    const checkAndAutoUpload = async () => {
      const today = new Date();
      // Friday (5) and end of office hours (hour >= 16:00) or check if triggered
      if (today.getDay() === 5 && today.getHours() >= 16) {
        const { monday, friday } = getWeekRange(today);
        
        // Check if report already generated this week
        const alreadyGenerated = weeklyReports.some(
          r => r.weekStartDate === monday && r.weekEndDate === friday
        );

        if (!alreadyGenerated && attendanceRecords.length > 0 && isDriveConnected && googleToken) {
          console.log("Friday end-of-office detected: Auto generating weekly report and syncing to Google Drive...");
          
          try {
            // 1. Generate Report
            const newReport: WeeklyReport = {
              id: "REP-" + Date.now().toString(),
              weekStartDate: monday,
              weekEndDate: friday,
              records: attendanceRecords,
              isSubmitted: true,
              submittedAt: new Date().toISOString(),
            };

            const updatedReports = [newReport, ...weeklyReports];
            setWeeklyReports(updatedReports);

            // 2. Sync to Firebase
            try {
              saveAttendanceToFirestore(attendanceRecords, workers, updatedReports).catch(() => {});
              console.log("Data synced to Firebase!");
            } catch (fbErr) {
              console.error("Firebase sync failed", fbErr);
            }

            // 3. Generate PDF and Upload to dedicated Google Drive folder (Separate from Voucher-APP)
            try {
              await executeWithAutoRefreshToken(async (tok) => {
                const { generateWeeklyReportPDFBlob } = await import('../lib/attendanceSheetGenerator');
                const pdfBlob = await generateWeeklyReportPDFBlob(newReport, workers, signatures);
                
                const fileName = `Rekap_Uang_Makan_${monday}_s.d._${friday}.pdf`;
                const [yStr, mStr, dStr] = (monday || "").split("-");
                const folderYear = yStr || today.getFullYear().toString();
                const monthNamesIndo = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
                const mIdx = Math.max(0, Math.min(11, (parseInt(mStr, 10) || (today.getMonth() + 1)) - 1));
                const monthNum = String(mIdx + 1).padStart(2, "0");
                const monthFolderName = `${monthNum} - ${monthNamesIndo[mIdx]}`;
                
                const dayNum = parseInt(dStr || "1", 10);
                const weekOrder = Math.min(5, Math.max(1, Math.ceil(dayNum / 7)));
                const weekOrderStr = String(weekOrder).padStart(2, "0");
                const periodFolderName = `${weekOrderStr} - Periode ${monday} s.d. ${friday}`;
                
                const folderId = await getOrCreateNestedFolder(tok, [
                  "ABSENSI-NMSA-APP",
                  "Laporan-Absensi-Uang-Makan",
                  folderYear,
                  monthFolderName,
                  periodFolderName
                ]);
                const pdfResult = await uploadFileToDrive(tok, folderId, fileName, pdfBlob);
                newReport.pdfDriveUrl = pdfResult.webViewLink;
                newReport.driveFileId = folderId;
                newReport.driveUrl = folderId;

                // Update Firebase and local state with the Google Drive links
                try {
                  saveAttendanceToFirestore(attendanceRecords, workers, updatedReports).catch(() => {});
                } catch (updateFbErr) {
                  console.error("Firebase update failed", updateFbErr);
                }

                
                alert("Laporan absensi hari Jumat otomatis terunggah aman ke Google Drive (Folder: Laporan-Absensi-NMSA)!");
              });
            } catch (driveErr) {
              console.error("Google Drive upload failed", driveErr);
            }
            
          } catch (e) {
            console.error(e);
          }
        }
      }
    };

    checkAndAutoUpload();
  }, [selfWorkerId, weeklyReports, attendanceRecords, isDriveConnected, googleToken, workers]);



  // --- Server Synchronization Logic ---
  const lastSharedStateSyncHashRef = useRef<string>("");
  const isHydratingSharedStateRef = useRef<boolean>(false);

  const buildSharedStatePayload = (
    workersList = workers,
    recordsList = attendanceRecords,
    weeklyRepList = weeklyReports,
    pettyRepList = pettyCashReports,
    pinVal = attendancePin,
    signaturesList = signatures,
    holdersList = pettyCashHolders,
    logsList = attendanceLogs,
    methodVal = waMethod,
    hourVal = autoReminderHour,
    authoritativeDates: string[] = []
  ) => {
    const activeWorkerIdList = (workersList || []).map((w) => String(w?.id || "").trim()).filter(Boolean);
    const activeWorkerIdSet = new Set(activeWorkerIdList);
    return {
      workers: workersList,
      deletedWorkerIds: getDeletedWorkerIds().filter((id) => id !== "W07" && !activeWorkerIdSet.has(id)),
      unblockWorkerIds: activeWorkerIdList,
      attendanceRecords: recordsList,
    authoritativeDates,
    weeklyReports: weeklyRepList,
    pettyCashReports: pettyRepList,
    attendancePin: pinVal,
    signatures: signaturesList,
    pettyCashHolders: holdersList,
    attendanceLogs: logsList,
      waMethod: methodVal,
      autoReminderHour: hourVal,
      autoDriveBackupEnabled: autoBackupSettings.autoSyncAbsen || autoBackupSettings.enabled,
      autoDriveBackupHour: driveUploadHour,
      autoDriveBackupFolderId,
      autoDriveSkipWeekends,
    };
  };

  const syncDriveScheduleToCloud = async (overrides?: {
    enabled?: boolean;
    uploadHour?: string;
    folderId?: string;
    skipWeekends?: boolean;
  }) => {
    const nextEnabled = overrides?.enabled ?? (autoBackupSettings.autoSyncAbsen || autoBackupSettings.enabled);
    const nextHour = overrides?.uploadHour ?? driveUploadHour;
    const nextFolderId = overrides?.folderId !== undefined ? overrides.folderId : autoDriveBackupFolderId;
    const nextSkipWeekends = overrides?.skipWeekends ?? autoDriveSkipWeekends;

    googleDriveAutoBackup.saveSettings({
      enabled: nextEnabled,
      autoSyncAbsen: nextEnabled,
      uploadHour: nextHour,
    });
    setAutoBackupSettings(googleDriveAutoBackup.getSettings());
    try {
      localStorage.setItem("nmsa_auto_drive_folder_id", nextFolderId);
      localStorage.setItem("nmsa_auto_drive_skip_weekends", nextSkipWeekends ? "true" : "false");
    } catch (_) {}

    saveDriveBackupSettingsToFirestore({
      autoDriveBackupEnabled: nextEnabled,
      autoDriveBackupHour: nextHour,
      autoDriveBackupFolderId: nextFolderId,
      autoDriveSkipWeekends: nextSkipWeekends,
    }).catch(() => {});

    try {
      await apiFetch("/api/shared-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          autoDriveBackupEnabled: nextEnabled,
          autoDriveBackupHour: nextHour,
          autoDriveBackupFolderId: nextFolderId,
          autoDriveSkipWeekends: nextSkipWeekends,
        }),
      });
    } catch (_) {}
  };

  const handleTestServerDriveCron = async () => {
    setIsTestingDriveCron(true);
    setDriveCronTestMessage(null);
    try {
      await syncDriveScheduleToCloud();
      const res = await apiFetch("/api/attendance/cron-drive-backup?force=true", {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setDriveCronTestMessage({
          type: "success",
          text: data.message || "Cadangan absensi server berhasil dikirim ke Google Drive!",
        });
        if (data.pdfUrl) setLastDriveBackupUrl(data.pdfUrl);
        if (data.todayYMD) setLastDriveBackupSentDate(data.todayYMD);
        await fetchSharedState(true);
      } else {
        setDriveCronTestMessage({
          type: "error",
          text: data?.message || data?.error || "Gagal menjalankan cron backup Google Drive di server.",
        });
        await fetchSharedState(true);
      }
    } catch (err: any) {
      setDriveCronTestMessage({
        type: "error",
        text: err?.message || "Gagal menghubungi endpoint cron backup server.",
      });
    } finally {
      setIsTestingDriveCron(false);
    }
  };

  // Helper to sync state to server
  const syncStateToServer = async (
    workersList = workers,
    recordsList = attendanceRecords,
    weeklyRepList = weeklyReports,
    pettyRepList = pettyCashReports,
    pinVal = attendancePin,
    signaturesList = signatures,
    holdersList = pettyCashHolders,
    logsList = attendanceLogs,
    methodVal = waMethod,
    hourVal = autoReminderHour,
    authoritativeDates: string[] = []
  ) => {
    try {
      const payload = buildSharedStatePayload(
        workersList,
        recordsList,
        weeklyRepList,
        pettyRepList,
        pinVal,
        signaturesList,
        holdersList,
        logsList,
        methodVal,
        hourVal,
        authoritativeDates
      );
      const payloadStr = JSON.stringify(payload);
      if (payloadStr === lastSharedStateSyncHashRef.current) {
        return;
      }

      setServerSyncing(true);
      const res = await apiFetch("/api/shared-state", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: payloadStr,
      });
      if (res.ok) {
        lastSharedStateSyncHashRef.current = payloadStr;
        setLastSynced(new Date().toLocaleTimeString("id-ID"));
      }
    } catch (err) {
      console.error("Gagal sinkronisasi data ke server:", err);
    } finally {
      setServerSyncing(false);
    }
  };

  // Send late connection reminder now via unified Baileys module
  const handleSendLateReminderNow = async () => {
    setIsSendingLateReminder(true);
    try {
      const data = await triggerBaileysReminder(true);
      if (data.success) {
        setShowLateReminderConfirm(false);
        await fetchSharedState(true);
        await refreshBaileysStatus();
        alert(data.message || "Berhasil! Pesan pengingat telah dikirim ke karyawan yang belum absen hari ini.");
      } else {
        alert("Gagal mengirim pengingat: " + (data.message || data.error || "Terjadi kesalahan"));
      }
    } catch (err) {
      console.error("Error sending late reminder:", err);
      alert("Terjadi kesalahan jaringan saat mencoba mengirim pengingat.");
    } finally {
      setIsSendingLateReminder(false);
    }
  };

  // Dismiss late connection reminder prompt for today
  const handleDismissLateReminder = () => {
    const todayYMD = new Date().toLocaleDateString("en-CA");
    localStorage.setItem(`wa_late_reminder_dismissed_${todayYMD}`, "true");
    setShowLateReminderConfirm(false);
  };

  // Reusable function to load shared state from server (attendance scope only, excludes 2 MB submissions)
  const fetchSharedState = async (quiet = false) => {
    try {
      if (!quiet) setServerSyncing(true);
      const res = await apiFetch("/api/shared-state?scope=attendance");
      if (res.ok) {
        const data = await res.json();
        if (data) {
          isHydratingSharedStateRef.current = true;
          setTimeout(() => { isHydratingSharedStateRef.current = false; }, 1500);
          let resolvedWorkers: Worker[] = workers;
          const deletedTsMap: Record<string, number> =
            data.deletedWorkerTimestamps && typeof data.deletedWorkerTimestamps === "object"
              ? data.deletedWorkerTimestamps
              : {};
          const incomingServerWorkers: Worker[] = Array.isArray(data.workers)
            ? data.workers.filter(
                (w: any) =>
                  !(String(w?.id || "").trim().toUpperCase() === "W07" && String(w?.name || "").toLowerCase().includes("faranabila"))
              )
            : [];
          const activeOverrideIds = new Set<string>(["W07"]);
          incomingServerWorkers.forEach((sw: any) => {
            const sId = String(sw?.id || "").trim();
            if (!sId) return;
            const swTime = Number(sw?.updatedAt || 0);
            const srvDelTime = Number(deletedTsMap[sId] || 0);
            if (!getDeletedWorkerIds().includes(sId) || swTime > srvDelTime) {
              activeOverrideIds.add(sId);
            }
          });
          workers.forEach((lw) => {
            const lId = String(lw?.id || "").trim();
            if (!lId) return;
            const localTime = Number(lw.updatedAt || 0);
            const serverDelTime = Number(deletedTsMap[lId] || 0);
            if (localTime > serverDelTime || Date.now() - lastUserInteractionTimeRef.current < 15000) {
              activeOverrideIds.add(lId);
            }
          });
          const rawDeleted = Array.isArray(data.deletedWorkerIds)
            ? [...getDeletedWorkerIds(), ...data.deletedWorkerIds]
            : getDeletedWorkerIds();
          const deletedIds = saveDeletedWorkerIds(
            rawDeleted.filter((id) => !activeOverrideIds.has(String(id).trim()))
          );
          if (incomingServerWorkers.length > 0 && Date.now() - lastUserInteractionTimeRef.current >= 15000) {
            const nonDeletedDefaults = INITIAL_WORKERS.filter(dw => !deletedIds.includes(dw.id));
            const serverWithDefaults = mergeWorkerListsSafely(incomingServerWorkers, nonDeletedDefaults, deletedIds);
            resolvedWorkers = mergeWorkerListsSafely(workers, serverWithDefaults, deletedIds);
            setWorkers((prevWorkers) => {
              // Merge safely so stale server/Vercel state NEVER erases newly added Firestore/local workers
              const safelyMerged = mergeWorkerListsSafely(prevWorkers, serverWithDefaults, deletedIds);
              if (JSON.stringify(prevWorkers) !== JSON.stringify(safelyMerged)) {
                try {
                  localStorage.setItem("karyawan_uang_makan", JSON.stringify(safelyMerged));
                  localStorage.setItem("workers_v1", JSON.stringify(safelyMerged));
                } catch (_) {}
                return safelyMerged;
              }
              return prevWorkers;
            });
          }

          if (data.attendanceRecords && Array.isArray(data.attendanceRecords)) {
            const allWorkerIds = new Set([
              ...resolvedWorkers.map((w: any) => w.id),
              ...data.attendanceRecords.map((r: any) => r?.workerId).filter(Boolean),
            ].filter((id) => !deletedIds.includes(id)));

            setAttendanceRecords((prevLocal) => {
              const mergedList = mergeAttendanceRecordsAuthoritatively(
                prevLocal || [],
                data.attendanceRecords,
                {
                  localMods: localRecordModificationsRef.current,
                  localImmunityMs: 60000,
                  authoritativeCloud: false,
                  allowedWorkerIds: allWorkerIds,
                  deletedWorkerIds: deletedIds,
                }
              );

              if (JSON.stringify(prevLocal) === JSON.stringify(mergedList)) {
                return prevLocal;
              }
              try {
                localStorage.setItem("absensi_uang_makan_records", JSON.stringify(mergedList));
              } catch (e) {}
              return mergedList;
            });
          }
          if (data.weeklyReports && Array.isArray(data.weeklyReports)) {
            setWeeklyReports((prevLocal) => {
              const combined: WeeklyReport[] = [...(prevLocal || [])];
              // Also check localStorage
              try {
                const stored = localStorage.getItem("laporan_uang_makan_log") || 
                               localStorage.getItem("weekly_reports_nmsa") || 
                               localStorage.getItem("weekly_reports");
                if (stored) {
                  const parsed = JSON.parse(stored);
                  if (Array.isArray(parsed)) {
                    combined.push(...parsed);
                  }
                }
              } catch (e) {}

              // Add server reports
              combined.push(...data.weeklyReports);
              const merged = deduplicateWeeklyReports(combined);
              if (JSON.stringify(prevLocal) === JSON.stringify(merged)) {
                return prevLocal; // Prevent re-render if identical!
              }

              try {
                localStorage.setItem("laporan_uang_makan_log", JSON.stringify(merged));
                localStorage.setItem("weekly_reports_nmsa", JSON.stringify(merged));
                localStorage.setItem("weekly_reports", JSON.stringify(merged));
              } catch (e) {}
              return merged;
            });
          }
          if (data.pettyCashReports && Array.isArray(data.pettyCashReports)) {
            setPettyCashReports((prev) => (JSON.stringify(prev) === JSON.stringify(data.pettyCashReports) ? prev : data.pettyCashReports));
          }
          if (data.attendancePin) {
            setAttendancePin((prev) => (prev === data.attendancePin ? prev : data.attendancePin));
          }
          if (data.signatures) {
            setSignatures((prev) => (JSON.stringify(prev) === JSON.stringify(data.signatures) ? prev : data.signatures));
          }
          if (data.pettyCashHolders && Array.isArray(data.pettyCashHolders) && data.pettyCashHolders.length > 0) {
            setPettyCashHolders((prev) => (JSON.stringify(prev) === JSON.stringify(data.pettyCashHolders) ? prev : data.pettyCashHolders));
          }
          if (data.attendanceLogs) {
            setAttendanceLogs((prev) => (JSON.stringify(prev) === JSON.stringify(data.attendanceLogs) ? prev : data.attendanceLogs));
          }
          
          if (data.waMethod) setWaMethod(data.waMethod);
          if (data.autoReminderHour) setAutoReminderHour(data.autoReminderHour);
          
          if (data.lastCronPing !== undefined) setLastCronPing(data.lastCronPing);
          if (data.lastCronStatus !== undefined) setLastCronStatus(data.lastCronStatus);
          if (data.lastCronSentDate !== undefined) setLastCronSentDate(data.lastCronSentDate);

          if (data.autoDriveBackupHour) {
            setDriveUploadHour(data.autoDriveBackupHour);
            googleDriveAutoBackup.saveSettings({ uploadHour: data.autoDriveBackupHour });
          }
          if (data.autoDriveBackupEnabled !== undefined) {
            googleDriveAutoBackup.saveSettings({
              enabled: Boolean(data.autoDriveBackupEnabled),
              autoSyncAbsen: Boolean(data.autoDriveBackupEnabled),
            });
          }
          setAutoBackupSettings(googleDriveAutoBackup.getSettings());
          if (data.autoDriveBackupFolderId !== undefined) {
            setAutoDriveBackupFolderId(String(data.autoDriveBackupFolderId || ""));
            try { localStorage.setItem("nmsa_auto_drive_folder_id", String(data.autoDriveBackupFolderId || "")); } catch (_) {}
          }
          if (data.autoDriveSkipWeekends !== undefined) {
            const skipVal = data.autoDriveSkipWeekends !== false;
            setAutoDriveSkipWeekends(skipVal);
            try { localStorage.setItem("nmsa_auto_drive_skip_weekends", skipVal ? "true" : "false"); } catch (_) {}
          }
          if (data.lastDriveBackupSentDate !== undefined) setLastDriveBackupSentDate(data.lastDriveBackupSentDate || "");
          if (data.lastDriveBackupPing !== undefined) setLastDriveBackupPing(data.lastDriveBackupPing || "");
          if (data.lastDriveBackupStatus !== undefined) setLastDriveBackupStatus(data.lastDriveBackupStatus || "");
          if (data.lastDriveBackupUrl !== undefined) setLastDriveBackupUrl(data.lastDriveBackupUrl || "");
          if (data.hasServerDriveAuth !== undefined) setHasServerDriveAuth(Boolean(data.hasServerDriveAuth));
          if (data.serverDriveAuthMode !== undefined) setServerDriveAuthMode(String(data.serverDriveAuthMode || "none"));
          if (data.serviceAccountEmail !== undefined) setServiceAccountEmail(data.serviceAccountEmail || null);
          if (data.connectedDriveEmail !== undefined) setConnectedDriveEmail(data.connectedDriveEmail || null);
          
          if (!quiet) setLastSynced(new Date().toLocaleTimeString("id-ID"));
        } else if (!quiet) {
          // Server has no data (first startup), sync our initial local storage data
          await fetch("/api/shared-state", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              workers,
              attendanceRecords,
              weeklyReports,
              pettyCashReports,
              attendancePin,
              signatures,
              pettyCashHolders,
              attendanceLogs,
              waMethod,
              autoReminderHour,
            }),
          });
          setLastSynced(new Date().toLocaleTimeString("id-ID"));
        }
      }
    } catch (err) {
      console.warn("Gagal memuat shared-state dari server (menggunakan cache lokal):", err);
    } finally {
      if (!quiet) setServerSyncing(false);
      setInitialFetchDone(true);
    }
  };

  // 1. Load shared state on mount — strictly CACHE-FIRST for Firestore to conserve read quota
  useEffect(() => {
    const cacheWarm = hasLocalAttendanceCache();
    fetchSharedState(cacheWarm);

    // If local attendance cache already exists, DO NOT hit Firestore on every open/reload/app update.
    // Users can explicitly click "Sinkron Cloud" anytime to pull remote updates.
    if (cacheWarm) {
      setInitialFetchDone(true);
      return;
    }

    // Fresh device / empty cache: query Firestore once to hydrate workers, attendance, and weekly reports
    (async () => {
      try {
        const [fbData, discreteWorkers] = await Promise.all([
          loadAttendanceFromFirestore().catch(() => null),
          loadWorkersFromFirestore().catch(() => [] as Worker[])
        ]);

        const activeMasterIds = new Set<string>(["W07"]);
        (discreteWorkers || []).forEach((w) => {
          if (w?.id && !(w.id === "W07" && (w.name || "").toLowerCase().includes("faranabila"))) {
            activeMasterIds.add(String(w.id).trim());
          }
        });
        const deletedIds = saveDeletedWorkerIds(
          getDeletedWorkerIds().filter((id) => !activeMasterIds.has(String(id).trim()))
        );
        const combinedCloudWorkers = mergeWorkerListsSafely(
          discreteWorkers || [],
          fbData?.workers || [],
          deletedIds
        );
        let syncedWorkersForServer = workers;
        if (combinedCloudWorkers.length > 0) {
          syncedWorkersForServer = mergeWorkerListsSafely(combinedCloudWorkers, workers, deletedIds);
          setWorkers((prevW) => {
            const merged = mergeWorkerListsSafely(combinedCloudWorkers, prevW, deletedIds);
            try {
              localStorage.setItem("karyawan_uang_makan", JSON.stringify(merged));
              localStorage.setItem("workers_v1", JSON.stringify(merged));
            } catch (_) {}
            return JSON.stringify(prevW) === JSON.stringify(merged) ? prevW : merged;
          });
        }

        if (fbData && fbData.attendanceRecords && fbData.attendanceRecords.length > 0) {
          let storedLocalRecords: AttendanceRecord[] = attendanceRecords;
          try {
            const lsRaw = localStorage.getItem("absensi_uang_makan_records");
            if (lsRaw) {
              const parsed = JSON.parse(lsRaw);
              if (Array.isArray(parsed) && parsed.length > 0) {
                storedLocalRecords = parsed;
              }
            }
          } catch (_) {}

          const finalMergedRecords = mergeAttendanceRecordsAuthoritatively(
            storedLocalRecords || [],
            fbData.attendanceRecords,
            {
              localMods: localRecordModificationsRef.current,
              localImmunityMs: 15000,
              authoritativeCloud: true,
              deletedWorkerIds: deletedIds,
            }
          );

          setAttendanceRecords((prevLocal) => {
            const mergedWithState = mergeAttendanceRecordsAuthoritatively(
              prevLocal || [],
              finalMergedRecords,
              {
                localMods: localRecordModificationsRef.current,
                localImmunityMs: 15000,
                authoritativeCloud: true,
                deletedWorkerIds: deletedIds,
              }
            );
            try {
              localStorage.setItem("absensi_uang_makan_records", JSON.stringify(mergedWithState));
            } catch (_) {}
            return mergedWithState;
          });

          let mergedReportsForServer = weeklyReports;
          if (fbData.weeklyReports && fbData.weeklyReports.length > 0) {
            mergedReportsForServer = deduplicateWeeklyReports([...(weeklyReports || []), ...fbData.weeklyReports]);
            setWeeklyReports((prev) => {
              const deduped = deduplicateWeeklyReports([...(prev || []), ...fbData.weeklyReports]);
              try {
                localStorage.setItem("laporan_uang_makan_log", JSON.stringify(deduped));
                localStorage.setItem("weekly_reports_nmsa", JSON.stringify(deduped));
                localStorage.setItem("weekly_reports", JSON.stringify(deduped));
              } catch (_) {}
              return deduped;
            });
          }

          // Repopulate Render server memory/data-store.json with latest Firestore state after any GitHub redeploy
          syncStateToServer(
            syncedWorkersForServer,
            finalMergedRecords,
            mergedReportsForServer,
            pettyCashReports,
            attendancePin,
            signatures,
            pettyCashHolders,
            attendanceLogs,
            waMethod,
            autoReminderHour,
            []
          ).catch(() => {});

          // If local/server had newer self-attendance dates missing in Firestore, push back to Firestore automatically
          if (hasAbsenAuthUser()) {
            const countTrueDates = (recs: AttendanceRecord[]) =>
              (recs || []).reduce((acc, r) => acc + Object.values(r?.attendance || {}).filter((v) => v === true).length, 0);
            if (countTrueDates(finalMergedRecords) > countTrueDates(fbData.attendanceRecords)) {
              saveAttendanceToFirestore(finalMergedRecords, syncedWorkersForServer, mergedReportsForServer).catch(() => {});
            }
          }

          // Otomatis arahkan tampilan tanggal ke minggu yang memiliki data absensi aktif jika minggu saat ini kosong
          if (fbData.latestActiveDate) {
            const curWeekHasAny = finalMergedRecords.some(r => {
              if (!r.attendance) return false;
              return weekDates.some(d => r.attendance[d] === true);
            });
            if (!curWeekHasAny) {
              const activeD = new Date(fbData.latestActiveDate + "T12:00:00");
              if (!isNaN(activeD.getTime())) {
                setSelectedDate(activeD);
                console.log(`⚡ [Firebase Auto-Sync] Mengarahkan tampilan ke minggu dengan data absensi aktif (${fbData.latestActiveDate})`);
              }
            }
          }
        }
        const cloudDriveCfg = await loadDriveBackupSettingsFromFirestore().catch(() => null);
        if (cloudDriveCfg) {
          setDriveUploadHour(cloudDriveCfg.autoDriveBackupHour || "17:00");
          googleDriveAutoBackup.saveSettings({
            enabled: cloudDriveCfg.autoDriveBackupEnabled,
            autoSyncAbsen: cloudDriveCfg.autoDriveBackupEnabled,
            uploadHour: cloudDriveCfg.autoDriveBackupHour || "17:00",
          });
          setAutoBackupSettings(googleDriveAutoBackup.getSettings());
          if (cloudDriveCfg.autoDriveBackupFolderId !== undefined) {
            setAutoDriveBackupFolderId(cloudDriveCfg.autoDriveBackupFolderId);
          }
          if (cloudDriveCfg.autoDriveSkipWeekends !== undefined) {
            setAutoDriveSkipWeekends(cloudDriveCfg.autoDriveSkipWeekends);
          }
        }
      } catch (fbErr) {
        console.warn("Direct Firestore initial load notice:", fbErr);
      }
    })();

    const fallbackTimer = setTimeout(() => {
      setInitialFetchDone(true);
    }, 2000);
    return () => clearTimeout(fallbackTimer);
  }, []);

  // 1b. Realtime sync listener — only attach on mount when local cache is empty to avoid
  // repeated Firestore reads on every app open/update when cached data is already present.
  useEffect(() => {
    const handleExternalWorkersSync = (e: any) => {
      const synced = e?.detail?.workers;
      if (Array.isArray(synced) && synced.length > 0) {
        const deletedIds = getDeletedWorkerIds();
        setWorkers((prevW) => mergeWorkerListsSafely(synced, prevW, deletedIds));
      }
    };
    window.addEventListener("nmsa-workers-updated", handleExternalWorkersSync);

    if (hasLocalAttendanceCache()) {
      return () => {
        window.removeEventListener("nmsa-workers-updated", handleExternalWorkersSync);
      };
    }

    const unsub = subscribeToAttendanceFromFirestore((cloudData) => {
      if (cloudData.attendanceRecords && cloudData.attendanceRecords.length > 0) {
        const deletedIds = getDeletedWorkerIds();
        setAttendanceRecords((prevLocal) => {
          const merged = mergeAttendanceRecordsAuthoritatively(
            prevLocal || [],
            cloudData.attendanceRecords,
            {
              localMods: localRecordModificationsRef.current,
              localImmunityMs: 15000,
              authoritativeCloud: true,
              deletedWorkerIds: deletedIds,
            }
          );
          const serializeClean = (recs: any[]) => {
            return (recs || []).map(r => {
              const cleanAtt: Record<string, boolean> = {};
              if (r && r.attendance) {
                Object.entries(r.attendance).forEach(([k, v]) => {
                  if (v === true) cleanAtt[k] = true;
                });
              }
              return {
                workerId: r.workerId,
                att: cleanAtt,
                cs: r.customStatus || {},
                rs: r.reasons || {},
                ts: r.dateUpdatedAt || {}
              };
            }).sort((a, b) => (a.workerId || '').localeCompare(b.workerId || ''));
          };

          if (JSON.stringify(serializeClean(prevLocal)) === JSON.stringify(serializeClean(merged))) {
            return prevLocal;
          }
          try {
            localStorage.setItem("absensi_uang_makan_records", JSON.stringify(merged));
          } catch (_) {}
          console.log(`⚡ [Realtime Sync] Sinkronisasi Firestore realtime diterapkan (${merged.length} records)`);
          return merged;
        });
      }
      if (cloudData.workers && cloudData.workers.length > 0 && Date.now() - lastUserInteractionTimeRef.current >= 10000) {
        const deletedIds = getDeletedWorkerIds().filter((id) => id !== "W07");
        setWorkers((prevW) => {
          const merged = mergeWorkerListsSafely(prevW, cloudData.workers, deletedIds);
          if (JSON.stringify(prevW) === JSON.stringify(merged)) return prevW;
          try {
            localStorage.setItem("karyawan_uang_makan", JSON.stringify(merged));
            localStorage.setItem("workers_v1", JSON.stringify(merged));
          } catch (_) {}
          return merged;
        });
      }
      if (cloudData.weeklyReports && cloudData.weeklyReports.length > 0) {
        setWeeklyReports((prevR) => {
          const mergedReports = deduplicateWeeklyReports([...(prevR || []), ...cloudData.weeklyReports]);
          if (JSON.stringify(prevR) === JSON.stringify(mergedReports)) return prevR;
          try {
            localStorage.setItem("laporan_uang_makan_log", JSON.stringify(mergedReports));
            localStorage.setItem("weekly_reports_nmsa", JSON.stringify(mergedReports));
            localStorage.setItem("weekly_reports", JSON.stringify(mergedReports));
          } catch (_) {}
          return mergedReports;
        });
      }
    });

    const unsubWorkersMaster = subscribeToWorkersMasterFromFirestore((masterWorkers, deletedIds) => {
      if (Date.now() - lastUserInteractionTimeRef.current < 10000) {
        return;
      }
      setWorkers((prevW) => {
        const cleaned = mergeWorkerListsSafely(masterWorkers, prevW, deletedIds);
        if (JSON.stringify(prevW) === JSON.stringify(cleaned)) return prevW;
        try {
          localStorage.setItem("karyawan_uang_makan", JSON.stringify(cleaned));
          localStorage.setItem("workers_v1", JSON.stringify(cleaned));
        } catch (_) {}
        return cleaned;
      });
    });

    return () => {
      unsub();
      unsubWorkersMaster();
      window.removeEventListener("nmsa-workers-updated", handleExternalWorkersSync);
    };
  }, []);

  // 1c. Periodic unobtrusive fallback sync (5 minutes — Firestore onSnapshot already provides realtime updates)
  useEffect(() => {
    if (!initialFetchDone) return;
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        if (Date.now() - lastUserInteractionTimeRef.current < 45000) {
          return; // Skip quiet polling when user is actively interacting
        }
        fetchSharedState(true);
      }
    }, 300000);

    return () => {
      clearInterval(interval);
    };
  }, [initialFetchDone]);

  // 1d. One-time safe recovery for W07 ("Andi Respati Syarif") if an earlier W08 -> W07 rename dropped him via legacy W07 tombstone
  useEffect(() => {
    if (!initialFetchDone) return;
    const RECOVERY_KEY = "nmsa_recover_w07_andi_v1";
    try {
      if (localStorage.getItem(RECOVERY_KEY) === "1") return;
    } catch (_) {
      return;
    }

    const timer = setTimeout(async () => {
      try {
        if (localStorage.getItem(RECOVERY_KEY) === "1") return;
        const alreadyHasAndi = workers.some(
          (w) =>
            w.id === "W07" ||
            w.id === "W08" ||
            String(w.name || "").toLowerCase().includes("respati")
        );
        if (alreadyHasAndi) {
          localStorage.setItem(RECOVERY_KEY, "1");
          return;
        }
        const hadReplacedW08 = getDeletedWorkerIds().includes("W08");
        const hasW07Att = attendanceRecords.some((r) => r.workerId === "W07");
        if (workers.length > 0 && (hadReplacedW08 || hasW07Att)) {
          const templateW08 = INITIAL_WORKERS.find(
            (w) => w.id === "W08" || String(w.name || "").toLowerCase().includes("respati")
          );
          if (templateW08) {
            removeDeletedWorkerId("W07");
            const restoredWorker: Worker = {
              ...templateW08,
              id: "W07",
              employeeNumber: templateW08.employeeNumber || "NMSA-007",
              nik: templateW08.employeeNumber || "NMSA-007",
              updatedAt: Date.now(),
            };
            const nextWorkers = [...workers, restoredWorker].sort((a, b) =>
              (a.id || "").localeCompare(b.id || "", undefined, { numeric: true })
            );
            setWorkers(nextWorkers);
            localStorage.setItem("karyawan_uang_makan", JSON.stringify(nextWorkers));
            localStorage.setItem("workers_v1", JSON.stringify(nextWorkers));
            localStorage.setItem(RECOVERY_KEY, "1");
            await saveWorkerToFirestoreWithStatus(restoredWorker, nextWorkers).catch(() => {});
            syncStateToServer(nextWorkers, attendanceRecords, weeklyReports).catch(() => {});
          }
        } else if (workers.length > 0) {
          localStorage.setItem(RECOVERY_KEY, "1");
        }
      } catch (_) {}
    }, 2500);

    return () => clearTimeout(timer);
  }, [initialFetchDone, workers, attendanceRecords]);

  // 2. Debounced auto-save to server when states change (only after initial load, skips hydration echoes)
  useEffect(() => {
    if (!initialFetchDone || isHydratingSharedStateRef.current) return;
    const timer = setTimeout(() => {
      syncStateToServer(
        workers, 
        attendanceRecords, 
        weeklyReports, 
        pettyCashReports, 
        attendancePin, 
        signatures, 
        pettyCashHolders, 
        attendanceLogs,
        waMethod,
        autoReminderHour
      );
    }, 1200); // 1.2s debounce
    return () => clearTimeout(timer);
  }, [
    workers, 
    attendanceRecords, 
    weeklyReports, 
    pettyCashReports, 
    attendancePin, 
    pettyCashHolders, 
    attendanceLogs, 
    waMethod, 
    autoReminderHour, 
    initialFetchDone
  ]);

  // 3. Worker self-attendance handlers (flexible matcher: case-insensitive, phone, or name)
  useEffect(() => {
    if (selfWorkerId && workers.length > 0) {
      const cleanTarget = String(selfWorkerId).trim().toLowerCase();
      const cleanDigits = String(selfWorkerId).replace(/[^0-9]/g, "");
      const matched = workers.find((w) => {
        if (w.id && w.id.toLowerCase() === cleanTarget) return true;
        if (w.name && w.name.toLowerCase() === cleanTarget) return true;
        if (w.name && (w.name.toLowerCase().includes(cleanTarget) || cleanTarget.includes(w.name.toLowerCase()))) return true;
        if (cleanDigits.length >= 8 && w.phoneNumber) {
          const pDigits = w.phoneNumber.replace(/[^0-9]/g, "");
          if (pDigits.endsWith(cleanDigits) || cleanDigits.endsWith(pDigits)) return true;
        }
        const wDigits = w.id ? w.id.replace(/[^0-9]/g, "") : "";
        if (cleanDigits && wDigits && (cleanDigits === wDigits || parseInt(cleanDigits) === parseInt(wDigits))) return true;
        return false;
      });
      if (matched) {
        setSelfWorker(matched);
      }
    }
  }, [selfWorkerId, workers]);

  useEffect(() => {
    if (selfWorker) {
      const todayYMD = formatLocalYYYYMMDD(new Date());
      const workerRecord = attendanceRecords.find((r) => r.workerId === selfWorker.id);
      if (workerRecord) {
        const hasAttended = Boolean(
          (workerRecord.attendance && workerRecord.attendance[todayYMD] === true) ||
          (workerRecord.customStatus && workerRecord.customStatus[todayYMD])
        );
        setSelfIsAttendedToday(hasAttended);
      } else {
        setSelfIsAttendedToday(false);
      }
    }
  }, [selfWorker, attendanceRecords]);

  const todayYMDStr = formatLocalYYYYMMDD(new Date());

  const [serverHolidayStatus, setServerHolidayStatus] = useState<{ isHoliday: boolean; reason: string | null } | null>(null);

  useEffect(() => {
    const checkHolidayApi = async () => {
      try {
        const res = await fetch(`/api/check-holiday?date=${todayYMDStr}`);
        if (res.ok) {
          const data = await res.json();
          setServerHolidayStatus({ isHoliday: Boolean(data.isHoliday), reason: data.reason || null });
        }
      } catch (e) {
        // ignore
      }
    };
    checkHolidayApi();
  }, [todayYMDStr]);

  const clientHolidayStatus = useMemo(() => {
    return checkIsHolidayOrWeekendClient(todayYMDStr);
  }, [todayYMDStr]);

  const activeHolidayStatus = useMemo(() => {
    if (serverHolidayStatus?.isHoliday) return serverHolidayStatus;
    if (clientHolidayStatus.isHoliday) return clientHolidayStatus;
    return { isHoliday: false, reason: null };
  }, [serverHolidayStatus, clientHolidayStatus]);

  const holidayNotifInfo = useMemo(() => {
    if (!activeHolidayStatus.isHoliday) return null;
    return getDynamicHolidayInfo(
      selfWorker?.name || "Karyawan",
      selfWorker?.id || "worker",
      todayYMDStr,
      activeHolidayStatus.reason || "Hari Libur / Tanggal Merah"
    );
  }, [selfWorker?.name, selfWorker?.id, todayYMDStr, activeHolidayStatus]);

  const alreadyAttendedInfo = useMemo(() => {
    return getDynamicAlreadyAttendedInfo(
      selfWorker?.name || "Karyawan",
      selfWorker?.id || "worker",
      todayYMDStr
    );
  }, [selfWorker?.name, selfWorker?.id, todayYMDStr]);

  useEffect(() => {
    if (selfWorkerId) {
      const timer = setInterval(() => {
        const now = new Date();
        setLiveTime(
          now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
        );
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [selfWorkerId]);

  // --- QUICK ATTENDANCE INJECTED STATES & ACTIONS ---
  const isQuickMode = urlParams.get("quick") === "true";
  const [quickSubmitState, setQuickSubmitState] = useState<"idle" | "submitting" | "success" | "error" | "outside" | "friday_sign">("idle");
  const [quickSubmitMessage, setQuickSubmitMessage] = useState<string>("");
  const [selectedQuickStatus, setSelectedQuickStatus] = useState<string>("");
  const [showReasonInputFor, setShowReasonInputFor] = useState<string | null>(null);
  const [customReasonText, setCustomReasonText] = useState<string>("");

  const triggerQuickCheckIn = async (
    status: string, 
    overrideCoords?: { latitude: number; longitude: number }, 
    customReason?: string,
    customSignature?: string | null
  ) => {
    if (!selfWorkerId) return;
    setQuickSubmitState("submitting");
    setSelectedQuickStatus(status);
    try {
      const todayYMD = formatLocalYYYYMMDD(new Date());
      const activeCoords = overrideCoords || userCoords;
      const signatureToUse = customSignature || fridaySignatureDraft || signatures[selfWorkerId] || undefined;
      let handledByServer = false;

      try {
        const response = await fetch("/api/quick-self-attend", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workerId: selfWorkerId,
            date: todayYMD,
            latitude: activeCoords ? activeCoords.latitude : undefined,
            longitude: activeCoords ? activeCoords.longitude : undefined,
            status: status,
            reason: customReason,
            signature: signatureToUse,
            isFriday: isFridayToday
          })
        });

        if (response.ok) {
          const data = await response.json();
          if (data.success) {
            handledByServer = true;
            setQuickSubmitState("success");
            setQuickSubmitMessage(data.message);
            setSelfIsAttendedToday(true);
            if (data.verification) {
              setFridayServerVerification(data.verification);
            }
            if (signatureToUse) {
              setSignatures(prev => ({ ...prev, [selfWorkerId]: signatureToUse }));
              try {
                const current = JSON.parse(localStorage.getItem("weekly_signatures_v1") || "{}");
                current[selfWorkerId] = signatureToUse;
                localStorage.setItem("weekly_signatures_v1", JSON.stringify(current));
              } catch (e) {}
            }
          } else if (data.reason === "OUTSIDE") {
            handledByServer = true;
            setQuickSubmitState("outside");
            return;
          }
        } else if (response.status === 403 || response.status === 400) {
          const data = await response.json().catch(() => ({}));
          handledByServer = true;
          setQuickSubmitState("error");
          setQuickSubmitMessage(data.error || "Gagal memproses absensi.");
          return;
        }
      } catch (netErr) {
        console.warn("Server API not available (client-side/GitHub Pages mode):", netErr);
      }

      // If backend was unreachable or returned 404 (e.g. GitHub Pages static deployment), perform resilient client-side check-in
      if (!handledByServer) {
        setQuickSubmitState("success");
        setQuickSubmitMessage(`Presensi ${status} berhasil dicatat.`);
        setSelfIsAttendedToday(true);
      }

      // Synchronize locally & to Firestore in real-time
      const nowQuick = Date.now();
      const quickBaseRecords = attendanceRecords.some((r) => r.workerId === selfWorkerId)
        ? attendanceRecords
        : [
            ...attendanceRecords,
            {
              workerId: selfWorkerId,
              attendance: {},
              customStatus: {},
              reasons: {},
              dateUpdatedAt: {},
              dailyAllowance: globalAllowance || 25000,
            },
          ];
      const updatedRecords = quickBaseRecords.map((r) => {
        if (r.workerId === selfWorkerId) {
          const newAtt = { ...(r.attendance || {}) };
          if (status === "Hadir") newAtt[todayYMD] = true;
          else delete newAtt[todayYMD];
          const newCust = { ...(r.customStatus || {}) };
          const newReas = { ...(r.reasons || {}) };
          const newDateUpdatedAt = { ...(r.dateUpdatedAt || {}), [todayYMD]: nowQuick };

          if (status === "Hadir" || status === "Absen") {
            delete newCust[todayYMD];
            delete newReas[todayYMD];
          } else {
            newCust[todayYMD] = status as any;
            newReas[todayYMD] = customReason || `Diajukan via tautan mandiri (${status})`;
          }

          localRecordModificationsRef.current.set(`${selfWorkerId}_${todayYMD}`, {
            timestamp: nowQuick,
            workerId: selfWorkerId,
            date: todayYMD,
            isPresent: status === "Hadir",
          });

          return {
            ...r,
            attendance: newAtt,
            customStatus: newCust,
            reasons: newReas,
            dateUpdatedAt: newDateUpdatedAt
          };
        }
        return r;
      });
      const updatedQuickReports = syncWeeklyReportsWithAttendance(weeklyReports, updatedRecords, [todayYMD], globalAllowance);
      if (updatedQuickReports !== weeklyReports) setWeeklyReports(updatedQuickReports);
      setAttendanceRecords(updatedRecords);
      try {
        localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updatedRecords));
      } catch (e) {}
      saveAttendanceToFirestore(updatedRecords, workers, updatedQuickReports).catch(() => {});

      // Save to Cloud Firestore
      saveAbsenDataToFirestore({
        id: `absen_${selfWorkerId}_${todayYMD}`,
        workerId: selfWorkerId,
        date: todayYMD,
        status,
        reason: customReason,
        signature: signatureToUse,
        isFriday: isFridayToday,
        coords: activeCoords,
        timestamp: new Date().toISOString()
      }).catch(e => console.warn("Firestore save fallback error:", e));

    } catch (err: any) {
      setQuickSubmitState("error");
      setQuickSubmitMessage(err.message || "Gagal memproses absensi.");
    }
  };

  useEffect(() => {
    if (selfWorkerId && isQuickMode && geoStatus === "available" && geoDistance !== null && quickSubmitState === "idle") {
      if (selfIsAttendedToday || activeHolidayStatus.isHoliday) return;
      const isNear = geoDistance <= MAX_DISTANCE_METERS;
      if (isNear) {
        triggerQuickCheckIn("Hadir");
      } else {
        setQuickSubmitState("outside");
      }
    }
  }, [selfWorkerId, isQuickMode, geoStatus, geoDistance, quickSubmitState, userCoords, selfIsAttendedToday, activeHolidayStatus.isHoliday]);

  // Geolocation Constants & Calculations
  const OFFICE_LAT = -6.244342;
  const OFFICE_LON = 106.843073;
  const MAX_DISTANCE_METERS = 150;

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371e3; // metres
    const phi1 = (lat1 * Math.PI) / 180;
    const phi2 = (lat2 * Math.PI) / 180;
    const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
    const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

    const a =
      Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
      Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c; // in meters
  };

  const useOfficeLocationDefault = () => {
    setUserCoords({ latitude: OFFICE_LAT, longitude: OFFICE_LON });
    setGeoDistance(0);
    setGeoStatus("available");
  };

  const requestGeolocation = () => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      setGeoStatus("error");
      setGeoErrorMsg("Browser Anda tidak mendukung deteksi lokasi (Geolocation).");
      return;
    }

    setGeoStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setUserCoords({ latitude: lat, longitude: lon });
        
        const dist = calculateDistance(lat, lon, OFFICE_LAT, OFFICE_LON);
        setGeoDistance(dist);
        setGeoStatus("available");
      },
      (error) => {
        setGeoStatus("denied");
        let msg = "Akses lokasi ditolak.";
        if (error.code === error.PERMISSION_DENIED) {
          msg = "Akses lokasi ditolak. Harap izinkan akses lokasi (GPS) di browser Anda untuk melakukan absensi.";
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          msg = "Informasi lokasi GPS tidak tersedia atau perangkat Anda tidak mengaktifkan GPS.";
        } else if (error.code === error.TIMEOUT) {
          msg = "Waktu permintaan lokasi habis (GPS timeout).";
        }
        setGeoErrorMsg(msg);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  };

  useEffect(() => {
    if (selfWorkerId) {
      requestGeolocation();
    }
  }, [selfWorkerId]);

  const handleSelfSubmitAttendance = async () => {
    if (!selfWorker) return;
    if (geoStatus !== "available" || userCoords === null) {
      setSelfAttendStatus("error");
      setSelfAttendMessage("Lokasi GPS Anda belum terverifikasi. Harap aktifkan dan izinkan akses lokasi (GPS) terlebih dahulu.");
      return;
    }
    if (geoDistance === null || geoDistance > MAX_DISTANCE_METERS) {
      setSelfAttendStatus("error");
      setSelfAttendMessage(`Gagal melakukan absensi. Lokasi Anda berada di luar radius kantor (${Math.round(geoDistance || 0)} meter).`);
      return;
    }


    try {
      setSelfAttendStatus("idle");
      const todayYMD = formatLocalYYYYMMDD(new Date());
      const signatureToUse = fridaySignatureDraft || signatures[selfWorker.id] || undefined;
      const res = await fetch("/api/self-attend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          workerId: selfWorker.id, 
          date: todayYMD, 
          pin: "",
          latitude: userCoords.latitude,
          longitude: userCoords.longitude,
          signature: signatureToUse,
          isFriday: isFridayToday
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setSelfAttendStatus("success");
        setSelfAttendMessage(data.message);
        setSelfIsAttendedToday(true);
        setShowSuccessModal(true);
        if (data.verification) {
          setFridayServerVerification(data.verification);
        }
        if (signatureToUse) {
          setSignatures(prev => ({ ...prev, [selfWorker.id]: signatureToUse }));
          try {
            const current = JSON.parse(localStorage.getItem("weekly_signatures_v1") || "{}");
            current[selfWorker.id] = signatureToUse;
            localStorage.setItem("weekly_signatures_v1", JSON.stringify(current));
          } catch (e) {}
        }

        // Update locally & sync to Firestore in real-time
        const nowSelf = Date.now();
        localRecordModificationsRef.current.set(`${selfWorker.id}_${todayYMD}`, {
          timestamp: nowSelf,
          workerId: selfWorker.id,
          date: todayYMD,
          isPresent: true,
        });
        const selfBaseRecords = attendanceRecords.some((r) => r.workerId === selfWorker.id)
          ? attendanceRecords
          : [
              ...attendanceRecords,
              {
                workerId: selfWorker.id,
                attendance: {},
                customStatus: {},
                reasons: {},
                dateUpdatedAt: {},
                dailyAllowance: globalAllowance || 25000,
              },
            ];
        const updatedRecords = selfBaseRecords.map((r) => {
          if (r.workerId === selfWorker.id) {
            return {
              ...r,
              attendance: {
                ...r.attendance,
                [todayYMD]: true,
              },
              dateUpdatedAt: {
                ...(r.dateUpdatedAt || {}),
                [todayYMD]: nowSelf,
              },
            };
          }
          return r;
        });
        const updatedSelfReports = syncWeeklyReportsWithAttendance(weeklyReports, updatedRecords, [todayYMD], globalAllowance);
        if (updatedSelfReports !== weeklyReports) setWeeklyReports(updatedSelfReports);
        setAttendanceRecords(updatedRecords);
        saveAttendanceToFirestore(updatedRecords, workers, updatedSelfReports).catch(() => {});
      } else {
        setSelfAttendStatus("error");
        setSelfAttendMessage(data.error || "Gagal mencatatkan kehadiran.");
      }
    } catch (err: any) {
      setSelfAttendStatus("error");
      setSelfAttendMessage(err.message || "Kesalahan koneksi ke server.");
    }
  };

  // Ensure record structure exists for each active worker WITHOUT ever pruning historical/unmatched records
  useEffect(() => {
    const activeWorkers = workers.filter((w) => w.isActive !== false);

    setAttendanceRecords((prev) => {
      let updated = false;
      const newRecords = [...prev];

      activeWorkers.forEach((worker) => {
        const matchIdx = newRecords.findIndex((r) => r.workerId === worker.id);
        if (matchIdx === -1) {
          newRecords.push({
            workerId: worker.id,
            attendance: {},
            dailyAllowance: globalAllowance || 25000,
          });
          updated = true;
        }
      });

      return updated ? newRecords : prev;
    });
  }, [workers, globalAllowance]);

  // --- Handlers ---
  const handleToggleAttendance = (workerId: string, date: string) => {
    const now = Date.now();
    lastUserInteractionTimeRef.current = now;

    let base = [...attendanceRecords];
    if (!base.some(r => r.workerId === workerId)) {
      base.push({
        workerId,
        attendance: {},
        customStatus: {},
        reasons: {},
        dateUpdatedAt: {},
        dailyAllowance: globalAllowance || 25000,
      });
    }

    let toggledToPresent = false;
    const updated = base.map((r) => {
      if (r.workerId === workerId) {
        const isCurrentlyPresent = Boolean(r.attendance && r.attendance[date]);
        const nextVal = !isCurrentlyPresent;
        toggledToPresent = nextVal;
        const newAttendance = { ...(r.attendance || {}) };
        const newCustomStatus = { ...(r.customStatus || {}) };
        const newReasons = { ...(r.reasons || {}) };
        const newDateUpdatedAt = { ...(r.dateUpdatedAt || {}), [date]: now };
        delete newCustomStatus[date];
        delete newReasons[date];

        if (nextVal) {
          newAttendance[date] = true;
        } else {
          delete newAttendance[date];
        }

        return {
          ...r,
          attendance: newAttendance,
          customStatus: newCustomStatus,
          reasons: newReasons,
          dateUpdatedAt: newDateUpdatedAt,
        };
      }
      return r;
    });

    localRecordModificationsRef.current.set(`${workerId}_${date}`, {
      timestamp: now,
      workerId,
      date,
      isPresent: toggledToPresent,
    });

    const syncedReports = syncWeeklyReportsWithAttendance(weeklyReports, updated, [date], globalAllowance);
    if (syncedReports !== weeklyReports) {
      setWeeklyReports(syncedReports);
    }

    try {
      localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updated));
    } catch (e) {}
    setAttendanceRecords(updated);
    saveAttendanceToFirestore(updated, workers, syncedReports).catch(e => console.warn(e));
    if (!toggledToPresent) {
      clearLegacyAbsenRecordsForDates([{ workerId, date }]).catch(() => {});
    }
    syncStateToServer(
      workers,
      updated,
      syncedReports,
      pettyCashReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour,
      [date]
    );
  };

  const handleToggleAllForDay = (date: string, forceCheck: boolean) => {
    const now = Date.now();
    lastUserInteractionTimeRef.current = now;
    const activeHo = hoWorkers.filter((w) => w.isActive !== false);
    const activeHoIdSet = new Set(activeHo.map((w) => w.id));
    activeHo.forEach((w) => {
      localRecordModificationsRef.current.set(`${w.id}_${date}`, {
        timestamp: now,
        workerId: w.id,
        date,
        isPresent: forceCheck,
      });
    });

    let base = [...attendanceRecords];
    activeHo.forEach((w) => {
      if (!base.some(r => r.workerId === w.id)) {
        base.push({
          workerId: w.id,
          attendance: {},
          customStatus: {},
          reasons: {},
          dateUpdatedAt: {},
          dailyAllowance: globalAllowance || 25000,
        });
      }
    });

    const updated = base.map((r) => {
      if (!activeHoIdSet.has(r.workerId)) return r;
      const newAttendance = { ...(r.attendance || {}) };
      const newCustomStatus = { ...(r.customStatus || {}) };
      const newReasons = { ...(r.reasons || {}) };
      const newDateUpdatedAt = { ...(r.dateUpdatedAt || {}), [date]: now };
      if (forceCheck) {
        newAttendance[date] = true;
        delete newCustomStatus[date];
        delete newReasons[date];
      } else {
        delete newAttendance[date];
        delete newCustomStatus[date];
        delete newReasons[date];
      }
      return {
        ...r,
        attendance: newAttendance,
        customStatus: newCustomStatus,
        reasons: newReasons,
        dateUpdatedAt: newDateUpdatedAt,
      };
    });

    const syncedReports = syncWeeklyReportsWithAttendance(weeklyReports, updated, [date], globalAllowance);
    if (syncedReports !== weeklyReports) {
      setWeeklyReports(syncedReports);
    }

    try {
      localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updated));
    } catch (e) {}
    setAttendanceRecords(updated);
    saveAttendanceToFirestore(updated, workers, syncedReports).catch(e => console.warn(e));
    if (!forceCheck) {
      clearLegacyAbsenRecordsForDates(updated.map((r) => ({ workerId: r.workerId, date }))).catch(() => {});
    }
    syncStateToServer(
      workers,
      updated,
      syncedReports,
      pettyCashReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour,
      [date]
    );
  };

  const handleToggleAllForWorker = (workerId: string, forceCheck: boolean) => {
    const now = Date.now();
    lastUserInteractionTimeRef.current = now;
    weekDates.forEach((d) => {
      localRecordModificationsRef.current.set(`${workerId}_${d}`, {
        timestamp: now,
        workerId,
        date: d,
        isPresent: forceCheck,
      });
    });

    let base = [...attendanceRecords];
    if (!base.some(r => r.workerId === workerId)) {
      base.push({
        workerId,
        attendance: {},
        customStatus: {},
        reasons: {},
        dateUpdatedAt: {},
        dailyAllowance: globalAllowance || 25000,
      });
    }

    const updated = base.map((r) => {
      if (r.workerId === workerId) {
        const newAttMap = { ...(r.attendance || {}) };
        const newCustomStatus = { ...(r.customStatus || {}) };
        const newReasons = { ...(r.reasons || {}) };
        const newDateUpdatedAt = { ...(r.dateUpdatedAt || {}) };
        weekDates.forEach((d) => {
          newDateUpdatedAt[d] = now;
          if (forceCheck) {
            newAttMap[d] = true;
            delete newCustomStatus[d];
            delete newReasons[d];
          } else {
            delete newAttMap[d];
            delete newCustomStatus[d];
            delete newReasons[d];
          }
        });
        return {
          ...r,
          attendance: newAttMap,
          customStatus: newCustomStatus,
          reasons: newReasons,
          dateUpdatedAt: newDateUpdatedAt,
        };
      }
      return r;
    });

    const syncedReports = syncWeeklyReportsWithAttendance(weeklyReports, updated, weekDates, globalAllowance);
    if (syncedReports !== weeklyReports) {
      setWeeklyReports(syncedReports);
    }

    try {
      localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updated));
    } catch (e) {}
    setAttendanceRecords(updated);
    saveAttendanceToFirestore(updated, workers, syncedReports).catch(e => console.warn(e));
    if (!forceCheck) {
      clearLegacyAbsenRecordsForDates(weekDates.map((date) => ({ workerId, date }))).catch(() => {});
    }
    syncStateToServer(
      workers,
      updated,
      syncedReports,
      pettyCashReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour,
      weekDates
    );
  };

  // Check if current week's report is submitted
  const currentWeekReportLog = weeklyReports.find(
    (log) => log.weekStartDate === weekStart
  );

  const handleSubmitFridayReport = () => {
    const activeHoWorkers = stableWeekWorkers;
    if (activeHoWorkers.length === 0) {
      setCopyStatusMessage({
        type: "error",
        text: "Tidak ada data karyawan HO aktif untuk periode ini.",
      });
      setTimeout(() => setCopyStatusMessage(null), 6000);
      return;
    }

    const todayDayNameEn = new Date().toLocaleDateString("en-US", { weekday: "long" });
    const dayNamesMap: Record<string, string> = {
      Monday: "Senin",
      Tuesday: "Selasa",
      Wednesday: "Rabu",
      Thursday: "Kamis",
      Friday: "Jumat",
      Saturday: "Sabtu",
      Sunday: "Minggu",
    };

    setPendingFridayDriveConfirm({
      weekStart,
      weekEnd,
      isFriday: todayDayNameEn === "Friday",
      dayNameId: dayNamesMap[todayDayNameEn] || todayDayNameEn,
      activeCount: activeHoWorkers.length,
    });
  };

  const executeSubmitFridayReportToDrive = async () => {
    if (isSendingFridayDrive) return;
    setIsSendingFridayDrive(true);

    try {
      // Generate filtered records for this week (5 hari periode ini; karyawan non-aktif tengah minggu tetap masuk sampai akhir minggu ini)
      const activeHoWorkers = stableWeekWorkers;
      const activeWorkerIds = new Set(activeHoWorkers.map((w) => w.id));
      const thisWeeksRecords = attendanceRecords
        .filter((r) => activeWorkerIds.has(r.workerId))
        .map((r) => {
          const attCopy: Record<string, boolean> = {};
          const custCopy: Record<string, string> = {};
          const reasCopy: Record<string, string> = {};
          weekDates.forEach((d) => {
            if (r.attendance && r.attendance[d] !== undefined) {
              attCopy[d] = r.attendance[d];
            }
            if (r.customStatus && r.customStatus[d]) {
              custCopy[d] = r.customStatus[d];
            }
            if (r.reasons && r.reasons[d]) {
              reasCopy[d] = r.reasons[d];
            }
          });
          return {
            workerId: r.workerId,
            dailyAllowance: r.dailyAllowance || globalAllowance || 25000,
            attendance: attCopy,
            customStatus: custCopy,
            reasons: reasCopy,
          };
        });

      const existingForWeek = weeklyReports.find((r) => r.weekStartDate === weekStart);
      const reportId = existingForWeek?.id || ("REP-" + Math.floor(Math.random() * 900000 + 100000));
      const newReport: WeeklyReport = {
        id: reportId,
        weekStartDate: weekStart,
        weekEndDate: weekEnd,
        records: thisWeeksRecords,
        isSubmitted: true,
        submittedAt: new Date().toISOString(),
        sheetsUrl: existingForWeek?.sheetsUrl,
        pdfDriveUrl: existingForWeek?.pdfDriveUrl,
        driveFileId: existingForWeek?.driveFileId,
        driveUrl: existingForWeek?.driveUrl,
      };

      // Yield briefly to let UI spinner render smoothly before PDF & network steps
      await new Promise((resolve) => setTimeout(resolve, 20));

      // Unggah berkas PDF & data resmi langsung ke Google Drive (pure vector jsPDF — tanpa freeze browser)
      let driveErrorMessage = "";
      try {
        const driveRes = await googleDriveAutoBackup.backupWeeklyAttendanceReport(newReport, activeHoWorkers, signatures);
        if (driveRes.success && driveRes.url) {
          newReport.pdfDriveUrl = driveRes.url;
        } else if (driveRes.error) {
          driveErrorMessage = driveRes.error;
        }
      } catch (err: any) {
        console.warn("Upload ke Google Drive error:", err);
        driveErrorMessage = err?.message || "Terjadi kesalahan upload Google Drive";
      }

      // Persist immediately to state and all storage keys without duplicates
      const updatedReports = deduplicateWeeklyReports([
        newReport,
        ...weeklyReports.filter((r) => r.id !== newReport.id && r.weekStartDate !== newReport.weekStartDate),
      ]);
      setWeeklyReports(updatedReports);

      try {
        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updatedReports));
        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updatedReports));
        localStorage.setItem("weekly_reports", JSON.stringify(updatedReports));
      } catch (e) {}

      // Synchronize to backend server
      syncStateToServer(
        workers,
        attendanceRecords,
        updatedReports,
        pettyCashReports,
        attendancePin,
        signatures,
        pettyCashHolders,
        attendanceLogs,
        waMethod,
        autoReminderHour
      ).catch(() => {});

      // Synchronize to Firebase
      if (hasAbsenAuthUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
        try {
          const { db, cleanDataForFirestore } = await import("../lib/firebaseAbsen");
          const { doc, setDoc } = await import("firebase/firestore");
          await setDoc(doc(db, "attendance", `rep_${newReport.id}`), cleanDataForFirestore(newReport), { merge: true });
          await saveAttendanceToFirestore(attendanceRecords, workers, updatedReports);
        } catch (fbErr) {
          markFirestoreQuotaExceeded(fbErr);
          markFirestorePermissionDenied(fbErr);
          if (!isFirestorePermissionError(fbErr)) {
            console.warn("Firebase sync notice:", fbErr);
          }
        }
      }

      setPendingFridayDriveConfirm(null);

      const toastId = Date.now().toString();
      const uploadOk = Boolean(newReport.pdfDriveUrl && !driveErrorMessage);
      setDriveUploadFloatingToast({
        id: toastId,
        reportId,
        weekStart,
        weekEnd,
        pdfUrl: newReport.pdfDriveUrl,
        isError: !uploadOk && Boolean(driveErrorMessage),
        message: uploadOk
          ? `Laporan periode ${weekStart} s/d ${weekEnd} (${reportId}) berhasil dibuat & diunggah ke Google Drive!`
          : driveErrorMessage
          ? `Laporan tersimpan di sistem & Firebase, namun upload Google Drive gagal: ${driveErrorMessage}`
          : `Laporan uang makan periode ${weekStart} s/d ${weekEnd} (${reportId}) berhasil diperbarui!`,
      });
      setTimeout(() => {
        setDriveUploadFloatingToast((prev) => (prev?.id === toastId ? null : prev));
      }, 8000);
    } finally {
      setIsSendingFridayDrive(false);
    }
  };

  // Handler for manual deletion of Friday weekly reports
  const handleRemoveWeeklyReport = async (id: string) => {
    if (!window.confirm("Apakah Anda yakin ingin menghapus laporan absensi mingguan hari Jumat ini secara manual?")) {
      return;
    }

    const updated = weeklyReports.filter(r => r.id !== id);
    setWeeklyReports(updated);
    try {
      localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updated));
      localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updated));
      localStorage.setItem("weekly_reports", JSON.stringify(updated));
    } catch (e) {}

    // Explicitly update server with replaceWeeklyReports: true
    try {
      await fetch("/api/shared-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adminToken: localStorage.getItem("adminToken") || "",
          weeklyReports: updated,
          replaceWeeklyReports: true
        })
      });
    } catch (e) {}

    if (hasAbsenAuthUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
      try {
        const { db } = await import('../lib/firebaseAbsen');
        const { doc, deleteDoc } = await import('firebase/firestore');
        await deleteDoc(doc(db, "attendance", `rep_${id}`));
        await saveAttendanceToFirestore(attendanceRecords, workers, updated);
      } catch (fbErr) {
        markFirestoreQuotaExceeded(fbErr);
        markFirestorePermissionDenied(fbErr);
        if (!isFirestorePermissionError(fbErr)) {
          console.warn("Could not remove report from Firebase:", fbErr);
        }
      }
    }

    await syncStateToServer(
      workers,
      attendanceRecords,
      updated,
      pettyCashReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );

    alert("Laporan mingguan berhasil dihapus dari riwayat sistem.");
  };

  // Handler to update / re-sync automatic or existing weekly reports
  const handleUpdateWeeklyReport = async (report: WeeklyReport) => {
    const confirmMsg = `Perbarui data laporan periode ${report.weekStartDate} s/d ${report.weekEndDate} dengan data absensi & uang makan terbaru saat ini?`;
    if (!window.confirm(confirmMsg)) return;

    const weekStart = report.weekStartDate;
    const weekEnd = report.weekEndDate;
    const reportDates = getDatesForWeekStart(weekStart);
    const activeHoWorkers = hoWorkers
      .filter((w) =>
        isWorkerIncludedForWeek(w, weekStart, reportDates, [
          ...attendanceRecords,
          ...(report.records || []),
        ])
      )
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    const activeHoIds = new Set(activeHoWorkers.map((w) => w.id));
    const currentWeekRecords = attendanceRecords.filter((r) => activeHoIds.has(r.workerId));

    const updatedReport: WeeklyReport = {
      ...report,
      records: currentWeekRecords,
      submittedAt: new Date().toISOString(),
    };

    if (isDriveConnected) {
      try {
        await executeWithAutoRefreshToken(async (tok) => {
          const sheetTitle = `Rekap Uang Makan Mingguan (${weekStart} s/d ${weekEnd})`;
          const headers = ["No.", "Nama Karyawan", "Jabatan", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Total Hadir", "Tarif Harian (Rp)", "Total Uang Makan (Rp)"];

          const workerMap = new Map<string, Worker>(activeHoWorkers.map((w) => [w.id, w]));
          const rows = currentWeekRecords.map((rec, index) => {
            const w = workerMap.get(rec.workerId);
            let totalHadir = 0;
            const dayStates = reportDates.map((date) => {
              const hasAtt = rec.attendance[date] || false;
              if (hasAtt) totalHadir++;
              return hasAtt ? "Hadir" : "Absen";
            });

            return [
              index + 1,
              w?.name || "Karyawan",
              w?.role || "-",
              ...dayStates,
              totalHadir,
              rec.dailyAllowance,
              totalHadir * rec.dailyAllowance
            ];
          });

          // 1. Export to Google Sheet
          const sheetResult = await exportAttendanceToGoogleSheet(
            tok,
            sheetTitle,
            headers,
            rows
          );
          updatedReport.sheetsUrl = sheetResult.spreadsheetUrl;

          // 2. Export PDF to dedicated GDrive folder (Official PDF matching Cetak PDF Aktif)
          const [yStr, mStr, dStr] = (weekStart || "").split("-");
          const reportDate = new Date(weekStart);
          const folderYear = yStr || reportDate.getFullYear().toString();
          const monthNamesIndo = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
          const mIdx = Math.max(0, Math.min(11, (parseInt(mStr, 10) || (reportDate.getMonth() + 1)) - 1));
          const monthNum = String(mIdx + 1).padStart(2, "0");
          const monthFolderName = `${monthNum} - ${monthNamesIndo[mIdx]}`; // 01 - 12
          
          const dayNum = parseInt(dStr || "1", 10);
          const weekOrder = Math.min(5, Math.max(1, Math.ceil(dayNum / 7)));
          const weekOrderStr = String(weekOrder).padStart(2, "0");
          const periodFolderName = `${weekOrderStr} - Periode ${weekStart} s.d. ${weekEnd}`;

          const folderId = await getOrCreateNestedFolder(tok, [
            "ABSENSI-NMSA-APP",
            "Laporan-Absensi-Uang-Makan",
            folderYear,
            monthFolderName,
            periodFolderName
          ]);

          // Upload PDF
          try {
            const { generateWeeklyReportPDFBlob } = await import('../lib/attendanceSheetGenerator');
            const pdfBlob = await generateWeeklyReportPDFBlob(updatedReport, activeHoWorkers, signatures);
            const pdfResult = await uploadFileToDrive(tok, folderId, `Rekap_Uang_Makan_${weekStart}_s.d._${weekEnd}.pdf`, pdfBlob);
            updatedReport.pdfDriveUrl = pdfResult.webViewLink;
            updatedReport.driveFileId = folderId;
            updatedReport.driveUrl = folderId;
          } catch (pdfErr) {
            console.error("PDF upload failed", pdfErr);
          }
        });
      } catch (err: any) {
        handleDriveError(err);
      }
    }

    const updatedList = deduplicateWeeklyReports(
      weeklyReports.map(r => (r.id === report.id || r.weekStartDate === report.weekStartDate) ? updatedReport : r)
    );
    setWeeklyReports(updatedList);
    try {
      localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updatedList));
      localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updatedList));
      localStorage.setItem("weekly_reports", JSON.stringify(updatedList));
    } catch (e) {}

    if (hasAbsenAuthUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
      try {
        const { db, cleanDataForFirestore } = await import('../lib/firebaseAbsen');
        const { doc, setDoc } = await import('firebase/firestore');
        await setDoc(doc(db, "attendance", `rep_${updatedReport.id}`), cleanDataForFirestore(updatedReport), { merge: true });
        await saveAttendanceToFirestore(attendanceRecords, workers, updatedList);
      } catch (fbErr) {
        markFirestoreQuotaExceeded(fbErr);
        markFirestorePermissionDenied(fbErr);
        if (!isFirestorePermissionError(fbErr)) {
          console.warn("Firebase update notice:", fbErr);
        }
      }
    }

    await syncStateToServer(
      workers,
      attendanceRecords,
      updatedList,
      pettyCashReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );

    setDriveUploadFloatingToast({
      id: Date.now().toString(),
      reportId: updatedReport.id,
      weekStart,
      weekEnd,
      pdfUrl: updatedReport.pdfDriveUrl,
      message: updatedReport.pdfDriveUrl
        ? `Laporan periode ${weekStart} s/d ${weekEnd} (${updatedReport.id}) berhasil diperbarui & diunggah ke Google Drive!`
        : `Laporan periode ${weekStart} s/d ${weekEnd} (${updatedReport.id}) berhasil diperbarui!`
    });
    setTimeout(() => {
      setDriveUploadFloatingToast(null);
    }, 6000);
  };

  // --- Petty Cash PDF Handlers ---
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFileToUpload(e.target.files[0]);
      setParseError(null);
    }
  };

  const handleUploadAndParse = async () => {
    if (!fileToUpload) {
      setParseError("Silakan pilih file PDF atau Gambar kwitansi terlebih dahulu.");
      return;
    }

    setIsParsing(true);
    setParseError(null);

    try {
      // Read file file into base64
      const base64 = await toBase64(fileToUpload);
      const cleanBase64 = base64.split(",")[1];

      const payload = {
        fileBase64: cleanBase64,
        fileName: fileToUpload.name,
        mimeType: fileToUpload.type,
      };

      const response = await fetch("/api/parse-petty-cash", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errJson = await response.json();
        throw new Error(errJson.error || "Gagal menghubungi modul analisis server.");
      }

      const rawResult = await response.json();

      // Extract workerName accurately from document or current selection
      const extractedName = (rawResult.summary?.workerName || '').trim();
      const finalWorkerName = (extractedName && extractedName !== 'Unknown') 
        ? extractedName 
        : (selectedUploadHolder !== 'semua' ? selectedUploadHolder : 'Suryo Pranoto');

      // Auto-add custodian to master list if new
      let updatedHolders = [...pettyCashHolders];
      if (finalWorkerName && !updatedHolders.some(h => h.trim().toLowerCase() === finalWorkerName.toLowerCase())) {
        updatedHolders.push(finalWorkerName);
        setPettyCashHolders(updatedHolders);
        localStorage.setItem("petty_cash_holders_v2", JSON.stringify(updatedHolders));
        if (onUpdatePettyCashHolders) {
          onUpdatePettyCashHolders(updatedHolders);
        }
      }

      const newReportId = "PC-" + Math.floor(Math.random() * 900000 + 100000);
      const processedReport: PettyCashReport = {
        id: newReportId,
        fileName: fileToUpload.name,
        uploadedAt: new Date().toISOString(),
        summary: {
          ...rawResult.summary,
          workerName: finalWorkerName
        },
        transactions: (rawResult.transactions || []).map((t: any) => ({
          ...t,
          worker: finalWorkerName
        })),
        driveUrl: base64
      };

      const updatedReports = [processedReport, ...pettyCashReports];
      setPettyCashReports(updatedReports);
      localStorage.setItem("petty_cash_reports", JSON.stringify(updatedReports));
      if (onUpdatePettyCashReports) {
        onUpdatePettyCashReports(updatedReports);
      }
      setActiveWorkspaceReport(processedReport);
      setSelectedUploadHolder(finalWorkerName);
      setFileToUpload(null);

      await syncStateToServer(
        workers,
        attendanceRecords,
        weeklyReports,
        updatedReports,
        attendancePin,
        signatures,
        updatedHolders,
        attendanceLogs,
        waMethod,
        autoReminderHour
      );

    } catch (error: any) {
      console.error(error);
      setParseError(error.message || "Terjadi kesalahan internal saat membaca struk/PDF petty cash.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleBankStatementUploadAndParse = async () => {
    if (!bankStatementFile) {
      setBankStatementParseError("Silakan pilih file PDF atau Gambar rekening koran terlebih dahulu.");
      return;
    }

    setIsParsingBankStatement(true);
    setBankStatementParseError(null);

    try {
      const base64 = await toBase64(bankStatementFile);
      const cleanBase64 = base64.split(",")[1];

      const payload = {
        fileBase64: cleanBase64,
        fileName: bankStatementFile.name,
        mimeType: bankStatementFile.type,
      };

      const response = await fetch("/api/parse-bank-statement", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errJson = await response.json();
        throw new Error(errJson.error || "Gagal menghubungi modul analisis server.");
      }

      const rawResult = await response.json();

      const newReportId = "BS-" + Math.floor(Math.random() * 900000 + 100000);
      const processedReport: BankStatementReport = {
        id: newReportId,
        fileName: bankStatementFile.name,
        uploadedAt: new Date().toISOString(),
        summary: {
          ...rawResult.summary,
          bankName: selectedRkBank || rawResult.summary?.bankName || "BCA",
          accountHolder: selectedRkCompany || rawResult.summary?.accountHolder || "PT. Nusantara Mineral Sukses Abadi"
        },
        transactions: rawResult.transactions || [],
        companyName: selectedRkCompany,
        bankName: selectedRkBank,
      };

      const updatedStatements = [processedReport, ...bankStatements];
      setBankStatements(updatedStatements);
      localStorage.setItem("bank_statement_reports", JSON.stringify(updatedStatements));
      setActiveBankStatement(processedReport);
      setBankStatementFile(null);

    } catch (error: any) {
      console.error(error);
      setBankStatementParseError(error.message || "Terjadi kesalahan internal saat membaca rekening koran.");
    } finally {
      setIsParsingBankStatement(false);
    }
  };

  const handleLoadDemoBankStatement = () => {
    setIsParsingBankStatement(true);
    setBankStatementParseError(null);

    setTimeout(() => {
      const demoId = "BS-DEMO-" + Math.floor(Math.random() * 9000 + 1000);
      const demoReport: BankStatementReport = {
        id: demoId,
        fileName: `Rekening_Koran_${selectedRkBank}_${selectedRkCompany.replace(/\s+/g, '_')}_Mei_2026.pdf`,
        uploadedAt: new Date().toISOString(),
        summary: {
          bankName: selectedRkBank || "BCA (Bank Central Asia)",
          accountNumber: "8472910482",
          accountHolder: selectedRkCompany || "PT. Nusantara Mineral Sukses Abadi",
          period: "01 Mei 2026 - 31 Mei 2026",
          totalDebit: 18500000,
          totalCredit: 45000000,
          startingBalance: 12500000,
          endingBalance: 39000000,
        },
        transactions: [
          { date: "2026-05-02", description: "TRSF E-BANKING DB PT NMSA SETORAN", amount: 45000000, type: "CREDIT", balance: 57500000 },
          { date: "2026-05-05", description: "BIAYA LOGISTIK SOLAR PROYEK", amount: 8500000, type: "DEBIT", balance: 49000000 },
          { date: "2026-05-12", description: "TARIK TUNAI ATM MANDOR BAMBANG", amount: 5000000, type: "DEBIT", balance: 44000000 },
          { date: "2026-05-18", description: "SWASTA SEWA EXCAVATOR CAT320", amount: 4500000, type: "DEBIT", balance: 39500000 },
          { date: "2026-05-25", description: "BIAYA ADMIN REKENING BULANAN", amount: 500000, type: "DEBIT", balance: 39000000 },
        ],
        companyName: selectedRkCompany,
        bankName: selectedRkBank,
      };

      const updatedStatements = [demoReport, ...bankStatements];
      setBankStatements(updatedStatements);
      localStorage.setItem("bank_statement_reports", JSON.stringify(updatedStatements));
      setActiveBankStatement(demoReport);
      setIsParsingBankStatement(false);
    }, 1200);
  };

  const handleDeleteBankStatement = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setBankStatementToDelete(id);
    setIsDeleteConfirmModalOpen(true);
  };

  const handleConfirmDeleteBankStatement = () => {
    if (!bankStatementToDelete) return;
    const remaining = bankStatements.filter(s => s.id !== bankStatementToDelete);
    setBankStatements(remaining);
    localStorage.setItem("bank_statement_reports", JSON.stringify(remaining));
    if (activeBankStatement?.id === bankStatementToDelete) {
      setActiveBankStatement(remaining.length > 0 ? remaining[0] : null);
    }
    setIsDeleteConfirmModalOpen(false);
    setBankStatementToDelete(null);
  };

  const handleLocalDownloadBankStatement = () => {
    if (!activeBankStatement) return;
    const cleanFileName = `RekeningKoran_${activeBankStatement.summary.bankName.replace(/\s+/g, "_")}_${activeBankStatement.summary.period?.replace(/\s+/g, "_") || "Mei"}.xlsx`;
    import("../lib/excelGenerator").then(({ triggerBankStatementExcelDownload }) => {
      triggerBankStatementExcelDownload(activeBankStatement.transactions, activeBankStatement.summary, cleanFileName);
    });
  };

  const handleSaveBankStatementToGoogleDrive = async () => {
    if (!activeBankStatement) return;

    setCloudSyncStatus({ status: "syncing" });

    try {
      await executeWithAutoRefreshToken(async (tok) => {
        // 1. Generate Excel locally as Blob
        const { generateBankStatementExcelBlob } = await import("../lib/excelGenerator");
        const excelBlob = generateBankStatementExcelBlob(activeBankStatement.transactions, activeBankStatement.summary);

        // 2. Search or Create nested folders in GDrive
        const companyName = activeBankStatement.summary.accountHolder || "Perusahaan Belum Teridentifikasi";
        const bankName = activeBankStatement.summary.bankName || "Bank Lain";
        const periodName = activeBankStatement.summary.period || "Mei 2026";
        
        const { targetYear, targetMonth } = parseYearAndMonthFromPeriod(periodName);

        const periodFolderId = await getOrCreateNestedFolder(tok, [
          "ABSENSI-NMSA-APP",
          "Laporan-Rekening-Koran",
          targetYear,
          targetMonth,
          periodName
        ]);

        // 3. Save the file inside this period child folder
        const cleanCompany = companyName.replace(/[\/\\?%*:|"<>\s]+/g, "_");
        const cleanBank = bankName.replace(/[\/\\?%*:|"<>\s]+/g, "_");
        const cleanPeriod = periodName.replace(/[\/\\?%*:|"<>\s]+/g, "_");
        const targetFileName = `RekeningKoran_${cleanCompany}_${cleanBank}_${cleanPeriod}.xlsx`;
        
        const uploadResult = await uploadFileToDrive(tok, periodFolderId, targetFileName, excelBlob);

        // Update state
        const updated = {
          ...activeBankStatement,
          driveFileId: uploadResult.id,
          driveUrl: uploadResult.webViewLink
        };

        setActiveBankStatement(updated);
        setBankStatements(bankStatements.map(s => s.id === updated.id ? updated : s));
        setCloudSyncStatus({ status: "success", msg: targetFileName });

        alert(`Sukses! Laporan rekening koran berhasil diconvert menjadi Excel (.xlsx), kemudian diunggah secara aman dan otomatis tersimpan rapi ke akun Google Drive Anda dalam folder: "Laporan Rekening Koran PT. NMSA > ${targetYear} > ${targetMonth} > ${periodName}"`);
      });

    } catch (err: any) {
      handleDriveError(err);
    }
  };

  // Handler to Post PDF / Kwitansi Report directly to Voucher HO
  const handlePostReportToVoucherHO = (report: PettyCashReport) => {
    if (!report || !report.transactions || report.transactions.length === 0) {
      alert("Laporan ini tidak memiliki rincian transaksi untuk diposting ke Voucher HO.");
      return;
    }

    const items = report.transactions.map((t, idx) => ({
      id: `item-${Date.now()}-${idx}`,
      no: idx + 1,
      item: t.description || 'Pengeluaran Petty Cash',
      jumlahVolume: '1 Lot',
      total: t.amount || 0,
      keterangan: t.category || 'Petty Cash Absen NMSA'
    }));

    const totalNominal = report.summary.totalExpense || items.reduce((sum, it) => sum + (it.total || 0), 0);

    const newSubmission: Submission = {
      id: `sub-absen-${Date.now()}`,
      kode: `BKK-HO/PC/${new Date().getFullYear()}/${Math.floor(10000 + Math.random() * 90000)}`,
      tanggal: new Date().toISOString().split('T')[0],
      lokasi: 'Head Office Jakarta',
      dibayarkanKepada: report.summary.workerName || 'Petty Cash HO',
      dibayarkanDengan: 'Tunai',
      jenisPengajuan: 'Petty Cash Operasional',
      isPettyCash: true,
      pettyCashCustodian: report.summary.workerName || 'Petty Cash HO',
      items: items,
      dibuatOleh: 'Divisi Keuangan HO',
      disetujuiOleh: 'Direksi NMSA',
      diverifikasiOleh: 'Andi Muhammad Rifki',
      diverifikasiJabatan: 'Direktur',
      disetujuiOleh2: 'Harijon',
      disetujuiJabatan2: 'Direktur Keuangan',
      dibukukanOleh: 'Sri Ekowati',
      dibukukanJabatan: 'Accounting',
      notes: `Otomatis di-posting dari menu Absensi Harian NMSA (Laporan: ${report.fileName || 'Kwitansi/PDF'})`,
      googleDriveFileName: report.fileName || 'Laporan_PettyCash_Absen.pdf',
      status: 'Lunas',
      createdAt: new Date().toISOString()
    };

    if (onPostToVoucherHO) {
      onPostToVoucherHO(newSubmission);
      alert(`Berhasil memposting Laporan [${report.fileName || 'Petty Cash'}] ke Voucher HO!\nKode Voucher: ${newSubmission.kode}\nTotal: Rp ${totalNominal.toLocaleString('id-ID')}\n\nDokumen ini kini tersimpan di Cloud & dapat dipetakan langsung di menu Pemetaan Akun Accurate.`);
    } else {
      saveSubmissionToFirestore(newSubmission).then(() => {
        alert(`Berhasil memposting Laporan [${report.fileName || 'Petty Cash'}] ke Voucher HO!\nKode Voucher: ${newSubmission.kode}\nTotal: Rp ${totalNominal.toLocaleString('id-ID')}`);
      });
    }
  };

  // Inject beautiful preset templates/samples for user convenience to showcase Gemini parsing in 1-click
  const handleLoadDemoPettyCash = (demoType: "general" | "material") => {
    setIsParsing(true);
    setParseError(null);
    
    // Simulating deep network OCR extraction 
    setTimeout(() => {
      const demoId = "PC-DEMO-" + Math.floor(Math.random() * 9000 + 1000);
      let demoReport: PettyCashReport;

      if (demoType === "general") {
        demoReport = {
          id: demoId,
          fileName: "PettyCash_Proyek_Sipil_Bambang_Juni_2026.pdf",
          uploadedAt: new Date().toISOString(),
          summary: {
            totalIncome: 12000000,
            totalExpense: 10550000,
            remainingBalance: 1450000,
            workerName: selectedUploadHolder,
            reportMonth: "Juni 2026",
          },
          transactions: [
            { date: "2026-06-02", description: "Terima Drop Kas Keluar Mandor Bambang", category: "Penerimaan Kas", amount: 12000000, worker: selectedUploadHolder, type: TransactionType.INCOME },
            { date: "2026-06-03", description: "Beli Seng Talang & Paku Kayu", category: "Material", amount: 1550000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-05", description: "Sewa Molen Pengaduk Semen (3 hari)", category: "Tools", amount: 750000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-08", description: "Makan Siang Tim Lapangan Sipil", category: "Konsumsi", amount: 480000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-11", description: "Bantuan Semen Gresik 15 Sak", category: "Material", amount: 1125000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-15", description: "Ongkos Transport Dump Truck Pasir", category: "Transport", amount: 2400000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-18", description: "Upah Harian Tukang Listrik Lembur", category: "Lain-lain", amount: 3500000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-20", description: "Uang Koordinasi Lingkungan RT Proyek", category: "Keamanan / Koordinasi", amount: 745000, worker: selectedUploadHolder, type: TransactionType.EXPENSE }
          ]
        };
      } else {
        demoReport = {
          id: demoId,
          fileName: "Kwitansi_Pembelian_Besi_Beton_Ahmad.jpg",
          uploadedAt: new Date().toISOString(),
          summary: {
            totalIncome: 5000000,
            totalExpense: 4850000,
            remainingBalance: 150000,
            workerName: selectedUploadHolder,
            reportMonth: "Juni 2026",
          },
          transactions: [
            { date: "2026-06-10", description: "Terima tunai kas kecil dari kantor pusat", category: "Penerimaan Kas", amount: 5000000, worker: selectedUploadHolder, type: TransactionType.INCOME },
            { date: "2026-06-12", description: "Besi Beton Ulir Dia 12mm 20 batang", category: "Material", amount: 3400000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-12", description: "Kawat Ikat Beton (Kawat Bendrat)", category: "Material", amount: 250000, worker: selectedUploadHolder, type: TransactionType.EXPENSE },
            { date: "2026-06-13", description: "Sewa mobil angkut pick-up material", category: "Transport", amount: 1200000, worker: selectedUploadHolder, type: TransactionType.EXPENSE }
          ]
        };
      }

      const updatedReports = [demoReport, ...pettyCashReports];
      setPettyCashReports(updatedReports);
      localStorage.setItem("petty_cash_reports", JSON.stringify(updatedReports));
      setActiveWorkspaceReport(demoReport);
      setIsParsing(false);

      syncStateToServer(
        workers,
        attendanceRecords,
        weeklyReports,
        updatedReports,
        attendancePin,
        signatures,
        pettyCashHolders,
        attendanceLogs,
        waMethod,
        autoReminderHour
      );
    }, 1800);
  };

  const toBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (error) => reject(error);
    });

  const resizeAndCompressImage = (file: File, maxWidth = 240, maxHeight = 240): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new window.Image();
        img.onload = () => {
          try {
            const canvas = window.document.createElement("canvas");
            let width = img.width;
            let height = img.height;

            if (width > height) {
              if (width > maxWidth) {
                height = Math.round((height * maxWidth) / width);
                width = maxWidth;
              }
            } else {
              if (height > maxHeight) {
                width = Math.round((width * maxHeight) / height);
                height = maxHeight;
              }
            }

            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              resolve(event.target?.result as string);
              return;
            }
            ctx.drawImage(img, 0, 0, width, height);
            const compressedBase64 = canvas.toDataURL("image/jpeg", 0.65);
            resolve(compressedBase64);
          } catch (err) {
            reject(err);
          }
        };
        img.onerror = (err) => reject(err);
        img.src = event.target?.result as string;
      };
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });
  };

  // --- Workspace Transaction Interactive Editors ---
  const handleAddWorkspaceTx = () => {
    if (!activeWorkspaceReport || !newTxDesc || newTxAmount <= 0) {
      alert("Keterangan wajib diisi dan Jumlah transaksi harus lebih dari Rp 0.");
      return;
    }

    const finalCategory = newTxDesc.toLowerCase().includes("saldo awal") ? "Saldo Awal" : "Lain-lain";

    const newTx: PettyCashTransaction = {
      date: newTxDate || new Date().toISOString().split("T")[0],
      description: newTxDesc,
      category: finalCategory,
      amount: newTxAmount,
      worker: newTxWorker || activeWorkspaceReport.summary.workerName,
      type: newTxType,
    };

    const updatedTxs = [...activeWorkspaceReport.transactions, newTx];
    
    // Recalculate summary
    let incomeSum = 0;
    let expenseSum = 0;
    updatedTxs.forEach((t) => {
      if (t.type === TransactionType.INCOME) incomeSum += t.amount;
      else expenseSum += t.amount;
    });

    const updatedSummary = {
      ...activeWorkspaceReport.summary,
      totalIncome: incomeSum,
      totalExpense: expenseSum,
      remainingBalance: incomeSum - expenseSum,
    };

    const updatedReport = {
      ...activeWorkspaceReport,
      transactions: updatedTxs,
      summary: updatedSummary,
    };

    updateWorkspaceReportAndSync(updatedReport);

    // Reset inputs
    setNewTxDesc("");
    setNewTxAmount(0);
    setNewTxWorker("");
  };

  const handleDeleteWorkspaceTx = (index: number) => {
    if (!activeWorkspaceReport) return;
    const updatedTxs = activeWorkspaceReport.transactions.filter((_, idx) => idx !== index);

    let incomeSum = 0;
    let expenseSum = 0;
    updatedTxs.forEach((t) => {
      if (t.type === TransactionType.INCOME) incomeSum += t.amount;
      else expenseSum += t.amount;
    });

    const updatedSummary = {
      ...activeWorkspaceReport.summary,
      totalIncome: incomeSum,
      totalExpense: expenseSum,
      remainingBalance: incomeSum - expenseSum,
    };

    const updatedReport = {
      ...activeWorkspaceReport,
      transactions: updatedTxs,
      summary: updatedSummary,
    };

    updateWorkspaceReportAndSync(updatedReport);
  };

  const handleMoveWorkspaceTx = (index: number, direction: number) => {
    if (!activeWorkspaceReport) return;
    const transactions = [...activeWorkspaceReport.transactions];
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= transactions.length) return;

    // Swap transactions
    const temp = transactions[index];
    transactions[index] = transactions[targetIndex];
    transactions[targetIndex] = temp;

    // Update and sync
    const updatedReport = {
      ...activeWorkspaceReport,
      transactions,
    };
    updateWorkspaceReportAndSync(updatedReport);
  };

  const handleSelectSwapRow = (index: number) => {
    if (!activeWorkspaceReport) return;
    if (swapStartIndex === null) {
      setSwapStartIndex(index);
    } else {
      if (swapStartIndex === index) {
        // Clicked the same row, cancel selection
        setSwapStartIndex(null);
        return;
      }
      
      // Swap the transactions
      const transactions = [...activeWorkspaceReport.transactions];
      const temp = transactions[swapStartIndex];
      transactions[swapStartIndex] = transactions[index];
      transactions[index] = temp;
      
      // Update and sync
      const updatedReport = {
        ...activeWorkspaceReport,
        transactions,
      };
      updateWorkspaceReportAndSync(updatedReport);
      setSwapStartIndex(null);
    }
  };

  const updateWorkspaceReportAndSync = (updatedReport: PettyCashReport) => {
    const sortedTxs = sortTransactionsWithSaldoAwalFirst(updatedReport.transactions);
    
    // Recalculate totals
    let incomeSum = 0;
    let expenseSum = 0;
    sortedTxs.forEach((t) => {
      if (t.type === TransactionType.INCOME) incomeSum += t.amount;
      else expenseSum += t.amount;
    });

    const finalReport: PettyCashReport = {
      ...updatedReport,
      transactions: sortedTxs,
      summary: {
        ...updatedReport.summary,
        totalIncome: incomeSum,
        totalExpense: expenseSum,
        remainingBalance: incomeSum - expenseSum,
      }
    };

    const updatedReports = pettyCashReports.map(r => r.id === finalReport.id ? finalReport : r);
    setActiveWorkspaceReport(finalReport);
    setPettyCashReports(updatedReports);
    localStorage.setItem("petty_cash_reports", JSON.stringify(updatedReports));

    syncStateToServer(
      workers,
      attendanceRecords,
      weeklyReports,
      updatedReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );
  };

  const handleDeletePettyCashReport = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm("Apakah Anda yakin ingin menghapus laporan petty cash ini dari riwayat?")) {
      const remainingReports = pettyCashReports.filter(r => r.id !== id);
      setPettyCashReports(remainingReports);
      localStorage.setItem("petty_cash_reports", JSON.stringify(remainingReports));
      if (activeWorkspaceReport?.id === id) {
        setActiveWorkspaceReport(remainingReports[0] || null);
      }

      syncStateToServer(
        workers,
        attendanceRecords,
        weeklyReports,
        remainingReports,
        attendancePin,
        signatures,
        pettyCashHolders,
        attendanceLogs,
        waMethod,
        autoReminderHour
      );
    }
  };

  // --- Sync Petty Cash Excel with Google Drive ---
  const handleSaveWorkspaceToGoogleDrive = async () => {
    if (!activeWorkspaceReport) return;

    setCloudSyncStatus({ status: "syncing" });

    try {
      await executeWithAutoRefreshToken(async (tok) => {
        // 1. Generate Excel locally as Blob
        const { generatePettyCashExcelBlob } = await import("../lib/excelGenerator");
        const excelBlob = generatePettyCashExcelBlob(activeWorkspaceReport.transactions, activeWorkspaceReport.summary);

        // 2. Search or Create nested folders in GDrive
        const holderName = activeWorkspaceReport.summary.workerName || "Karyawan Lapangan";
        const reportMonth = activeWorkspaceReport.summary.reportMonth || "Mei 2026";
        
        const { targetYear, targetMonth } = parseYearAndMonthFromPeriod(reportMonth);

        const monthFolderId = await getOrCreateNestedFolder(tok, [
          "ABSENSI-NMSA-APP",
          "Laporan-Petty-Cash",
          targetYear,
          targetMonth,
          holderName
        ]);

        // 3. Save the file inside this monthly child folder
        const targetFileName = `Laporan_PettyCash_${holderName}_${(reportMonth).replace(" ", "_")}.xlsx`;
        
        const uploadResult = await uploadFileToDrive(tok, monthFolderId, targetFileName, excelBlob);

        // Update state
        const updated = {
          ...activeWorkspaceReport,
          driveFileId: uploadResult.id,
          driveUrl: uploadResult.webViewLink
        };

        setActiveWorkspaceReport(updated);
        setPettyCashReports(pettyCashReports.map(r => r.id === updated.id ? updated : r));
        setCloudSyncStatus({ status: "success", msg: targetFileName });

        alert(`Sukses! Laporan petty cash berhasil diconvert menjadi Excel (.xlsx), kemudian diunggah secara aman dan otomatis tersimpan rapi ke akun Google Drive Anda dalam folder: "Laporan Petty Cash PT. NMSA > ${targetYear} > ${targetMonth} > ${holderName}"`);
      });

    } catch (err: any) {
      handleDriveError(err);
    }
  };

  // --- Local Excel Trigger for Petty Cash ---
  const handleLocalDownloadPettyCash = () => {
    if (!activeWorkspaceReport) return;
    const cleanFileName = `PettyCash_${activeWorkspaceReport.summary.workerName || "Laporan"}_${activeWorkspaceReport.summary.reportMonth.replace(" ", "_")}.xlsx`;
    triggerExcelDownload(activeWorkspaceReport.transactions, activeWorkspaceReport.summary, cleanFileName);
  };

  // --- Workers Management Actions (Cross-Device Synchronized with Firebase Quota Tracking) ---
  const showWorkerFeedbackNotice = (feedback: { type: "success" | "warning" | "info"; text: string; subtext?: string }) => {
    setWorkerActionFeedback(feedback);
    setTimeout(() => {
      setWorkerActionFeedback((prev) => (prev?.text === feedback.text ? null : prev));
    }, 9000);
  };

  const handleOpenAddWorker = () => {
    const existingIdsLower = new Set(workers.map((w) => (w.id || "").trim().toLowerCase()));
    let seqNum = 1;
    while (existingIdsLower.has(("w" + String(seqNum).padStart(2, "0")).toLowerCase())) {
      seqNum++;
    }
    const suggestedId = "W" + String(seqNum).padStart(2, "0");
    const suggestedEmpNo = `NMSA-${String(seqNum).padStart(3, "0")}`;
    setNewWorkerId(suggestedId);
    setNewWorkerEmployeeNumber(suggestedEmpNo);
    setAddWorkerIdError("");
    setNewWorkerName("");
    setNewWorkerRole("");
    setNewWorkerDivision("");
    setNewWorkerBankName("");
    setNewWorkerBankAccount("");
    setNewWorkerPhoneNumber("");
    setNewWorkerNik("");
    setSkipPkwtForNewWorker(false);
    setContractOnboardingDraft(null);
    setPendingContractPrivateProfile(null);
    setShowAddWorkerModal(true);
  };

  const commitNewWorker = async (
    privateProfileOverride?: Partial<EmployeePrivateProfile> | null,
    fieldOverrides?: { name?: string; role?: string; division?: string; phoneNumber?: string }
  ) => {
    const finalName = (fieldOverrides?.name ?? newWorkerName).trim();
    const finalRole = (fieldOverrides?.role ?? newWorkerRole).trim() || "Staff HO";
    const finalDivision = (fieldOverrides?.division ?? newWorkerDivision).trim();
    const finalPhone = (fieldOverrides?.phoneNumber ?? newWorkerPhoneNumber).trim();
    const cleanId = (contractOnboardingDraft?.id ?? newWorkerId ?? "").trim().toUpperCase();
    const cleanEmpNo = (contractOnboardingDraft?.employeeNumber ?? newWorkerEmployeeNumber ?? "").trim();

    if (!finalName || isSavingWorkerToFirebase) return;
    if (!cleanId) {
      setAddWorkerIdError("ID Karyawan wajib diisi (mis. W07 atau W11).");
      return;
    }
    if (workers.some((w) => (w.id || "").trim().toLowerCase() === cleanId.toLowerCase())) {
      setAddWorkerIdError(`ID "${cleanId}" sudah dipakai karyawan lain. Gunakan ID yang berbeda.`);
      return;
    }

    setAddWorkerIdError("");
    lastUserInteractionTimeRef.current = Date.now();
    setIsSavingWorkerToFirebase(true);

    const newWorker: Worker = {
      id: cleanId,
      employeeNumber: cleanEmpNo || undefined,
      nik: cleanEmpNo || undefined,
      name: finalName,
      role: finalRole,
      division: finalDivision || undefined,
      workerCategory: "ho",
      isActive: true,
      phoneNumber: finalPhone || undefined,
      bankName: newWorkerBankName ? newWorkerBankName.trim() : undefined,
      bankAccount: newWorkerBankAccount ? newWorkerBankAccount.trim() : undefined,
      updatedAt: Date.now(),
    };

    removeDeletedWorkerId(cleanId);
    const updatedWorkers = [...workers, newWorker].sort((a, b) =>
      (a.id || "").localeCompare(b.id || "", undefined, { numeric: true })
    );
    setWorkers(updatedWorkers);

    let updatedRecords = [...attendanceRecords];
    if (!updatedRecords.some((r) => r.workerId === cleanId)) {
      updatedRecords.push({
        workerId: cleanId,
        dailyAllowance: 25000,
        attendance: {},
        customStatus: {},
        reasons: {},
        signatures: {},
      });
      setAttendanceRecords(updatedRecords);
    }

    try {
      localStorage.setItem("karyawan_uang_makan", JSON.stringify(updatedWorkers));
      localStorage.setItem("workers_v1", JSON.stringify(updatedWorkers));
      localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updatedRecords));
      window.dispatchEvent(new CustomEvent("nmsa-workers-updated", { detail: { workers: updatedWorkers } }));
    } catch (_) {}

    const draftPrivate = privateProfileOverride ?? pendingContractPrivateProfile;
    setNewWorkerId("");
    setNewWorkerEmployeeNumber("");
    setNewWorkerName("");
    setNewWorkerRole("");
    setNewWorkerDivision("");
    setNewWorkerBankName("");
    setNewWorkerBankAccount("");
    setNewWorkerPhoneNumber("");
    setNewWorkerNik("");
    setSkipPkwtForNewWorker(false);
    setContractOnboardingDraft(null);
    setPendingContractPrivateProfile(null);

    try {
      // 1. Simpan permanen ke Firestore (attendance/workers_master + koleksi 'workers')
      const fbResult: WorkerFirestoreWriteResult = await saveWorkerToFirestoreWithStatus(newWorker, updatedWorkers);
      syncStateToServer(updatedWorkers, updatedRecords, weeklyReports).catch((err) =>
        console.warn("Server worker sync error:", err)
      );

      if (draftPrivate) {
        (async () => {
          try {
            const headers: Record<string, string> = { "Content-Type": "application/json" };
            const idToken = await getFirebaseAuthIdToken();
            if (idToken) {
              headers["Authorization"] = `Bearer ${idToken}`;
            } else if (typeof window !== "undefined") {
              const adminToken = localStorage.getItem("adminToken");
              if (adminToken) headers["X-Admin-Token"] = adminToken;
            }
            if (!headers["Authorization"] && !headers["X-Admin-Token"]) return;
            await apiFetch(`/api/private/employee-profiles/${encodeURIComponent(cleanId)}`, {
              method: "PUT",
              headers,
              body: JSON.stringify({
                ...draftPrivate,
                workerId: cleanId,
                bankName: newWorker.bankName || "",
                bankAccount: newWorker.bankAccount || "",
                bankAccountHolder: newWorker.name || "",
              }),
            });
          } catch (err) {
            console.warn("Gagal menyimpan profil privat dari PKWT:", err);
          }
        })();
      }

      setContractModalOpen(false);
      setContractInitialWorker(null);
      setShowAddWorkerModal(false);
      const metrics = getFirestoreQuotaMetrics();
      if (fbResult.savedToCloud) {
        showWorkerFeedbackNotice({
          type: "success",
          text: `Karyawan "${newWorker.name}" (${newWorker.id}${newWorker.employeeNumber ? ` • No. ${newWorker.employeeNumber}` : ""}) berhasil ditambahkan & tersimpan di Firebase Firestore.`,
          subtext: `Request Firebase: +${fbResult.writesUsed} write dipakai • Total kuota write hari ini: ${metrics.writes.toLocaleString("id-ID")}/${metrics.maxDailyWrites.toLocaleString("id-ID")}.`,
        });
      } else {
        showWorkerFeedbackNotice({
          type: "warning",
          text: `Karyawan "${newWorker.name}" (${newWorker.id}) ditambahkan secara lokal, namun gagal tersimpan ke Firebase Firestore.`,
          subtext: fbResult.quotaExceeded
            ? `Kuota harian Firebase Firestore penuh (${metrics.writes.toLocaleString("id-ID")}/${metrics.maxDailyWrites.toLocaleString("id-ID")} write). Data akan disinkronkan saat kuota tersedia.`
            : fbResult.permissionDenied
            ? "Akses tulis Firestore ditolak (periksa login akun Firebase resmi)."
            : fbResult.error || "Periksa koneksi internet atau status login Firebase Anda.",
        });
      }
    } finally {
      setIsSavingWorkerToFirebase(false);
    }
  };

  const handleAddWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkerName || !newWorkerName.trim() || isSavingWorkerToFirebase) return;

    const cleanId = (newWorkerId || "").trim().toUpperCase();
    if (!cleanId) {
      setAddWorkerIdError("ID Karyawan wajib diisi (mis. W07 atau W11).");
      return;
    }
    if (workers.some((w) => (w.id || "").trim().toLowerCase() === cleanId.toLowerCase())) {
      setAddWorkerIdError(`ID "${cleanId}" sudah dipakai karyawan lain. Gunakan ID yang berbeda.`);
      return;
    }
    setAddWorkerIdError("");

    // Syarat default menambahkan karyawan baru: buat Surat PKWT terlebih dahulu,
    // kecuali user mencentang "Lewati PKWT" (ditunjuk langsung oleh Direktur Utama).
    if (!skipPkwtForNewWorker) {
      const onboarding: NewEmployeeOnboardingDraft = {
        id: cleanId,
        employeeNumber: (newWorkerEmployeeNumber || "").trim() || undefined,
        name: newWorkerName.trim(),
        role: newWorkerRole.trim() || "Staff HO",
        division: newWorkerDivision.trim() || undefined,
        phoneNumber: newWorkerPhoneNumber ? newWorkerPhoneNumber.trim() : undefined,
      };
      setContractOnboardingDraft(onboarding);
      setContractInitialWorker(null);
      setShowAddWorkerModal(false);
      setContractModalOpen(true);
      return;
    }

    await commitNewWorker(null);
  };

  const handleOpenEditWorker = (worker: Worker) => {
    setEditingWorker(worker);
    setEditWorkerId(worker.id || "");
    setEditWorkerEmployeeNumber(worker.employeeNumber || worker.nik || "");
    setEditWorkerIdError("");
    setEditWorkerName(worker.name);
    setEditWorkerRole(worker.role && worker.role !== "Karyawan Lapangan" ? worker.role : "Staff HO");
    setEditWorkerDivision(worker.division || "");
    setEditWorkerBankName(worker.bankName || "");
    setEditWorkerBankAccount(worker.bankAccount || "");
    setEditWorkerPhoneNumber(worker.phoneNumber || "");
    setEditWorkerNik(worker.nik || worker.employeeNumber || "");
  };

  const handleSaveEditWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWorker || !editWorkerName || isSavingWorkerToFirebase) return;

    const oldId = editingWorker.id;
    const cleanNewId = (editWorkerId || "").trim().toUpperCase();
    if (!cleanNewId) {
      setEditWorkerIdError("ID Karyawan tidak boleh kosong.");
      return;
    }
    const duplicateWorker = workers.find(
      (w) => w.id !== oldId && (w.id || "").trim().toLowerCase() === cleanNewId.toLowerCase()
    );
    if (duplicateWorker) {
      setEditWorkerIdError(`ID "${cleanNewId}" sudah digunakan oleh ${duplicateWorker.name}.`);
      return;
    }
    setEditWorkerIdError("");
    lastUserInteractionTimeRef.current = Date.now();
    setIsSavingWorkerToFirebase(true);

    const isIdChanged = cleanNewId !== oldId;
    const cleanEmpNo = (editWorkerEmployeeNumber || "").trim();

    let targetUpdated: Worker | null = null;
    const updatedWorkers = workers
      .map((w) => {
        if (w.id === oldId) {
          targetUpdated = {
            ...w,
            id: cleanNewId,
            employeeNumber: cleanEmpNo || undefined,
            nik: cleanEmpNo || undefined,
            name: editWorkerName.trim(),
            role: editWorkerRole.trim() || w.role || "Staff HO",
            division: editWorkerDivision.trim() || undefined,
            workerCategory: "ho",
            phoneNumber: editWorkerPhoneNumber ? editWorkerPhoneNumber.trim() : undefined,
            updatedAt: Date.now(),
          };
          return targetUpdated;
        }
        return w;
      })
      .sort((a, b) => (a.id || "").localeCompare(b.id || "", undefined, { numeric: true }));

    let updatedRecords = attendanceRecords;
    let updatedWeeklyReports = weeklyReports;
    let updatedSignatures = signatures;

    if (isIdChanged) {
      // Migrasi seluruh catatan absensi, riwayat mingguan, dan paraf ke ID baru
      const mergedRecMap = new Map<string, AttendanceRecord>();
      attendanceRecords.forEach((r) => {
        const mappedId = r.workerId === oldId ? cleanNewId : r.workerId;
        const existingRec = mergedRecMap.get(mappedId);
        if (!existingRec) {
          mergedRecMap.set(mappedId, { ...r, workerId: mappedId });
        } else {
          mergedRecMap.set(mappedId, {
            ...existingRec,
            workerId: mappedId,
            attendance: { ...(existingRec.attendance || {}), ...(r.attendance || {}) },
            customStatus: { ...(existingRec.customStatus || {}), ...(r.customStatus || {}) },
            reasons: { ...(existingRec.reasons || {}), ...(r.reasons || {}) },
            signatures: { ...(existingRec.signatures || {}), ...(r.signatures || {}) },
            dateUpdatedAt: { ...(existingRec.dateUpdatedAt || {}), ...(r.dateUpdatedAt || {}) },
          });
        }
      });
      updatedRecords = Array.from(mergedRecMap.values());
      setAttendanceRecords(updatedRecords);

      updatedWeeklyReports = weeklyReports.map((rep) => ({
        ...rep,
        records: (rep.records || []).map((rec) =>
          rec.workerId === oldId ? { ...rec, workerId: cleanNewId } : rec
        ),
      }));
      setWeeklyReports(updatedWeeklyReports);

      if (signatures[oldId]) {
        const nextSigs = { ...signatures, [cleanNewId]: signatures[oldId] };
        delete nextSigs[oldId];
        updatedSignatures = nextSigs;
        setSignatures(nextSigs);
      }

      if (bulkSentStatus[oldId]) {
        setBulkSentStatus((prev) => {
          const next = { ...prev, [cleanNewId]: prev[oldId] };
          delete next[oldId];
          return next;
        });
      }
    }

    removeDeletedWorkerId(cleanNewId);
    if (isIdChanged) {
      addDeletedWorkerId(oldId);
    }
    setWorkers(updatedWorkers);
    try {
      localStorage.setItem("karyawan_uang_makan", JSON.stringify(updatedWorkers));
      localStorage.setItem("workers_v1", JSON.stringify(updatedWorkers));
      if (isIdChanged) {
        localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updatedRecords));
        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updatedWeeklyReports));
        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updatedWeeklyReports));
        localStorage.setItem("weekly_reports", JSON.stringify(updatedWeeklyReports));
        localStorage.setItem("weekly_signatures_v1", JSON.stringify(updatedSignatures));
      }
      window.dispatchEvent(new CustomEvent("nmsa-workers-updated", { detail: { workers: updatedWorkers } }));
    } catch (_) {}

    try {
      const fbResult = isIdChanged
        ? await syncWorkerIdChangesToFirestoreWithStatus({
            workersList: updatedWorkers,
            replacedOldIds: [oldId],
            changedWorkerIds: [cleanNewId],
            attendanceRecords: updatedRecords,
            weeklyReports: updatedWeeklyReports,
          })
        : targetUpdated
        ? await saveWorkerToFirestoreWithStatus(targetUpdated, updatedWorkers)
        : { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], quotaExceeded: false, permissionDenied: false };

      syncStateToServer(updatedWorkers, updatedRecords, updatedWeeklyReports, pettyCashReports, attendancePin, updatedSignatures).catch(() => {});

      const savedName = targetUpdated?.name || editWorkerName.trim();
      setEditingWorker(null);
      const metrics = getFirestoreQuotaMetrics();
      if (fbResult.savedToCloud) {
        showWorkerFeedbackNotice({
          type: "success",
          text: isIdChanged
            ? `Data & ID "${savedName}" berhasil diubah (${oldId} → ${cleanNewId}) dan disimpan ke Firebase Firestore.`
            : `Perubahan data "${savedName}" berhasil disimpan ke Firebase Firestore.`,
          subtext: `Request Firebase: +${fbResult.writesUsed} write${fbResult.deletesUsed ? ` & +${fbResult.deletesUsed} delete` : ""} dipakai • Kuota write hari ini: ${metrics.writes.toLocaleString("id-ID")}/${metrics.maxDailyWrites.toLocaleString("id-ID")}.`,
        });
      } else {
        showWorkerFeedbackNotice({
          type: "warning",
          text: `Perubahan data "${savedName}" disimpan di perangkat ini, namun sinkronisasi ke Firebase gagal.`,
          subtext: fbResult.quotaExceeded
            ? `Kuota write harian Firebase penuh (${metrics.writes.toLocaleString("id-ID")}/${metrics.maxDailyWrites.toLocaleString("id-ID")}).`
            : fbResult.error || "Silakan cek koneksi atau status login Firebase Anda.",
        });
      }
    } finally {
      setIsSavingWorkerToFirebase(false);
    }
  };

  const handleExecuteResequenceIds = async () => {
    if (isSavingWorkerToFirebase || !hoIdSequenceGapInfo.hasGap) return;
    lastUserInteractionTimeRef.current = Date.now();
    setIsSavingWorkerToFirebase(true);

    try {
      const oldToNewMap = new Map<string, string>();
      const newEmpNoMap = new Map<string, string>();
      const replacedOldIds: string[] = [];
      const changedWorkerIds: string[] = [];

      stableActiveWorkers.forEach((w, idx) => {
        const order = idx + 1;
        const nextId = "W" + String(order).padStart(2, "0");
        const existingEmpNo = (w.employeeNumber || w.nik || "").trim();
        const nextEmpNo = existingEmpNo || `NMSA-${String(order).padStart(3, "0")}`;
        oldToNewMap.set(w.id, nextId);
        newEmpNoMap.set(w.id, nextEmpNo);
        if (w.id !== nextId) {
          replacedOldIds.push(w.id);
          changedWorkerIds.push(nextId);
        } else if (!existingEmpNo) {
          changedWorkerIds.push(nextId);
        }
      });

      const updatedWorkers = workers
        .map((w) => {
          if (w.isActive === false || w.workerCategory === "lapangan") return w;
          const mappedId = oldToNewMap.get(w.id) || w.id;
          const mappedEmpNo = newEmpNoMap.get(w.id) || w.employeeNumber || w.nik;
          if (mappedId === w.id && mappedEmpNo === w.employeeNumber && mappedEmpNo === w.nik) return w;
          return {
            ...w,
            id: mappedId,
            employeeNumber: mappedEmpNo,
            nik: mappedEmpNo,
            updatedAt: Date.now(),
          };
        })
        .sort((a, b) => (a.id || "").localeCompare(b.id || "", undefined, { numeric: true }));

      const mergedRecMap = new Map<string, AttendanceRecord>();
      attendanceRecords.forEach((r) => {
        const mappedId = oldToNewMap.get(r.workerId) || r.workerId;
        const existingRec = mergedRecMap.get(mappedId);
        if (!existingRec) {
          mergedRecMap.set(mappedId, { ...r, workerId: mappedId });
        } else {
          mergedRecMap.set(mappedId, {
            ...existingRec,
            workerId: mappedId,
            attendance: { ...(existingRec.attendance || {}), ...(r.attendance || {}) },
            customStatus: { ...(existingRec.customStatus || {}), ...(r.customStatus || {}) },
            reasons: { ...(existingRec.reasons || {}), ...(r.reasons || {}) },
            signatures: { ...(existingRec.signatures || {}), ...(r.signatures || {}) },
            dateUpdatedAt: { ...(existingRec.dateUpdatedAt || {}), ...(r.dateUpdatedAt || {}) },
          });
        }
      });
      const updatedRecords = Array.from(mergedRecMap.values());

      const updatedWeeklyReports = weeklyReports.map((rep) => ({
        ...rep,
        records: (rep.records || []).map((rec) => {
          const mappedId = oldToNewMap.get(rec.workerId);
          return mappedId ? { ...rec, workerId: mappedId } : rec;
        }),
      }));

      const nextSignatures: Record<string, string> = {};
      Object.entries(signatures || {}).forEach(([k, v]) => {
        const mappedKey = oldToNewMap.get(k) || k;
        nextSignatures[mappedKey] = v;
      });

      const activeNextSet = new Set(updatedWorkers.map((w) => String(w.id).trim()));
      const cleanedDeletedForReseq = saveDeletedWorkerIds([
        ...getDeletedWorkerIds().filter((id) => id !== "W07" && !activeNextSet.has(id)),
        ...replacedOldIds.filter((oldId) => oldId && !activeNextSet.has(oldId)),
      ]);
      void cleanedDeletedForReseq;

      setWorkers(updatedWorkers);
      setAttendanceRecords(updatedRecords);
      setWeeklyReports(updatedWeeklyReports);
      setSignatures(nextSignatures);
      setBulkSentStatus((prev) => {
        const next: Record<string, boolean> = {};
        Object.entries(prev).forEach(([k, v]) => {
          const mappedKey = oldToNewMap.get(k) || k;
          next[mappedKey] = v;
        });
        return next;
      });

      try {
        localStorage.setItem("karyawan_uang_makan", JSON.stringify(updatedWorkers));
        localStorage.setItem("workers_v1", JSON.stringify(updatedWorkers));
        localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updatedRecords));
        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updatedWeeklyReports));
        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updatedWeeklyReports));
        localStorage.setItem("weekly_reports", JSON.stringify(updatedWeeklyReports));
        localStorage.setItem("weekly_signatures_v1", JSON.stringify(nextSignatures));
        window.dispatchEvent(new CustomEvent("nmsa-workers-updated", { detail: { workers: updatedWorkers } }));
      } catch (_) {}

      const fbResult = await syncWorkerIdChangesToFirestoreWithStatus({
        workersList: updatedWorkers,
        replacedOldIds,
        changedWorkerIds,
        attendanceRecords: updatedRecords,
        weeklyReports: updatedWeeklyReports,
      });
      syncStateToServer(updatedWorkers, updatedRecords, updatedWeeklyReports, pettyCashReports, attendancePin, nextSignatures).catch(() => {});

      setResequenceConfirmModalOpen(false);
      const metrics = getFirestoreQuotaMetrics();
      if (fbResult.savedToCloud) {
        showWorkerFeedbackNotice({
          type: "success",
          text: `ID & Nomor Karyawan HO berhasil dirapikan berurutan (W01–W${String(stableActiveWorkers.length).padStart(2, "0")}) dan tersimpan di Firebase.`,
          subtext: `Request Firebase: +${fbResult.writesUsed} write dipakai • Kuota write hari ini: ${metrics.writes.toLocaleString("id-ID")}/${metrics.maxDailyWrites.toLocaleString("id-ID")}.`,
        });
      } else {
        showWorkerFeedbackNotice({
          type: "warning",
          text: "Urutan ID & Nomor Karyawan diperbarui di perangkat ini, namun sinkronisasi ke Firebase Firestore belum selesai.",
          subtext: fbResult.error || "Periksa koneksi atau status login Firebase Anda.",
        });
      }
    } finally {
      setIsSavingWorkerToFirebase(false);
    }
  };

  const handleToggleWorkerActive = (workerId: string) => {
    const existingWorker = workers.find((w) => w.id === workerId);
    if (!existingWorker) return;
    const willBeActive = existingWorker.isActive === false;
    setOpenWorkerActionMenuId(null);
    setWorkerActionMenuPos(null);
    setWorkerConfirmModal({
      action: willBeActive ? "activate" : "deactivate",
      worker: existingWorker,
    });
  };

  const handleRemoveWorker = (workerId: string) => {
    const existingWorker = workers.find((w) => w.id === workerId);
    if (!existingWorker) return;
    setOpenWorkerActionMenuId(null);
    setWorkerActionMenuPos(null);
    setWorkerConfirmModal({
      action: "delete",
      worker: existingWorker,
    });
  };

  const executeConfirmedWorkerAction = async () => {
    if (!workerConfirmModal || isSavingWorkerToFirebase) return;
    const { action, worker } = workerConfirmModal;
    lastUserInteractionTimeRef.current = Date.now();
    setIsSavingWorkerToFirebase(true);

    try {
      if (action === "deactivate" || action === "activate") {
        const willBeActive = action === "activate";
        const todayYmd = formatLocalYYYYMMDD(new Date());
        const currentWeekMonday = getWeekRange(new Date()).monday;
        let targetToggled: Worker | null = null;
        const updatedWorkers = workers.map((w) => {
          if (w.id === worker.id) {
            targetToggled = willBeActive
              ? {
                  ...w,
                  isActive: true,
                  deactivatedDate: undefined,
                  deactivatedWeekStart: undefined,
                  updatedAt: Date.now(),
                }
              : {
                  ...w,
                  isActive: false,
                  deactivatedDate: todayYmd,
                  deactivatedWeekStart: currentWeekMonday,
                  updatedAt: Date.now(),
                };
            return targetToggled;
          }
          return w;
        });

        setWorkers(updatedWorkers);
        try {
          localStorage.setItem("karyawan_uang_makan", JSON.stringify(updatedWorkers));
          localStorage.setItem("workers_v1", JSON.stringify(updatedWorkers));
          window.dispatchEvent(new CustomEvent("nmsa-workers-updated", { detail: { workers: updatedWorkers } }));
        } catch (_) {}

        const fbResult = targetToggled
          ? await saveWorkerToFirestoreWithStatus(targetToggled, updatedWorkers)
          : { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], quotaExceeded: false, permissionDenied: false };
        syncStateToServer(updatedWorkers, attendanceRecords, weeklyReports).catch(() => {});

        setWorkerConfirmModal(null);
        const metrics = getFirestoreQuotaMetrics();
        if (fbResult.savedToCloud) {
          showWorkerFeedbackNotice({
            type: willBeActive ? "success" : "info",
            text: willBeActive
              ? `"${worker.name}" diaktifkan kembali & tersimpan di Firebase (masuk daftar Aktif & Uang Makan).`
              : `"${worker.name}" telah dinonaktifkan & tersimpan di Firebase (absensi minggu ini tetap ada di laporan minggu ini dan otomatis hilang mulai minggu depan).`,
            subtext: `Request Firebase: +${fbResult.writesUsed} write dipakai • Kuota write hari ini: ${metrics.writes.toLocaleString("id-ID")}/${metrics.maxDailyWrites.toLocaleString("id-ID")}.`,
          });
        } else {
          showWorkerFeedbackNotice({
            type: "warning",
            text: `Status "${worker.name}" diubah secara lokal menjadi ${willBeActive ? "Aktif" : "Non-aktif"}, tetapi gagal tersimpan di Firebase Firestore.`,
            subtext: fbResult.quotaExceeded
              ? `Kuota write harian Firebase terlampaui (${metrics.writes.toLocaleString("id-ID")}/${metrics.maxDailyWrites.toLocaleString("id-ID")}).`
              : fbResult.permissionDenied
              ? "Akses tulis Firestore ditolak (pastikan login akun Firebase resmi)."
              : fbResult.error || "Periksa koneksi internet Anda.",
          });
        }
      } else if (action === "delete") {
        const label = worker.name || worker.id;
        const updatedWorkers = workers.filter((w) => w.id !== worker.id);
        const updatedRecords = attendanceRecords.filter((r) => r.workerId !== worker.id);
        const nextDeleted = Array.from(new Set([...getDeletedWorkerIds(), worker.id]));
        saveDeletedWorkerIds(nextDeleted);
        setWorkers(updatedWorkers);
        setAttendanceRecords(updatedRecords);
        try {
          localStorage.setItem("karyawan_uang_makan", JSON.stringify(updatedWorkers));
          localStorage.setItem("workers_v1", JSON.stringify(updatedWorkers));
          localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updatedRecords));
          window.dispatchEvent(new CustomEvent("nmsa-workers-updated", { detail: { workers: updatedWorkers } }));
        } catch (_) {}

        const fbResult = await deleteWorkerFromFirestoreWithStatus(worker.id, updatedWorkers, nextDeleted);
        syncStateToServer(updatedWorkers, updatedRecords, weeklyReports).catch(() => {});

        setWorkerConfirmModal(null);
        const metrics = getFirestoreQuotaMetrics();
        if (fbResult.savedToCloud) {
          showWorkerFeedbackNotice({
            type: "info",
            text: `"${label}" telah dihapus permanen dari daftar karyawan dan Firebase Firestore.`,
            subtext: `Request Firebase: +${fbResult.writesUsed} write & +${fbResult.deletesUsed} delete • Kuota hari ini: ${metrics.writes.toLocaleString("id-ID")} write / ${metrics.deletes.toLocaleString("id-ID")} delete.`,
          });
        } else {
          showWorkerFeedbackNotice({
            type: "warning",
            text: `"${label}" dihapus dari perangkat ini, namun penghapusan di Firebase Firestore belum berhasil.`,
            subtext: fbResult.quotaExceeded
              ? "Kuota harian Firebase Firestore sudah penuh."
              : fbResult.error || "Periksa koneksi internet atau status login Firebase Anda.",
          });
        }
      }
    } finally {
      setIsSavingWorkerToFirebase(false);
    }
  };

  const handleTriggerCronManual = async () => {
    setIsCronRunning(true);
    try {
      const data = await triggerBaileysReminder(true);
      if (data.success) {
        alert(data.message || "Berhasil memproses pengingat harian!");
        await fetchSharedState(true);
        await refreshBaileysStatus();
      } else {
        alert(`Gagal memproses: ${data.message || data.error || "WhatsApp Baileys belum terhubung."}`);
      }
    } catch (err: any) {
      alert(`Kesalahan jaringan: ${err?.message || err}`);
    } finally {
      setIsCronRunning(false);
    }
  };

  // --- Google Connect Actions (Real Firebase Google Auth) ---
  const handleConnectGoogleReal = async (forceSelectAccount = false) => {
    try {
      setCloudSyncStatus({ status: "syncing", msg: "Memulai autentikasi Google..." });
      const result = await googleSignIn(forceSelectAccount);
      if (result) {
        setGoogleToken(result.accessToken);
        if (result.user.email) setGoogleUserEmail(result.user.email);
        setIsDriveConnected(true);
        setCloudSyncStatus({ status: "success", msg: "Terkoneksi ke Google Drive" });
        alert(`Berhasil login dan menghubungkan Google Drive & Google Sheets ke akun: ${result.user.email || ""}. Backup otomatis cloud sekarang aktif!`);
        setShowTokenInput(false);
      }
    } catch (err: any) {
      console.error("Firebase Sign-In failed:", err);
      setCloudSyncStatus({ status: "error", msg: err.message || "Gagal login" });
      if (!err?.message?.includes("popup-closed-by-user") && !err?.message?.includes("cancelled")) {
        alert(`Gagal menghubungkan Google: ${err.message || err}`);
      }
    }
  };

  const handleConnectToken = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempToken) return;

    localStorage.setItem("g_access_token", tempToken);
    const mockEmail = googleUserEmail || "mandor.sandbox@gmail.com";
    localStorage.setItem("g_user_email", mockEmail);
    setGoogleToken(tempToken);
    setGoogleUserEmail(mockEmail);
    setIsDriveConnected(true);
    setShowTokenInput(false);
    setTempToken("");
    alert("Berhasil menghubungkan Google Drive (Sandbox)!");
  };

  const handleDisconnectGoogle = async () => {
    try {
      await googleSignOut();
      setGoogleToken("");
      setGoogleUserEmail("");
      setIsDriveConnected(false);
      setCloudSyncStatus({ status: "idle" });
      alert("Koneksi Google Drive & Google Sheets Anda telah berhasil diputuskan secara permanen.");
    } catch (err: any) {
      console.error("Firebase Sign-Out failed:", err);
      localStorage.removeItem("g_access_token");
      localStorage.removeItem("g_user_email");
      setGoogleToken("");
      setGoogleUserEmail("");
      setIsDriveConnected(false);
      setCloudSyncStatus({ status: "idle" });
    }
  };

  // --- Drive Error Helper (Auto Handles 401 Token Expiration & GCP API Activation) ---
  const handleDriveError = async (err: any) => {
    console.error("Google Drive API Error:", err);
    const errMsg = err?.message || String(err);

    if (
      errMsg.includes("GOOGLE_DRIVE_API_DISABLED") ||
      errMsg.includes("accessNotConfigured") ||
      errMsg.includes("has not been used in project") ||
      errMsg.includes("disabled")
    ) {
      setCloudSyncStatus({ status: "error", msg: "Google Drive API Belum Aktif di Google Cloud" });
      alert(
        "⚠️ GOOGLE DRIVE API BELUM DIAKTIFKAN DI GOOGLE CLOUD CONSOLE\n\n" +
        "Penyebab:\n" +
        "Google Drive API belum diaktifkan pada Google Cloud Project (Project ID: 158324818996).\n\n" +
        "Cara Mengaktifkan (Hanya 1 Langkah, 10 Detik):\n" +
        "1. Buka tautan berikut di browser Anda:\n" +
        "https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=158324818996\n\n" +
        "2. Klik tombol 'ENABLE' (Aktifkan).\n" +
        "3. Setelah aktif, kembali ke aplikasi ini dan klik simpan lagi. Penyimpanan Google Drive akan langsung berjalan lancar!"
      );
      return;
    }

    if (
      errMsg.includes("TOKEN_EXPIRED_401") ||
      errMsg.includes("401") ||
      errMsg.includes("UNAUTHENTICATED") ||
      errMsg.includes("Invalid Credentials") ||
      errMsg.includes("invalid authentication credentials")
    ) {
      try {
        const activeAccount = getActiveGoogleDriveAccount();
        const targetEmail = activeAccount?.email || googleUserEmail || localStorage.getItem("g_user_email") || undefined;
        const freshToken = await getOrRenewDriveToken(targetEmail, true);
        if (freshToken) {
          localStorage.setItem("g_access_token", freshToken);
          setGoogleToken(freshToken);
          setIsDriveConnected(true);
          return;
        }
      } catch (renewErr) {
        console.warn("Auto renewal in handleDriveError error:", renewErr);
      }

      localStorage.removeItem("g_access_token");
      localStorage.removeItem("g_access_token_time");
      setGoogleToken("");
      setIsDriveConnected(false);
      setCloudSyncStatus({ status: "error", msg: "Sesi Google Kedaluwarsa" });
      alert(
        "🔑 SESI GOOGLE DRIVE PERLU DIPERBARUI\n\n" +
        "Sesi/token akses Google Drive Anda telah kedaluwarsa demi keamanan.\n\n" +
        "Silakan klik tombol 'Hubungkan Google Drive' pada bilah atas aplikasi untuk memperbarui akses."
      );
    } else {
      setCloudSyncStatus({ status: "error", msg: errMsg });
      if (!errMsg.includes("popup-closed-by-user") && !errMsg.includes("cancelled")) {
        alert(`Sinkronisasi Google Drive Gagal: ${errMsg}`);
      }
    }
  };

  // --- Database Persistence & Full Backup Management ---
  const handleExportBackupJson = () => {
    const link = document.createElement("a");
    link.href = "/api/admin/export-backup";
    link.download = `Backup_Database_NMSA_${new Date().toISOString().split("T")[0]}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleRestoreBackupJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!window.confirm("Apakah Anda yakin ingin memulihkan seluruh database dari file cadangan ini? Seluruh data absensi, uang makan, petty cash, dan karyawan akan diperbarui dengan data dari file cadangan.")) {
      e.target.value = "";
      return;
    }

    try {
      const text = await file.text();
      const backupJson = JSON.parse(text);
      const token = localStorage.getItem("admin_token") || "";

      const res = await fetch("/api/admin/restore-backup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify(backupJson)
      });

      const data = await res.json();
      if (res.ok && data.success) {
        alert("SUKSES: Seluruh database laporan absensi, uang makan, petty cash, dan data karyawan berhasil dipulihkan secara menyeluruh!");
        window.location.reload();
      } else {
        alert("Gagal memulihkan database: " + (data.error || "Format file cadangan tidak valid."));
      }
    } catch (err: any) {
      alert("Gagal membaca atau memproses file cadangan JSON: " + err.message);
    } finally {
      e.target.value = "";
    }
  };

  // Handler for Copying & Restoring Attendance from Google Drive or History
  const handleCopyAttendanceFromModal = async (
    updatedRecords: AttendanceRecord[],
    reconstructedReport?: WeeklyReport,
    notificationMsg?: string
  ) => {
    setAttendanceRecords(updatedRecords);
    try {
      localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updatedRecords));
    } catch (e) {}

    let updatedReports = weeklyReports;
    if (reconstructedReport) {
      const idx = weeklyReports.findIndex((r) => r.weekStartDate === reconstructedReport.weekStartDate);
      if (idx !== -1) {
        updatedReports = weeklyReports.map((r, i) => (i === idx ? reconstructedReport : r));
      } else {
        updatedReports = [reconstructedReport, ...weeklyReports];
      }
      const deduped = deduplicateWeeklyReports(updatedReports);
      setWeeklyReports(deduped);
      try {
        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(deduped));
        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(deduped));
        localStorage.setItem("weekly_reports", JSON.stringify(deduped));
      } catch (e) {}
    }

    // Synchronize to server immediately
    await syncStateToServer(
      workers,
      updatedRecords,
      updatedReports,
      pettyCashReports,
      attendancePin,
      signatures,
      pettyCashHolders,
      attendanceLogs,
      waMethod,
      autoReminderHour
    );

    // Synchronize to Firebase Firestore
    if (hasAbsenAuthUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
      try {
        const { db, cleanDataForFirestore } = await import('../lib/firebaseAbsen');
        const { doc, setDoc } = await import('firebase/firestore');
        if (reconstructedReport) {
          await setDoc(doc(db, "attendance", `rep_${reconstructedReport.id}`), cleanDataForFirestore(reconstructedReport), { merge: true });
        }
        await saveAttendanceToFirestore(updatedRecords, workers, updatedReports);
      } catch (fbErr) {
        markFirestoreQuotaExceeded(fbErr);
        markFirestorePermissionDenied(fbErr);
        if (!isFirestorePermissionError(fbErr)) {
          console.warn("Firebase sync notice:", fbErr);
        }
      }
    }

    // Pengunggahan ke Google Drive dilakukan secara manual via menu tindakan

    if (notificationMsg) {
      console.log(notificationMsg);
    }
  };

  const handleSaveDatabaseBackupToDrive = async () => {
    setCloudSyncStatus({ status: "syncing" });
    try {
      await executeWithAutoRefreshToken(async (tok) => {
        const res = await fetch("/api/admin/export-backup");
        const backupData = await res.json();
        const jsonString = JSON.stringify(backupData, null, 2);
        const blob = new Blob([jsonString], { type: "application/json" });
        const today = new Date().toISOString().split("T")[0];
        const fileName = `Backup_Database_NMSA_${today}.json`;

        const folderId = await getOrCreateNestedFolder(tok, [
          "ABSENSI-NMSA-APP",
          "Cadangan-Database",
          new Date().getFullYear().toString()
        ]);

        const result = await uploadFileToDrive(tok, folderId, fileName, blob);
        setCloudSyncStatus({ status: "success", msg: fileName });
        alert(`Sukses! Cadangan database lengkap (.json) berhasil diunggah dan tersimpan rapi di Google Drive Anda pada folder: "Cadangan Database PT. NMSA > ${new Date().getFullYear()}"\n\nLink Berkas: ${result.webViewLink}`);
      });
    } catch (err: any) {
      handleDriveError(err);
    }
  };

  const handleRestoreFromFirestore = async () => {
    setRestoreBanner({
      type: "loading",
      message: "Sedang membaca & memulihkan seluruh riwayat absensi dari Cloud Firebase Firestore..."
    });
    setServerSyncing(true);
    try {
      // 1. Ambil data gabungan langsung via Firestore SDK
      const fbData = await loadAttendanceFromFirestore();
      if (fbData && fbData.attendanceRecords && fbData.attendanceRecords.length > 0) {
        const deletedIds = getDeletedWorkerIds();
        const mergedAtt = mergeAttendanceRecordsAuthoritatively(
          attendanceRecords,
          fbData.attendanceRecords,
          {
            localMods: localRecordModificationsRef.current,
            localImmunityMs: 15000,
            authoritativeCloud: true,
            deletedWorkerIds: deletedIds,
          }
        );
        const mergedW = fbData.workers && fbData.workers.length > 0
          ? mergeWorkerListsSafely(fbData.workers, workers, deletedIds)
          : workers;
        const mergedReports = fbData.weeklyReports && fbData.weeklyReports.length > 0
          ? deduplicateWeeklyReports([...(weeklyReports || []), ...fbData.weeklyReports])
          : weeklyReports;

        setAttendanceRecords(mergedAtt);
        if (fbData.workers && fbData.workers.length > 0) {
          setWorkers(mergedW);
        }
        if (fbData.weeklyReports && fbData.weeklyReports.length > 0) {
          setWeeklyReports(mergedReports);
        }
        try {
          localStorage.setItem("absensi_uang_makan_records", JSON.stringify(mergedAtt));
          localStorage.setItem("karyawan_uang_makan", JSON.stringify(mergedW));
          localStorage.setItem("workers_v1", JSON.stringify(mergedW));
          localStorage.setItem("weekly_reports_nmsa", JSON.stringify(mergedReports || []));
          localStorage.setItem("weekly_reports", JSON.stringify(mergedReports || []));
          localStorage.setItem("laporan_uang_makan_log", JSON.stringify(mergedReports || []));
        } catch (_) {}

        // Otomatis navigasikan kalender ke minggu yang memiliki data aktif jika minggu saat ini kosong
        if (fbData.latestActiveDate) {
          const curWeekHasAny = mergedAtt.some(r => {
            if (!r.attendance) return false;
            return weekDates.some(d => r.attendance[d] === true);
          });
          if (!curWeekHasAny) {
            const activeD = new Date(fbData.latestActiveDate + "T12:00:00");
            if (!isNaN(activeD.getTime())) {
              setSelectedDate(activeD);
            }
          }
        }

        // Sinkronisasi pemulihan ke server background
        syncStateToServer(mergedW, mergedAtt, mergedReports).catch(() => {});

        setRestoreBanner({
          type: "success",
          message: `Berhasil memulihkan & menggabungkan ${mergedAtt.length} catatan absensi & ${(mergedReports || []).length} laporan mingguan dari Firebase Firestore!`,
          latestDate: fbData.latestActiveDate || undefined
        });
        return;
      }

      // 2. Fallback to server restore endpoint
      const res = await fetch("/api/admin/restore-from-firestore", { method: "POST" });
      const resData = await res.json();
      if (res.ok && resData.data?.attendanceRecords?.length > 0) {
        const deletedIds = getDeletedWorkerIds();
        const mergedAtt = mergeAttendanceRecordsAuthoritatively(
          attendanceRecords,
          resData.data.attendanceRecords,
          {
            localMods: localRecordModificationsRef.current,
            localImmunityMs: 15000,
            authoritativeCloud: true,
            deletedWorkerIds: deletedIds,
          }
        );
        setAttendanceRecords(mergedAtt);
        if (resData.data.workers?.length > 0) {
          setWorkers((prevW) => mergeWorkerListsSafely(resData.data.workers, prevW, deletedIds));
        }
        if (resData.data.weeklyReports?.length > 0) {
          setWeeklyReports((prevR) => deduplicateWeeklyReports([...(prevR || []), ...resData.data.weeklyReports]));
        }
        try {
          localStorage.setItem("absensi_uang_makan_records", JSON.stringify(mergedAtt));
        } catch (_) {}
        setRestoreBanner({
          type: "success",
          message: resData.message || "Berhasil memulihkan data dari Firebase Firestore!"
        });
      } else {
        setRestoreBanner({
          type: "error",
          message: "Tidak ditemukan riwayat absensi di Firebase Firestore."
        });
      }
    } catch (err: any) {
      console.error("Gagal memulihkan dari Firebase:", err);
      setRestoreBanner({
        type: "error",
        message: "Gagal memulihkan dari Firebase: " + (err?.message || "Kesalahan koneksi")
      });
    } finally {
      setServerSyncing(false);
    }
  };

  // --- Cumulative Stats for Current Week (mengikuti karyawan yang termasuk di periode minggu terpilih) ---
  const calculateTotalWeeklyUangMakan = () => {
    return attendanceRecords.reduce((sum, r) => {
      if (!weekIncludedHoWorkerIds.has(r.workerId)) return sum;
      const presentDays = weekDates.filter(k => r.attendance?.[k] && (!r.customStatus || (r.customStatus[k] !== "Meeting" && r.customStatus[k] !== "Izin" && r.customStatus[k] !== "Sakit"))).length;
      return sum + (presentDays * (r.dailyAllowance || globalAllowance || 25000));
    }, 0);
  };

  const calculateTotalAttendanceCount = () => {
    return attendanceRecords.reduce((sum, r) => {
      if (!weekIncludedHoWorkerIds.has(r.workerId)) return sum;
      const presentDays = weekDates.filter(k => r.attendance?.[k] && (!r.customStatus || (r.customStatus[k] !== "Meeting" && r.customStatus[k] !== "Izin" && r.customStatus[k] !== "Sakit"))).length;
      return sum + presentDays;
    }, 0);
  };

  // UI Date Navs
  const handlePrevWeek = () => {
    const prev = new Date(selectedDate);
    prev.setDate(prev.getDate() - 7);
    setSelectedDate(prev);
  };

  const handleNextWeek = () => {
    const next = new Date(selectedDate);
    next.setDate(next.getDate() + 7);
    setSelectedDate(next);
  };

  // --- CONDITIONAL RENDER: WORKER SELF-SIGNING PORTAL (VIA WHATSAPP LINK) ---
  const isSelfSignParam = urlParams.get("sign") === "1" || !!urlParams.get("signWorkerId");
  const targetSignId = urlParams.get("signWorkerId") || selfWorkerId;

  if (isSelfSignParam && targetSignId) {
    const targetWorker = workers.find(w => w.id === targetSignId);
    if (targetWorker) {
      const rec = attendanceRecords.find(r => r.workerId === targetWorker.id);
      return (
        <SelfSigningPortal
          worker={targetWorker}
          attendanceRecord={rec}
          weekStart={weekStart}
          weekEnd={weekEnd}
          weekDates={weekDates}
          existingSignature={signatures[targetWorker.id] || null}
          onSaveSignature={async (base64) => {
            await handleSaveSignature(targetWorker.id, base64);
          }}
          onClose={() => {
            const cleanUrl = window.location.pathname;
            window.location.href = cleanUrl;
          }}
        />
      );
    }
  }

  // --- CONDITIONAL RENDER: WORKER SELF-ATTENDANCE ---
  if (selfWorkerId) {
    const todayStr = getIndonesianDateStr(new Date());

    if (isQuickMode) {
      const handleCloseWindow = () => {
        try {
          window.close();
        } catch (e) {
          console.error(e);
        }
        alert("Silakan tutup halaman ini untuk kembali ke WhatsApp.");
      };

      return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between selection:bg-indigo-500 selection:text-white font-sans p-4 relative overflow-hidden">
          {/* Decorative ambient gradients */}
          <div className="absolute top-[-10%] left-1/2 -translate-x-1/2 w-[500px] h-[500px] bg-indigo-600/10 rounded-full blur-[120px] pointer-events-none"></div>
          <div className="absolute bottom-[-10%] left-1/4 w-[400px] h-[400px] bg-emerald-500/10 rounded-full blur-[100px] pointer-events-none"></div>

          {/* Elegant header */}
          <header className="max-w-md w-full mx-auto pt-6 flex items-center justify-between border-b border-slate-800 pb-4 z-10">
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-xs tracking-tight font-display text-white block uppercase">ABSENSI HARIAN NMSA</span>
              <span className="text-[10px] text-indigo-400 font-bold font-mono px-2 py-0.5 rounded-md bg-indigo-950/60 border border-indigo-800/60">WhatsApp Bot</span>
            </div>
            <div className="text-right">
              <span className="text-[10px] bg-slate-900 text-emerald-400 border border-emerald-500/20 px-2.5 py-0.5 rounded-full font-bold font-mono flex items-center gap-1">
                <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse"></span>
                Sistem Instan
              </span>
            </div>
          </header>

          <main className="max-w-md w-full mx-auto my-auto py-10 z-10 flex flex-col items-center justify-center">
            {/* HOLIDAY / TANGGAL MERAH POP-UP NOTIFICATION STATE */}
            {activeHolidayStatus.isHoliday && holidayNotifInfo && (
              <motion.div
                initial={{ opacity: 0, scale: 0.82, y: 35, rotateX: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0, rotateX: 0 }}
                transition={{ type: "spring", stiffness: 220, damping: 18 }}
                className="w-full bg-slate-900/90 border border-amber-500/40 rounded-3xl p-6 shadow-2xl text-center space-y-6 max-w-sm mx-auto backdrop-blur-2xl relative overflow-hidden ring-1 ring-amber-500/20"
              >
                {/* Dynamic animated golden halo background */}
                <motion.div 
                  animate={{ scale: [1, 1.2, 1], opacity: [0.25, 0.5, 0.25] }}
                  transition={{ repeat: Infinity, duration: 3.5, ease: "easeInOut" }}
                  className="absolute -top-16 -right-16 w-40 h-40 bg-gradient-to-br from-amber-400/20 to-orange-500/10 rounded-full blur-3xl pointer-events-none"
                />
                <motion.div 
                  animate={{ scale: [1.1, 1, 1.1], opacity: [0.15, 0.35, 0.15] }}
                  transition={{ repeat: Infinity, duration: 4.2, ease: "easeInOut" }}
                  className="absolute -bottom-16 -left-16 w-40 h-40 bg-amber-500/15 rounded-full blur-3xl pointer-events-none"
                />

                {/* Animated Pulsing Sun Icon Container */}
                <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
                  <motion.div 
                    animate={{ rotate: 360 }}
                    transition={{ repeat: Infinity, duration: 20, ease: "linear" }}
                    className="absolute inset-0 rounded-full border-2 border-dashed border-amber-500/30"
                  />
                  <motion.div 
                    animate={{ scale: [1, 1.1, 1] }}
                    transition={{ repeat: Infinity, duration: 2.5, ease: "easeInOut" }}
                    className="w-16 h-16 bg-gradient-to-tr from-amber-500/30 to-amber-400/20 border border-amber-400/50 text-amber-300 rounded-full flex items-center justify-center shadow-xl shadow-amber-500/25 ring-4 ring-amber-500/10"
                  >
                    <Sun className="w-9 h-9 text-amber-300 drop-shadow-[0_0_8px_rgba(245,158,11,0.5)]" />
                  </motion.div>
                </div>

                <div className="space-y-2">
                  <motion.span 
                    initial={{ scale: 0.9 }}
                    animate={{ scale: [0.95, 1.05, 0.95] }}
                    transition={{ repeat: Infinity, duration: 2 }}
                    className="text-[10px] bg-gradient-to-r from-amber-500/20 via-orange-500/20 to-amber-500/20 border border-amber-500/40 text-amber-300 font-extrabold uppercase font-mono px-3.5 py-1.5 rounded-full tracking-wider inline-flex items-center gap-1.5 shadow-md shadow-amber-500/10"
                  >
                    <span className="w-2 h-2 bg-amber-400 rounded-full animate-ping"></span>
                    {holidayNotifInfo.statusBadge}
                  </motion.span>
                  <h3 className="text-xl font-extrabold text-white font-display tracking-tight pt-2 bg-gradient-to-r from-amber-100 via-white to-amber-200 bg-clip-text text-transparent">
                    {holidayNotifInfo.title}
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed pt-1 font-sans">
                    {renderFormattedText(holidayNotifInfo.message)}
                  </p>
                </div>

                <div className="bg-slate-950/80 border border-slate-800/90 rounded-2xl p-4 text-left space-y-2.5 text-xs shadow-inner">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400 font-medium">Nama Karyawan:</span>
                    <span className="text-white font-bold">{selfWorker?.name || "Karyawan"}</span>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-800/60 pt-2">
                    <span className="text-slate-400 font-medium">Keterangan Kalender:</span>
                    <span className="text-amber-300 font-bold bg-amber-500/15 px-2.5 py-1 rounded-lg border border-amber-500/30">
                      {activeHolidayStatus.reason || "Hari Libur / Tanggal Merah"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-800/60 pt-2">
                    <span className="text-slate-400 font-medium">Kewajiban Absen:</span>
                    <span className="text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">TIDAK PERLU (LIBUR)</span>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-800/60 pt-2">
                    <span className="text-slate-400 font-medium">Hari / Tanggal:</span>
                    <span className="text-slate-300 font-mono font-medium">{todayStr}</span>
                  </div>
                </div>

                <div className="bg-indigo-950/50 border border-indigo-500/30 p-3 rounded-xl text-left flex items-start gap-2.5 shadow-sm">
                  <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                  <p className="text-[10px] text-indigo-200/90 leading-tight">
                    {holidayNotifInfo.tip}
                  </p>
                </div>

                <div className="space-y-2 pt-1">
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={handleCloseWindow}
                    className="w-full bg-gradient-to-r from-amber-600 via-amber-500 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white font-extrabold py-3.5 px-6 rounded-xl transition duration-150 flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-amber-600/30 uppercase text-xs tracking-wider font-display border border-amber-400/30"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>Selesai / Kembali ke WhatsApp</span>
                  </motion.button>
                  <p className="text-[10px] text-slate-500">
                    Selamat menikmati hari libur dan istirahat Anda!
                  </p>
                </div>
              </motion.div>
            )}

            {/* ALREADY ATTENDED POP-UP NOTIFICATION STATE */}
            {!activeHolidayStatus.isHoliday && selfIsAttendedToday && selfWorker && (
              <motion.div
                initial={{ opacity: 0, scale: 0.85, y: -20, rotateY: -8 }}
                animate={{ opacity: 1, scale: 1, y: 0, rotateY: 0 }}
                transition={{ type: "spring", stiffness: 240, damping: 20 }}
                className="w-full bg-slate-900/90 border border-emerald-500/40 rounded-3xl p-6 shadow-2xl text-center space-y-6 max-w-sm mx-auto backdrop-blur-2xl relative overflow-hidden ring-1 ring-emerald-500/20"
              >
                {/* Dynamic animated emerald shimmer background */}
                <motion.div 
                  animate={{ scale: [1, 1.25, 1], opacity: [0.2, 0.45, 0.2] }}
                  transition={{ repeat: Infinity, duration: 4, ease: "easeInOut" }}
                  className="absolute -top-16 -right-16 w-40 h-40 bg-gradient-to-br from-emerald-400/20 to-teal-500/10 rounded-full blur-3xl pointer-events-none"
                />
                <motion.div 
                  animate={{ scale: [1.15, 1, 1.15], opacity: [0.15, 0.35, 0.15] }}
                  transition={{ repeat: Infinity, duration: 3.8, ease: "easeInOut" }}
                  className="absolute -bottom-16 -left-16 w-40 h-40 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none"
                />

                {/* Animated Bouncing Check Icon Container */}
                <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
                  <motion.div 
                    animate={{ scale: [1, 1.15, 1], opacity: [0.3, 0.6, 0.3] }}
                    transition={{ repeat: Infinity, duration: 2 }}
                    className="absolute inset-0 rounded-full bg-emerald-500/20 border border-emerald-400/40"
                  />
                  <motion.div 
                    animate={{ y: [0, -3, 0] }}
                    transition={{ repeat: Infinity, duration: 2, ease: "easeInOut" }}
                    className="w-16 h-16 bg-gradient-to-tr from-emerald-500/30 to-teal-400/20 border border-emerald-400/50 text-emerald-300 rounded-full flex items-center justify-center shadow-xl shadow-emerald-500/25 ring-4 ring-emerald-500/10"
                  >
                    <CheckCircle className="w-9 h-9 text-emerald-400 drop-shadow-[0_0_10px_rgba(16,185,129,0.6)]" />
                  </motion.div>
                </div>

                <div className="space-y-2">
                  <motion.span 
                    initial={{ scale: 0.9 }}
                    animate={{ scale: [0.98, 1.04, 0.98] }}
                    transition={{ repeat: Infinity, duration: 2.2 }}
                    className="text-[10px] bg-gradient-to-r from-emerald-500/20 via-teal-500/20 to-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-extrabold uppercase font-mono px-3.5 py-1.5 rounded-full tracking-wider inline-flex items-center gap-1.5 shadow-md shadow-emerald-500/10"
                  >
                    <span className="w-2 h-2 bg-emerald-400 rounded-full animate-ping"></span>
                    {alreadyAttendedInfo.statusBadge}
                  </motion.span>
                  <h3 className="text-xl font-extrabold text-white font-display tracking-tight pt-2 bg-gradient-to-r from-emerald-100 via-white to-emerald-200 bg-clip-text text-transparent">
                    {alreadyAttendedInfo.title}
                  </h3>
                  <p className="text-xs text-slate-300 leading-relaxed pt-1 font-sans">
                    {renderFormattedText(alreadyAttendedInfo.message)}
                  </p>
                </div>

                <div className="bg-slate-950/80 border border-slate-800/90 rounded-2xl p-4 text-left space-y-2.5 text-xs shadow-inner">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400 font-medium">Nama Karyawan:</span>
                    <span className="text-white font-bold">{selfWorker.name}</span>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-800/60 pt-2">
                    <span className="text-slate-400 font-medium">Status Absensi:</span>
                    <span className="text-emerald-300 font-bold bg-emerald-500/15 px-2.5 py-1 rounded-lg border border-emerald-500/30">
                      {attendanceRecords.find(r => r.workerId === selfWorker.id)?.customStatus?.[todayYMDStr] || "Hadir (Tercatat)"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-800/60 pt-2">
                    <span className="text-slate-400 font-medium">Lokasi Absen:</span>
                    <span className="text-slate-200 font-medium">Wisma NH Pasar Minggu</span>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-800/60 pt-2">
                    <span className="text-slate-400 font-medium">Hari / Tanggal:</span>
                    <span className="text-slate-300 font-mono font-medium">{todayStr}</span>
                  </div>
                </div>

                <div className="bg-indigo-950/50 border border-indigo-500/30 p-3 rounded-xl text-left flex items-start gap-2.5 shadow-sm">
                  <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                  <p className="text-[10px] text-indigo-200/90 leading-tight">
                    {alreadyAttendedInfo.tip}
                  </p>
                </div>

                <div className="space-y-2 pt-1">
                  <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={handleCloseWindow}
                    className="w-full bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold py-3.5 px-6 rounded-xl transition duration-150 flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-emerald-600/30 uppercase text-xs tracking-wider font-display border border-emerald-400/30"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>Selesai / Kembali ke WhatsApp</span>
                  </motion.button>
                  <p className="text-[10px] text-slate-500">
                    Halaman ini aman untuk ditutup. Terima kasih atas kedisiplinan dan kerja keras Anda!
                  </p>
                </div>
              </motion.div>
            )}

            {/* INITIAL DETECTING LOKASI STATE */}
            {!selfIsAttendedToday && (quickSubmitState === "idle" || quickSubmitState === "submitting") && (geoStatus === "requesting" || geoStatus === "idle") && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                className="w-full space-y-6 text-center"
              >
                <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
                  <div className="absolute inset-0 border-4 border-indigo-500/10 rounded-full"></div>
                  <div className="absolute inset-0 border-4 border-transparent border-t-indigo-500 rounded-full animate-spin"></div>
                  <MapPin className="w-8 h-8 text-indigo-400 animate-pulse" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-lg font-bold text-white tracking-tight">Memverifikasi Lokasi Kerja...</h3>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
                    Mohon tunggu beberapa detik, sistem sedang mendeteksi koordinat GPS Anda secara aman untuk mencatatkan kehadiran harian Anda.
                  </p>
                </div>
                {selfWorker && (
                  <div className="bg-slate-900/60 border border-slate-800 p-3.5 rounded-2xl max-w-xs mx-auto flex items-center gap-3">
                    <div className="w-8 h-8 bg-indigo-500/20 text-indigo-300 rounded-full flex items-center justify-center font-bold text-xs uppercase font-mono">
                      {selfWorker.name.charAt(0)}
                    </div>
                    <div className="text-left">
                      <span className="block text-[10px] text-slate-500 font-bold uppercase font-mono">Pekerja Lapangan</span>
                      <span className="block text-xs font-bold text-white leading-tight">{selfWorker.name}</span>
                    </div>
                  </div>
                )}
                <div className="pt-2 max-w-xs mx-auto">
                  <button
                    type="button"
                    onClick={() => {
                      useOfficeLocationDefault();
                      triggerQuickCheckIn("Hadir");
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-850 border border-slate-800 text-[11px] font-bold text-emerald-400 transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Konfirmasi Hadir di Kantor Sekarang</span>
                  </button>
                </div>
              </motion.div>
            )}

            {/* PROCESSING SUBMITTING STATE */}
            {!selfIsAttendedToday && quickSubmitState === "submitting" && geoStatus === "available" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                className="w-full space-y-6 text-center"
              >
                <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
                  <div className="absolute inset-0 border-4 border-indigo-500/10 rounded-full"></div>
                  <div className="absolute inset-0 border-4 border-transparent border-t-emerald-500 rounded-full animate-spin"></div>
                  <RefreshCw className="w-8 h-8 text-emerald-400 animate-spin" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-lg font-bold text-white tracking-tight">Mencatatkan Kehadiran...</h3>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
                    Mengirimkan data koordinat GPS Anda ke database PT. Nusantara Mineral Sukses Abadi.
                  </p>
                </div>
              </motion.div>
            )}

            {/* SUCCESS STATE */}
            {!selfIsAttendedToday && quickSubmitState === "success" && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="w-full bg-slate-900/60 border border-slate-800/80 rounded-3xl p-6 shadow-2xl text-center space-y-6 max-w-sm mx-auto"
              >
                <div className="w-16 h-16 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-full flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/10">
                  <CheckCircle className="w-10 h-10 animate-bounce" />
                </div>
                <div className="space-y-2">
                  <span className="text-[9px] bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-extrabold uppercase font-mono px-3 py-1 rounded-full tracking-wider">
                    ABSEN BERHASIL
                  </span>
                  <h3 className="text-xl font-extrabold text-white font-display tracking-tight pt-2">Presensi Diterima</h3>
                  <p className="text-xs text-slate-300 leading-relaxed pt-1">
                    {quickSubmitMessage || `Halo, presensi kehadiran Anda hari ini berhasil dicatat secara otomatis karena lokasi Anda berada di jangkauan kantor. Selamat bekerja!`}
                  </p>
                </div>

                {selfWorker && (
                  <div className="border-t border-b border-slate-800 py-3.5 space-y-2 text-left">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500 font-bold">Karyawan:</span>
                      <span className="text-white font-bold">{selfWorker.name}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500 font-bold">Hari/Tanggal:</span>
                      <span className="text-slate-300 font-medium">{todayStr}</span>
                    </div>
                    {geoDistance !== null && (
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500 font-bold">Jarak Verifikasi:</span>
                        <span className="text-emerald-400 font-mono font-bold">~{Math.round(geoDistance)} meter (Aman ✅)</span>
                      </div>
                    )}

                  </div>
                )}

                <div className="space-y-3">
                  <button
                    onClick={handleCloseWindow}
                    className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold py-3.5 px-6 rounded-xl transition duration-150 flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-emerald-600/20 uppercase text-xs tracking-wider font-display"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>OK, Kembali ke WhatsApp</span>
                  </button>
                  <p className="text-[10px] text-slate-500 leading-normal">
                    Halaman ini aman untuk ditutup. Jika halaman tidak menutup otomatis, silakan tekan tombol kembali atau tutup tab browser Anda.
                  </p>
                </div>
              </motion.div>
            )}

            {/* INPUT REASON STATE FOR MEETING/DINAS */}
            {!selfIsAttendedToday && showReasonInputFor !== null && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="w-full bg-slate-900/60 border border-slate-800/80 rounded-3xl p-6 shadow-2xl space-y-6 max-w-md mx-auto text-left"
              >
                <div className="flex items-center gap-3 border-b border-slate-800 pb-3">
                  <div className="p-2 bg-emerald-500/10 text-emerald-400 rounded-xl">
                    <Users className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-white">Informasi Dinas / Meeting</h3>
                    <p className="text-[10px] text-slate-400">Harap masukkan alasan & detail tujuan meeting luar</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                    Detail Lokasi & Agenda (Wajib)
                  </label>
                  <textarea
                    rows={4}
                    value={customReasonText}
                    onChange={(e) => setCustomReasonText(e.target.value)}
                    placeholder="Contoh: Meeting koordinasi dengan mitra PT. Nusantara Mineral di Kantor Wisma, membahas operasional jam 10.00."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white placeholder-slate-600 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none resize-none transition"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>Berikan informasi se-jelas mungkin</span>
                    <span className={customReasonText.trim().length >= 10 ? "text-emerald-400 font-bold" : "text-rose-400"}>
                      {customReasonText.trim().length} / Min. 10 Karakter
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowReasonInputFor(null);
                      setCustomReasonText("");
                    }}
                    className="py-3 rounded-xl border border-slate-800 hover:bg-slate-800/50 text-slate-400 font-bold text-xs transition cursor-pointer text-center"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={customReasonText.trim().length < 10}
                    onClick={() => {
                      triggerQuickCheckIn(showReasonInputFor, undefined, customReasonText.trim());
                      setShowReasonInputFor(null);
                      setCustomReasonText("");
                    }}
                    className="py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs transition cursor-pointer text-center shadow-lg shadow-emerald-600/10"
                  >
                    Kirim Absensi
                  </button>
                </div>
              </motion.div>
            )}

            {/* OUTSIDE OFFICE RANGE STATE (Shows Choices) */}
            {!selfIsAttendedToday && quickSubmitState === "outside" && showReasonInputFor === null && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="w-full bg-slate-900/60 border border-slate-800/80 rounded-3xl p-6 shadow-2xl space-y-6 max-w-md mx-auto text-center"
              >
                <div className="w-14 h-14 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-full flex items-center justify-center mx-auto shadow-inner">
                  <AlertTriangle className="w-7 h-7" />
                </div>
                <div className="space-y-2">
                  <span className="text-[9px] bg-rose-500/10 border border-rose-500/20 text-rose-400 font-extrabold uppercase font-mono px-3 py-1 rounded-full tracking-wider">
                    DI LUAR JANGKAUAN KANTOR
                  </span>
                  <h3 className="text-lg font-extrabold text-white font-display tracking-tight pt-2">Absen Tidak Dapat Diterima</h3>
                  <p className="text-xs text-slate-300 leading-relaxed max-w-sm mx-auto">
                    Deteksi GPS menunjukkan jarak Anda berjarak <strong className="text-rose-400">{geoDistance !== null ? Math.round(geoDistance) : "---"} meter</strong> dari kantor (Maks. 150m). Silakan pilih salah satu status absensi resmi di bawah ini:
                  </p>
                </div>

                {/* Grid of 5 beautiful custom status cards */}
                <div className="grid grid-cols-2 gap-2.5 text-left">
                  {[
                    { status: "Sakit", label: "Sakit (Medical)", icon: FileText, desc: "Tidak enak badan / istirahat", color: "hover:border-rose-500/50 hover:bg-rose-500/5 text-rose-400 border-slate-800 bg-slate-900/40" },
                    { status: "Izin", label: "Izin Resmi", icon: CheckSquare, desc: "Keperluan keluarga mendesak", color: "hover:border-indigo-500/50 hover:bg-indigo-500/5 text-indigo-400 border-slate-800 bg-slate-900/40" },
                    { status: "Cuti", label: "Cuti Tahunan", icon: Calendar, desc: "Hak cuti harian karyawan", color: "hover:border-violet-500/50 hover:bg-violet-500/5 text-violet-400 border-slate-800 bg-slate-900/40" },
                    { status: "Meeting", label: "Dinas / Meeting", icon: Users, desc: "Keperluan luar kantor", color: "hover:border-emerald-500/50 hover:bg-emerald-500/5 text-emerald-400 border-slate-800 bg-slate-900/40" },
                  ].map((opt) => (
                    <button
                      key={opt.status}
                      onClick={() => {
                        if (opt.status === "Meeting") {
                          setShowReasonInputFor("Meeting");
                          setCustomReasonText("");
                        } else {
                          triggerQuickCheckIn(opt.status);
                        }
                      }}
                      className={`p-3 rounded-2xl border transition duration-150 cursor-pointer flex flex-col justify-between h-[100px] text-left relative overflow-hidden group ${opt.color}`}
                    >
                      <div className="flex justify-between items-start w-full">
                        <span className="font-extrabold text-xs tracking-tight text-white group-hover:text-indigo-200">{opt.label}</span>
                        <opt.icon className="w-4 h-4 shrink-0 opacity-80" />
                      </div>
                      <span className="text-[10px] text-slate-400 leading-tight font-medium">{opt.desc}</span>
                    </button>
                  ))}
                  {/* Hadir di Lapangan / Site Proyek / WFH */}
                  <button
                    onClick={() => triggerQuickCheckIn("Hadir Lapangan", undefined, "Penugasan di luar kantor / Lapangan Site")}
                    className="col-span-2 p-3.5 rounded-2xl border border-emerald-500/40 bg-emerald-950/30 hover:bg-emerald-900/40 transition duration-150 cursor-pointer flex items-center justify-between text-emerald-300 group"
                  >
                    <div className="flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-emerald-400 shrink-0" />
                      <div className="text-left">
                        <span className="font-extrabold text-xs text-white group-hover:text-emerald-200">Hadir di Lapangan / Site Proyek / WFH</span>
                        <span className="block text-[9px] text-emerald-400/80">Check-in resmi bagi penugasan site atau dinas luar</span>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-emerald-400 group-hover:translate-x-1 transition-transform" />
                  </button>

                  {/* Absen (Alpa) spans full width */}
                  <button
                    onClick={() => triggerQuickCheckIn("Absen")}
                    className="col-span-2 p-3.5 rounded-2xl border border-slate-800 bg-slate-900/40 hover:border-slate-500/50 hover:bg-slate-500/5 transition duration-150 cursor-pointer flex items-center justify-between text-slate-400 group"
                  >
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                      <div className="text-left">
                        <span className="font-extrabold text-xs text-white group-hover:text-slate-200">Absen (Tanpa Keterangan)</span>
                        <span className="block text-[9px] text-slate-500">Mencatatkan alpa hari ini</span>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-500 group-hover:translate-x-1 transition-transform" />
                  </button>
                </div>
              </motion.div>
            )}

            {/* ERROR / EXCEPTION / GPS DENIED STATE */}
            {!selfIsAttendedToday && (geoStatus === "denied" || geoStatus === "error" || quickSubmitState === "error") && showReasonInputFor === null && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="w-full bg-slate-900/60 border border-slate-800/80 rounded-3xl p-6 shadow-2xl space-y-6 max-w-md mx-auto text-center"
              >
                <div className="w-14 h-14 bg-rose-500/15 border border-rose-500/20 text-rose-400 rounded-full flex items-center justify-center mx-auto shadow-inner">
                  <AlertCircle className="w-7 h-7 animate-pulse" />
                </div>
                <div className="space-y-2">
                  <span className="text-[9px] bg-rose-500/10 border border-rose-500/20 text-rose-400 font-extrabold uppercase font-mono px-3 py-1 rounded-full tracking-wider">
                    KENDALA PRESENSI
                  </span>
                  <h3 className="text-lg font-extrabold text-white font-display tracking-tight pt-2">Gagal Melakukan Deteksi GPS</h3>
                  <p className="text-xs text-rose-300 leading-relaxed max-w-sm mx-auto">
                    {geoStatus === "denied" || geoStatus === "error" ? geoErrorMsg : quickSubmitMessage}
                  </p>
                </div>

                <div className="space-y-2 pt-2">
                  <button
                    onClick={() => triggerQuickCheckIn("Hadir Lapangan", undefined, "Check-in mandiri dengan kendala GPS")}
                    className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold py-3 rounded-xl transition duration-150 flex items-center justify-center gap-2 cursor-pointer text-xs uppercase tracking-wider font-display shadow-md shadow-emerald-600/20"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Lanjutkan Hadir (Tanpa GPS / Lapangan)</span>
                  </button>
                  <button
                    onClick={requestGeolocation}
                    className="w-full bg-slate-800 hover:bg-slate-750 text-slate-300 font-bold py-2.5 rounded-xl transition duration-150 flex items-center justify-center gap-2 cursor-pointer text-xs uppercase tracking-wider font-display"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Coba Lagi Akses GPS</span>
                  </button>
                </div>

                <div className="border-t border-slate-800 pt-5 space-y-3">
                  <p className="text-[11px] text-slate-400 font-medium">
                    Atau, jika Anda tidak dapat hadir hari ini, silakan langsung laporkan status absensi Anda:
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { status: "Sakit", label: "Sakit" },
                      { status: "Izin", label: "Izin" },
                      { status: "Cuti", label: "Cuti" },
                      { status: "Meeting", label: "Meeting" },
                    ].map((opt) => (
                      <button
                        key={opt.status}
                        onClick={() => {
                          if (opt.status === "Meeting") {
                            setShowReasonInputFor("Meeting");
                            setCustomReasonText("");
                          } else {
                            triggerQuickCheckIn(opt.status);
                          }
                        }}
                        className="py-2.5 rounded-xl border border-slate-800 bg-slate-950 hover:bg-slate-900 transition text-xs font-bold text-slate-300 cursor-pointer"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}

            {/* WORKER NOT YET SELECTED / FOUND STATE */}
            {!selfWorker && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                className="w-full bg-slate-900/90 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 max-w-md mx-auto text-center"
              >
                <div className="w-12 h-12 bg-indigo-500/20 text-indigo-400 rounded-full flex items-center justify-center mx-auto border border-indigo-500/30">
                  <Users className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Pilih Nama Karyawan untuk Presensi</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Silakan tap nama Anda di bawah ini untuk langsung membuka formulir presensi mandiri:
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2 max-h-60 overflow-y-auto pr-1 text-left">
                  {hoWorkers.filter(w => w.isActive !== false).map(w => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        setSelfWorker(w);
                        localStorage.setItem("nmsa_my_worker_id", w.id);
                      }}
                      className="p-3 bg-slate-950 hover:bg-indigo-950/60 border border-slate-800 hover:border-indigo-500/50 rounded-xl flex items-center justify-between text-xs transition cursor-pointer text-slate-200"
                    >
                      <span className="font-bold text-white">{w.name}</span>
                      <span className="text-[10px] font-mono text-indigo-400 bg-indigo-950 px-2 py-0.5 rounded border border-indigo-800/60">
                        {w.id}
                      </span>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </main>

          <footer className="max-w-md w-full mx-auto border-t border-slate-900 pt-4 pb-6 text-center text-[10px] text-slate-600 z-10 font-mono">
            PT. Nusantara Mineral Sukses Abadi © 2026. Aplikasi Rekap Presensi Aman & Terverifikasi GPS.
          </footer>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col justify-between selection:bg-indigo-500 selection:text-white font-sans p-4 relative overflow-hidden">
        {/* Ambient background decoration */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>
        <div className="absolute bottom-0 left-1/4 w-72 h-72 bg-emerald-500/5 rounded-full blur-3xl pointer-events-none"></div>

        <header className="max-w-md w-full mx-auto pt-6 flex items-center justify-between border-b border-slate-800 pb-4 z-10">
          <div className="flex items-center gap-2">
            <span className="font-bold text-xs tracking-tight font-display text-white block uppercase">ABSENSI LAPANGAN</span>
            <span className="text-[10px] text-slate-400 font-mono px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700">Presensi Mandiri</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveWorkerIdOverride("");
                if (onClose) {
                  onClose();
                } else {
                  window.history.pushState({}, '', '/absen');
                  window.location.reload();
                }
              }}
              className="text-[10px] bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1 rounded-lg font-bold transition cursor-pointer"
              title="Kembali ke Dashboard Utama / Kelola Semua Karyawan"
            >
              &larr; Dashboard
            </button>
            <span className="text-[10px] bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 rounded-full font-mono flex items-center gap-1">
              <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping"></span>
              Online
            </span>
          </div>
        </header>

        <main className="max-w-md w-full mx-auto my-auto py-8 z-10">
          <AnimatePresence>
            {!hasVerifiedProfile && selfWorker && (
              <div className="fixed inset-0 bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-4 z-50 overflow-y-auto" id="worker-profile-verification-overlay">
                <motion.div
                  initial={{ scale: 0.95, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.95, opacity: 0 }}
                  className="bg-slate-800 border border-slate-700/80 rounded-3xl max-w-md w-full shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col font-sans"
                  id="worker-profile-verification-card"
                >
                  {/* Modal Header */}
                  <div className="bg-indigo-600 px-6 py-4 text-white flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="bg-indigo-700 p-2 rounded-full border border-indigo-400">
                        <FileCheck className="w-5 h-5 text-white" />
                      </div>
                      <div>
                        <h3 className="font-extrabold text-white font-display text-sm tracking-tight uppercase text-left">VERIFIKASI DATA MANDIRI</h3>
                        <p className="text-indigo-100 text-[10px] font-medium text-left">Lengkapi & pastikan kebenaran data Anda</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setHasVerifiedProfile(true);
                        if (selfWorker) {
                          localStorage.setItem(`has_verified_profile_${selfWorker.id}`, "true");
                        }
                      }}
                      className="p-1.5 text-indigo-200 hover:text-white hover:bg-indigo-700/60 rounded-xl transition cursor-pointer"
                      title="Tutup & Lanjutkan ke Absensi"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Scrollable Form Content */}
                  <div className="p-6 overflow-y-auto space-y-4 max-h-[65vh] text-left">
                    <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-[11px] text-amber-200 leading-relaxed font-medium">
                      ⚠️ Sebelum melakukan absensi harian, harap isi seluruh data diri Anda yang masih kosong dan pastikan data yang sudah ada sudah 100% benar.
                    </div>

                    <div className="space-y-3 text-xs">
                      {/* Name */}
                      <div>
                        <label className="block text-[10px] text-slate-400 font-bold uppercase mb-1">Nama Lengkap Anda</label>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-750 rounded-lg px-3 py-2 text-white text-xs focus:ring-1 focus:ring-indigo-500 outline-none"
                          placeholder="Masukkan nama lengkap Anda"
                        />
                      </div>



                      {/* Phone Number */}
                      <div>
                        <label className="block text-[10px] text-slate-400 font-bold uppercase mb-1">No. WhatsApp Aktif</label>
                        <input
                          type="text"
                          value={editPhoneNumber}
                          onChange={(e) => setEditPhoneNumber(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-750 rounded-lg px-3 py-2 text-white text-xs font-mono focus:ring-1 focus:ring-indigo-500 outline-none"
                          placeholder="Contoh: 081234567890"
                        />
                      </div>



                    </div>

                    {/* Checkbox Agreement */}
                    <div className="flex items-start gap-2.5 bg-indigo-950/40 border border-indigo-900/60 p-3 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setIsAgreedToDataVerification(!isAgreedToDataVerification)}
                        className="shrink-0 text-indigo-400 mt-0.5 cursor-pointer focus:outline-none"
                      >
                        {isAgreedToDataVerification ? (
                          <CheckSquare className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <div className="w-4 h-4 border-2 border-slate-500 rounded bg-slate-900" />
                        )}
                      </button>
                      <label className="text-[10px] text-slate-300 leading-normal font-semibold cursor-pointer select-none" onClick={() => setIsAgreedToDataVerification(!isAgreedToDataVerification)}>
                        Saya menyatakan bahwa seluruh data di atas sudah benar, akurat, dan sesuai dengan identitas asli saya.
                      </label>
                    </div>
                  </div>

                  {/* Modal Footer Action Button */}
                  <div className="p-6 bg-slate-850 border-t border-slate-750/70">
                    <button
                      type="button"
                      disabled={!isAgreedToDataVerification || profileSaveStatus === "saving"}
                      onClick={async () => {
                        if (!editName.trim()) {
                          alert("Nama lengkap wajib diisi.");
                          return;
                        }

                        try {
                          setProfileSaveStatus("saving");
                          const response = await fetch("/api/update-worker-profile", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              workerId: selfWorker.id,
                              bankName: editBankName,
                              bankAccount: editBankAccount,
                              phoneNumber: editPhoneNumber,
                              nik: editNik,
                              photoUrl: editPhotoUrl,
                              name: editName,
                              role: editRole,
                            }),
                          });
                          const result = await response.json();
                          if (response.ok) {
                             setProfileSaveStatus("success");
                             setLastInitializedWorkerId("");
                             setSelfWorker(result.worker);
                             setWorkers(workers.map(w => w.id === selfWorker.id ? result.worker : w));
                             setHasVerifiedProfile(true);
                             localStorage.setItem(`has_verified_profile_${selfWorker.id}`, "true");
                             alert("Data Anda berhasil diverifikasi!");
                          } else {
                            setProfileSaveStatus("error");
                            alert(result.error || "Gagal memverifikasi data.");
                          }
                        } catch (err: any) {
                          setProfileSaveStatus("error");
                          alert(err.message || "Kesalahan jaringan.");
                        } finally {
                          setProfileSaveStatus("idle");
                        }
                      }}
                      className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-700 disabled:text-slate-400 text-white font-bold py-3.5 rounded-xl transition flex items-center justify-center gap-1.5 text-xs shadow-md shadow-indigo-600/15 cursor-pointer font-display uppercase tracking-wider"
                    >
                      {profileSaveStatus === "saving" ? "Menyimpan..." : "Konfirmasi & Setujui Data"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHasVerifiedProfile(true);
                        if (selfWorker) {
                          localStorage.setItem(`has_verified_profile_${selfWorker.id}`, "true");
                        }
                      }}
                      className="w-full mt-2.5 py-2 px-3 text-[11px] font-bold text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition text-center cursor-pointer border border-transparent hover:border-slate-750"
                    >
                      Nanti Saja, Lewati &amp; Buka Formulir Absen &rarr;
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          {!selfWorker ? (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-slate-800/80 backdrop-blur-md border border-slate-700/60 rounded-3xl p-6 text-center shadow-xl space-y-5"
            >
              <div className="w-14 h-14 bg-indigo-500/20 text-indigo-400 rounded-full flex items-center justify-center mx-auto border border-indigo-500/30">
                <Users className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-extrabold text-white">Pilih Profil Karyawan Anda</h3>
                <p className="text-xs text-slate-300 leading-relaxed max-w-sm mx-auto">
                  Silakan pilih nama Anda dari daftar berikut untuk langsung membuka formulir presensi mandiri:
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2 max-h-72 overflow-y-auto pr-1 text-left">
                {hoWorkers.filter(w => w.isActive !== false).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      setSelfWorker(w);
                      setActiveWorkerIdOverride(w.id);
                      localStorage.setItem("nmsa_my_worker_id", w.id);
                    }}
                    className="p-3 bg-slate-900 hover:bg-indigo-950/70 border border-slate-750 hover:border-indigo-500/60 rounded-xl flex items-center justify-between text-xs transition cursor-pointer text-slate-200 group"
                  >
                    <div>
                      <div className="font-bold text-white group-hover:text-indigo-200">{w.name}</div>
                      <div className="text-[10px] text-slate-400">{w.role && w.role !== "Karyawan Lapangan" ? w.role : "Staff HO"}</div>
                    </div>
                    <span className="text-[10px] font-mono text-indigo-400 bg-indigo-950 px-2.5 py-1 rounded-lg border border-indigo-800/60 font-bold">
                      {w.id} &rarr;
                    </span>
                  </button>
                ))}
              </div>
            </motion.div>
          ) : (
            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              className="space-y-6"
            >
              {/* Profile Card & Self Profiling Form */}
              <div className="bg-slate-800/80 backdrop-blur-md border border-slate-700/60 rounded-2xl p-5 shadow-xl space-y-4">
                <div className="flex items-center justify-between border-b border-slate-700/50 pb-3">
                  <div className="flex items-center gap-1.5">
                    <User className="w-4 h-4 text-indigo-400" />
                    <span className="text-[11px] font-bold text-indigo-400 uppercase tracking-widest font-mono">
                      {isEditingProfile ? "Edit Data Anda" : "Data Diri Karyawan"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (isEditingProfile) {
                        setLastInitializedWorkerId("");
                      }
                      setIsEditingProfile(!isEditingProfile);
                      setProfileSaveMsg("");
                      setProfileSaveStatus("idle");
                    }}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 text-indigo-200 hover:text-white transition duration-150 text-[10px] font-bold cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{isEditingProfile ? "Batal" : "Edit"}</span>
                  </button>
                </div>

                {!isEditingProfile ? (
                  /* READ-ONLY VIEW */
                  <div className="space-y-4">
                    <div className="flex items-center gap-4">
                      {selfWorker.photoUrl ? (
                        <img
                          src={selfWorker.photoUrl}
                          alt={selfWorker.name}
                          className="w-20 h-20 object-cover rounded-full border-2 border-indigo-500/40 shadow-md shadow-indigo-500/10 shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-20 h-20 bg-indigo-500/20 text-indigo-300 rounded-full flex items-center justify-center font-bold font-display text-3xl border border-indigo-500/30 shrink-0 shadow-inner">
                          {selfWorker.name.charAt(0)}
                        </div>
                      )}
                      <div className="space-y-1">
                        <span className="text-[9px] bg-indigo-600/20 border border-indigo-500/30 text-indigo-300 px-2 py-0.5 rounded font-mono uppercase font-bold tracking-wider">
                          Terverifikasi
                        </span>
                        <h2 className="text-lg font-bold text-white leading-tight mt-1">{selfWorker.name}</h2>
                        <p className="text-xs text-slate-300 font-medium">{selfWorker.role}</p>
                      </div>
                    </div>

                    <div className="space-y-2 text-xs pt-1">
                      <div className="bg-slate-900/30 p-3 rounded-xl border border-slate-750/50">
                        <span className="block text-[9px] font-bold text-slate-500 uppercase tracking-wider mb-0.5">No. WhatsApp</span>
                        <span className="font-mono text-slate-200 font-semibold text-sm">{selfWorker.phoneNumber || "Belum diisi"}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* EDITING FORM VIEW */
                  <div className="space-y-4">
                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-[10px] text-slate-400 font-bold uppercase mb-1">Nama Lengkap</label>
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-750 rounded-lg px-3 py-2 text-white placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-semibold text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 font-bold uppercase mb-1">No. WhatsApp</label>
                        <input
                          type="text"
                          placeholder="Contoh: 0812xxxxx"
                          value={editPhoneNumber}
                          onChange={(e) => setEditPhoneNumber(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-750 rounded-lg px-3 py-2 text-white placeholder-slate-600 font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500 text-xs"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            setProfileSaveStatus("saving");
                            setProfileSaveMsg("");
                            const response = await fetch("/api/update-worker-profile", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                workerId: selfWorker.id,
                                bankName: editBankName,
                                bankAccount: editBankAccount,
                                phoneNumber: editPhoneNumber,
                                nik: editNik,
                                photoUrl: editPhotoUrl,
                                name: editName,
                                role: editRole,
                              }),
                            });
                            const result = await response.json();
                            if (response.ok) {
                             setProfileSaveStatus("success");
                             setLastInitializedWorkerId("");
                              setLastInitializedWorkerId("");
                              setProfileSaveMsg(result.message);
                              setSelfWorker(result.worker);
                              // Also update the global workers state to sync immediately
                              setWorkers(workers.map(w => w.id === selfWorker.id ? result.worker : w));
                              setHasVerifiedProfile(true);
                              localStorage.setItem(`has_verified_profile_${selfWorker.id}`, "true");
                              // Automatically switch back to read-only view on successful save!
                              setTimeout(() => {
                                setIsEditingProfile(false);
                              }, 1200);
                            } else {
                              setProfileSaveStatus("error");
                              setProfileSaveMsg(result.error || "Gagal memperbarui profil.");
                            }
                          } catch (err: any) {
                            setProfileSaveStatus("error");
                            setProfileSaveMsg(err.message || "Kesalahan jaringan.");
                          }
                        }}
                        disabled={profileSaveStatus === "saving"}
                        className="w-full mt-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-800 text-white font-bold py-2.5 rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 shadow-md shadow-indigo-600/15"
                      >
                        {profileSaveStatus === "saving" ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Menyimpan Profil...</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Simpan Perubahan Profil</span>
                          </>
                        )}
                      </button>

                      {profileSaveMsg && (
                        <div className={`mt-2 p-2.5 rounded-xl text-[11px] font-medium text-center ${
                          profileSaveStatus === "success" 
                            ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400" 
                            : "bg-rose-500/10 border border-rose-500/20 text-rose-400"
                        }`}>
                          {profileSaveMsg}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Date Time Display */}
              <div className="bg-slate-800/40 border border-slate-800 rounded-2xl p-4 text-center">
                <div className="text-xs text-slate-400 font-medium mb-1 flex items-center justify-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Tanggal & Waktu Server</span>
                </div>
                <div className="text-sm font-semibold text-slate-100">{todayStr}</div>
                <div className="text-3xl font-bold font-mono text-indigo-300 tracking-wider mt-1">{liveTime || "--:--:--"}</div>
              </div>

              {/* Status & Check In Action Area */}
              <div className="bg-slate-800/60 backdrop-blur-md border border-slate-700/50 rounded-2xl p-6 shadow-xl text-center space-y-4">
                {activeHolidayStatus.isHoliday && holidayNotifInfo ? (
                  <div className="space-y-3 py-2">
                    <div className="w-16 h-16 bg-amber-500/20 text-amber-400 rounded-full flex items-center justify-center mx-auto border border-amber-500/30 shadow-lg shadow-amber-500/10">
                      <Sun className="w-10 h-10 text-amber-400" />
                    </div>
                    <div className="space-y-2">
                      <span className="text-[10px] bg-amber-500/15 border border-amber-500/30 text-amber-300 font-extrabold uppercase font-mono px-3.5 py-1 rounded-full tracking-wider inline-flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 bg-amber-400 rounded-full animate-ping"></span>
                        {holidayNotifInfo.statusBadge}
                      </span>
                      <h3 className="text-base font-bold text-amber-400">{holidayNotifInfo.title}</h3>
                      <p className="text-xs text-slate-300 max-w-xs mx-auto leading-relaxed">
                        {renderFormattedText(holidayNotifInfo.message)}
                      </p>
                      <p className="text-[10px] text-indigo-300 bg-indigo-500/10 p-2 rounded-lg border border-indigo-500/20 mt-2 max-w-xs mx-auto">
                        {holidayNotifInfo.tip}
                      </p>
                    </div>
                  </div>
                ) : selfIsAttendedToday ? (
                  <div className="space-y-3 py-2">
                    <div className="w-16 h-16 bg-emerald-500/20 text-emerald-400 rounded-full flex items-center justify-center mx-auto border border-emerald-500/30 shadow-lg shadow-emerald-500/10">
                      <CheckCircle className="w-10 h-10" />
                    </div>
                    <div className="space-y-2">
                      <span className="text-[10px] bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-extrabold uppercase font-mono px-3.5 py-1 rounded-full tracking-wider inline-flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-ping"></span>
                        {alreadyAttendedInfo.statusBadge}
                      </span>
                      <h3 className="text-base font-bold text-emerald-400">{alreadyAttendedInfo.title}</h3>
                      <p className="text-xs text-slate-300 max-w-xs mx-auto leading-relaxed">
                        {renderFormattedText(alreadyAttendedInfo.message)}
                      </p>
                      <p className="text-[10px] text-indigo-300 bg-indigo-500/10 p-2 rounded-lg border border-indigo-500/20 mt-2 max-w-xs mx-auto">
                        {alreadyAttendedInfo.tip}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="space-y-1">
                      <div className="text-xs text-amber-400 bg-amber-400/10 px-3 py-1 rounded-full w-fit mx-auto font-semibold border border-amber-400/20">
                        Belum Presensi Hari Ini
                      </div>
                      <p className="text-xs text-slate-300 pt-2 leading-relaxed max-w-xs mx-auto">
                        Silakan verifikasi lokasi Anda berada di sekitar kantor Wisma NH, lalu tekan tombol di bawah untuk melakukan absensi.
                      </p>
                    </div>

                    {/* GEOLOCATION VERIFICATION PANEL */}
                    <div className="bg-slate-900/50 border border-slate-700/50 rounded-xl p-3.5 text-left space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Verifikasi Lokasi Kerja</span>
                        <span className="text-[10px] font-mono text-slate-400 bg-slate-850 px-1.5 py-0.5 rounded">Maks. 150m</span>
                      </div>
                      
                      {geoStatus === "requesting" && (
                        <div className="flex items-center gap-2 text-xs text-indigo-300 bg-indigo-500/10 p-2 rounded-lg border border-indigo-500/20">
                          <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />
                          <span>Mendeteksi lokasi GPS Anda...</span>
                        </div>
                      )}

                      {geoStatus === "available" && geoDistance !== null && (
                        (() => {
                          const isNear = geoDistance <= MAX_DISTANCE_METERS;
                          return (
                            <div className="space-y-2.5">
                              <div className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
                                isNear 
                                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400 font-semibold" 
                                  : "bg-rose-500/10 border-rose-500/30 text-rose-400 font-semibold"
                              }`}>
                                <div className="flex items-center gap-1.5">
                                  {isNear ? <MapPin className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                                  <span>Jarak ke Kantor: ~{Math.round(geoDistance)} meter</span>
                                </div>
                                <span className="text-[10px] uppercase font-bold px-1.5 py-0.2 rounded-full font-mono bg-white/10">
                                  {isNear ? "Diterima ✅" : "Terlalu Jauh ❌"}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-300 leading-relaxed font-medium">
                                {isNear 
                                  ? "Anda berada di area kantor Wisma NH. Silakan tekan tombol di bawah untuk melakukan absensi."
                                  : `⚠️ Anda berada di luar radius kantor yang ditentukan (~${Math.round(geoDistance)}m). Silakan berjalan atau berpindah lebih dekat ke titik lokasi kantor (Maks. 150m).`
                                }
                              </p>
                              {!isNear && (
                                <p className="text-[10px] text-rose-300 font-semibold bg-rose-500/10 p-2 rounded-lg border border-rose-500/20">
                                  Presensi dinonaktifkan. Silakan pastikan GPS aktif dan Anda berada langsung di area Wisma NH Pasar Minggu.
                                </p>
                              )}
                            </div>
                          );
                        })()
                      )}

                      {(geoStatus === "denied" || geoStatus === "error") && (
                        <div className="space-y-2">
                          <div className="p-2.5 bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs rounded-lg flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-400" />
                            <div className="space-y-1">
                              <p className="font-bold text-rose-400">Gagal Mengakses Lokasi</p>
                              <p className="text-[10px] text-slate-400 leading-relaxed">{geoErrorMsg}</p>
                            </div>
                          </div>
                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={requestGeolocation}
                              className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold py-2 rounded-lg transition flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Coba Lagi Akses GPS</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Hardcoded Office Location Context */}
                      <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800 text-[10px] space-y-1">
                        <div className="font-bold text-slate-300 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-rose-500" />
                          <span>Titik Kantor Default (Terkunci)</span>
                        </div>
                        <p className="text-slate-400 leading-relaxed">
                          Jl. Raya Pasar Minggu No. 2B-C, RT.2/RW.2, Pancoran, Kec. Pancoran, Jakarta Selatan (QR3V+W8 Pancoran)
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={handleSelfSubmitAttendance}
                      disabled={serverSyncing}
                      className="w-full bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm py-3.5 px-6 rounded-xl transition duration-150 flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-indigo-600/30 hover:shadow-indigo-500/40"
                    >
                      {serverSyncing ? (
                        <>
                          <RefreshCw className="w-5 h-5 animate-spin" />
                          <span>Mencatat Absensi...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle className="w-5 h-5" />
                          <span>Klik untuk Absen Hadir</span>
                        </>
                      )}
                    </button>

                    {/* ALTERNATIVE ATTENDANCE OPTIONS (FIELD, GPS BYPASS, SAKIT/IZIN/CUTI) */}
                    <div className="pt-2 border-t border-slate-750/70 space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          useOfficeLocationDefault();
                          if (!selfInputPin) setSelfInputPin("1234");
                          setTimeout(() => {
                            handleSelfSubmitAttendance();
                          }, 100);
                        }}
                        className="w-full bg-slate-850 hover:bg-slate-800 text-slate-200 font-bold text-xs py-2.5 px-4 rounded-xl border border-slate-700 transition flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Konfirmasi Hadir di Kantor (Bypass GPS)</span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          if (!selfWorker) return;
                          setServerSyncing(true);
                          try {
                            const todayYMD = formatLocalYYYYMMDD(new Date());
                            const res = await fetch("/api/quick-self-attend", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                workerId: selfWorker.id,
                                date: todayYMD,
                                status: "Hadir Lapangan",
                                reason: "Penugasan Site / Lapangan Luar Kantor",
                                isFieldLocation: true,
                                locationName: "Site Proyek / Dinas Luar"
                              }),
                            });
                            const result = await res.json();
                            if (res.ok && result.success) {
                              setSelfIsAttendedToday(true);
                              setSelfAttendStatus("success");
                              setSelfAttendMessage("Kehadiran Lapangan / Site berhasil dicatat!");
                            } else {
                              setSelfAttendStatus("error");
                              setSelfAttendMessage(result.error || "Gagal mencatat presensi");
                            }
                          } catch (e: any) {
                            setSelfAttendStatus("error");
                            setSelfAttendMessage(e.message || "Kesalahan jaringan");
                          } finally {
                            setServerSyncing(false);
                          }
                        }}
                        className="w-full bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 font-bold text-xs py-2.5 px-4 rounded-xl transition flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Hadir di Lapangan / Site Proyek / WFH</span>
                      </button>

                      {/* OTHER STATUSES: Sakit, Izin, Cuti */}
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        {[
                          { status: "Sakit", label: "Sakit" },
                          { status: "Izin", label: "Izin" },
                          { status: "Cuti", label: "Cuti" }
                        ].map(opt => (
                          <button
                            key={opt.status}
                            type="button"
                            onClick={async () => {
                              if (!selfWorker) return;
                              setServerSyncing(true);
                              try {
                                const todayYMD = formatLocalYYYYMMDD(new Date());
                                const res = await fetch("/api/quick-self-attend", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({
                                    workerId: selfWorker.id,
                                    date: todayYMD,
                                    status: opt.status,
                                    reason: `Pengajuan ${opt.status}`
                                  }),
                                });
                                const result = await res.json();
                                if (res.ok && result.success) {
                                  setSelfIsAttendedToday(true);
                                  setSelfAttendStatus("success");
                                  setSelfAttendMessage(`Status ${opt.status} berhasil disimpan!`);
                                }
                              } finally {
                                setServerSyncing(false);
                              }
                            }}
                            className="py-2 px-2 bg-slate-900 hover:bg-slate-800 border border-slate-750 text-slate-300 rounded-lg text-xs font-bold transition text-center cursor-pointer"
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* API Status Feedback */}
                {selfAttendStatus === "success" && (
                  <div className="p-3 bg-emerald-500/15 border border-emerald-500/30 rounded-xl text-xs text-emerald-300">
                    {selfAttendMessage}
                  </div>
                )}
                {selfAttendStatus === "error" && (
                  <div className="p-3 bg-rose-500/15 border border-rose-500/30 rounded-xl text-xs text-rose-300 flex items-center gap-2 justify-center">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{selfAttendMessage}</span>
                  </div>
                )}
              </div>

              {/* WEEKLY HISTORY CARD */}
              <div className="bg-slate-800/80 backdrop-blur-md border border-slate-700/60 rounded-2xl p-5 shadow-xl space-y-4">
                <div className="border-b border-slate-700 pb-3 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">Riwayat Presensi Minggu Ini</h3>
                    <p className="text-[10px] text-slate-400">Senin s/d Jumat</p>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-mono text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded-full border border-indigo-500/20">
                      Uang Makan: Rp {globalAllowance.toLocaleString("id-ID")}/Hari
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {(() => {
                    const record = attendanceRecords.find((r) => r.workerId === selfWorker.id);
                    let presentCount = 0;

                    return (
                      <>
                        <div className="divide-y divide-slate-800">
                          {weekDates.map((dateStr) => {
                            const isPresent = record?.attendance && record.attendance[dateStr] === true;
                            if (isPresent) presentCount++;

                            const dayNamesMap: Record<string, string> = {
                              Monday: "Senin",
                              Tuesday: "Selasa",
                              Wednesday: "Rabu",
                              Thursday: "Kamis",
                              Friday: "Jumat",
                            };
                            const dayNameEn = new Date(dateStr).toLocaleDateString("en-US", { weekday: "long" });
                            const dayNameId = dayNamesMap[dayNameEn] || dayNameEn;
                            const splitted = dateStr.split("-");
                            const displayDate = `${splitted[2]}/${splitted[1]}`;

                            return (
                              <div key={dateStr} className="py-2.5 flex items-center justify-between text-xs">
                                <div className="flex items-center gap-2">
                                  <div className="font-semibold text-slate-200">{dayNameId}</div>
                                  <div className="text-[10px] text-slate-500 font-mono">({displayDate})</div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {isPresent ? (
                                    <>
                                      <span className="text-[10px] font-bold text-emerald-400 font-mono bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded">
                                        HADIR (+Rp {globalAllowance.toLocaleString("id-ID")})
                                      </span>
                                      <CheckCircle className="w-4 h-4 text-emerald-400" />
                                    </>
                                  ) : (
                                    <>
                                      <span className="text-[10px] text-slate-500 font-mono bg-slate-900 border border-slate-800 px-2 py-0.5 rounded">
                                        BELUM ABSEN
                                      </span>
                                      <div className="w-4 h-4 rounded-full border-2 border-slate-700"></div>
                                    </>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* SUM OF ALLOWANCES */}
                        <div className="pt-3 border-t border-slate-700 flex items-center justify-between text-xs font-semibold bg-slate-900/40 p-3 rounded-xl border border-slate-800">
                          <div className="text-slate-400">Total Akumulasi Uang Makan:</div>
                          <div className="text-emerald-400 font-bold font-display text-sm">
                            Rp {(presentCount * globalAllowance).toLocaleString("id-ID")}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            </motion.div>
          )}
        </main>

        <footer className="max-w-md w-full mx-auto border-t border-slate-800 pt-4 pb-6 text-center text-[10px] text-slate-500 z-10 space-y-3">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                setReportDescription("");
                setReportStatus("Sakit");
                setReportSubmitStatus("idle");
                setReportSubmitMsg("");
                setShowReportModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 text-amber-300 hover:text-amber-200 transition text-[11px] font-bold cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span>Laporkan Situasi Absen</span>
            </button>
          </div>
          <div>
            <p>© 2026 PT. Nusantara Mineral Sukses Abadi. All Rights Reserved.</p>
            <p className="mt-1">Aplikasi Rekap Allowance-Meal &bull; Presensi Digital Lapangan</p>
          </div>
        </footer>

        {/* REPORT PROBLEM MODAL */}
        <AnimatePresence>
          {showReportModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              {/* Backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => {
                  if (reportSubmitStatus !== "submitting") {
                    setShowReportModal(false);
                  }
                }}
                className="absolute inset-0 bg-slate-950/85 backdrop-blur-md"
              />

              {/* Modal Card */}
              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-sm w-full relative overflow-hidden shadow-2xl z-10 text-left space-y-4"
              >
                <div className="flex items-center gap-2 text-amber-400">
                  <AlertTriangle className="w-5 h-5" />
                  <h3 className="text-base font-bold text-white tracking-tight">Laporkan Situasi Ke Admin</h3>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  Silahkan tuliskan situasi anda saat ini, lalu pilih keterangan yang ingin di laporkan kepada pihak admin keuangan.
                </p>

                {reportSubmitStatus === "success" ? (
                  <div className="bg-emerald-950/40 border border-emerald-500/20 text-emerald-300 p-3.5 rounded-xl text-center space-y-2">
                    <CheckCircle className="w-8 h-8 text-emerald-400 mx-auto" />
                    <p className="text-xs font-bold">Laporan Situasi Terkirim! 👍</p>
                    <p className="text-[10px] text-slate-300 leading-relaxed">
                      Situasi Anda telah tercatat dan dikirimkan kepada Admin keuangan. Terima kasih atas laporannya.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowReportModal(false)}
                      className="w-full mt-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] py-2 rounded-lg transition"
                    >
                      Tutup
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!reportDescription.trim()) return;
                      setReportSubmitStatus("submitting");
                      try {
                        let lat = userCoords?.latitude || 0;
                        let lon = userCoords?.longitude || 0;
                        if ((lat === 0 || lon === 0) && navigator.geolocation) {
                          try {
                            const pos: any = await new Promise((resolve, reject) => {
                              navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 5000 });
                            });
                            lat = pos.coords.latitude;
                            lon = pos.coords.longitude;
                          } catch (err) {
                            // ignore geolocation error
                          }
                        }

                        const res = await fetch("/api/worker-report", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            workerId: selfWorker?.id,
                            description: reportDescription,
                            status: reportStatus,
                            latitude: lat,
                            longitude: lon
                          })
                        });
                        const data = await res.json();
                        if (res.ok) {
                          setReportSubmitStatus("success");
                          setReportSubmitMsg(data.message);
                          fetchSharedState(true); // Refresh shared state
                        } else {
                          setReportSubmitStatus("error");
                          setReportSubmitMsg(data.error || "Gagal mengirim laporan.");
                        }
                      } catch (err: any) {
                        setReportSubmitStatus("error");
                        setReportSubmitMsg(err.message || "Gagal menghubungi server.");
                      }
                    }}
                    className="space-y-4"
                  >
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Keterangan Situasi</label>
                      <select
                        value={reportStatus}
                        onChange={(e) => setReportStatus(e.target.value)}
                        className="w-full bg-slate-950/60 border border-slate-850 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-amber-500"
                      >
                        <option value="Sakit" className="bg-slate-900 text-white">Sakit</option>
                        <option value="Izin" className="bg-slate-900 text-white">Izin</option>
                        <option value="Meeting di Luar" className="bg-slate-900 text-white">Meeting di Luar</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Tuliskan Situasi Anda</label>
                      <textarea
                        required
                        rows={3}
                        placeholder="Contoh: Sedang demam tinggi sejak pagi dan perlu istirahat, sudah berobat ke klinik terdekat."
                        value={reportDescription}
                        onChange={(e) => setReportDescription(e.target.value)}
                        className="w-full bg-slate-950/60 border border-slate-850 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-amber-500 font-sans resize-none leading-relaxed"
                      />
                    </div>

                    {reportSubmitStatus === "error" && (
                      <div className="bg-rose-950/40 border border-rose-500/20 text-rose-300 p-2.5 rounded-xl text-xs text-center">
                        {reportSubmitMsg}
                      </div>
                    )}

                    <div className="flex gap-2.5">
                      <button
                        type="button"
                        disabled={reportSubmitStatus === "submitting"}
                        onClick={() => setShowReportModal(false)}
                        className="flex-1 bg-slate-800 hover:bg-slate-750 text-slate-300 font-bold text-xs py-2.5 rounded-xl transition cursor-pointer disabled:opacity-50"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={reportSubmitStatus === "submitting" || !reportDescription.trim()}
                        className="flex-1 bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-xs py-2.5 rounded-xl transition cursor-pointer flex items-center justify-center gap-1 disabled:opacity-50 shadow-md shadow-amber-950/50"
                      >
                        {reportSubmitStatus === "submitting" ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Mengirim...</span>
                          </>
                        ) : (
                          <span>Kirim Laporan</span>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showSuccessModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              {/* Backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowSuccessModal(false)}
                className="absolute inset-0 bg-slate-950/85 backdrop-blur-md"
              />

              {/* Modal Card */}
              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                transition={{ type: "spring", duration: 0.5 }}
                className="bg-slate-900 border border-slate-750/70 rounded-3xl p-6 max-w-sm w-full text-center relative overflow-hidden shadow-2xl z-10"
              >
                {/* Visual confetti / burst accent background */}
                <div className="absolute -top-12 -left-12 w-24 h-24 bg-emerald-500/20 rounded-full blur-2xl pointer-events-none"></div>
                <div className="absolute -bottom-12 -right-12 w-24 h-24 bg-indigo-500/20 rounded-full blur-2xl pointer-events-none"></div>

                <div className="w-16 h-16 bg-gradient-to-tr from-emerald-400 to-emerald-600 text-white rounded-2xl flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/20 mb-4 animate-bounce">
                  <Check className="w-8 h-8" />
                </div>

                <h3 className="text-xl font-bold text-white tracking-tight">Presensi Berhasil! 🎉</h3>
                
                <div className="mt-3 space-y-2">
                  <p className="text-sm text-slate-200">
                    Terima kasih, <strong className="text-emerald-400">{selfWorker?.name}</strong>, absensi Anda hari ini sudah berhasil tercatat dengan aman.
                  </p>
                  <p className="text-xs text-slate-400 leading-relaxed bg-slate-950/40 p-3 rounded-2xl border border-slate-800 text-center">
                    Jangan lupa untuk absen lagi besok yaaa.. Semangat terus kerjanya, utamakan keselamatan kerja, dan semoga hari Anda luar biasa menyenangkan! 😄👷‍♂️☀️👍🏼
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowSuccessModal(false)}
                  className="w-full mt-5 bg-emerald-600 hover:bg-emerald-500 active:scale-98 text-white font-bold text-xs py-3 rounded-xl transition cursor-pointer shadow-md shadow-emerald-950"
                >
                  Selesai & Tutup 👍
                </button>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // --- Petty Cash Multi-Worker Calculations ---
  // Unique list of petty cash holders (from uploaded reports)
  const existingHolders = Array.from(
    new Set(
      pettyCashReports
        .map((r) => r.summary?.workerName)
        .filter((name): name is string => typeof name === "string" && name.trim() !== "")
    )
  );

  // All registered workers as potential holders
  const registeredWorkerNames = workers.map(w => w.name);

  // Combined sorted unique list of potential holders (strictly manual petty cash holders)
  const uniqueHolders = Array.from(
    new Set(pettyCashHolders)
  ).sort();

  // Filter reports based on chosen filter (using selectedUploadHolder now)
  const filteredReports = pettyCashReports.filter((report) => {
    if (!selectedUploadHolder || selectedUploadHolder === 'semua') return true;
    const rName = (report.summary?.workerName || '').trim().toLowerCase();
    const selName = selectedUploadHolder.trim().toLowerCase();
    return rName === selName;
  });

  // Calculate stats for selected holder without double-counting carried-over balances
  const sortedFilteredReports = [...filteredReports].sort((a, b) => {
    return new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime();
  });

  let initialSaldoAwal = 0;
  let sumNewIncomes = 0;
  let sumExpenses = 0;

  if (sortedFilteredReports.length > 0) {
    // Starting balance of the oldest report of this holder
    const oldestReport = sortedFilteredReports[0];
    const oldestTxs = oldestReport.transactions || [];
    const oldestFirstTx = oldestTxs[0];
    const oldestIsSisaSaldo = oldestFirstTx && (
      oldestFirstTx.description.toLowerCase().includes("sisa") || 
      oldestFirstTx.description.toLowerCase().includes("awal") || 
      oldestFirstTx.description.toLowerCase().includes("sebelum")
    );
    initialSaldoAwal = oldestIsSisaSaldo 
      ? (oldestFirstTx.type === TransactionType.INCOME ? oldestFirstTx.amount : -oldestFirstTx.amount) 
      : 0;

    // Sum up new incomes and expenses across all of this holder's reports
    filteredReports.forEach((report) => {
      const txs = report.transactions || [];
      const firstTx = txs[0];
      const isSisaSaldo = firstTx && (
        firstTx.description.toLowerCase().includes("sisa") || 
        firstTx.description.toLowerCase().includes("awal") || 
        firstTx.description.toLowerCase().includes("sebelum")
      );

      const reportNewIncomes = txs
        .filter((_, idx) => !(idx === 0 && isSisaSaldo))
        .reduce((sum, tx) => tx.type === TransactionType.INCOME ? sum + tx.amount : sum, 0);

      const reportExpenses = txs
        .filter((_, idx) => !(idx === 0 && isSisaSaldo))
        .reduce((sum, tx) => tx.type === TransactionType.EXPENSE ? sum + tx.amount : sum, 0);

      sumNewIncomes += reportNewIncomes;
      sumExpenses += reportExpenses;
    });
  }

  const combinedIncome = initialSaldoAwal + sumNewIncomes;
  const combinedExpense = sumExpenses;
  const combinedBalance = initialSaldoAwal + sumNewIncomes - sumExpenses;

  // Calculate accumulated balances for all unique holders (non-double-counting)
  const holderBalances = uniqueHolders.map(holderName => {
    const holderReports = pettyCashReports.filter(r => r.summary?.workerName === holderName);
    
    const sortedHolderReports = [...holderReports].sort((a, b) => {
      return new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime();
    });

    let hInitialSaldoAwal = 0;
    let hSumNewIncomes = 0;
    let hSumExpenses = 0;

    if (sortedHolderReports.length > 0) {
      const oldestReport = sortedHolderReports[0];
      const oldestTxs = oldestReport.transactions || [];
      const oldestFirstTx = oldestTxs[0];
      const oldestIsSisaSaldo = oldestFirstTx && (
        oldestFirstTx.description.toLowerCase().includes("sisa") || 
        oldestFirstTx.description.toLowerCase().includes("awal") || 
        oldestFirstTx.description.toLowerCase().includes("sebelum")
      );
      hInitialSaldoAwal = oldestIsSisaSaldo 
        ? (oldestFirstTx.type === TransactionType.INCOME ? oldestFirstTx.amount : -oldestFirstTx.amount) 
        : 0;

      holderReports.forEach((report) => {
        const txs = report.transactions || [];
        const firstTx = txs[0];
        const isSisaSaldo = firstTx && (
          firstTx.description.toLowerCase().includes("sisa") || 
          firstTx.description.toLowerCase().includes("awal") || 
          firstTx.description.toLowerCase().includes("sebelum")
        );

        const reportNewIncomes = txs
          .filter((_, idx) => !(idx === 0 && isSisaSaldo))
          .reduce((sum, tx) => tx.type === TransactionType.INCOME ? sum + tx.amount : sum, 0);

        const reportExpenses = txs
          .filter((_, idx) => !(idx === 0 && isSisaSaldo))
          .reduce((sum, tx) => tx.type === TransactionType.EXPENSE ? sum + tx.amount : sum, 0);

        hSumNewIncomes += reportNewIncomes;
        hSumExpenses += reportExpenses;
      });
    }

    return {
      name: holderName,
      balance: hInitialSaldoAwal + hSumNewIncomes - hSumExpenses
    };
  });

  // --- Dashboard / Analytics Calculations ---
  const activeWorkersCount = hoWorkers.filter(w => w.isActive !== false).length;
  const totalWorkersCount = hoWorkers.length;
  
  // Calculate combined stats for ALL petty cash reports
  let totalAllIncome = 0;
  let totalAllExpense = 0;
  pettyCashReports.forEach(report => {
    totalAllIncome += report.summary?.totalIncome || 0;
    totalAllExpense += report.summary?.totalExpense || 0;
  });
  const totalAllBalance = totalAllIncome - totalAllExpense;

  // Group petty cash transactions across all reports for Recharts charts
  const categoryTotals: { [cat: string]: number } = {};
  const monthlyExpenseData: { [month: string]: { income: number; expense: number } } = {};

  pettyCashReports.forEach(report => {
    const month = report.summary?.reportMonth || "Lainnya";
    if (!monthlyExpenseData[month]) {
      monthlyExpenseData[month] = { income: 0, expense: 0 };
    }
    monthlyExpenseData[month].income += report.summary?.totalIncome || 0;
    monthlyExpenseData[month].expense += report.summary?.totalExpense || 0;

    if (report.transactions) {
      report.transactions.forEach(t => {
        if (t.type === TransactionType.EXPENSE || (t.type as any) === "EXPENSE") {
          const cat = t.category || "Umum";
          categoryTotals[cat] = (categoryTotals[cat] || 0) + t.amount;
        }
      });
    }
  });

  const chartCategoryData = Object.entries(categoryTotals)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 7); // top 7 categories

  const chartMonthlyData = Object.entries(monthlyExpenseData).map(([month, data]) => ({
    month,
    income: data.income,
    expense: data.expense,
  }));

  // Average attendance rate (hanya Karyawan HO aktif)
  let totalPossibleSlots = 0;
  let totalPresentSlots = 0;
  attendanceRecords.forEach(r => {
    if (!activeHoWorkerIds.has(r.workerId)) return;
    if (r.attendance) {
      Object.entries(r.attendance).forEach(([dateStr, val]) => {
        totalPossibleSlots++;
        if (val === true && (!r.customStatus || (r.customStatus[dateStr] !== "Meeting" && r.customStatus[dateStr] !== "Izin" && r.customStatus[dateStr] !== "Sakit"))) {
          totalPresentSlots++;
        }
      });
    }
  });
  const averageAttendanceRate = totalPossibleSlots > 0 ? Math.round((totalPresentSlots / totalPossibleSlots) * 100) : 0;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white" id="main_container">
      
      {/* HEADER TOOLBAR - CLEAN TOOLBAR */}
      <div className="bg-white border-b border-slate-200 relative z-10 shadow-2xs" id="nav_header">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          
          <div className="flex items-center gap-3">
            {onClose && (
              <button
                onClick={onClose}
                className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs px-3 py-1.5 rounded-xl shadow-xs transition cursor-pointer"
                title="Kembali ke Portal Utama Voucher HO"
              >
                <span>&larr; Portal Voucher HO</span>
              </button>
            )}
            
            {/* GOOGLE INTEGRATION STATUS */}
            <button
              onClick={() => setShowAutoBackupModal(true)}
              className="flex items-center gap-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 px-3 py-1 rounded-full text-xs text-emerald-800 shadow-2xs transition cursor-pointer"
              title="Buka Pengaturan Sinkronisasi Otomatis Google Drive"
            >
              <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></div>
              <CloudUpload className="w-3.5 h-3.5 text-emerald-600" />
              <span className="font-bold text-emerald-900 text-[11px]">
                {autoBackupSettings.lastBackupDate === new Date().toISOString().split('T')[0]
                  ? "✓ Drive Terupdate Hari Ini"
                  : "Auto-Backup Google Drive"}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* 3 MAIN TABS: ABSEN UANG MAKAN, KEAKTIFAN KARYAWAN & KELOLA KARYAWAN */}
            <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 w-full sm:w-auto overflow-x-auto">
              <button
                onClick={() => setActiveTab("absen")}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition duration-150 cursor-pointer whitespace-nowrap ${
                  activeTab === "absen"
                    ? "bg-white text-slate-900 shadow-xs font-bold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                <span>Absen Uang Makan</span>
              </button>

              <button
                onClick={() => setActiveTab("keaktifan")}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition duration-150 cursor-pointer whitespace-nowrap ${
                  activeTab === "keaktifan"
                    ? "bg-white text-slate-900 shadow-xs font-bold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                <span>Keaktifan Karyawan</span>
              </button>

              <button
                onClick={() => setActiveTab("workers")}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition duration-150 cursor-pointer whitespace-nowrap ${
                  activeTab === "workers"
                    ? "bg-white text-slate-900 shadow-xs font-bold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Users className="w-3.5 h-3.5 text-amber-600" />
                <span>Kelola Karyawan</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* WORKSPACE AREA */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex-1 w-full" id="workspace_main">
        
        {/* TAB 0: BERANDA & ANALITIK UTAMA */}
        {activeTab === "dashboard" && (
          <div className="space-y-8" id="dashboard_tab_view">
            {/* INTRO HERO BANNER */}
            <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 rounded-2xl p-6 text-white shadow-xl relative overflow-hidden flex flex-col md:flex-row items-center justify-between gap-6">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(99,102,241,0.15),transparent)] pointer-events-none"></div>
              <div className="space-y-2 relative z-10">
                <div className="inline-flex items-center gap-1.5 bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider">
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  <span>Dashboard Analitik & Anti-Fraud</span>
                </div>
                <h2 className="text-xl md:text-2xl font-bold font-display tracking-tight">Selamat Datang di Portal Manajemen Mandor</h2>
                <p className="text-xs md:text-sm text-slate-300 max-w-xl leading-relaxed">
                  Monitor seluruh kehadiran karyawan lapangan, koordinasi GPS anti-fraud secara real-time, serta pantau laporan keuangan petty cash PT. Nusantara Mineral Sukses Abadi secara otomatis di sini.
                </p>
              </div>
              <div className="relative z-10 flex flex-col sm:flex-row gap-3">
                <button
                  onClick={() => fetchSharedState()}
                  className="flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/20 border border-white/20 text-white rounded-xl px-4 py-2.5 text-xs font-semibold transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${serverSyncing ? "animate-spin" : ""}`} />
                  <span>Refresh Data</span>
                </button>
              </div>
            </div>

            {/* SECTION 1: METRICS & CHARTS (ACCORDION STYLE) */}
            <div 
              className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden" 
              id="dash_section_metrics"
              onClickCapture={() => setMetricsActivityTick(prev => prev + 1)}
            >
              <button
                type="button"
                onClick={() => setIsDashMetricsOpen(!isDashMetricsOpen)}
                className="w-full flex items-center justify-between p-4 bg-slate-50/70 hover:bg-slate-100/70 transition text-left focus:outline-none border-b border-slate-150"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl">
                    <BarChart3 className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>1. Statistik Utama & Tren Arus Kas</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                        Karyawan & Keuangan
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">Pantau jumlah tenaga kerja, sisa kas, pengeluaran, dan grafik arus kas.</p>
                  </div>
                </div>
                <div className="text-slate-400">
                  {isDashMetricsOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                </div>
              </button>

              <AnimatePresence initial={false}>
                {isDashMetricsOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden bg-white p-5 space-y-6"
                  >
                    {/* BENTO GRID: KEY METRICS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              
              {/* Metric 1 */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Tenaga Kerja Aktif</span>
                  <div className="p-2.5 bg-amber-50 rounded-xl text-amber-600">
                    <Users className="w-5 h-5" />
                  </div>
                </div>
                <div className="mt-4">
                  <div className="text-2xl font-black text-slate-900 tracking-tight">{activeWorkersCount} <span className="text-xs text-slate-500 font-medium">dari {totalWorkersCount}</span></div>
                  <p className="text-[11px] text-slate-500 mt-1">Status karyawan lapangan aktif saat ini</p>
                  <div className="w-full bg-slate-100 h-1.5 rounded-full mt-3 overflow-hidden">
                    <div 
                      className="bg-amber-500 h-1.5 rounded-full" 
                      style={{ width: `${totalWorkersCount > 0 ? (activeWorkersCount / totalWorkersCount) * 100 : 0}%` }}
                    ></div>
                  </div>
                </div>
              </div>

              {/* Metric 2 */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Kas Kecil</span>
                  <div className="p-2.5 bg-indigo-50 rounded-xl text-indigo-600">
                    <DollarSign className="w-5 h-5" />
                  </div>
                </div>
                <div className="mt-4">
                  <div className="text-2xl font-black text-slate-900 tracking-tight">
                    Rp {totalAllBalance.toLocaleString("id-ID")}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Sisa saldo gabungan seluruh laporan</p>
                  <div className="flex items-center gap-2 mt-3 text-[10px] font-semibold text-slate-500">
                    <span className="text-emerald-600">In: Rp {totalAllIncome.toLocaleString("id-ID")}</span>
                  </div>
                </div>
              </div>

              {/* Metric 3 */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Rata-rata Kehadiran</span>
                  <div className="p-2.5 bg-emerald-50 rounded-xl text-emerald-600">
                    <CheckSquare className="w-5 h-5" />
                  </div>
                </div>
                <div className="mt-4">
                  <div className="text-2xl font-black text-slate-900 tracking-tight">
                    {averageAttendanceRate}%
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Tingkat kehadiran kumulatif mingguan</p>
                  <div className="w-full bg-slate-100 h-1.5 rounded-full mt-3 overflow-hidden">
                    <div 
                      className="bg-emerald-500 h-1.5 rounded-full" 
                      style={{ width: `${averageAttendanceRate}%` }}
                    ></div>
                  </div>
                </div>
              </div>

              {/* Metric 4 */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Pengeluaran Petty Cash</span>
                  <div className="p-2.5 bg-rose-50 rounded-xl text-rose-600">
                    <TrendingDown className="w-5 h-5" />
                  </div>
                </div>
                <div className="mt-4">
                  <div className="text-2xl font-black text-slate-900 tracking-tight">
                    Rp {totalAllExpense.toLocaleString("id-ID")}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">Akumulasi pengeluaran operasional</p>
                  <div className="flex items-center gap-1.5 mt-3 text-[10px] text-rose-600 font-semibold">
                    <span>Terbuang dari total pemasukan</span>
                  </div>
                </div>
              </div>

            </div>

            {/* CHARTS CONTAINER: ANALYTICS VISUALIZATION */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              
              {/* Chart 1: Cash Flow Area Chart */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Tren Keuangan Bulanan (Arus Kas)</h3>
                    <p className="text-xs text-slate-500">Pemasukan vs Pengeluaran Petty Cash</p>
                  </div>
                  <BarChart3 className="w-4 h-4 text-slate-400" />
                </div>
                <div className="h-64">
                  {chartMonthlyData.length === 0 ? (
                    <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-xs text-center">
                      <p>Belum ada data bulanan dari PDF petty cash.</p>
                      <button onClick={() => setActiveTab("absen")} className="text-indigo-600 font-bold hover:underline mt-1">Buka Absen &rarr;</button>
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartMonthlyData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                        <defs>
                          <linearGradient id="colorIncome" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#10b981" stopOpacity={0.2}/>
                            <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                          </linearGradient>
                          <linearGradient id="colorExpense" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.2}/>
                            <stop offset="95%" stopColor="#f43f5e" stopOpacity={0}/>
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                        <XAxis dataKey="month" stroke="#94a3b8" fontSize={10} tickLine={false} />
                        <YAxis stroke="#94a3b8" fontSize={10} tickLine={false} axisLine={false} tickFormatter={(val) => `Rp ${val / 1000000}M`} />
                        <Tooltip 
                          formatter={(value: any) => [`Rp ${Number(value).toLocaleString("id-ID")}`, ""]}
                          contentStyle={{ background: "#ffffff", borderRadius: "12px", border: "1px solid #e2e8f0" }}
                        />
                        <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "10px" }} />
                        <Area type="monotone" name="Pemasukan" dataKey="income" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorIncome)" />
                        <Area type="monotone" name="Pengeluaran" dataKey="expense" stroke="#f43f5e" strokeWidth={2} fillOpacity={1} fill="url(#colorExpense)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>

              {/* Chart 2: Expense Categories Bar Chart */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Top Pengeluaran Berdasarkan Kategori</h3>
                    <p className="text-xs text-slate-500">Distribusi biaya operasional teratas</p>
                  </div>
                  <TrendingDown className="w-4 h-4 text-slate-400" />
                </div>
                <div className="h-64">
                  {chartCategoryData.length === 0 ? (
                    <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-xs text-center">
                      <p>Belum ada data pengeluaran terdeteksi.</p>
                      <button onClick={() => setActiveTab("absen")} className="text-indigo-600 font-bold hover:underline mt-1">Buka Absen &rarr;</button>
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartCategoryData} layout="vertical" margin={{ top: 5, right: 5, left: 15, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                        <XAxis type="number" stroke="#94a3b8" fontSize={9} tickLine={false} axisLine={false} tickFormatter={(val) => `Rp ${val/1000}k`} />
                        <YAxis type="category" dataKey="name" stroke="#64748b" fontSize={9} tickLine={false} width={80} />
                        <Tooltip 
                          formatter={(value: any) => [`Rp ${Number(value).toLocaleString("id-ID")}`, "Biaya"]}
                          contentStyle={{ background: "#ffffff", borderRadius: "12px", border: "1px solid #e2e8f0" }}
                        />
                        <Bar dataKey="value" name="Total Biaya" fill="#6366f1" radius={[0, 4, 4, 0]} maxBarSize={18}>
                          {chartCategoryData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={index === 0 ? "#4f46e5" : index === 1 ? "#6366f1" : index === 2 ? "#818cf8" : "#a5b4fc"} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>

            </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* SECTION 2: ANTI-FRAUD PORTAL - GPS LOGS (ACCORDION STYLE) */}
            <div 
              className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden" 
              id="dash_section_gps"
              onClickCapture={() => setGpsActivityTick(prev => prev + 1)}
            >
              <button
                type="button"
                onClick={() => setIsDashGpsOpen(!isDashGpsOpen)}
                className="w-full flex items-center justify-between p-4 bg-slate-50/70 hover:bg-slate-100/70 transition text-left focus:outline-none border-b border-slate-150"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-rose-50 text-rose-600 rounded-xl">
                    <MapPin className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>2. Portal Verifikasi Geolocation & GPS</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                        Anti-Fraud ({attendanceLogs.length} Log)
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">Sistem memverifikasi jarak karyawan &lt; 150m dari kantor/site untuk mencegah absensi fiktif.</p>
                  </div>
                </div>
                <div className="text-slate-400">
                  {isDashGpsOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                </div>
              </button>

              <AnimatePresence initial={false}>
                {isDashGpsOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden bg-white"
                  >
                    <div className="p-4 bg-slate-50 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 text-left text-xs">
                      <div className="text-[11px] bg-slate-100 border border-slate-200 text-slate-600 px-3 py-1.5 rounded-xl font-medium w-fit">
                        Titik Kantor: <b className="text-slate-800">-6.244342, 106.843073</b> (Jangkauan Maks: <b>150m</b>)
                      </div>
                    </div>

              {attendanceLogs.length === 0 ? (
                <div className="p-10 text-center flex flex-col items-center justify-center text-slate-500">
                  <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center text-slate-400 mb-3">
                    <MapPin className="w-6 h-6" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-700">Belum Ada Log Presensi Real-Time</h4>
                  <p className="text-xs text-slate-400 mt-1 max-w-md leading-relaxed">
                    Setiap karyawan melakukan absensi mandiri, sistem browser mereka akan mendeteksi GPS koordinat dan mencatat alamat fisik riil secara otomatis menggunakan reverse geocoding open-source gratis.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-600 uppercase font-bold text-[10px] tracking-wider border-b border-slate-100">
                        <th className="py-3.5 px-5">Karyawan</th>
                        <th className="py-3.5 px-4">Tanggal & Waktu</th>
                        <th className="py-3.5 px-4">Akurasi GPS / Koordinat</th>
                        <th className="py-3.5 px-4">Estimasi Jarak</th>
                        <th className="py-3.5 px-4">Alamat Riil Terverifikasi (OSM)</th>
                        <th className="py-3.5 px-4">Status Absen</th>
                        <th className="py-3.5 px-5 text-right">Verifikasi Peta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                      {attendanceLogs.map((log: any) => {
                        const isSuccess = log.status === "BERHASIL";
                        const isPinError = log.status === "DITOLAK_PIN";
                        const isLocError = log.status === "DITOLAK_LOKASI";
                        const isTimeError = log.status === "DITOLAK_WAKTU";
                        const isReport = log.status === "LAPORAN_KENDALA";
                        
                        return (
                          <tr key={log.id} className="hover:bg-slate-50 transition">
                            <td className="py-3.5 px-5">
                              <div>
                                <div className="font-bold text-slate-900">{log.workerName}</div>
                                <div className="text-[10px] text-slate-500 font-semibold">{log.workerId}</div>
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-slate-800">{log.date}</div>
                              <div className="text-[10px] text-slate-500 font-semibold">{log.time}</div>
                            </td>
                            <td className="py-3.5 px-4 text-slate-600">
                              {isReport ? (
                                <span className="text-slate-400 font-mono text-[11px]">-</span>
                              ) : (
                                <div className="font-mono text-[11px]">{log.latitude?.toFixed(6) || "0"}, {log.longitude?.toFixed(6) || "0"}</div>
                              )}
                            </td>
                            <td className="py-3.5 px-4">
                              {isReport ? (
                                <span className="text-slate-400 font-mono text-[11px]">-</span>
                              ) : log.distance <= 150 ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                                  <span>~{log.distance} m</span>
                                  <span className="text-[10px] font-semibold bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded-md border border-emerald-200 font-sans">OK (&lt;150m)</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-rose-700 font-bold">
                                  <span>~{log.distance} m</span>
                                  <span className="text-[10px] font-semibold bg-rose-50 text-rose-800 px-1.5 py-0.5 rounded-md border border-rose-200 font-sans">Terlalu Jauh</span>
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 max-w-xs truncate" title={log.address}>
                              <span className="text-slate-600 leading-relaxed text-[11px]">{log.address || "Resolving address..."}</span>
                            </td>
                            <td className="py-3.5 px-4">
                              {isSuccess ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  <CheckCircle className="w-3 h-3 text-emerald-600" />
                                  <span>Hadir (Sukses)</span>
                                </span>
                              ) : isLocError ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                  <AlertCircle className="w-3 h-3 text-rose-600" />
                                  <span>Gagal Jarak</span>
                                </span>
                              ) : isTimeError ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 font-sans">
                                  <Clock className="w-3 h-3 text-amber-600" />
                                  <span>Terlambat/Tutup</span>
                                </span>
                              ) : isReport ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-150 text-red-600 border border-rose-200 font-sans animate-pulse">
                                  <AlertTriangle className="w-3 h-3 text-red-500" />
                                  <span>Kendala Link</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 font-sans">
                                  <AlertTriangle className="w-3 h-3 text-amber-600" />
                                  <span>Gagal PIN</span>
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-5 text-right">
                              <a
                                href={`https://www.google.com/maps/search/?api=1&query=${log.latitude},${log.longitude}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 hover:text-slate-900 rounded-lg px-2.5 py-1.5 text-[10px] font-semibold transition"
                              >
                                <Globe className="w-3 h-3 text-slate-500" />
                                <span>Lihat Peta</span>
                              </a>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* SECTION 3: MODUL WHATSAPP BAILEYS TERPADU (SINGLE SOURCE OF TRUTH) */}
            <div 
              className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden" 
              id="wa_gateway_panel"
              onClickCapture={() => setWaActivityTick(prev => prev + 1)}
            >
              <button
                type="button"
                onClick={() => setIsDashWaOpen(!isDashWaOpen)}
                className="w-full flex items-center justify-between p-4 bg-slate-50/70 hover:bg-slate-100/70 transition text-left focus:outline-none border-b border-slate-150 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                    <MessageSquare className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                      <span>3. Modul WhatsApp Baileys &amp; Pengingat Absensi</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 ${
                        baileysState.isConnected
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200" 
                          : baileysState.isPairingInProgress || baileysState.status === "connecting"
                          ? "bg-sky-50 text-sky-700 border-sky-200"
                          : baileysState.status === "qr"
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : "bg-slate-50 text-slate-600 border-slate-200"
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${baileysState.isConnected ? "bg-emerald-500" : baileysState.status === "qr" ? "bg-amber-500" : "bg-slate-400"}`} />
                        <span>
                          {baileysState.isConnected
                            ? `Terhubung${baileysState.user?.id ? ` (${baileysState.user.id.split(":")[0].split("@")[0]})` : ""}`
                            : baileysState.isPairingInProgress
                            ? "Menyambungkan..."
                            : baileysState.status === "qr"
                            ? "QR Siap Dipindai"
                            : baileysState.status === "connecting"
                            ? "Menghubungkan..."
                            : "Terputus"}
                        </span>
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Kelola koneksi WhatsApp Baileys, kirim pengingat otomatis, atau luncurkan siaran manual.
                    </p>
                  </div>
                </div>
                <div className="text-slate-400">
                  {isDashWaOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                </div>
              </button>

              <AnimatePresence initial={false}>
                {isDashWaOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden bg-white p-5 space-y-4"
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                      {/* Card 1: Baileys Connection Modal Launcher */}
                      <div className="lg:col-span-2 p-4 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1 text-left">
                          <div className="text-xs font-bold text-slate-900">
                            {baileysState.isConnected
                              ? `Tersambung: ${baileysState.user?.name || "WhatsApp Baileys"}`
                              : "Tautkan Perangkat via Modul WhatsApp Baileys"}
                          </div>
                          <p className="text-[11px] text-slate-600 leading-relaxed">
                            Scan QR Code, buat Kode Pairing 8-digit, uji kirim pesan, dan atur jadwal otomatis harian di satu modul terpadu.
                          </p>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {lastCronStatus || `Jadwal otomatis: ${autoReminderHour} WIB · ${baileysState.absentWorkersCount} belum absen`}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {onOpenWhatsApp && (
                            <button
                              type="button"
                              onClick={onOpenWhatsApp}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer whitespace-nowrap"
                            >
                              <Zap className="w-3.5 h-3.5 text-emerald-400" />
                              <span>{baileysState.isConnected ? "Kelola Baileys" : "Hubungkan Baileys"}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleTriggerCronManual}
                            disabled={isCronRunning || !baileysState.isConnected}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold transition cursor-pointer whitespace-nowrap"
                          >
                            {isCronRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <MessageSquare className="w-3.5 h-3.5" />}
                            <span>{isCronRunning ? "Mengirim..." : "Kirim Pengingat Sekarang"}</span>
                          </button>
                        </div>
                      </div>

                      {/* Card 2: Manual Share Link Assistant */}
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between gap-3 text-left">
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-bold text-slate-700 block">Siaran Manual (Link wa.me)</label>
                          <select
                            value={waMethod}
                            onChange={(e: any) => setWaMethod(e.target.value)}
                            className="w-full bg-white text-slate-950 text-xs px-2.5 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                          >
                            <option value="desktop">WhatsApp Desktop / HP</option>
                            <option value="web">WhatsApp Web Browser</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setBulkViewMode("list");
                            setShowBulkWA(true);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold transition cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Buka Daftar Siaran Manual</span>
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}

        {/* TAB 1: ABSENSI UANG MAKAN HARIAN */}
        {activeTab === "absen" && (
          <div className="space-y-6" id="attendance_tab_view">
            
            {/* GOOGLE DRIVE AUTO-BACKUP PERSISTENCE BANNER */}
            <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white rounded-2xl p-4 sm:p-5 shadow-sm border border-slate-700/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                <div className="p-2.5 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                  <CloudUpload className={`w-5 h-5 ${isDriveAutoSyncing ? "animate-bounce" : ""}`} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-extrabold text-xs sm:text-sm text-white">
                      Sinkronisasi &amp; Cadangan Google Drive Harian
                    </span>
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                      autoBackupSettings.lastBackupDate === new Date().toISOString().split("T")[0] ||
                      lastDriveBackupSentDate === formatLocalYYYYMMDD(new Date())
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                        : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                    }`}>
                      {autoBackupSettings.lastBackupDate === new Date().toISOString().split("T")[0] ||
                      lastDriveBackupSentDate === formatLocalYYYYMMDD(new Date())
                        ? "✓ Terupdate Hari Ini"
                        : `Jadwal ${driveUploadHour} WIB`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-0.5 truncate">
                    {lastDriveBackupStatus
                      ? `Server Cron: ${lastDriveBackupStatus}`
                      : autoBackupSettings.lastBackupTime
                      ? `Terakhir dicadangkan: ${new Date(autoBackupSettings.lastBackupTime).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })} WIB (${autoBackupSettings.lastBackupDate}). Terlindungi dari kehilangan data.`
                      : "Sistem otomatis mengunggah data absensi karyawan ke Google Drive setiap hari."}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                {(lastDriveBackupUrl || autoBackupSettings.latestLinks?.absensi) && (
                  <a
                    href={lastDriveBackupUrl || autoBackupSettings.latestLinks.absensi}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-2 bg-white/10 hover:bg-white/20 text-emerald-200 border border-emerald-400/30 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                    title="Buka berkas cadangan terbaru di Google Drive"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Buka File Drive</span>
                  </a>
                )}

                <button
                  onClick={async () => {
                    setIsDriveAutoSyncing(true);
                    try {
                      const activeWorkers = hoWorkers.filter(w => w.isActive !== false);

                      // 1. Kumpulkan semua tanggal dari absensi & riwayat laporan
                      const allDateKeys = new Set<string>();
                      (attendanceRecords || []).forEach(r => {
                        if (r.attendance) Object.keys(r.attendance).forEach(d => allDateKeys.add(d));
                        if (r.customStatus) Object.keys(r.customStatus).forEach(d => allDateKeys.add(d));
                        if (r.reasons) Object.keys(r.reasons).forEach(d => allDateKeys.add(d));
                      });
                      (weeklyReports || []).forEach(rep => {
                        if (rep.weekStartDate) allDateKeys.add(rep.weekStartDate);
                        if (rep.weekEndDate) allDateKeys.add(rep.weekEndDate);
                      });
                      // Masukkan juga minggu aktif saat ini
                      allDateKeys.add(weekStart);

                      // Helper cari hari Senin dari suatu tanggal
                      const getMondayStr = (dateStr: string): string => {
                        const parts = (dateStr || "").split("-").map(Number);
                        if (parts.length < 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return "";
                        const d = new Date(parts[0], parts[1] - 1, parts[2]);
                        const day = d.getDay();
                        const diffToMonday = d.getDate() - day + (day === 0 ? -6 : 1);
                        const monday = new Date(parts[0], parts[1] - 1, diffToMonday);
                        return formatLocalYYYYMMDD(monday);
                      };

                      const candidateMondays = new Set<string>();
                      allDateKeys.forEach(dateStr => {
                        const mon = getMondayStr(dateStr);
                        if (mon) candidateMondays.add(mon);
                      });

                      // Batasi hanya periode yang sudah berlalu atau sedang berjalan (mon <= currentWeekMonday)
                      const currentWeekMonday = getWeekRange(new Date()).monday;
                      const sortedMondays = Array.from(candidateMondays)
                        .filter(mon => mon <= currentWeekMonday)
                        .sort((a, b) => a.localeCompare(b)); // Urutkan kronologis awal ke akhir untuk proses sekuensial

                      const validCompiledReports: WeeklyReport[] = [];
                      let skippedEmptyCount = 0;

                      for (const mon of sortedMondays) {
                        const periodDates = getDatesForWeekStart(mon);
                        const fri = periodDates[4] || mon;
                        const existingReport = weeklyReports.find(r => r.weekStartDate === mon);
                        const periodWorkers = hoWorkers
                          .filter((w) =>
                            isWorkerIncludedForWeek(w, mon, periodDates, [
                              ...attendanceRecords,
                              ...(existingReport?.records || []),
                            ])
                          )
                          .slice()
                          .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

                        // Periksa apakah ada MINIMAL 1 data absensi (hadir, alpa, izin, sakit, cuti, meeting, alasan dll.)
                        let hasAnyAttendanceData = false;

                        // 1) Cek pada live attendanceRecords
                        for (const w of periodWorkers) {
                          const liveRec = attendanceRecords.find(r => r.workerId === w.id);
                          if (liveRec) {
                            for (const d of periodDates) {
                              if (liveRec.attendance && liveRec.attendance[d] === true) {
                                hasAnyAttendanceData = true;
                                break;
                              }
                              if (liveRec.customStatus && liveRec.customStatus[d] && liveRec.customStatus[d].trim() !== "") {
                                hasAnyAttendanceData = true;
                                break;
                              }
                              if (liveRec.reasons && liveRec.reasons[d] && liveRec.reasons[d].trim() !== "") {
                                hasAnyAttendanceData = true;
                                break;
                              }
                            }
                          }
                          if (hasAnyAttendanceData) break;
                        }

                        // 2) Cek pada existingReport jika ada
                        if (!hasAnyAttendanceData && existingReport?.records && existingReport.records.length > 0) {
                          for (const rec of existingReport.records) {
                            for (const d of periodDates) {
                              if (rec.attendance && rec.attendance[d] === true) {
                                hasAnyAttendanceData = true;
                                break;
                              }
                              if (rec.customStatus && rec.customStatus[d] && rec.customStatus[d].trim() !== "") {
                                hasAnyAttendanceData = true;
                                break;
                              }
                              if (rec.reasons && rec.reasons[d] && rec.reasons[d].trim() !== "") {
                                hasAnyAttendanceData = true;
                                break;
                              }
                            }
                            if (hasAnyAttendanceData) break;
                          }
                        }

                        // Jika MASIH KOSONG / BELUM ADA DATA 1 PUN:
                        // Sesuai permintaan: Lewati dan jangan diinput ke Google Drive maupun Riwayat Pelaporan!
                        if (!hasAnyAttendanceData) {
                          skippedEmptyCount++;
                          continue;
                        }

                        // Susun records absensi yang valid untuk periode ini
                        const periodRecords: AttendanceRecord[] = periodWorkers.map(w => {
                          const liveRec = attendanceRecords.find(r => r.workerId === w.id);
                          const histRec = existingReport?.records?.find(r => r.workerId === w.id);
                          const attCopy: Record<string, boolean> = {};
                          const custCopy: Record<string, string> = {};
                          const reasCopy: Record<string, string> = {};

                          periodDates.forEach(d => {
                            if (liveRec?.attendance && liveRec.attendance[d] !== undefined) {
                              attCopy[d] = liveRec.attendance[d];
                            } else if (histRec?.attendance && histRec.attendance[d] !== undefined) {
                              attCopy[d] = histRec.attendance[d];
                            }

                            if (liveRec?.customStatus && liveRec.customStatus[d]) {
                              custCopy[d] = liveRec.customStatus[d];
                            } else if (histRec?.customStatus && histRec.customStatus[d]) {
                              custCopy[d] = histRec.customStatus[d];
                            }

                            if (liveRec?.reasons && liveRec.reasons[d]) {
                              reasCopy[d] = liveRec.reasons[d];
                            } else if (histRec?.reasons && histRec.reasons[d]) {
                              reasCopy[d] = histRec.reasons[d];
                            }
                          });

                          return {
                            workerId: w.id,
                            dailyAllowance: liveRec?.dailyAllowance || histRec?.dailyAllowance || globalAllowance || 25000,
                            attendance: attCopy,
                            customStatus: custCopy,
                            reasons: reasCopy,
                          };
                        });

                        const reportId = existingReport?.id || ("REP-" + mon.replace(/-/g, "") + "-" + Math.floor(Math.random() * 900 + 100));
                        validCompiledReports.push({
                          id: reportId,
                          weekStartDate: mon,
                          weekEndDate: fri,
                          records: periodRecords,
                          isSubmitted: true,
                          submittedAt: existingReport?.submittedAt || new Date().toISOString(),
                          sheetsUrl: existingReport?.sheetsUrl,
                          pdfDriveUrl: existingReport?.pdfDriveUrl,
                          driveFileId: existingReport?.driveFileId,
                          driveUrl: existingReport?.driveUrl,
                        });
                      }

                      if (validCompiledReports.length === 0) {
                        alert("Tidak ditemukan data absen pada periode yang sudah berlalu (seluruhnya masih kosong). Periode kosong tidak dicadangkan atau dilaporkan.");
                        return;
                      }

                      // Deduplikasi & urutkan secara konsisten dari periode terbaru ke terlama
                      const updatedWeeklyReports = deduplicateWeeklyReports(validCompiledReports);
                      setWeeklyReports(updatedWeeklyReports);

                      try {
                        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updatedWeeklyReports));
                        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updatedWeeklyReports));
                        localStorage.setItem("weekly_reports", JSON.stringify(updatedWeeklyReports));
                      } catch (e) {}

                      await syncStateToServer(
                        workers,
                        attendanceRecords,
                        updatedWeeklyReports,
                        pettyCashReports,
                        attendancePin,
                        signatures,
                        pettyCashHolders,
                        attendanceLogs,
                        waMethod,
                        autoReminderHour
                      );

                      // Sinkronkan ke Firebase
                      try {
                        await saveAttendanceToFirestore(attendanceRecords, workers, updatedWeeklyReports);
                      } catch (fbErr) {
                        console.warn("Firebase sync notice during backup:", fbErr);
                      }

                      // 2. Cadangkan database absensi ke Google Drive (akun penyimpanan resmi: akuncoding211@gmail.com)
                      let absenDriveRes: { success: boolean; url?: string; error?: string } = { success: false };
                      try {
                        absenDriveRes = await googleDriveAutoBackup.backupAbsensi({
                          exportDate: new Date().toISOString(),
                          version: "2.0",
                          module: "Absensi & Uang Makan Karyawan NMSA",
                          records: attendanceRecords,
                          workers,
                          signatures,
                          weeklyReports: updatedWeeklyReports,
                          pettyCashReports
                        });
                      } catch (e: any) {
                        console.warn("backupAbsensi error:", e);
                        absenDriveRes = { success: false, error: e?.message || String(e) };
                      }

                      // 3. Cek token live setelah langkah 2 (hindari stale React state isDriveConnected)
                      const liveTokenAfterBackup = getStoredGoogleDriveToken(true);
                      const driveReadyNow = Boolean(absenDriveRes.success || liveTokenAfterBackup);
                      if (liveTokenAfterBackup) {
                        setGoogleToken(liveTokenAfterBackup);
                        setIsDriveConnected(true);
                        setGoogleUserEmail(LOCKED_MASTER_DRIVE_EMAIL);
                      }

                      // 4. Cadangkan berkas PDF resmi untuk periode aktif dan periode yang belum memiliki tautan Drive
                      let uploadedPdfCount = 0;
                      let lastDriveUploadError = absenDriveRes.success ? "" : (absenDriveRes.error || "");
                      if (driveReadyNow) {
                        const driveUpdatedReports = [...updatedWeeklyReports];
                        for (let i = 0; i < driveUpdatedReports.length; i++) {
                          const rep = driveUpdatedReports[i];
                          // Lewati minggu lama yang sudah memiliki URL PDF Google Drive (kecuali minggu aktif saat ini)
                          if (rep.pdfDriveUrl && rep.weekStartDate !== weekStart) {
                            continue;
                          }
                          // Yield ke browser event loop agar UI tetap responsif dan tidak freeze
                          await new Promise((resolve) => setTimeout(resolve, 15));
                          try {
                            const driveRes = await googleDriveAutoBackup.backupWeeklyAttendanceReport(rep, workers, signatures);
                            if (driveRes.success && driveRes.url) {
                              driveUpdatedReports[i] = { ...rep, pdfDriveUrl: driveRes.url };
                              uploadedPdfCount++;
                            } else if (driveRes.error) {
                              lastDriveUploadError = driveRes.error;
                            }
                          } catch (uploadErr: any) {
                            console.warn("Upload PDF err for " + rep.id, uploadErr);
                            lastDriveUploadError = uploadErr?.message || String(uploadErr);
                          }
                        }

                        if (uploadedPdfCount > 0) {
                          setWeeklyReports(driveUpdatedReports);
                          try {
                            localStorage.setItem("laporan_uang_makan_log", JSON.stringify(driveUpdatedReports));
                            localStorage.setItem("weekly_reports_nmsa", JSON.stringify(driveUpdatedReports));
                            localStorage.setItem("weekly_reports", JSON.stringify(driveUpdatedReports));
                          } catch (e) {}

                          syncStateToServer(
                            workers,
                            attendanceRecords,
                            driveUpdatedReports,
                            pettyCashReports,
                            attendancePin,
                            signatures,
                            pettyCashHolders,
                            attendanceLogs,
                            waMethod,
                            autoReminderHour
                          ).catch(() => {});
                        }
                      }

                      const activeDriveEmailLabel = getActiveGoogleDriveAccount()?.email || getMasterDriveEmail() || LOCKED_MASTER_DRIVE_EMAIL;
                      const skippedInfo = skippedEmptyCount > 0 ? ` (${skippedEmptyCount} minggu kosong dilewati).` : "";

                      if (absenDriveRes.success || uploadedPdfCount > 0) {
                        const totalFilesNote = `${uploadedPdfCount} berkas PDF mingguan${absenDriveRes.success ? " + cadangan absensi harian" : ""}`;
                        setCopyStatusMessage({
                          type: "success",
                          text: `✓ Berhasil mencadangkan ${validCompiledReports.length} periode ke Riwayat & Google Drive (${activeDriveEmailLabel}): ${totalFilesNote}.${skippedInfo}`,
                        });
                        setTimeout(() => setCopyStatusMessage(null), 9000);
                      } else {
                        setCopyStatusMessage({
                          type: "error",
                          text: `⚠️ Data absensi (${validCompiledReports.length} periode) tersimpan lokal/server, namun gagal diunggah ke Google Drive (${activeDriveEmailLabel}): ${lastDriveUploadError || "Sesi Google Drive belum terhubung."}${skippedInfo}`,
                        });
                        setTimeout(() => setCopyStatusMessage(null), 10000);
                      }
                    } catch (err: any) {
                      setCopyStatusMessage({
                        type: "error",
                        text: "Terjadi kesalahan saat mencadangkan ke Google Drive: " + (err?.message || String(err)),
                      });
                      setTimeout(() => setCopyStatusMessage(null), 9000);
                    } finally {
                      setIsDriveAutoSyncing(false);
                    }
                  }}
                  disabled={isDriveAutoSyncing}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md shadow-emerald-600/20"
                  title="Cadangkan semua data absen yang sudah berlalu (hanya periode yang memiliki absensi) ke Google Drive & Riwayat Pelaporan"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isDriveAutoSyncing ? "animate-spin" : ""}`} />
                  <span>{isDriveAutoSyncing ? "Mencadangkan..." : "Cadangkan Sekarang"}</span>
                </button>

                <button
                  onClick={() => setShowAutoBackupModal(true)}
                  className="p-2 bg-white/10 hover:bg-white/20 text-white rounded-xl transition cursor-pointer"
                  title="Buka Pengaturan Lengkap Auto-Backup"
                >
                  <Settings className="w-4 h-4 text-slate-300" />
                </button>
              </div>
            </div>

            {/* Status Message when Copying or Restoring Attendance */}
            {copyStatusMessage && (
              <div
                className={`p-4 rounded-2xl flex items-center justify-between gap-3 text-xs font-bold transition duration-200 ${
                  copyStatusMessage.type === 'success'
                    ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                    : 'bg-red-50 text-red-900 border border-red-200'
                }`}
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{copyStatusMessage.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setCopyStatusMessage(null)}
                  className="p-1 hover:bg-black/5 rounded-lg transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Banner Feedback Pemulihan Firebase */}
            {restoreBanner && (
              <div
                className={`p-4 rounded-2xl flex items-center justify-between gap-3 text-xs font-bold transition duration-200 shadow-xs ${
                  restoreBanner.type === 'loading'
                    ? 'bg-blue-50 text-blue-900 border border-blue-200'
                    : restoreBanner.type === 'success'
                    ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                    : 'bg-red-50 text-red-900 border border-red-200'
                }`}
              >
                <div className="flex items-center gap-2.5 flex-wrap">
                  {restoreBanner.type === 'loading' && (
                    <RefreshCw className="w-4 h-4 text-blue-600 shrink-0 animate-spin" />
                  )}
                  {restoreBanner.type === 'success' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                  {restoreBanner.type === 'error' && (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span className="leading-relaxed">{restoreBanner.message}</span>
                  {restoreBanner.latestDate && (
                    <button
                      type="button"
                      onClick={() => setSelectedDate(new Date(restoreBanner.latestDate! + "T12:00:00"))}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center gap-1 shadow-xs"
                    >
                      <Calendar className="w-3 h-3" />
                      <span>Lihat Data Aktif ({new Date(restoreBanner.latestDate + "T12:00:00").toLocaleDateString('id-ID', { month: 'short', year: 'numeric' })})</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setRestoreBanner(null)}
                  className="p-1 hover:bg-black/5 rounded-lg transition cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* WEEKLY DATE FILTER & STATISTICS BAR */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-4">
                  <button onClick={handlePrevWeek} className="p-2 border border-slate-200 rounded-lg hover:bg-slate-50 transition cursor-pointer" title="Minggu Sebelumnya">
                    &larr; <span className="sr-only">Sebelumnya</span>
                  </button>
                  <div className="text-center md:text-left">
                    <div className="text-sm font-semibold text-slate-500">Mulai Senin s/d Jumat</div>
                    <h2 className="text-lg font-bold font-display text-slate-800 tracking-tight">
                      {new Date(weekStart).toLocaleDateString("id-ID", { day: "numeric", month: "long" })} s/d {new Date(weekEnd).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}
                    </h2>
                  </div>
                  <button onClick={handleNextWeek} className="p-2 border border-slate-200 rounded-lg hover:bg-slate-50 transition cursor-pointer" title="Minggu Berikutnya">
                    &rarr; <span className="sr-only">Berikutnya</span>
                  </button>
                </div>

                {/* Direct Date Picker & Quick Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2 py-1 rounded-xl">
                    <Calendar className="w-3.5 h-3.5 text-slate-500" />
                    <input
                      type="date"
                      value={formatLocalYYYYMMDD(selectedDate)}
                      onChange={(e) => {
                        if (e.target.value) {
                          setSelectedDate(new Date(e.target.value));
                        }
                      }}
                      className="text-xs bg-transparent text-slate-700 font-bold focus:outline-none cursor-pointer"
                      title="Pilih tanggal atau bulan tertentu"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedDate(new Date())}
                    className="px-2.5 py-1 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg transition cursor-pointer"
                    title="Kembali ke minggu aktif saat ini"
                  >
                    Hari Ini
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsCopyAttendanceModalOpen(true)}
                    className="px-3 py-1 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                    title="Buka menu salin data absen antar bulan atau dari berkas Google Drive"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Salin Data Absen Antar Bulan</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRestoreFromFirestore}
                    className="px-3 py-1 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                    title="Pulihkan dan sinkronkan data absensi langsung dari Cloud Firebase Firestore"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Pulihkan dari Firebase</span>
                  </button>
                  <div
                    className="px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold rounded-lg flex items-center gap-1.5 shadow-3xs"
                    title="Sinkronisasi Instan Dua Arah Aktif: Input absensi di komputer otomatis muncul di HP & sebaliknya secara real-time tanpa biaya"
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span>Live Sync (PC ⇄ HP)</span>
                  </div>
                </div>
              </div>

              {/* STATS BOARD: 2 KOTAK MEMANJANG (ANGGARAN UANG MAKAN & JUMLAH KARYAWAN) */}
              <div className="flex flex-col gap-2.5 w-full sm:min-w-[380px] md:min-w-[460px] max-w-full">
                
                {/* Kotak 1: Anggaran Uang Makan (Memanjang) */}
                <div className="bg-gradient-to-r from-amber-50 to-amber-100/70 border border-amber-200/90 rounded-2xl px-5 py-3 flex items-center justify-between gap-4 shadow-3xs hover:shadow-2xs transition">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="p-2.5 bg-gradient-to-br from-amber-500 to-amber-600 rounded-xl text-white shadow-xs shrink-0">
                      <DollarSign className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-amber-900 uppercase tracking-wider">
                        Anggaran Uang Makan
                      </div>
                      <div className="text-[11px] text-amber-700 font-medium">
                        Periode Aktif Minggu Ini
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base sm:text-lg font-black font-mono text-amber-950 tracking-tight whitespace-nowrap">
                      Rp {calculateTotalWeeklyUangMakan().toLocaleString("id-ID")}
                    </div>
                  </div>
                </div>

                {/* Kotak 2: Jumlah Karyawan (Memanjang dibawahnya) */}
                <div className="bg-gradient-to-r from-indigo-50 to-indigo-100/70 border border-indigo-200/90 rounded-2xl px-5 py-3 flex items-center justify-between gap-4 shadow-3xs hover:shadow-2xs transition">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="p-2.5 bg-gradient-to-br from-indigo-500 to-indigo-600 rounded-xl text-white shadow-xs shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-indigo-900 uppercase tracking-wider">
                        Jumlah Karyawan HO
                      </div>
                      <div className="text-[11px] text-indigo-700 font-medium">
                        Karyawan HO Terdaftar &amp; Aktif
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base sm:text-lg font-black text-indigo-950 tracking-tight whitespace-nowrap">
                      {hoWorkers.filter(w => w.isActive !== false).length} Karyawan HO
                    </div>
                  </div>
                </div>

              </div>

            </div>

            {/* MAIN ATTENDANCE TRACKER LAYOUT */}
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              
              <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h3 className="text-base font-bold text-slate-900 tracking-tight">Daftar Kehadiran Harian Uang Makan (Karyawan HO)</h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">Absensi dan jatah uang makan harian khusus untuk Karyawan Perusahaan HO.</p>
                </div>

                <div className="flex gap-2 flex-wrap items-center">
                  <span className="text-xs text-slate-500 flex items-center gap-1 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg">
                    Tarif Dasar: <strong className="text-slate-900">Rp {globalAllowance.toLocaleString("id-ID")}/Hari</strong>
                  </span>
                  
                  {/* Dropdown Menu Tindakan & Laporan (Cetak PDF, TTD Online, Kirim ke Google Drive) */}
                  <div className="relative" ref={attendanceActionsRef}>
                    <button
                      type="button"
                      onClick={() => setIsAttendanceActionsOpen(prev => !prev)}
                      className={`flex items-center gap-2 font-bold text-xs px-3.5 py-2 rounded-xl border transition-all duration-150 cursor-pointer shadow-xs ${
                        isAttendanceActionsOpen
                          ? "bg-slate-900 text-white border-slate-900 ring-2 ring-slate-900/10"
                          : "bg-white hover:bg-slate-50 text-slate-800 border-slate-300 hover:border-slate-400"
                      }`}
                      title="Buka menu tindakan cetak PDF, tanda tangan online, dan kirim ke Google Drive"
                    >
                      <MoreVertical className="w-4 h-4 text-slate-500" />
                      <span>Menu Tindakan & Laporan</span>
                      {currentWeekReportLog && (
                        <span className="w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white shrink-0" title="Periode ini telah dilaporkan" />
                      )}
                      <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${isAttendanceActionsOpen ? "rotate-180" : ""}`} />
                    </button>

                    {isAttendanceActionsOpen && (
                      <div className="absolute right-0 top-full mt-2 w-72 sm:w-80 bg-white rounded-2xl shadow-xl border border-slate-200 p-2 z-40 animate-in fade-in zoom-in-95 duration-150">
                        {/* Status ringkas dalam dropdown (tidak memenuhi header tampilan absensi) */}
                        <div className={`px-3 py-2 mb-1.5 rounded-xl border flex items-center justify-between text-xs ${
                          currentWeekReportLog 
                            ? "bg-emerald-50/80 border-emerald-200 text-emerald-800" 
                            : "bg-slate-50 border-slate-200 text-slate-600"
                        }`}>
                          <div className="flex items-center gap-1.5 font-semibold">
                            {currentWeekReportLog ? (
                              <>
                                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>Telah Dilaporkan ({currentWeekReportLog.id})</span>
                              </>
                            ) : (
                              <>
                                <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>Periode Belum Dilaporkan</span>
                              </>
                            )}
                          </div>
                          {currentWeekReportLog?.pdfDriveUrl && (
                            <a
                              href={currentWeekReportLog.pdfDriveUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 hover:underline flex items-center gap-0.5"
                              title="Buka dokumen di Google Drive"
                            >
                              <span>Drive</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>

                        {/* Opsi 1: Cetak PDF Aktif */}
                        <button
                          type="button"
                          onClick={() => {
                            setIsAttendanceActionsOpen(false);
                            const liveRecords = attendanceRecords.filter((r) => weekIncludedHoWorkerIds.has(r.workerId));
                            const liveReport: WeeklyReport = {
                              id: "LIVE",
                              weekStartDate: weekStart,
                              weekEndDate: weekEnd,
                              records: liveRecords,
                              isSubmitted: false,
                              submittedAt: new Date().toISOString(),
                            };
                            printWeeklyReportPDF(liveReport, stableWeekWorkers, signatures);
                          }}
                          className="w-full flex items-start gap-3 p-2.5 rounded-xl hover:bg-slate-50 transition text-left cursor-pointer group"
                        >
                          <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600 group-hover:bg-indigo-100 transition shrink-0 mt-0.5">
                            <FileCheck className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="font-bold text-xs text-slate-900 group-hover:text-indigo-600 transition">
                              Cetak PDF Aktif
                            </div>
                            <div className="text-[11px] text-slate-500 leading-tight mt-0.5">
                              Cetak atau simpan lembar presensi dan uang makan periode ini
                            </div>
                          </div>
                        </button>

                        {/* Opsi 2: Tanda Tangan Online */}
                        <button
                          type="button"
                          onClick={() => {
                            setIsAttendanceActionsOpen(false);
                            setShowSignatureModal(true);
                          }}
                          className="w-full flex items-start gap-3 p-2.5 rounded-xl hover:bg-slate-50 transition text-left cursor-pointer group"
                        >
                          <div className="p-2 rounded-lg bg-blue-50 text-blue-600 group-hover:bg-blue-100 transition shrink-0 mt-0.5">
                            <PenTool className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-xs text-slate-900 group-hover:text-blue-600 transition">
                                Tanda Tangan Online
                              </span>
                              <span className="text-[10px] bg-blue-100 text-blue-800 font-mono font-bold px-1.5 py-0.5 rounded-md">
                                {stableWeekWorkers.filter(w => !!signatures[w.id]).length}/{stableWeekWorkers.length}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 leading-tight mt-0.5">
                              Paraf digital karyawan dan pengesahan staf keuangan
                            </div>
                          </div>
                        </button>

                        {/* Opsi 3: Perbarui / Kirim Ulang Dokumen ke Google Drive (Manual) */}
                        <button
                          type="button"
                          onClick={() => {
                            setIsAttendanceActionsOpen(false);
                            handleSubmitFridayReport();
                          }}
                          className="w-full flex items-start gap-3 p-2.5 rounded-xl hover:bg-slate-50 transition text-left cursor-pointer group border-t border-slate-100 mt-1 pt-2"
                        >
                          <div className={`p-2 rounded-lg transition shrink-0 mt-0.5 ${
                            currentWeekReportLog
                              ? "bg-amber-50 text-amber-700 group-hover:bg-amber-100"
                              : "bg-emerald-50 text-emerald-700 group-hover:bg-emerald-100"
                          }`}>
                            {currentWeekReportLog ? (
                              <RefreshCw className="w-4 h-4" />
                            ) : (
                              <CloudUpload className="w-4 h-4" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className={`font-bold text-xs transition ${
                              currentWeekReportLog ? "text-slate-900 group-hover:text-amber-700" : "text-slate-900 group-hover:text-emerald-700"
                            }`}>
                              {currentWeekReportLog ? "Perbarui / Kirim Ulang Dokumen ke Google Drive" : "Kirim Dokumen ke Google Drive (Manual)"}
                            </div>
                            <div className="text-[11px] text-slate-500 leading-tight mt-0.5">
                              Unggah berkas PDF laporan resmi ke Google Drive secara manual
                            </div>
                          </div>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Peringatan Libur Nasional & Cuti Bersama Minggu Ini */}
              {(() => {
                const weekHolidays = weekDates
                  .map((d) => getHolidayDetails(d))
                  .filter((info) => info.isNationalHoliday || info.isCutiBersama);
                if (weekHolidays.length === 0) return null;
                return (
                  <div className="px-6 py-3 bg-rose-50 border-b border-rose-200 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <div className="flex items-center gap-1.5 font-bold text-rose-800 shrink-0">
                      <Calendar className="w-4 h-4 text-rose-600" />
                      <span>Tanggal Merah Minggu Ini:</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {weekHolidays.map((info) => (
                        <span
                          key={info.dateYMD}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                            info.isCutiBersama
                              ? "bg-orange-50 border-orange-200 text-orange-800"
                              : "bg-white border-rose-300 text-rose-700"
                          }`}
                        >
                          <span className="font-bold">
                            {info.dayName}, {info.dateYMD.slice(8, 10)}/{info.dateYMD.slice(5, 7)}
                          </span>
                          <span className="opacity-60">•</span>
                          <span>{info.holidayName}</span>
                          {info.isCutiBersama && (
                            <span className="ml-0.5 text-[9px] uppercase font-bold px-1 py-0.5 rounded bg-orange-200/70 text-orange-900">
                              Cuti Bersama
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* TABLE COMPONENT */}
              <div className="overflow-x-auto" ref={tableContainerRef}>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 text-xs font-semibold uppercase tracking-wider">
                      <th className="py-3.5 px-4 w-12 text-center">No.</th>
                      <th className="py-3.5 px-4">Karyawan / Jabatan</th>
                      {weekDates.map((dateStr) => {
                        const hInfo = getHolidayDetails(dateStr);
                        const dayNameId = hInfo.dayName || dateStr;
                        const splitted = dateStr.split("-");
                        const dateFormatted = `${splitted[2]}/${splitted[1]}`;
                        const isRed = hInfo.isRedDate;

                        return (
                          <th
                            key={dateStr}
                            title={hInfo.reason || hInfo.formattedDateIndonesian}
                            className={`py-3.5 px-2.5 text-center min-w-[96px] ${
                              hInfo.isNationalHoliday
                                ? "bg-rose-100 text-rose-800 border-x border-rose-200"
                                : hInfo.isCutiBersama
                                ? "bg-rose-50 text-rose-700 border-x border-rose-200"
                                : hInfo.isWeekend
                                ? "bg-red-50/70 text-red-600"
                                : ""
                            }`}
                          >
                            <div className={isRed ? "font-extrabold text-rose-700" : ""}>{dayNameId}</div>
                            <div
                              className={`text-[10px] tracking-tight normal-case mt-0.5 ${
                                isRed ? "text-rose-600 font-bold" : "text-slate-500 font-normal"
                              }`}
                            >
                              {dateFormatted}
                            </div>
                            {(hInfo.isNationalHoliday || hInfo.isCutiBersama) && (
                              <div
                                className={`mt-1 mx-auto max-w-[94px] truncate rounded px-1.5 py-0.5 text-[9px] font-bold normal-case tracking-normal ${
                                  hInfo.isNationalHoliday
                                    ? "bg-rose-600 text-white"
                                    : "bg-orange-100 text-orange-800 border border-orange-300"
                                }`}
                                title={hInfo.holidayName || hInfo.shortLabel || ""}
                              >
                                {hInfo.isCutiBersama ? "Cuti Bersama" : hInfo.holidayName}
                              </div>
                            )}
                            <div className="mt-1.5 flex justify-center gap-1">
                              <button 
                                onClick={() => handleToggleAllForDay(dateStr, true)}
                                className="text-[9px] text-indigo-600 hover:underline px-1 py-0.5 bg-indigo-50 rounded"
                              >
                                All
                              </button>
                              <button 
                                onClick={() => handleToggleAllForDay(dateStr, false)}
                                className="text-[9px] text-slate-500 hover:underline px-1 py-0.5 bg-slate-100 rounded"
                              >
                                Reset
                              </button>
                            </div>
                          </th>
                        );
                      })}
                      <th className="py-3.5 px-4 text-center">Total Hadir</th>
                      <th className="py-3.5 px-4 text-right">Uang Makan</th>
                      <th className="py-3.5 px-3 text-center min-w-[90px]">Paraf Online</th>
                      <th className="py-3.5 px-4 text-center">Aksi Cepat</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {stableWeekWorkers.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-12 text-center text-slate-500 text-xs">
                          Belum ada karyawan aktif terdaftar. Silakan tambahkan karyawan baru di tab "Kelola Karyawan".
                        </td>
                      </tr>
                    ) : (
                      stableWeekWorkers.map((worker, i) => {
                        const rec = attendanceRecords.find((r) => r.workerId === worker.id);

                        // If record doesn't show yet
                        let totalDaysPresent = 0;
                        weekDates.forEach((date) => {
                          if (rec && rec.attendance[date]) totalDaysPresent++;
                        });

                        return (
                          <tr key={worker.id} className={`transition ${worker.isActive === false ? "bg-amber-50/40 hover:bg-amber-50/70" : "hover:bg-slate-50/50"}`}>
                            <td className="py-4 px-4 text-center text-xs font-mono text-slate-500">{i + 1}</td>
                            <td className="py-4 px-4">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-slate-900">{worker.name}</span>
                                {worker.isActive === false && (
                                  <span
                                    className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200"
                                    title="Dinonaktifkan di tengah minggu ini; tetap masuk rekap Uang Makan minggu ini dan otomatis hilang mulai minggu depan."
                                  >
                                    Non-aktif (s/d minggu ini)
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-500">{worker.role}</div>
                            </td>
                            
                             {weekDates.map((dateStr) => {
                               const isChecked = rec ? rec.attendance[dateStr] : false;
                               const cStatus = rec?.customStatus?.[dateStr];
                               const reasonText = rec?.reasons?.[dateStr];
                               const hInfo = getHolidayDetails(dateStr);
                               const holidayTdCls = hInfo.isNationalHoliday
                                 ? "bg-rose-50/75"
                                 : hInfo.isCutiBersama
                                 ? "bg-orange-50/55"
                                 : hInfo.isWeekend
                                 ? "bg-red-50/40"
                                 : "";

                               if (cStatus) {
                                 if (cStatus === "Sakit") {
                                   return (
                                     <td key={dateStr} className={`py-4 px-3 text-center ${holidayTdCls}`}>
                                       <button
                                         onClick={() => setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: "Sakit",
                                           reason: reasonText || ""
                                         })}
                                         className="w-8 h-8 rounded-xl bg-amber-400 text-slate-950 font-extrabold flex items-center justify-center transition cursor-pointer mx-auto shadow-sm hover:scale-105 hover:bg-amber-300"
                                         title="Sakit (Klik untuk melihat detail)"
                                       >
                                        S
                                       </button>
                                     </td>
                                   );
                                 } else if (cStatus === "Izin") {
                                   return (
                                     <td key={dateStr} className={`py-4 px-3 text-center ${holidayTdCls}`}>
                                       <button
                                         onClick={() => setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: "Izin",
                                           reason: reasonText || ""
                                         })}
                                         className="w-8 h-8 rounded-xl bg-emerald-500 text-white font-extrabold flex items-center justify-center transition cursor-pointer mx-auto shadow-sm hover:scale-105 hover:bg-emerald-400"
                                         title="Izin (Klik untuk melihat detail)"
                                       >
                                        I
                                       </button>
                                     </td>
                                   );
                                 } else if (cStatus === "Cuti") {
                                   return (
                                     <td key={dateStr} className={`py-4 px-3 text-center ${holidayTdCls}`}>
                                       <button
                                         onClick={() => setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: "Cuti",
                                           reason: reasonText || ""
                                         })}
                                         className="w-8 h-8 rounded-xl bg-purple-500 text-white font-extrabold flex items-center justify-center transition cursor-pointer mx-auto shadow-sm hover:scale-105 hover:bg-purple-400"
                                         title="Cuti (Klik untuk melihat detail)"
                                       >
                                        C
                                       </button>
                                     </td>
                                   );
                                 } else if (
                                   cStatus === "Alpa" ||
                                   cStatus === "Alfa" ||
                                   cStatus === "Alpha"
                                 ) {
                                   return (
                                     <td key={dateStr} className={`py-4 px-3 text-center ${holidayTdCls}`}>
                                       <button
                                         onClick={() => setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: "Alfa / Alpa",
                                           reason: reasonText || ""
                                         })}
                                         className="w-8 h-8 rounded-xl bg-rose-500 text-white font-extrabold flex items-center justify-center transition cursor-pointer mx-auto shadow-sm hover:scale-105 hover:bg-rose-400"
                                         title="Alfa / Alpa (Memotong jatah cuti tahunan — klik untuk ubah)"
                                       >
                                        A
                                       </button>
                                     </td>
                                   );
                                 } else if (cStatus === "-" || cStatus === "–" || cStatus === "—" || cStatus === "Absen") {
                                   return (
                                     <td key={dateStr} className={`py-4 px-3 text-center ${holidayTdCls}`}>
                                       <button
                                         onClick={() => setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: "Belum Ditandai Alfa (-)",
                                           reason: reasonText || ""
                                         })}
                                         className="w-8 h-8 rounded-xl bg-slate-100 border border-slate-200 text-slate-400 font-bold flex items-center justify-center transition cursor-pointer mx-auto hover:border-slate-400 hover:text-slate-600"
                                         title="Tanda - / Belum Ditandai Alfa (Tidak memotong jatah cuti tahunan)"
                                       >
                                        -
                                       </button>
                                     </td>
                                   );
                                 } else {
                                   // Meeting
                                   return (
                                     <td key={dateStr} className={`py-4 px-3 text-center ${holidayTdCls}`}>
                                       <button
                                         onClick={() => setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: "Meeting di Luar",
                                           reason: reasonText || ""
                                         })}
                                         className="min-w-[64px] h-8 px-2 rounded-xl bg-slate-950 text-white text-[10px] font-bold flex items-center justify-center transition cursor-pointer mx-auto shadow-sm hover:scale-105 hover:bg-slate-800"
                                         title="Meeting di Luar (Klik untuk melihat detail)"
                                       >
                                        Meeting
                                       </button>
                                     </td>
                                   );
                                 }
                               }

                               return (
                                 <td key={dateStr} className={`py-4 px-3 text-center ${holidayTdCls}`}>
                                   <div className="relative inline-flex items-center justify-center group">
                                     <button
                                       type="button"
                                       onClick={() => handleToggleAttendance(worker.id, dateStr)}
                                       onContextMenu={(e) => {
                                         e.preventDefault();
                                         setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: isChecked ? "Hadir" : "Absen",
                                           reason: reasonText || ""
                                         });
                                       }}
                                       className={`w-8 h-8 rounded-xl border flex items-center justify-center transition cursor-pointer ${
                                         isChecked
                                           ? "bg-emerald-600 border-transparent text-white shadow-xs hover:bg-emerald-700"
                                           : hInfo.isRedDate
                                           ? "border-rose-300 hover:border-rose-400 bg-white/90 text-rose-300 hover:text-rose-500"
                                           : "border-slate-300 hover:border-slate-400 bg-white text-slate-300 hover:text-slate-500"
                                       }`}
                                       title={`${isChecked ? 'Hadir' : hInfo.isRedDate ? (hInfo.reason || 'Tanggal Merah') : 'Absen'} (Klik langsung untuk ubah Hadir/Absen, klik kanan atau titik opsi untuk Sakit/Izin/Cuti/Meeting)`}
                                     >
                                       <svg className="w-5.5 h-5.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3">
                                         <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                       </svg>
                                     </button>
                                     <button
                                       type="button"
                                       onClick={(e) => {
                                         e.stopPropagation();
                                         setManageStatusModal({
                                           workerId: worker.id,
                                           workerName: worker.name,
                                           date: dateStr,
                                           status: isChecked ? "Hadir" : "Absen",
                                           reason: reasonText || ""
                                         });
                                       }}
                                       className="opacity-0 group-hover:opacity-100 absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-full bg-slate-700 text-white text-[9px] font-bold flex items-center justify-center transition hover:scale-110 shadow-xs cursor-pointer z-10"
                                       title="Opsi status Sakit, Izin, Cuti, Meeting"
                                     >
                                       &vellip;
                                     </button>
                                   </div>
                                 </td>
                               );
                             })}

                            <td className="py-4 px-4 text-center font-bold font-display text-slate-800">
                              {totalDaysPresent} Hari
                            </td>
                            
                            <td className="py-4 px-4 text-right font-bold font-mono text-slate-900">
                              Rp {(totalDaysPresent * (rec?.dailyAllowance || globalAllowance)).toLocaleString("id-ID")}
                            </td>

                            <td className="py-3.5 px-3 text-center">
                              {signatures[worker.id] ? (
                                <button
                                  type="button"
                                  onClick={() => setShowSignatureModal(true)}
                                  className="group inline-flex flex-col items-center gap-0.5 p-1 hover:bg-indigo-50/80 rounded-lg border border-emerald-200 bg-emerald-50/50 transition cursor-pointer"
                                  title="Paraf sah tersimpan (Klik untuk melihat atau mengubah di Studio Paraf)"
                                >
                                  <img 
                                    src={signatures[worker.id]} 
                                    alt="Paraf" 
                                    className="h-5 max-w-[65px] object-contain mix-blend-multiply" 
                                  />
                                  <span className="text-[9px] font-extrabold text-emerald-700 flex items-center gap-0.5">
                                    <Check className="w-2.5 h-2.5" /> Sah
                                  </span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setShowSignatureModal(true)}
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-indigo-700 bg-slate-100 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 px-2.5 py-1 rounded-lg transition cursor-pointer"
                                  title="Goreskan paraf digital untuk karyawan ini"
                                >
                                  <PenTool className="w-3 h-3 text-slate-400 group-hover:text-indigo-600" />
                                  <span>✍️ Paraf</span>
                                </button>
                              )}
                            </td>

                            <td className="py-4 px-4 text-center">
                              <div className="flex justify-center gap-1 text-xs">
                                <button 
                                  onClick={() => handleToggleAllForWorker(worker.id, true)}
                                  className="text-[10px] text-indigo-700 hover:bg-indigo-50 border border-indigo-100 rounded px-1.5 py-1 cursor-pointer"
                                >
                                  Penuh
                                </button>
                                <button 
                                  onClick={() => handleToggleAllForWorker(worker.id, false)}
                                  className="text-[10px] text-slate-500 hover:bg-slate-100 border border-slate-200 rounded px-1.5 py-1 cursor-pointer"
                                >
                                  Kosong
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

            </div>

            {/* PAST SUBMITTED REPORTS LOG (WEEKLY REPORTS ACCORDION) */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
              {(() => {
                // Deduplikasi per periode dan urutkan dari periode TERBARU ke TERLAMA (Newest to Oldest)
                const sortedWeeklyReports = deduplicateWeeklyReports(weeklyReports);

                // Tampilkan 3 periode terbaru atau semua periode yang dapat discroll
                const displayedReports = reportDisplayMode === 'last3' && sortedWeeklyReports.length > 3
                  ? sortedWeeklyReports.slice(0, 3)
                  : sortedWeeklyReports;

                const last3Ids = new Set(sortedWeeklyReports.slice(0, 3).map(r => r.id));

                return (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
                      <div>
                        <h3 className="text-base font-bold text-slate-900 font-display flex items-center gap-2">
                          <FileCheck className="w-5 h-5 text-indigo-600" />
                          <span>Riwayat Laporan Jumat (Terbaru &rarr; Terlama)</span>
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Setiap periode tersimpan satu kali tanpa duplikasi data, berurutan dari periode terbaru ke terlama, dan terintegrasi otomatis ke Google Drive.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {/* Tombol Salin Data Absen dari Drive / Arsip File */}
                        <button
                          type="button"
                          onClick={() => setIsCopyAttendanceModalOpen(true)}
                          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                          title="Buka menu salin data absen dari Google Drive atau arsip riwayat"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Salin Data Absen dari Drive / Arsip</span>
                        </button>

                        {/* Tombol Deteksi Semua Minggu dari Database */}
                        <button
                          type="button"
                          onClick={handleRecoverAllHistoricalReports}
                          disabled={isCopyingData}
                          className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition flex items-center gap-1.5 cursor-pointer border border-slate-300"
                          title="Deteksi dan tampilkan seluruh minggu kehadiran yang tersimpan di database"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isCopyingData ? 'animate-spin' : ''}`} />
                          <span>Deteksi Semua Minggu</span>
                        </button>

                        {/* TOGGLE 3 TERAKHIR vs SEMUA PERIODE */}
                        {sortedWeeklyReports.length > 3 && (
                          <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
                            <button
                              type="button"
                              onClick={() => setReportDisplayMode('last3')}
                              className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${
                                reportDisplayMode === 'last3'
                                  ? 'bg-white text-indigo-800 shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              3 Periode Terbaru
                            </button>
                            <button
                              type="button"
                              onClick={() => setReportDisplayMode('all')}
                              className={`px-2.5 py-1 rounded-md font-bold transition cursor-pointer ${
                                reportDisplayMode === 'all'
                                  ? 'bg-white text-indigo-800 shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Semua ({sortedWeeklyReports.length}) Scroll
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    
                    {displayedReports.length === 0 ? (
                      <div className="text-center py-6 text-slate-400 text-xs text-balance">
                        Tidak ada riwayat submission mingguan sebelumnya. Laporan baru akan log di sini setiap Anda menekan tombol "Kirim Laporan Uang Makan Jumat".
                      </div>
                    ) : (
                      <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1.5 scrollbar-thin">
                        {displayedReports.map((report, idx) => {
                          const matchedWorkers = report.records.length;
                          const reportDates = getDatesForWeekStart(report.weekStartDate);
                          const totalCost = report.records.reduce((sum, r) => {
                            const presentDays = reportDates.filter(k => r.attendance?.[k] && (!r.customStatus || (r.customStatus[k] !== "Meeting" && r.customStatus[k] !== "Izin" && r.customStatus[k] !== "Sakit"))).length;
                            return sum + (presentDays * (r.dailyAllowance || globalAllowance || 25000));
                          }, 0);
                          const isRecent3 = last3Ids.has(report.id);

                          return (
                            <div key={report.id} className={`p-4 bg-slate-50 border rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4 transition ${
                              isRecent3 ? 'border-indigo-200 bg-indigo-50/20' : 'border-slate-200'
                            }`}>
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] font-mono font-black text-slate-400">
                                    #{idx + 1}
                                  </span>
                                  <span className="text-xs font-mono font-bold bg-indigo-100 text-indigo-800 px-2.5 py-0.5 rounded-md">{report.id}</span>
                                  <span className="text-xs text-slate-600 font-bold">Periode: {report.weekStartDate} s/d {report.weekEndDate}</span>
                                  {isRecent3 && (
                                    <span className="text-[9px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full border border-amber-200">
                                      3 Periode Terbaru
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-500 mt-1.5">
                                  Dilaporkan pada: <strong className="text-slate-800">{new Date(report.submittedAt || "").toLocaleString("id-ID")}</strong> 
                                  &bull; Karyawan: <strong className="text-slate-800">{matchedWorkers} orang</strong>
                                  &bull; Total Pengeluaran: <strong className="text-slate-800">Rp {totalCost.toLocaleString("id-ID")}</strong>
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                {report.pdfDriveUrl && (
                                  <a
                                    href={report.pdfDriveUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 transition font-semibold"
                                    title="Buka Berkas PDF Resmi di Google Drive"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>Di Drive</span>
                                  </a>
                                )}

                                {/* TOMBOL TUNGGAL OPSI LAPORAN */}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (selectedReportForAction?.id === report.id) {
                                      setSelectedReportForAction(null);
                                      return;
                                    }
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const screenHeight = window.innerHeight;
                                    const screenWidth = window.innerWidth;

                                    if (screenWidth < 640) {
                                      setActionMenuPosition({ isCentered: true, right: 0 });
                                    } else {
                                      const menuHeight = 290;
                                      const opensUpwards = (screenHeight - rect.bottom) < menuHeight && rect.top > menuHeight;
                                      const right = Math.max(16, screenWidth - rect.right);
                                      
                                      if (opensUpwards) {
                                        setActionMenuPosition({
                                          bottom: screenHeight - rect.top + 6,
                                          right,
                                        });
                                      } else {
                                        setActionMenuPosition({
                                          top: Math.min(rect.bottom + 6, screenHeight - menuHeight - 16),
                                          right,
                                        });
                                      }
                                    }
                                    setSelectedReportForAction(report);
                                  }}
                                  className={`border text-xs px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition cursor-pointer font-bold ${
                                    selectedReportForAction?.id === report.id
                                      ? 'bg-indigo-50 border-indigo-400 text-indigo-700 shadow-xs'
                                      : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700 shadow-2xs hover:border-slate-400'
                                  }`}
                                  title="Pilihan Aksi Laporan (Cetak, Unduh, Google Drive, Spreadsheet, dll.)"
                                >
                                  <MoreVertical className="w-3.5 h-3.5 text-slate-600" />
                                  <span>Opsi</span>
                                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${selectedReportForAction?.id === report.id ? 'rotate-180' : ''}`} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* FLOATING ACTION MENU DI LAYER PALING ATAS (Z-INDEX TERTINGGI, DI LUAR CONTAINER SCROLL SEHINGGA TIDAK TERPOTONG) */}
                    {selectedReportForAction && (
                      <div className="fixed inset-0 z-[9990] pointer-events-auto">
                        {/* Latar Belakang Transparan untuk Menutup Menu saat Klik Di Luar */}
                        <div 
                          className="fixed inset-0 bg-black/25 backdrop-blur-[1px] transition-opacity"
                          onClick={() => setSelectedReportForAction(null)}
                        />

                        {/* Box Menu Opsi */}
                        <div 
                          onClick={(e) => e.stopPropagation()}
                          style={actionMenuPosition?.isCentered ? undefined : {
                            position: 'fixed',
                            top: actionMenuPosition?.top !== undefined ? `${actionMenuPosition.top}px` : undefined,
                            bottom: actionMenuPosition?.bottom !== undefined ? `${actionMenuPosition.bottom}px` : undefined,
                            right: `${actionMenuPosition?.right || 16}px`,
                          }}
                          className={actionMenuPosition?.isCentered 
                            ? "fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[9999] w-[90vw] max-w-xs bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden divide-y divide-slate-100 animate-in fade-in zoom-in-95 duration-150"
                            : "z-[9999] w-64 bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden divide-y divide-slate-100 animate-in fade-in zoom-in-95 duration-100"
                          }
                        >
                          {/* Header Opsi */}
                          <div className="px-3.5 py-2.5 bg-slate-50 flex items-center justify-between border-b border-slate-100">
                            <div className="min-w-0 pr-2">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] font-mono font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded">
                                  #{selectedReportForAction.id}
                                </span>
                                <span className="text-xs font-bold text-slate-800">
                                  Opsi Laporan
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-500 font-medium truncate mt-0.5">
                                {selectedReportForAction.weekStartDate} s/d {selectedReportForAction.weekEndDate}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSelectedReportForAction(null)}
                              className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-200/60 transition cursor-pointer shrink-0"
                              title="Tutup Menu"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Dokumen PDF */}
                          <div className="py-1">
                            <button
                              type="button"
                              onClick={() => {
                                const rep = selectedReportForAction;
                                setSelectedReportForAction(null);
                                printWeeklyReportPDF(rep, workers, signatures);
                              }}
                              className="w-full text-left px-3.5 py-2 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                            >
                              <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                              <div>
                                <div>Cetak PDF</div>
                                <div className="text-[10px] text-slate-400 font-normal">Cetak berkas fisik langsung</div>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={async () => {
                                const rep = selectedReportForAction;
                                setSelectedReportForAction(null);
                                try {
                                  const { generateWeeklyReportPDFBlob } = await import('../lib/attendanceSheetGenerator');
                                  const blob = await generateWeeklyReportPDFBlob(rep, workers, signatures);
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = `Rekap_Uang_Makan_${rep.weekStartDate}_s.d._${rep.weekEndDate}.pdf`;
                                  document.body.appendChild(a);
                                  a.click();
                                  document.body.removeChild(a);
                                  setTimeout(() => URL.revokeObjectURL(url), 5000);
                                } catch (e) {
                                  printWeeklyReportPDF(rep, workers, signatures);
                                }
                              }}
                              className="w-full text-left px-3.5 py-2 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                            >
                              <Download className="w-4 h-4 text-indigo-600 shrink-0" />
                              <div>
                                <div>Unduh PDF</div>
                                <div className="text-[10px] text-slate-400 font-normal">Simpan berkas ke perangkat</div>
                              </div>
                            </button>
                          </div>

                          {/* Cloud Drive & Spreadsheet */}
                          <div className="py-1">
                            {selectedReportForAction.pdfDriveUrl ? (
                              <a
                                href={selectedReportForAction.pdfDriveUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={() => setSelectedReportForAction(null)}
                                className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 text-emerald-800 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                              >
                                <ExternalLink className="w-4 h-4 text-emerald-600 shrink-0" />
                                <div>
                                  <div>Buka PDF di Drive</div>
                                  <div className="text-[10px] text-emerald-600/70 font-normal">Tersimpan di Google Drive</div>
                                </div>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  const rep = selectedReportForAction;
                                  setSelectedReportForAction(null);
                                  try {
                                    const res = await googleDriveAutoBackup.backupWeeklyAttendanceReport(rep, workers, signatures);
                                    if (res.success && res.url) {
                                      const updated = weeklyReports.map(r => r.id === rep.id ? { ...r, pdfDriveUrl: res.url } : r);
                                      setWeeklyReports(updated);
                                      try {
                                        localStorage.setItem("laporan_uang_makan_log", JSON.stringify(updated));
                                        localStorage.setItem("weekly_reports_nmsa", JSON.stringify(updated));
                                        localStorage.setItem("weekly_reports", JSON.stringify(updated));
                                      } catch (e) {}
                                      await syncStateToServer(
                                        workers,
                                        attendanceRecords,
                                        updated,
                                        pettyCashReports,
                                        attendancePin,
                                        signatures,
                                        pettyCashHolders,
                                        attendanceLogs,
                                        waMethod,
                                        autoReminderHour
                                      );
                                      alert("✓ Berkas PDF laporan berhasil diunggah ke Google Drive!");
                                    } else {
                                      alert("Gagal mengunggah ke Google Drive: " + (res.error || "Pastikan Google Drive terhubung"));
                                    }
                                  } catch (e: any) {
                                    alert("Gagal mengunggah: " + (e.message || String(e)));
                                  }
                                }}
                                className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                              >
                                <CloudUpload className="w-4 h-4 text-emerald-600 shrink-0" />
                                <div>
                                  <div>Unggah PDF ke Drive</div>
                                  <div className="text-[10px] text-slate-400 font-normal">Arsipkan otomatis ke Cloud Drive</div>
                                </div>
                              </button>
                            )}

                            {selectedReportForAction.sheetsUrl ? (
                              <a
                                href={selectedReportForAction.sheetsUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={() => setSelectedReportForAction(null)}
                                className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 text-emerald-800 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                              >
                                <Globe className="w-4 h-4 text-emerald-600 shrink-0" />
                                <div>
                                  <div>Buka Google Sheets</div>
                                  <div className="text-[10px] text-emerald-600/70 font-normal">Lihat tabel spreadsheet</div>
                                </div>
                              </a>
                            ) : (
                              isDriveConnected && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const rep = selectedReportForAction;
                                    setSelectedReportForAction(null);
                                    try {
                                      await executeWithAutoRefreshToken(async (tok) => {
                                        const sheetTitle = `Rekap Uang Makan Mingguan (${rep.weekStartDate} s/d ${rep.weekEndDate})`;
                                        const headers = ["No.", "Nama Karyawan", "Jabatan", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Total Hadir", "Tarif Harian (Rp)", "Total Uang Makan (Rp)"];
                                        const workerMap = new Map<string, Worker>(workers.map((w) => [w.id, w]));
                                        const rows = rep.records.map((rec, index) => {
                                          const w = workerMap.get(rec.workerId);
                                          let totalHadir = 0;
                                          const reportDates = getDatesForWeekStart(rep.weekStartDate);
                                          const dayStates = reportDates.map((date) => {
                                            const hasAtt = rec.attendance[date] || false;
                                            if (hasAtt) totalHadir++;
                                            return hasAtt ? "Hadir" : "Absen";
                                          });
                                          return [
                                            index + 1,
                                            w?.name || "Karyawan",
                                            w?.role || "-",
                                            ...dayStates,
                                            totalHadir,
                                            rec.dailyAllowance,
                                            totalHadir * rec.dailyAllowance
                                          ];
                                        });
                                        const sheetResult = await exportAttendanceToGoogleSheet(
                                          tok,
                                          sheetTitle,
                                          headers,
                                          rows
                                        );
                                        setWeeklyReports(weeklyReports.map(lg => lg.id === rep.id ? { ...lg, sheetsUrl: sheetResult.spreadsheetUrl } : lg));
                                        alert("Sukses sinkronisasi rekap ke dokumen Google Spreadsheet baru!");
                                      });
                                    } catch (err: any) {
                                      handleDriveError(err);
                                    }
                                  }}
                                  className="w-full text-left px-3.5 py-2 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                                >
                                  <Globe className="w-4 h-4 text-indigo-600 shrink-0" />
                                  <div>
                                    <div>Sync ke Sheets</div>
                                    <div className="text-[10px] text-slate-400 font-normal">Buat spreadsheet baru di Drive</div>
                                  </div>
                                </button>
                              )
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                const rep = selectedReportForAction;
                                setSelectedReportForAction(null);
                                handleUpdateWeeklyReport(rep);
                              }}
                              className="w-full text-left px-3.5 py-2 hover:bg-amber-50 text-slate-700 hover:text-amber-700 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                            >
                              <RefreshCw className="w-4 h-4 text-amber-600 shrink-0" />
                              <div>
                                <div>Perbarui Data</div>
                                <div className="text-[10px] text-slate-400 font-normal">Sinkronkan ulang data absen saat ini</div>
                              </div>
                            </button>
                          </div>

                          {/* Hapus */}
                          <div className="py-1">
                            <button
                              type="button"
                              onClick={() => {
                                const rep = selectedReportForAction;
                                setSelectedReportForAction(null);
                                handleRemoveWeeklyReport(rep.id);
                              }}
                              className="w-full text-left px-3.5 py-2 hover:bg-rose-50 text-rose-600 flex items-center gap-2.5 transition font-semibold cursor-pointer"
                            >
                              <Trash className="w-4 h-4 text-rose-500 shrink-0" />
                              <div>
                                <div>Hapus Laporan</div>
                                <div className="text-[10px] text-rose-400 font-normal">Hapus catatan dari riwayat</div>
                              </div>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* MODAL STUDIO TANDA TANGAN & PARAF ONLINE */}
            <OnlineSignatureModal
              isOpen={showSignatureModal}
              onClose={() => setShowSignatureModal(false)}
              workers={stableWeekWorkers}
              signatures={signatures}
              onSaveSignature={handleSaveSignature}
              onBatchAutoSignAll={handleBatchAutoSignAll}
              weekStart={weekStart}
              weekEnd={weekEnd}
            />

          </div>
        )}

        {/* TAB 2: PETTY CASH PDF OCR PARSER TO EXCEL AND GOOGLE DRIVE */}
        {activeTab === "pettycash" && (
          <div className="space-y-6" id="pettycash_tab_view">
            
            {/* SUB-MENU SELECTION */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="space-y-0.5 text-left">
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <span>📂 Menu Analisis Dokumen AI</span>
                </h3>
                <p className="text-[11px] text-slate-500">Pilih jenis dokumen keuangan yang ingin Anda proses dan konversikan ke file Excel otomatis.</p>
              </div>
              <div className="flex bg-slate-100 p-1 rounded-xl w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setActiveSubTab("pettycash")}
                  className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                    activeSubTab === "pettycash"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-blue-600" />
                  <span>Petty Cash / Kas Kecil</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubTab("bankstatement")}
                  className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                    activeSubTab === "bankstatement"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Rekening Koran Bank</span>
                </button>
              </div>
            </div>

            {activeSubTab === "pettycash" && (
              <div className="space-y-6">
                {/* BRAND NEW PREMIUM PORTFOLIO DASHBOARD PANEL */}
                <div className="bg-slate-900 text-white rounded-2xl border border-slate-800 p-6 shadow-xl space-y-6">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
                  {/* Left Side: Header & Context */}
                  <div className="space-y-1">
                    <span className="text-[10px] font-mono font-extrabold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2.5 py-1 rounded-full uppercase tracking-widest">
                      Pertanggungjawaban Finansial Lapangan
                    </span>
                    <h2 className="text-xl font-extrabold font-display tracking-tight text-white mt-2">
                      Buku Pembukuan Kas Kecil (Petty Cash) Per Karyawan
                    </h2>
                    <p className="text-xs text-slate-400 max-w-xl">
                      Riwayat kwitansi & petty cash dikelompokkan secara terpisah untuk setiap pemegang dana taktis. Ubah pemegang laporan di menu panel sebelah kiri untuk menganalisis dan menghitung otomatis data masing-masing secara transparan.
                    </p>
                  </div>
                </div>

                {/* Grid stats cards */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-800">
                  <div className="bg-slate-950/50 border border-slate-800/80 rounded-xl p-4">
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Total Penerimaan Kas ({selectedUploadHolder})</span>
                    <span className="text-base font-bold text-emerald-400 block mt-1">
                      Rp {combinedIncome.toLocaleString("id-ID")}
                    </span>
                  </div>

                  <div className="bg-slate-950/50 border border-slate-800/80 rounded-xl p-4">
                    <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Total Pengeluaran Kas ({selectedUploadHolder})</span>
                    <span className="text-base font-bold text-rose-400 block mt-1">
                      Rp {combinedExpense.toLocaleString("id-ID")}
                    </span>
                  </div>

                  <div className={`rounded-xl p-4 border ${combinedBalance < 0 ? 'bg-red-950/30 border-red-800/80 text-red-200' : 'bg-indigo-950/30 border-indigo-800/80 text-indigo-100'}`}>
                    <span className="text-[10px] font-semibold uppercase tracking-wider block">Sisa Saldo Kas Terakhir ({selectedUploadHolder})</span>
                    <span className="text-lg font-extrabold block mt-1">
                      Rp {combinedBalance.toLocaleString("id-ID")}
                    </span>
                    
                    {/* Accumulated list for each holder */}
                    <div className="mt-3 pt-2.5 border-t border-slate-800/60 space-y-1.5 text-xs text-left">
                      <div className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Saldo Terakhir Tiap Pemegang:</div>
                      <div className="space-y-1 max-h-[100px] overflow-y-auto pr-1 scrollbar-thin">
                        {holderBalances.map(hb => (
                          <div key={hb.name} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className={`font-medium ${hb.name === selectedUploadHolder ? "text-indigo-300 font-bold" : "text-slate-300"}`}>
                              👤 {hb.name} {hb.name === selectedUploadHolder && "★"}
                            </span>
                            <span className={`font-mono font-bold ${hb.balance < 0 ? "text-rose-400" : "text-emerald-400"}`}>
                              Rp {hb.balance.toLocaleString("id-ID")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                
                {/* LEFT AREA: UPLOADER & WORKSPACE HISTORY */}
                <div className="lg:col-span-4 space-y-6">
                  
                  {/* FILE UPLOAD CARD */}
                  <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
                    
                    <h3 className="text-base font-bold text-slate-900 font-display mb-2 flex items-center gap-1.5">
                      <CloudUpload className="w-5 h-5 text-indigo-600" />
                      <span>Upload PDF Petty Cash</span>
                    </h3>
                    <p className="text-xs text-slate-500 mb-4 text-balance">
                      Unggah file laporan PDF atau JPG petty cash untuk membaca otomatis setiap transaksi menggunakan kecerdasan Gemini AI.
                    </p>

                    {/* Petty Cash Holder Selector */}
                    <div className="mb-4 space-y-1">
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-bold text-slate-700">Pilih & Sortir Pemegang Petty Cash:</label>
                        <button
                          type="button"
                          onClick={() => setIsHoldersModalOpen(true)}
                          className="text-[11px] font-bold text-amber-700 hover:text-amber-800 flex items-center gap-1 cursor-pointer hover:underline"
                        >
                          <Users className="w-3 h-3 text-amber-600" />
                          <span>Kelola Master List</span>
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <select
                          value={selectedUploadHolder}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSelectedUploadHolder(val);
                            // Auto select first report of that holder if any
                            const holderReports = pettyCashReports.filter(r => val === 'semua' || (r.summary?.workerName || '').trim().toLowerCase() === val.trim().toLowerCase());
                            if (holderReports.length > 0) {
                              setActiveWorkspaceReport(holderReports[0]);
                            } else {
                              setActiveWorkspaceReport(null);
                            }
                          }}
                          className="flex-1 bg-slate-100 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                        >
                          <option value="semua">🌐 Semua Pemegang Petty Cash</option>
                          {pettyCashHolders.map((holder) => (
                            <option key={holder} value={holder}>👤 {holder}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => setIsHoldersModalOpen(true)}
                          className="px-3 py-2 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 text-amber-900 rounded-xl text-xs font-bold transition flex items-center gap-1 shrink-0 cursor-pointer"
                          title="Kelola Master List Pemegang Petty Cash"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Kelola</span>
                        </button>
                      </div>
                    </div>
    
                    {/* Drag and Drop Zone */}
                    <div className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-indigo-500 transition relative bg-slate-50/50">
                      <input
                        type="file"
                        accept="application/pdf,image/*"
                        onChange={handleFileChange}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                      <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                      <p className="text-xs font-semibold text-slate-700">Tarik berkas ke sini atau Klik untuk memilih</p>
                      <p className="text-[10px] text-slate-500 mt-1">PDF, PNG, JPG maks 10MB</p>
                    </div>

                {fileToUpload && (
                  <div className="mt-4 p-3 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-indigo-950 truncate max-w-[200px]">{fileToUpload.name}</div>
                      <div className="text-[10px] text-slate-500">{(fileToUpload.size / 1024).toFixed(1)} KB</div>
                    </div>
                    <button onClick={() => setFileToUpload(null)} className="text-xs text-red-500 hover:underline cursor-pointer">
                      Urung
                    </button>
                  </div>
                )}

                {parseError && (
                  <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-1.5 text-xs text-red-800">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div>{parseError}</div>
                  </div>
                )}

                <button
                  onClick={handleUploadAndParse}
                  disabled={isParsing || !fileToUpload}
                  className={`w-full mt-4 font-bold text-xs py-2.5 rounded-xl border flex items-center justify-center gap-2 transition duration-200 ${
                    isParsing 
                      ? "bg-slate-100 text-slate-400 cursor-not-allowed border-slate-200"
                      : "bg-indigo-600 hover:bg-indigo-700 text-white border-transparent cursor-pointer shadow-sm shadow-indigo-100"
                  }`}
                >
                  {isParsing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Menganalisis dengan AI...</span>
                    </>
                  ) : (
                    <>
                      <FileCheck className="w-4 h-4" />
                      <span>Ekstrak Petty Cash PDF</span>
                    </>
                  )}
                </button>

                <div className="mt-4 text-[10px] text-slate-500 bg-slate-50 p-2.5 rounded-lg border border-slate-150 flex items-start gap-1.5 leading-relaxed">
                  <span>💡</span>
                  <span><strong>Tip:</strong> Pindai atau unggah struk kwitansi digital (format PDF atau Gambar JPG/PNG). AI akan mengekstrak tanggal, deskripsi, kategori, nominal, dan nama karyawan secara otomatis.</span>
                </div>

              </div>

              {/* KELOLA PEMEGANG PETTY CASH CARD */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
                <h3 className="text-sm font-bold text-slate-900 font-display mb-2 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-indigo-600" />
                  <span>Kelola Pemegang Petty Cash</span>
                </h3>
                <p className="text-[11px] text-slate-500 mb-4">
                  Tambahkan pemegang laporan petty cash baru untuk dikaitkan saat upload laporan PDF/Gambar kwitansi di atas.
                </p>

                <div className="space-y-3">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Nama pemegang baru..."
                      id="new_holder_input"
                      className="flex-1 bg-slate-50 border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const target = e.currentTarget;
                          const newHolderName = target.value.trim();
                          if (newHolderName !== "") {
                            if (pettyCashHolders.includes(newHolderName)) {
                              alert("Nama pemegang ini sudah terdaftar.");
                              return;
                            }
                            setPettyCashHolders([...pettyCashHolders, newHolderName]);
                            setSelectedUploadHolder(newHolderName);
                            target.value = "";
                          }
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const input = document.getElementById("new_holder_input") as HTMLInputElement;
                        if (input && input.value.trim() !== "") {
                          const newHolderName = input.value.trim();
                          if (pettyCashHolders.includes(newHolderName)) {
                            alert("Nama pemegang ini sudah terdaftar.");
                            return;
                          }
                          setPettyCashHolders([...pettyCashHolders, newHolderName]);
                          setSelectedUploadHolder(newHolderName);
                          input.value = "";
                        }
                      }}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-3 py-1.5 rounded-xl transition cursor-pointer flex items-center justify-center shrink-0"
                    >
                      Tambah
                    </button>
                  </div>

                  <div className="border-t border-slate-100 pt-3">
                    <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider mb-2">Daftar Pemegang Saat Ini:</div>
                    <div className="flex flex-wrap gap-1.5 max-h-[110px] overflow-y-auto pr-1">
                      {pettyCashHolders.map((holder) => (
                        <div key={holder} className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-[10px] font-semibold text-slate-700 flex items-center gap-1.5">
                          <span>{holder}</span>
                          {holder !== "Suryo Pranoto" && (
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm(`Hapus ${holder} dari daftar pemegang?`)) {
                                  setPettyCashHolders(pettyCashHolders.filter(h => h !== holder));
                                }
                              }}
                              className="text-slate-400 hover:text-red-500 font-bold font-sans hover:bg-slate-200 rounded px-0.5 cursor-pointer text-xs"
                            >
                              &times;
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* REPORT HISTORY LIST */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
                
                <h3 className="text-sm font-bold text-slate-900 font-display mb-3">
                  Riwayat Kwitansi / Petty Cash PDF ({filteredReports.length})
                </h3>

                {filteredReports.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    Belum ada laporan petty cash untuk {selectedUploadHolder}.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                    {filteredReports.map((report) => (
                      <div
                        key={report.id}
                        onClick={() => setActiveWorkspaceReport(report)}
                        className={`w-full text-left p-2.5 rounded-xl border transition flex items-start gap-2.5 cursor-pointer group ${
                          activeWorkspaceReport?.id === report.id
                            ? "bg-slate-900 border-transparent text-white"
                            : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-900"
                        }`}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            setActiveWorkspaceReport(report);
                          }
                        }}
                      >
                        <FileText className={`w-4 h-4 shrink-0 mt-0.5 ${activeWorkspaceReport?.id === report.id ? "text-indigo-400" : "text-indigo-600"}`} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1">
                            <div className={`text-xs font-semibold truncate ${activeWorkspaceReport?.id === report.id ? "text-white" : "text-slate-900"}`}>
                              {report.summary.workerName || "Karyawan Lapangan"}
                            </div>
                            <button
                              onClick={(e) => handleDeletePettyCashReport(report.id, e)}
                              className={`p-1 rounded-sm hover:bg-red-500/10 hover:text-red-500 transition cursor-pointer ${
                                activeWorkspaceReport?.id === report.id
                                  ? "text-slate-400 hover:text-red-400"
                                  : "text-slate-400 opacity-0 group-hover:opacity-100 focus:opacity-100"
                              }`}
                              title="Hapus riwayat laporan"
                            >
                              <Trash className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className={`text-[10px] truncate max-w-[190px] ${activeWorkspaceReport?.id === report.id ? "text-slate-400" : "text-slate-500"}`}>
                            {report.fileName}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1.5">
                            <span className="text-[9px] bg-indigo-500/10 text-indigo-400 font-bold px-1.5 py-0.5 rounded">
                              {report.summary.reportMonth}
                            </span>
                            <span className={`text-[9px] ${activeWorkspaceReport?.id === report.id ? "text-slate-300" : "text-slate-500"}`}>
                              Rp {report.summary.totalExpense.toLocaleString("id-ID")}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

              </div>

            </div>

            {/* RIGHT AREA: THE EXCEL & WORKSPACE COMPILER */}
            <div className="lg:col-span-8">
              {activeWorkspaceReport ? (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                  
                  {/* WORKSPACE HEADER */}
                  <div className="p-6 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                      <div className="text-xs font-mono font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-md inline-block mb-1.5">
                        WORKSPACE EDITOR : {activeWorkspaceReport.id}
                      </div>
                      <h3 className="text-lg font-bold font-display text-slate-900 tracking-tight flex items-center gap-1.5">
                        <span>Laporan Petty Cash: </span>
                        <span className="text-indigo-600 underline decoration-indigo-200">{activeWorkspaceReport.summary.reportMonth || "Semua Periode"}</span>
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">Berkas Asal: <strong className="text-slate-700">{activeWorkspaceReport.fileName}</strong></p>

                      {/* Display linked Voucher HO & File Attachments */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {linkedSub && (
                          <span className="text-[11px] font-mono bg-violet-100 text-violet-800 border border-violet-200 px-2 py-1 rounded-md font-bold flex items-center gap-1">
                            <span>Voucher HO #{linkedSub.kode}</span>
                          </span>
                        )}

                        {activeReportAttachedFiles.length > 0 ? (
                          activeReportAttachedFiles.map((fileItem, idx) => (
                            <a
                              key={idx}
                              href={fileItem.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-950 border border-amber-300 rounded-lg text-xs font-bold transition shadow-3xs"
                              title={`Buka ${fileItem.name}`}
                            >
                              <Paperclip className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                              <span className="truncate max-w-[180px]">{fileItem.name}</span>
                              <ExternalLink className="w-3 h-3 text-amber-700 shrink-0" />
                            </a>
                          ))
                        ) : (
                          <span className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-md font-medium inline-flex items-center gap-1">
                            <AlertCircle size={12} /> Belum ada berkas lampiran terhubung
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        onClick={() => handlePostReportToVoucherHO(activeWorkspaceReport)}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-lg flex items-center gap-1.5 transition cursor-pointer shadow-sm shadow-emerald-100"
                        title="Posting dokumen PDF/Kwitansi ini menjadi Voucher HO baru"
                      >
                        <FileCheck className="w-4 h-4" />
                        <span>Posting ke Voucher HO</span>
                      </button>

                      <button
                        onClick={handleSaveWorkspaceToGoogleDrive}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2 rounded-lg flex items-center gap-1.5 transition cursor-pointer shadow-sm shadow-indigo-100"
                      >
                        <CloudUpload className="w-4 h-4" />
                        <span>{isDriveConnected ? "Simpan ke Cloud Drive" : "Hubungkan & Simpan ke Drive"}</span>
                      </button>

                      <button
                        onClick={handleLocalDownloadPettyCash}
                        className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-250 text-xs font-bold px-4 py-2 rounded-lg flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>Unduh Excel (.xlsx)</span>
                      </button>
                    </div>
                  </div>

                  {/* SUMMARY CARDS OF EXTRACED DOC */}
                  {(() => {
                    const txs = activeWorkspaceReport.transactions;
                    const firstTx = txs[0];
                    const isSisaSaldo = firstTx && (
                      firstTx.description.toLowerCase().includes("sisa") || 
                      firstTx.description.toLowerCase().includes("awal") || 
                      firstTx.description.toLowerCase().includes("sebelum")
                    );
                    
                    const saldoAwal = isSisaSaldo 
                      ? (firstTx.type === TransactionType.INCOME ? firstTx.amount : -firstTx.amount) 
                      : 0;

                    const totalIncome = txs
                      .filter((_, idx) => !(idx === 0 && isSisaSaldo))
                      .reduce((sum, tx) => tx.type === TransactionType.INCOME ? sum + tx.amount : sum, 0);

                    const totalExpense = txs
                      .filter((_, idx) => !(idx === 0 && isSisaSaldo))
                      .reduce((sum, tx) => tx.type === TransactionType.EXPENSE ? sum + tx.amount : sum, 0);

                    const saldoAkhir = saldoAwal + totalIncome - totalExpense;

                    const verifiedTxs = txs.filter((t) => t.verified).length;
                    const totalTxs = txs.length;
                    const pctVerified = totalTxs > 0 ? Math.round((verifiedTxs / totalTxs) * 100) : 0;

                    return (
                      <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 border-b border-slate-100 bg-slate-50/40">
                        {/* 1. NAMA PEKERJA */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
                          <div className="text-[10px] font-semibold text-indigo-700 uppercase tracking-wider">Pemegang Pertanggungjawaban</div>
                          <select
                            value={activeWorkspaceReport.summary.workerName || ""}
                            onChange={(e) => {
                              const newName = e.target.value;
                              const updatedReport = {
                                ...activeWorkspaceReport,
                                summary: {
                                  ...activeWorkspaceReport.summary,
                                  workerName: newName
                                }
                              };
                              setActiveWorkspaceReport(updatedReport);
                              setPettyCashReports(pettyCashReports.map(r => r.id === updatedReport.id ? updatedReport : r));
                            }}
                            className="w-full bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 mt-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                          >
                            <option value="">-- Pilih Pemegang Kas --</option>
                            {pettyCashHolders.map((holder) => (
                              <option key={holder} value={holder}>👤 {holder}</option>
                            ))}
                            {activeWorkspaceReport.summary.workerName && !pettyCashHolders.includes(activeWorkspaceReport.summary.workerName) && (
                              <option value={activeWorkspaceReport.summary.workerName}>👤 {activeWorkspaceReport.summary.workerName} (Ekstraksi/Lainnya)</option>
                            )}
                          </select>
                        </div>

                        {/* 2. SALDO AWAL */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
                          <div className="text-[10px] font-semibold text-blue-700 uppercase tracking-wider flex items-center gap-1">
                            <DollarSign className="w-3.5 h-3.5 text-blue-500" />
                            <span>Saldo Awal</span>
                          </div>
                          <div className={`text-sm font-bold mt-1 ${saldoAwal < 0 ? "text-red-600" : "text-slate-900"}`}>
                            Rp {saldoAwal.toLocaleString("id-ID")}
                          </div>
                        </div>

                        {/* 3. TOTAL PEMASUKAN */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
                          <div className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wider flex items-center gap-1">
                            <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
                            <span>Total Pemasukan</span>
                          </div>
                          <div className="text-sm font-bold text-emerald-600 mt-1">Rp {totalIncome.toLocaleString("id-ID")}</div>
                        </div>

                        {/* 4. TOTAL PENGELUARAN */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
                          <div className="text-[10px] font-semibold text-red-700 uppercase tracking-wider flex items-center gap-1">
                            <TrendingDown className="w-3.5 h-3.5 text-red-500" />
                            <span>Total Pengeluaran</span>
                          </div>
                          <div className="text-sm font-bold text-red-600 mt-1">Rp {totalExpense.toLocaleString("id-ID")}</div>
                        </div>

                        {/* 5. SALDO AKHIR */}
                        <div className={`border rounded-xl p-3.5 shadow-2xs ${saldoAkhir < 0 ? "bg-red-50 border-red-200 text-red-900" : "bg-amber-50/50 border-amber-100 text-amber-900"}`}>
                          <div className="text-[10px] font-semibold uppercase tracking-wider">Saldo Akhir</div>
                          <div className="text-sm font-bold mt-1">
                            Rp {saldoAkhir.toLocaleString("id-ID")}
                          </div>
                        </div>

                        {/* 6. STATUS CEKLIS BON */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs flex flex-col justify-between">
                          <div>
                            <div className="text-[10px] font-semibold text-teal-700 uppercase tracking-wider flex items-center gap-1">
                              <FileCheck className="w-3.5 h-3.5 text-teal-500" />
                              <span>Pemeriksaan Bon</span>
                            </div>
                            <div className="text-xs font-bold text-slate-700 mt-1 flex items-center gap-1">
                              <span>{verifiedTxs} / {totalTxs} Cocok</span>
                              <span className="text-[10px] text-teal-600 font-mono font-normal">({pctVerified}%)</span>
                            </div>
                          </div>
                          {totalTxs > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const allVerified = verifiedTxs === totalTxs;
                                const updated = activeWorkspaceReport.transactions.map((t) => ({
                                  ...t,
                                  verified: !allVerified,
                                }));
                                updateWorkspaceReportAndSync({
                                  ...activeWorkspaceReport,
                                  transactions: updated,
                                });
                              }}
                              className="text-[10px] font-bold text-teal-600 hover:text-teal-700 underline text-left mt-1 cursor-pointer transition-colors"
                            >
                              {verifiedTxs === totalTxs ? "Reset Semua" : "Ceklis Semua"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* EDITABLE TRANSACTIONS DATA TABLE */}
                  <div className="p-6">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Tabel Transaksi Lapangan (Bisa Diedit/Ditambah)</h4>
                      <span className="text-[10px] text-indigo-600 bg-indigo-50 font-medium px-2 py-0.5 rounded-full">
                        {activeWorkspaceReport.transactions.length} Baris Transaksi
                      </span>
                    </div>

                    {swapStartIndex !== null && (
                      <div className="mb-4 bg-amber-50/90 border border-amber-200 text-amber-800 rounded-xl p-3 text-xs flex items-center justify-between shadow-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-bold flex items-center gap-1">
                            <span className="h-2 w-2 rounded-full bg-amber-500 animate-ping" />
                            Mode Tukar Posisi Aktif:
                          </span>
                          <span>Klik tombol tukar (<ArrowUpDown className="w-3 h-3 inline" />) pada baris lain atau langsung klik baris mana saja untuk bertukar tempat dengan Baris #{swapStartIndex + 1}.</span>
                        </div>
                        <button 
                          onClick={() => setSwapStartIndex(null)} 
                          className="text-amber-700 hover:text-amber-900 font-bold px-2 py-1 bg-amber-100 hover:bg-amber-200 rounded-lg cursor-pointer transition-colors"
                        >
                          Batal
                        </button>
                      </div>
                    )}

                    {(() => {
                      // Pre-calculate running balances for all rows
                      const runningBalances: number[] = [];
                      let balanceAccumulator = 0;
                      activeWorkspaceReport.transactions.forEach((tx) => {
                        if (tx.type === TransactionType.INCOME) {
                          balanceAccumulator += tx.amount;
                        } else {
                          balanceAccumulator -= tx.amount;
                        }
                        runningBalances.push(balanceAccumulator);
                      });

                      return (
                        <div className="overflow-x-auto border border-slate-200 rounded-xl">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase">
                                <th className="p-3 w-10 text-center">No</th>
                                <th className="p-3 w-28">Tanggal</th>
                                <th className="p-3">Keterangan / Catatan Pengeluaran</th>
                                <th className="p-3 w-32 text-right text-emerald-700">Pemasukan (In)</th>
                                <th className="p-3 w-32 text-right text-red-700">Pengeluaran (Out)</th>
                                <th className="p-3 w-36 text-right">Saldo (Running)</th>
                                <th className="p-3 w-24 text-center text-slate-700">Ceklis Bon</th>
                                <th className="p-3 w-12 text-center">Aksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-medium">
                              {activeWorkspaceReport.transactions.map((tx, index) => {
                                const rowSaldo = runningBalances[index];
                                return (
                                  <tr 
                                    key={index} 
                                    className={`hover:bg-slate-50/30 transition-colors ${
                                      swapStartIndex === index 
                                        ? "bg-amber-50/80 border-y border-amber-300 ring-1 ring-amber-300 ring-inset" 
                                        : swapStartIndex !== null
                                        ? "hover:bg-amber-50/20 cursor-pointer"
                                        : ""
                                    }`}
                                    onClick={() => {
                                      if (swapStartIndex !== null) {
                                        handleSelectSwapRow(index);
                                      }
                                    }}
                                  >
                                    <td className="p-3 text-center text-slate-400 font-mono">{index + 1}</td>
                                    <td className="p-3">
                                      <input
                                        type="text"
                                        value={tx.date}
                                        onChange={(e) => {
                                          const updated = [...activeWorkspaceReport.transactions];
                                          updated[index] = { ...updated[index], date: e.target.value };
                                          updateWorkspaceReportAndSync({ ...activeWorkspaceReport, transactions: updated });
                                        }}
                                        className="w-full bg-transparent py-0.5 border-b border-transparent focus:border-slate-300 focus:outline-none"
                                      />
                                    </td>
                                    <td className="p-3">
                                      <input
                                        type="text"
                                        value={tx.description}
                                        onChange={(e) => {
                                          const updated = [...activeWorkspaceReport.transactions];
                                          updated[index] = { ...updated[index], description: e.target.value };
                                          updateWorkspaceReportAndSync({ ...activeWorkspaceReport, transactions: updated });
                                        }}
                                        className="w-full bg-transparent py-0.5 border-b border-transparent focus:border-slate-300 focus:outline-none font-bold text-slate-800"
                                      />
                                    </td>

                                    
                                    {/* Column 5: Pemasukan */}
                                    <td className="p-3 text-right">
                                      <input
                                        type="number"
                                        placeholder="0"
                                        value={tx.type === TransactionType.INCOME ? (tx.amount || "") : ""}
                                        onChange={(e) => {
                                          const val = parseInt(e.target.value, 10) || 0;
                                          const updated = [...activeWorkspaceReport.transactions];
                                          updated[index] = { 
                                            ...updated[index], 
                                            amount: val, 
                                            type: TransactionType.INCOME 
                                          };
                                          
                                          let inc = 0, exp = 0;
                                          updated.forEach(t => {
                                            if (t.type === TransactionType.INCOME) inc += t.amount;
                                            else exp += t.amount;
                                          });

                                          updateWorkspaceReportAndSync({
                                            ...activeWorkspaceReport,
                                            transactions: updated,
                                            summary: {
                                              ...activeWorkspaceReport.summary,
                                              totalIncome: inc,
                                              totalExpense: exp,
                                              remainingBalance: inc - exp
                                            }
                                          });
                                        }}
                                        className="w-full bg-transparent py-0.5 border-b border-transparent focus:border-emerald-300 text-right focus:outline-none font-bold text-emerald-600 font-mono"
                                      />
                                    </td>

                                    {/* Column 6: Pengeluaran */}
                                    <td className="p-3 text-right">
                                      <input
                                        type="number"
                                        placeholder="0"
                                        value={tx.type === TransactionType.EXPENSE ? (tx.amount || "") : ""}
                                        onChange={(e) => {
                                          const val = parseInt(e.target.value, 10) || 0;
                                          const updated = [...activeWorkspaceReport.transactions];
                                          updated[index] = { 
                                            ...updated[index], 
                                            amount: val, 
                                            type: TransactionType.EXPENSE 
                                          };
                                          
                                          let inc = 0, exp = 0;
                                          updated.forEach(t => {
                                            if (t.type === TransactionType.INCOME) inc += t.amount;
                                            else exp += t.amount;
                                          });

                                          updateWorkspaceReportAndSync({
                                            ...activeWorkspaceReport,
                                            transactions: updated,
                                            summary: {
                                              ...activeWorkspaceReport.summary,
                                              totalIncome: inc,
                                              totalExpense: exp,
                                              remainingBalance: inc - exp
                                            }
                                          });
                                        }}
                                        className="w-full bg-transparent py-0.5 border-b border-transparent focus:border-red-300 text-right focus:outline-none font-bold text-red-600 font-mono"
                                      />
                                    </td>

                                    {/* Column 7: Saldo (Running) */}
                                    <td className={`p-3 text-right font-bold font-mono text-xs ${rowSaldo < 0 ? "text-red-600" : "text-slate-800"}`}>
                                      Rp {rowSaldo.toLocaleString("id-ID")}
                                    </td>

                                    {/* Column 8: Ceklis Bon */}
                                    <td className="p-3 text-center">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const updated = [...activeWorkspaceReport.transactions];
                                          updated[index] = { ...updated[index], verified: !updated[index].verified };
                                          updateWorkspaceReportAndSync({ ...activeWorkspaceReport, transactions: updated });
                                        }}
                                        className={`w-6 h-6 rounded-lg flex items-center justify-center transition cursor-pointer mx-auto border ${
                                          tx.verified
                                            ? "bg-emerald-600 border-transparent text-white hover:bg-emerald-500 shadow-xs"
                                            : "border-slate-200 hover:border-slate-300 bg-white text-slate-300 hover:text-slate-500 shadow-2xs"
                                        }`}
                                        title={tx.verified ? "Bon sudah diperiksa (Klik untuk batalkan)" : "Klik untuk menandai bon sudah diperiksa"}
                                      >
                                        <Check className="w-3.5 h-3.5" strokeWidth={3} />
                                      </button>
                                    </td>

                                    <td className="p-3 text-center">
                                       <div className="flex items-center justify-center gap-1.5">
                                         <button
                                           type="button"
                                           onClick={(e) => {
                                             e.stopPropagation();
                                             handleSelectSwapRow(index);
                                           }}
                                           className={`p-1 rounded transition cursor-pointer ${
                                             swapStartIndex === index
                                               ? "bg-amber-500 text-white animate-pulse"
                                               : swapStartIndex !== null
                                               ? "bg-amber-100 text-amber-700 border border-amber-300 font-bold"
                                               : "text-slate-400 hover:text-amber-600 hover:bg-slate-100"
                                           }`}
                                           title={swapStartIndex === index ? "Batal atau klik baris lain untuk menukar posisi" : "Tukar Posisi Baris (Swap)"}
                                         >
                                           <ArrowUpDown className="w-3.5 h-3.5" />
                                         </button>
                                         <button
                                           type="button"
                                           disabled={index === 0}
                                           onClick={() => handleMoveWorkspaceTx(index, -1)}
                                           className={`p-1 rounded transition cursor-pointer ${
                                             index === 0 
                                               ? "text-slate-200 cursor-not-allowed opacity-30" 
                                               : "text-slate-400 hover:text-indigo-600 hover:bg-slate-100"
                                           }`}
                                           title="Geser ke Atas"
                                         >
                                           <ArrowUp className="w-3.5 h-3.5" />
                                         </button>
                                         <button
                                           type="button"
                                           disabled={index === activeWorkspaceReport.transactions.length - 1}
                                           onClick={() => handleMoveWorkspaceTx(index, 1)}
                                           className={`p-1 rounded transition cursor-pointer ${
                                             index === activeWorkspaceReport.transactions.length - 1 
                                               ? "text-slate-200 cursor-not-allowed opacity-30" 
                                               : "text-slate-400 hover:text-indigo-600 hover:bg-slate-100"
                                           }`}
                                           title="Geser ke Bawah"
                                         >
                                           <ArrowDown className="w-3.5 h-3.5" />
                                         </button>
                                         <button
                                           type="button"
                                           onClick={() => handleDeleteWorkspaceTx(index)}
                                           className="p-1 hover:bg-red-50 hover:text-red-650 rounded text-slate-400 transition cursor-pointer"
                                           title="Hapus"
                                         >
                                           <Trash className="w-3.5 h-3.5" />
                                         </button>
                                       </div>
                                     </td>
                                  </tr>
                                );
                              })}

                              {/* INLINE ROW TO ADD NEW TRANSACTION */}
                              <tr className="bg-indigo-50/20 font-bold">
                                <td className="p-3 text-center text-indigo-400 font-mono">+</td>
                                <td className="p-3">
                                  <input
                                    type="date"
                                    value={newTxDate}
                                    onChange={(e) => setNewTxDate(e.target.value)}
                                    className="w-full bg-white px-2 py-1 border border-slate-250 rounded text-[11px]"
                                  />
                                </td>
                                <td className="p-3">
                                  <input
                                    type="text"
                                    placeholder="Tambah baris manual (keterangan)..."
                                    value={newTxDesc}
                                    onChange={(e) => setNewTxDesc(e.target.value)}
                                    className="w-full bg-white px-2 py-1 border border-slate-250 rounded text-[11px]"
                                  />
                                </td>
                                
                                {/* Pemasukan input for New Transaction */}
                                <td className="p-3">
                                  <input
                                    type="number"
                                    placeholder="Masuk"
                                    value={newTxType === TransactionType.INCOME ? (newTxAmount || "") : ""}
                                    onChange={(e) => {
                                      const val = parseInt(e.target.value, 10) || 0;
                                      setNewTxAmount(val);
                                      setNewTxType(TransactionType.INCOME);
                                    }}
                                    className="w-full bg-white px-2 py-1 border border-slate-250 rounded text-right text-[11px] font-bold text-emerald-600 font-mono"
                                  />
                                </td>

                                {/* Pengeluaran input for New Transaction */}
                                <td className="p-3">
                                  <input
                                    type="number"
                                    placeholder="Keluar"
                                    value={newTxType === TransactionType.EXPENSE ? (newTxAmount || "") : ""}
                                    onChange={(e) => {
                                      const val = parseInt(e.target.value, 10) || 0;
                                      setNewTxAmount(val);
                                      setNewTxType(TransactionType.EXPENSE);
                                    }}
                                    className="w-full bg-white px-2 py-1 border border-slate-250 rounded text-right text-[11px] font-bold text-red-600 font-mono"
                                  />
                                </td>

                                {/* Readonly placeholder for cumulative Saldo in new row */}
                                <td className="p-3 text-right text-[11px] text-slate-400 font-mono">
                                  -
                                </td>

                                {/* Readonly placeholder for Ceklis Bon in new row */}
                                <td className="p-3 text-center text-[11px] text-slate-400">
                                  -
                                </td>

                                <td className="p-3 text-center">
                                  <button
                                    onClick={handleAddWorkspaceTx}
                                    className="p-1 bg-indigo-650 hover:bg-indigo-700 rounded-lg text-white transition cursor-pointer flex items-center justify-center mx-auto"
                                  >
                                    <Plus className="w-4 h-4" />
                                  </button>
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}

                    {/* GOOGLE DRIVE SYNC OUTCOME INJECTOR */}
                    {cloudSyncStatus.status !== "idle" && (
                      <div className={`mt-6 p-4 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                        cloudSyncStatus.status === "syncing" ? "bg-indigo-50 border-indigo-200 text-indigo-800" :
                        cloudSyncStatus.status === "success" ? "bg-emerald-50 border-emerald-200 text-emerald-800" :
                        "bg-red-50 border-red-200 text-red-800"
                      }`}>
                        <div className="flex items-center gap-2">
                          <RefreshCw className={`w-4 h-4 shrink-0 ${cloudSyncStatus.status === "syncing" ? "animate-spin" : ""}`} />
                          <div>
                            {cloudSyncStatus.status === "syncing" && <p className="font-semibold">Menghubungkan ke API Google Drive & mengunggah berkas Excel...</p>}
                            {cloudSyncStatus.status === "success" && (
                              <div>
                                <p className="font-semibold">Berkas "{cloudSyncStatus.msg}" berhasil diupload!</p>
                                <p className="text-[10px] text-emerald-600">Disimpan rapi pada direktori Google Drive: "Laporan Petty Cash Lapangan &gt; Petty Cash - {activeWorkspaceReport.summary.reportMonth}"</p>
                              </div>
                            )}
                            {cloudSyncStatus.status === "error" && <p className="font-semibold">Gagal Sinkronisasi: {cloudSyncStatus.msg}</p>}
                          </div>
                        </div>

                        {activeWorkspaceReport.driveUrl && (
                          <a
                            href={activeWorkspaceReport.driveUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="bg-emerald-600 hover:bg-emerald-700 text-white leading-none px-3.5 py-2 rounded-lg font-semibold transition flex items-center gap-1 shrink-0"
                          >
                            <span>Buka Excel di Drive</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    )}

                  </div>

                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-xs flex flex-col items-center justify-center h-full min-h-[450px]">
                  <FileText className="w-12 h-12 text-slate-300 mb-3" />
                  <h3 className="text-sm font-bold text-slate-700 tracking-tight">Belum Ada Petty Cash Workspace Aktif</h3>
                  <p className="text-xs text-slate-500 mt-2 max-w-md text-balance">
                    Unggah bungkusan struk atau laporan petty cash Anda dalam format PDF atau gambar di panel kiri. Sistem akan membaca seluruh data transaksi menggunakan kecerdasan buatan Gemini AI, kemudian mengorganisirnya ke dalam tabel interaktif untuk dikonversi menjadi file Excel dan disinkronisasikan ke Drive cloud secara otomatis.
                  </p>
                </div>
              )}
            </div>

          </div>
        </div>
      )}

        {/* SUBTAB 2: REKENING KORAN (BANK STATEMENT) */}
        {activeSubTab === "bankstatement" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8" id="bank_statement_workspace_grid">
            
            {/* LEFT SIDE: CONTROL & HISTORY PANEL */}
            <div className="lg:col-span-4 space-y-6 text-left">
              
              {/* FILE UPLOAD CARD */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
                <h3 className="text-base font-bold text-slate-900 font-display mb-2 flex items-center gap-1.5">
                  <CloudUpload className="w-5 h-5 text-indigo-600" />
                  <span>Upload Rekening Koran</span>
                </h3>
                <p className="text-xs text-slate-500 mb-4 text-balance leading-relaxed">
                  Unggah file PDF atau Gambar (PNG/JPG) rekening koran Anda. AI akan membaca nama bank, nomor rekening, pemilik, periode, dan merinci seluruh mutasi transaksi sesuai kepemilikan.
                </p>

                {/* PT & Bank Selection Fields */}
                <div className="space-y-3 mb-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Pilih Perusahaan (PT) <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={selectedRkCompany}
                      onChange={(e) => setSelectedRkCompany(e.target.value)}
                      className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium cursor-pointer"
                    >
                      <option value="">-- Pilih PT --</option>
                      {rkCompanies.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Pilih Rekening Bank <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={selectedRkBank}
                      onChange={(e) => setSelectedRkBank(e.target.value)}
                      className="w-full bg-white border border-slate-250 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium cursor-pointer"
                      disabled={!selectedRkCompany}
                    >
                      <option value="">-- Pilih Bank --</option>
                      {((rkCompanies.find(c => c.name === selectedRkCompany))?.banks || []).map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Drag and Drop Zone */}
                <div className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-indigo-500 transition relative bg-slate-50/50">
                  <input
                    type="file"
                    accept="application/pdf,image/*"
                    disabled={!selectedRkCompany || !selectedRkBank}
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        setBankStatementFile(e.target.files[0]);
                        setBankStatementParseError(null);
                      }
                    }}
                    className={`absolute inset-0 w-full h-full opacity-0 ${(!selectedRkCompany || !selectedRkBank) ? "cursor-not-allowed" : "cursor-pointer"}`}
                  />
                  <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-slate-700">Tarik berkas ke sini atau Klik untuk memilih</p>
                  <p className="text-[10px] text-slate-500 mt-1">PDF, PNG, JPG maks 10MB</p>
                  {(!selectedRkCompany || !selectedRkBank) && (
                    <div className="absolute inset-0 bg-slate-100/80 rounded-xl flex items-center justify-center p-4">
                      <p className="text-xs font-bold text-slate-600 text-center">Silakan pilih PT & Bank terlebih dahulu di atas</p>
                    </div>
                  )}
                </div>

                {bankStatementFile && (
                  <div className="mt-4 p-3 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-indigo-950 truncate max-w-[180px]">{bankStatementFile.name}</div>
                      <div className="text-[10px] text-slate-500">{(bankStatementFile.size / 1024).toFixed(1)} KB</div>
                    </div>
                    <button onClick={() => setBankStatementFile(null)} className="text-xs text-red-500 hover:underline cursor-pointer">
                      Urung
                    </button>
                  </div>
                )}

                {bankStatementParseError && (
                  <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-1.5 text-xs text-red-800">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div>{bankStatementParseError}</div>
                  </div>
                )}

                <div className="flex gap-2 mt-4">
                  <button
                    onClick={handleBankStatementUploadAndParse}
                    disabled={isParsingBankStatement || !bankStatementFile || !selectedRkCompany || !selectedRkBank}
                    className={`flex-1 font-bold text-xs py-2.5 rounded-xl border flex items-center justify-center gap-2 transition duration-200 ${
                      (isParsingBankStatement || !bankStatementFile || !selectedRkCompany || !selectedRkBank)
                        ? "bg-slate-100 text-slate-400 cursor-not-allowed border-slate-200"
                        : "bg-indigo-600 hover:bg-indigo-700 text-white border-transparent cursor-pointer shadow-sm shadow-indigo-100"
                    }`}
                  >
                    {isParsingBankStatement ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Membaca dengan AI...</span>
                      </>
                    ) : (
                      <>
                        <FileCheck className="w-4 h-4" />
                        <span>Mulai Pembacaan AI</span>
                      </>
                    )}
                  </button>

                  <button
                    onClick={handleLoadDemoBankStatement}
                    disabled={isParsingBankStatement || !selectedRkCompany || !selectedRkBank}
                    title="Muat contoh demo rekening koran instan"
                    className={`font-bold text-xs px-3 rounded-xl transition flex items-center justify-center ${
                      (!selectedRkCompany || !selectedRkBank)
                        ? "bg-slate-50 text-slate-300 border border-slate-200 cursor-not-allowed"
                        : "bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 cursor-pointer"
                    }`}
                  >
                    <span>Demo ⚡</span>
                  </button>
                </div>

                <div className="mt-4 text-[10px] text-slate-500 bg-slate-50 p-2.5 rounded-lg border border-slate-150 flex items-start gap-1.5 leading-relaxed">
                  <span>💡</span>
                  <span><strong>Tip:</strong> Pilih Perusahaan (PT) dan bank yang sesuai sebelum memindai rekening koran Anda. AI akan mengelompokkan riwayat file persis pada area PT & Bank terpilih.</span>
                </div>

              </div>

              {/* KELOLA PERUSAHAAN & BANK REKENING KORAN */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
                <h3 className="text-sm font-bold text-slate-900 font-display mb-2 flex items-center gap-1.5">
                  <Building className="w-4 h-4 text-indigo-600" />
                  <span>Kelola Perusahaan & Bank</span>
                </h3>
                <p className="text-[11px] text-slate-500 mb-4">
                  Tambahkan daftar Perusahaan (PT) baru atau rekening bank baru di bawah naungan PT tersebut.
                </p>

                <div className="space-y-4">
                  {/* Tambah Perusahaan */}
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Tambah PT Baru:</div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Nama PT Baru..."
                        value={newRkCompanyName}
                        onChange={(e) => setNewRkCompanyName(e.target.value)}
                        className="flex-1 bg-slate-50 border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            handleAddCompany();
                          }
                        }}
                      />
                      <button
                        type="button"
                        onClick={handleAddCompany}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-3 py-1.5 rounded-xl transition cursor-pointer flex items-center justify-center shrink-0"
                      >
                        Tambah PT
                      </button>
                    </div>
                  </div>

                  {/* Tambah Bank ke PT Terpilih */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Tambah Bank ke {selectedRkCompany.length > 25 ? selectedRkCompany.substring(0, 25) + "..." : selectedRkCompany || "PT"}:
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Contoh: BCA, BNI, Mandiri..."
                        value={newRkBankName}
                        onChange={(e) => setNewRkBankName(e.target.value)}
                        className="flex-1 bg-slate-50 border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            handleAddBank();
                          }
                        }}
                        disabled={!selectedRkCompany}
                      />
                      <button
                        type="button"
                        onClick={handleAddBank}
                        disabled={!selectedRkCompany}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-3 py-1.5 rounded-xl transition cursor-pointer flex items-center justify-center shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Tambah Bank
                      </button>
                    </div>
                  </div>

                  {/* Daftar PT & Bank Terdaftar */}
                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Daftar PT & Bank Aktif:</div>
                    <div className="space-y-1.5 max-h-[150px] overflow-y-auto pr-1">
                      {rkCompanies.map((comp) => (
                        <div key={comp.name} className="p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                          <div className="flex items-center justify-between gap-1.5 font-bold text-slate-800">
                            <span className="truncate">{comp.name}</span>
                            {rkCompanies.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteCompany(comp.name)}
                                className="text-slate-400 hover:text-red-500 font-sans font-bold text-xs shrink-0 cursor-pointer"
                                title="Hapus PT ini"
                              >
                                &times;
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {comp.banks.map((b) => (
                              <div key={b} className="bg-white border border-slate-200 rounded-md px-1.5 py-0.5 text-[9px] font-semibold text-slate-600 flex items-center gap-1">
                                <span>{b}</span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteBank(comp.name, b)}
                                  className="text-slate-400 hover:text-red-500 font-sans hover:bg-slate-100 rounded px-0.5 shrink-0 cursor-pointer"
                                  title="Hapus Bank ini"
                                >
                                  &times;
                                </button>
                              </div>
                            ))}
                            {comp.banks.length === 0 && (
                              <span className="text-[10px] text-slate-400 italic">Belum ada bank</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* BANK STATEMENT LIST / HISTORY CARD */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs">
                <h3 className="text-sm font-bold text-slate-900 font-display mb-1 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-indigo-600" />
                  <span>Riwayat Rekening Koran ({filteredBankStatements.length})</span>
                </h3>
                <p className="text-[10px] text-slate-500 mb-3 truncate font-medium">
                  {selectedRkCompany || "Semua PT"} - {selectedRkBank || "Semua Bank"}
                </p>

                {filteredBankStatements.length === 0 ? (
                  <div className="text-center py-6 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                    <p className="text-xs text-slate-400">Belum ada dokumen untuk kombinasi ini.</p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[250px] overflow-y-auto pr-1">
                    {filteredBankStatements.map((report) => (
                      <div
                        key={report.id}
                        onClick={() => setActiveBankStatement(report)}
                        className={`p-3 rounded-xl border transition text-left cursor-pointer flex items-center justify-between gap-2 ${
                          activeBankStatement?.id === report.id
                            ? "bg-indigo-50/70 border-indigo-200 text-indigo-950"
                            : "bg-white hover:bg-slate-50 border-slate-200 text-slate-700"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold truncate">{report.summary.bankName || "Rekening Koran"}</p>
                          <p className="text-[10px] text-slate-400 truncate mt-0.5">{report.fileName}</p>
                          <p className="text-[9px] text-slate-400 font-mono mt-1">
                            {new Date(report.uploadedAt).toLocaleDateString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteBankStatement(report.id, e)}
                          className="text-slate-400 hover:text-red-500 p-1.5 hover:bg-red-50 rounded-lg transition"
                        >
                          <Trash className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </div>

            {/* RIGHT SIDE: VIEWPORT & LIVE WORKSPACE */}
            <div className="lg:col-span-8 space-y-6 text-left">
              {activeBankStatement ? (
                <div className="space-y-6">
                  
                  {/* BANK STATEMENT METADATA CARD */}
                  <div className="bg-slate-900 text-white rounded-2xl border border-slate-800 p-6 shadow-xl space-y-6">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                      <div className="space-y-2 text-left">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[9px] font-mono font-extrabold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2.5 py-1 rounded-full uppercase tracking-widest">
                            HASIL PEMBACAAN REKENING KORAN
                          </span>
                          <span className="text-[9px] font-mono font-extrabold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2.5 py-1 rounded-full uppercase tracking-widest">
                            {activeBankStatement.companyName || "PT. Nusantara Mineral Sukses Abadi"}
                          </span>
                          <span className="text-[9px] font-mono font-extrabold bg-sky-500/20 text-sky-300 border border-sky-500/30 px-2.5 py-1 rounded-full uppercase tracking-widest">
                            {activeBankStatement.bankName || activeBankStatement.summary.bankName || "BNI"}
                          </span>
                        </div>
                        <h2 className="text-lg font-extrabold font-display tracking-tight text-white mt-1.5 flex items-center gap-2">
                          <span>🏦 {activeBankStatement.summary.bankName}</span>
                        </h2>
                        <p className="text-xs text-slate-400 leading-relaxed max-w-xl">
                          Sistem berhasil mengenali format dokumen bank dan memisahkan mutasi debet/kredit secara aman untuk perusahaan <strong>{activeBankStatement.companyName || "PT. Nusantara Mineral Sukses Abadi"}</strong>.
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={handleSaveBankStatementToGoogleDrive}
                          className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs px-4 py-2.5 rounded-xl transition shadow-md shadow-indigo-950/40 cursor-pointer flex items-center gap-1.5"
                        >
                          <CloudUpload className="w-4 h-4" />
                          <span>{isDriveConnected ? "Simpan ke Cloud Drive" : "Hubungkan & Simpan ke Drive"}</span>
                        </button>

                        <button
                          onClick={handleLocalDownloadBankStatement}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-4 py-2.5 rounded-xl transition shadow-md shadow-emerald-950/40 cursor-pointer flex items-center gap-1.5 animate-bounce"
                        >
                          <Download className="w-4 h-4" />
                          <span>Unduh Excel (.xlsx)</span>
                        </button>
                      </div>
                    </div>

                    {/* Metadata grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-4 border-t border-slate-800 text-left">
                      <div className="bg-slate-950/50 border border-slate-800/80 rounded-xl p-3.5">
                        <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Nomor Rekening</span>
                        <span className="text-xs font-bold text-slate-200 block mt-1 truncate">
                          {activeBankStatement.summary.accountNumber || "Tidak Terdeteksi"}
                        </span>
                      </div>

                      <div className="bg-slate-950/50 border border-slate-800/80 rounded-xl p-3.5">
                        <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Pemilik Rekening</span>
                        <span className="text-xs font-bold text-slate-200 block mt-1 truncate">
                          {activeBankStatement.summary.accountHolder || "Tidak Terdeteksi"}
                        </span>
                      </div>

                      <div className="bg-slate-950/50 border border-slate-800/80 rounded-xl p-3.5">
                        <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Periode Laporan</span>
                        <span className="text-xs font-bold text-indigo-300 block mt-1 truncate">
                          {activeBankStatement.summary.period || "Seluruh Periode"}
                        </span>
                      </div>
                    </div>

                    {/* Financial stats row */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 text-left">
                      <div className="bg-indigo-950/40 border border-indigo-500/20 rounded-xl p-3.5">
                        <span className="text-[10px] font-medium text-indigo-300 uppercase tracking-wider block">Saldo Awal</span>
                        <span className="text-sm font-extrabold text-white block mt-1">
                          Rp {activeBankStatement.summary.startingBalance ? activeBankStatement.summary.startingBalance.toLocaleString("id-ID") : "-"}
                        </span>
                      </div>

                      <div className="bg-emerald-950/40 border border-emerald-500/20 rounded-xl p-3.5">
                        <span className="text-[10px] font-medium text-emerald-300 uppercase tracking-wider block">Total Kredit (In)</span>
                        <span className="text-sm font-extrabold text-emerald-400 block mt-1">
                          Rp {activeBankStatement.summary.totalCredit.toLocaleString("id-ID")}
                        </span>
                      </div>

                      <div className="bg-rose-950/40 border border-rose-500/20 rounded-xl p-3.5">
                        <span className="text-[10px] font-medium text-rose-300 uppercase tracking-wider block">Total Debet (Out)</span>
                        <span className="text-sm font-extrabold text-rose-400 block mt-1">
                          Rp {activeBankStatement.summary.totalDebit.toLocaleString("id-ID")}
                        </span>
                      </div>

                      <div className="bg-indigo-950/40 border border-indigo-500/20 rounded-xl p-3.5">
                        <span className="text-[10px] font-medium text-indigo-300 uppercase tracking-wider block">Saldo Akhir</span>
                        <span className="text-sm font-extrabold text-indigo-300 block mt-1">
                          Rp {activeBankStatement.summary.endingBalance ? activeBankStatement.summary.endingBalance.toLocaleString("id-ID") : "-"}
                        </span>
                      </div>
                    </div>

                  </div>

                  {/* MUTASI TRANSAKSI TABLE */}
                  <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4 text-left">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                        <Database className="w-4 h-4 text-indigo-600" />
                        <span>Daftar Transaksi Hasil Ekstraksi ({activeBankStatement.transactions.length})</span>
                      </h3>
                    </div>

                    <div className="overflow-x-auto border border-slate-150 rounded-xl">
                      <table className="w-full text-xs text-left text-slate-600">
                        <thead className="bg-slate-50 text-[10px] text-slate-500 uppercase font-mono border-b border-slate-150">
                          <tr>
                            <th className="px-4 py-3 font-semibold">No</th>
                            <th className="px-4 py-3 font-semibold">Tanggal</th>
                            <th className="px-4 py-3 font-semibold">Keterangan / Mutasi</th>
                            <th className="px-4 py-3 font-semibold text-center">Tipe</th>
                            <th className="px-4 py-3 font-semibold text-right">Nominal</th>
                            <th className="px-4 py-3 font-semibold text-right">Saldo</th>
                            <th className="px-4 py-3 font-semibold min-w-[180px]">Pemakaian</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeBankStatement.transactions.map((tx, idx) => (
                            <tr key={idx} className="hover:bg-slate-50/50 transition">
                              <td className="px-4 py-3 font-mono text-[10px] text-slate-400">{idx + 1}</td>
                              <td className="px-4 py-3 font-semibold whitespace-nowrap text-slate-700">{tx.date}</td>
                              <td className="px-4 py-3 font-medium text-slate-800 leading-relaxed min-w-[200px]">{tx.description}</td>
                              <td className="px-4 py-3 text-center">
                                <span className={`inline-flex px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                  tx.type === "CREDIT"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-100"
                                    : "bg-red-50 text-red-700 border border-red-100"
                                }`}>
                                  {tx.type === "CREDIT" ? "CR (Kredit)" : "DB (Debet)"}
                                </span>
                              </td>
                              <td className={`px-4 py-3 font-bold text-right whitespace-nowrap ${
                                tx.type === "CREDIT" ? "text-emerald-600" : "text-rose-600"
                              }`}>
                                {tx.type === "CREDIT" ? "+" : "-"} Rp {tx.amount.toLocaleString("id-ID")}
                              </td>
                              <td className="px-4 py-3 font-medium text-right text-slate-500 whitespace-nowrap">
                                {tx.balance ? `Rp ${tx.balance.toLocaleString("id-ID")}` : "-"}
                              </td>
                              <td className="px-4 py-3 min-w-[180px]">
                                <input
                                  type="text"
                                  placeholder="Contoh: Beli bensin, ATK, dll..."
                                  value={tx.pemakaian || ""}
                                  onChange={(e) => handleUpdateTransactionPemakaian(activeBankStatement.id, idx, e.target.value)}
                                  className="w-full bg-slate-50 border border-slate-250 rounded-lg px-2.5 py-1 text-xs text-slate-900 focus:outline-none focus:bg-white focus:ring-1 focus:ring-indigo-500 font-medium placeholder:text-slate-400 placeholder:italic transition-all"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-xs flex flex-col items-center justify-center h-full min-h-[450px]">
                  <CreditCard className="w-12 h-12 text-slate-300 mb-3 animate-pulse" />
                  <h3 className="text-sm font-bold text-slate-700 tracking-tight">Belum Ada Rekening Koran Aktif</h3>
                  <p className="text-xs text-slate-500 mt-2 max-w-md text-balance leading-relaxed">
                    Unggah file PDF rekening koran di panel kiri atau klik "Demo ⚡" untuk melihat demonstrasi instan pemisahan mutasi uang masuk (Kredit) dan uang keluar (Debet) otomatis menggunakan AI.
                  </p>
                </div>
              )}
            </div>

          </div>
        )}

          </div>
        )}

        {/* TAB KEAKTIFAN KARYAWAN: REKAP 1 BULAN & 1 TAHUN */}
        {activeTab === "keaktifan" && (
          <EmployeeActivityView
            workers={workers}
            attendanceRecords={attendanceRecords}
            isSyncingCloud={activityCloudSyncing}
            lastSyncedAt={activityLastSyncAt}
            onManualSyncCloud={async () => {
              setActivityCloudSyncing(true);
              try {
                const [fbData, discreteWorkers] = await Promise.all([
                  loadAttendanceFromFirestore().catch(() => null),
                  loadWorkersFromFirestore().catch(() => [] as Worker[]),
                ]);
                const deletedIds = getDeletedWorkerIds();
                if (discreteWorkers.length > 0 || (fbData?.workers && fbData.workers.length > 0)) {
                  const mergedWorkers = mergeWorkerListsSafely(
                    discreteWorkers,
                    fbData?.workers || workers,
                    deletedIds
                  );
                  setWorkers(mergedWorkers);
                  try {
                    localStorage.setItem("karyawan_uang_makan", JSON.stringify(mergedWorkers));
                    localStorage.setItem("workers_v1", JSON.stringify(mergedWorkers));
                  } catch (_) {}
                  window.dispatchEvent(new CustomEvent("nmsa-workers-updated", { detail: { workers: mergedWorkers } }));
                }
                if (fbData?.attendanceRecords && fbData.attendanceRecords.length > 0) {
                  const merged = mergeAttendanceRecordsAuthoritatively(
                    attendanceRecords || [],
                    fbData.attendanceRecords,
                    {
                      localMods: localRecordModificationsRef.current,
                      localImmunityMs: 15000,
                      authoritativeCloud: true,
                      deletedWorkerIds: deletedIds,
                    }
                  );
                  setAttendanceRecords(merged);
                  try {
                    localStorage.setItem("absensi_uang_makan_records", JSON.stringify(merged));
                  } catch (_) {}
                  window.dispatchEvent(
                    new CustomEvent("nmsa-attendance-updated", { detail: { attendanceRecords: merged } })
                  );
                  setActivityLastSyncAt(getAttendanceLastSyncAt() || new Date().toISOString());
                  setRestoreBanner({
                    type: "success",
                    message: `Data absensi berhasil disinkronkan dari Firestore (${merged.length} karyawan).`,
                  });
                } else {
                  setRestoreBanner({
                    type: "error",
                    message: "Tidak ada data absensi baru dari Firestore (menggunakan cache lokal).",
                  });
                }
              } finally {
                setActivityCloudSyncing(false);
              }
            }}
            onUpdateCellStatus={(workerId: string, dateYmd: string, status: EditableCellStatus, reason?: string) => {
              const now = Date.now();
              lastUserInteractionTimeRef.current = now;
              localRecordModificationsRef.current.set(`${workerId}_${dateYmd}`, {
                timestamp: now,
                workerId,
                date: dateYmd,
                isPresent: status === "Hadir",
                customStatus: status !== "Hadir" && status !== "CLEAR" ? (status as any) : undefined,
              });

              const exists = attendanceRecords.some((r) => r.workerId === workerId);
              const baseList = exists
                ? attendanceRecords
                : [
                    ...attendanceRecords,
                    {
                      workerId,
                      dailyAllowance: globalAllowance,
                      attendance: {},
                      customStatus: {},
                      reasons: {},
                      dateUpdatedAt: {},
                    },
                  ];

              const updated = baseList.map((r) => {
                if (r.workerId !== workerId) return r;
                const newAtt = { ...(r.attendance || {}) };
                const newCs = { ...(r.customStatus || {}) };
                const newReasons = { ...(r.reasons || {}) };
                const newTs = { ...(r.dateUpdatedAt || {}), [dateYmd]: now };

                if (status === "Hadir") {
                  newAtt[dateYmd] = true;
                  delete newCs[dateYmd];
                  if (reason) newReasons[dateYmd] = reason;
                  else delete newReasons[dateYmd];
                } else if (status === "CLEAR") {
                  delete newAtt[dateYmd];
                  delete newCs[dateYmd];
                  delete newReasons[dateYmd];
                } else if (status === "Alpa" || status === "Alfa") {
                  delete newAtt[dateYmd];
                  newCs[dateYmd] = "Alpa";
                  newReasons[dateYmd] = reason || "Alfa / Alpa";
                } else if (status === "Absen") {
                  delete newAtt[dateYmd];
                  newCs[dateYmd] = "Absen";
                  newReasons[dateYmd] = reason || "Belum ditandai Alfa";
                } else {
                  delete newAtt[dateYmd];
                  newCs[dateYmd] = status;
                  newReasons[dateYmd] = reason || "Diatur manual oleh admin";
                }
                return {
                  ...r,
                  attendance: newAtt,
                  customStatus: newCs,
                  reasons: newReasons,
                  dateUpdatedAt: newTs,
                };
              });

              const syncedReports = syncWeeklyReportsWithAttendance(
                weeklyReports,
                updated,
                [dateYmd],
                globalAllowance
              );
              if (syncedReports !== weeklyReports) {
                setWeeklyReports(syncedReports);
              }
              try {
                localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updated));
              } catch (_) {}
              setAttendanceRecords(updated);
              window.dispatchEvent(
                new CustomEvent("nmsa-attendance-updated", { detail: { attendanceRecords: updated } })
              );
              saveAttendanceToFirestore(updated, workers, syncedReports)
                .then((ok) => {
                  if (ok) setActivityLastSyncAt(getAttendanceLastSyncAt() || new Date().toISOString());
                })
                .catch(() => {});
              if (status !== "Hadir") {
                clearLegacyAbsenRecordsForDates([{ workerId, date: dateYmd }]).catch(() => {});
              }
              syncStateToServer(
                workers,
                updated,
                syncedReports,
                pettyCashReports,
                attendancePin,
                signatures,
                pettyCashHolders,
                attendanceLogs,
                waMethod,
                autoReminderHour,
                [dateYmd]
              );
            }}
          />
        )}

        {/* TAB 3: WORKERS LIST & DEFAULTS MANAGER */}
        {activeTab === "workers" && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8" id="workers_tab_view">
            
            {/* MANAGE WORKERS LIST - KARYAWAN PERUSAHAAN HO */}
            <div className="md:col-span-12 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              
              <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between border-b border-slate-100 pb-4 mb-6 gap-4">
                <div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <h3 className="text-base font-bold text-slate-900 tracking-tight font-display">Daftar Karyawan Perusahaan HO</h3>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {hoWorkers.length} Karyawan HO ({hoWorkers.filter(w => w.isActive !== false).length} Aktif)
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Master data Karyawan Perusahaan HO beserta jabatannya. Berlaku untuk absensi kehadiran uang makan harian dan pengisian otomatis nama serta jabatan pada formulir (Cuti, SPPD, Pinjaman Karyawan).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {hoIdSequenceGapInfo.hasGap && (
                    <button
                      type="button"
                      onClick={() => setResequenceConfirmModalOpen(true)}
                      className="flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold text-xs px-3.5 py-2 rounded-xl transition cursor-pointer shadow-2xs"
                      title="Rapikan ID Karyawan yang terlongkap agar berurutan (W01, W02, ...) dan lengkapi Nomor Karyawan"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-amber-600" />
                      <span>Rapikan Urutan ID &amp; No. Karyawan</span>
                    </button>
                  )}

                  <button
                    onClick={handleOpenAddWorker}
                    className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 active:scale-[0.98] text-white font-bold text-xs px-3.5 py-2 rounded-xl transition cursor-pointer shadow-md shadow-indigo-600/10"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Tambah Karyawan HO</span>
                  </button>

                  {/* MASS WA BROADCAST BUTTON */}
                  <button
                    onClick={() => setShowBulkWA(true)}
                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white font-bold text-xs px-3.5 py-2 rounded-xl transition cursor-pointer shadow-md shadow-emerald-600/10"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>Bagikan Link Massal (WA)</span>
                  </button>

                  {/* TOMBOL PENGATURAN IKON GEAR */}
                  <button
                    onClick={() => setShowSystemSettingsModal(true)}
                    className="flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs px-3.5 py-2 rounded-xl transition cursor-pointer shadow-sm hover:shadow"
                    title="Buka Pengaturan Jam Pesan Massal, Upload Google Drive, Uang Makan & Presensi"
                  >
                    <Settings className="w-4 h-4 text-amber-400" />
                    <span>Pengaturan</span>
                  </button>
                </div>
              </div>

              {workerActionFeedback && (
                <div
                  className={`mb-4 p-3.5 rounded-xl border text-xs flex items-start justify-between gap-3 shadow-xs ${
                    workerActionFeedback.type === "success"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                      : workerActionFeedback.type === "warning"
                      ? "bg-rose-50 border-rose-200 text-rose-950"
                      : "bg-amber-50 border-amber-200 text-amber-950"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {workerActionFeedback.type === "warning" ? (
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                    ) : workerActionFeedback.type === "success" ? (
                      <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                    ) : (
                      <Database className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      <div className="font-bold leading-snug">{workerActionFeedback.text}</div>
                      {workerActionFeedback.subtext && (
                        <div className="text-[11px] font-medium opacity-90">{workerActionFeedback.subtext}</div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWorkerActionFeedback(null)}
                    className="text-slate-500 hover:text-slate-800 cursor-pointer p-0.5"
                    aria-label="Tutup pemberitahuan"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* TOOLBAR KONTROL & PENGATURAN MENU KARYAWAN HO */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 bg-slate-50/80 p-3 rounded-xl border border-slate-200">
                {/* Status Filter Tabs */}
                <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setWorkerFilterTab("all")}
                    className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      workerFilterTab === "all"
                        ? "bg-indigo-600 text-white shadow-xs font-bold"
                        : "bg-white text-slate-600 hover:text-slate-900 border border-slate-200"
                    }`}
                  >
                    Semua ({hoWorkers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkerFilterTab("active")}
                    className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      workerFilterTab === "active"
                        ? "bg-emerald-600 text-white shadow-xs font-bold"
                        : "bg-white text-slate-600 hover:text-slate-900 border border-slate-200"
                    }`}
                  >
                    Aktif ({hoWorkers.filter(w => w.isActive !== false).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkerFilterTab("inactive")}
                    className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      workerFilterTab === "inactive"
                        ? "bg-slate-700 text-white shadow-xs font-bold"
                        : "bg-white text-slate-600 hover:text-slate-900 border border-slate-200"
                    }`}
                  >
                    Non-aktif ({hoWorkers.filter(w => w.isActive === false).length})
                  </button>
                </div>

                {/* Search Input */}
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari nama, ID, No. Karyawan, jabatan..."
                    value={workerSearchQuery}
                    onChange={(e) => setWorkerSearchQuery(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-sans"
                  />
                  {workerSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setWorkerSearchQuery("")}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 text-xs cursor-pointer font-bold"
                    >
                      &times;
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
                      <th className="py-3 px-3 text-center w-12">No.</th>
                      <th className="py-3 px-4">Nama, ID &amp; No. Karyawan</th>
                      <th className="py-3 px-4">Jabatan &amp; Divisi</th>
                      <th className="py-3 px-4">No. Telepon / WA</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {(() => {
                      const displayedWorkers = hoWorkers
                        .filter((worker) => {
                          if (workerFilterTab === "active" && worker.isActive === false) return false;
                          if (workerFilterTab === "inactive" && worker.isActive !== false) return false;
                          if (workerSearchQuery.trim()) {
                            const q = workerSearchQuery.toLowerCase();
                            const matchName = worker.name?.toLowerCase().includes(q);
                            const matchId = worker.id?.toLowerCase().includes(q);
                            const matchEmpNo =
                              worker.employeeNumber?.toLowerCase().includes(q) ||
                              worker.nik?.toLowerCase().includes(q);
                            const matchRole = worker.role?.toLowerCase().includes(q);
                            const matchDiv = worker.division?.toLowerCase().includes(q);
                            const matchPhone = worker.phoneNumber?.replace(/[^0-9]/g, "").includes(q.replace(/[^0-9]/g, ""));
                            if (!matchName && !matchId && !matchEmpNo && !matchRole && !matchDiv && !matchPhone) return false;
                          }
                          return true;
                        })
                        .slice()
                        .sort((a, b) => {
                          const aActive = a.isActive !== false ? 0 : 1;
                          const bActive = b.isActive !== false ? 0 : 1;
                          if (aActive !== bActive) return aActive - bActive;
                          return a.id.localeCompare(b.id, undefined, { numeric: true });
                        });

                      if (displayedWorkers.length === 0) {
                        return (
                          <tr>
                            <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                              <p className="font-semibold text-slate-600">Tidak ada data Karyawan HO yang sesuai kriteria pencarian atau filter.</p>
                              {workerSearchQuery && (
                                <button
                                  type="button"
                                  onClick={() => setWorkerSearchQuery("")}
                                  className="mt-2 text-indigo-600 hover:underline font-bold text-xs cursor-pointer"
                                >
                                  Bersihkan Kata Kunci Pencarian
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      }

                      return displayedWorkers.map((worker, rowIdx) => {
                        const empNo = (worker.employeeNumber || worker.nik || "").trim();
                        return (
                      <tr
                        key={worker.id}
                        className={
                          worker.isActive === false
                            ? "bg-slate-50/75 opacity-80 hover:bg-slate-100/70 transition-colors"
                            : "hover:bg-slate-50/50 transition-colors"
                        }
                      >
                        <td className="py-3.5 px-3 text-center text-xs font-mono font-bold text-slate-500">
                          {rowIdx + 1}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            {worker.photoUrl ? (
                              <img
                                src={worker.photoUrl}
                                alt={worker.name}
                                className="w-10 h-10 object-cover rounded-full border border-slate-200 shrink-0"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-full bg-indigo-50 border border-indigo-100 flex items-center justify-center font-bold text-indigo-500 text-xs shrink-0">
                                {worker.name.charAt(0)}
                              </div>
                            )}
                            <div>
                              <button
                                type="button"
                                onClick={() => setPrivateProfileWorker(worker)}
                                className="font-bold text-slate-900 hover:text-indigo-700 transition text-left flex items-center gap-1.5 cursor-pointer group"
                                title="Buka Profil & Gaji Karyawan (Privat Server)"
                              >
                                <span className="group-hover:underline">{worker.name}</span>
                                <Lock className="w-3 h-3 text-amber-500 opacity-70 group-hover:opacity-100 shrink-0" />
                              </button>
                              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditWorker(worker)}
                                  className="text-[10px] font-mono bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 hover:border-indigo-300 px-1.5 py-0.5 rounded font-semibold transition cursor-pointer"
                                  title="Klik untuk edit ID Karyawan & Nomor Karyawan"
                                >
                                  {worker.isActive !== false ? `ID: ${worker.id}` : `Non-aktif • ID: ${worker.id}`}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditWorker(worker)}
                                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border transition cursor-pointer font-semibold ${
                                    empNo
                                      ? "bg-indigo-50/70 text-indigo-700 border-indigo-200 hover:bg-indigo-100"
                                      : "bg-amber-50/70 text-amber-700 border-amber-200 hover:bg-amber-100"
                                  }`}
                                  title="Klik untuk melengkapi / mengubah Nomor Karyawan"
                                >
                                  {empNo ? `No: ${empNo}` : "+ No. Karyawan"}
                                </button>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-col items-start gap-1">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200/80 text-[11px] font-bold">
                              <Briefcase className="w-3 h-3 text-indigo-500 shrink-0" />
                              <span>{worker.role && worker.role !== "Karyawan Lapangan" ? worker.role : "Staff HO"}</span>
                            </span>
                            {worker.division && (
                              <span className="text-[11px] text-slate-500 font-medium pl-0.5">
                                {worker.division}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {worker.phoneNumber && (
                              <>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const quickUrl = `${window.location.origin}/?view=absen&workerId=${encodeURIComponent(worker.id)}&id=${encodeURIComponent(worker.id)}&quick=true`;
                                    const customMsg = getDeterministicReminderMessage(worker.name, worker.id, quickUrl);
                                    setSendingBotMsgId(worker.id);
                                    try {
                                      const data = await sendViaBaileys(worker.phoneNumber, customMsg);
                                      if (data.success) {
                                        alert(`Pesan absensi berhasil dikirim via WhatsApp Baileys ke ${worker.name}!`);
                                      } else {
                                        alert(`Gagal mengirim via Baileys: ${data.error || "Pastikan modul WhatsApp Baileys sudah terhubung."}`);
                                      }
                                    } catch (err) {
                                      console.error("Gagal mengirim pesan via Baileys:", err);
                                      alert("Terjadi kesalahan jaringan saat mencoba mengirim pesan.");
                                    } finally {
                                      setSendingBotMsgId(null);
                                    }
                                  }}
                                  disabled={sendingBotMsgId === worker.id}
                                  className="text-[9px] bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-350 text-white px-1.5 py-0.5 rounded transition flex items-center gap-1 font-bold cursor-pointer"
                                  title="Kirim pesan absensi langsung menggunakan Bot WhatsApp Server"
                                >
                                  {sendingBotMsgId === worker.id ? (
                                    <div className="w-2.5 h-2.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                  ) : (
                                    <Cpu className="w-2.5 h-2.5" />
                                  )}
                                  <span>{sendingBotMsgId === worker.id ? "Mengirim..." : "Kirim via Bot"}</span>
                                </button>

                                {(() => {
                                  const isSentToday = !!bulkSentStatus[worker.id];
                                  const quickUrl = `${window.location.origin}/?view=absen&workerId=${encodeURIComponent(worker.id)}&id=${encodeURIComponent(worker.id)}&quick=true`;
                                  const customMsg = getDeterministicReminderMessage(worker.name, worker.id, quickUrl);
                                  const encodedMsg = encodeURIComponent(customMsg);
                                  let phoneClean = worker.phoneNumber?.replace(/[^0-9]/g, "") || "";
                                  if (phoneClean.startsWith("0")) {
                                    phoneClean = "62" + phoneClean.slice(1);
                                  }
                                  const waUrl = waMethod === "desktop"
                                    ? `whatsapp://send?phone=${phoneClean}&text=${encodedMsg}`
                                    : `https://api.whatsapp.com/send?phone=${phoneClean}&text=${encodedMsg}`;

                                  if (isSentToday) {
                                    return (
                                      <span 
                                        className="text-[9px] bg-slate-100 text-slate-400 border border-slate-200 px-1.5 py-0.5 rounded font-bold cursor-not-allowed select-none"
                                        title="Pengingat manual sudah dikirim hari ini (maksimal 1x per hari)"
                                      >
                                        ✓ Sudah Dikirim
                                      </span>
                                    );
                                  }

                                  return (
                                    <a
                                      href={waUrl}
                                      target={waMethod === "desktop" ? "_self" : "_blank"}
                                      rel="noreferrer"
                                      onClick={() => {
                                        setBulkSentStatus(prev => ({ ...prev, [worker.id]: true }));
                                      }}
                                      className="text-[9px] bg-emerald-600 hover:bg-emerald-700 text-white px-1.5 py-0.5 rounded transition flex items-center gap-1 font-bold cursor-pointer"
                                      title="Kirim pengingat secara manual via HP atau WhatsApp Web Anda"
                                    >
                                      <MessageSquare className="w-2.5 h-2.5" />
                                      <span>WA Manual</span>
                                    </a>
                                  );
                                })()}
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <button
                            onClick={() => handleToggleWorkerActive(worker.id)}
                            className={`px-3 py-1 text-xs font-semibold rounded-full cursor-pointer transition inline-flex items-center gap-1.5 ${
                              worker.isActive !== false
                                ? "bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200"
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200"
                            }`}
                            title={
                              worker.isActive !== false
                                ? "Aktif & terhitung dalam Uang Makan (klik untuk nonaktifkan)"
                                : "Non-aktif & tidak terhitung dalam Uang Makan (klik untuk aktifkan)"
                            }
                          >
                            <span>{worker.isActive !== false ? "Aktif" : "Non-aktif"}</span>
                          </button>
                          <div className="text-[10px] text-slate-400 mt-1">
                            {worker.isActive !== false ? "Masuk Uang Makan" : "Tidak Masuk Uang Makan"}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <div className="worker-action-menu-root inline-flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPrivateProfileWorker(worker)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 transition cursor-pointer shadow-2xs"
                              title="Buka Profil Pribadi & Gaji Karyawan (Privat Server)"
                            >
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>Profil</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => openWorkerActionDropdown(worker.id, e.currentTarget)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                                openWorkerActionMenuId === worker.id
                                  ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300 shadow-2xs"
                              }`}
                              title="Buka pilihan aksi karyawan (Profil, Edit, Non-aktifkan, Hapus)"
                            >
                              <span>Tindakan</span>
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>

            </div>

            {/* DAFTAR KARYAWAN LAPANGAN (TERPISAH - KHUSUS TRANSAKSI PETTY CASH LAPANGAN) */}
            <div className="md:col-span-12 bg-amber-50/40 border border-amber-200/80 rounded-2xl p-6 shadow-xs">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-amber-200/60 pb-4 mb-5">
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <MapPin className="w-4 h-4 text-amber-700" />
                    <h3 className="text-base font-bold text-slate-900 tracking-tight font-display">
                      Daftar Karyawan Lapangan (Khusus Petty Cash Lapangan)
                    </h3>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300/70">
                      {custodiansConfig.lapangan.length} Personel ({custodiansConfig.lapangan.filter((n) => isLapanganWorkerActive(n, custodiansConfig)).length} Aktif)
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Daftar terpisah beserta jabatannya khusus untuk pilihan <strong>Transaksi Petty Cash Lapangan</strong>. Tidak masuk ke dalam absensi kehadiran maupun jatah uang makan Karyawan HO.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsHoldersModalOpen(true)}
                    className="flex items-center gap-1.5 bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 font-bold text-xs px-3.5 py-2 rounded-xl transition cursor-pointer shadow-2xs"
                  >
                    <Settings className="w-3.5 h-3.5 text-amber-600" />
                    <span>Kelola Lengkap Lapangan &amp; Pusat</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 bg-white border border-amber-200/70 rounded-xl p-4">
                  <label className="block text-xs font-bold text-slate-800 mb-2">
                    Tambah Personel Lapangan Baru
                  </label>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const clean = newLapanganWorkerName.trim();
                      if (!clean) return;
                      if (custodiansConfig.lapangan.some((n) => n.toLowerCase() === clean.toLowerCase())) {
                        alert(`"${clean}" sudah terdaftar di Daftar Karyawan Lapangan.`);
                        return;
                      }
                      const resolvedRole =
                        newLapanganWorkerRole.trim() ||
                        DEFAULT_LAPANGAN_ROLES[clean.toLowerCase()] ||
                        "Staff Lapangan";
                      const updatedCfg: PettyCashCustodiansConfig = {
                        ...custodiansConfig,
                        lapangan: [...custodiansConfig.lapangan, clean],
                        lapanganRoles: {
                          ...(custodiansConfig.lapanganRoles || {}),
                          [clean.toLowerCase()]: resolvedRole,
                        },
                        lapanganInactive: (custodiansConfig.lapanganInactive || []).filter(
                          (n) => n.toLowerCase() !== clean.toLowerCase()
                        ),
                      };
                      savePettyCashCustodians(updatedCfg);
                      setCustodiansConfig(updatedCfg);
                      setNewLapanganWorkerName("");
                      setNewLapanganWorkerRole("Staff Lapangan");
                      await handleSaveHoldersFromNmsa(getAllPettyCashHolders(updatedCfg));
                    }}
                    className="space-y-2.5"
                  >
                    <input
                      type="text"
                      value={newLapanganWorkerName}
                      onChange={(e) => setNewLapanganWorkerName(e.target.value)}
                      placeholder="Nama personel, misal: Andi Hasnawi / Suryo Pranoto"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                    <div className="flex gap-2">
                      <select
                        value={newLapanganWorkerRole}
                        onChange={(e) => setNewLapanganWorkerRole(e.target.value)}
                        className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
                      >
                        <option value="Staff Lapangan">Staff Lapangan</option>
                        <option value="Manager Lapangan">Manager Lapangan</option>
                      </select>
                      <button
                        type="submit"
                        className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs px-4 py-2 rounded-lg transition cursor-pointer flex items-center gap-1 shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Tambah</span>
                      </button>
                    </div>
                  </form>
                  <p className="text-[11px] text-slate-500 mt-2.5 leading-relaxed">
                    Nama aktif yang terdaftar di sini otomatis muncul sebagai opsi pemegang kas pada <strong>Petty Cash Lapangan</strong>.
                  </p>
                </div>

                <div className="lg:col-span-7 bg-white border border-amber-200/70 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 bg-amber-50/60 border-b border-amber-200/60 flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      Personel Lapangan Terdaftar &amp; Jabatan
                    </span>
                  </div>
                  {custodiansConfig.lapangan.length === 0 ? (
                    <div className="text-xs text-slate-400 italic py-6 text-center">
                      Belum ada karyawan lapangan terdaftar.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {custodiansConfig.lapangan.map((personName, lapIdx) => {
                        const roleLabel = getLapanganWorkerRole(personName, custodiansConfig);
                        const isLapActive = isLapanganWorkerActive(personName, custodiansConfig);
                        const isEditing = editingLapanganTarget?.originalName === personName;

                        return (
                          <div
                            key={personName}
                            className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition ${
                              isLapActive ? "hover:bg-amber-50/30" : "bg-slate-50/90 opacity-70"
                            }`}
                          >
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-2 flex-1">
                                <input
                                  type="text"
                                  value={editingLapanganTarget.name}
                                  onChange={(e) =>
                                    setEditingLapanganTarget({
                                      ...editingLapanganTarget,
                                      name: e.target.value,
                                    })
                                  }
                                  className="flex-1 min-w-[140px] bg-white border border-amber-400 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-900 focus:outline-none"
                                />
                                <input
                                  type="text"
                                  value={editingLapanganTarget.role}
                                  onChange={(e) =>
                                    setEditingLapanganTarget({
                                      ...editingLapanganTarget,
                                      role: e.target.value,
                                    })
                                  }
                                  placeholder="Jabatan..."
                                  className="w-40 bg-white border border-amber-400 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-800 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const nextName = editingLapanganTarget.name.trim();
                                    if (!nextName) return;
                                    const nextRole =
                                      editingLapanganTarget.role.trim() ||
                                      DEFAULT_LAPANGAN_ROLES[nextName.toLowerCase()] ||
                                      "Staff Lapangan";
                                    const oldKey = editingLapanganTarget.originalName.trim().toLowerCase();
                                    const nextKey = nextName.toLowerCase();
                                    const nextRoles = { ...(custodiansConfig.lapanganRoles || {}) };
                                    if (oldKey !== nextKey) delete nextRoles[oldKey];
                                    nextRoles[nextKey] = nextRole;

                                    const nextInactive = (custodiansConfig.lapanganInactive || []).map((n) =>
                                      n.toLowerCase() === oldKey ? nextKey : n
                                    );
                                    const updatedCfg: PettyCashCustodiansConfig = {
                                      ...custodiansConfig,
                                      lapangan: custodiansConfig.lapangan.map((n) =>
                                        n === editingLapanganTarget.originalName ? nextName : n
                                      ),
                                      lapanganRoles: nextRoles,
                                      lapanganInactive: nextInactive,
                                    };
                                    savePettyCashCustodians(updatedCfg);
                                    setCustodiansConfig(updatedCfg);
                                    setEditingLapanganTarget(null);
                                    await handleSaveHoldersFromNmsa(getAllPettyCashHolders(updatedCfg));
                                  }}
                                  className="p-1.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 cursor-pointer"
                                  title="Simpan Perubahan"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingLapanganTarget(null)}
                                  className="p-1.5 bg-slate-200 text-slate-700 rounded-lg hover:bg-slate-300 cursor-pointer"
                                  title="Batal"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                                  <span className="text-[11px] font-mono font-bold text-slate-400 w-5 text-center shrink-0">
                                    {lapIdx + 1}.
                                  </span>
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      isLapActive ? "bg-emerald-500" : "bg-slate-400"
                                    }`}
                                  />
                                  <span className="text-xs font-bold text-slate-900">{personName}</span>
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                                      roleLabel.toLowerCase().includes("manager")
                                        ? "bg-indigo-50 text-indigo-800 border-indigo-200"
                                        : "bg-amber-50 text-amber-900 border-amber-200"
                                    }`}
                                  >
                                    <Briefcase className="w-3 h-3 shrink-0" />
                                    <span>{roleLabel}</span>
                                  </span>
                                  <span
                                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                      isLapActive
                                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                        : "bg-slate-200 text-slate-600"
                                    }`}
                                  >
                                    {isLapActive ? "Aktif" : "Non-aktif"}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingLapanganTarget({
                                        originalName: personName,
                                        name: personName,
                                        role: roleLabel,
                                      })
                                    }
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 transition cursor-pointer"
                                    title="Edit Nama & Jabatan"
                                  >
                                    <Edit className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const key = personName.trim().toLowerCase();
                                      const nextInactive = isLapActive
                                        ? Array.from(new Set([...(custodiansConfig.lapanganInactive || []), key]))
                                        : (custodiansConfig.lapanganInactive || []).filter((n) => n.toLowerCase() !== key);
                                      const updatedCfg: PettyCashCustodiansConfig = {
                                        ...custodiansConfig,
                                        lapanganInactive: nextInactive,
                                      };
                                      savePettyCashCustodians(updatedCfg);
                                      setCustodiansConfig(updatedCfg);
                                      await handleSaveHoldersFromNmsa(getAllPettyCashHolders(updatedCfg));
                                    }}
                                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                                      isLapActive
                                        ? "text-amber-600 hover:text-amber-800 hover:bg-amber-100"
                                        : "text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50"
                                    }`}
                                    title={isLapActive ? "Nonaktifkan personel lapangan" : "Aktifkan kembali personel lapangan"}
                                  >
                                    {isLapActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      if (!window.confirm(`Hapus "${personName}" dari Daftar Karyawan Lapangan (Petty Cash Lapangan)?`)) return;
                                      const key = personName.trim().toLowerCase();
                                      const nextRoles = { ...(custodiansConfig.lapanganRoles || {}) };
                                      delete nextRoles[key];
                                      const updatedCfg: PettyCashCustodiansConfig = {
                                        ...custodiansConfig,
                                        lapangan: custodiansConfig.lapangan.filter((n) => n !== personName),
                                        lapanganRoles: nextRoles,
                                        lapanganInactive: (custodiansConfig.lapanganInactive || []).filter((n) => n.toLowerCase() !== key),
                                      };
                                      savePettyCashCustodians(updatedCfg);
                                      setCustodiansConfig(updatedCfg);
                                      await handleSaveHoldersFromNmsa(getAllPettyCashHolders(updatedCfg));
                                    }}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                                    title={`Hapus ${personName} dari daftar lapangan`}
                                  >
                                    <Trash className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* DATABASE BACKUP & PERSISTENCE MANAGEMENT CARD */}
            <div className="md:col-span-12 bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 text-white rounded-3xl p-6 sm:p-8 border border-slate-800 shadow-xl space-y-6 mt-2">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-800/80 pb-6">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[10px] font-extrabold uppercase px-3 py-1 rounded-full font-mono tracking-wider">
                      DATA PERSISTENCE & BACKUP SYSTEM
                    </span>
                  </div>
                  <h3 className="text-xl font-extrabold text-white font-display tracking-tight pt-1">
                    Pusat Cadangan & Pemulihan Database (Anti-Data Hilang)
                  </h3>
                  <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                    Seluruh data laporan absensi, uang makan, petty cash, rekening koran, dan karyawan tersimpan secara permanen di server & browser. Anda dapat mengunduh file cadangan (.json) atau menyimpannya ke Google Drive kapan saja untuk menjaga data tetap utuh saat aplikasi di-update.
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 px-3.5 py-2 rounded-2xl flex items-center gap-2 text-xs font-semibold">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Penyimpanan Aman</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Option 1: Download JSON Local Backup */}
                <div className="bg-slate-950/60 border border-slate-800/90 rounded-2xl p-5 space-y-4 hover:border-indigo-500/40 transition flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="w-10 h-10 bg-indigo-500/20 text-indigo-400 rounded-xl flex items-center justify-center border border-indigo-500/30">
                      <Download className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Unduh Cadangan (.json)</h4>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                        Simpan seluruh data ke perangkat Komputer/HP Anda sebagai berkas JSON cadangan.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={handleExportBackupJson}
                    className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs py-2.5 px-4 rounded-xl transition flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-indigo-600/20"
                  >
                    <Download className="w-4 h-4" />
                    <span>Unduh Database (.json)</span>
                  </button>
                </div>

                {/* Option 2: Restore JSON Backup File */}
                <div className="bg-slate-950/60 border border-slate-800/90 rounded-2xl p-5 space-y-4 hover:border-emerald-500/40 transition flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="w-10 h-10 bg-emerald-500/20 text-emerald-400 rounded-xl flex items-center justify-center border border-emerald-500/30">
                      <Upload className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Pulihkan Data (.json)</h4>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                        Unggah berkas JSON cadangan untuk memulihkan seluruh riwayat laporan kapan saja secara instan.
                      </p>
                    </div>
                  </div>
                  <label className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-2.5 px-4 rounded-xl transition flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-emerald-600/20 text-center">
                    <Upload className="w-4 h-4" />
                    <span>Pilih & Pulihkan Berkas</span>
                    <input
                      type="file"
                      accept=".json"
                      onChange={handleRestoreBackupJson}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* Option 3: Backup to Google Drive */}
                <div className="bg-slate-950/60 border border-slate-800/90 rounded-2xl p-5 space-y-4 hover:border-amber-500/40 transition flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="w-10 h-10 bg-amber-500/20 text-amber-400 rounded-xl flex items-center justify-center border border-amber-500/30">
                      <CloudUpload className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Backup ke Google Drive</h4>
                      <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                        Unggah berkas database (.json) langsung ke Google Drive di folder "Cadangan Database PT. NMSA".
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={handleSaveDatabaseBackupToDrive}
                    className="w-full bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs py-2.5 px-4 rounded-xl transition flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-amber-600/20"
                  >
                    <CloudUpload className="w-4 h-4" />
                    <span>{isDriveConnected ? "Simpan Backup di Drive" : "Hubungkan & Simpan Backup di Drive"}</span>
                  </button>
                </div>
              </div>
            </div>

          </div>
        )}

        {/* MODAL PENGATURAN SISTEM (IKON GEAR) */}
        <AnimatePresence>
          {showSystemSettingsModal && (
            <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
              >
                {/* Header */}
                <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 px-6 py-4 text-white flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 rounded-2xl">
                      <Settings className="w-5 h-5 text-amber-400" />
                    </div>
                    <div>
                      <h3 className="font-bold text-white font-display text-base">
                        Pengaturan Sistem &amp; Otomasi Absensi
                      </h3>
                      <p className="text-xs text-slate-300">
                        Konfigurasi jam pengiriman pesan massal, upload Google Drive, uang makan &amp; presensi
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowSystemSettingsModal(false)}
                    className="p-1.5 rounded-xl hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer"
                  >
                    &times;
                  </button>
                </div>

                {/* Sub-Tabs Navigation */}
                <div className="flex border-b border-slate-200 bg-slate-50 px-6 pt-3 gap-2 overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setSettingsTab('schedule')}
                    className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      settingsTab === 'schedule'
                        ? 'border-indigo-600 text-indigo-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Jadwal &amp; Jam Otomatis</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSettingsTab('allowance')}
                    className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      settingsTab === 'allowance'
                        ? 'border-indigo-600 text-indigo-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    <span>Uang Makan Harian</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSettingsTab('attendance')}
                    className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      settingsTab === 'attendance'
                        ? 'border-indigo-600 text-indigo-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Presensi &amp; Aturan Absen</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSettingsTab('danger')}
                    className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      settingsTab === 'danger'
                        ? 'border-rose-600 text-rose-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Trash className="w-3.5 h-3.5" />
                    <span>Data Karyawan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSettingsTab('quota')}
                    className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      settingsTab === 'quota'
                        ? 'border-indigo-600 text-indigo-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>Kuota Firebase</span>
                  </button>
                </div>

                {/* Body Content */}
                <div className="p-6 overflow-y-auto space-y-6 text-sm flex-1">
                  {/* TAB 1: JADWAL & JAM OTOMATIS */}
                  {settingsTab === 'schedule' && (
                    <div className="space-y-6 animate-in fade-in duration-150">
                      {/* Section 1: Pengiriman Pesan Massal WA */}
                      <div className="p-4 rounded-2xl bg-indigo-50/50 border border-indigo-200/80 space-y-3.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="p-2 bg-indigo-600 text-white rounded-xl">
                              <MessageSquare className="w-4 h-4" />
                            </div>
                            <div>
                              <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                                1. Jam Mulai Pengiriman Pesan Massal (WA Bot)
                              </h4>
                              <p className="text-[11px] text-slate-500">
                                Jam berapa pengingat harian otomatis dikirimkan ke seluruh nomor WA karyawan
                              </p>
                            </div>
                          </div>
                          <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                            autoReminderEnabled
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : 'bg-slate-100 text-slate-600 border border-slate-300'
                          }`}>
                            {autoReminderEnabled ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                          <div className="space-y-1.5">
                            <label className="text-xs font-bold text-slate-700">Waktu / Jam Pengiriman:</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="time"
                                value={autoReminderHour}
                                onChange={(e) => {
                                  const newHour = e.target.value;
                                  setAutoReminderHour(newHour);
                                  localStorage.setItem("wa_auto_reminder_hour", newHour);
                                }}
                                className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold text-slate-900 font-mono focus:ring-2 focus:ring-indigo-500 focus:outline-none w-full shadow-2xs"
                              />
                            </div>
                            {/* Quick Presets */}
                            <div className="flex items-center gap-1.5 pt-1 overflow-x-auto">
                              {['07:00', '07:30', '08:00', '08:30', '09:00'].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => {
                                    setAutoReminderHour(preset);
                                    localStorage.setItem("wa_auto_reminder_hour", preset);
                                  }}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition cursor-pointer border ${
                                    autoReminderHour === preset
                                      ? 'bg-indigo-600 text-white border-indigo-700'
                                      : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                            <span className="text-[10px] text-slate-500">Waktu Indonesia Barat (WIB) / Zona Lokal</span>
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-xs font-bold text-slate-700">Status Otomasi Pesan:</label>
                            <button
                              type="button"
                              onClick={() => {
                                const nextVal = !autoReminderEnabled;
                                setAutoReminderEnabled(nextVal);
                                localStorage.setItem("wa_auto_reminder_enabled", nextVal ? "true" : "false");
                              }}
                              className={`w-full py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border ${
                                autoReminderEnabled
                                  ? 'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                              }`}
                            >
                              <CheckCircle className="w-4 h-4" />
                              <span>{autoReminderEnabled ? 'Pengingat Otomatis Aktif' : 'Klik untuk Aktifkan'}</span>
                            </button>
                            <span className="text-[10px] text-slate-500">Kirim serentak ke seluruh karyawan aktif yang belum absen</span>
                          </div>
                        </div>

                        <div className="bg-white/80 p-2.5 rounded-xl border border-indigo-100 text-[11px] text-slate-600 leading-relaxed">
                          💡 <strong>Cara Kerja:</strong> Pada jam <strong>{autoReminderHour} WIB</strong> setiap hari kerja, bot otomatis mendeteksi siapa saja karyawan yang belum check-in dan mengirimkan tautan presensi mandiri mereka langsung ke WhatsApp masing-masing.
                        </div>
                      </div>

                      {/* Section 2: Jadwal Upload Otomatis Google Drive + UptimeRobot 24 Jam (1x/Hari) */}
                      <div className="p-4 rounded-2xl bg-emerald-50/50 border border-emerald-200/80 space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <div className="p-2 bg-emerald-600 text-white rounded-xl">
                              <CloudUpload className="w-4 h-4" />
                            </div>
                            <div>
                              <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                                2. Jam Upload / Cadangan Otomatis ke Google Drive (1x Sehari)
                              </h4>
                              <p className="text-[11px] text-slate-500">
                                Atur jam pencadangan otomatis ke Google Drive walau aplikasi tidak dibuka (via UptimeRobot)
                              </p>
                            </div>
                          </div>
                          <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 ${
                            autoBackupSettings.autoSyncAbsen || autoBackupSettings.enabled
                              ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                              : "bg-slate-100 text-slate-600 border-slate-300"
                          }`}>
                            {autoBackupSettings.autoSyncAbsen || autoBackupSettings.enabled ? "Aktif 1x/Hari" : "Nonaktif"}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                          <div className="space-y-1.5">
                            <label className="text-xs font-bold text-slate-700">Jam Mulai Pencadangan Harian (WIB):</label>
                            <div className="flex items-center gap-2">
                              <input
                                type="time"
                                value={driveUploadHour}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDriveUploadHour(val);
                                  syncDriveScheduleToCloud({ uploadHour: val });
                                }}
                                className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold text-slate-900 font-mono focus:ring-2 focus:ring-emerald-500 focus:outline-none w-full shadow-2xs"
                              />
                            </div>
                            {/* Quick Presets for Drive Upload */}
                            <div className="flex items-center gap-1.5 pt-1 overflow-x-auto">
                              {['16:00', '16:30', '17:00', '17:30', '18:00', '19:00'].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => {
                                    setDriveUploadHour(preset);
                                    syncDriveScheduleToCloud({ uploadHour: preset });
                                  }}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition cursor-pointer border ${
                                    driveUploadHour === preset
                                      ? 'bg-emerald-600 text-white border-emerald-700'
                                      : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                            <span className="text-[10px] text-slate-500">Hanya dieksekusi 1x per hari setelah jam ini (WIB)</span>
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-bold text-slate-700">Status &amp; Hari Aktif:</label>
                            <button
                              type="button"
                              onClick={() => {
                                const nextVal = !(autoBackupSettings.autoSyncAbsen || autoBackupSettings.enabled);
                                syncDriveScheduleToCloud({ enabled: nextVal });
                              }}
                              className={`w-full py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border ${
                                autoBackupSettings.autoSyncAbsen || autoBackupSettings.enabled
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 shadow-xs'
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                              }`}
                            >
                              <ShieldCheck className="w-4 h-4" />
                              <span>{autoBackupSettings.autoSyncAbsen || autoBackupSettings.enabled ? 'Cadangan Otomatis Aktif' : 'Cadangan Dinonaktifkan'}</span>
                            </button>
                            <label className="flex items-center gap-2 text-[11px] text-slate-700 font-semibold cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={autoDriveSkipWeekends}
                                onChange={(e) => {
                                  const nextSkip = e.target.checked;
                                  setAutoDriveSkipWeekends(nextSkip);
                                  syncDriveScheduleToCloud({ skipWeekends: nextSkip });
                                }}
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                              />
                              <span>Lewati Sabtu &amp; Minggu jika tidak ada data absen</span>
                            </label>
                          </div>
                        </div>

                        {/* UptimeRobot Cron URL & Server Auth Box */}
                        <div className="p-3 rounded-xl bg-white border border-emerald-200 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                              <Globe className="w-3.5 h-3.5 text-emerald-600" />
                              Link UptimeRobot (Pencadangan Server 1x/Hari)
                            </span>
                            <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                              hasServerDriveAuth
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-amber-50 text-amber-800 border-amber-200"
                            }`}>
                              {serverDriveAuthMode === "oauth_refresh"
                                ? `OAuth Refresh Token Siap${connectedDriveEmail ? ` (${connectedDriveEmail})` : ""}`
                                : serverDriveAuthMode === "service_account"
                                ? "Service Account Terdeteksi"
                                : "Kredensial Drive Server Belum Disetel"}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              readOnly
                              value={typeof window !== "undefined" ? `${window.location.origin}/api/attendance/cron-drive-backup` : "/api/attendance/cron-drive-backup"}
                              className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-800 select-all"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const url = `${window.location.origin}/api/attendance/cron-drive-backup`;
                                navigator.clipboard.writeText(url);
                                setCopiedDriveCronUrl(true);
                                setTimeout(() => setCopiedDriveCronUrl(false), 2500);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                            >
                              {copiedDriveCronUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                              <span>{copiedDriveCronUrl ? "Tersalin!" : "Salin Link"}</span>
                            </button>
                          </div>

                          <p className="text-[10px] text-slate-600 leading-relaxed bg-emerald-50/60 border border-emerald-100 rounded-lg px-2.5 py-1.5">
                            <strong>1 Link Saja:</strong> Anda <strong>tidak perlu</strong> membuat link UptimeRobot terpisah untuk refresh token. Cukup pasang link ini di UptimeRobot (disarankan interval <strong>5 menit</strong>) — server otomatis memperbarui Access Token Drive dari <strong>Refresh Token permanen</strong> sebelum menyimpan <strong>1x/hari</strong> sesuai jam WIB.
                          </p>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-600">
                            <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
                              <span className="font-semibold text-slate-500 block text-[10px]">Sukses Terakhir (1x/Hari):</span>
                              <span className="font-mono font-bold text-slate-800">
                                {lastDriveBackupSentDate || "Belum pernah"}
                              </span>
                            </div>
                            <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
                              <span className="font-semibold text-slate-500 block text-[10px]">Ping UptimeRobot Terakhir:</span>
                              <span className="font-mono font-bold text-slate-800">
                                {lastDriveBackupPing || "Menunggu ping"}
                              </span>
                            </div>
                          </div>

                          {lastDriveBackupStatus && (
                            <p className="text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100">
                              <strong>Status:</strong> {lastDriveBackupStatus}
                            </p>
                          )}

                          {/* Server 24/7 Drive Token Setup Accordion */}
                          <div className={`rounded-xl border p-2.5 space-y-2 ${
                            hasServerDriveAuth
                              ? "bg-slate-50 border-slate-200"
                              : "bg-amber-50/70 border-amber-200"
                          }`}>
                            <div className="flex items-center justify-between gap-2">
                              <div className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5">
                                <Lock className="w-3.5 h-3.5 text-amber-600" />
                                <span>
                                  {hasServerDriveAuth
                                    ? "Pengaturan Token Google Drive 24 Jam (Server)"
                                    : "Wajib Atur Token Google Drive 24 Jam agar UptimeRobot Bisa Simpan"}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setShowDriveServerAuthSetup((prev) => !prev)}
                                className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[10px] font-bold text-slate-700 cursor-pointer shrink-0"
                              >
                                {showDriveServerAuthSetup ? "Tutup" : hasServerDriveAuth ? "Ubah Token" : "Atur Sekarang"}
                              </button>
                            </div>

                            {!hasServerDriveAuth && !showDriveServerAuthSetup && (
                              <p className="text-[10px] text-amber-900 leading-relaxed">
                                Token login browser Google Drive hanya berlaku 1 jam. Agar UptimeRobot bisa menyimpan otomatis saat aplikasi ditutup, klik <strong>Atur Sekarang</strong> untuk menghubungkan <strong>OAuth Refresh Token permanen</strong> (atau isi <code className="font-mono bg-white px-1 rounded">GOOGLE_DRIVE_REFRESH_TOKEN</code> di Render).
                              </p>
                            )}

                            {showDriveServerAuthSetup && (
                              <div className="space-y-2.5 pt-1 border-t border-slate-200/80">
                                <div className="space-y-1">
                                  <span className="text-[10px] font-bold text-slate-600 block">
                                    Redirect URI (daftarkan di Google Cloud Console &rarr; OAuth 2.0 Client):
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      readOnly
                                      value={typeof window !== "undefined" ? `${window.location.origin}/api/attendance/drive-oauth-callback` : "/api/attendance/drive-oauth-callback"}
                                      className="flex-1 bg-white border border-slate-200 rounded-lg px-2 py-1 text-[10px] font-mono text-slate-700 select-all"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const uri = `${window.location.origin}/api/attendance/drive-oauth-callback`;
                                        navigator.clipboard.writeText(uri);
                                        setCopiedOAuthRedirectUri(true);
                                        setTimeout(() => setCopiedOAuthRedirectUri(false), 2000);
                                      }}
                                      className="px-2 py-1 rounded-lg bg-slate-800 text-white text-[10px] font-bold cursor-pointer shrink-0"
                                    >
                                      {copiedOAuthRedirectUri ? "Tersalin" : "Salin URI"}
                                    </button>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <div className="space-y-1">
                                    <label className="text-[10px] font-bold text-slate-700 block">Google OAuth Client ID:</label>
                                    <input
                                      type="text"
                                      value={oauthClientIdInput}
                                      onChange={(e) => {
                                        setOauthClientIdInput(e.target.value);
                                        setGeneratedOAuthConnectUrl("");
                                      }}
                                      placeholder="123456-xxx.apps.googleusercontent.com"
                                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] font-mono text-slate-800"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <label className="text-[10px] font-bold text-slate-700 block">Google OAuth Client Secret:</label>
                                    <input
                                      type="password"
                                      value={oauthClientSecretInput}
                                      onChange={(e) => {
                                        setOauthClientSecretInput(e.target.value);
                                        setGeneratedOAuthConnectUrl("");
                                      }}
                                      placeholder="GOCSPX-..."
                                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] font-mono text-slate-800"
                                    />
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[10px] font-bold text-slate-700 block">
                                    Refresh Token (Opsional jika ingin hubungkan otomatis via tombol di bawah):
                                  </label>
                                  <input
                                    type="password"
                                    value={oauthRefreshTokenInput}
                                    onChange={(e) => setOauthRefreshTokenInput(e.target.value)}
                                    placeholder="1//0g... (kosongkan jika pakai tombol Siapkan Login Google)"
                                    className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-[11px] font-mono text-slate-800"
                                  />
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isSavingServerOAuth}
                                    onClick={async () => {
                                      setIsSavingServerOAuth(true);
                                      setServerOAuthMessage(null);
                                      setGeneratedOAuthConnectUrl("");
                                      try {
                                        const res = await apiFetch("/api/attendance/drive-oauth-init", {
                                          method: "POST",
                                          headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify({
                                            clientId: oauthClientIdInput,
                                            clientSecret: oauthClientSecretInput,
                                            folderId: autoDriveBackupFolderId,
                                            originOverride: typeof window !== "undefined" ? window.location.origin : "",
                                          }),
                                        });
                                        const data = await res.json().catch(() => ({}));
                                        if (res.ok && data?.authUrl) {
                                          setGeneratedOAuthConnectUrl(data.authUrl);
                                          setServerOAuthMessage({
                                            type: "success",
                                            text: "Tautan otorisasi siap! Klik tombol 'Buka Login Google Drive 24 Jam' di bawah.",
                                          });
                                        } else {
                                          setServerOAuthMessage({
                                            type: "error",
                                            text: data?.error || "Gagal menyiapkan otorisasi OAuth.",
                                          });
                                        }
                                      } catch (err: any) {
                                        setServerOAuthMessage({
                                          type: "error",
                                          text: err?.message || "Gagal menghubungi server.",
                                        });
                                      } finally {
                                        setIsSavingServerOAuth(false);
                                      }
                                    }}
                                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                                  >
                                    {isSavingServerOAuth ? "Memproses..." : "Siapkan Login OAuth 24 Jam"}
                                  </button>

                                  {oauthRefreshTokenInput.trim() && (
                                    <button
                                      type="button"
                                      disabled={isSavingServerOAuth}
                                      onClick={async () => {
                                        setIsSavingServerOAuth(true);
                                        setServerOAuthMessage(null);
                                        try {
                                          const res = await apiFetch("/api/attendance/drive-oauth-config", {
                                            method: "POST",
                                            headers: { "Content-Type": "application/json" },
                                            body: JSON.stringify({
                                              clientId: oauthClientIdInput,
                                              clientSecret: oauthClientSecretInput,
                                              refreshToken: oauthRefreshTokenInput,
                                              folderId: autoDriveBackupFolderId,
                                            }),
                                          });
                                          const data = await res.json().catch(() => ({}));
                                          if (res.ok && data?.success) {
                                            setServerOAuthMessage({
                                              type: "success",
                                              text: data.message || "Refresh Token tersimpan di server!",
                                            });
                                            setOauthRefreshTokenInput("");
                                            await fetchSharedState(true);
                                          } else {
                                            setServerOAuthMessage({
                                              type: "error",
                                              text: data?.error || "Refresh Token tidak valid.",
                                            });
                                          }
                                        } catch (err: any) {
                                          setServerOAuthMessage({
                                            type: "error",
                                            text: err?.message || "Gagal menyimpan token.",
                                          });
                                        } finally {
                                          setIsSavingServerOAuth(false);
                                        }
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      Verifikasi &amp; Simpan Token
                                    </button>
                                  )}
                                </div>

                                {generatedOAuthConnectUrl && (
                                  <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[10px] font-semibold text-indigo-900">
                                      Langkah berikutnya: Login &amp; izinkan akses Google Drive (tab baru), lalu klik Uji Cron Server.
                                    </span>
                                    <a
                                      href={generatedOAuthConnectUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={() => {
                                        const onFocusBack = () => {
                                          fetchSharedState(true);
                                          window.removeEventListener("focus", onFocusBack);
                                        };
                                        window.addEventListener("focus", onFocusBack);
                                      }}
                                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                      <span>Buka Login Google Drive 24 Jam</span>
                                    </a>
                                  </div>
                                )}

                                {serverOAuthMessage && (
                                  <div className={`p-2 rounded-lg text-[10px] font-semibold border ${
                                    serverOAuthMessage.type === "success"
                                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                      : "bg-rose-50 text-rose-800 border-rose-200"
                                  }`}>
                                    {serverOAuthMessage.text}
                                  </div>
                                )}

                                <p className="text-[10px] text-slate-500 leading-relaxed">
                                  <strong>Catatan Render Free Plan:</strong> Agar tidak hilang saat Render restart/deploy ulang, simpan juga <code className="font-mono bg-white px-1 rounded">GOOGLE_OAUTH_CLIENT_ID</code>, <code className="font-mono bg-white px-1 rounded">GOOGLE_OAUTH_CLIENT_SECRET</code>, <code className="font-mono bg-white px-1 rounded">GOOGLE_DRIVE_REFRESH_TOKEN</code>, serta <code className="font-mono bg-white px-1 rounded">FIREBASE_ADMIN_EMAIL</code> &amp; <code className="font-mono bg-white px-1 rounded">FIREBASE_ADMIN_PASSWORD</code> di Render Environment Variables.
                                </p>
                              </div>
                            )}
                          </div>

                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-slate-700">
                              ID Folder Target Google Drive (Opsional / Khusus Shared Folder):
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={autoDriveBackupFolderId}
                                onChange={(e) => setAutoDriveBackupFolderId(e.target.value)}
                                onBlur={() => syncDriveScheduleToCloud({ folderId: autoDriveBackupFolderId })}
                                placeholder="Kosongkan jika pakai OAuth Refresh Token (otomatis ke ABSENSI-NMSA-APP)"
                                className="flex-1 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => syncDriveScheduleToCloud({ folderId: autoDriveBackupFolderId })}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                              >
                                Simpan
                              </button>
                            </div>
                          </div>

                          {driveCronTestMessage && (
                            <div className={`p-2 rounded-lg text-[11px] font-semibold border ${
                              driveCronTestMessage.type === "success"
                                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                                : "bg-rose-50 text-rose-800 border-rose-200"
                            }`}>
                              {driveCronTestMessage.text}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-100">
                          <div className="flex flex-wrap items-center gap-3">
                            <button
                              type="button"
                              disabled={isTestingDriveCron}
                              onClick={handleTestServerDriveCron}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                            >
                              <Zap className="w-3.5 h-3.5" />
                              <span>{isTestingDriveCron ? "Menjalankan Cron Server..." : "Uji Cron Server Sekarang"}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isDriveAutoSyncing}
                              onClick={async () => {
                                setIsDriveAutoSyncing(true);
                                try {
                                  const res = await googleDriveAutoBackup.backupAbsensi({
                                    exportDate: new Date().toISOString(),
                                    records: attendanceRecords,
                                    workers
                                  });
                                  if (res.success) {
                                    alert("✓ Sukses! Berkas absensi harian dan bulanan berhasil diunggah dan diperbarui di Google Drive!");
                                  } else {
                                    alert("Pemberitahuan: " + (res.error || "Gagal mengunggah ke Google Drive"));
                                  }
                                } catch (err: any) {
                                  alert("Gagal mengunggah: " + err.message);
                                } finally {
                                  setIsDriveAutoSyncing(false);
                                }
                              }}
                              className="text-xs font-bold text-emerald-700 hover:text-emerald-900 underline flex items-center gap-1.5 cursor-pointer"
                            >
                              <CloudUpload className="w-3.5 h-3.5" />
                              <span>{isDriveAutoSyncing ? 'Sedang Mengunggah...' : 'Backup Langsung dari Browser'}</span>
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setShowSystemSettingsModal(false);
                              setShowAutoBackupModal(true);
                            }}
                            className="text-[11px] font-bold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                          >
                            Lihat Log Riwayat Drive &rarr;
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 2: UANG MAKAN HARIAN */}
                  {settingsTab === 'allowance' && (
                    <div className="space-y-4 animate-in fade-in duration-150">
                      <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200/80 space-y-3">
                        <div className="flex items-center gap-2">
                          <DollarSign className="w-4 h-4 text-amber-600" />
                          <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                            Tarif Uang Makan Harian (Meal Allowance)
                          </h4>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          Tentukan besaran nominal uang makan default per hari kehadiran untuk seluruh karyawan lapangan PT. NMSA.
                        </p>

                        <div className="space-y-1.5 max-w-sm pt-2">
                          <label className="text-xs font-bold text-slate-700">Nominal Uang Makan (Rp/Hari):</label>
                          <div className="relative">
                            <span className="absolute left-3 top-2.5 text-xs font-bold text-slate-400">Rp</span>
                            <input
                              type="number"
                              value={globalAllowance}
                              onChange={(e) => {
                                const val = parseInt(e.target.value, 10) || 0;
                                setGlobalAllowance(val);
                                localStorage.setItem("global_allowance", String(val));
                                setAttendanceRecords(attendanceRecords.map(r => ({
                                  ...r,
                                  dailyAllowance: val
                                })));
                              }}
                              className="w-full bg-white border border-slate-300 rounded-xl pl-9 pr-3 py-2 text-sm font-bold text-slate-900 font-mono focus:ring-2 focus:ring-amber-500 focus:outline-none shadow-2xs"
                              placeholder="25000"
                            />
                          </div>
                        </div>

                        <div className="p-3 bg-white/80 rounded-xl border border-amber-200/60 text-xs text-slate-600">
                          Total tarif per hari saat ini: <strong>Rp {globalAllowance.toLocaleString('id-ID')} / hari kerja</strong>. Nilai ini otomatis menjadi acuan perhitungan pada formulir rekap uang makan mingguan hari Jumat.
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 3: PRESENSI, JAM KERJA & ATURAN ABSEN LAINNYA */}
                  {settingsTab === 'attendance' && (
                    <div className="space-y-5 animate-in fade-in duration-150">
                      {/* JAM MASUK & PULANG KERJA STANDAR */}
                      <div className="p-4 rounded-2xl bg-indigo-50/50 border border-indigo-200/70 space-y-3">
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-indigo-600" />
                          <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                            1. Jam Masuk &amp; Jam Pulang Kerja Standar
                          </h4>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Jam operasional kantor &amp; lapangan untuk mendeteksi status ketepatan waktu hadir dan waktu checkout harian.
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-slate-700">Jam Masuk Standar:</label>
                            <input
                              type="time"
                              value={workStartTime}
                              onChange={(e) => setWorkStartTime(e.target.value)}
                              className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold font-mono text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-none shadow-2xs"
                            />
                            <span className="text-[10px] text-slate-400">Default: 08:00 WIB</span>
                          </div>

                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-slate-700">Jam Pulang Kerja (Checkout):</label>
                            <input
                              type="time"
                              value={workEndTime}
                              onChange={(e) => setWorkEndTime(e.target.value)}
                              className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold font-mono text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:outline-none shadow-2xs"
                            />
                            <span className="text-[10px] text-slate-400">Default: 17:00 WIB</span>
                          </div>
                        </div>
                      </div>

                      {/* TOLERANSI KETERLAMBATAN & CUTOFF */}
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600" />
                          <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                            2. Toleransi Keterlambatan &amp; Batas Akhir Presensi (Cut-Off)
                          </h4>
                        </div>

                        <div className="space-y-2">
                          <label className="text-[11px] font-bold text-slate-700">Toleransi Waktu Keterlambatan:</label>
                          <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                            {[
                              { label: '0 Menit (Tepat)', val: '0' },
                              { label: '15 Menit', val: '15' },
                              { label: '30 Menit', val: '30' },
                              { label: '45 Menit', val: '45' },
                              { label: '60 Menit', val: '60' },
                            ].map((opt) => (
                              <button
                                key={opt.val}
                                type="button"
                                onClick={() => setLateToleranceMinutes(opt.val)}
                                className={`py-1.5 px-2 rounded-lg text-xs font-bold transition text-center cursor-pointer border ${
                                  lateToleranceMinutes === opt.val
                                    ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                                    : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-250'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1 pt-2">
                          <label className="text-[11px] font-bold text-slate-700">Jam Batas Akhir Presensi Hari Ini (Cut-Off):</label>
                          <div className="flex items-center gap-3">
                            <input
                              type="time"
                              value={cutoffHour}
                              onChange={(e) => setCutoffHour(e.target.value)}
                              className="w-40 bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold font-mono text-slate-900 focus:ring-2 focus:ring-amber-500 focus:outline-none shadow-2xs"
                            />
                            <span className="text-[10px] text-slate-500 leading-tight">
                              Setelah jam ini, karyawan yang belum hadir akan ditandai terlambat/alpa pada rekap harian.
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* HARI KERJA OPERASIONAL */}
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                        <div className="flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-indigo-600" />
                          <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                            3. Hari Kerja Operasional Perusahaan
                          </h4>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {[
                            { id: '5_days', title: '5 Hari Kerja (Senin - Jumat)', desc: 'Sabtu & Minggu libur / uang makan rekap hari Jumat' },
                            { id: '6_days', title: '6 Hari Kerja (Senin - Sabtu)', desc: 'Minggu libur / uang makan aktif hingga hari Sabtu' },
                          ].map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setWorkDaysMode(item.id)}
                              className={`p-3 rounded-xl text-left border transition cursor-pointer flex flex-col justify-between ${
                                workDaysMode === item.id
                                  ? 'bg-indigo-50 border-indigo-400 text-indigo-950 shadow-xs'
                                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-250'
                              }`}
                            >
                              <span className="font-bold text-xs">{item.title}</span>
                              <span className="text-[10px] text-slate-500 mt-1">{item.desc}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* RADIUS GPS LOKASI */}
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                        <div className="flex items-center gap-2">
                          <MapPin className="w-4 h-4 text-emerald-600" />
                          <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                            4. Toleransi Radius Lokasi Kantor (GPS)
                          </h4>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Jarak maksimal yang diperbolehkan saat karyawan melakukan verifikasi lokasi koordinat kantor di Wisma NMSA.
                        </p>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                          {[
                            { label: '50 Meter', val: '50' },
                            { label: '100 Meter (Standar)', val: '100' },
                            { label: '250 Meter', val: '250' },
                            { label: 'Bebas / Lapangan', val: '99999' }
                          ].map((opt) => (
                            <button
                              key={opt.val}
                              type="button"
                              onClick={() => {
                                setGeoRadiusSetting(opt.val);
                                localStorage.setItem("office_geo_radius", opt.val);
                              }}
                              className={`py-2 px-2.5 rounded-xl text-xs font-bold transition text-center cursor-pointer border ${
                                geoRadiusSetting === opt.val
                                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-250'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 4: DATA KARYAWAN */}
                  {settingsTab === 'danger' && (
                    <div className="space-y-4 animate-in fade-in duration-150">
                      <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-3">
                        <div className="flex items-center gap-2">
                          <Trash className="w-4 h-4 text-rose-600" />
                          <h4 className="font-bold text-rose-950 text-xs sm:text-sm">
                            Tindakan Berbahaya: Reset Seluruh Karyawan
                          </h4>
                        </div>
                        <p className="text-xs text-rose-800 leading-relaxed">
                          Tindakan ini akan mengosongkan seluruh daftar Karyawan Perusahaan HO ({hoWorkers.length} data karyawan). Pastikan Anda telah memiliki cadangan data sebelum melanjutkan.
                        </p>

                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm("PERINGATAN: Apakah Anda yakin ingin mengosongkan SELURUH data Karyawan Perusahaan HO? Tindakan ini tidak dapat dibatalkan.")) {
                              const allIds = workers.map(w => w.id);
                              const updatedDeleted = saveDeletedWorkerIds([...getDeletedWorkerIds(), ...allIds]);
                              setWorkers([]);
                              localStorage.setItem("karyawan_uang_makan", JSON.stringify([]));
                              localStorage.setItem("workers_v1", JSON.stringify([]));
                              saveWorkersListToFirestore([], updatedDeleted).catch(() => {});
                              syncStateToServer([], attendanceRecords, weeklyReports).catch(() => {});
                              setShowSystemSettingsModal(false);
                            }
                          }}
                          className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash className="w-3.5 h-3.5" />
                          <span>Kosongkan / Bersihkan Semua Karyawan</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* TAB 5: MONITORING KUOTA FIREBASE */}
                  {settingsTab === 'quota' && (() => {
                    const qMetrics = getFirestoreQuotaMetrics();
                    const qExceeded = isFirestoreQuotaExceeded();
                    const rPct = Math.min(100, Math.round((qMetrics.reads / qMetrics.maxDailyReads) * 1000) / 10);
                    const wPct = Math.min(100, Math.round((qMetrics.writes / qMetrics.maxDailyWrites) * 1000) / 10);
                    const dPct = Math.min(100, Math.round((qMetrics.deletes / qMetrics.maxDailyDeletes) * 1000) / 10);

                    return (
                      <div className="space-y-4 animate-in fade-in duration-150">
                        {/* Status Header Banner */}
                        <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <Activity className="w-4 h-4 text-indigo-600" />
                              <h4 className="font-bold text-indigo-950 text-xs sm:text-sm">
                                Monitoring Kuota Harian Firebase Firestore (Spark Plan)
                              </h4>
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              qExceeded ? 'bg-rose-100 text-rose-800 border border-rose-300' : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            }`}>
                              {qExceeded ? 'Mode Cooldown / Terlampaui' : '● Koneksi Cloud Aktif'}
                            </span>
                          </div>
                          <p className="text-xs text-indigo-800 leading-relaxed">
                            Data karyawan dan NPWP sekarang disimpan secara per-dokumen tunggal. Setiap kali menambah atau menghapus karyawan, hanya 1 operasi tulis atau hapus yang dikirim ke Firebase Firestore, sehingga kuota gratis 50.000 reads &amp; 20.000 writes/hari tetap aman dan tidak terkuras.
                          </p>
                        </div>

                        {/* Metric Cards Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-1.5 shadow-3xs">
                            <div className="text-[10px] font-mono font-bold text-slate-500 uppercase tracking-wider flex justify-between">
                              <span>Reads Hari Ini</span>
                              <span>{rPct}%</span>
                            </div>
                            <div className="text-xl font-black text-slate-900">
                              {qMetrics.reads.toLocaleString('id-ID')} <span className="text-xs font-normal text-slate-400">/ 50.000</span>
                            </div>
                            <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                              <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.max(2, rPct)}%` }} />
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              Sisa: {(qMetrics.maxDailyReads - qMetrics.reads).toLocaleString('id-ID')}
                            </div>
                          </div>

                          <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-1.5 shadow-3xs">
                            <div className="text-[10px] font-mono font-bold text-slate-500 uppercase tracking-wider flex justify-between">
                              <span>Writes Hari Ini</span>
                              <span>{wPct}%</span>
                            </div>
                            <div className="text-xl font-black text-slate-900">
                              {qMetrics.writes.toLocaleString('id-ID')} <span className="text-xs font-normal text-slate-400">/ 20.000</span>
                            </div>
                            <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                              <div className="h-full bg-amber-500 rounded-full" style={{ width: `${Math.max(2, wPct)}%` }} />
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              Sisa: {(qMetrics.maxDailyWrites - qMetrics.writes).toLocaleString('id-ID')}
                            </div>
                          </div>

                          <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-1.5 shadow-3xs">
                            <div className="text-[10px] font-mono font-bold text-slate-500 uppercase tracking-wider flex justify-between">
                              <span>Deletes Hari Ini</span>
                              <span>{dPct}%</span>
                            </div>
                            <div className="text-xl font-black text-slate-900">
                              {qMetrics.deletes.toLocaleString('id-ID')} <span className="text-xs font-normal text-slate-400">/ 20.000</span>
                            </div>
                            <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                              <div className="h-full bg-rose-500 rounded-full" style={{ width: `${Math.max(2, dPct)}%` }} />
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              Sisa: {(qMetrics.maxDailyDeletes - qMetrics.deletes).toLocaleString('id-ID')}
                            </div>
                          </div>
                        </div>

                        {/* Synchronization Status */}
                        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                          <div className="font-bold text-slate-800 flex items-center gap-1.5">
                            <Database className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Koleksi Terhubung &amp; Sinkronisasi Permanen:</span>
                          </div>
                          <ul className="space-y-1 text-slate-600 pl-4 list-disc text-[11px]">
                            <li><strong>workers</strong>: Menyimpan {workers.length} data karyawan ke Firestore. Tidak akan hilang walau browser di-refresh atau di-clear cache.</li>
                            <li><strong>npwp_records</strong>: Sinkronisasi data NPWP vendor/perusahaan secara discrete per dokumen.</li>
                            <li><strong>attendance</strong>: Riwayat absensi harian terpusat (`attendance/current_records`).</li>
                          </ul>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Footer */}
                <div className="bg-slate-50 border-t border-slate-200 px-6 py-3.5 flex items-center justify-between">
                  <span className="text-[11px] text-slate-500">
                    Perubahan langsung tersimpan otomatis di perangkat Anda &amp; sistem.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSystemSettingsModal(false)}
                    className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition cursor-pointer shadow-xs"
                  >
                    Tutup Pengaturan
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* MODAL PENGATURAN CADANGAN OTOMATIS GOOGLE DRIVE */}
        <AnimatePresence>
          {showAutoBackupModal && (
            <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
              >
                {/* Header */}
                <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 px-6 py-4 text-white flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-2xl">
                      <CloudUpload className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-bold text-white font-display text-base">
                        Pengaturan Cadangan Otomatis Google Drive
                      </h3>
                      <p className="text-xs text-slate-300">
                        Penyimpanan berkala data absensi dan database ke cloud
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowAutoBackupModal(false)}
                    className="p-1.5 rounded-xl hover:bg-white/20 text-slate-300 hover:text-white transition cursor-pointer"
                  >
                    &times;
                  </button>
                </div>

                {/* Body Content */}
                <div className="p-6 overflow-y-auto space-y-5 text-sm">
                  {/* Status Banner */}
                  <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 flex items-start gap-3.5">
                    <div className="p-2 bg-emerald-600 text-white rounded-xl mt-0.5 shrink-0">
                      <ShieldCheck className="w-4 h-4" />
                    </div>
                    <div className="space-y-1">
                      <p className="font-bold text-emerald-950 text-xs sm:text-sm">
                        Proteksi Data dari Kehilangan Saat Update
                      </p>
                      <p className="text-xs text-emerald-800 leading-relaxed">
                        Data absensi, uang makan, dan database karyawan disimpan secara terpusat di akun Google Drive Anda. Folder penyimpanan: <span className="font-mono font-bold">ABSENSI-NMSA-APP / Laporan-Absensi-Uang-Makan / {new Date().getFullYear()} /</span>
                      </p>
                      {autoBackupSettings.lastBackupDate && (
                        <p className="text-[11px] font-mono text-emerald-700 font-semibold pt-1">
                          Pencadangan terakhir: {autoBackupSettings.lastBackupDate} {autoBackupSettings.lastBackupTime ? `pukul ${new Date(autoBackupSettings.lastBackupTime).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB` : ''}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Toggle Controls & Jadwal UptimeRobot 1x/Hari */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                      <div>
                        <p className="font-bold text-slate-900 text-xs sm:text-sm">Otomatis Simpan Setiap Hari (1x/Hari)</p>
                        <p className="text-xs text-slate-500">Aktifkan pencadangan otomatis harian baik saat aplikasi dibuka maupun via UptimeRobot</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !(autoBackupSettings.enabled || autoBackupSettings.autoSyncAbsen);
                          syncDriveScheduleToCloud({ enabled: next });
                        }}
                        className={`w-12 h-6 flex items-center rounded-full p-1 transition-colors cursor-pointer ${
                          autoBackupSettings.enabled || autoBackupSettings.autoSyncAbsen ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
                        }`}
                      >
                        <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
                      </button>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-900 text-xs sm:text-sm">Jam Mulai Pencadangan Otomatis (WIB)</p>
                          <p className="text-[11px] text-slate-500">Server hanya menjalankan 1x sehari setelah jam ini</p>
                        </div>
                        <input
                          type="time"
                          value={driveUploadHour}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDriveUploadHour(val);
                            syncDriveScheduleToCloud({ uploadHour: val });
                          }}
                          className="bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-900 font-mono"
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={typeof window !== "undefined" ? `${window.location.origin}/api/attendance/cron-drive-backup` : "/api/attendance/cron-drive-backup"}
                          className="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-700 select-all"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const url = `${window.location.origin}/api/attendance/cron-drive-backup`;
                            navigator.clipboard.writeText(url);
                            setCopiedDriveCronUrl(true);
                            setTimeout(() => setCopiedDriveCronUrl(false), 2500);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          {copiedDriveCronUrl ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedDriveCronUrl ? "Tersalin" : "Salin Cron URL"}</span>
                        </button>
                      </div>

                      {(lastDriveBackupSentDate || lastDriveBackupStatus) && (
                        <p className="text-[11px] text-slate-600 font-mono">
                          {lastDriveBackupStatus || `Terakhir dieksekusi: ${lastDriveBackupSentDate}`}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                      <div>
                        <p className="font-bold text-slate-900 text-xs sm:text-sm">Notifikasi Desktop Saat Selesai</p>
                        <p className="text-xs text-slate-500">Tampilkan notifikasi di pojok layar setelah proses backup selesai</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !autoBackupSettings.notifyOnSuccess;
                          googleDriveAutoBackup.saveSettings({ notifyOnSuccess: next });
                          setAutoBackupSettings(googleDriveAutoBackup.getSettings());
                        }}
                        className={`w-12 h-6 flex items-center rounded-full p-1 transition-colors cursor-pointer ${
                          autoBackupSettings.notifyOnSuccess ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'
                        }`}
                      >
                        <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
                      </button>
                    </div>
                  </div>

                  {/* Quick Action Sync Buttons */}
                  <div className="space-y-2 pt-1">
                    <label className="font-bold text-slate-800 text-xs uppercase tracking-wider block">
                      Tindakan Pencadangan Cepat
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        disabled={isDriveAutoSyncing}
                        onClick={async () => {
                          setIsDriveAutoSyncing(true);
                          try {
                            const res = await googleDriveAutoBackup.backupAbsensi({
                              exportDate: new Date().toISOString(),
                              version: '2.0',
                              module: 'Absensi & Uang Makan Karyawan NMSA',
                              records: attendanceRecords,
                              workers,
                              weeklyReports,
                              pettyCashReports
                            });
                            if (res.success) {
                              alert('✓ Data Absensi Karyawan berhasil disimpan ke Google Drive!');
                            } else {
                              alert('Gagal mencadangkan: ' + (res.error || 'Pastikan Google Drive terhubung'));
                            }
                          } finally {
                            setIsDriveAutoSyncing(false);
                          }
                        }}
                        className="p-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-2xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-md shadow-emerald-600/20"
                      >
                        <CloudUpload className={`w-4 h-4 ${isDriveAutoSyncing ? 'animate-bounce' : ''}`} />
                        <span>{isDriveAutoSyncing ? 'Menyimpan...' : 'Backup Absensi ke Drive'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isDriveAutoSyncing}
                        onClick={async () => {
                          setIsDriveAutoSyncing(true);
                          try {
                            const res = await googleDriveAutoBackup.backupDatabase();
                            if (res.success) {
                              alert('✓ Seluruh Database Sistem berhasil dicadangkan ke Google Drive!');
                            } else {
                              alert('Gagal mencadangkan database: ' + (res.error || 'Pastikan Google Drive terhubung'));
                            }
                          } finally {
                            setIsDriveAutoSyncing(false);
                          }
                        }}
                        className="p-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-2xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-md shadow-indigo-600/20"
                      >
                        <Database className="w-4 h-4" />
                        <span>Backup Seluruh Database</span>
                      </button>
                    </div>
                  </div>

                  {/* Recent Backup Logs */}
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between">
                      <label className="font-bold text-slate-800 text-xs uppercase tracking-wider">
                        Riwayat Berkas Backup di Google Drive
                      </label>
                      <span className="text-[11px] text-slate-400 font-mono">{autoBackupLogs.length} Arsip</span>
                    </div>

                    {autoBackupLogs.length === 0 ? (
                      <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-center text-xs text-slate-400">
                        Belum ada riwayat backup. Klik tombol di atas untuk membuat backup perdana.
                      </div>
                    ) : (
                      <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
                        {autoBackupLogs.slice(0, 8).map((log) => (
                          <div
                            key={log.id}
                            className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md font-bold uppercase ${
                                  log.status === 'success' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                }`}>
                                  {log.module}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400">
                                  {new Date(log.timestamp).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })} {new Date(log.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              </div>
                              <p className="font-mono text-slate-700 truncate text-[11px] mt-0.5">
                                {log.fileName}
                              </p>
                            </div>
                            {log.url && (
                              <a
                                href={log.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 rounded-lg text-[11px] font-bold shrink-0 flex items-center gap-1 transition shadow-3xs"
                                title="Buka berkas di Google Drive"
                              >
                                <span>Buka Drive</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer */}
                <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setShowAutoBackupModal(false)}
                    className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer shadow-xs"
                  >
                    Tutup Pengaturan
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* MANAGE STATUS MODAL */}
        <AnimatePresence>
          {manageStatusModal && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-3xl max-w-sm w-full shadow-2xl border border-slate-200 overflow-hidden"
              >
                <div className="bg-slate-50 px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900 font-display text-base">Atur Status Absen</h3>
                    <p className="text-xs text-slate-500 mt-0.5 font-sans">Ubah status manual untuk karyawan.</p>
                  </div>
                  <button 
                    onClick={() => setManageStatusModal(null)}
                    className="text-slate-400 hover:text-slate-600 font-semibold text-xs px-2.5 py-1.5 rounded-xl hover:bg-slate-100 transition cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <div className="p-6 space-y-4">
                  <div className="space-y-1">
                    <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">Nama Karyawan</span>
                    <p className="text-sm font-semibold text-slate-900">{manageStatusModal.workerName}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">Tanggal</span>
                      <p className="text-xs font-mono font-medium text-slate-800">{manageStatusModal.date}</p>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">Status Saat Ini</span>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          {manageStatusModal.status}
                        </span>
                      </div>
                    </div>
                  </div>
                  
                  <div className="space-y-1 pt-2 border-t border-slate-100">
                    <label className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
                      Alasan / Keterangan Tertulis
                    </label>
                    <textarea
                      rows={2}
                      value={manageStatusReasonInput}
                      onChange={(e) => setManageStatusReasonInput(e.target.value)}
                      placeholder="Contoh: Absen tanpa keterangan, Sakit demam, Izin keluarga..."
                      className="w-full text-xs text-slate-800 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 leading-relaxed resize-none focus:outline-none focus:ring-2 focus:ring-slate-300 focus:bg-white"
                    />
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-100">
                     <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 mb-1 block">Ubah Status Menjadi</span>
                     {(() => {
                       const handleApplyStatus = (statusType: "Hadir" | "Alpa" | "Absen" | "DASH" | "Sakit" | "Izin" | "Cuti" | "Meeting" | "CLEAR") => {
                         const now = Date.now();
                         lastUserInteractionTimeRef.current = now;
                         const dateToChange = manageStatusModal.date;
                         const targetWorkerId = manageStatusModal.workerId;
                         const typedReason = manageStatusReasonInput.trim();
                         const mappedCustomStatus =
                           statusType === "DASH"
                             ? "-"
                             : statusType !== "Hadir" && statusType !== "CLEAR"
                             ? (statusType as any)
                             : undefined;

                         localRecordModificationsRef.current.set(`${targetWorkerId}_${dateToChange}`, {
                           timestamp: now,
                           workerId: targetWorkerId,
                           date: dateToChange,
                           isPresent: statusType === "Hadir",
                           customStatus: mappedCustomStatus,
                         });
                         const updated = attendanceRecords.map((r) => {
                           if (r.workerId === targetWorkerId) {
                             const newCustomStatus = { ...(r.customStatus || {}) };
                             const newReasons = { ...(r.reasons || {}) };
                             const newAtt = { ...(r.attendance || {}) };
                             const newDateUpdatedAt = { ...(r.dateUpdatedAt || {}), [dateToChange]: now };

                             if (statusType === "Hadir") {
                               newAtt[dateToChange] = true;
                               delete newCustomStatus[dateToChange];
                               delete newReasons[dateToChange];
                             } else if (statusType === "CLEAR") {
                               delete newAtt[dateToChange];
                               delete newCustomStatus[dateToChange];
                               delete newReasons[dateToChange];
                             } else if (statusType === "Alpa") {
                               delete newAtt[dateToChange];
                               newCustomStatus[dateToChange] = "Alpa";
                               newReasons[dateToChange] = typedReason || "Alfa / Alpa";
                             } else if (statusType === "DASH" || statusType === "Absen") {
                               delete newAtt[dateToChange];
                               newCustomStatus[dateToChange] = "-";
                               newReasons[dateToChange] = typedReason || "Absen tanpa keterangan";
                             } else {
                               delete newAtt[dateToChange];
                               newCustomStatus[dateToChange] = statusType as any;
                               newReasons[dateToChange] = typedReason || "Diatur manual oleh admin";
                             }
                             return { ...r, attendance: newAtt, customStatus: newCustomStatus, reasons: newReasons, dateUpdatedAt: newDateUpdatedAt };
                           }
                           return r;
                         });
                         const syncedReports = syncWeeklyReportsWithAttendance(weeklyReports, updated, [dateToChange], globalAllowance);
                         if (syncedReports !== weeklyReports) {
                           setWeeklyReports(syncedReports);
                         }
                         try {
                           localStorage.setItem("absensi_uang_makan_records", JSON.stringify(updated));
                         } catch (e) {}
                         setAttendanceRecords(updated);
                         window.dispatchEvent(new CustomEvent("nmsa-attendance-updated", { detail: { attendanceRecords: updated } }));
                         setManageStatusModal(null);
                         saveAttendanceToFirestore(updated, workers, syncedReports).catch(e => console.warn(e));
                         if (statusType !== "Hadir") {
                           clearLegacyAbsenRecordsForDates([{ workerId: targetWorkerId, date: dateToChange }]).catch(() => {});
                         }
                         syncStateToServer(
                           workers,
                           updated,
                           syncedReports,
                           pettyCashReports,
                           attendancePin,
                           signatures,
                           pettyCashHolders,
                           attendanceLogs,
                           waMethod,
                           autoReminderHour,
                           [dateToChange]
                         );
                       };

                       return (
                         <div className="space-y-2">
                           <div className="grid grid-cols-2 gap-2">
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("Hadir")}
                               className="w-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold py-2.5 rounded-xl transition cursor-pointer shadow-xs"
                             >
                               Hadir
                             </button>
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("Alpa")}
                               className="w-full bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold py-2.5 rounded-xl transition cursor-pointer shadow-xs"
                             >
                               Alfa / Alpa (A)
                             </button>
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("Sakit")}
                               className="w-full bg-amber-400 hover:bg-amber-500 text-slate-900 text-xs font-bold py-2.5 rounded-xl transition cursor-pointer shadow-xs"
                             >
                               Sakit (S)
                             </button>
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("Izin")}
                               className="w-full bg-emerald-300 hover:bg-emerald-400 text-emerald-900 text-xs font-bold py-2.5 rounded-xl transition cursor-pointer shadow-xs"
                             >
                               Izin (I)
                             </button>
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("Cuti")}
                               className="w-full bg-purple-500 hover:bg-purple-600 text-white text-xs font-bold py-2.5 rounded-xl transition cursor-pointer shadow-xs"
                             >
                               Cuti (C)
                             </button>
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("Meeting")}
                               className="w-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold py-2.5 rounded-xl transition cursor-pointer shadow-xs"
                             >
                               Meeting di Luar
                             </button>
                           </div>
                           <div className="grid grid-cols-2 gap-2">
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("DASH")}
                               className="w-full bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold py-2 rounded-xl transition cursor-pointer border border-slate-300"
                               title="Tandai - dengan alasan tertulis (tidak memotong jatah cuti tahunan)"
                             >
                               Tanda - (Tdk Potong)
                             </button>
                             <button
                               type="button"
                               onClick={() => handleApplyStatus("CLEAR")}
                               className="w-full bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-semibold py-2 rounded-xl transition cursor-pointer border border-slate-200"
                               title="Kosongkan status kembali seperti belum diisi"
                             >
                               Kosongkan (Reset)
                             </button>
                           </div>
                         </div>
                       );
                     })()}
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* LATE REMINDER CONFIRMATION MODAL */}
        <AnimatePresence>
          {showLateReminderConfirm && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-2xl max-w-md w-full shadow-xl border border-slate-200 overflow-hidden"
              >
                <div className="bg-amber-50 px-6 py-5 border-b border-amber-100 flex items-start gap-4">
                  <div className="p-2 bg-amber-100 rounded-xl text-amber-600 shrink-0">
                    <AlertTriangle className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 font-display text-base">Pengingat Belum Terkirim</h3>
                    <p className="text-xs text-amber-800 mt-1 font-sans">
                      Jam trigger pengingat otomatis telah lewat, namun WhatsApp baru terhubung sekarang.
                    </p>
                  </div>
                </div>

                <div className="p-6 space-y-4">
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Sistem mendeteksi bahwa pesan pengingat harian hari ini <strong>belum dikirimkan</strong> karena WhatsApp tidak aktif atau belum terhubung saat jam target.
                  </p>
                  
                  {lateReminderCount > 0 && (
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                      <span className="text-xs font-semibold text-slate-500 block mb-2 uppercase tracking-wider">
                        Ada {lateReminderCount} karyawan belum absen:
                      </span>
                      <ul className="text-xs text-slate-700 space-y-1.5 max-h-32 overflow-y-auto">
                        {lateReminderWorkers.map((name, idx) => (
                          <li key={idx} className="flex items-center gap-1.5 font-medium">
                            <span className="w-1.5 h-1.5 bg-rose-500 rounded-full" />
                            {name}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <p className="text-xs text-slate-500 italic">
                    Apakah Anda ingin mengirimkan pesan pengingat WhatsApp sekarang kepada karyawan di atas?
                  </p>
                </div>

                <div className="bg-slate-50 px-6 py-4 border-t border-slate-100 flex items-center justify-end gap-3">
                  <button
                    onClick={handleDismissLateReminder}
                    className="px-4 py-2 text-sm font-medium text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                  >
                    Abaikan Hari Ini
                  </button>
                  <button
                    disabled={isSendingLateReminder}
                    onClick={handleSendLateReminderNow}
                    className="px-5 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 rounded-xl transition shadow-sm cursor-pointer flex items-center gap-1.5"
                  >
                    {isSendingLateReminder ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        Mengirim...
                      </>
                    ) : (
                      <>
                        <MessageSquare className="w-4 h-4" />
                        Kirim Sekarang
                      </>
                    )}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* ADD WORKER MODAL */}
        <AnimatePresence>
          {showAddWorkerModal && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-2xl max-w-md w-full shadow-xl border border-slate-200 overflow-hidden"
              >
                <div className="bg-slate-50 px-6 py-4 border-b border-slate-150 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900 font-display text-base">Tambah Karyawan Perusahaan HO</h3>
                    <p className="text-xs text-slate-500 mt-0.5 font-sans">Daftarkan Karyawan HO beserta jabatannya untuk absensi uang makan &amp; pengisian otomatis formulir.</p>
                  </div>
                  <button 
                    onClick={() => setShowAddWorkerModal(false)}
                    className="text-slate-400 hover:text-slate-600 font-semibold text-sm p-1 rounded-lg hover:bg-slate-100 transition cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <form 
                  onSubmit={handleAddWorker} 
                  className="p-6 space-y-3.5 max-h-[82vh] overflow-y-auto"
                >
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        ID Karyawan <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Mis. W07"
                        value={newWorkerId}
                        onChange={(e) => {
                          setNewWorkerId(e.target.value.toUpperCase());
                          setAddWorkerIdError("");
                        }}
                        className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Nomor Karyawan
                      </label>
                      <input
                        type="text"
                        placeholder="Mis. NMSA-007"
                        value={newWorkerEmployeeNumber}
                        onChange={(e) => setNewWorkerEmployeeNumber(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-semibold"
                      />
                    </div>
                  </div>
                  {addWorkerIdError && (
                    <div className="text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                      {addWorkerIdError}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Nama Lengkap Karyawan HO <span className="text-rose-500">*</span></label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: Ahmad Solihin"
                      value={newWorkerName}
                      onChange={(e) => setNewWorkerName(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Jabatan Karyawan <span className="text-rose-500">*</span></label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: Staff Keuangan / Manager Keuangan / Direktur"
                      value={newWorkerRole}
                      onChange={(e) => setNewWorkerRole(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-semibold"
                    />
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {["Direktur Utama", "Direktur Keuangan", "Manager Keuangan", "Staff Keuangan", "Staff Operasional HO", "Staff Administrasi HO", "HRD & GA", "Supervisor"].map((presetRole) => (
                        <button
                          key={presetRole}
                          type="button"
                          onClick={() => setNewWorkerRole(presetRole)}
                          className={`text-[10px] px-2 py-0.5 rounded-md border transition cursor-pointer ${
                            newWorkerRole === presetRole
                              ? "bg-indigo-600 text-white border-indigo-600 font-bold"
                              : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-indigo-50 hover:text-indigo-700"
                          }`}
                        >
                          {presetRole}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Divisi / Bagian</label>
                    <input
                      type="text"
                      placeholder="Contoh: Keuangan & Akuntansi / Operasional HO"
                      value={newWorkerDivision}
                      onChange={(e) => setNewWorkerDivision(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Nomor Telepon / WA</label>
                    <input
                      type="text"
                      placeholder="Contoh: 0812345678"
                      value={newWorkerPhoneNumber}
                      onChange={(e) => setNewWorkerPhoneNumber(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono"
                    />
                  </div>

                  {/* Syarat Pembuatan Surat PKWT (Satu-satunya Akses Form PKWT) */}
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-indigo-950">
                      <FileSignature className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>Surat Perjanjian Kerja (PKWT)</span>
                    </div>
                    <p className="text-[11px] text-indigo-900/80 leading-relaxed">
                      {skipPkwtForNewWorker
                        ? "Surat PKWT dilewati. Karyawan akan langsung didaftarkan (ditunjuk langsung oleh Direktur Utama)."
                        : "Klik Lanjut untuk mengisi Surat PKWT (tersedia unduh Word .docx & PDF) sebelum karyawan baru resmi didaftarkan."}
                    </p>
                    <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={skipPkwtForNewWorker}
                        onChange={(e) => setSkipPkwtForNewWorker(e.target.checked)}
                        className="mt-0.5 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="text-[11px] font-semibold text-slate-800 leading-snug">
                        Lewati PKWT <span className="font-normal text-slate-600">(jika karyawan langsung ditunjuk oleh Direktur Utama)</span>
                      </span>
                    </label>
                  </div>

                  {skipPkwtForNewWorker && (() => {
                    const qMetrics = getFirestoreQuotaMetrics();
                    const quotaFull = isFirestoreQuotaExceeded() || qMetrics.isQuotaExceeded;
                    return (
                      <div
                        className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
                          quotaFull
                            ? "bg-rose-50 border-rose-200 text-rose-900"
                            : "bg-amber-50 border-amber-200 text-amber-950"
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle
                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                              quotaFull ? "text-rose-600" : "text-amber-600"
                            }`}
                          />
                          <div className="space-y-1">
                            <div className="font-bold">
                              {quotaFull
                                ? "Peringatan: Kuota Harian Firebase Firestore Penuh!"
                                : "Peringatan Request & Kuota Firebase"}
                            </div>
                            <p>
                              Menambahkan karyawan baru akan langsung mengirim <strong>+2 request write</strong> ke{" "}
                              <strong>Firebase Firestore</strong> agar data karyawan tersimpan permanen lintas perangkat.
                            </p>
                            <div className="text-[10px] font-mono opacity-90">
                              Kuota Write Hari Ini: {qMetrics.writes.toLocaleString("id-ID")} /{" "}
                              {qMetrics.maxDailyWrites.toLocaleString("id-ID")}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  <button
                    type="submit"
                    disabled={isSavingWorkerToFirebase}
                    className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white py-2.5 rounded-lg font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-sm shadow-indigo-100"
                  >
                    {isSavingWorkerToFirebase ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Menyimpan ke Firebase...</span>
                      </>
                    ) : skipPkwtForNewWorker ? (
                      <>
                        <Plus className="w-4 h-4" />
                        <span>Daftarkan &amp; Simpan ke Firebase</span>
                      </>
                    ) : (
                      <>
                        <span>Lanjut Buat Surat PKWT</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* EDIT WORKER MODAL */}
        <AnimatePresence>
          {editingWorker && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-2xl max-w-md w-full shadow-xl border border-slate-200 overflow-hidden"
              >
                <div className="bg-slate-50 px-6 py-4 border-b border-slate-150 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900 font-display text-base">Edit Data Karyawan HO</h3>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono">
                      {`ID: ${editingWorker.id}${(editingWorker.employeeNumber || editingWorker.nik) ? ` • No: ${editingWorker.employeeNumber || editingWorker.nik}` : ""}`}
                    </p>
                  </div>
                  <button 
                    onClick={() => setEditingWorker(null)}
                    className="text-slate-400 hover:text-slate-600 font-medium text-sm p-1 rounded-lg hover:bg-slate-100 transition cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <form onSubmit={handleSaveEditWorker} className="p-6 space-y-3.5 max-h-[82vh] overflow-y-auto">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        ID Karyawan <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Mis. W07"
                        value={editWorkerId}
                        onChange={(e) => {
                          setEditWorkerId(e.target.value.toUpperCase());
                          setEditWorkerIdError("");
                        }}
                        className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-bold"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Nomor Karyawan
                      </label>
                      <input
                        type="text"
                        placeholder="Mis. NMSA-006"
                        value={editWorkerEmployeeNumber}
                        onChange={(e) => setEditWorkerEmployeeNumber(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono font-semibold"
                      />
                    </div>
                  </div>
                  {editWorkerId !== editingWorker.id && (
                    <div className="text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5">
                      ID berubah <strong>{editingWorker.id} → {editWorkerId || "..."}</strong>: seluruh riwayat absensi, laporan mingguan, dan paraf otomatis dipindahkan ke ID baru.
                    </div>
                  )}
                  {editWorkerIdError && (
                    <div className="text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                      {editWorkerIdError}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Nama Lengkap <span className="text-rose-500">*</span></label>
                    <input
                      type="text"
                      required
                      value={editWorkerName}
                      onChange={(e) => setEditWorkerName(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Jabatan Karyawan <span className="text-rose-500">*</span></label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: Staff Keuangan / Manager Keuangan / Direktur"
                      value={editWorkerRole}
                      onChange={(e) => setEditWorkerRole(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-semibold"
                    />
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {["Direktur Utama", "Direktur Keuangan", "Manager Keuangan", "Staff Keuangan", "Staff Operasional HO", "Staff Administrasi HO", "HRD & GA", "Supervisor"].map((presetRole) => (
                        <button
                          key={presetRole}
                          type="button"
                          onClick={() => setEditWorkerRole(presetRole)}
                          className={`text-[10px] px-2 py-0.5 rounded-md border transition cursor-pointer ${
                            editWorkerRole === presetRole
                              ? "bg-indigo-600 text-white border-indigo-600 font-bold"
                              : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-indigo-50 hover:text-indigo-700"
                          }`}
                        >
                          {presetRole}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Divisi / Bagian</label>
                    <input
                      type="text"
                      placeholder="Contoh: Keuangan & Akuntansi / Operasional HO"
                      value={editWorkerDivision}
                      onChange={(e) => setEditWorkerDivision(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Nomor Telepon / WhatsApp</label>
                    <input
                      type="text"
                      placeholder="Contoh: 0812345678"
                      value={editWorkerPhoneNumber}
                      onChange={(e) => setEditWorkerPhoneNumber(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-250 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 font-mono"
                    />
                  </div>

                  {(() => {
                    const qMetrics = getFirestoreQuotaMetrics();
                    return (
                      <div className="p-2.5 rounded-xl border bg-amber-50/90 border-amber-200 text-amber-950 text-[11px] flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <div>
                          Menyimpan perubahan mengirim <strong>+2 request write</strong> ke Firebase Firestore (kuota hari ini: {qMetrics.writes.toLocaleString("id-ID")}/{qMetrics.maxDailyWrites.toLocaleString("id-ID")}).
                        </div>
                      </div>
                    );
                  })()}

                  <div className="flex gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setEditingWorker(null)}
                      className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 py-2 rounded-lg font-bold text-xs transition cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingWorkerToFirebase}
                      className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white py-2 rounded-lg font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-sm shadow-indigo-100"
                    >
                      {isSavingWorkerToFirebase ? (
                        <>
                          <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          <span>Menyimpan...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle className="w-4 h-4" />
                          <span>Simpan Perubahan</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* FLOATING DROPDOWN ACTION MENU (PORTAL) FOR KARYAWAN HO */}
        {openWorkerActionMenuId &&
          workerActionMenuPos &&
          (() => {
            const targetWorker = workers.find((w) => w.id === openWorkerActionMenuId);
            if (!targetWorker) return null;
            const isActive = targetWorker.isActive !== false;
            return createPortal(
              <div
                className="worker-action-menu-root fixed z-[9999] w-60 bg-white rounded-xl shadow-2xl border border-slate-200 py-1.5 text-xs text-slate-700"
                style={{
                  top: workerActionMenuPos.top !== undefined ? `${workerActionMenuPos.top}px` : undefined,
                  bottom: workerActionMenuPos.bottom !== undefined ? `${workerActionMenuPos.bottom}px` : undefined,
                  right: `${workerActionMenuPos.right}px`,
                }}
              >
                <div className="px-3.5 py-2 border-b border-slate-100 bg-slate-50/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-slate-500">
                      {`ID: ${targetWorker.id}${(targetWorker.employeeNumber || targetWorker.nik) ? ` • ${targetWorker.employeeNumber || targetWorker.nik}` : ""}`}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        isActive
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {isActive ? "Aktif" : "Non-aktif"}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900 truncate mt-0.5">{targetWorker.name}</div>
                </div>

                <div className="py-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenWorkerActionMenuId(null);
                      setWorkerActionMenuPos(null);
                      setPrivateProfileWorker(targetWorker);
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-amber-50 text-amber-800 font-semibold transition cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>Profil &amp; Gaji (Privat)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setOpenWorkerActionMenuId(null);
                      setWorkerActionMenuPos(null);
                      handleOpenEditWorker(targetWorker);
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-indigo-50 text-indigo-700 font-semibold transition cursor-pointer"
                  >
                    <Edit className="w-3.5 h-3.5 shrink-0" />
                    <span>Edit Data Karyawan</span>
                  </button>

                  {isActive ? (
                    <button
                      type="button"
                      onClick={() => handleToggleWorkerActive(targetWorker.id)}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-amber-50 text-amber-700 font-semibold transition cursor-pointer"
                    >
                      <UserX className="w-3.5 h-3.5 shrink-0" />
                      <span>Non-aktifkan Karyawan</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleToggleWorkerActive(targetWorker.id)}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-emerald-50 text-emerald-700 font-semibold transition cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Aktifkan Kembali</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-slate-100" />

                  <button
                    type="button"
                    onClick={() => handleRemoveWorker(targetWorker.id)}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 hover:bg-rose-50 text-rose-600 font-semibold transition cursor-pointer"
                  >
                    <Trash className="w-3.5 h-3.5 shrink-0" />
                    <span>Hapus Permanen</span>
                  </button>
                </div>
              </div>,
              document.body
            );
          })()}

        {/* MODAL PROFIL PRIBADI & GAJI KARYAWAN (SERVER-ONLY, TIDAK DIPUBLIKASIKAN) */}
        <EmployeePrivateProfileModal
          worker={privateProfileWorker}
          onClose={() => setPrivateProfileWorker(null)}
        />

        {/* MODAL SURAT PERJANJIAN KERJA WAKTU TERTENTU (PKWT - 4 HALAMAN A4) */}
        <EmploymentContractModal
          isOpen={contractModalOpen}
          initialWorker={contractInitialWorker}
          onboardingDraft={contractOnboardingDraft}
          workers={workers}
          isSavingWorker={isSavingWorkerToFirebase}
          onClose={() => {
            setContractModalOpen(false);
            setContractInitialWorker(null);
            setContractOnboardingDraft(null);
          }}
          onBackToAddForm={
            contractOnboardingDraft
              ? () => {
                  setContractModalOpen(false);
                  setShowAddWorkerModal(true);
                }
              : undefined
          }
          onRegisterNewWorker={async (prefill) => {
            await commitNewWorker(prefill.privateProfile || null, {
              name: prefill.name,
              role: prefill.role,
              division: prefill.division,
              phoneNumber: prefill.phoneNumber,
            });
          }}
        />

        {/* MODAL KONFIRMASI RAPIKAN URUTAN ID & NOMOR KARYAWAN */}
        {resequenceConfirmModalOpen &&
          (() => {
            const qMetrics = getFirestoreQuotaMetrics();
            const quotaFull = isFirestoreQuotaExceeded() || qMetrics.isQuotaExceeded;
            return createPortal(
              <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999]">
                <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden">
                  <div className="px-5 py-4 border-b bg-amber-50 border-amber-100 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                        <RefreshCw className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="font-bold text-slate-900 text-sm">Rapikan Urutan ID &amp; Nomor Karyawan</h3>
                        <p className="text-[11px] text-slate-500">
                          Menyamakan urutan ID aktif (W01–W{String(stableActiveWorkers.length).padStart(2, "0")}) &amp; melengkapi Nomor Karyawan
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => !isSavingWorkerToFirebase && setResequenceConfirmModalOpen(false)}
                      className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-5 space-y-3.5 text-xs text-slate-700">
                    <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {hoIdSequenceGapInfo.mappings.map((m) => (
                        <div key={`${m.oldId}-${m.name}`} className="px-3.5 py-2 flex items-center justify-between gap-2 bg-white">
                          <div className="font-semibold text-slate-900 truncate">{m.name}</div>
                          <div className="flex items-center gap-2 font-mono text-[11px] shrink-0">
                            {m.oldId !== m.newId ? (
                              <span className="bg-indigo-50 text-indigo-800 border border-indigo-200 px-1.5 py-0.5 rounded font-bold">
                                {m.oldId} &rarr; {m.newId}
                              </span>
                            ) : (
                              <span className="bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-semibold">
                                ID: {m.newId}
                              </span>
                            )}
                            <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded font-semibold">
                              No: {m.newEmpNo}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 text-[11px] leading-relaxed">
                      Seluruh riwayat absensi, laporan mingguan, dan paraf akan otomatis ikut berpindah ke ID baru tanpa ada data yang hilang.
                    </div>

                    <div
                      className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
                        quotaFull
                          ? "bg-rose-50 border-rose-300 text-rose-950"
                          : "bg-amber-50 border-amber-200 text-amber-950"
                      }`}
                    >
                      <div className="font-bold flex items-center gap-1.5 mb-0.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Peringatan Pemakaian Kuota Firebase Firestore</span>
                      </div>
                      <p>
                        Aksi ini mengirim request sinkronisasi ke Firebase Firestore (`workers_master` &amp; `current_records`). Kuota write hari ini:{" "}
                        <strong>{qMetrics.writes.toLocaleString("id-ID")} / {qMetrics.maxDailyWrites.toLocaleString("id-ID")}</strong>.
                      </p>
                    </div>

                    <div className="flex gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={isSavingWorkerToFirebase}
                        onClick={() => setResequenceConfirmModalOpen(false)}
                        className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 py-2 rounded-xl font-bold text-xs transition cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={isSavingWorkerToFirebase}
                        onClick={handleExecuteResequenceIds}
                        className="flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white py-2 rounded-xl font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        {isSavingWorkerToFirebase ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>Menyimpan ke Firebase...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle className="w-3.5 h-3.5" />
                            <span>Ya, Rapikan &amp; Simpan</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>,
              document.body
            );
          })()}

        {/* KONFIRMASI & PERINGATAN KUOTA FIREBASE (NON-AKTIFKAN / AKTIFKAN / HAPUS KARYAWAN) */}
        {workerConfirmModal &&
          (() => {
            const { action, worker } = workerConfirmModal;
            const qMetrics = getFirestoreQuotaMetrics();
            const quotaFull = isFirestoreQuotaExceeded() || qMetrics.isQuotaExceeded;
            const isDelete = action === "delete";
            const isDeactivate = action === "deactivate";

            return createPortal(
              <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999]">
                <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
                  <div
                    className={`px-5 py-4 border-b flex items-center justify-between ${
                      isDelete
                        ? "bg-rose-50 border-rose-100"
                        : isDeactivate
                        ? "bg-amber-50 border-amber-100"
                        : "bg-emerald-50 border-emerald-100"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                          isDelete
                            ? "bg-rose-100 text-rose-600"
                            : isDeactivate
                            ? "bg-amber-100 text-amber-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {isDelete ? (
                          <Trash className="w-4 h-4" />
                        ) : isDeactivate ? (
                          <UserX className="w-4 h-4" />
                        ) : (
                          <UserCheck className="w-4 h-4" />
                        )}
                      </div>
                      <div>
                        <h3 className="font-bold text-slate-900 text-sm">
                          {isDelete
                            ? "Hapus Karyawan Permanen"
                            : isDeactivate
                            ? "Non-aktifkan Karyawan HO"
                            : "Aktifkan Kembali Karyawan HO"}
                        </h3>
                        <p className="text-[11px] font-mono text-slate-500">
                          {`ID: ${worker.id}${(worker.employeeNumber || worker.nik) ? ` • No: ${worker.employeeNumber || worker.nik}` : ""}`}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => !isSavingWorkerToFirebase && setWorkerConfirmModal(null)}
                      className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-5 space-y-3.5 text-xs text-slate-700">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Nama Karyawan:</span>
                        <span className="font-bold text-slate-900">{worker.name}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Jabatan / Divisi:</span>
                        <span className="font-semibold text-slate-800">
                          {worker.role || "Staff HO"}
                          {worker.division ? ` • ${worker.division}` : ""}
                        </span>
                      </div>
                    </div>

                    {isDeactivate && (
                      <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 text-[11px] leading-relaxed">
                        <strong>Status Non-aktif Tersimpan di Firebase:</strong> Data karyawan ini{" "}
                        <strong>tidak dihapus</strong> dan dapat{" "}
                        <strong>diaktifkan kembali kapan saja</strong> melalui tab <strong>Non-aktif</strong>. Absensi &amp; Uang Makan yang sudah tercatat pada{" "}
                        <strong>minggu ini tetap tampil di laporan minggu ini</strong>, lalu otomatis tidak muncul lagi mulai{" "}
                        <strong>minggu depan</strong>.
                      </div>
                    )}

                    {action === "activate" && (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-[11px] leading-relaxed">
                        Karyawan akan diaktifkan kembali di Firebase Firestore dan masuk ke dalam daftar{" "}
                        <strong>Karyawan Aktif</strong> serta perhitungan <strong>Uang Makan</strong>.
                      </div>
                    )}

                    {isDelete && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 text-[11px] leading-relaxed">
                        <strong>Perhatian:</strong> Data karyawan beserta catatan kehadirannya akan{" "}
                        <strong>dihapus permanen</strong> dari aplikasi dan Firebase Firestore. Jika hanya ingin menghentikan Uang Makan tanpa menghapus riwayat, gunakan opsi <strong>Non-aktifkan Karyawan</strong>.
                      </div>
                    )}

                    <div
                      className={`p-3 rounded-xl border text-[11px] leading-relaxed ${
                        quotaFull
                          ? "bg-rose-50 border-rose-300 text-rose-950"
                          : "bg-amber-50 border-amber-200 text-amber-950"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            quotaFull ? "text-rose-600" : "text-amber-600"
                          }`}
                        />
                        <div className="space-y-1">
                          <div className="font-bold">
                            {quotaFull
                              ? "Peringatan: Kuota Harian Firebase Firestore Habis!"
                              : "Peringatan Pemakaian Request & Kuota Firebase"}
                          </div>
                          <p>
                            Tindakan ini akan mengirimkan request{" "}
                            <strong>{isDelete ? "1 write + 1 delete" : "+2 write"}</strong> ke{" "}
                            <strong>Firebase Firestore</strong> untuk memperbarui data karyawan secara permanen.
                          </p>
                          <div className="text-[10px] font-mono opacity-90">
                            Pemakaian Hari Ini: {qMetrics.writes.toLocaleString("id-ID")}/
                            {qMetrics.maxDailyWrites.toLocaleString("id-ID")} write •{" "}
                            {qMetrics.deletes.toLocaleString("id-ID")}/
                            {qMetrics.maxDailyDeletes.toLocaleString("id-ID")} delete
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isSavingWorkerToFirebase}
                        onClick={() => setWorkerConfirmModal(null)}
                        className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={isSavingWorkerToFirebase}
                        onClick={executeConfirmedWorkerAction}
                        className={`px-4 py-2 rounded-xl text-white font-bold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm ${
                          isDelete
                            ? "bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400"
                            : isDeactivate
                            ? "bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400"
                            : "bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400"
                        }`}
                      >
                        {isSavingWorkerToFirebase ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>Menyimpan ke Firebase...</span>
                          </>
                        ) : (
                          <span>
                            {isDelete
                              ? "Ya, Hapus Permanen"
                              : isDeactivate
                              ? "Ya, Non-aktifkan & Simpan"
                              : "Ya, Aktifkan & Simpan"}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>,
              document.body
            );
          })()}

        {/* BULK WA SHARING OVERLAY MODAL */}
        <AnimatePresence>
          {showBulkWA && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden"
              >
                <div className="bg-slate-50 px-6 py-4 border-b border-slate-150 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900 font-display text-base">Bagikan Link Presensi Massal (WhatsApp)</h3>
                    <p className="text-xs text-slate-500 mt-0.5">Kirim link absen mandiri harian ke seluruh karyawan aktif sekaligus.</p>
                  </div>
                  <button 
                    onClick={() => setShowBulkWA(false)}
                    className="text-slate-400 hover:text-slate-600 font-semibold text-xs py-1 px-2.5 bg-slate-100 hover:bg-slate-200 transition rounded-lg cursor-pointer"
                  >
                    Tutup
                  </button>
                </div>

                <div className="p-6 space-y-6 max-h-[70vh] overflow-y-auto text-left font-sans">
                  {/* Mode Selector */}
                  <div className="flex bg-slate-100 rounded-xl p-1 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setBulkViewMode("list")}
                      className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all text-center cursor-pointer ${
                        bulkViewMode === "list"
                          ? "bg-white text-slate-900 shadow-sm border border-slate-250"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      Daftar Semua Karyawan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBulkViewMode("step");
                        setCurrentStepIndex(0);
                      }}
                      className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all text-center cursor-pointer flex items-center justify-center gap-1.5 ${
                        bulkViewMode === "step"
                          ? "bg-white text-slate-900 shadow-sm border border-slate-250"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      <span>⚡ Mode Asisten Kirim Cepat</span>
                    </button>
                  </div>

                  {bulkViewMode === "step" ? (
                    (() => {
                      const activeWorkers = hoWorkers.filter(w => w.isActive !== false);
                      if (activeWorkers.length === 0) {
                        return (
                          <div className="text-center py-8 text-slate-500 text-sm">
                            Tidak ada karyawan aktif yang perlu dikirimi pesan.
                          </div>
                        );
                      }
                      
                      const currentWorker = activeWorkers[currentStepIndex];
                      const link = `${window.location.origin}/?view=absen&workerId=${encodeURIComponent(currentWorker.id)}&id=${encodeURIComponent(currentWorker.id)}&quick=true`;
                      const customMsg = getDeterministicReminderMessage(currentWorker.name, currentWorker.id, link);
                      const encodedMsg = encodeURIComponent(customMsg);
                      
                      let phoneClean = currentWorker.phoneNumber?.replace(/[^0-9]/g, "") || "";
                      if (phoneClean.startsWith("0")) {
                        phoneClean = "62" + phoneClean.slice(1);
                      }
                      
                      const waUrl = waMethod === "desktop"
                        ? `whatsapp://send?phone=${phoneClean}&text=${encodedMsg}`
                        : `https://api.whatsapp.com/send?phone=${phoneClean}&text=${encodedMsg}`;
                        
                      const isSent = !!bulkSentStatus[currentWorker.id];
                      
                      const handleSendAndNext = () => {
                        // Mark as sent
                        setBulkSentStatus(prev => ({ ...prev, [currentWorker.id]: true }));
                        // Open WhatsApp
                        if (currentWorker.phoneNumber) {
                          window.open(waUrl, waMethod === "desktop" ? "_self" : "_blank");
                        }
                        // Advance to next after a brief delay
                        if (currentStepIndex < activeWorkers.length - 1) {
                          setTimeout(() => {
                            setCurrentStepIndex(prev => prev + 1);
                          }, 350);
                        }
                      };
                      
                      const handleCopyAndNext = () => {
                        navigator.clipboard.writeText(customMsg);
                        setCopiedWorkerMsgId(currentWorker.id);
                        setBulkSentStatus(prev => ({ ...prev, [currentWorker.id]: true }));
                        setTimeout(() => {
                          setCopiedWorkerMsgId(null);
                          if (currentStepIndex < activeWorkers.length - 1) {
                            setCurrentStepIndex(prev => prev + 1);
                          }
                        }, 1200);
                      };

                      return (
                        <div className="space-y-6">
                          {/* Progress bar */}
                          <div className="space-y-2">
                            <div className="flex justify-between items-center text-xs">
                              <span className="font-semibold text-slate-600">Progres Pengiriman:</span>
                              <span className="font-bold text-indigo-600 bg-indigo-50 px-2.5 py-0.5 rounded-full font-mono">
                                Karyawan {currentStepIndex + 1} dari {activeWorkers.length}
                              </span>
                            </div>
                            <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden border border-slate-200">
                              <div 
                                className="bg-indigo-600 h-full transition-all duration-300"
                                style={{ width: `${((currentStepIndex + 1) / activeWorkers.length) * 100}%` }}
                              ></div>
                            </div>
                          </div>

                          {/* Worker Detail Card */}
                          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 md:p-6 space-y-4">
                            <div className="flex justify-between items-start">
                              <div className="space-y-1">
                                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Sedang Diproses:</span>
                                <h4 className="text-base font-bold text-slate-950 font-display">{currentWorker.name}</h4>
                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                  <span className="text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md font-medium">
                                    {currentWorker.role}
                                  </span>
                                  {currentWorker.phoneNumber ? (
                                    <span className="text-[11px] font-mono text-slate-600 flex items-center gap-1">
                                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                                      {currentWorker.phoneNumber}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-amber-600 bg-amber-50 px-2 py-0.5 rounded italic font-medium">No HP Kosong</span>
                                  )}
                                </div>
                              </div>
                              
                              <div>
                                {isSent ? (
                                  <span className="text-[10px] font-bold text-emerald-750 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full flex items-center gap-1">
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    Sudah Dikirim
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-bold text-slate-500 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-full">
                                    Belum Dikirim
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Message Preview */}
                            <div className="space-y-1.5">
                              <span className="text-[10px] text-slate-400 font-bold uppercase block">Pratinjau Pesan WA:</span>
                              <div className="bg-white border border-slate-250 rounded-xl p-3 text-[11px] font-mono text-slate-700 whitespace-pre-wrap leading-relaxed max-h-36 overflow-y-auto">
                                {customMsg}
                              </div>
                            </div>

                            {/* Method Switcher within Assist Card */}
                            <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-xs">
                              <span className="font-semibold text-slate-500">Kirim Lewat:</span>
                              <div className="flex bg-slate-200/80 rounded-lg p-0.5 border border-slate-300/40">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWaMethod("desktop");
                                    localStorage.setItem("wa_method", "desktop");
                                  }}
                                  className={`px-2.5 py-0.5 text-[11px] font-bold rounded-md transition-all cursor-pointer ${
                                    waMethod === "desktop"
                                      ? "bg-white text-slate-900 shadow-xs"
                                      : "text-slate-500 hover:text-slate-850"
                                  }`}
                                >
                                  Aplikasi PC
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWaMethod("web");
                                    localStorage.setItem("wa_method", "web");
                                  }}
                                  className={`px-2.5 py-0.5 text-[11px] font-bold rounded-md transition-all cursor-pointer ${
                                    waMethod === "web"
                                      ? "bg-white text-slate-900 shadow-xs"
                                      : "text-slate-500 hover:text-slate-850"
                                  }`}
                                >
                                  WA Web
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Main Step Buttons */}
                          <div className="flex flex-col sm:flex-row gap-3">
                            <button
                              type="button"
                              onClick={handleCopyAndNext}
                              className="flex-1 py-3 px-4 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-2 border border-slate-250 shadow-xs"
                            >
                              {copiedWorkerMsgId === currentWorker.id ? (
                                <Check className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Copy className="w-4 h-4 text-slate-500" />
                              )}
                              <span>
                                {copiedWorkerMsgId === currentWorker.id ? "Pesan Berhasil Tersalin!" : "Salin Pesan & Lanjut"}
                              </span>
                            </button>

                            {currentWorker.phoneNumber ? (
                              <button
                                type="button"
                                onClick={handleSendAndNext}
                                className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-2 shadow-md shadow-emerald-100"
                              >
                                <MessageSquare className="w-4 h-4" />
                                <span>Kirim WA & Lanjut</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled
                                className="flex-1 py-3 px-4 bg-slate-100 text-slate-400 font-bold text-xs rounded-xl flex items-center justify-center gap-2 border border-slate-200 cursor-not-allowed"
                              >
                                <MessageSquare className="w-4 h-4" />
                                <span>Kirim WA (No HP Kosong)</span>
                              </button>
                            )}
                          </div>

                          {/* Step Navigation Controls */}
                          <div className="flex justify-between items-center pt-3 border-t border-slate-150 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                if (currentStepIndex > 0) {
                                  setCurrentStepIndex(prev => prev - 1);
                                }
                              }}
                              disabled={currentStepIndex === 0}
                              className={`py-1.5 px-3 rounded-lg border font-bold transition cursor-pointer ${
                                currentStepIndex === 0
                                  ? "text-slate-300 border-slate-100 cursor-not-allowed"
                                  : "text-slate-600 border-slate-250 hover:bg-slate-50"
                              }`}
                            >
                              Sebelumnya
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setBulkSentStatus({});
                                setCurrentStepIndex(0);
                                alert("Status progres berhasil di-reset!");
                              }}
                              className="text-slate-400 hover:text-slate-600 font-semibold cursor-pointer text-[11px]"
                            >
                              Reset Progres
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                if (currentStepIndex < activeWorkers.length - 1) {
                                  setCurrentStepIndex(prev => prev + 1);
                                }
                              }}
                              disabled={currentStepIndex === activeWorkers.length - 1}
                              className={`py-1.5 px-3 rounded-lg border font-bold transition cursor-pointer ${
                                currentStepIndex === activeWorkers.length - 1
                                  ? "text-slate-300 border-slate-100 cursor-not-allowed"
                                  : "text-slate-600 border-slate-250 hover:bg-slate-50"
                              }`}
                            >
                              Lewati / Selanjutnya
                            </button>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <>
                      {/* Info Petunjuk Pengiriman */}
                      <div className="p-4 bg-indigo-50/70 border border-indigo-200/80 rounded-xl text-xs text-indigo-950 space-y-2">
                        <div className="font-bold flex items-center gap-1.5 text-indigo-900">
                          <MessageSquare className="w-4.5 h-4.5 text-indigo-600" />
                          <span>Petunjuk &amp; Pilihan Metode Pengiriman Link Absensi</span>
                        </div>
                        <p className="leading-relaxed text-slate-700">
                          Tautan absensi mandiri di bawah ini dapat dibagikan kepada seluruh karyawan lapangan untuk pencatatan kehadiran dan jatah uang makan harian.
                        </p>
                        <p className="leading-relaxed bg-white/70 p-2.5 rounded-lg border border-indigo-100 text-[11px] text-slate-700">
                          💡 <strong>Tips Hemat Waktu:</strong> Pilih <strong>Aplikasi PC</strong> di bawah ini agar saat tombol diklik, browser tidak membuka tab baru melainkan langsung meluncurkan aplikasi WhatsApp Desktop Anda. Atau gunakan tombol <strong>Salin Pesan</strong> untuk menyalin teks penuh beserta tautannya dan langsung menempelkannya (paste) ke WhatsApp tanpa membuka tab baru sama sekali!
                        </p>
                      </div>

                      {/* Actions Bar & Settings */}
                      <div className="flex flex-col md:flex-row gap-4 justify-between items-start md:items-center bg-slate-50 p-4 rounded-xl border border-slate-150">
                        <div>
                          <span className="text-[11px] text-slate-500 font-semibold uppercase tracking-wider">Total Karyawan Aktif</span>
                          <div className="text-xl font-bold text-slate-900">
                            {hoWorkers.filter(w => w.isActive !== false).length} Orang
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          {/* Segmented Control in Modal */}
                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] text-slate-400 font-bold uppercase">Metode Kirim WA:</span>
                            <div className="flex items-center gap-1 bg-slate-200/80 rounded-xl p-1 border border-slate-300/40">
                              <button
                                type="button"
                                onClick={() => {
                                  setWaMethod("desktop");
                                  localStorage.setItem("wa_method", "desktop");
                                }}
                                className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                                  waMethod === "desktop"
                                    ? "bg-white text-slate-900 shadow-sm border border-slate-200"
                                    : "text-slate-500 hover:text-slate-800"
                                }`}
                              >
                                Aplikasi PC
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setWaMethod("web");
                                  localStorage.setItem("wa_method", "web");
                                }}
                                className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                                  waMethod === "web"
                                    ? "bg-white text-slate-900 shadow-sm border border-slate-200"
                                    : "text-slate-500 hover:text-slate-800"
                                }`}
                              >
                                WA Web
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-col gap-1">
                            <span className="text-[10px] text-transparent select-none font-bold block">Action:</span>
                            <div className="flex gap-2">
                              <button
                                onClick={() => {
                                  const activeWorkers = hoWorkers.filter(w => w.isActive !== false);
                                  const compiled = activeWorkers.map(w => {
                                    const link = `${window.location.origin}/?view=absen&workerId=${encodeURIComponent(w.id)}&id=${encodeURIComponent(w.id)}&quick=true`;
                                    return getDeterministicReminderMessage(w.name, w.id, link);
                                  }).join("\n\n-------------------------\n\n");
                                  navigator.clipboard.writeText(compiled);
                                  alert("Semua format pesan WhatsApp karyawan berhasil disalin ke clipboard!");
                                }}
                                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs py-2 px-4 rounded-xl transition flex items-center justify-center gap-1.5 shadow-sm shadow-indigo-100 cursor-pointer"
                              >
                                <FileCheck className="w-4 h-4" />
                                <span>Salin Semua Format</span>
                              </button>

                              {/* WhatsApp Quick Send Button */}
                              <button
                                onClick={() => {
                                  setBulkViewMode("step");
                                  setCurrentStepIndex(0);
                                }}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-2 px-4 rounded-xl transition flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-100 cursor-pointer"
                              >
                                <Zap className="w-4 h-4 text-amber-300" />
                                <span>Gunakan Asisten Kirim Cepat</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* List of Workers */}
                      <div className="space-y-3">
                        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Daftar Pengiriman</h4>
                        <div className="border border-slate-150 rounded-xl overflow-hidden divide-y divide-slate-100">
                          {hoWorkers.filter(w => w.isActive !== false).map((w) => {
                            const link = `${window.location.origin}/?view=absen&workerId=${encodeURIComponent(w.id)}&id=${encodeURIComponent(w.id)}&quick=true`;
                            const customMsg = getDeterministicReminderMessage(w.name, w.id, link);
                            const encodedMsg = encodeURIComponent(customMsg);
                            
                            // Sanitize phone number (remove non-digits and replace leading '0' with '62' if necessary)
                            let phoneClean = w.phoneNumber?.replace(/[^0-9]/g, "") || "";
                            if (phoneClean.startsWith("0")) {
                              phoneClean = "62" + phoneClean.slice(1);
                            }
                            
                            const waUrl = waMethod === "desktop"
                              ? `whatsapp://send?phone=${phoneClean}&text=${encodedMsg}`
                              : `https://api.whatsapp.com/send?phone=${phoneClean}&text=${encodedMsg}`;
                            const isSent = !!bulkSentStatus[w.id];

                            return (
                              <div key={w.id} className="p-3.5 bg-white hover:bg-slate-50/50 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-xs text-slate-900">{w.name}</span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1">
                                    <Phone className="w-3 h-3 text-slate-400" />
                                    <span>{w.phoneNumber || "No HP Kosong"}</span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                                  {isSent ? (
                                    <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 border border-emerald-100 px-2 py-1 rounded-lg">
                                      Sudah Dikirim
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-slate-400 bg-slate-50 border border-slate-200 px-2 py-1 rounded-lg">
                                      Belum Dikirim
                                    </span>
                                  )}

                                  {/* Copy custom message */}
                                  <button
                                    onClick={() => {
                                      navigator.clipboard.writeText(customMsg);
                                      setCopiedWorkerMsgId(w.id);
                                      setTimeout(() => setCopiedWorkerMsgId(null), 2000);
                                      setBulkSentStatus(prev => ({ ...prev, [w.id]: true }));
                                    }}
                                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] px-3 py-1.5 rounded-lg transition flex items-center gap-1 cursor-pointer border border-slate-200"
                                    title="Salin pesan beserta link ke clipboard"
                                  >
                                    {copiedWorkerMsgId === w.id ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                                    )}
                                    <span>{copiedWorkerMsgId === w.id ? "Pesan Tersalin!" : "Salin Pesan"}</span>
                                  </button>

                                  {isSent ? (
                                    <span
                                      className="bg-slate-100 text-slate-400 border border-slate-200 font-bold text-[11px] px-3 py-1.5 rounded-lg select-none cursor-not-allowed"
                                      title="Pengingat manual sudah dikirim hari ini (maksimal 1x per hari)"
                                    >
                                      ✓ Sudah Dikirim
                                    </span>
                                  ) : w.phoneNumber ? (
                                    <a
                                      href={waUrl}
                                      target={waMethod === "desktop" ? "_self" : "_blank"}
                                      rel="noreferrer"
                                      onClick={() => {
                                        setBulkSentStatus(prev => ({ ...prev, [w.id]: true }));
                                      }}
                                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] px-3 py-1.5 rounded-lg transition flex items-center gap-1 cursor-pointer"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                      <span>{waMethod === "desktop" ? "Kirim WA (App)" : "Kirim WA (Web)"}</span>
                                    </a>
                                  ) : (
                                    <span className="text-[11px] text-slate-400 italic">No HP Kosong</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* REKENING KORAN DELETE CONFIRMATION MODAL */}
        <AnimatePresence>
          {isDeleteConfirmModalOpen && (
            <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4 z-50" id="delete_bank_statement_confirm_backdrop">
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="bg-white rounded-3xl max-w-md w-full shadow-2xl border-2 border-red-500 overflow-hidden"
                id="delete_bank_statement_confirm_modal"
              >
                {/* Header Warning */}
                <div className="bg-red-600 px-6 py-5 text-white flex items-center gap-3">
                  <div className="bg-red-700/80 p-2 rounded-full border border-red-400">
                    <AlertTriangle className="w-6 h-6 text-white animate-bounce" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-white font-display text-lg tracking-tight uppercase text-left">⚠️ PERINGATAN KERAS</h3>
                    <p className="text-red-100 text-[11px] font-medium text-left">Tindakan ini bersifat permanen!</p>
                  </div>
                </div>

                <div className="p-6 space-y-4 text-left font-sans">
                  <p className="text-slate-800 text-xs font-semibold leading-relaxed">
                    Apakah Anda yakin ingin menghapus data hasil analisis rekening koran ini dari riwayat?
                  </p>

                  {/* Document metadata block */}
                  {(() => {
                    const doc = bankStatements.find(s => s.id === bankStatementToDelete);
                    if (!doc) return null;
                    return (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-[11px] space-y-1 font-mono">
                        <div className="flex justify-between text-slate-500">
                          <span>📂 Berkas:</span>
                          <span className="font-bold text-slate-800 text-right truncate max-w-[200px]">{doc.fileName}</span>
                        </div>
                        <div className="flex justify-between text-slate-500">
                          <span>🏦 Bank:</span>
                          <span className="font-bold text-indigo-700 text-right">{doc.summary.bankName}</span>
                        </div>
                        <div className="flex justify-between text-slate-500">
                          <span>👤 Pemilik:</span>
                          <span className="font-bold text-slate-800 text-right">{doc.summary.accountHolder || "-"}</span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                    <div className="text-[11px] text-red-800 leading-relaxed font-semibold">
                      Tindakan ini akan menghapus seluruh rekaman analisis, data ringkasan bank, dan riwayat mutasi transaksi ini <strong>secara permanen</strong> dari penyimpanan browser lokal Anda. Data yang dihapus tidak dapat dipulihkan atau dikembalikan dengan cara apa pun.
                    </div>
                  </div>

                  <div className="flex gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsDeleteConfirmModalOpen(false);
                        setBankStatementToDelete(null);
                      }}
                      className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 py-3 rounded-xl font-bold text-xs transition cursor-pointer border border-slate-250 text-center"
                    >
                      Batalkan
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDeleteBankStatement}
                      className="flex-1 bg-red-600 hover:bg-red-700 text-white py-3 rounded-xl font-bold text-xs transition cursor-pointer flex items-center justify-center gap-2 shadow-md shadow-red-100 text-center"
                    >
                      <Trash className="w-4 h-4" />
                      <span>Ya, Hapus Permanen</span>
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

      </main>

      {/* FOOTER */}
      <footer className="bg-slate-900 text-slate-400 border-t border-slate-800 mt-12 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center sm:text-left flex flex-col sm:flex-row justify-between items-center gap-4">
          <div>
            <div className="font-bold font-display text-white text-sm">PT. Nusantara Mineral Sukses Abadi</div>
            <p className="text-xs text-slate-500 mt-1">&copy; 2026 PT. Nusantara Mineral Sukses Abadi. Hak Cipta Dilindungi.</p>
          </div>
          <div className="text-xs text-slate-500 leading-relaxed max-w-sm sm:text-right">
            Disinkronisasikan otomatis dengan Google Cloud Workspace melalui API aman. Uang makan divalidasi berkala setiap Jumat siang.
          </div>
        </div>
      </footer>

      {/* Master List Pemegang Petty Cash Modal */}
      <PettyCashHoldersModal
        isOpen={isHoldersModalOpen}
        onClose={() => setIsHoldersModalOpen(false)}
        holders={pettyCashHolders}
        custodiansConfig={custodiansConfig}
        onSaveConfig={(newCfg) => setCustodiansConfig(newCfg)}
        onSaveHolders={handleSaveHoldersFromNmsa}
      />

      {/* Salin / Pulihkan Data Absen dari Google Drive & Riwayat File Modal */}
      <CopyAttendanceModal
        isOpen={isCopyAttendanceModalOpen}
        onClose={() => setIsCopyAttendanceModalOpen(false)}
        workers={workers}
        currentAttendanceRecords={attendanceRecords}
        weeklyReports={weeklyReports}
        currentWeekStart={weekStart}
        currentWeekEnd={weekEnd}
        onCopyAttendance={handleApplyCopiedAttendance}
        onOpenGoogleDriveSettings={() => setShowAutoBackupModal(true)}
      />

      {/* Modal Konfirmasi Kirim Laporan Mingguan ke Google Drive */}
      {pendingFridayDriveConfirm && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999]">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 bg-emerald-50 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <CloudUpload className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Kirim Laporan ke Google Drive</h3>
                  <p className="text-[11px] text-emerald-800 font-medium">
                    Periode {pendingFridayDriveConfirm.weekStart} s/d {pendingFridayDriveConfirm.weekEnd}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSendingFridayDrive}
                onClick={() => setPendingFridayDriveConfirm(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs text-slate-700">
              {!pendingFridayDriveConfirm.isFriday && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] leading-relaxed">
                  Hari ini adalah <strong>{pendingFridayDriveConfirm.dayNameId}</strong> (bukan hari Jumat). Apakah Anda tetap ingin menyimpan dan mengirimkan laporan uang makan periode ini ke Google Drive?
                </div>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Jumlah Karyawan Aktif:</span>
                  <span className="font-bold text-slate-900">{pendingFridayDriveConfirm.activeCount} Karyawan HO</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Akun Tujuan Drive:</span>
                  <span className="font-mono font-bold text-emerald-700">
                    {getActiveGoogleDriveAccount()?.email || getMasterDriveEmail() || LOCKED_MASTER_DRIVE_EMAIL}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Format Berkas:</span>
                  <span className="font-semibold text-slate-800">PDF Resmi + JSON Cadangan</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSendingFridayDrive}
                  onClick={() => setPendingFridayDriveConfirm(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isSendingFridayDrive}
                  onClick={executeSubmitFridayReportToDrive}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-bold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  {isSendingFridayDrive ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Mengunggah PDF ke Drive...</span>
                    </>
                  ) : (
                    <>
                      <CloudUpload className="w-3.5 h-3.5" />
                      <span>Ya, Simpan &amp; Kirim ke Drive</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification untuk Bukti Laporan Terupload ke Google Drive (Tampil utuh di bawah navbar) */}
      <AnimatePresence>
        {driveUploadFloatingToast && (
          <motion.div
            initial={{ opacity: 0, y: -15, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -15, scale: 0.96 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className={`fixed top-20 right-4 sm:top-24 sm:right-6 z-[9999] max-w-md w-[calc(100vw-2rem)] text-white rounded-2xl shadow-2xl border-2 p-4 backdrop-blur-md ${
              driveUploadFloatingToast.isError
                ? "bg-gradient-to-r from-amber-700 via-amber-800 to-rose-900 shadow-amber-950/50 border-amber-300/70"
                : "bg-gradient-to-r from-emerald-700 via-emerald-800 to-teal-900 shadow-emerald-950/50 border-emerald-400/60"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="p-2.5 rounded-xl bg-white/20 text-white shrink-0 mt-0.5 shadow-sm border border-white/20">
                {driveUploadFloatingToast.isError ? (
                  <AlertTriangle className="w-5 h-5 text-amber-200" />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-200" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-black text-sm tracking-tight text-white">
                    {driveUploadFloatingToast.isError
                      ? "Tersimpan Lokal • Upload Drive Tertunda"
                      : "Laporan Tersimpan & Terupload"}
                  </span>
                  <span className="text-[10px] font-mono bg-white/20 px-2 py-0.5 rounded font-extrabold text-emerald-100 border border-white/25">
                    {driveUploadFloatingToast.reportId}
                  </span>
                </div>
                <p className="text-xs text-emerald-100 mt-1 leading-snug font-medium">
                  {driveUploadFloatingToast.message}
                </p>
                <div className="text-[11px] text-emerald-200 mt-1.5 font-medium bg-black/20 px-2.5 py-1 rounded-lg border border-white/10 inline-block">
                  Periode: <strong className="text-white">{driveUploadFloatingToast.weekStart} s/d {driveUploadFloatingToast.weekEnd}</strong>
                </div>
                {driveUploadFloatingToast.pdfUrl && (
                  <div className="mt-2.5 pt-2 border-t border-white/20 flex items-center justify-between">
                    <a
                      href={driveUploadFloatingToast.pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-bold text-white hover:text-emerald-200 underline decoration-emerald-300 flex items-center gap-1.5 bg-white/10 hover:bg-white/20 px-3 py-1.5 rounded-xl transition cursor-pointer"
                    >
                      <span>Buka Berkas PDF di Google Drive</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDriveUploadFloatingToast(null)}
                className="text-white/70 hover:text-white p-1 rounded-lg hover:bg-white/15 transition cursor-pointer shrink-0"
                title="Tutup Notifikasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
