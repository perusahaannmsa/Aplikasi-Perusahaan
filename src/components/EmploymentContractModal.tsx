import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Printer,
  FileText,
  UserPlus,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Lock,
  Loader2,
  FileSignature,
  Download,
  ArrowLeft,
} from 'lucide-react';
import { EmployeePrivateProfile, Worker } from '../types';
import { apiFetch } from '../utils/backendApi';
import { getFirebaseAuthIdToken } from '../firebase';
import { exportPkwtToDocx, exportPkwtToPdf } from '../utils/pkwtExport';

export interface NewEmployeeOnboardingDraft {
  id: string;
  employeeNumber?: string;
  name: string;
  role: string;
  division?: string;
  phoneNumber?: string;
}

interface EmploymentContractModalProps {
  isOpen: boolean;
  initialWorker?: Worker | null;
  onboardingDraft?: NewEmployeeOnboardingDraft | null;
  workers: Worker[];
  onClose: () => void;
  onBackToAddForm?: () => void;
  isSavingWorker?: boolean;
  onRegisterNewWorker?: (prefill: {
    name: string;
    role: string;
    division?: string;
    phoneNumber?: string;
    privateProfile?: Partial<EmployeePrivateProfile>;
  }) => void;
}

interface ContractFormData {
  nomorSurat: string;
  tanggalPerjanjian: string; // YYYY-MM-DD
  kotaPerjanjian: string;
  // Pihak Pertama
  namaPerusahaan: string;
  alamatPerusahaan: string;
  direkturNama: string;
  direkturJabatan: string;
  // Pihak Kedua
  namaKaryawan: string;
  jenisKelamin: string;
  noKtp: string;
  tempatLahir: string;
  tanggalLahir: string; // YYYY-MM-DD
  alamatKtp: string;
  phoneNumber: string;
  // Pasal 1 & 2
  tempatPenerimaan: string;
  durasiKontrak: string;
  tanggalMulai: string; // YYYY-MM-DD
  tanggalSelesai: string; // YYYY-MM-DD
  // Pasal 3
  posisi: string;
  division: string;
  atasanJabatan: string;
  // Pasal 6
  gajiPokok: number;
  tanggalCutoffMulai: string;
  tanggalCutoffSelesai: string;
  // Tanda tangan
  tanggalTtdPerusahaan: string;
  tanggalTtdKaryawan: string;
}

const DEFAULT_COMPANY_NAME = 'PT. NUSANTARA MINERAL SUKSES ABADI';
const DEFAULT_COMPANY_ADDRESS =
  'Gedung Nucira Lantai 1 Jl.Letjen M.T. Haryono Kav 27, Tebet Timur, Jakarta Selatan';
const DEFAULT_DIRECTOR_NAME = 'Andi Muhammad Rifki';
const DEFAULT_DIRECTOR_ROLE = 'Direktur';

const BULAN_ID = [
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
];

const BULAN_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function getTodayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatDateId(ymd?: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return '';
  return `${String(d).padStart(2, '0')} ${BULAN_ID[m - 1] || ''} ${y}`;
}

function formatDateHeaderPdf(ymd?: string): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return '';
  return `${String(d).padStart(2, '0')} ${BULAN_EN[m - 1] || ''} ${y}`;
}

function formatRupiahDots(num?: number): string {
  const n = Math.round(Number(num) || 0);
  if (n <= 0) return '';
  return n.toLocaleString('id-ID');
}

function terbilangSegment(n: number): string {
  const satuan = [
    '',
    'satu',
    'dua',
    'tiga',
    'empat',
    'lima',
    'enam',
    'tujuh',
    'delapan',
    'sembilan',
    'sepuluh',
    'sebelas',
  ];
  if (n < 12) return satuan[n];
  if (n < 20) return `${satuan[n - 10]} belas`;
  if (n < 100) {
    const p = Math.floor(n / 10);
    const s = n % 10;
    return `${satuan[p]} puluh${s ? ` ${satuan[s]}` : ''}`;
  }
  if (n < 200) return `seratus${n - 100 ? ` ${terbilangSegment(n - 100)}` : ''}`;
  if (n < 1000) {
    const r = Math.floor(n / 100);
    const rem = n % 100;
    return `${satuan[r]} ratus${rem ? ` ${terbilangSegment(rem)}` : ''}`;
  }
  if (n < 2000) return `seribu${n - 1000 ? ` ${terbilangSegment(n - 1000)}` : ''}`;
  if (n < 1000000) {
    const rb = Math.floor(n / 1000);
    const rem = n % 1000;
    return `${terbilangSegment(rb)} ribu${rem ? ` ${terbilangSegment(rem)}` : ''}`;
  }
  if (n < 1000000000) {
    const jt = Math.floor(n / 1000000);
    const rem = n % 1000000;
    return `${terbilangSegment(jt)} juta${rem ? ` ${terbilangSegment(rem)}` : ''}`;
  }
  if (n < 1000000000000) {
    const ml = Math.floor(n / 1000000000);
    const rem = n % 1000000000;
    return `${terbilangSegment(ml)} milyar${rem ? ` ${terbilangSegment(rem)}` : ''}`;
  }
  return '';
}

function terbilangRupiah(amount?: number): string {
  const n = Math.round(Number(amount) || 0);
  if (n <= 0) return '';
  return `${terbilangSegment(n).replace(/\s+/g, ' ').trim()} rupiah`;
}

function normalizeGenderDisplay(raw?: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'laki-laki' || s === 'laki - laki' || s === 'l' || s === 'pria') return 'Laki - Laki';
  if (s === 'perempuan' || s === 'p' || s === 'wanita') return 'Perempuan';
  return raw || '';
}

function createEmptyForm(): ContractFormData {
  return {
    nomorSurat: '',
    tanggalPerjanjian: getTodayYmd(),
    kotaPerjanjian: 'Jakarta',
    namaPerusahaan: DEFAULT_COMPANY_NAME,
    alamatPerusahaan: DEFAULT_COMPANY_ADDRESS,
    direkturNama: DEFAULT_DIRECTOR_NAME,
    direkturJabatan: DEFAULT_DIRECTOR_ROLE,
    namaKaryawan: '',
    jenisKelamin: '',
    noKtp: '',
    tempatLahir: '',
    tanggalLahir: '',
    alamatKtp: '',
    phoneNumber: '',
    tempatPenerimaan: 'Jakarta',
    durasiKontrak: '',
    tanggalMulai: '',
    tanggalSelesai: '',
    posisi: '',
    division: '',
    atasanJabatan: 'Direktur',
    gajiPokok: 0,
    tanggalCutoffMulai: '25',
    tanggalCutoffSelesai: '24',
    tanggalTtdPerusahaan: '',
    tanggalTtdKaryawan: '',
  };
}

