import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import jsPDF from 'jspdf';
import { AttendanceRecord, EmployeeLeaveLetter, Worker } from '../types';
import {
  LeaveLetterDocument,
  formatDateDdMmYyyy,
  formatDateIndonesianLong,
} from './LeaveLetterDocument';
import {
  loadLeaveLettersFromFirestore,
  saveLeaveLettersToFirestore,
  deleteLeaveLetterFromFirestore,
  subscribeToLeaveLettersFromFirestore,
  mergeLeaveLettersSafely,
  getDeletedLeaveLetterIds,
  saveDeletedLeaveLetterIds,
} from '../firebase';
import { loadAttendanceFromFirestore } from '../lib/firebaseAbsen';
import { fetchLogoAsDataUrl } from '../utils';
import { normalizePersonName, getSynchronizedAttendanceWorkers } from '../utils/loanUtils';
import { getPublicLeaveFormLink } from '../utils/appLinks';
import {
  DEFAULT_ANNUAL_LEAVE_QUOTA,
  INDONESIAN_MONTH_NAMES,
  INDONESIAN_MONTH_SHORT,
  type ManualAttendanceLeaveEntry,
  applySignerCountPreset,
  collectManualAttendanceLeaveData,
  computeAnnualLeaveSummary,
  countWorkingDaysMonFri,
  getActiveLeaveSigners,
  getJakartaTodayIso,
  getLocalAttendanceRecords,
  getSignerFlags,
} from '../utils/leaveAttendanceSync';
import {
  ArrowLeft,
  Calendar,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Edit,
  ExternalLink,
  FileText,
  History,
  Link2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Share2,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
  ChevronDown,
  ChevronUp,
  Briefcase,
  AlertTriangle,
} from 'lucide-react';

const STORAGE_KEY_LEAVE_LETTERS = 'nmsa_leave_letters_v1';
const DEFAULT_LOGO_URL = 'https://i.postimg.cc/h4xHWqwV/Gemini-Generated-Image-2xaj9v2xaj9v2xaj.png';


interface LeaveLetterManagerProps {
  onBackToList: () => void;
  workers?: Worker[];
  userProfile?: any;
}

const toRomanMonth = (monthOneBased: number): string => {
  const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  return romans[Math.max(0, Math.min(11, monthOneBased - 1))] || 'XII';
};

const getNextLeaveLetterNumber = (existing: EmployeeLeaveLetter[], dateIso?: string): string => {
  const refDate = dateIso && /^\d{4}-\d{2}-\d{2}/.test(dateIso) ? dateIso : new Date().toISOString().slice(0, 10);
  const year = refDate.slice(0, 4) || String(new Date().getFullYear());
  const month = parseInt(refDate.slice(5, 7), 10) || new Date().getMonth() + 1;
  const roman = toRomanMonth(month);

  let maxSeq = 0;
  (existing || []).forEach((item) => {
    const match = String(item?.nomorSurat || '').match(/^(\d{1,4})\s*\/SP-CUTI/i);
    if (match) {
      const seq = parseInt(match[1], 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });
  const nextSeq = String(maxSeq + 1).padStart(3, '0');
  return `${nextSeq}/SP-CUTI/HRD/${roman}/${year}`;
};

// Working day calculation helper is imported from ../utils/leaveAttendanceSync


const countDaysInclusive = (startIso?: string, endIso?: string): number | null => {
  if (!startIso || !endIso) return null;
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return null;
  return Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
};

const createBlankTemplateDraft = (): EmployeeLeaveLetter => {
  const today = new Date().toISOString().slice(0, 10);
  const year = today.slice(0, 4) || '2026';
  return {
    id: `cuti_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    nomorSurat: `....... /SP-CUTI/HRD/......./${year}`,
    isBlankTemplate: true,
    tanggalSurat: today,
    kotaSurat: 'Jakarta',
    kepadaYth: 'Direktur Utama',
    namaPerusahaan: 'PT. Nusantara Mineral Sukses Abadi',
    namaKaryawan: '',
    jabatanPemohon: '',
    divisi: '',
    tanggalMulai: '',
    tanggalSelesai: '',
    periodeCutiCustom: '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)',
    jumlahHariCuti: 0,
    jatahCutiTahunan: DEFAULT_ANNUAL_LEAVE_QUOTA,
    autoCalculateSisaCuti: true,
    alasanCuti: '............',
    sisaCuti: '.......',
    namaRekanPengganti: '......................................',
    divisiPengganti: '......................................',
    signerCount: 4,
    showPemohonTtd: true,
    showMengetahui1: true,
    showMengetahui2: true,
    showMenyetujui: true,
    labelPemohon: 'Pemohon',
    tampilkanNamaPemohonDiTtd: false,
    mengetahui1Label: 'Mengetahui',
    mengetahui1Nama: 'Sri Ekowati',
    mengetahui1Jabatan: 'Manager Keuangan',
    mengetahui2Label: 'Mengetahui',
    mengetahui2Nama: 'Harijon',
    mengetahui2Jabatan: 'Dir. Keuangan',
    menyetujuiLabel: 'Menyetujui',
    menyetujuiNama: 'H. Andi Nursyam Halid',
    menyetujuiJabatan: 'Direktur Utama',
    showKopSurat: true,
    status: 'Draft',
    source: 'admin',
    createdAt: new Date().toISOString(),
  };
};

const createFilledDraft = (existing: EmployeeLeaveLetter[]): EmployeeLeaveLetter => {
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: `cuti_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    nomorSurat: getNextLeaveLetterNumber(existing, today),
    isBlankTemplate: false,
    tanggalSurat: today,
    kotaSurat: 'Jakarta',
    kepadaYth: 'Direktur Utama',
    namaPerusahaan: 'PT. Nusantara Mineral Sukses Abadi',
    namaKaryawan: '',
    jabatanPemohon: '',
    divisi: '',
    tanggalMulai: today,
    tanggalSelesai: today,
    periodeCutiCustom: '',
    jumlahHariCuti: 1,
    jatahCutiTahunan: DEFAULT_ANNUAL_LEAVE_QUOTA,
    autoCalculateSisaCuti: true,
    alasanCuti: '',
    sisaCuti: String(DEFAULT_ANNUAL_LEAVE_QUOTA - 1),
    namaRekanPengganti: '',
    divisiPengganti: '',
    signerCount: 4,
    showPemohonTtd: true,
    showMengetahui1: true,
    showMengetahui2: true,
    showMenyetujui: true,
    labelPemohon: 'Pemohon',
    tampilkanNamaPemohonDiTtd: true,
    mengetahui1Label: 'Mengetahui',
    mengetahui1Nama: 'Sri Ekowati',
    mengetahui1Jabatan: 'Manager Keuangan',
    mengetahui2Label: 'Mengetahui',
    mengetahui2Nama: 'Harijon',
    mengetahui2Jabatan: 'Dir. Keuangan',
    menyetujuiLabel: 'Menyetujui',
    menyetujuiNama: 'H. Andi Nursyam Halid',
    menyetujuiJabatan: 'Direktur Utama',
    showKopSurat: true,
    status: 'Diajukan',
    source: 'admin',
    createdAt: new Date().toISOString(),
  };
};


const generateLeaveLetterPdf = async (letter: EmployeeLeaveLetter) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = 210;
  const marginX = 18;
  const contentWidth = pageWidth - marginX * 2;
  const isBlank = Boolean(letter.isBlankTemplate);
  const showKop = letter.showKopSurat !== false;
  const yearFallback = (letter.tanggalSurat || new Date().toISOString().slice(0, 10)).slice(0, 4) || '2026';

  let cursorY = 14;

  // 1. Kop Surat Resmi
  if (showKop) {
    try {
      const logoData = await fetchLogoAsDataUrl(DEFAULT_LOGO_URL);
      if (logoData?.dataUrl) {
        const logoH = 24;
        const logoW = Math.min(34, Math.max(20, logoH * (logoData.aspect || 1.25)));
        doc.addImage(logoData.dataUrl, 'PNG', marginX, cursorY, logoW, logoH);
      }
    } catch (_) {}

    const headerCenterX = marginX + 34 + (contentWidth - 34) / 2;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(16.5);
    doc.text('PT. NUSANTARA MINERAL SUKSES ABADI', headerCenterX, cursorY + 6.5, {
      align: 'center',
    });

    doc.setFontSize(9);
    doc.text('WISMA NH BUILDING No.. 2B – C LT. 1', headerCenterX, cursorY + 11.5, {
      align: 'center',
    });
    doc.text('JL. RAYA PASAR MINGGU', headerCenterX, cursorY + 15.5, { align: 'center' });
    doc.text('JAKARTA SELATAN, DKI Jakarta 12780', headerCenterX, cursorY + 19.5, {
      align: 'center',
    });

    const emailPrefix = 'Email : ';
    const emailAddress = 'nusantaramineralsuksesabadi@gmail.com';
    const prefixW = doc.getTextWidth(emailPrefix);
    const emailW = doc.getTextWidth(emailAddress);
    const emailStartX = headerCenterX - (prefixW + emailW) / 2;
    doc.setTextColor(0, 0, 0);
    doc.text(emailPrefix, emailStartX, cursorY + 23.5);
    doc.setTextColor(17, 85, 204);
    doc.text(emailAddress, emailStartX + prefixW, cursorY + 23.5);
    doc.setDrawColor(17, 85, 204);
    doc.setLineWidth(0.25);
    doc.line(emailStartX + prefixW, cursorY + 24.1, emailStartX + prefixW + emailW, cursorY + 24.1);

    doc.setTextColor(0, 0, 0);
    doc.text('Phone : 021.27533169', headerCenterX, cursorY + 27.5, { align: 'center' });

    cursorY += 31;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.6);
    doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
    cursorY += 11;
  } else {
    cursorY += 32;
  }

  // 2. Judul
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(0, 0, 0);
  const titleText = 'SURAT PERMOHONAN CUTI';
  doc.text(titleText, pageWidth / 2, cursorY, { align: 'center' });
  const titleW = doc.getTextWidth(titleText);
  doc.setLineWidth(0.35);
  doc.line(pageWidth / 2 - titleW / 2, cursorY + 1.2, pageWidth / 2 + titleW / 2, cursorY + 1.2);
  cursorY += 10;

  // 3. Nomor Surat
  const nomorDisplay =
    letter.nomorSurat?.trim() || `....... /SP-CUTI/HRD/......./${yearFallback}`;
  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('No:', marginX, cursorY);
  const noW = doc.getTextWidth('No: ');
  doc.setFont('helvetica', 'normal');
  doc.text(nomorDisplay, marginX + noW, cursorY);
  cursorY += 9;

  // 4. Tujuan
  doc.setFont('helvetica', 'normal');
  doc.text('Kepada Yth,', marginX, cursorY);
  cursorY += 5.2;
  doc.setFont('helvetica', 'bold');
  doc.text(letter.kepadaYth?.trim() || 'Direktur Utama', marginX, cursorY);
  cursorY += 5.2;
  doc.setFont('helvetica', 'normal');
  doc.text(letter.namaPerusahaan?.trim() || 'PT. Nusantara Mineral Sukses Abadi', marginX, cursorY);
  cursorY += 5.2;
  doc.text('Di Tempat', marginX, cursorY);
  cursorY += 11;

  // 5. Identitas Pemohon
  doc.text('Dengan hormat,', marginX, cursorY);
  cursorY += 5.2;
  doc.text('Yang bertanda tangan di bawah ini:', marginX, cursorY);
  cursorY += 7.5;

  const colonX1 = marginX + 44;
  doc.text('Nama Karyawan', marginX, cursorY);
  doc.text(':', colonX1, cursorY);
  doc.text(letter.namaKaryawan || '', colonX1 + 4, cursorY);
  cursorY += 6.2;

  doc.text('Divisi/Bagian', marginX, cursorY);
  doc.text(':', colonX1, cursorY);
  doc.text(letter.divisi || letter.jabatanPemohon || '', colonX1 + 4, cursorY);
  cursorY += 9;

  // 6. Detail Permohonan Cuti
  doc.text('Dengan ini mengajukan permohonan cuti untuk :', marginX, cursorY);
  cursorY += 7.5;

  const periodeDisplay = (() => {
    if (isBlank) {
      return letter.periodeCutiCustom?.trim() || '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)';
    }
    if (letter.periodeCutiCustom?.trim()) return letter.periodeCutiCustom.trim();
    const s = formatDateDdMmYyyy(letter.tanggalMulai);
    const e = formatDateDdMmYyyy(letter.tanggalSelesai);
    if (s && e) return s === e ? s : `${s} – ${e}`;
    return s || '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)';
  })();

  const sisaDisplay = (() => {
    const raw = String(letter.sisaCuti ?? '').trim();
    if (isBlank) return raw && raw !== '.......' ? `${raw} Hari` : '....... Hari';
    if (raw === '' || raw === '.......') return '....... Hari';
    return /hari$/i.test(raw) ? raw : `${raw} Hari`;
  })();

  const colonX2 = marginX + 27;
  doc.text('Periode Cuti', marginX, cursorY);
  doc.text(':', colonX2, cursorY);
  const periodeLines = doc.splitTextToSize(periodeDisplay, contentWidth - 32);
  doc.text(periodeLines, colonX2 + 4, cursorY);
  cursorY += Math.max(1, periodeLines.length) * 5.5 + 0.5;

  doc.text('Alasan Cuti', marginX, cursorY);
  doc.text(':', colonX2, cursorY);
  const alasanLines = doc.splitTextToSize(
    letter.alasanCuti?.trim() || '............',
    contentWidth - 32
  );
  doc.text(alasanLines, colonX2 + 4, cursorY);
  cursorY += Math.max(1, alasanLines.length) * 5.5 + 0.5;

  doc.text('Sisa Cuti', marginX, cursorY);
  doc.text(':', colonX2, cursorY);
  doc.text(sisaDisplay, colonX2 + 4, cursorY);
  cursorY += 9.5;

  // 7. Pelimpahan
  const handoverIntro = doc.splitTextToSize(
    'Sebagai bahan pertimbangan, selama saya menjalani cuti, pekerjaan dan tanggung jawab saya akan dilimpahkan kepada:',
    contentWidth
  );
  doc.text(handoverIntro, marginX, cursorY);
  cursorY += handoverIntro.length * 5.2 + 3.5;

  const colonX3 = marginX + 46;
  doc.text('Nama Rekan Pengganti', marginX, cursorY);
  doc.text(':', colonX3, cursorY);
  doc.text(
    letter.namaRekanPengganti?.trim() || '......................................',
    colonX3 + 4,
    cursorY
  );
  cursorY += 6;

  doc.text('Divisi', marginX, cursorY);
  doc.text(':', colonX3, cursorY);
  doc.text(
    letter.divisiPengganti?.trim() || '......................................',
    colonX3 + 4,
    cursorY
  );
  cursorY += 9.5;

  // 8. Penutup
  const closingLines = doc.splitTextToSize(
    'Demikian surat permohonan cuti ini saya buat dengan sebenar-benarnya. Besar harapan saya agar berkenan menyetujui permohonan ini. Atas perhatian dan kebijaksanaannya, saya ucapkan terima kasih.',
    contentWidth
  );
  doc.text(closingLines, marginX, cursorY);
  cursorY += closingLines.length * 5.2 + 5;

  // 9. Hormat saya & tanggal
  const kota = letter.kotaSurat?.trim() || 'Jakarta';
  const tanggalText = isBlank
    ? `${kota}, ………… - ${yearFallback}`
    : letter.tanggalSurat
    ? `${kota}, ${formatDateIndonesianLong(letter.tanggalSurat)}`
    : `${kota}, ………… - ${yearFallback}`;

  doc.text('Hormat saya,', marginX, cursorY);
  cursorY += 5.2;
  doc.text(tanggalText, marginX, cursorY);
  cursorY += 15;

  // 10. Flexible F1-Style Open-Line Signature Block (0 = disembunyikan, 1, 2, 3, atau 4 penandatangan)
  const signCols = getActiveLeaveSigners(letter).map((col) => ({
    label: col.label.toUpperCase(),
    name: col.name.toUpperCase(),
    role: col.role.toUpperCase(),
  }));

  if (signCols.length > 0) {
    const lineY = cursorY + 23;
    const colGap = signCols.length === 2 ? 16 : signCols.length === 3 ? 8 : 4.5;
    const colW =
      signCols.length === 1
        ? 56
        : signCols.length === 2
        ? 62
        : (contentWidth - colGap * (signCols.length - 1)) / signCols.length;
    const totalBlockW = colW * signCols.length + colGap * (signCols.length - 1);
    const blockStartX = marginX + (contentWidth - totalBlockW) / 2;

    doc.setLineWidth(0.35);
    doc.setDrawColor(0, 0, 0);

    signCols.forEach((col, idx) => {
      const colX = blockStartX + idx * (colW + colGap);
      const centerX = colX + colW / 2;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text(col.label, centerX, cursorY, { align: 'center' });

      if (col.name) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        const nameLines = doc.splitTextToSize(col.name, colW - 1);
        const baseNameY = nameLines.length > 1 ? lineY - 1.5 - (nameLines.length - 1) * 3.8 : lineY - 1.8;
        doc.text(nameLines, centerX, baseNameY, { align: 'center' });
      }

      doc.line(colX, lineY, colX + colW, lineY);

      if (col.role) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        const roleLines = doc.splitTextToSize(col.role, colW - 1);
        doc.text(roleLines, centerX, lineY + 4, { align: 'center' });
      }
    });
  }


  const safeName = (letter.namaKaryawan || 'Template_Kosong')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  doc.save(`Surat_Permohonan_Cuti_${safeName || 'NMSA'}.pdf`);
};

