import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import jsPDF from 'jspdf';
import { EmployeeLeaveLetter, Worker } from '../types';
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
import { fetchLogoAsDataUrl } from '../utils';
import {
  ArrowLeft,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Copy,
  Download,
  Edit,
  FileText,
  History,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  User,
  Users,
  ZoomIn,
  ZoomOut,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

const STORAGE_KEY_LEAVE_LETTERS = 'nmsa_leave_letters_v1';
const DEFAULT_LOGO_URL = 'https://i.ibb.co.com/TqgprgPT/Logo-Nusantara-Mineral-Abadi.webp';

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
    divisi: '',
    tanggalMulai: '',
    tanggalSelesai: '',
    periodeCutiCustom: '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)',
    alasanCuti: '............',
    sisaCuti: '.......',
    namaRekanPengganti: '......................................',
    divisiPengganti: '......................................',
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
    divisi: '',
    tanggalMulai: today,
    tanggalSelesai: today,
    periodeCutiCustom: '',
    alasanCuti: '',
    sisaCuti: '12',
    namaRekanPengganti: '',
    divisiPengganti: '',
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
    createdAt: new Date().toISOString(),
  };
};

const countDaysInclusive = (startIso?: string, endIso?: string): number | null => {
  if (!startIso || !endIso) return null;
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return null;
  return Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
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
  doc.text(letter.divisi || '', colonX1 + 4, cursorY);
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
    const raw = (letter.sisaCuti || '').trim();
    if (!raw) return '....... Hari';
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

  // 10. 4-Column Signature Block
  const colGap = 5;
  const colW = (contentWidth - colGap * 3) / 4;
  const lineY = cursorY + 21;
  const signCols = [
    {
      label: letter.labelPemohon || 'Pemohon',
      name:
        !isBlank && letter.tampilkanNamaPemohonDiTtd !== false && letter.namaKaryawan.trim()
          ? letter.namaKaryawan.trim()
          : '',
      role: '',
    },
    {
      label: letter.mengetahui1Label || 'Mengetahui',
      name: letter.mengetahui1Nama || 'Sri Ekowati',
      role: letter.mengetahui1Jabatan || 'Manager Keuangan',
    },
    {
      label: letter.mengetahui2Label || 'Mengetahui',
      name: letter.mengetahui2Nama || 'Harijon',
      role: letter.mengetahui2Jabatan || 'Dir. Keuangan',
    },
    {
      label: letter.menyetujuiLabel || 'Menyetujui',
      name: letter.menyetujuiNama || 'H. Andi Nursyam Halid',
      role: letter.menyetujuiJabatan || 'Direktur Utama',
    },
  ];

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setLineWidth(0.3);
  doc.setDrawColor(0, 0, 0);

  signCols.forEach((col, idx) => {
    const colX = marginX + idx * (colW + colGap);
    const centerX = colX + colW / 2;
    doc.text(col.label, centerX, cursorY, { align: 'center' });
    doc.line(colX, lineY, colX + colW, lineY);
    if (col.name) {
      doc.text(col.name, centerX, lineY + 4.5, { align: 'center' });
    }
    if (col.role) {
      doc.text(col.role, centerX, lineY + 9.2, { align: 'center' });
    }
  });

  const safeName = (letter.namaKaryawan || 'Template_Kosong')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  doc.save(`Surat_Permohonan_Cuti_${safeName || 'NMSA'}.pdf`);
};