function addMonthsMinusOneDay(startYmd: string, months: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd) || !months || months <= 0) return '';
  const [y, m, d] = startYmd.split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  dt.setDate(dt.getDate() - 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate()
  ).padStart(2, '0')}`;
}

function extractMonthsFromDuration(durasi: string): number {
  const m = String(durasi || '').match(/(\d+)/);
  if (!m) return 0;
  const val = Number(m[1]);
  if (/tahun/i.test(durasi)) return val * 12;
  return val;
}

function computeDurationLabel(startYmd: string, endYmd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(endYmd)) {
    return '';
  }
  const [sy, sm, sd] = startYmd.split('-').map(Number);
  const [ey, em, ed] = endYmd.split('-').map(Number);
  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return '';

  // Inclusive end (+1 day) so 01 Jan - 30 Jun = exact 6 months, 01 Jan - 31 Dec = exact 1 year
  const endPlusOne = new Date(ey, em - 1, ed + 1);
  let months =
    (endPlusOne.getFullYear() - start.getFullYear()) * 12 +
    (endPlusOne.getMonth() - start.getMonth());
  let anchor = new Date(start.getFullYear(), start.getMonth() + months, start.getDate());
  if (anchor > endPlusOne) {
    months -= 1;
    anchor = new Date(start.getFullYear(), start.getMonth() + months, start.getDate());
  }
  const remainingDays = Math.round(
    (endPlusOne.getTime() - anchor.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (months > 0 && remainingDays === 0) {
    if (months % 12 === 0) return `${months / 12} tahun`;
    return `${months} bulan`;
  }
  if (months > 0 && remainingDays > 0) {
    return `${months} bulan ${remainingDays} hari`;
  }
  const totalDays =
    Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return `${totalDays} hari`;
}

export const EmploymentContractModal: React.FC<EmploymentContractModalProps> = ({
  isOpen,
  initialWorker,
  onboardingDraft,
  workers,
  onClose,
  onBackToAddForm,
  isSavingWorker = false,
  onRegisterNewWorker,
}) => {
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [form, setForm] = useState<ContractFormData>(() => createEmptyForm());
  const [isLoadingPrivate, setIsLoadingPrivate] = useState(false);
  const [privateNotice, setPrivateNotice] = useState('');
  const [zoom, setZoom] = useState<number>(0.72);
  const [isBlankMode, setIsBlankMode] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const previewContainerRef = useRef<HTMLDivElement>(null);

  const loadWorkerIntoContract = async (worker: Worker | null) => {
    if (!worker) {
      setSelectedWorkerId('');
      setIsBlankMode(false);
      setPrivateNotice('');
      setForm(createEmptyForm());
      return;
    }
    setSelectedWorkerId(worker.id);
    setIsBlankMode(false);
    setPrivateNotice('');
    setForm((prev) => ({
      ...createEmptyForm(),
      nomorSurat: prev.nomorSurat,
      tanggalPerjanjian: prev.tanggalPerjanjian || getTodayYmd(),
      namaKaryawan: worker.name || '',
      posisi: worker.role && worker.role !== 'Karyawan Lapangan' ? worker.role : '',
      division: worker.division || '',
      phoneNumber: worker.phoneNumber || '',
    }));

    // Fetch private data (NIK KTP, Jenis Kelamin, TTL, Alamat, Gaji Pokok) from server-only API
    setIsLoadingPrivate(true);
    try {
      const headers: Record<string, string> = {};
      const idToken = await getFirebaseAuthIdToken();
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      } else if (typeof window !== 'undefined') {
        const adminToken = localStorage.getItem('adminToken');
        if (adminToken) headers['X-Admin-Token'] = adminToken;
      }
      if (!headers['Authorization'] && !headers['X-Admin-Token']) {
        setPrivateNotice('Login admin diperlukan untuk memuat NIK/alamat/gaji dari server.');
        return;
      }
      const res = await apiFetch(
        `/api/private/employee-profiles/${encodeURIComponent(worker.id)}`,
        { method: 'GET', headers }
      );
      if (res.status === 401 || res.status === 403) {
        setPrivateNotice('Data privat (NIK/alamat/gaji) terkunci — login admin diperlukan.');
        return;
      }
      const data = await res.json().catch(() => null);
      const p: EmployeePrivateProfile | null = data?.profile || null;
      if (p) {
        const startDate = p.tanggalMasuk || '';
        setForm((prev) => {
          const nextStart = startDate || prev.tanggalMulai;
          const nextEnd = prev.tanggalSelesai;
          const autoDurasi =
            nextStart && nextEnd ? computeDurationLabel(nextStart, nextEnd) : '';
          return {
            ...prev,
            jenisKelamin: normalizeGenderDisplay(p.jenisKelamin),
            noKtp: p.nikKtp || '',
            tempatLahir: p.tempatLahir || '',
            tanggalLahir: p.tanggalLahir || '',
            alamatKtp: p.alamatKtp || p.alamatDomisili || '',
            tanggalMulai: nextStart,
            tanggalSelesai: nextEnd,
            durasiKontrak: autoDurasi,
            gajiPokok: Number(p.gajiPokok) || 0,
          };
        });
        setPrivateNotice('Data diri & gaji otomatis dimuat dari server privat.');
      } else {
        setPrivateNotice(
          'Profil privat karyawan ini belum diisi di server (bisa diketik langsung di formulir).'
        );
      }
    } catch {
      setPrivateNotice('Gagal memuat profil privat dari server (bisa diketik manual).');
    } finally {
      setIsLoadingPrivate(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (onboardingDraft) {
      setSelectedWorkerId('');
      setIsBlankMode(false);
      setPrivateNotice('');
      setForm({
        ...createEmptyForm(),
        namaKaryawan: onboardingDraft.name || '',
        posisi: onboardingDraft.role || '',
        division: onboardingDraft.division || '',
        phoneNumber: onboardingDraft.phoneNumber || '',
      });
    } else if (initialWorker) {
      loadWorkerIntoContract(initialWorker);
    } else {
      loadWorkerIntoContract(null);
    }
  }, [
    isOpen,
    initialWorker?.id,
    onboardingDraft?.id,
    onboardingDraft?.name,
    onboardingDraft?.role,
    onboardingDraft?.division,
    onboardingDraft?.phoneNumber,
  ]);

  const updateField = <K extends keyof ContractFormData>(key: K, val: ContractFormData[K]) => {
    setForm((prev) => {
      const next = { ...prev, [key]: val };
      if (key === 'tanggalMulai' || key === 'tanggalSelesai') {
        if (next.tanggalMulai && next.tanggalSelesai) {
          next.durasiKontrak = computeDurationLabel(next.tanggalMulai, next.tanggalSelesai);
        } else if (key === 'tanggalMulai' && next.tanggalMulai && prev.durasiKontrak.trim()) {
          const months = extractMonthsFromDuration(prev.durasiKontrak);
          if (months > 0) {
            next.tanggalSelesai = addMonthsMinusOneDay(next.tanggalMulai, months);
          } else {
            next.durasiKontrak = '';
          }
        } else {
          next.durasiKontrak = '';
        }
      } else if (key === 'durasiKontrak') {
        const months = extractMonthsFromDuration(String(next.durasiKontrak || ''));
        if (next.tanggalMulai && months > 0) {
          next.tanggalSelesai = addMonthsMinusOneDay(next.tanggalMulai, months);
        }
      }
      return next;
    });
  };

  const displayValues = useMemo(() => {
    const empty = isBlankMode;
    const namaKaryawan = empty ? '' : form.namaKaryawan.trim();
    const jenisKelamin = empty ? '' : form.jenisKelamin.trim();
    const noKtp = empty ? '' : form.noKtp.trim();
    const tempatLahir = empty ? '' : form.tempatLahir.trim();
    const tanggalLahirText = empty ? '' : formatDateId(form.tanggalLahir);
    const alamatKtp = empty ? '' : form.alamatKtp.trim();
    const posisi = empty ? '' : form.posisi.trim();
    const gajiNum = empty ? 0 : Number(form.gajiPokok) || 0;
    const gajiStr = gajiNum > 0 ? formatRupiahDots(gajiNum) : '';
    const gajiWords = gajiNum > 0 ? terbilangRupiah(gajiNum) : '';
    const tglPerjanjian = empty ? '' : formatDateHeaderPdf(form.tanggalPerjanjian);
    const tglMulai = empty ? '' : formatDateId(form.tanggalMulai);
    const tglSelesai = empty ? '' : formatDateId(form.tanggalSelesai);
    return {
      nomorSurat: empty ? '' : form.nomorSurat.trim(),
      kotaPerjanjian: form.kotaPerjanjian.trim() || 'Jakarta',
      tglPerjanjian: tglPerjanjian || '...........................',
      namaPerusahaan: form.namaPerusahaan.trim() || DEFAULT_COMPANY_NAME,
      alamatPerusahaan: form.alamatPerusahaan.trim() || DEFAULT_COMPANY_ADDRESS,
      direkturNama: form.direkturNama.trim() || DEFAULT_DIRECTOR_NAME,
      direkturJabatan: form.direkturJabatan.trim() || DEFAULT_DIRECTOR_ROLE,
      namaKaryawan,
      jenisKelamin,
      noKtp,
      tempatLahir,
      tanggalLahirText,
      alamatKtp,
      tempatPenerimaan: form.tempatPenerimaan.trim() || 'Jakarta',
      durasiKontrak: empty ? '' : form.durasiKontrak.trim(),
      tglMulai: tglMulai || '...',
      tglSelesai: tglSelesai || '...',
      posisi,
      atasanJabatan: form.atasanJabatan.trim() || 'Direktur',
      gajiStr,
      gajiWords,
      tanggalCutoffMulai: form.tanggalCutoffMulai.trim() || '25',
      tanggalCutoffSelesai: form.tanggalCutoffSelesai.trim() || '24',
      tanggalTtdPerusahaan: empty ? '' : formatDateId(form.tanggalTtdPerusahaan),
      tanggalTtdKaryawan: empty ? '' : formatDateId(form.tanggalTtdKaryawan),
    };
  }, [form, isBlankMode]);

  const handlePrint = () => {
    const pagesEl = previewContainerRef.current;
    if (!pagesEl) return;

    const existing = document.getElementById('nmsa-pkwt-print-iframe');
    if (existing) existing.remove();

    const iframe = document.createElement('iframe');
    iframe.id = 'nmsa-pkwt-print-iframe';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) return;

    const htmlPages = pagesEl.innerHTML;
    const safeTitle = `PKWT_NMSA_${(displayValues.namaKaryawan || 'Template').replace(/[^a-zA-Z0-9_-]+/g, '_')}`;

    doc.open();
    doc.write(`<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 0;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    font-family: Calibri, "Segoe UI", Arial, Helvetica, sans-serif;
    color: #000000;
  }
  .pkwt-page {
    width: 210mm;
    height: 297mm;
    padding: 28mm 20mm 18mm 20mm;
    margin: 0;
    background: #ffffff;
    position: relative;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
    box-shadow: none !important;
    border: none !important;
  }
  .pkwt-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