export const LeaveLetterManager: React.FC<LeaveLetterManagerProps> = ({
  onBackToList,
  workers: propWorkers = [],
  userProfile,
}) => {
  const [activeTab, setActiveTab] = useState<'editor' | 'history'>('editor');
  const [historyFilter, setHistoryFilter] = useState<
    'all' | 'manual' | 'pending' | 'approved' | 'rejected' | 'blank'
  >('all');
  const [manualYear, setManualYear] = useState<string>(() => getJakartaTodayIso().slice(0, 4));
  const [manualMonthFilter, setManualMonthFilter] = useState<'all' | number>('all');
  const [manualKindFilter, setManualKindFilter] = useState<'cuti' | 'all'>('cuti');
  const [manualWorkerFilter, setManualWorkerFilter] = useState<string>('');
  const [liveWorkers, setLiveWorkers] = useState<Worker[]>(() => {
    const sync = getSynchronizedAttendanceWorkers();
    return propWorkers.length > 0 ? propWorkers : sync;
  });
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(() =>
    getLocalAttendanceRecords()
  );
  const [isSyncingAttendance, setIsSyncingAttendance] = useState(false);
  const [isCheckingNewRequests, setIsCheckingNewRequests] = useState(false);
  const [showAbsentDatesDetail, setShowAbsentDatesDetail] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [isLinkCopied, setIsLinkCopied] = useState(false);
  const [rejectingLetterId, setRejectingLetterId] = useState<string | null>(null);
  const [rejectReasonDraft, setRejectReasonDraft] = useState('');

  const [letters, setLetters] = useState<EmployeeLeaveLetter[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_LEAVE_LETTERS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return [];
  });

  const [draft, setDraft] = useState<EmployeeLeaveLetter>(() => createFilledDraft([]));
  const [searchQuery, setSearchQuery] = useState('');
  const [zoomLevel, setZoomLevel] = useState<number>(0.78);
  const [showSignersEditor, setShowSignersEditor] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const shareLeaveUrl = useMemo(() => getPublicLeaveFormLink(), []);

  // Sync workers live when employee data or Jabatan changes in Absensi/Kelola Karyawan
  useEffect(() => {
    if (propWorkers && propWorkers.length > 0) {
      setLiveWorkers(propWorkers);
    }
  }, [propWorkers]);

  useEffect(() => {
    const handleWorkersUpdated = (ev: any) => {
      const incoming = ev?.detail?.workers;
      if (Array.isArray(incoming) && incoming.length > 0) {
        setLiveWorkers(incoming.filter((w: Worker) => w && w.isActive !== false && w.workerCategory !== 'lapangan'));
      } else {
        setLiveWorkers(getSynchronizedAttendanceWorkers());
      }
    };
    const handleAttendanceUpdated = (ev: any) => {
      const incoming = ev?.detail?.attendanceRecords;
      if (Array.isArray(incoming)) {
        setAttendanceRecords(incoming);
      } else {
        setAttendanceRecords(getLocalAttendanceRecords());
      }
    };
    window.addEventListener('nmsa-workers-updated', handleWorkersUpdated as EventListener);
    window.addEventListener('nmsa-attendance-updated', handleAttendanceUpdated as EventListener);
    return () => {
      window.removeEventListener('nmsa-workers-updated', handleWorkersUpdated as EventListener);
      window.removeEventListener('nmsa-attendance-updated', handleAttendanceUpdated as EventListener);
    };
  }, []);

  // Sync daily attendance records once on mount (lightweight, reuses Firestore cache/state)
  const refreshAttendanceSync = async (showNotice = false) => {
    setIsSyncingAttendance(true);
    try {
      const cloudRes = await loadAttendanceFromFirestore().catch(() => null);
      if (cloudRes?.attendanceRecords && cloudRes.attendanceRecords.length > 0) {
        setAttendanceRecords(cloudRes.attendanceRecords);
        try {
          localStorage.setItem(
            'absensi_uang_makan_records',
            JSON.stringify(cloudRes.attendanceRecords)
          );
        } catch (_) {}
        if (showNotice) {
          showToast(
            `Data Absensi Harian disinkronkan (${cloudRes.attendanceRecords.length} karyawan).`
          );
        }
      } else {
        const local = getLocalAttendanceRecords();
        setAttendanceRecords(local);
        if (showNotice) {
          showToast(
            local.length > 0
              ? `Menggunakan cache lokal Absensi Harian (${local.length} karyawan).`
              : 'Belum ada catatan Absensi Harian tersimpan.'
          );
        }
      }
    } finally {
      setIsSyncingAttendance(false);
    }
  };

  // Sync letters from Firestore & Server on mount (including employee_link submissions)
  const refreshLeaveRequests = async (showNotice = false) => {
    setIsCheckingNewRequests(true);
    try {
      const loaded = await loadLeaveLettersFromFirestore().catch(() => null);
      if (Array.isArray(loaded)) {
        const prevIds = new Set(letters.map((l) => l.id));
        const hasNewServerSubmissions = loaded.some(
          (l) => l.source === 'employee_link' && !prevIds.has(l.id)
        );
        setLetters(loaded);
        if (hasNewServerSubmissions) {
          saveLeaveLettersToFirestore(loaded).catch(() => {});
        }
        if (showNotice) {
          const pending = loaded.filter((l) => !l.isBlankTemplate && l.status === 'Menunggu Persetujuan').length;
          showToast(
            pending > 0
              ? `Ditemukan ${pending} pengajuan cuti menunggu persetujuan admin.`
              : loaded.length > 0
              ? `Tidak ada pengajuan baru menunggu persetujuan (${loaded.length} surat tersimpan di tab Semua).`
              : 'Belum ada pengajuan cuti tersimpan.'
          );
        }
      } else if (showNotice) {
        showToast('Gagal memeriksa pengajuan baru. Periksa koneksi internet atau server.');
      }
    } finally {
      setIsCheckingNewRequests(false);
    }
  };

  useEffect(() => {
    let active = true;
    loadLeaveLettersFromFirestore()
      .then((loaded) => {
        if (!active || !Array.isArray(loaded)) return;
        setLetters(loaded);
        const pendingFromLink = loaded.filter(
          (l) => l.source === 'employee_link' && l.status === 'Menunggu Persetujuan'
        );
        if (pendingFromLink.length > 0) {
          // Ensure employee submissions from server are also backed up to Firestore
          saveLeaveLettersToFirestore(loaded).catch(() => {});
        }
      })
      .catch(() => {});

    // Cache-first: use local attendance cache immediately without hitting Firestore on every mount
    const localAtt = getLocalAttendanceRecords();
    if (localAtt.length > 0) {
      setAttendanceRecords(localAtt);
    } else {
      loadAttendanceFromFirestore()
        .then((res) => {
          if (!active || !res?.attendanceRecords?.length) return;
          setAttendanceRecords(res.attendanceRecords);
          try {
            localStorage.setItem(
              'absensi_uang_makan_records',
              JSON.stringify(res.attendanceRecords)
            );
          } catch (_) {}
        })
        .catch(() => {});
    }

    const unsub = subscribeToLeaveLettersFromFirestore((cloudLetters, cloudDelIds) => {
      if (!active) return;
      const mergedDel = saveDeletedLeaveLetterIds([
        ...getDeletedLeaveLetterIds(),
        ...cloudDelIds,
      ]);
      setLetters((prev) => {
        const merged = mergeLeaveLettersSafely([prev, cloudLetters], mergedDel);
        try {
          localStorage.setItem(STORAGE_KEY_LEAVE_LETTERS, JSON.stringify(merged));
        } catch (_) {}
        return merged;
      });
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Re-number automatically when creating a brand new filled letter
  useEffect(() => {
    setDraft((prev) => {
      if (prev.isBlankTemplate || letters.some((l) => l.id === prev.id)) return prev;
      return {
        ...prev,
        nomorSurat: getNextLeaveLetterNumber(letters, prev.tanggalSurat),
      };
    });
  }, [letters.length]);

  const hoWorkers = useMemo(() => {
    return (liveWorkers || [])
      .filter((w) => w && w.name && w.isActive !== false && w.workerCategory !== 'lapangan')
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  }, [liveWorkers]);

  const showToast = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((cur) => (cur === msg ? '' : cur));
    }, 5000);
  };

  const pendingApprovalCount = useMemo(
    () => letters.filter((l) => !l.isBlankTemplate && l.status === 'Menunggu Persetujuan').length,
    [letters]
  );

  const activeSignerFlags = useMemo(() => getSignerFlags(draft), [draft]);
  const activeSignerCount = useMemo(() => getActiveLeaveSigners(draft).length, [draft]);

  const targetYear = useMemo(() => {
    const ref = draft.tanggalMulai || draft.tanggalSurat || new Date().toISOString().slice(0, 10);
    return ref.slice(0, 4) || String(new Date().getFullYear());
  }, [draft.tanggalMulai, draft.tanggalSurat]);

  const calendarDays = useMemo(
    () => countDaysInclusive(draft.tanggalMulai, draft.tanggalSelesai),
    [draft.tanggalMulai, draft.tanggalSelesai]
  );

  const computedWorkingDays = useMemo(() => {
    if (draft.isBlankTemplate) return 0;
    return countWorkingDaysMonFri(draft.tanggalMulai, draft.tanggalSelesai);
  }, [draft.isBlankTemplate, draft.tanggalMulai, draft.tanggalSelesai]);

  const matchedDraftWorker = useMemo(() => {
    const norm = normalizePersonName(draft.namaKaryawan || '');
    if (!norm) return null;
    return hoWorkers.find((w) => normalizePersonName(w.name) === norm) || null;
  }, [hoWorkers, draft.namaKaryawan]);

  // Automatic annual leave summary synced with approved letters AND daily attendance unexcused absences
  const annualLeaveStats = useMemo(() => {
    const requestDays = draft.isBlankTemplate
      ? 0
      : typeof draft.jumlahHariCuti === 'number' && draft.jumlahHariCuti >= 0
      ? draft.jumlahHariCuti
      : computedWorkingDays;

    return computeAnnualLeaveSummary({
      worker: matchedDraftWorker,
      workerName: draft.namaKaryawan || '',
      year: targetYear,
      quota: Number(draft.jatahCutiTahunan) > 0 ? Number(draft.jatahCutiTahunan) : DEFAULT_ANNUAL_LEAVE_QUOTA,
      requestDays,
      leaveLetters: letters,
      attendanceRecords,
      excludeLetterId: draft.id,
    });
  }, [
    draft.id,
    draft.isBlankTemplate,
    draft.namaKaryawan,
    draft.jatahCutiTahunan,
    draft.jumlahHariCuti,
    matchedDraftWorker,
    computedWorkingDays,
    letters,
    attendanceRecords,
    targetYear,
  ]);


  // Auto-sync sisaCuti when autoCalculateSisaCuti is enabled
  useEffect(() => {
    if (draft.isBlankTemplate || draft.autoCalculateSisaCuti === false) return;
    const nextSisa = String(annualLeaveStats.clampedRemaining);
    if (String(draft.sisaCuti ?? '') !== nextSisa) {
      setDraft((prev) => ({
        ...prev,
        sisaCuti: nextSisa,
      }));
    }
  }, [
    draft.isBlankTemplate,
    draft.autoCalculateSisaCuti,
    annualLeaveStats.clampedRemaining,
    draft.sisaCuti,
  ]);

  const handleSwitchMode = (blankMode: boolean) => {
    if (blankMode) {
      setDraft({
        ...createBlankTemplateDraft(),
        id: draft.id,
        showKopSurat: draft.showKopSurat,
      });
      showToast('Mode Template Kosong aktif (sesuai contoh PDF asli PT. NMSA).');
    } else {
      const nextNo = letters.some((l) => l.id === draft.id)
        ? draft.nomorSurat.includes('.......')
          ? getNextLeaveLetterNumber(letters, draft.tanggalSurat)
          : draft.nomorSurat
        : getNextLeaveLetterNumber(letters, draft.tanggalSurat);
      const start = draft.tanggalMulai || new Date().toISOString().slice(0, 10);
      const end = draft.tanggalSelesai || start;
      const days = countWorkingDaysMonFri(start, end) || 1;
      setDraft((prev) => ({
        ...prev,
        isBlankTemplate: false,
        nomorSurat: nextNo,
        periodeCutiCustom:
          prev.periodeCutiCustom === '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)'
            ? ''
            : prev.periodeCutiCustom,
        alasanCuti: prev.alasanCuti === '............' ? '' : prev.alasanCuti,
        autoCalculateSisaCuti: true,
        jatahCutiTahunan: prev.jatahCutiTahunan || DEFAULT_ANNUAL_LEAVE_QUOTA,
        jumlahHariCuti: days,
        namaRekanPengganti:
          prev.namaRekanPengganti === '......................................'
            ? ''
            : prev.namaRekanPengganti,
        divisiPengganti:
          prev.divisiPengganti === '......................................'
            ? ''
            : prev.divisiPengganti,
        tanggalMulai: start,
        tanggalSelesai: end,
        tampilkanNamaPemohonDiTtd: true,
      }));
      showToast('Mode Isi Data Karyawan aktif — sisa cuti dihitung otomatis.');
    }
  };

  const handleWorkerPick = (workerName: string, target: 'pemohon' | 'pengganti') => {
    const matched = hoWorkers.find(
      (w) => String(w?.name || '').trim().toLowerCase() === workerName.trim().toLowerCase()
    );
    if (target === 'pemohon') {
      const roleVal = matched?.role && matched.role !== 'Karyawan' ? matched.role : '';
      const divVal = matched?.division || roleVal;
      setDraft((prev) => ({
        ...prev,
        isBlankTemplate: false,
        namaKaryawan: matched ? matched.name : workerName,
        jabatanPemohon: matched ? roleVal : prev.jabatanPemohon || '',
        divisi: matched ? divVal : prev.divisi,
        autoCalculateSisaCuti: prev.autoCalculateSisaCuti !== false,
      }));
    } else {
      const repRole = matched?.role && matched.role !== 'Karyawan' ? matched.role : '';
      const repDiv = matched?.division || repRole;
      setDraft((prev) => ({
        ...prev,
        namaRekanPengganti: matched ? matched.name : workerName,
        divisiPengganti: matched
          ? repDiv
          : prev.divisiPengganti === '......................................'
          ? ''
          : prev.divisiPengganti,
      }));
    }
  };

  const handleDateRangeChange = (field: 'tanggalMulai' | 'tanggalSelesai', val: string) => {
    setDraft((prev) => {
      const nextStart = field === 'tanggalMulai' ? val : prev.tanggalMulai;
      const nextEnd =
        field === 'tanggalSelesai'
          ? val
          : prev.tanggalSelesai && val && prev.tanggalSelesai < val
          ? val
          : prev.tanggalSelesai || val;
      const days = countWorkingDaysMonFri(nextStart, nextEnd);
      return {
        ...prev,
        isBlankTemplate: false,
        tanggalMulai: nextStart,
        tanggalSelesai: nextEnd,
        jumlahHariCuti: days,
        periodeCutiCustom: '',
        autoCalculateSisaCuti: prev.autoCalculateSisaCuti !== false,
      };
    });
  };

  const handleSaveLetter = () => {
    if (!draft.isBlankTemplate && !draft.namaKaryawan.trim()) {
      showToast('Isi Nama Karyawan terlebih dahulu, atau aktifkan Mode Template Kosong.');
      return;
    }
    const nowIso = new Date().toISOString();
    const record: EmployeeLeaveLetter = {
      ...draft,
      jumlahHariCuti: draft.isBlankTemplate ? 0 : annualLeaveStats.requestDays,
      sisaCuti:
        !draft.isBlankTemplate && draft.autoCalculateSisaCuti !== false
          ? String(annualLeaveStats.clampedRemaining)
          : draft.sisaCuti,
      absenTanpaKeteranganDays: annualLeaveStats.absenTanpaKeteranganDays,
      absenTanpaKeteranganDates: annualLeaveStats.absenTanpaKeteranganDates,
      updatedAt: nowIso,
      createdAt: draft.createdAt || nowIso,
      status: draft.isBlankTemplate ? 'Draft' : draft.status || 'Disetujui',
    };
    const existsIdx = letters.findIndex((l) => l.id === record.id);
    const updatedList =
      existsIdx >= 0
        ? letters.map((l) => (l.id === record.id ? record : l))
        : [record, ...letters];

    setLetters(updatedList);
    setDraft(record);
    saveLeaveLettersToFirestore(updatedList).catch(() => {});
    showToast(
      `Surat Permohonan Cuti ${record.namaKaryawan || 'Template Kosong'} tersimpan (Sisa cuti ${targetYear}: ${record.sisaCuti} Hari).`
    );
  };

  const handleApproveLetter = (item: EmployeeLeaveLetter) => {
    const itemYear = (item.tanggalMulai || item.tanggalSurat || new Date().toISOString().slice(0, 10)).slice(0, 4);
    const matched = hoWorkers.find(
      (w) => normalizePersonName(w.name) === normalizePersonName(item.namaKaryawan || '')
    );
    const reqDays =
      typeof item.jumlahHariCuti === 'number' && item.jumlahHariCuti > 0
        ? item.jumlahHariCuti
        : countWorkingDaysMonFri(item.tanggalMulai, item.tanggalSelesai);
    const summary = computeAnnualLeaveSummary({
      worker: matched,
      workerName: item.namaKaryawan,
      year: itemYear,
      quota: item.jatahCutiTahunan || DEFAULT_ANNUAL_LEAVE_QUOTA,
      requestDays: reqDays,
      leaveLetters: letters,
      attendanceRecords,
      excludeLetterId: item.id,
    });
    const nowIso = new Date().toISOString();
    const approverName = String(userProfile?.name || userProfile?.email || 'Admin').trim();
    const approved: EmployeeLeaveLetter = {
      ...item,
      status: 'Disetujui',
      jumlahHariCuti: reqDays,
      sisaCuti: String(summary.clampedRemaining),
      absenTanpaKeteranganDays: summary.absenTanpaKeteranganDays,
      absenTanpaKeteranganDates: summary.absenTanpaKeteranganDates,
      approvedAt: nowIso,
      approvedBy: approverName,
      rejectionReason: undefined,
      rejectedAt: undefined,
      updatedAt: nowIso,
    };
    const updatedList = letters.map((l) => (l.id === item.id ? approved : l));
    setLetters(updatedList);
    if (draft.id === item.id) setDraft(approved);
    saveLeaveLettersToFirestore(updatedList).catch(() => {});
    showToast(
      `Pengajuan cuti ${approved.namaKaryawan} (${reqDays} hari) disetujui. Sisa cuti ${itemYear}: ${approved.sisaCuti} Hari.`
    );
  };

  const handleConfirmRejectLetter = (item: EmployeeLeaveLetter) => {
    const nowIso = new Date().toISOString();
    const rejected: EmployeeLeaveLetter = {
      ...item,
      status: 'Ditolak',
      rejectedAt: nowIso,
      rejectionReason: rejectReasonDraft.trim() || undefined,
      updatedAt: nowIso,
    };
    const updatedList = letters.map((l) => (l.id === item.id ? rejected : l));
    setLetters(updatedList);
    if (draft.id === item.id) setDraft(rejected);
    setRejectingLetterId(null);
    setRejectReasonDraft('');
    saveLeaveLettersToFirestore(updatedList).catch(() => {});
    showToast(`Pengajuan cuti ${rejected.namaKaryawan} ditolak (tidak memotong cuti tahunan).`);
  };

  const handleCopyShareLink = () => {
    navigator.clipboard.writeText(shareLeaveUrl).catch(() => {});
    setIsLinkCopied(true);
    setTimeout(() => setIsLinkCopied(false), 2500);
  };

  const handleToggleSignerFlag = (
    key: 'showPemohonTtd' | 'showMengetahui1' | 'showMengetahui2' | 'showMenyetujui',
    checked: boolean
  ) => {
    setDraft((prev) => {
      const currentFlags = getSignerFlags(prev);
      const nextFlags = { ...currentFlags, [key]: checked };
      const count = [
        nextFlags.showPemohonTtd,
        nextFlags.showMengetahui1,
        nextFlags.showMengetahui2,
        nextFlags.showMenyetujui,
      ].filter(Boolean).length as 0 | 1 | 2 | 3 | 4;
      return {
        ...prev,
        ...nextFlags,
        signerCount: count,
      };
    });
  };


  const handleCreateNew = () => {
    setDraft(createFilledDraft(letters));
    setActiveTab('editor');
  };

  const handleDeleteLetter = (id: string) => {
    const remaining = letters.filter((l) => l.id !== id);
    setLetters(remaining);
    deleteLeaveLetterFromFirestore(id, remaining).catch(() => {});
    if (draft.id === id) {
      setDraft(createFilledDraft(remaining));
    }
    showToast('Surat cuti dihapus dari riwayat — sisa cuti karyawan otomatis diperbarui.');
  };

  const handleDuplicateLetter = (item: EmployeeLeaveLetter) => {
    const today = new Date().toISOString().slice(0, 10);
    const copy: EmployeeLeaveLetter = {
      ...item,
      id: `cuti_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      nomorSurat: item.isBlankTemplate
        ? item.nomorSurat
        : getNextLeaveLetterNumber(letters, today),
      tanggalSurat: today,
      autoCalculateSisaCuti: true,
      createdAt: new Date().toISOString(),
      updatedAt: undefined,
    };
    setDraft(copy);
    setActiveTab('editor');
    showToast('Salinan surat cuti siap diedit.');
  };

  const handlePrintCleanA4 = () => {
    const cleanup = () => {
      document.body.classList.remove('is-printing-leave-letter');
      window.removeEventListener('afterprint', cleanup);
    };
    document.body.classList.add('is-printing-leave-letter');
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
    }, 60);
    setTimeout(cleanup, 3000);
  };

  const handleDownloadPdf = async () => {
    setIsExportingPdf(true);
    try {
      await generateLeaveLetterPdf(draft);
      showToast('File PDF Surat Permohonan Cuti (A4) berhasil diunduh.');
    } catch (err: any) {
      showToast(`Gagal membuat PDF: ${err?.message || 'coba gunakan tombol Cetak Surat.'}`);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return letters.filter((l) => {
      if (historyFilter === 'manual') return false;
      if (historyFilter === 'pending' && l.status !== 'Menunggu Persetujuan') return false;
      if (historyFilter === 'approved' && l.status !== 'Disetujui' && l.status !== 'Selesai' && !(l.status === 'Diajukan' && l.source !== 'employee_link')) return false;
      if (historyFilter === 'rejected' && l.status !== 'Ditolak') return false;
      if (historyFilter === 'blank' && !l.isBlankTemplate) return false;
      if (!q) return true;
      return [l.nomorSurat, l.namaKaryawan, l.jabatanPemohon, l.divisi, l.alasanCuti, l.namaRekanPengganti]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [letters, searchQuery, historyFilter]);

  const manualLeaveData = useMemo(() => {
    return collectManualAttendanceLeaveData({
      year: manualYear,
      workers: hoWorkers,
      attendanceRecords,
      leaveLetters: letters,
      quota: DEFAULT_ANNUAL_LEAVE_QUOTA,
    });
  }, [manualYear, hoWorkers, attendanceRecords, letters]);

  const manualCutiYearCount = useMemo(
    () => manualLeaveData.entries.filter((e) => e.kind === 'cuti').length,
    [manualLeaveData.entries]
  );

  const manualAlfaYearCount = useMemo(
    () => manualLeaveData.entries.filter((e) => e.kind === 'alfa').length,
    [manualLeaveData.entries]
  );

  const filteredManualEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const normWorkerFilter = manualWorkerFilter ? normalizePersonName(manualWorkerFilter) : '';
    return manualLeaveData.entries.filter((entry) => {
      if (manualKindFilter === 'cuti' && entry.kind !== 'cuti') return false;
      if (manualMonthFilter !== 'all' && entry.month !== manualMonthFilter) return false;
      if (normWorkerFilter && normalizePersonName(entry.workerName) !== normWorkerFilter) return false;
      if (!q) return true;
      return [entry.workerName, entry.role, entry.division, entry.reason, entry.rawStatus, entry.date, formatDateDdMmYyyy(entry.date)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [manualLeaveData.entries, searchQuery, manualKindFilter, manualMonthFilter, manualWorkerFilter]);

  const filteredEmployeeRecaps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return manualLeaveData.employeeRecaps.filter((recap) => {
      if (!q) return true;
      return [recap.workerName, recap.role, recap.division]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [manualLeaveData.employeeRecaps, searchQuery]);

  const manualEntriesByMonth = useMemo(() => {
    const map = new Map<number, ManualAttendanceLeaveEntry[]>();
    filteredManualEntries.forEach((entry) => {
      const arr = map.get(entry.month) || [];
      arr.push(entry);
      map.set(entry.month, arr);
    });
    return Array.from(map.entries()).sort((a, b) => b[0] - a[0]);
  }, [filteredManualEntries]);

  const manualSummaryStats = useMemo(() => {
    const scopeEntries = manualLeaveData.entries.filter((entry) =>
      manualMonthFilter === 'all' ? true : entry.month === manualMonthFilter
    );
    const cutiEntries = scopeEntries.filter((e) => e.kind === 'cuti');
    const alfaEntries = scopeEntries.filter((e) => e.kind === 'alfa');
    const uniqueCutiWorkers = new Set(cutiEntries.map((e) => normalizePersonName(e.workerName))).size;
    const withLetterCount = cutiEntries.filter((e) => e.hasFormalLetter).length;
    return {
      cutiDays: cutiEntries.length,
      alfaDays: alfaEntries.length,
      uniqueCutiWorkers,
      withLetterCount,
    };
  }, [manualLeaveData.entries, manualMonthFilter]);

  const handleCreateLetterFromManualEntry = (entry: ManualAttendanceLeaveEntry) => {
    const matched = hoWorkers.find(
      (w) => normalizePersonName(w.name) === normalizePersonName(entry.workerName)
    );
    const roleVal =
      (matched?.role && matched.role !== 'Karyawan' ? matched.role : entry.role) || '';
    const divVal = matched?.division || entry.division || roleVal;
    const base = createFilledDraft(letters);
    setDraft({
      ...base,
      nomorSurat: getNextLeaveLetterNumber(letters, entry.date),
      tanggalSurat: entry.date,
      namaKaryawan: matched?.name || entry.workerName,
      jabatanPemohon: roleVal,
      divisi: divVal,
      tanggalMulai: entry.date,
      tanggalSelesai: entry.date,
      jumlahHariCuti: 1,
      alasanCuti: entry.reason || 'Cuti (sinkron dari absen harian manual)',
      autoCalculateSisaCuti: true,
    });
    setActiveTab('editor');
    showToast(
      `Formulir cuti disiapkan untuk ${entry.workerName} tanggal ${formatDateDdMmYyyy(entry.date)}.`
    );
  };

  const formatDayShortId = (ymd: string): string => {
    try {
      const dt = new Date(`${ymd}T00:00:00`);
      if (isNaN(dt.getTime())) return '';
      return new Intl.DateTimeFormat('id-ID', { weekday: 'short' }).format(dt);
    } catch {
      return '';
    }
  };


  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBackToList}
            className="mt-0.5 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold transition-colors"
          >
            <ArrowLeft size={15} />
            Kembali
          </button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-amber-100 text-amber-800">
                <CalendarCheck size={17} />
              </span>
              <h2 className="text-lg sm:text-xl font-bold text-stone-900">
                Format Cuti Karyawan (NMSA)
              </h2>
            </div>
            <p className="text-xs text-stone-500 mt-1">
              Surat Permohonan Cuti Karyawan Perusahaan HO — otomatis isi jabatan &amp; hitung sisa jatah cuti tahunan ({DEFAULT_ANNUAL_LEAVE_QUOTA} hari/tahun).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-stone-100 p-1 border border-stone-200">
            <button
              type="button"
              onClick={() => setActiveTab('editor')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'editor'
                  ? 'bg-white text-stone-900 shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <FileText size={14} />
              Formulir & Pratinjau
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === 'history'
                  ? 'bg-white text-stone-900 shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <History size={14} />
              Riwayat ({letters.length + manualCutiYearCount})
              {pendingApprovalCount > 0 && (
                <span className="ml-0.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                  {pendingApprovalCount}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowShareModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            <Share2 size={14} />
            Bagikan Link Cuti
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={isExportingPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
          >
            <Download size={14} />
            {isExportingPdf ? 'Memproses...' : 'Unduh PDF (A4)'}
          </button>

          <button
            type="button"
            onClick={handlePrintCleanA4}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            <Printer size={14} />
            Cetak Surat
          </button>
        </div>
      </div>

      {/* Banner Notice Pending Employee Requests */}
      {pendingApprovalCount > 0 && activeTab === 'editor' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
          <span className="flex items-center gap-2">
            <Clock size={15} className="shrink-0 text-amber-600" />
            <span>
              Ada <strong>{pendingApprovalCount} pengajuan cuti dari karyawan</strong> yang menunggu persetujuan admin sebelum memotong jatah cuti tahunan.
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setHistoryFilter('pending');
              setActiveTab('history');
            }}
            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold transition-colors"
          >
            Tinjau Sekarang
          </button>
        </div>
      )}


      {/* Status Notification */}
      {statusMessage && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
          <span className="flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage('')}
            className="text-emerald-700 hover:text-emerald-900 font-bold"
          >
            ×
          </button>
        </div>
      )}

      {/* TAB 1: EDITOR & LIVE A4 PREVIEW */}
      {activeTab === 'editor' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left Form Panel */}
          <div className="xl:col-span-5 bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
            {/* Mode Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-100">
              <div className="inline-flex rounded-xl bg-stone-100 p-1 border border-stone-200">
                <button
                  type="button"
                  onClick={() => handleSwitchMode(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    !draft.isBlankTemplate
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Isi Data Karyawan
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode(true)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    draft.isBlankTemplate
                      ? 'bg-stone-900 text-white shadow-sm'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Template Kosong (PDF)
                </button>
              </div>

              <button
                type="button"
                onClick={handleCreateNew}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold"
              >
                <Plus size={13} />
                Buat Baru
              </button>
            </div>

            {/* Nomor & Tanggal Surat */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wide text-stone-600 mb-1">
                  Nomor Surat
                </label>
                <input
                  type="text"
                  value={draft.nomorSurat}
                  onChange={(e) => setDraft({ ...draft, nomorSurat: e.target.value })}
                  placeholder="001/SP-CUTI/HRD/XII/2026"
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs font-medium text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wide text-stone-600 mb-1">
                  Tanggal Surat (Jakarta)
                </label>
                <input
                  type="date"
                  value={draft.tanggalSurat}
                  onChange={(e) => setDraft({ ...draft, tanggalSurat: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs font-medium text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>
            </div>

            {/* Data Pemohon (Karyawan Perusahaan HO) */}
            <div className="rounded-xl bg-stone-50/80 border border-stone-200/80 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <User size={14} className="text-amber-700" />
                  Karyawan Perusahaan HO (Pemohon)
                </span>
                <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                  {hoWorkers.length} Karyawan HO
                </span>
              </div>

              {/* Quick dropdown pilih langsung dari Daftar Karyawan Perusahaan HO */}
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Pilih Cepat Karyawan Perusahaan HO (Otomatis Isi Jabatan &amp; Divisi)
                </label>
                <select
                  value={
                    hoWorkers.find(
                      (w) => w.name.toLowerCase().trim() === (draft.namaKaryawan || '').toLowerCase().trim()
                    )?.name || ''
                  }
                  onChange={(e) => {
                    if (e.target.value) {
                      handleWorkerPick(e.target.value, 'pemohon');
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs font-semibold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                >
                  <option value="">-- Pilih Karyawan Perusahaan HO --</option>
                  {hoWorkers.map((w) => (
                    <option key={w.id} value={w.name}>
                      {w.name} — {w.role || 'Staff HO'}
                      {w.division ? ` (${w.division})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Nama Karyawan
                  </label>
                  <input
                    type="text"
                    list="leave-workers-datalist"
                    value={draft.namaKaryawan}
                    onChange={(e) => handleWorkerPick(e.target.value, 'pemohon')}
                    placeholder="Ketik atau pilih..."
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Jabatan (Tanda Tangan)
                  </label>
                  <input
                    type="text"
                    value={draft.jabatanPemohon || ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        isBlankTemplate: false,
                        jabatanPemohon: e.target.value,
                      })
                    }
                    placeholder="Staff Keuangan / ..."
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Divisi / Bagian
                  </label>
                  <input
                    type="text"
                    value={draft.divisi}
                    onChange={(e) =>
                      setDraft({ ...draft, isBlankTemplate: false, divisi: e.target.value })
                    }
                    placeholder="Keuangan / Operasional"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Detail Cuti & Perhitungan Sisa Cuti Otomatis */}
            <div className="rounded-xl bg-amber-50/50 border border-amber-200/70 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <Calendar size={14} className="text-amber-700" />
                  Detail &amp; Perhitungan Cuti ({targetYear})
                </span>
                {!draft.isBlankTemplate && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[11px] font-bold">
                    {annualLeaveStats.requestDays} Hari Kerja
                    {calendarDays && calendarDays !== annualLeaveStats.requestDays
                      ? ` (${calendarDays} Hari Kalender)`
                      : ''}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Tanggal Mulai Cuti
                  </label>
                  <input
                    type="date"
                    value={draft.tanggalMulai}
                    onChange={(e) => handleDateRangeChange('tanggalMulai', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Tanggal Selesai Cuti
                  </label>
                  <input
                    type="date"
                    value={draft.tanggalSelesai}
                    onChange={(e) => handleDateRangeChange('tanggalSelesai', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Kartu Rekap Jatah Cuti Otomatis (Tersinkronisasi dengan Absensi Harian) */}
              {!draft.isBlankTemplate && (
                <div className="rounded-xl bg-white border border-amber-200 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-stone-700 flex items-center gap-1.5">
                      <Briefcase size={13} className="text-amber-700" />
                      Rekap Cuti &amp; Absen Tahun {targetYear}
                    </span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => refreshAttendanceSync(true)}
                        disabled={isSyncingAttendance}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-stone-600 hover:text-amber-700 transition-colors"
                        title="Sinkronkan ulang data Absensi Harian"
                      >
                        <RefreshCw size={11} className={isSyncingAttendance ? 'animate-spin' : ''} />
                        Sinkron Absen
                      </button>
                      <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-stone-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.autoCalculateSisaCuti !== false}
                          onChange={(e) =>
                            setDraft({ ...draft, autoCalculateSisaCuti: e.target.checked })
                          }
                          className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                        />
                        Otomatis
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-center">
                    <div className="bg-stone-50 border border-stone-200 rounded-lg p-2">
                      <div className="text-[10px] text-stone-500 font-semibold">Jatah/Thn</div>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={draft.jatahCutiTahunan ?? DEFAULT_ANNUAL_LEAVE_QUOTA}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            jatahCutiTahunan: Math.max(1, parseInt(e.target.value || '12', 10)),
                          })
                        }
                        className="w-full text-center font-bold text-xs text-stone-900 bg-transparent focus:outline-none mt-0.5"
                      />
                    </div>
                    <div className="bg-stone-50 border border-stone-200 rounded-lg p-2">
                      <div className="text-[10px] text-stone-500 font-semibold">Cuti Sah</div>
                      <div className="font-bold text-xs text-stone-900 mt-0.5">
                        {annualLeaveStats.usedLeaveDays} Hari
                      </div>
                      {annualLeaveStats.usedLettersCount > 0 && (
                        <div className="text-[9px] text-stone-400">
                          ({annualLeaveStats.usedLettersCount} surat)
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAbsentDatesDetail((v) => !v)}
                      className={`border rounded-lg p-2 text-center transition-colors ${
                        annualLeaveStats.absenTanpaKeteranganDays + annualLeaveStats.manualCutiAbsenDays > 0
                          ? 'bg-rose-50 border-rose-200 hover:border-rose-300 cursor-pointer'
                          : 'bg-stone-50 border-stone-200'
                      }`}
                      title="Klik untuk melihat rincian tanggal Cuti & Alfa dari Absensi Harian"
                    >
                      <div className="text-[10px] text-rose-700 font-semibold">Cuti &amp; Alfa</div>
                      <div className="font-bold text-xs text-rose-800 mt-0.5">
                        {annualLeaveStats.absenTanpaKeteranganDays + annualLeaveStats.manualCutiAbsenDays} Hari
                      </div>
                      {(annualLeaveStats.absenTanpaKeteranganDays > 0 ||
                        annualLeaveStats.manualCutiAbsenDays > 0) && (
                        <div className="text-[9px] text-rose-600">
                          {[
                            annualLeaveStats.manualCutiAbsenDays > 0
                              ? `${annualLeaveStats.manualCutiAbsenDays} cuti`
                              : '',
                            annualLeaveStats.absenTanpaKeteranganDays > 0
                              ? `${annualLeaveStats.absenTanpaKeteranganDays} alfa`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </div>
                      )}
                    </button>
                    <div className="bg-amber-50 border border-amber-200 rounded-lg p-2">
                      <div className="text-[10px] text-amber-800 font-semibold">Pengajuan</div>
                      <input
                        type="number"
                        min={0}
                        max={365}
                        value={annualLeaveStats.requestDays}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            jumlahHariCuti: Math.max(0, parseInt(e.target.value || '0', 10)),
                          })
                        }
                        className="w-full text-center font-bold text-xs text-amber-900 bg-transparent focus:outline-none mt-0.5"
                        title="Dihitung otomatis (Senin-Jumat), dapat disesuaikan jika perlu"
                      />
                    </div>
                    <div
                      className={`col-span-2 sm:col-span-1 border rounded-lg p-2 ${
                        annualLeaveStats.rawRemaining < 0
                          ? 'bg-rose-50 border-rose-300'
                          : 'bg-emerald-50 border-emerald-200'
                      }`}
                    >
                      <div
                        className={`text-[10px] font-semibold ${
                          annualLeaveStats.rawRemaining < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        Sisa Cuti
                      </div>
                      <div
                        className={`font-extrabold text-xs mt-0.5 ${
                          annualLeaveStats.rawRemaining < 0 ? 'text-rose-800' : 'text-emerald-800'
                        }`}
                      >
                        {annualLeaveStats.rawRemaining} Hari
                      </div>
                    </div>
                  </div>

                  {showAbsentDatesDetail &&
                    (annualLeaveStats.absenTanpaKeteranganDays > 0 ||
                      annualLeaveStats.manualCutiAbsenDays > 0) && (
                      <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-2.5 text-[11px] space-y-1.5">
                        {annualLeaveStats.absenTanpaKeteranganDays > 0 && (
                          <div>
                            <span className="font-bold text-rose-800">
                              Ditandai Alfa di Absensi Harian ({annualLeaveStats.absenTanpaKeteranganDays} hari):
                            </span>{' '}
                            <span className="text-rose-700">
                              {annualLeaveStats.absenTanpaKeteranganDates
                                .map((d) => formatDateDdMmYyyy(d))
                                .join(', ')}
                            </span>
                          </div>
                        )}
                        {annualLeaveStats.manualCutiAbsenDays > 0 && (
                          <div>
                            <span className="font-bold text-violet-800">
                              Ditandai Cuti di Absensi Harian ({annualLeaveStats.manualCutiAbsenDays} hari):
                            </span>{' '}
                            <span className="text-violet-700">
                              {annualLeaveStats.manualCutiAbsenDates
                                .map((d) => formatDateDdMmYyyy(d))
                                .join(', ')}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                  {annualLeaveStats.pendingLettersCount > 0 && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      Terdapat <strong>{annualLeaveStats.pendingLettersCount} pengajuan</strong> karyawan ini yang masih menunggu persetujuan (belum memotong sisa cuti).
                    </div>
                  )}

                  {annualLeaveStats.unfilledDays > 0 && (
                    <div className="text-[11px] text-stone-600 bg-stone-50 border border-stone-200 rounded-lg px-2.5 py-1.5">
                      Catatan: Ada <strong>{annualLeaveStats.unfilledDays} hari kerja</strong> bertanda <strong>-</strong> / kosong di Absensi Harian (tidak dihitung dan tidak memotong jatah cuti).
                    </div>
                  )}

                  {annualLeaveStats.rawRemaining < 0 && (
                    <div className="flex items-center gap-1.5 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 font-medium">
                      <AlertTriangle size={13} className="shrink-0" />
                      <span>
                        Pengajuan melebihi sisa cuti tahun {targetYear} sebanyak{' '}
                        {Math.abs(annualLeaveStats.rawRemaining)} hari (pada surat tercatat 0 Hari).
                      </span>
                    </div>
                  )}
                </div>
              )}


              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Teks Periode Cuti Khusus (Opsional)
                </label>
                <input
                  type="text"
                  value={draft.periodeCutiCustom || ''}
                  onChange={(e) => setDraft({ ...draft, periodeCutiCustom: e.target.value })}
                  placeholder="Kosongkan untuk otomatis format dd/mm/yyyy – dd/mm/yyyy"
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Alasan Cuti
                  </label>
                  <input
                    type="text"
                    value={draft.alasanCuti}
                    onChange={(e) =>
                      setDraft({ ...draft, isBlankTemplate: false, alasanCuti: e.target.value })
                    }
                    placeholder="Misal: Keperluan keluarga / Cuti Tahunan"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Sisa Cuti Tercetak (Hari)
                  </label>
                  <input
                    type="text"
                    value={draft.sisaCuti}
                    disabled={!draft.isBlankTemplate && draft.autoCalculateSisaCuti !== false}
                    onChange={(e) => setDraft({ ...draft, sisaCuti: e.target.value })}
                    placeholder="12"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white disabled:bg-stone-100 disabled:text-stone-700 font-bold text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Pelimpahan Pekerjaan */}
            <div className="rounded-xl bg-stone-50/80 border border-stone-200/80 p-3.5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                <Users size={14} className="text-amber-700" />
                Pelimpahan Pekerjaan & Tanggung Jawab
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Nama Rekan Pengganti (HO)
                  </label>
                  <input
                    type="text"
                    list="leave-workers-datalist"
                    value={draft.namaRekanPengganti}
                    onChange={(e) => handleWorkerPick(e.target.value, 'pengganti')}
                    placeholder="Nama rekan pengganti..."
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Divisi / Jabatan Rekan Pengganti
                  </label>
                  <input
                    type="text"
                    value={draft.divisiPengganti}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        isBlankTemplate: false,
                        divisiPengganti: e.target.value,
                      })
                    }
                    placeholder="Otomatis dari data karyawan..."
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Opsi Kop Surat & Penandatangan Fleksibel (0 / 1 / 2 / 3 / 4) */}
            <div className="border border-stone-200 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowSignersEditor((v) => !v)}
                className="w-full flex items-center justify-between px-3.5 py-2.5 bg-stone-50 hover:bg-stone-100 text-xs font-bold text-stone-700"
              >
                <span>
                  Pengaturan Kop Surat &amp; Penandatangan (
                  {activeSignerCount === 0 ? 'Tanpa TTD' : `${activeSignerCount} Penandatangan`})
                </span>
                {showSignersEditor ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {showSignersEditor && (
                <div className="p-3.5 space-y-3.5 bg-white border-t border-stone-200 text-xs">
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-stone-700">
                      <input
                        type="checkbox"
                        checked={draft.showKopSurat !== false}
                        onChange={(e) => setDraft({ ...draft, showKopSurat: e.target.checked })}
                        className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                      />
                      Tampilkan Kop Surat Resmi PT. NMSA
                    </label>
                    {activeSignerFlags.showPemohonTtd && (
                      <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-stone-700">
                        <input
                          type="checkbox"
                          checked={draft.tampilkanNamaPemohonDiTtd !== false}
                          onChange={(e) =>
                            setDraft({ ...draft, tampilkanNamaPemohonDiTtd: e.target.checked })
                          }
                          className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                        />
                        Cetak Nama &amp; Jabatan Pemohon di TTD
                      </label>
                    )}
                  </div>

                  {/* Quick Selector: 0, 1, 2, 3, or 4 Penandatangan */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-stone-600">
                      Jumlah Kolom Tanda Tangan
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {([0, 1, 2, 3, 4] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          onClick={() => setDraft((prev) => applySignerCountPreset(prev, cnt))}
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-colors ${
                            activeSignerCount === cnt
                              ? 'bg-amber-600 border-amber-600 text-white shadow-sm'
                              : 'bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100'
                          }`}
                        >
                          {cnt === 0 ? 'Hilangkan' : `${cnt} Org`}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Per-Signer Toggles & Inputs */}
                  <div className="space-y-2.5 pt-1 border-t border-stone-100">
                    <div className="text-[11px] font-semibold text-stone-500">
                      Atur masing-masing penandatangan:
                    </div>

                    {/* Pemohon */}
                    <div className="rounded-lg border border-stone-200 p-2.5 bg-stone-50/50 space-y-2">
                      <label className="inline-flex items-center gap-2 font-bold text-stone-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={activeSignerFlags.showPemohonTtd}
                          onChange={(e) => handleToggleSignerFlag('showPemohonTtd', e.target.checked)}
                          className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                        />
                        Slot 1: Pemohon (Otomatis dari Nama Karyawan)
                      </label>
                      {activeSignerFlags.showPemohonTtd && (
                        <input
                          type="text"
                          value={draft.labelPemohon || 'Pemohon'}
                          onChange={(e) => setDraft({ ...draft, labelPemohon: e.target.value })}
                          placeholder="Label kolom (misal: Pemohon)"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                        />
                      )}
                    </div>

                    {/* Mengetahui 1 */}
                    <div className="rounded-lg border border-stone-200 p-2.5 bg-stone-50/50 space-y-2">
                      <label className="inline-flex items-center gap-2 font-bold text-stone-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={activeSignerFlags.showMengetahui1}
                          onChange={(e) => handleToggleSignerFlag('showMengetahui1', e.target.checked)}
                          className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                        />
                        Slot 2: Mengetahui 1
                      </label>
                      {activeSignerFlags.showMengetahui1 && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={draft.mengetahui1Label || 'Mengetahui'}
                            onChange={(e) => setDraft({ ...draft, mengetahui1Label: e.target.value })}
                            placeholder="Label"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={draft.mengetahui1Nama || ''}
                            onChange={(e) => setDraft({ ...draft, mengetahui1Nama: e.target.value })}
                            placeholder="Nama"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={draft.mengetahui1Jabatan || ''}
                            onChange={(e) =>
                              setDraft({ ...draft, mengetahui1Jabatan: e.target.value })
                            }
                            placeholder="Jabatan"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                        </div>
                      )}
                    </div>

                    {/* Mengetahui 2 */}
                    <div className="rounded-lg border border-stone-200 p-2.5 bg-stone-50/50 space-y-2">
                      <label className="inline-flex items-center gap-2 font-bold text-stone-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={activeSignerFlags.showMengetahui2}
                          onChange={(e) => handleToggleSignerFlag('showMengetahui2', e.target.checked)}
                          className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                        />
                        Slot 3: Mengetahui 2
                      </label>
                      {activeSignerFlags.showMengetahui2 && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={draft.mengetahui2Label || 'Mengetahui'}
                            onChange={(e) => setDraft({ ...draft, mengetahui2Label: e.target.value })}
                            placeholder="Label"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={draft.mengetahui2Nama || ''}
                            onChange={(e) => setDraft({ ...draft, mengetahui2Nama: e.target.value })}
                            placeholder="Nama"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={draft.mengetahui2Jabatan || ''}
                            onChange={(e) =>
                              setDraft({ ...draft, mengetahui2Jabatan: e.target.value })
                            }
                            placeholder="Jabatan"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                        </div>
                      )}
                    </div>

                    {/* Menyetujui */}
                    <div className="rounded-lg border border-stone-200 p-2.5 bg-stone-50/50 space-y-2">
                      <label className="inline-flex items-center gap-2 font-bold text-stone-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={activeSignerFlags.showMenyetujui}
                          onChange={(e) => handleToggleSignerFlag('showMenyetujui', e.target.checked)}
                          className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                        />
                        Slot 4: Menyetujui
                      </label>
                      {activeSignerFlags.showMenyetujui && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={draft.menyetujuiLabel || 'Menyetujui'}
                            onChange={(e) => setDraft({ ...draft, menyetujuiLabel: e.target.value })}
                            placeholder="Label"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={draft.menyetujuiNama || ''}
                            onChange={(e) => setDraft({ ...draft, menyetujuiNama: e.target.value })}
                            placeholder="Nama"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                          <input
                            type="text"
                            value={draft.menyetujuiJabatan || ''}
                            onChange={(e) => setDraft({ ...draft, menyetujuiJabatan: e.target.value })}
                            placeholder="Jabatan"
                            className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>


            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                type="button"
                onClick={handleSaveLetter}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors"
              >
                <Save size={14} />
                Simpan ke Riwayat
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold transition-colors"
              >
                <RotateCcw size={14} />
                Reset Blanko PDF
              </button>
            </div>
          </div>

          {/* Right Live A4 Preview */}
          <div className="xl:col-span-7 bg-stone-100 border border-stone-200 rounded-2xl p-4 shadow-inner">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2 text-xs font-bold text-stone-700">
                <Sparkles size={14} className="text-amber-600" />
                Pratinjau Kertas A4 (
                {activeSignerCount === 0
                  ? 'Tanpa Tanda Tangan'
                  : `${activeSignerCount} Penandatangan`}
                )

              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
                  className="p-1.5 rounded-lg bg-white border border-stone-200 hover:bg-stone-50 text-stone-700"
                  title="Perkecil"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="px-2 py-1 rounded-lg bg-white border border-stone-200 text-[11px] font-bold text-stone-700 min-w-[52px] text-center">
                  {Math.round(zoomLevel * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(1.1, Number((z + 0.1).toFixed(2))))}
                  className="p-1.5 rounded-lg bg-white border border-stone-200 hover:bg-stone-50 text-stone-700"
                  title="Perbesar"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            </div>

            <div className="overflow-auto pb-4 flex justify-center">
              <div
                style={{
                  transform: `scale(${zoomLevel})`,
                  transformOrigin: 'top center',
                  marginBottom: `${(zoomLevel - 1) * 297}mm`,
                }}
              >
                <LeaveLetterDocument letter={draft} id="leave-letter-preview-sheet" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: RIWAYAT & PERSETUJUAN SURAT CUTI */}
      {activeTab === 'history' && (
        <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama karyawan, jabatan, nomor surat, divisi, atau alasan..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => refreshAttendanceSync(true)}
                disabled={isSyncingAttendance}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 text-violet-800 text-xs font-semibold transition-colors disabled:opacity-60"
                title="Tarik ulang data Cuti & Alfa terbaru dari Absensi Harian"
              >
                <RefreshCw size={13} className={isSyncingAttendance ? 'animate-spin' : ''} />
                Sinkron Absen
              </button>
              <button
                type="button"
                onClick={() => refreshLeaveRequests(true)}
                disabled={isCheckingNewRequests}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold"
              >
                <RefreshCw size={13} className={isCheckingNewRequests ? 'animate-spin' : ''} />
                Cek Pengajuan Baru
              </button>
              <button
                type="button"
                onClick={handleCreateNew}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm"
              >
                <Plus size={14} />
                Buat Surat Cuti Baru
              </button>
            </div>
          </div>

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `Semua (${letters.length + manualCutiYearCount})` },
                { id: 'manual', label: `Dari Absen Manual (${manualCutiYearCount})` },
                { id: 'pending', label: `Menunggu Persetujuan (${pendingApprovalCount})` },
                { id: 'approved', label: 'Disetujui' },
                { id: 'rejected', label: 'Ditolak' },
                { id: 'blank', label: 'Template Kosong' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHistoryFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  historyFilter === tab.id
                    ? tab.id === 'pending'
                      ? 'bg-amber-600 border-amber-600 text-white'
                      : tab.id === 'manual'
                      ? 'bg-violet-700 border-violet-700 text-white'
                      : 'bg-stone-900 border-stone-900 text-white'
                    : tab.id === 'pending' && pendingApprovalCount > 0
                    ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                    : tab.id === 'manual' && manualCutiYearCount > 0
                    ? 'bg-violet-50 border-violet-200 text-violet-800 hover:bg-violet-100'
                    : 'bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Surat Cuti Formal Section (tampil pada semua filter kecuali 'manual') */}
          {historyFilter !== 'manual' &&
            (filteredHistory.length === 0 && historyFilter !== 'all' ? (
              <div className="py-12 text-center border border-dashed border-stone-200 rounded-2xl bg-stone-50/50 space-y-2.5">
                <CalendarCheck size={32} className="mx-auto text-stone-300" />
                <div>
                  <p className="text-sm font-semibold text-stone-700">
                    Tidak ada surat cuti pada filter ini
                  </p>
                  <p className="text-xs text-stone-500 mt-1">
                    Pengajuan mandiri dari karyawan akan otomatis muncul di filter Menunggu Persetujuan.
                  </p>
                </div>
                {(letters.length > 0 || manualCutiYearCount > 0) && (
                  <button
                    type="button"
                    onClick={() => setHistoryFilter('all')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition-colors"
                  >
                    Lihat Semua ({letters.length + manualCutiYearCount})
                  </button>
                )}
              </div>
            ) : filteredHistory.length > 0 ? (
              <div className="space-y-3">
                {historyFilter === 'all' && (
                  <div className="flex items-center gap-2 text-xs font-bold text-stone-700">
                    <FileText size={14} className="text-amber-700" />
                    <span>Surat Permohonan Cuti ({filteredHistory.length})</span>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {filteredHistory.map((item) => {
                const startDisp = formatDateDdMmYyyy(item.tanggalMulai);
                const endDisp = formatDateDdMmYyyy(item.tanggalSelesai);
                const periodeText = item.isBlankTemplate
                  ? 'Template Kosong (PDF)'
                  : item.periodeCutiCustom?.trim() ||
                    (startDisp && endDisp ? `${startDisp} – ${endDisp}` : startDisp || '-');
                const daysUsed =
                  typeof item.jumlahHariCuti === 'number' && item.jumlahHariCuti > 0
                    ? item.jumlahHariCuti
                    : countWorkingDaysMonFri(item.tanggalMulai, item.tanggalSelesai);
                const isPending = item.status === 'Menunggu Persetujuan';
                const isRejected = item.status === 'Ditolak';
                const isApproved = item.status === 'Disetujui' || item.status === 'Selesai';
                const statusBadge = isPending
                  ? { label: 'Menunggu Persetujuan', cls: 'bg-amber-100 text-amber-900 border-amber-300' }
                  : isRejected
                  ? { label: 'Ditolak', cls: 'bg-rose-100 text-rose-800 border-rose-200' }
                  : isApproved
                  ? { label: 'Disetujui', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' }
                  : item.isBlankTemplate
                  ? { label: 'Template', cls: 'bg-stone-100 text-stone-700 border-stone-200' }
                  : { label: item.status || 'Diajukan', cls: 'bg-blue-50 text-blue-800 border-blue-200' };

                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-4 bg-white transition-colors flex flex-col justify-between gap-3 ${
                      isPending
                        ? 'border-amber-300 ring-1 ring-amber-200/60'
                        : 'border-stone-200 hover:border-amber-300'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                          {item.nomorSurat}
                        </span>
                        <span className="text-[11px] text-stone-400">
                          {formatDateDdMmYyyy(item.tanggalSurat) || '-'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                        {item.source === 'employee_link' && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-stone-100 text-stone-700 border border-stone-200">
                            Via Link Karyawan
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-bold text-stone-900">
                        {item.namaKaryawan || 'Template Kosong (Blanko Cuti)'}
                      </h3>
                      {(item.jabatanPemohon || item.divisi) && (
                        <p className="text-xs text-stone-600">
                          Jabatan / Divisi:{' '}
                          <span className="font-medium">
                            {[item.jabatanPemohon, item.divisi].filter(Boolean).join(' • ')}
                          </span>
                        </p>
                      )}
                      <p className="text-xs text-stone-600">
                        Periode: <span className="font-medium">{periodeText}</span>
                        {!item.isBlankTemplate && daysUsed > 0 && (
                          <span className="ml-1.5 text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                            {daysUsed} Hari
                          </span>
                        )}
                      </p>
                      {!item.isBlankTemplate && !isPending && !isRejected && (
                        <p className="text-xs text-emerald-700 font-semibold">
                          Sisa Cuti Tercatat: {item.sisaCuti || '0'} Hari
                        </p>
                      )}
                      {isPending && !item.isBlankTemplate && (
                        <p className="text-[11px] text-amber-800 font-medium">
                          Belum memotong cuti tahunan sebelum disetujui admin.
                        </p>
                      )}
                      {isRejected && item.rejectionReason && (
                        <p className="text-[11px] text-rose-700 italic">
                          Alasan tolak: {item.rejectionReason}
                        </p>
                      )}
                      {!item.isBlankTemplate && item.alasanCuti && (
                        <p className="text-xs text-stone-500 line-clamp-2">
                          Alasan: {item.alasanCuti}
                        </p>
                      )}
                    </div>

                    {/* Inline Approval / Reject Controls */}
                    {isPending && (
                      <div className="pt-2 border-t border-amber-100 space-y-2">
                        {rejectingLetterId === item.id ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={rejectReasonDraft}
                              onChange={(e) => setRejectReasonDraft(e.target.value)}
                              placeholder="Alasan penolakan (opsional)..."
                              className="w-full px-2.5 py-1.5 rounded-lg border border-rose-200 text-xs focus:outline-none focus:border-rose-400"
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleConfirmRejectLetter(item)}
                                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold"
                              >
                                Konfirmasi Tolak
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingLetterId(null);
                                  setRejectReasonDraft('');
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-700 text-[11px] font-semibold"
                              >
                                Batal
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleApproveLetter(item)}
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                            >
                              <Check size={13} />
                              Setujui &amp; Potong Cuti
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingLetterId(item.id);
                                setRejectReasonDraft('');
                              }}
                              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold"
                            >
                              <XCircle size={13} />
                              Tolak
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-stone-100">
                      <button
                        type="button"
                        onClick={() => {
                          setDraft(item);
                          setActiveTab('editor');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-800 text-[11px] font-semibold"
                      >
                        <Edit size={12} />
                        Buka / Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => generateLeaveLetterPdf(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-semibold"
                      >
                        <Download size={12} />
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateLetter(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-stone-50 hover:bg-stone-100 text-stone-700 text-[11px] font-semibold"
                      >
                        <Copy size={12} />
                        Salin
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLetter(item.id)}
                        className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold"
                        title="Hapus surat cuti"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
                </div>
              </div>
            ) : null)}

          {/* Rekap & Daftar Cuti dari Absen Harian Manual (Per Bulan s/d 1 Tahun) */}
          {(historyFilter === 'all' || historyFilter === 'manual') && (
            <div
              className={`space-y-4 ${
                historyFilter === 'all' && filteredHistory.length > 0
                  ? 'pt-4 border-t border-stone-200'
                  : ''
              }`}
            >
              {/* Header Bar + Controls */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl bg-violet-50/60 border border-violet-200/80 p-3.5">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-violet-100 text-violet-800">
                      <Calendar size={15} />
                    </span>
                    <h3 className="text-sm font-bold text-stone-900">
                      Daftar Cuti dari Absen Harian Manual ({manualYear})
                    </h3>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-violet-100 text-violet-800 border border-violet-200">
                      Tersambung Otomatis
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-600 pl-9">
                    Rekap per bulan hingga 1 tahun untuk seluruh karyawan yang ditandai <strong>Cuti</strong> langsung di Absensi Harian (tanda <strong>-</strong> tidak dihitung).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-9 lg:pl-0">
                  <select
                    value={manualYear}
                    onChange={(e) => {
                      setManualYear(e.target.value);
                      setManualMonthFilter('all');
                      setManualWorkerFilter('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-bold text-stone-800 focus:outline-none focus:ring-2 focus:ring-violet-400/30"
                    title="Pilih tahun rekap absen"
                  >
                    {manualLeaveData.availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        Tahun {yr}
                      </option>
                    ))}
                  </select>

                  <select
                    value={manualMonthFilter === 'all' ? 'all' : String(manualMonthFilter)}
                    onChange={(e) =>
                      setManualMonthFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-800 focus:outline-none focus:ring-2 focus:ring-violet-400/30"
                    title="Filter per bulan atau 1 tahun penuh"
                  >
                    <option value="all">Semua Bulan (1 Tahun)</option>
                    {INDONESIAN_MONTH_NAMES.map((mName, idx) => (
                      <option key={mName} value={String(idx + 1)}>
                        {mName} {manualYear}
                      </option>
                    ))}
                  </select>

                  <div className="inline-flex rounded-lg bg-white p-0.5 border border-stone-200">
                    <button
                      type="button"
                      onClick={() => setManualKindFilter('cuti')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                        manualKindFilter === 'cuti'
                          ? 'bg-violet-700 text-white'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      Hanya Cuti ({manualCutiYearCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualKindFilter('all')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                        manualKindFilter === 'all'
                          ? 'bg-stone-900 text-white'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      Cuti &amp; Alfa ({manualCutiYearCount + manualAlfaYearCount})
                    </button>
                  </div>
                </div>
              </div>

              {/* Compact Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-violet-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-violet-700">
                    Cuti Absen Manual
                  </div>
                  <div className="text-lg font-extrabold text-violet-900 mt-0.5">
                    {manualSummaryStats.cutiDays} Hari
                  </div>
                  <div className="text-[10px] text-stone-500">
                    {manualMonthFilter === 'all'
                      ? `Sepanjang tahun ${manualYear}`
                      : `${INDONESIAN_MONTH_NAMES[manualMonthFilter - 1]} ${manualYear}`}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-stone-500">
                    Karyawan yang Cuti
                  </div>
                  <div className="text-lg font-extrabold text-stone-900 mt-0.5">
                    {manualSummaryStats.uniqueCutiWorkers} Orang
                  </div>
                  <div className="text-[10px] text-stone-500">
                    Dari {hoWorkers.length} karyawan HO aktif
                  </div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-rose-700">
                    Tanda Alfa / Alpa
                  </div>
                  <div className="text-lg font-extrabold text-rose-800 mt-0.5">
                    {manualSummaryStats.alfaDays} Hari
                  </div>
                  <div className="text-[10px] text-stone-500">
                    Ikut memotong jatah cuti tahunan
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-white p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                    Sudah Ada Surat
                  </div>
                  <div className="text-lg font-extrabold text-emerald-800 mt-0.5">
                    {manualSummaryStats.withLetterCount} Hari
                  </div>
                  <div className="text-[10px] text-stone-500">
                    Tidak terhitung ganda
                  </div>
                </div>
              </div>

              {/* Monthly Recap Matrix Table (Jan - Des) */}
              <div className="rounded-xl border border-stone-200 overflow-hidden bg-white">
                <div className="px-3.5 py-2.5 bg-stone-50 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-stone-800">
                    <Users size={14} className="text-violet-700" />
                    <span>Rekap Jumlah Cuti per Bulan — Tahun {manualYear}</span>
                  </div>
                  <span className="text-[10px] text-stone-500">
                    Klik nama atau angka bulan untuk memfilter daftar tanggal di bawah
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] border-collapse min-w-[820px]">
                    <thead>
                      <tr className="bg-stone-50/70 border-b border-stone-200 text-stone-600">
                        <th className="text-left font-bold px-3 py-2 sticky left-0 bg-stone-50 z-10 min-w-[180px]">
                          Karyawan
                        </th>
                        {INDONESIAN_MONTH_SHORT.map((mLabel, mIdx) => {
                          const isSelectedMonth = manualMonthFilter === mIdx + 1;
                          return (
                            <th
                              key={mLabel}
                              onClick={() =>
                                setManualMonthFilter((cur) => (cur === mIdx + 1 ? 'all' : mIdx + 1))
                              }
                              className={`text-center font-bold px-1.5 py-2 cursor-pointer transition-colors ${
                                isSelectedMonth
                                  ? 'bg-violet-700 text-white'
                                  : 'hover:bg-violet-50 hover:text-violet-800'
                              }`}
                              title={`Filter bulan ${INDONESIAN_MONTH_NAMES[mIdx]}`}
                            >
                              {mLabel}
                            </th>
                          );
                        })}
                        <th className="text-center font-bold px-2 py-2 bg-violet-50 text-violet-900 border-l border-stone-200">
                          Total Cuti
                        </th>
                        <th className="text-center font-bold px-2 py-2 bg-rose-50/60 text-rose-800">
                          Alfa
                        </th>
                        <th className="text-center font-bold px-2.5 py-2 bg-emerald-50/70 text-emerald-900">
                          Sisa / {DEFAULT_ANNUAL_LEAVE_QUOTA}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {filteredEmployeeRecaps.map((recap) => {
                        const isWorkerSelected =
                          manualWorkerFilter &&
                          normalizePersonName(manualWorkerFilter) === normalizePersonName(recap.workerName);
                        return (
                          <tr
                            key={recap.workerId || recap.workerName}
                            className={`transition-colors ${
                              isWorkerSelected ? 'bg-violet-50/70' : 'hover:bg-stone-50/70'
                            }`}
                          >
                            <td className="px-3 py-2 sticky left-0 bg-white z-10 border-r border-stone-100">
                              <button
                                type="button"
                                onClick={() => {
                                  setManualWorkerFilter((cur) =>
                                    normalizePersonName(cur) === normalizePersonName(recap.workerName)
                                      ? ''
                                      : recap.workerName
                                  );
                                }}
                                className="text-left group w-full"
                              >
                                <div className="font-bold text-stone-900 group-hover:text-violet-700 truncate">
                                  {recap.workerName}
                                </div>
                                {(recap.role || recap.division) && (
                                  <div className="text-[10px] text-stone-500 truncate">
                                    {recap.role || recap.division}
                                  </div>
                                )}
                              </button>
                            </td>
                            {recap.cutiByMonth.map((cnt, mIdx) => {
                              const alfaCnt = recap.alfaByMonth[mIdx] || 0;
                              const isCellActive =
                                isWorkerSelected && manualMonthFilter === mIdx + 1;
                              return (
                                <td
                                  key={mIdx}
                                  className={`text-center px-1 py-1.5 ${
                                    manualMonthFilter === mIdx + 1 ? 'bg-violet-50/60' : ''
                                  }`}
                                >
                                  {cnt > 0 || (manualKindFilter === 'all' && alfaCnt > 0) ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isCellActive) {
                                          setManualWorkerFilter('');
                                          setManualMonthFilter('all');
                                        } else {
                                          setManualWorkerFilter(recap.workerName);
                                          setManualMonthFilter(mIdx + 1);
                                        }
                                      }}
                                      className={`inline-flex flex-col items-center justify-center min-w-[26px] px-1 py-0.5 rounded-md font-bold transition-colors ${
                                        isCellActive
                                          ? 'bg-violet-700 text-white'
                                          : cnt > 0
                                          ? 'bg-violet-100 text-violet-900 hover:bg-violet-200'
                                          : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                                      }`}
                                      title={`${recap.workerName} — ${INDONESIAN_MONTH_NAMES[mIdx]} ${manualYear}: ${cnt} cuti${alfaCnt > 0 ? `, ${alfaCnt} alfa` : ''}`}
                                    >
                                      <span>{cnt > 0 ? cnt : `${alfaCnt}A`}</span>
                                      {manualKindFilter === 'all' && cnt > 0 && alfaCnt > 0 && (
                                        <span className="text-[8px] leading-none text-rose-700">
                                          +{alfaCnt}A
                                        </span>
                                      )}
                                    </button>
                                  ) : (
                                    <span className="text-stone-300">-</span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="text-center font-extrabold px-2 py-2 border-l border-stone-200 text-violet-900 bg-violet-50/40">
                              {recap.totalManualCuti > 0 ? recap.totalManualCuti : 0}
                            </td>
                            <td className="text-center font-bold px-2 py-2 text-rose-700 bg-rose-50/30">
                              {recap.totalAlfa > 0 ? recap.totalAlfa : 0}
                            </td>
                            <td
                              className={`text-center font-extrabold px-2.5 py-2 ${
                                recap.remaining <= 0
                                  ? 'text-rose-700 bg-rose-50'
                                  : 'text-emerald-800 bg-emerald-50/40'
                              }`}
                            >
                              {recap.remaining}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredEmployeeRecaps.length === 0 && (
                        <tr>
                          <td colSpan={16} className="text-center py-6 text-xs text-stone-400">
                            Tidak ada karyawan yang cocok dengan pencarian.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Active Filter Banner */}
              {(manualMonthFilter !== 'all' || manualWorkerFilter) && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-violet-50 border border-violet-200 text-xs text-violet-900">
                  <span>
                    Menampilkan rincian{' '}
                    <strong>{manualKindFilter === 'cuti' ? 'Cuti' : 'Cuti & Alfa'}</strong>
                    {manualWorkerFilter ? (
                      <>
                        {' '}
                        untuk <strong>{manualWorkerFilter}</strong>
                      </>
                    ) : null}
                    {manualMonthFilter !== 'all' ? (
                      <>
                        {' '}
                        bulan <strong>{INDONESIAN_MONTH_NAMES[manualMonthFilter - 1]} {manualYear}</strong>
                      </>
                    ) : (
                      <>
                        {' '}
                        tahun <strong>{manualYear}</strong>
                      </>
                    )}{' '}
                    ({filteredManualEntries.length} catatan).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setManualMonthFilter('all');
                      setManualWorkerFilter('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-violet-300 text-violet-800 font-bold text-[11px] hover:bg-violet-100"
                  >
                    <X size={12} />
                    Reset Filter
                  </button>
                </div>
              )}

              {/* Grouped Monthly Detail List */}
              {manualEntriesByMonth.length === 0 ? (
                <div className="py-10 text-center border border-dashed border-stone-200 rounded-2xl bg-stone-50/50 space-y-2">
                  <CalendarCheck size={30} className="mx-auto text-stone-300" />
                  <p className="text-sm font-semibold text-stone-700">
                    Belum ada tanda {manualKindFilter === 'cuti' ? 'Cuti' : 'Cuti / Alfa'} di Absensi Harian{' '}
                    {manualMonthFilter === 'all'
                      ? `tahun ${manualYear}`
                      : `bulan ${INDONESIAN_MONTH_NAMES[manualMonthFilter - 1]} ${manualYear}`}
                  </p>
                  <p className="text-xs text-stone-500 max-w-md mx-auto">
                    Setiap karyawan yang ditandai <strong>Cuti</strong> saat mengisi Absensi Harian manual akan otomatis tampil dan terhitung di sini. Klik <strong>Sinkron Absen</strong> untuk memuat data terbaru.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {manualEntriesByMonth.map(([monthNum, monthEntries]) => {
                    const monthName = INDONESIAN_MONTH_NAMES[monthNum - 1] || `Bulan ${monthNum}`;
                    const cutiCnt = monthEntries.filter((e) => e.kind === 'cuti').length;
                    const alfaCnt = monthEntries.filter((e) => e.kind === 'alfa').length;
                    return (
                      <div
                        key={monthNum}
                        className="rounded-xl border border-stone-200 bg-white overflow-hidden"
                      >
                        <div className="px-4 py-2.5 bg-stone-50 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Calendar size={14} className="text-violet-700" />
                            <h4 className="text-xs font-extrabold text-stone-900">
                              {monthName} {manualYear}
                            </h4>
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] font-bold">
                            {cutiCnt > 0 && (
                              <span className="px-2 py-0.5 rounded-md bg-violet-100 text-violet-800 border border-violet-200">
                                {cutiCnt} Hari Cuti
                              </span>
                            )}
                            {alfaCnt > 0 && (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-200">
                                {alfaCnt} Hari Alfa
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="divide-y divide-stone-100">
                          {monthEntries.map((entry) => (
                            <div
                              key={entry.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-stone-50/70 transition-colors"
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <div
                                  className={`shrink-0 text-center rounded-lg px-2.5 py-1.5 border min-w-[78px] ${
                                    entry.kind === 'cuti'
                                      ? 'bg-violet-50 border-violet-200 text-violet-900'
                                      : 'bg-rose-50 border-rose-200 text-rose-900'
                                  }`}
                                >
                                  <div className="text-[11px] font-extrabold leading-tight">
                                    {formatDateDdMmYyyy(entry.date)}
                                  </div>
                                  <div className="text-[10px] font-semibold opacity-75">
                                    {formatDayShortId(entry.date)}
                                  </div>
                                </div>

                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-bold text-stone-900">
                                      {entry.workerName}
                                    </span>
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                        entry.kind === 'cuti'
                                          ? 'bg-violet-100 text-violet-800 border-violet-200'
                                          : 'bg-rose-100 text-rose-800 border-rose-200'
                                      }`}
                                    >
                                      {entry.kind === 'cuti' ? 'Cuti (Absen Manual)' : `${entry.rawStatus} (Absen)`}
                                    </span>
                                    {entry.hasFormalLetter && (
                                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                                        Sudah Ada Surat{entry.formalLetterNo ? `: ${entry.formalLetterNo}` : ''}
                                      </span>
                                    )}
                                  </div>
                                  {(entry.role || entry.division) && (
                                    <div className="text-[11px] text-stone-500">
                                      {[entry.role, entry.division].filter(Boolean).join(' • ')}
                                    </div>
                                  )}
                                  {entry.reason && (
                                    <div className="text-[11px] text-stone-600">
                                      Catatan absen: <span className="font-medium">{entry.reason}</span>
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {!entry.hasFormalLetter && entry.kind === 'cuti' && (
                                  <button
                                    type="button"
                                    onClick={() => handleCreateLetterFromManualEntry(entry)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold transition-colors"
                                    title="Buatkan surat cuti resmi untuk tanggal ini agar tersimpan sebagai arsip"
                                  >
                                    <FileText size={12} />
                                    Buat Surat Cuti
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Share Public Leave Request Link Modal */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white border border-stone-200 rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 shrink-0">
                  <Link2 size={18} />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-stone-900">
                    Bagikan Link Form Cuti Karyawan
                  </h3>
                  <p className="text-[11px] text-stone-500">
                    Karyawan dapat mengisi pengajuan cuti sendiri dari HP atau komputer.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-100"
              >
                <X size={17} />
              </button>
            </div>

            <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareLeaveUrl}
                className="flex-1 bg-transparent text-xs font-mono text-stone-800 focus:outline-none truncate"
              />
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold shrink-0"
              >
                {isLinkCopied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                {isLinkCopied ? 'Tersalin' : 'Salin'}
              </button>
            </div>

            <div className="text-[11px] text-stone-600 bg-amber-50 border border-amber-200 rounded-xl p-3 leading-relaxed">
              Setiap pengajuan yang dikirim lewat link ini akan masuk ke tab{' '}
              <strong>Riwayat &rarr; Menunggu Persetujuan</strong> dan baru memotong sisa cuti tahunan setelah Anda klik <strong>Setujui &amp; Potong Cuti</strong>.
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  `Silakan ajukan cuti melalui formulir resmi PT. Nusantara Mineral Sukses Abadi berikut:\n${shareLeaveUrl}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                <Share2 size={14} />
                Kirim via WhatsApp
              </a>
              <a
                href={shareLeaveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-semibold"
              >
                <ExternalLink size={14} />
                Buka Form
              </a>
            </div>
          </div>
        </div>
      )}


      <datalist id="leave-workers-datalist">
        {hoWorkers.map((w) => (
          <option key={w.id} value={w.name}>
            {w.role ? `${w.name} (${w.role})` : w.name}
          </option>
        ))}
      </datalist>

      {/* Portal Print Sheet Wrapper — Isolated clean A4 output without app chrome */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div id="leave-letter-print-sheet-wrapper" className="hidden print:block">
            <LeaveLetterDocument letter={draft} id="leave-letter-printable-document" />
          </div>,
          document.body
        )}
    </div>
  );
};