export const LeaveLetterManager: React.FC<LeaveLetterManagerProps> = ({
  onBackToList,
  workers = [],
  userProfile,
}) => {
  const [activeTab, setActiveTab] = useState<'editor' | 'history'>('editor');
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

  // Sync from Firestore & Server on mount
  useEffect(() => {
    let active = true;
    loadLeaveLettersFromFirestore()
      .then((loaded) => {
        if (active && Array.isArray(loaded)) {
          setLetters(loaded);
        }
      })
      .catch(() => {});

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

  const showToast = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((cur) => (cur === msg ? '' : cur));
    }, 5000);
  };

  const uniqueWorkerNames = useMemo(() => {
    const names = (workers || [])
      .map((w) => String(w?.name || '').trim())
      .filter(Boolean);
    return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));
  }, [workers]);

  const durationDays = useMemo(
    () => countDaysInclusive(draft.tanggalMulai, draft.tanggalSelesai),
    [draft.tanggalMulai, draft.tanggalSelesai]
  );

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
      setDraft((prev) => ({
        ...prev,
        isBlankTemplate: false,
        nomorSurat: nextNo,
        periodeCutiCustom:
          prev.periodeCutiCustom === '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)'
            ? ''
            : prev.periodeCutiCustom,
        alasanCuti: prev.alasanCuti === '............' ? '' : prev.alasanCuti,
        sisaCuti: prev.sisaCuti === '.......' ? '12' : prev.sisaCuti,
        namaRekanPengganti:
          prev.namaRekanPengganti === '......................................'
            ? ''
            : prev.namaRekanPengganti,
        divisiPengganti:
          prev.divisiPengganti === '......................................'
            ? ''
            : prev.divisiPengganti,
        tanggalMulai: prev.tanggalMulai || new Date().toISOString().slice(0, 10),
        tanggalSelesai: prev.tanggalSelesai || new Date().toISOString().slice(0, 10),
        tampilkanNamaPemohonDiTtd: true,
      }));
      showToast('Mode Isi Data Karyawan aktif.');
    }
  };

  const handleWorkerPick = (workerName: string, target: 'pemohon' | 'pengganti') => {
    const matched = (workers || []).find(
      (w) => String(w?.name || '').trim().toLowerCase() === workerName.trim().toLowerCase()
    );
    if (target === 'pemohon') {
      setDraft((prev) => ({
        ...prev,
        isBlankTemplate: false,
        namaKaryawan: workerName,
        divisi: prev.divisi || (matched?.role && matched.role !== 'Karyawan' ? matched.role : ''),
      }));
    } else {
      setDraft((prev) => ({
        ...prev,
        namaRekanPengganti: workerName,
        divisiPengganti:
          prev.divisiPengganti && prev.divisiPengganti !== '......................................'
            ? prev.divisiPengganti
            : matched?.role && matched.role !== 'Karyawan'
            ? matched.role
            : prev.divisiPengganti === '......................................'
            ? ''
            : prev.divisiPengganti,
      }));
    }
  };

  const handleSaveLetter = () => {
    if (!draft.isBlankTemplate && !draft.namaKaryawan.trim()) {
      showToast('Isi Nama Karyawan terlebih dahulu, atau aktifkan Mode Template Kosong.');
      return;
    }
    const nowIso = new Date().toISOString();
    const record: EmployeeLeaveLetter = {
      ...draft,
      updatedAt: nowIso,
      createdAt: draft.createdAt || nowIso,
      status: draft.isBlankTemplate ? 'Draft' : draft.status || 'Diajukan',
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
      `Surat Permohonan Cuti ${record.namaKaryawan || 'Template Kosong'} berhasil disimpan ke riwayat.`
    );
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
    showToast('Surat cuti dihapus dari riwayat.');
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
      showToast(`Gagal membuat PDF: ${err?.message || 'coba gunakan tombol Cetak / Print PDF.'}`);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return letters;
    return letters.filter((l) =>
      [l.nomorSurat, l.namaKaryawan, l.divisi, l.alasanCuti, l.namaRekanPengganti]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [letters, searchQuery]);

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
              Surat Permohonan Cuti resmi PT. Nusantara Mineral Sukses Abadi — siap cetak blanko kosong atau isi data karyawan.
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
              Riwayat ({letters.length})
            </button>
          </div>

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

            {/* Data Pemohon */}
            <div className="rounded-xl bg-stone-50/80 border border-stone-200/80 p-3.5 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                <User size={14} className="text-amber-700" />
                Identitas Karyawan Pemohon
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Nama Karyawan
                  </label>
                  <input
                    type="text"
                    list="leave-workers-datalist"
                    value={draft.namaKaryawan}
                    onChange={(e) => handleWorkerPick(e.target.value, 'pemohon')}
                    placeholder="Pilih atau ketik nama..."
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
                    placeholder="Misal: Finance / Operasional / HRD"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Detail Cuti */}
            <div className="rounded-xl bg-amber-50/50 border border-amber-200/70 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <Calendar size={14} className="text-amber-700" />
                  Detail Permohonan Cuti
                </span>
                {durationDays !== null && !draft.isBlankTemplate && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px] font-bold">
                    {durationDays} Hari Kalender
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
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        isBlankTemplate: false,
                        tanggalMulai: e.target.value,
                        periodeCutiCustom: '',
                      })
                    }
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
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        isBlankTemplate: false,
                        tanggalSelesai: e.target.value,
                        periodeCutiCustom: '',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </div>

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
                    Sisa Cuti (Hari)
                  </label>
                  <input
                    type="text"
                    value={draft.sisaCuti}
                    onChange={(e) => setDraft({ ...draft, sisaCuti: e.target.value })}
                    placeholder="12"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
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
                    Nama Rekan Pengganti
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
                    Divisi Rekan Pengganti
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
                    placeholder="Divisi rekan pengganti..."
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* Opsi Kop Surat & Penandatangan (Collapsible) */}
            <div className="border border-stone-200 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowSignersEditor((v) => !v)}
                className="w-full flex items-center justify-between px-3.5 py-2.5 bg-stone-50 hover:bg-stone-100 text-xs font-bold text-stone-700"
              >
                <span>Pengaturan Kop Surat & Penandatangan</span>
                {showSignersEditor ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {showSignersEditor && (
                <div className="p-3.5 space-y-3 bg-white border-t border-stone-200 text-xs">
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
                    <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-stone-700">
                      <input
                        type="checkbox"
                        checked={draft.tampilkanNamaPemohonDiTtd !== false}
                        onChange={(e) =>
                          setDraft({ ...draft, tampilkanNamaPemohonDiTtd: e.target.checked })
                        }
                        className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                      />
                      Cetak Nama Pemohon di Bawah TTD
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                        Mengetahui 1 (Nama)
                      </label>
                      <input
                        type="text"
                        value={draft.mengetahui1Nama || ''}
                        onChange={(e) => setDraft({ ...draft, mengetahui1Nama: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                        Mengetahui 1 (Jabatan)
                      </label>
                      <input
                        type="text"
                        value={draft.mengetahui1Jabatan || ''}
                        onChange={(e) =>
                          setDraft({ ...draft, mengetahui1Jabatan: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                        Mengetahui 2 (Nama)
                      </label>
                      <input
                        type="text"
                        value={draft.mengetahui2Nama || ''}
                        onChange={(e) => setDraft({ ...draft, mengetahui2Nama: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                        Mengetahui 2 (Jabatan)
                      </label>
                      <input
                        type="text"
                        value={draft.mengetahui2Jabatan || ''}
                        onChange={(e) =>
                          setDraft({ ...draft, mengetahui2Jabatan: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                        Menyetujui (Nama)
                      </label>
                      <input
                        type="text"
                        value={draft.menyetujuiNama || ''}
                        onChange={(e) => setDraft({ ...draft, menyetujuiNama: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-stone-500 mb-1">
                        Menyetujui (Jabatan)
                      </label>
                      <input
                        type="text"
                        value={draft.menyetujuiJabatan || ''}
                        onChange={(e) => setDraft({ ...draft, menyetujuiJabatan: e.target.value })}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs"
                      />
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
                Pratinjau Kertas A4 (Sesuai PDF)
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

      {/* TAB 2: RIWAYAT SURAT CUTI */}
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
                placeholder="Cari nama karyawan, nomor surat, divisi, atau alasan cuti..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>
            <button
              type="button"
              onClick={handleCreateNew}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm"
            >
              <Plus size={14} />
              Buat Surat Cuti Baru
            </button>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-stone-200 rounded-2xl bg-stone-50/50">
              <CalendarCheck size={32} className="mx-auto text-stone-300 mb-2" />
              <p className="text-sm font-semibold text-stone-700">
                Belum ada riwayat surat permohonan cuti tersimpan
              </p>
              <p className="text-xs text-stone-500 mt-1">
                Buat dan simpan pengajuan cuti karyawan atau template kosong pada tab Formulir & Pratinjau.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {filteredHistory.map((item) => {
                const startDisp = formatDateDdMmYyyy(item.tanggalMulai);
                const endDisp = formatDateDdMmYyyy(item.tanggalSelesai);
                const periodeText = item.isBlankTemplate
                  ? 'Template Kosong (PDF)'
                  : item.periodeCutiCustom?.trim() ||
                    (startDisp && endDisp ? `${startDisp} – ${endDisp}` : startDisp || '-');
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-stone-200 p-4 bg-white hover:border-amber-300 transition-colors flex flex-col justify-between gap-3"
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
                      <h3 className="text-sm font-bold text-stone-900">
                        {item.namaKaryawan || 'Template Kosong (Blanko Cuti)'}
                      </h3>
                      <p className="text-xs text-stone-600">
                        Divisi: <span className="font-medium">{item.divisi || '-'}</span>
                      </p>
                      <p className="text-xs text-stone-600">
                        Periode: <span className="font-medium">{periodeText}</span>
                      </p>
                      {!item.isBlankTemplate && item.alasanCuti && (
                        <p className="text-xs text-stone-500 line-clamp-2">
                          Alasan: {item.alasanCuti}
                        </p>
                      )}
                    </div>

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
          )}
        </div>
      )}

      <datalist id="leave-workers-datalist">
        {uniqueWorkerNames.map((name) => (
          <option key={name} value={name} />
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