</style>
</head>
<body>
${htmlPages}
</body>
</html>`);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Fallback no-op
      }
      setTimeout(() => {
        iframe.remove();
      }, 2000);
    }, 300);
  };

  const handleDownloadWord = async () => {
    if (isExportingDocx) return;
    setIsExportingDocx(true);
    try {
      await exportPkwtToDocx(displayValues);
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleDownloadPdf = () => {
    exportPkwtToPdf(displayValues);
  };

  if (!isOpen) return null;

  const pageBaseStyle: React.CSSProperties = {
    width: '210mm',
    minHeight: '297mm',
    padding: '28mm 20mm 18mm 20mm',
    backgroundColor: '#ffffff',
    color: '#000000',
    fontFamily: 'Calibri, "Segoe UI", Arial, Helvetica, sans-serif',
    fontSize: '10.5pt',
    lineHeight: '1.42',
    boxSizing: 'border-box',
    position: 'relative',
  };

  const renderPages = () => (
    <>
      {/* HALAMAN 1 */}
      <div
        className="pkwt-page bg-white shadow-lg mx-auto"
        style={pageBaseStyle}
      >
        <div
          style={{
            textAlign: 'center',
            fontWeight: 700,
            fontSize: '12.5pt',
            letterSpacing: '0.2px',
            marginBottom: '6px',
          }}
        >
          PERJANJIAN KERJA WAKTU TERTENTU
        </div>
        <div
          style={{
            textAlign: 'center',
            fontWeight: 700,
            fontSize: '11pt',
            marginBottom: '18px',
          }}
        >
          No:{displayValues.nomorSurat ? ` ${displayValues.nomorSurat}` : ''}
        </div>

        <p style={{ margin: '0 0 22px 0', textAlign: 'left' }}>
          Perjanjian Kerja Waktu Tertentu ini dibuat di {displayValues.kotaPerjanjian} pada hari ini{' '}
          <strong>{displayValues.tglPerjanjian}</strong> oleh dan antara:
        </p>

        {/* Pihak Pertama */}
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            marginBottom: '18px',
            fontSize: '10.5pt',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '26px', verticalAlign: 'top', padding: '0 0 10px 0' }}>1.</td>
              <td style={{ width: '112px', verticalAlign: 'top', padding: '0 0 10px 0' }}>Nama</td>
              <td style={{ width: '14px', verticalAlign: 'top', padding: '0 0 10px 0' }}>:</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 10px 0', fontWeight: 700 }}>
                {displayValues.namaPerusahaan}
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', padding: '0 0 4px 0' }} />
              <td style={{ verticalAlign: 'top', padding: '0 0 4px 0' }}>Alamat</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 4px 0' }}>:</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 4px 0' }}>
                {displayValues.alamatPerusahaan}
              </td>
            </tr>
          </tbody>
        </table>

        <p style={{ margin: '0 0 10px 0' }}>
          dalam hal ini diwakili oleh <strong>{displayValues.direkturNama}</strong> dalam
          kapasitasnya sebagai <strong>{displayValues.direkturJabatan}</strong>
        </p>
        <p style={{ margin: '0 0 22px 0' }}>
          Untuk selanjutnya disebut Pihak Pertama/Perusahaan.
        </p>

        {/* Pihak Kedua */}
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            marginBottom: '20px',
            fontSize: '10.5pt',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '26px', verticalAlign: 'top', padding: '0 0 3px 0' }}>2.</td>
              <td style={{ width: '112px', verticalAlign: 'top', padding: '0 0 3px 0' }}>Nama</td>
              <td style={{ width: '14px', verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>:</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>
                {displayValues.namaKaryawan || '\u00A0'}
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }} />
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }}>Jenis Kelamin</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>:</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>
                {displayValues.jenisKelamin || '\u00A0'}
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }} />
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }}>No. KTP</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>:</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>
                {displayValues.noKtp || '\u00A0'}
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }} />
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }}>Tempat /</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>:</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>
                {displayValues.tempatLahir || '\u00A0'}
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }} />
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }}>Tanggal Lahir</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>:</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>
                {displayValues.tanggalLahirText || '\u00A0'}
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }} />
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0' }}>Alamat</td>
              <td style={{ verticalAlign: 'top', padding: '0 0 3px 0', fontWeight: 700 }}>:</td>
              <td
                style={{
                  verticalAlign: 'top',
                  padding: '0 0 3px 0',
                  fontWeight: 700,
                  whiteSpace: 'pre-line',
                }}
              >
                {displayValues.alamatKtp || '\u00A0'}
              </td>
            </tr>
          </tbody>
        </table>

        <p style={{ margin: '0 0 6px 0' }}>
          Bertindak untuk dan atas nama sendiri, untuk selanjutnya disebut sebagai Pihak
          Kedua/Pekerja.
        </p>
        <p style={{ margin: '0 0 12px 0' }}>
          Bahwa, Perusahaan adalah pemilik <strong>PT. Nusantara Mineral Sukses Abadi</strong>,
          Perusahaan bermaksud untuk mempekerjakan Pekerja dan Pekerja setuju untuk dipekerjakan
          oleh Perusahaan.
        </p>
        <p style={{ margin: '0 0 18px 0' }}>
          Oleh karenanya, kedua belah pihak telah sepakat untuk mengadakan perjanjian kerja dengan
          syarat dan ketentuan sebagaimana tercantum di bawah ini :
        </p>

        {/* PASAL 1 */}
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '2px' }}>PASAL 1</div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '12px' }}>
          Tempat Penerimaan
        </div>
        <p style={{ margin: '0 0 18px 0' }}>
          Tempat penerimaan Pekerja adalah di <strong>{displayValues.tempatPenerimaan}</strong>
        </p>

        {/* PASAL 2 */}
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '2px' }}>PASAL 2</div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '22px' }}>
          Jangka Waktu
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '14px' }}>2.1</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>
                Perjanjian ini berlaku selama{' '}
                {displayValues.durasiKontrak ? displayValues.durasiKontrak : '........'} sejak{' '}
                {displayValues.tglMulai} sampai {displayValues.tglSelesai}
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>2.2</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Dalam keadaan mendesak, <em>force majeure</em> atau bersifat non teknis, perusahaan
                dapat memundurkan tanggal bergabung karyawan maksimal 1 (satu) bulan dari tanggal
                kontrak pada poin 2.1 diatas, jika terjadi perubahan pada tanggal bergabung,
                karyawan akan diinformasikan selambat-lambatnya 2 (dua) hari sebelum tanggal
                bergabung.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* HALAMAN 2 */}
      <div
        className="pkwt-page bg-white shadow-lg mx-auto"
        style={pageBaseStyle}
      >
        {/* PASAL 3 */}
        <div
          style={{
            textAlign: 'center',
            fontWeight: 700,
            marginTop: '12px',
            marginBottom: '2px',
          }}
        >
          PASAL 3
        </div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '22px' }}>
          Tugas, Penempatan dan Mutasi/Mobilisasi
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
            marginBottom: '26px',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '14px' }}>3.1</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>
                <div>Pekerja ditugaskan untuk bekerja di Perusahaan sebagai berikut:</div>
                <div style={{ margin: '12px 0 12px 18px', fontWeight: 700 }}>
                  Posisi:{' '}
                  {displayValues.posisi ? (
                    <span style={{ borderBottom: '1px solid #000', padding: '0 6px' }}>
                      {displayValues.posisi}
                    </span>
                  ) : (
                    <span
                      style={{
                        display: 'inline-block',
                        minWidth: '160px',
                        borderBottom: '1px solid #000',
                      }}
                    >
                      &nbsp;
                    </span>
                  )}
                </div>
                <div>
                  di dalam tugas / jabatan tersebut bertanggung jawab kepada{' '}
                  <strong>{displayValues.atasanJabatan}.</strong>
                </div>
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>3.2</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Pekerja terikat dan berkewajiban untuk melaksanakan tugas Pekerjaan yang telah
                disepakati dengan sebaik-baiknya sesuai dengan kecakapan dan kemampuannya.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>3.3</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Untuk kepentingan pelaksanaan tugas Pekerjaan dan atau untuk kepentingan aktivitas
                Perusahaan (dalam hal ini termasuk usaha efisiensi Perusahaan) dan atau dalam rangka
                pembinaan Pekerja, atasan atau pimpinan Perusahaan berhak mengatur pembagian tugas
                kerja sesuai dengan kemampuannya dengan cara memindahkan Pekerja dari suatu jenis
                Pekerjaan / tempat / seksi / bagian / divisi ke jenis Pekerjaan / tempat / seksi /
                bagian / divisi lain, dalam jaringan perusahaan dan Pekerja bersedia sepenuhnya
                mematuhi penugasan tersebut di atas.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>3.4</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Anda akan diberikan rincian tugas dan tanggung jawab berkenaan dengan jabatan yang
                anda tempati. Adapun rincian tugas dan tanggungjawab tersebut dapat berubah dari
                waktu ke waktu dan sepenuhnya merupakan kewenangan dari perusahaan.
              </td>
            </tr>
          </tbody>
        </table>

        {/* PASAL 4 */}
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '2px' }}>PASAL 4</div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '22px' }}>
          Hari dan Waktu Kerja
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '6px' }}>4.1</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '6px', textAlign: 'justify' }}>
                Hari dan waktu kerja Pekerja mengikuti jadwal yang diatur dalam Peraturan Perusahaan
                yang berlaku di Perusahaan.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '6px' }}>4.2</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '6px', textAlign: 'justify' }}>
                Dalam hal dan kondisi tertentu sesuai dengan kebutuhan kegiatan operasi Perusahaan,
                Perusahaan akan mengadakan penyesuaian dan atau pengaturan kembali waktu dan jadwal
                kerja tersebut di atas dan Pekerja bersedia dan dapat menerima pengaturan tersebut.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '6px' }}>4.3</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '6px', textAlign: 'justify' }}>
                Untuk pelaksanaan dari penyesuaian dan pengaturan tersebut di atas, Perusahaan akan
                memberitahukan dengan tenggang waktu yang cukup memadai kepada Pekerja.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '6px' }}>4.4</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '6px', textAlign: 'justify' }}>
                Bilamana Perusahaan menganggap perlu karena adanya tugas Pekerjaan yang sifatnya
                mendesak untuk diselesaikan, Pekerja diminta kesediaannya untuk menyelesaikan
                pekerjaannya hingga selesai.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>4.5</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Anda setuju untuk bekerja keras dengan penuh kesungguhan dan dengan kemampuan,
                pengalaman dan potensi yang anda miliki, untuk melakukan segala pekerjaan yang
                dibutuhkan dan dianggap baik serta bermanfaat bagi Perusahaan. Seluruh tugas dan
                kewajiban harus dilaksanakan baik di perusahaan ataupun di tempat lain yang
                disesuaikan dengan kebutuhan, peluang, serta bisnis dari perusahaan.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* HALAMAN 3 */}
      <div
        className="pkwt-page bg-white shadow-lg mx-auto"
        style={pageBaseStyle}
      >
        {/* PASAL 5 */}
        <div
          style={{
            textAlign: 'center',
            fontWeight: 700,
            marginTop: '12px',
            marginBottom: '2px',
          }}
        >
          PASAL 5
        </div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '22px' }}>
          Hubungan Kerja
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
            marginBottom: '22px',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '14px' }}>5.1.</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Selama hubungan kerja dengan Perusahaan, Pekerja wajib mematuhi dan melaksanakan
                segala peraturan yang berlaku di Perusahaan.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>5.2.</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Pekerja wajib menjunjung tinggi Visi, Misi dan Nilai-nilai perusahaan yang merupakan
                Visi, Misi dan nilai-nilai yang mengikat setiap Pekerja yang bekerja di jaringan
                perusahaan secara global, termasuk di Perusahaan dalam menghadapi tantangan etika
                dan hukum dalam pekerjaan sehari-hari.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>5.3.</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Pekerja akan merahasiakan segala sesuatu yang dapat dianggap sebagai rahasia
                Perusahaan dalam arti yang seluas-luasnya dalam pengertian hukum dan menjaga
                kerahasiaan pendapatan Pekerja.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>5.4.</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Untuk pelanggaran dalam Pasal 5.1, 5.2, 5.3 dan 5.4 tersebut di atas, Perusahaan
                berhak untuk menuntut secara hukum (pidana) dan atau pengganti kerugian tertentu
                yang telah diderita sebenarnya oleh Perusahaan (perdata), disamping sanksi-sanksi
                lainnya sesuai dengan ketentuan perundang- undangan yang berlaku.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>5.5.</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Setiap waktu Perusahaan boleh mengadakan beberapa program, yang mungkin memberikan
                manfaat yang tidak terikat dalam perjanjian kerja. Program semacam ini sewaktu-waktu
                dapat diubah, ditunda atau tidak dilanjutkan berdasarkan kebijaksanaan Perusahaan
                yang sifatnya mutlak.
              </td>
            </tr>
          </tbody>
        </table>

        {/* PASAL 6 */}
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '2px' }}>PASAL 6</div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '20px' }}>
          Upah, Tunjangan dan Fasilitas
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
            marginBottom: '28px',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '14px' }}>6.1.</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Upah bulanan anda adalah{' '}
                <strong>
                  IDR{' '}
                  {displayValues.gajiStr ? (
                    <span style={{ borderBottom: '1px solid #000', padding: '0 4px' }}>
                      {displayValues.gajiStr}
                    </span>
                  ) : (
                    <span
                      style={{
                        display: 'inline-block',
                        minWidth: '105px',
                        borderBottom: '1px solid #000',
                      }}
                    >
                      &nbsp;
                    </span>
                  )}
                </strong>
                ,- net ({displayValues.gajiWords || '..........................................'})
                Upah tersebut terdiri dari gaji pokok.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>6.2.</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Waktu dan cara pembayaran upah bulanan dan tunjangan-tunjangan adalah
                selambat-lambatnya pada akhir bulan kalender setiap bulannya dengan cara transfer ke
                rekening atas nama Pekerja. Penghitungan upah setiap bulannya dihitung dari tanggal{' '}
                <strong>{displayValues.tanggalCutoffMulai}</strong> sampai{' '}
                <strong>{displayValues.tanggalCutoffSelesai}</strong> setiap bulannya.
              </td>
            </tr>
          </tbody>
        </table>

        {/* PASAL 7 */}
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '2px' }}>PASAL 7</div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '20px' }}>
          Penilaian Prestasi Kerja
        </div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '14px' }}>7.1</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Perusahaan akan melakukan Penilaian Prestasi Kerja sekurang-kurangnya satu kali
                dalam setahun. Peraturan dan Pedoman pelaksanaan Penilaian Prestasi Kerja diatur
                secara tersendiri.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>7.2</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Penilaian atas keberhasilan Perusahaan sangat tergantung pada mutu pekerjaan dari
                Pekerja. Apabila Pekerja menunjukkan prestasi kerja di bawah standard yang
                ditentukan, maka Perusahaan akan memberikan kesempatan kepada Pekerja untuk
                memperbaiki prestasi kerjanya.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* HALAMAN 4 */}
      <div
        className="pkwt-page bg-white shadow-lg mx-auto"
        style={pageBaseStyle}
      >
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
            marginBottom: '24px',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '14px' }}>7.3</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Perusahaan berhak mengeluarkan Surat Peringatan I, II dan III yang masing-masing
                berlaku selama 6 (enam) bulan kepada Pekerja apabila Pekerja tidak menunjukkan adanya
                perbaikan dalam prestasi kerjanya.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>7.4</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Apabila Pekerja mendapat penilaian di bawah rata-rata dalam masa kontrak dan atau
                selama dua kali berturut-turut dan atau setelah mendapatkan Surat Peringatan selama
                tiga kali, maka Perusahaan berhak melakukan proses pemutusan hubungan kerja terhadap
                Pekerja.
              </td>
            </tr>
          </tbody>
        </table>

        {/* PASAL 8 */}
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '2px' }}>PASAL 8</div>
        <div style={{ textAlign: 'center', fontWeight: 700, marginBottom: '20px' }}>Penutup</div>

        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '10.5pt',
            lineHeight: '1.45',
            marginBottom: '18px',
          }}
        >
          <tbody>
            <tr>
              <td style={{ width: '32px', verticalAlign: 'top', paddingBottom: '14px' }}>8.1</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Jika terjadi perselisihan yang timbul dalam hubungan kerja ini, kedua belah pihak
                sepakat akan mengusahakan penyelesaian secara musyawarah kekeluargaan.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>8.1</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Apabila penyelesaian secara musyawarah kekeluargaan tidak dapat diselesaikan, maka
                kedua belah pihak sepakat menyerahkan masalahnya ke instansi yang bertanggung jawab
                di bidang ketenagakerjaan sebagai langkah terakhir.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>8.3</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Perjanjian Kerja Waktu Tertentu ini dibuat dalam rangkap 2 (dua) dan masing-masing
                mempunyai kekuatan hukum yang sama.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px' }}>8.4</td>
              <td style={{ verticalAlign: 'top', paddingBottom: '14px', textAlign: 'justify' }}>
                Ketentuan-ketentuan dalam Perjanjian ini tidak dapat diubah atau diganti kecuali
                secara tertulis dan ditandatangani oleh Perusahaan dan Pekerja.
              </td>
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>8.5</td>
              <td style={{ verticalAlign: 'top', textAlign: 'justify' }}>
                Hal-hal yang belum ditetapkan dalam Perjanjian ini akan mengacu kepada Peraturan
                Perusahaan dan Undang-undang Ketenagakerjaan yang berlaku.
              </td>
            </tr>
          </tbody>
        </table>

        <p style={{ margin: '0 0 22px 0', textAlign: 'justify' }}>
          Bilamana semua hal yang tercantum dalam perjanjian kerja ini telah sepenuhnya anda pahami
          dari segi syarat dan kondisi berkenaan dengan pekerjaan anda, tolong tandatangani
          perjanjian ini secara rangkap dua, satu aslinya untuk anda dan satu salinan lagi untuk
          dikembalikan kepada kami dalam waktu 5 hari dari tanggal perjanjian kerja ini dan bilamana
          melampaui tanggal tersebut maka &nbsp;ini tidak berlaku lagi
        </p>

        {/* Tanda Tangan */}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10.5pt' }}>
          <tbody>
            <tr>
              <td style={{ width: '58%', verticalAlign: 'top', fontWeight: 700 }}>
                PIHAK PERUSAHAAN:
              </td>
              <td style={{ width: '42%', verticalAlign: 'top', fontWeight: 700 }}>
                PIHAK KARYAWAN:
              </td>
            </tr>
            <tr>
              <td style={{ height: '90px' }} />
              <td style={{ height: '90px' }} />
            </tr>
            <tr>
              <td style={{ verticalAlign: 'top' }}>
                <div>{displayValues.direkturNama}</div>
                <div>{displayValues.direkturJabatan}</div>
                <div>
                  Tanggal:{' '}
                  {displayValues.tanggalTtdPerusahaan ? displayValues.tanggalTtdPerusahaan : ''}
                </div>
              </td>
              <td style={{ verticalAlign: 'top' }}>
                <div>
                  {displayValues.namaKaryawan ? (
                    <span>{displayValues.namaKaryawan} (pekerja)</span>
                  ) : (
                    <span>
                      <span
                        style={{
                          display: 'inline-block',
                          width: '130px',
                          borderBottom: '1px solid #000',
                          marginRight: '4px',
                        }}
                      >
                        &nbsp;
                      </span>
                      (pekerja)
                    </span>
                  )}
                </div>
                <div>
                  Tanggal:{' '}
                  {displayValues.tanggalTtdKaryawan ? displayValues.tanggalTtdKaryawan : ''}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[1440px] h-[94vh] bg-slate-100 rounded-2xl shadow-2xl border border-slate-300 overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 sm:px-5 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <FileSignature size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">
                Surat Perjanjian Kerja Waktu Tertentu (PKWT) — NMSA
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                Format 4 halaman A4 sesuai template resmi • Untuk mendaftarkan karyawan baru atau cetak ulang
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {onBackToAddForm && (
              <button
                type="button"
                onClick={onBackToAddForm}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition cursor-pointer border border-white/15"
              >
                <ArrowLeft size={14} />
                <span>Kembali</span>
              </button>
            )}
            {onRegisterNewWorker && !selectedWorkerId && !isBlankMode && (
              <button
                type="button"
                onClick={() => {
                  onRegisterNewWorker({
                    name: form.namaKaryawan.trim(),
                    role: form.posisi.trim() || 'Staff HO',
                    division: form.division.trim() || undefined,
                    phoneNumber: form.phoneNumber.trim() || undefined,
                    privateProfile: {
                      nikKtp: form.noKtp.trim(),
                      jenisKelamin:
                        form.jenisKelamin.toLowerCase().includes('perempuan')
                          ? 'Perempuan'
                          : form.jenisKelamin.toLowerCase().includes('laki')
                          ? 'Laki-laki'
                          : '',
                      tempatLahir: form.tempatLahir.trim(),
                      tanggalLahir: form.tanggalLahir,
                      alamatKtp: form.alamatKtp.trim(),
                      tanggalMasuk: form.tanggalMulai,
                      statusKepegawaian: 'Kontrak',
                      gajiPokok: Number(form.gajiPokok) || 0,
                    },
                  });
                }}
                disabled={!form.namaKaryawan.trim() || isSavingWorker}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-600 text-white text-xs font-bold transition cursor-pointer shadow-xs"
                title={
                  onboardingDraft
                    ? 'Simpan & daftarkan karyawan baru ke Firebase + simpan data diri/gaji privat ke server'
                    : 'Masukkan data ini ke formulir Tambah Karyawan HO'
                }
              >
                {isSavingWorker ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <UserPlus size={14} />
                )}
                <span>
                  {isSavingWorker
                    ? 'Menyimpan...'
                    : onboardingDraft
                    ? 'Simpan & Daftarkan Karyawan'
                    : 'Daftarkan Karyawan Baru'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadWord}
              disabled={isExportingDocx}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 text-white text-xs font-bold transition cursor-pointer shadow-xs"
              title="Unduh file Microsoft Word (.docx) 4 halaman A4 untuk dikirim ke HRD"
            >
              {isExportingDocx ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileText size={14} />
              )}
              <span>Unduh Word (.docx)</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition cursor-pointer shadow-xs"
              title="Unduh langsung file PDF 4 halaman A4"
            >
              <Download size={14} />
              <span>Unduh PDF</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer shadow-xs"
              title="Cetak langsung ke printer"
            >
              <Printer size={14} />
              <span>Cetak</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
              aria-label="Tutup"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Main Split Content */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* LEFT: Form Editor */}
          <div className="w-full lg:w-[400px] xl:w-[430px] bg-white border-r border-slate-200 overflow-y-auto p-4 space-y-4 shrink-0">
            {/* Mode Switch */}
            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setIsBlankMode(false)}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  !isBlankMode
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Isi Data Karyawan
              </button>
              <button
                type="button"
                onClick={() => setIsBlankMode(true)}
                className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  isBlankMode
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Template Kosong
              </button>
            </div>

            {!isBlankMode && (
              <>
                {/* Onboarding Banner (ketika datang dari Tambah Karyawan HO) atau Pilih Karyawan */}
                {onboardingDraft ? (
                  <div className="space-y-1 p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-indigo-900 flex items-center gap-1.5">
                        <UserPlus size={13} className="text-indigo-600" />
                        Pendaftaran Karyawan Baru
                      </span>
                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-white text-indigo-800 border border-indigo-200">
                        {onboardingDraft.id}
                        {onboardingDraft.employeeNumber ? ` • ${onboardingDraft.employeeNumber}` : ''}
                      </span>
                    </div>
                    <p className="text-[10px] text-indigo-800 leading-relaxed">
                      Lengkapi form PKWT di bawah, unduh <strong>Word (.docx)</strong> / <strong>PDF</strong> jika perlu dikirim ke HRD, lalu klik <strong>Simpan &amp; Daftarkan Karyawan</strong>.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                        <FileText size={12} className="text-indigo-600" />
                        Pilih Karyawan / Karyawan Baru
                      </label>
                      <button
                        type="button"
                        onClick={() => loadWorkerIntoContract(null)}
                        className="text-[10px] font-bold text-indigo-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw size={10} />
                        Reset Baru
                      </button>
                    </div>
                    <select
                      value={selectedWorkerId}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          loadWorkerIntoContract(null);
                        } else {
                          const found = workers.find((w) => w.id === val) || null;
                          loadWorkerIntoContract(found);
                        }
                      }}
                      className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    >
                      <option value="">-- Karyawan Baru (Ketik Manual) --</option>
                      {workers
                        .slice()
                        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({w.id} — {w.role || 'Staff HO'})
                          </option>
                        ))}
                    </select>
                    {isLoadingPrivate && (
                      <div className="flex items-center gap-1.5 text-[10px] text-indigo-700">
                        <Loader2 size={11} className="animate-spin" />
                        <span>Mengambil NIK, alamat &amp; gaji dari server privat...</span>
                      </div>
                    )}
                    {!isLoadingPrivate && privateNotice && (
                      <div className="flex items-center gap-1 text-[10px] text-amber-800">
                        <Lock size={10} className="shrink-0" />
                        <span>{privateNotice}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Nomor & Tanggal */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                      Nomor Surat
                    </label>
                    <input
                      type="text"
                      value={form.nomorSurat}
                      onChange={(e) => updateField('nomorSurat', e.target.value)}
                      placeholder="Kosongkan / isi No."
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                      Tanggal Surat
                    </label>
                    <input
                      type="date"
                      value={form.tanggalPerjanjian}
                      onChange={(e) => updateField('tanggalPerjanjian', e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                {/* Pihak Kedua / Karyawan */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
                    Pihak Kedua (Data Karyawan)
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                      Nama Lengkap
                    </label>
                    <input
                      type="text"
                      value={form.namaKaryawan}
                      onChange={(e) => updateField('namaKaryawan', e.target.value)}
                      placeholder="Nama sesuai KTP"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Jenis Kelamin
                      </label>
                      <select
                        value={form.jenisKelamin}
                        onChange={(e) => updateField('jenisKelamin', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      >
                        <option value="">Pilih</option>
                        <option value="Laki - Laki">Laki - Laki</option>
                        <option value="Perempuan">Perempuan</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        No. KTP
                      </label>
                      <input
                        type="text"
                        value={form.noKtp}
                        onChange={(e) => updateField('noKtp', e.target.value)}
                        placeholder="16 digit NIK"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Tempat Lahir
                      </label>
                      <input
                        type="text"
                        value={form.tempatLahir}
                        onChange={(e) => updateField('tempatLahir', e.target.value)}
                        placeholder="Kota"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Tanggal Lahir
                      </label>
                      <input
                        type="date"
                        value={form.tanggalLahir}
                        onChange={(e) => updateField('tanggalLahir', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                      Alamat KTP
                    </label>
                    <textarea
                      rows={2}
                      value={form.alamatKtp}
                      onChange={(e) => updateField('alamatKtp', e.target.value)}
                      placeholder="Alamat lengkap sesuai KTP"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs resize-none focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Posisi / Jabatan (Pasal 3)
                      </label>
                      <input
                        type="text"
                        value={form.posisi}
                        onChange={(e) => updateField('posisi', e.target.value)}
                        placeholder="Mis. Staff Keuangan"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        No. WA (untuk daftar baru)
                      </label>
                      <input
                        type="text"
                        value={form.phoneNumber}
                        onChange={(e) => updateField('phoneNumber', e.target.value)}
                        placeholder="08xxxxxxxxxx"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Jangka Waktu & Upah */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    Jangka Waktu &amp; Upah (Pasal 2 &amp; 6)
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Mulai
                      </label>
                      <input
                        type="date"
                        value={form.tanggalMulai}
                        onChange={(e) => updateField('tanggalMulai', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1.5 text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Selesai
                      </label>
                      <input
                        type="date"
                        value={form.tanggalSelesai}
                        onChange={(e) => updateField('tanggalSelesai', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1.5 text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Jangka Waktu
                      </label>
                      <input
                        type="text"
                        value={form.durasiKontrak}
                        onChange={(e) => updateField('durasiKontrak', e.target.value)}
                        placeholder="Otomatis"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500 -mt-1">
                    Jangka waktu terhitung otomatis dari tanggal Mulai &amp; Selesai (kosong bila tanggal belum diisi).
                  </p>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                      Upah Bulanan Net / Gaji Pokok (IDR)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={form.gajiPokok > 0 ? form.gajiPokok.toLocaleString('id-ID') : ''}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/[^0-9]/g, '');
                        updateField('gajiPokok', digits ? Number(digits) : 0);
                      }}
                      placeholder="Contoh: 6.000.000"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    {form.gajiPokok > 0 && (
                      <div className="text-[10px] text-emerald-700 italic mt-1">
                        Terbilang: ({terbilangRupiah(form.gajiPokok)})
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Cut-off Awal
                      </label>
                      <input
                        type="text"
                        value={form.tanggalCutoffMulai}
                        onChange={(e) => updateField('tanggalCutoffMulai', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Cut-off Akhir
                      </label>
                      <input
                        type="text"
                        value={form.tanggalCutoffSelesai}
                        onChange={(e) => updateField('tanggalCutoffSelesai', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Pihak Pertama */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Pihak Pertama &amp; Penanda Tangan
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Nama Direktur
                      </label>
                      <input
                        type="text"
                        value={form.direkturNama}
                        onChange={(e) => updateField('direkturNama', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Jabatan
                      </label>
                      <input
                        type="text"
                        value={form.direkturJabatan}
                        onChange={(e) => updateField('direkturJabatan', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Tgl TTD Perusahaan
                      </label>
                      <input
                        type="date"
                        value={form.tanggalTtdPerusahaan}
                        onChange={(e) => updateField('tanggalTtdPerusahaan', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Tgl TTD Karyawan
                      </label>
                      <input
                        type="date"
                        value={form.tanggalTtdKaryawan}
                        onChange={(e) => updateField('tanggalTtdKaryawan', e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            {isBlankMode && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Mode <strong>Template Kosong</strong> siap dicetak (4 halaman A4) untuk diisi
                manual dengan tulisan tangan saat pendaftaran karyawan baru.
              </div>
            )}
          </div>

          {/* RIGHT: Live 4-Page A4 Preview */}
          <div className="flex-1 min-w-0 bg-slate-200/80 flex flex-col overflow-hidden">
            {/* Zoom Controls */}
            <div className="px-4 py-2 bg-white/80 border-b border-slate-200 flex items-center justify-between text-xs shrink-0">
              <span className="font-semibold text-slate-700">
                Pratinjau 4 Halaman A4 (Format Resmi PKWT PT. NMSA)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
                  className="p-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  title="Perkecil"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="font-mono text-[11px] font-bold text-slate-700 min-w-[42px] text-center">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.2, Number((z + 0.1).toFixed(2))))}
                  className="p-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  title="Perbesar"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 sm:p-6">
              <div
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'top center',
                  width: '210mm',
                  margin: '0 auto',
                }}
              >
                <div ref={previewContainerRef} className="space-y-6">
                  {renderPages()}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
