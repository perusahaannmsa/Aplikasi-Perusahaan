import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Submission, SubmissionItem, PaymentMethod, REQUIRED_TRANSACTION_DOCS, Project, ProjectRabItem, CicilanPaymentRecord, BupotExemptCompany, Pph23CompanyRule } from '../types';
import { 
  googleDriveLogin, 
  getStoredGoogleDriveToken, 
  setGoogleDriveToken, 
  getConnectedDrives,
  ensureValidDriveToken,
  getOrRenewDriveToken,
  getActiveGoogleDriveAccount,
  executeDriveApiWithAutoRefresh,
  ensureGoogleDriveFileSharing,
  triggerGoogleDriveAutoRefresh
} from '../firebase';
import { DriveAccountsManager } from './DriveAccountsManager';
import { SppdIntegration, SppdRecord } from './SppdIntegration';
import { Trash2, Plus, ArrowLeft, Save, AlertCircle, Sparkles, Cloud, Loader2, FileText, Coins, FileUp, ExternalLink, GitBranch, X, Calculator, Percent, Tag, Receipt, CalendarX, CalendarCheck, AlertTriangle, Calendar, CheckSquare, Clock, FolderKanban, Building2, CheckCircle2, ChevronDown, ChevronUp, Eye, Info, Layers, Check, ShieldCheck, ShieldOff, RotateCcw } from 'lucide-react';
import { generateF1PdfBytes, generateF2PdfBytes, formatDateIndonesian, convertImageToPdf, formatRupiah, analyzeVolumeInput, checkIsHolidayOrWeekend, getNextWorkday, getPreviousWorkday, formatDateWithDayIndonesian, getDefaultTransactionDate, HolidayCheckResult, calculateTaxDueDate } from '../utils';
import {
  addCompanyToBupotExemptList,
  addCompanyToPph23ObligatedList,
  findBupotExemptCompanyMatch,
  findPph23ObligatedCompanyMatch,
  removeCompanyMatchFromList,
} from '../utils/bupotExemption';
import { areNamesSimilar, toTitleCase } from '../utils/nameConsolidation';
import {
  PettyCashCustodiansConfig,
  loadPettyCashCustodians,
  getCustodiansForJenis
} from '../utils/pettyCashCustodians';
import { 
  findDuplicateItemIndices, 
  removeDuplicateItems, 
  findPotentialDuplicateSubmissions, 
  DuplicateSubmissionMatch,
  normalizeText 
} from '../utils/duplicateDetector';
import {
  normalizeSignerCompanyId,
  resolveCompanySignerBundle,
} from '../utils/companySigners';

interface SubmissionFormProps {
  initialSubmission?: Submission | null;
  userProfile?: any;
  submissions?: Submission[];
  projects?: Project[];
  projectRab?: ProjectRabItem[];
  onSave: (submission: Submission) => Promise<void> | void;
  onCancel: () => void;
  pettyCashHolders?: string[];
  custodiansConfig?: PettyCashCustodiansConfig;
  onOpenManageHolders?: () => void;
  onOpenConsolidateModal?: () => void;
  bupotExemptCompanies?: BupotExemptCompany[];
  pph23ObligatedCompanies?: Pph23CompanyRule[];
  onSaveBupotExemptCompanies?: (updated: BupotExemptCompany[], deletedId?: string) => void;
  onSavePph23Classification?: (params: {
    obligated: Pph23CompanyRule[];
    exempt: BupotExemptCompany[];
    deletedObligatedId?: string;
    deletedExemptId?: string;
  }) => void;
}

const COMMON_NAMES = {
  dibuatOleh: ['Nur Wahyudi', 'Indra Wijaya', 'Sri Utami'],
  disetujuiOleh: ['Harijon', 'Andi Nursyam Halid', 'Tanpa Disetujui'],
  diverifikasiOleh: ['Andi Muhammad Rifki', 'Andi Nursyam Halid', 'Sri Ekowati', 'Andi Rifki Naufal'],
  disetujuiOleh2: ['Harijon', 'Andi Nursyam Halid'],
  dibukukanOleh: ['Sri Ekowati', 'Dewi Lestari'],
  mengetahuiOleh: ['ABDUL AZIZ HALID', 'Andi Muhammad Rifki'],
  lokasi: ['Lt. 1', 'Lt. 2', 'Lt. 3', 'Gedung Utama', 'Gudang Utama'],
  jenisPengajuan: [
    'Pinjaman Karyawan',
    'Pinjaman Sementara',
    'Pinjaman Perusahaan',
    'Pinjaman ANH',
    'Pinjaman NH',
    'Pinjaman SHIRON',
    'Pinjaman IPN',
    'Hutang Pihak Ketiga',
    'Hutang Pribadi',
    'Talangan Gaji',
    'Petty Cash Lapangan',
    'Petty Cash Kantor Pusat',
    'Biaya Gaji',
    'Biaya Operasional',
    'Biaya Perjalanan Dinas (SPPD)',
    'Pemeliharaan AC',
    'Perlengkapan Kantor',
    'Transportasi'
  ],
  penerima: ['SRI EKOWATI', 'MANDIRI STATIONERY', 'CV ABADI TEKNIK', 'PRATAMA SECURITY', 'KANTIN SEHAT', 'SURYO PRANOTO', 'MUHAMMAD AKBAR']
};

const extractGoogleDriveFileId = (url: string): string | null => {
  if (!url) return null;
  const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) {
    return dMatch[1];
  }
  const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) {
    return idMatch[1];
  }
  return null;
};

// ═════════ GOOGLE DRIVE DIR HIERARCHY HELPER ACTIONS ═════════
const getOrCreateFolder = async (_token: string, name: string, parentId: string): Promise<string> => {
  const cleanName = name.trim();
  const cleanSearchName = cleanName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const query = `name = '${cleanSearchName}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;
  
  return executeDriveApiWithAutoRefresh(async (token) => {
    console.log(`[Drive API] Searching folder: "${cleanName}" under parent "${parentId}"`);
    const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType)`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (searchRes.status === 401) {
      throw new Error('UNAUTHORIZED_401'); // Automatically triggers fresh token acquisition in wrapper
    }

    if (!searchRes.ok) {
      throw new Error(`Gagal mencari folder '${cleanName}': ${searchRes.statusText}`);
    }

    const data = await searchRes.json();
    if (data.files && data.files.length > 0) {
      console.log(`[Drive API] Folder found: "${cleanName}" with ID: ${data.files[0].id}`);
      return data.files[0].id;
    }

    console.log(`[Drive API] Folder NOT found. Creating folder: "${cleanName}" under parent "${parentId}"`);

    const createResSyst = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    });

    if (createResSyst.status === 401) {
      throw new Error('UNAUTHORIZED_401'); // Automatically triggers fresh token acquisition in wrapper
    }

    if (!createResSyst.ok) {
      const errText = await createResSyst.text();
      throw new Error(`Gagal membuat folder '${cleanName}': ${errText}`);
    }

    const createdData = await createResSyst.json();
    console.log(`[Drive API] Folder created: "${cleanName}" with ID: ${createdData.id}`);
    return createdData.id;
  }, { actionName: `getOrCreateFolder(${cleanName})` });
};

const findExistingFolder = async (_token: string, name: string, parentId: string): Promise<string | null> => {
  const cleanName = name.trim();
  const cleanSearchName = cleanName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const query = `name = '${cleanSearchName}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;
  
  return executeDriveApiWithAutoRefresh(async (token) => {
    const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (searchRes.status === 401) throw new Error('UNAUTHORIZED_401');
    if (!searchRes.ok) return null;
    const data = await searchRes.json();
    return (data.files && data.files.length > 0) ? data.files[0].id : null;
  }, { actionName: `findExistingFolder(${cleanName})` });
};

const searchChildFolders = async (_token: string, parentId: string): Promise<Array<{ id: string; name: string }>> => {
  const query = `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  return executeDriveApiWithAutoRefresh(async (token) => {
    const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (searchRes.status === 401) throw new Error('UNAUTHORIZED_401');
    if (!searchRes.ok) return [];
    const data = await searchRes.json();
    return data.files || [];
  }, { actionName: `searchChildFolders(${parentId})` });
};

const parseCompanyAndSequence = (kodeStr: string): { company: string; customFolderKode: string } => {
  const clean = (kodeStr || '').trim();
  const upperClean = clean.toUpperCase();
  
  let company = 'nmsa'; // Default company
  
  // 1. If it explicitly contains "NMSA" anywhere, company is "nmsa"
  if (upperClean.includes('NMSA')) {
    company = 'nmsa';
  } else {
    const parts = clean.split(/[\s/\\_-]+/);
    if (parts.length > 0) {
      const p0 = parts[0].toUpperCase();
      const isPrefix = ['BKK', 'BKM', 'INV', 'T', 'VOUCHER', 'LPJ'].includes(p0);
      if (isPrefix && parts.length >= 2) {
        const potentialComp = parts[1].toLowerCase();
        const isNumeric = /^\d+$/.test(potentialComp);
        const isMonthNumeral = ['i','ii','iii','iv','v','vi','vii','viii','ix','x','xi','xii'].includes(potentialComp);
        const isTooShortOrLong = potentialComp.length < 2 || potentialComp.length > 15;
        if (!isNumeric && !isMonthNumeral && !isTooShortOrLong) {
          company = potentialComp;
        } else {
          company = 'nmsa';
        }
      } else if (!isPrefix) {
        const p0Lower = parts[0].toLowerCase();
        const isNumeric = /^\d+$/.test(p0Lower);
        const isTooShortOrLong = p0Lower.length < 2 || p0Lower.length > 15;
        if (!isNumeric && !isTooShortOrLong) {
          company = p0Lower;
        } else {
          company = 'nmsa';
        }
      }
    }
  }

  company = company.replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!company || /^\d+$/.test(company)) {
    company = 'nmsa';
  }

  // To build customFolderKode:
  const partsForFolder = clean.split(/[\s/\\_-]+/);
  let prefix = 'BKK';
  let seq = '';
  if (partsForFolder.length > 0) {
    const p0 = partsForFolder[0].toUpperCase();
    if (['BKK', 'BKM', 'INV', 'T', 'VOUCHER', 'LPJ'].includes(p0)) {
      prefix = p0;
      seq = partsForFolder[partsForFolder.length - 1] || '';
    } else {
      prefix = 'BKK';
      seq = partsForFolder[partsForFolder.length - 1] || '';
    }
  }
  const cleanSeq = (seq || '').toUpperCase();
  const customFolderKode = `${prefix}-${company.toUpperCase()}-${cleanSeq}`;

  return {
    company,
    customFolderKode
  };
};

const getOrCreateFolderHierarchy = async (
  token: string,
  company: string,
  year: string,
  month: string,
  day: string,
  jenisPengajuan: string,
  dibayarkanKepada: string
): Promise<string> => {
  // 1. Get or create 'Voucher-APP' under 'root'
  const rootId = 'root';
  const voucherAppId = await getOrCreateFolder(token, 'Voucher-APP', rootId);
  
  // 2. Get or create company folder under 'Voucher-APP'
  const companyId = await getOrCreateFolder(token, company, voucherAppId);

  // 3. Get or create year folder under company folder
  const yearId = await getOrCreateFolder(token, year, companyId);
  
  // 4. Get or create month folder under year folder
  const monthId = await getOrCreateFolder(token, month, yearId);
  
  // 5. Get or create day folder under month folder
  const dayId = await getOrCreateFolder(token, day, monthId);

  // 6. Get or create custom transaction folder under day folder named (Jenis_Pengajuan - Dibayarkan_Kepada)
  const cleanJenis = (jenisPengajuan || 'Pengajuan').trim().replace(/[\/\\?%*:|"<>.]/g, '');
  const cleanPenerima = (dibayarkanKepada || 'Penerima').trim().replace(/[\/\\?%*:|"<>.]/g, '');
  const txFolderName = `Pembayaran-${cleanJenis}+${cleanPenerima}`;

  const txFolderId = await getOrCreateFolder(token, txFolderName, dayId);
  
  return txFolderId;
};

const getOrCreatePettyCashFolderHierarchy = async (
  token: string,
  custodian: string,
  year: string,
  month: string,
  day: string
): Promise<string> => {
  // 1. Get or create 'Voucher-APP' under 'root'
  const rootId = 'root';
  const voucherAppId = await getOrCreateFolder(token, 'Voucher-APP', rootId);
  
  // 2. Get or create 'Petty Cash' folder under 'Voucher-APP'
  const pettyCashId = await getOrCreateFolder(token, 'Petty Cash', voucherAppId);

  // 3. Get or create custodian folder under 'Petty Cash' folder
  const cleanCustodian = (custodian || 'Pemegang Petty Cash').trim().replace(/[\/\\?%*:|"<>.]/g, '');
  const custodianId = await getOrCreateFolder(token, cleanCustodian, pettyCashId);
  
  // 4. Get or create year folder under custodian folder
  const yearId = await getOrCreateFolder(token, year, custodianId);
  
  // 5. Get or create month folder under year folder
  const monthId = await getOrCreateFolder(token, month, yearId);
  
  // 6. Get or create day folder under month folder
  const dayId = await getOrCreateFolder(token, day, monthId);

  return dayId;
};

// Helper to extract { romanMonth, yy } from any BKK voucher code
const parseBkkMonthYear = (bkkCode: string): { romanMonth: string; yy: string } | null => {
  if (!bkkCode) return null;
  const match = bkkCode.trim().match(/BKK[ -]*[A-Z0-9]+[\/\-]([IVXLCDM]+)[\/\-](\d{2})[\/\-]\d+/i);
  if (match) {
    return {
      romanMonth: match[1].toUpperCase(),
      yy: match[2]
    };
  }
  return null;
};

// Helper to get roman month and 2-digit year from ISO date YYYY-MM-DD
const getDateMonthYearInfo = (dateStr: string): { romanMonth: string; yy: string } | null => {
  if (!dateStr) return null;
  const parts = dateStr.split('-');
  if (parts.length !== 3) return null;
  const monthIdx = parseInt(parts[1], 10);
  const romanMonths = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const romanMonth = romanMonths[monthIdx - 1];
  if (!romanMonth) return null;
  const yy = parts[0].substring(parts[0].length - 2);
  return { romanMonth, yy };
};

// Check if kode is out of sync with tanggal's month/year (e.g. kode has Roman month X for Oct, but tanggal is in Sept)
const isKodeOutOfSyncWithDate = (currentKode: string, targetDate: string): boolean => {
  if (!targetDate || !currentKode) return false;
  const dateInfo = getDateMonthYearInfo(targetDate);
  const kodeInfo = parseBkkMonthYear(currentKode);
  if (!dateInfo || !kodeInfo) return false;
  return dateInfo.romanMonth !== kodeInfo.romanMonth || dateInfo.yy !== kodeInfo.yy;
};

// Helper to auto-generate monthly dynamic accounting voucher codes based on Company name, month, and year.
const generateAutoKode = (targetDate: string, compCode: string, allSubmissions: Submission[], currentId?: string): string => {
  if (!targetDate) return '';
  
  const dateParts = targetDate.split('-');
  if (dateParts.length !== 3) return '';
  const yearStr = dateParts[0];
  const monthIdx = parseInt(dateParts[1], 10);
  
  const romanMonths = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const romanMonth = romanMonths[monthIdx - 1] || 'I';
  
  // 2 digit year
  const yy = yearStr.substring(yearStr.length - 2);
  const cleanComp = (compCode || 'NMSA').toUpperCase();
  
  let maxSeq = 1000; // Next starts at 1001 (maxSeq + 1)
  
  // Flexible match for standard BKK patterns (slash, hyphen, optional spaces)
  const pattern = new RegExp(`^BKK[ -]*(?:${cleanComp}|[A-Z0-9]+)[\\/\\-]${romanMonth}[\\/\\-]${yy}[\\/\\-](\\d+)$`, 'i');

  allSubmissions.forEach(sub => {
    if (currentId && sub.id === currentId) return;
    const subKode = sub.kode;
    if (!subKode) return;
    
    const match = subKode.trim().match(pattern);
    if (match) {
      const seqVal = parseInt(match[1], 10);
      if (!isNaN(seqVal)) {
        if (seqVal > maxSeq) {
          maxSeq = seqVal;
        }
      }
    }
  });
  
  const nextSeq = maxSeq + 1;
  return `BKK-${cleanComp}/${romanMonth}/${yy}/${nextSeq}`;
};

export const SubmissionForm: React.FC<SubmissionFormProps> = ({
  initialSubmission,
  userProfile,
  submissions = [],
  projects = [],
  projectRab = [],
  onSave,
  onCancel,
  pettyCashHolders = [],
  custodiansConfig: custodiansConfigProp,
  onOpenManageHolders,
  onOpenConsolidateModal,
  bupotExemptCompanies = [],
  pph23ObligatedCompanies = [],
  onSaveBupotExemptCompanies,
  onSavePph23Classification,
}) => {
  // Local states
  const [id, setId] = useState('');
  const [isManualKode, setIsManualKode] = useState(false);
  const [lokasi, setLokasi] = useState('Lt. 1');
  const [tanggal, setTanggal] = useState('');
  const [jenisPengajuan, setJenisPengajuan] = useState('');

  // Project & RAB linking state (Accurate Online Proyek Integration)
  const [projectId, setProjectId] = useState<string>(initialSubmission?.projectId || '');
  const [projectName, setProjectName] = useState<string>(initialSubmission?.projectName || '');
  const [projectCode, setProjectCode] = useState<string>(initialSubmission?.projectCode || '');
  const [projectRabItemId, setProjectRabItemId] = useState<string>(initialSubmission?.projectRabItemId || '');
  const [projectRabItemName, setProjectRabItemName] = useState<string>(initialSubmission?.projectRabItemName || '');
  const [projectAccountCode, setProjectAccountCode] = useState<string>(initialSubmission?.projectAccountCode || '');
  const [projectAccountName, setProjectAccountName] = useState<string>(initialSubmission?.projectAccountName || '');

  // Evaluasi hari libur nasional, tanggal merah, atau akhir pekan secara reaktif
  const holidayInfo = useMemo(() => {
    return checkIsHolidayOrWeekend(tanggal);
  }, [tanggal]);

  // Modal konfirmasi peringatan tanggal merah saat simpan
  const [isHolidayConfirmModalOpen, setIsHolidayConfirmModalOpen] = useState(false);
  const [acknowledgedHolidayDates, setAcknowledgedHolidayDates] = useState<string[]>([]);
  // Modal konfirmasi peringatan double input saat simpan
  const [isDoubleInputConfirmModalOpen, setIsDoubleInputConfirmModalOpen] = useState(false);
  const [acknowledgedDoubleInputKeys, setAcknowledgedDoubleInputKeys] = useState<string[]>([]);
  const [isMarkedLegitimateDraft, setIsMarkedLegitimateDraft] = useState(false);
  const [selectedDuplicateModalIndex, setSelectedDuplicateModalIndex] = useState(0);
  const [expandedDuplicateBannerId, setExpandedDuplicateBannerId] = useState<string | null>(null);
  const [kode, setKode] = useState('HO');
  const [dibayarkanKepada, setDibayarkanKepada] = useState('');
  const [dibayarkanDengan, setDibayarkanDengan] = useState<PaymentMethod>('Cek/Transfer');
  const [status, setStatus] = useState<'Lunas' | 'Belum Lunas' | 'DP / Cicilan'>('Belum Lunas');
  const [dpAmount, setDpAmount] = useState<number | string>('');
  const [cicilanNotes, setCicilanNotes] = useState('');
  const [rekeningTujuan, setRekeningTujuan] = useState(initialSubmission?.rekeningTujuan || '');
  const [notes, setNotes] = useState('');

  // Organized petty cash custodians (Lapangan & Kantor Pusat)
  const [custodiansConfig, setCustodiansConfig] = useState<PettyCashCustodiansConfig>(() => {
    if (custodiansConfigProp) return custodiansConfigProp;
    return loadPettyCashCustodians();
  });

  useEffect(() => {
    if (custodiansConfigProp) {
      setCustodiansConfig(custodiansConfigProp);
    }
  }, [custodiansConfigProp]);

  useEffect(() => {
    const syncCustodians = (e?: Event) => {
      const detail = (e as CustomEvent)?.detail as PettyCashCustodiansConfig | undefined;
      if (detail && Array.isArray(detail.lapangan)) {
        setCustodiansConfig(detail);
      } else {
        setCustodiansConfig(loadPettyCashCustodians());
      }
    };
    window.addEventListener('nmsa-petty-cash-custodians-updated', syncCustodians);
    window.addEventListener('storage', syncCustodians);
    return () => {
      window.removeEventListener('nmsa-petty-cash-custodians-updated', syncCustodians);
      window.removeEventListener('storage', syncCustodians);
    };
  }, []);

  // Dynamically resolve petty cash classification and valid custodians strictly based on jenisPengajuan
  const categoryInfo = useMemo(() => {
    return getCustodiansForJenis(jenisPengajuan, custodiansConfig);
  }, [jenisPengajuan, custodiansConfig]);

  // Effective petty cash holders for this current form:
  // When Jenis is Petty Cash Lapangan -> ONLY Lapangan custodians (Suryo Pranoto, Usmar, Andi Hasnawi, etc.)
  // When Jenis is Petty Cash Kantor Pusat -> ONLY Pusat custodians (Andi Dhiya Salsabila, Deasy Annisa Syahdane, etc.)
  // When Jenis is generic Petty Cash -> all registered custodians
  // When NOT Petty Cash -> empty (no petty cash custodians)
  const effectiveHolders = useMemo(() => {
    if (!categoryInfo.isPettyCash) return [];
    return categoryInfo.custodians;
  }, [categoryInfo]);

  // Invoice fields
  const [isInvoice, setIsInvoice] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [invoiceAmount, setInvoiceAmount] = useState<number | string>('');
  const [isInvoiceNumberCustom, setIsInvoiceNumberCustom] = useState(false);
  const [isInvoiceAmountCustom, setIsInvoiceAmountCustom] = useState(false);
  const [sendToAgenda, setSendToAgenda] = useState(true);
  const [specialAgendaReminder, setSpecialAgendaReminder] = useState(false);
  const [specialAgendaDueDate, setSpecialAgendaDueDate] = useState('');
  const [specialAgendaNote, setSpecialAgendaNote] = useState('');

  // Petty Cash & SPPD fields
  const [isPettyCash, setIsPettyCash] = useState(false);
  const [isSppd, setIsSppd] = useState(false);
  const [enableF2, setEnableF2] = useState<boolean>(() => {
    if (initialSubmission && initialSubmission.showF2 !== undefined) {
      return !!initialSubmission.showF2;
    }
    try {
      const saved = localStorage.getItem('nmsa_voucher_show_f2');
      if (saved !== null) return saved === 'true';
    } catch (e) {}
    return false; // Default: non-aktif (hanya F1 saja)
  });
  const [pettyCashCustodian, setPettyCashCustodian] = useState('');
  const [pettyCashLocalFile, setPettyCashLocalFile] = useState<File | null>(null);
  const [pettyCashDriveFile, setPettyCashDriveFile] = useState<{ url: string; name: string } | null>(null);
  const isSubmittingRef = useRef(false);

  // Dynamic options for Jenis Pengajuan compiled from presets and past submissions
  const jenisOptions = React.useMemo(() => {
    const set = new Set<string>();
    COMMON_NAMES.jenisPengajuan.forEach(j => { if (j && j.trim()) set.add(j.trim()); });
    submissions.forEach(s => {
      if (s.jenisPengajuan && s.jenisPengajuan.trim()) {
        set.add(s.jenisPengajuan.trim());
      }
    });
    return Array.from(set);
  }, [submissions]);

  // Dynamic recipient history compiled from master holders and past submissions (normalized & deduplicated)
  const recipientHistory = React.useMemo(() => {
    const map = new Map<string, string>(); // lowerKey -> Canonical Title Case Name

    // Priority 1: Master petty cash holders
    effectiveHolders.forEach(h => {
      if (h && h.trim()) {
        const clean = toTitleCase(h.trim());
        map.set(clean.toLowerCase(), clean);
      }
    });

    // Priority 2: Common preset names
    COMMON_NAMES.penerima.forEach(p => {
      if (p && p.trim()) {
        const clean = toTitleCase(p.trim());
        if (!map.has(clean.toLowerCase())) {
          map.set(clean.toLowerCase(), clean);
        }
      }
    });

    // Priority 3: Previous submissions
    submissions.forEach(s => {
      const p = s.dibayarkanKepada?.trim();
      if (p) {
        const clean = toTitleCase(p);
        if (!map.has(clean.toLowerCase())) {
          map.set(clean.toLowerCase(), clean);
        }
      }
      const c = s.pettyCashCustodian?.trim();
      if (c) {
        const clean = toTitleCase(c);
        if (!map.has(clean.toLowerCase())) {
          map.set(clean.toLowerCase(), clean);
        }
      }
    });

    try {
      const saved = JSON.parse(localStorage.getItem('NUSANTARA_RECIPIENT_HISTORY') || '[]');
      if (Array.isArray(saved)) {
        saved.forEach((s: string) => {
          if (s && s.trim()) {
            const clean = toTitleCase(s.trim());
            if (!map.has(clean.toLowerCase())) {
              map.set(clean.toLowerCase(), clean);
            }
          }
        });
      }
    } catch (e) {}

    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [submissions, effectiveHolders]);

  // Auto-detect transaction classification and auto-switch custodian to category default
  useEffect(() => {
    const jenisLower = (jenisPengajuan || '').toLowerCase();
    const kodeLower = (kode || '').toLowerCase();

    const catInfo = getCustodiansForJenis(jenisPengajuan, custodiansConfig);
    const isPC = catInfo.isPettyCash || jenisLower.includes('petty cash') || jenisLower.includes('kas kecil');
    setIsPettyCash(isPC);

    const isS = jenisLower.includes('perjalanan dinas') || jenisLower.includes('sppd');
    setIsSppd(isS);

    if (isPC) {
      const allowedHolders = catInfo.custodians.length > 0 ? catInfo.custodians : effectiveHolders;
      const currentVal = (dibayarkanKepada || '').trim();

      // Check if current value already belongs to this category
      const matched = allowedHolders.find(
        h => h.toLowerCase() === currentVal.toLowerCase() || areNamesSimilar(h, currentVal).isMatch
      );

      // If empty or belongs to a different category, update to category default
      if (!currentVal || !matched) {
        const targetDef = catInfo.defaultCustodian || allowedHolders[0] || 'Suryo Pranoto';
        setPettyCashCustodian(targetDef);
        setDibayarkanKepada(targetDef);
      } else if (matched && matched !== currentVal) {
        // Snap to canonical title case
        setPettyCashCustodian(matched);
        setDibayarkanKepada(matched);
      }
    }
  }, [jenisPengajuan, kode, custodiansConfig, effectiveHolders]);
  // Signatures (strictly scoped to active companyId)
  const activeSignerCompanyId = normalizeSignerCompanyId(initialSubmission?.companyId, userProfile?.companyId);
  const initialCompanyBundle = resolveCompanySignerBundle(activeSignerCompanyId, userProfile);
  const [dibuatOleh, setDibuatOleh] = useState(() => initialCompanyBundle.creatorName || 'Nur Wahyudi');
  const [disetujuiOleh, setDisetujuiOleh] = useState(() => initialCompanyBundle.approverName || 'Harijon');
  const [diverifikasiOleh, setDiverifikasiOleh] = useState(() => initialCompanyBundle.verifierName || 'Andi Muhammad Rifki');
  const [diverifikasiJabatan, setDiverifikasiJabatan] = useState(() => initialCompanyBundle.verifierJabatan || 'Direktur');
  const [disetujuiOleh2, setDisetujuiOleh2] = useState(() => initialCompanyBundle.approver2Name || 'H. Andi Nursyam Halid');
  const [disetujuiJabatan2, setDisetujuiJabatan2] = useState(() => initialCompanyBundle.approver2Jabatan || 'Direktur Utama');
  const [dibukukanOleh, setDibukukanOleh] = useState(() => initialCompanyBundle.bookkeeperName || 'Sri Ekowati');
  const [dibukukanJabatan, setDibukukanJabatan] = useState(() => initialCompanyBundle.bookkeeperJabatan || 'Manager Keuangan');

  // Salary details state
  const [namaKaryawanSalary, setNamaKaryawanSalary] = useState('');
  const [nikJabatanSalary, setNikJabatanSalary] = useState('');
  const [periodeBulanSalary, setPeriodeBulanSalary] = useState('');
  const [gajiPokokSalary, setGajiPokokSalary] = useState<number | ''>('');
  const [tunjanganJabatanSalary, setTunjanganJabatanSalary] = useState<number | ''>('');
  const [tunjanganOperasionalSalary, setTunjanganOperasionalSalary] = useState<number | ''>('');
  const [uangMakanTransportSalary, setUangMakanTransportSalary] = useState<number | ''>('');
  const [bonusInsentifSalary, setBonusInsentifSalary] = useState<number | ''>('');
  const [potonganBpjsSalary, setPotonganBpjsSalary] = useState<number | ''>('');
  const [potonganPajakSalary, setPotonganPajakSalary] = useState<number | ''>('');
  const [potonganLainSalary, setPotonganLainSalary] = useState<number | ''>('');
  const [keteranganPotonganSalary, setKeteranganPotonganSalary] = useState('');

  // Table items
  const [items, setItems] = useState<SubmissionItem[]>([
    { id: '1', no: 1, item: '', jumlahVolume: '', total: 0, keterangan: '' }
  ]);

  // Tax calculation helpers and modal states
  const [showCustomTaxModal, setShowCustomTaxModal] = useState<boolean>(false);
  const [customTaxType, setCustomTaxType] = useState<'ppn' | 'pph'>('ppn');
  const [customTaxRateInput, setCustomTaxRateInput] = useState<string>('11');
  const [customTaxNominalInput, setCustomTaxNominalInput] = useState<string>('');
  const [customTaxMode, setCustomTaxMode] = useState<'percentage' | 'nominal'>('percentage');

  // Calculates DPP (Dasar Pengenaan Pajak) from primary items (excluding existing PPn and PPh rows)
  const getBaseDppAmount = () => {
    // If the 1st row has nominal > 0 and is not a tax row, use row 1 total as primary DPP (standard Indonesian invoice convention)
    const firstItem = items[0];
    if (firstItem && Number(firstItem.total) > 0 && !/^(ppn|pph)/i.test(firstItem.item)) {
      return Number(firstItem.total);
    }
    const nonTax = items.filter(i => !/^(ppn|pph)/i.test(i.item.trim()));
    const sum = nonTax.reduce((acc, curr) => acc + (Number(curr.total) || 0), 0);
    return sum > 0 ? sum : 0;
  };

  const handleApplyPpn = (ratePercent: number, customNominal?: number) => {
    const dpp = getBaseDppAmount();
    const finalNominal = customNominal !== undefined ? Math.round(customNominal) : Math.round(dpp * (ratePercent / 100));
    
    // Check if PPn row already exists
    const existingIdx = items.findIndex(i => /^ppn/i.test(i.item.trim()));
    if (existingIdx !== -1) {
      setItems(prev => {
        const next = [...prev];
        next[existingIdx] = {
          ...next[existingIdx],
          item: `PPn ${ratePercent}%`,
          jumlahVolume: `${ratePercent}%`,
          total: finalNominal,
          keterangan: next[existingIdx].keterangan || 'Faktur Pajak Terlampir'
        };
        return next;
      });
    } else {
      setItems(prev => [
        ...prev,
        {
          id: `ppn-${Date.now()}`,
          no: prev.length + 1,
          item: `PPn ${ratePercent}%`,
          jumlahVolume: `${ratePercent}%`,
          total: finalNominal,
          keterangan: 'Faktur Pajak Terlampir'
        }
      ]);
    }
  };

  const handleApplyPph = (ratePercent: number, customNominal?: number) => {
    const dpp = getBaseDppAmount();
    const finalNominal = customNominal !== undefined 
      ? -Math.abs(Math.round(customNominal)) 
      : -Math.abs(Math.round(dpp * (ratePercent / 100)));
    
    // Check if PPh row already exists
    const existingIdx = items.findIndex(i => /^pph/i.test(i.item.trim()));
    if (existingIdx !== -1) {
      setItems(prev => {
        const next = [...prev];
        next[existingIdx] = {
          ...next[existingIdx],
          item: `PPh ( -${ratePercent}% )`,
          jumlahVolume: `-${ratePercent}%`,
          total: finalNominal,
          keterangan: next[existingIdx].keterangan || 'Bukti Potong PPh 23 Terlampir'
        };
        return next;
      });
    } else {
      setItems(prev => [
        ...prev,
        {
          id: `pph-${Date.now()}`,
          no: prev.length + 1,
          item: `PPh ( -${ratePercent}% )`,
          jumlahVolume: `-${ratePercent}%`,
          total: finalNominal,
          keterangan: 'Bukti Potong PPh 23 Terlampir'
        }
      ]);
    }
  };

  const [validationError, setValidationError] = useState('');
  const [showSppdModal, setShowSppdModal] = useState(false);

  const handleImportSppdData = (sppd: any) => {
    setJenisPengajuan('Perjalanan Dinas');
    const travelerName = (sppd.namaPegawai || sppd.namaPekerja || '').trim();
    setDibayarkanKepada(travelerName);
    
    const tripStart = sppd.tanggalMulai || sppd.tanggalBerangkat;
    if (tripStart) {
      setTanggal(tripStart);
    }

    const comp = (userProfile?.companyId || 'NMSA').toUpperCase();
    let seqStr = '';
    if (sppd.noSppd) {
      const match = sppd.noSppd.match(/(\d{3,5})/);
      if (match) seqStr = match[1];
    }
    if (!seqStr) seqStr = '7648';
    setKode(`BKK-${comp}-SPPD-${seqStr}`);

    const sppdPurpose = (sppd.tujuanPerjalanan || sppd.maksudDinas || '').trim();
    setNotes(sppdPurpose || (sppd.noSppd ? `Tujuan SPPD ${sppd.noSppd}: ${sppd.kotaTujuan || ''}` : (sppd.kotaTujuan || '')));

    const lamaDinas = sppd.lamaPerjalanan || 'Dinas';
    const tglMulai = sppd.tanggalMulai || sppd.tanggalBerangkat || '';
    const tglSelesai = sppd.tanggalSelesai || sppd.tanggalKembali || '';
    const dateRangeStr = tglMulai && tglSelesai
      ? `${formatDateIndonesian(tglMulai)} s/d ${formatDateIndonesian(tglSelesai)}`
      : (tglMulai ? formatDateIndonesian(tglMulai) : '');
    const dateFormattedPart = dateRangeStr ? `(${dateRangeStr})` : '';
    const destination = sppd.kotaTujuan || '';
    const locationPart = destination ? `ke ${destination}` : '';
    const singleItemDescription = `Biaya Perjalanan Dinas ${travelerName} ${lamaDinas} ${dateFormattedPart} ${locationPart}`.replace(/\s+/g, ' ').trim();

    let totalSppdNominal = 0;
    const fullRec = sppd.fullRecord || sppd;
    if (fullRec && fullRec.costItems && Array.isArray(fullRec.costItems) && fullRec.costItems.length > 0) {
      totalSppdNominal = fullRec.costItems.reduce((sum: number, c: any) => {
        const calc = c.jumlah !== undefined ? Number(c.jumlah) : (c.vol && c.hargaSatuan ? Number(c.vol) * Number(c.hargaSatuan) : 0);
        return sum + (calc || 0);
      }, 0);
    } else if (sppd.totalBiaya !== undefined && Number(sppd.totalBiaya) > 0) {
      totalSppdNominal = Number(sppd.totalBiaya);
    } else {
      totalSppdNominal = (Number(sppd.biayaTransport) || 0) + (Number(sppd.uangHarian) || 0) + (Number(sppd.biayaPenginapan) || 0);
    }

    setItems([
      {
        id: `sppd_item_` + Date.now(),
        no: 1,
        item: singleItemDescription,
        jumlahVolume: '1 Paket',
        total: totalSppdNominal,
        keterangan: sppd.noSppd ? `SPPD No: ${sppd.noSppd}` : 'Biaya SPPD'
      }
    ]);

    setShowSppdModal(false);
  };
  
  // AI Receipt Scanner states
  const [isScanning, setIsScanning] = useState(false);
  const [scanSuccess, setScanSuccess] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanResultJson, setScanResultJson] = useState<any>(null);
  const [showLedgerCols, setShowLedgerCols] = useState(false);

  // File handler for AI Receipt processing
  const handleAiScanFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsScanning(true);
    setScanSuccess(false);
    setScanError('');
    setScanResultJson(null);

    try {
      const reader = new FileReader();
      const fileLoadedPromise = new Promise<{ base64: string; mimeType: string }>((resolve, reject) => {
        reader.onload = () => {
          const resultStr = reader.result as string;
          resolve({
            base64: resultStr,
            mimeType: file.type || 'application/octet-stream'
          });
        };
        reader.onerror = () => {
          reject(new Error('Gagal membaca berkas.'));
        };
        reader.readAsDataURL(file);
      });

      const { base64, mimeType } = await fileLoadedPromise;

      const response = await fetch('/api/gemini/parse-receipt', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          fileBase64: base64,
          mimeType: mimeType
        })
      });

      if (!response.ok) {
        const errObj = await response.json();
        throw new Error(errObj.error || errObj.details || 'Gagal memproses struk menggunakan Gemini AI.');
      }

      const resData = await response.json();
      if (resData.success && resData.result) {
        const extracted = resData.result;
        setScanResultJson(extracted);
        setScanSuccess(true);

        // Pre-fill fields
        if (extracted.tanggal) setTanggal(extracted.tanggal);
        if (extracted.deskripsi) setDibayarkanKepada(extracted.deskripsi);
        if (extracted.keterangan) setNotes(extracted.keterangan);
        if (extracted.nominal) {
          setInvoiceAmount(extracted.nominal);
          setIsInvoice(true);
        }

        // Check if extracted items have ledger details
        let hasLedger = false;

        if (extracted.items && extracted.items.length > 0) {
          const mappedItems: SubmissionItem[] = extracted.items.map((it: any, idx: number) => {
            if (it.debit !== undefined || it.kredit !== undefined || it.saldo !== undefined) {
              hasLedger = true;
            }
            return {
              id: `ai-${idx}-${Math.random()}`,
              no: idx + 1,
              item: it.item || 'Item Terdeteksi',
              jumlahVolume: it.jumlahVolume || '1 Ls',
              total: Number(it.total) || 0,
              keterangan: it.keterangan || 'Diekstrak oleh AI',
              debit: it.debit,
              kredit: it.kredit,
              saldo: it.saldo
            };
          });
          setItems(mappedItems);
        } else {
          if (extracted.debit !== undefined || extracted.kredit !== undefined || extracted.saldo !== undefined) {
            hasLedger = true;
          }
          setItems([
            {
              id: `ai-single-${Math.random()}`,
              no: 1,
              item: extracted.deskripsi || extracted.keterangan || 'Belanja Struk/Kwitansi',
              jumlahVolume: '1 Ls',
              total: Number(extracted.nominal) || 0,
              keterangan: 'Diekstrak oleh AI',
              debit: extracted.debit,
              kredit: extracted.kredit,
              saldo: extracted.saldo
            }
          ]);
        }

        if (hasLedger) {
          setShowLedgerCols(true);
        }
      } else {
        throw new Error('Ekstraksi AI tidak membuahkan hasil data JSON yang valid.');
      }
    } catch (err: any) {
      console.error(err);
      setScanError(err.message || 'Gagal melakukan pemindaian berkas.');
    } finally {
      setIsScanning(false);
    }
  };

  // Google Drive attachment support states
  const [googleDriveFileUrl, setGoogleDriveFileUrl] = useState('');
  const [googleDriveFileName, setGoogleDriveFileName] = useState('');
  const [googleDriveFiles, setGoogleDriveFiles] = useState<{ url: string; name: string }[]>([]);
  const [isDriveConnected, setIsDriveConnected] = useState(() => getConnectedDrives().length > 0);
  const [isUploading, setIsUploading] = useState(false); // keep for display if needed
  const [isSaving, setIsSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState('');
  const [uploadError, setUploadError] = useState('');

  // Modern unified local/drive files list state
  const [fileItems, setFileItems] = useState<{ id: string; name: string; file?: File; url?: string; isDrive: boolean; docType?: string }[]>([]);
  const [isMergedMethod, setIsMergedMethod] = useState(false);
  
  // Dedicated Bukti Pembayaran states
  const [buktiPembayaranFile, setBuktiPembayaranFile] = useState<File | null>(null);
  const [buktiPembayaranDrive, setBuktiPembayaranDrive] = useState<{ url: string; name: string } | null>(null);

  // Google Drive File deletion confirmation warning states
  const [driveFileToDelete, setDriveFileToDelete] = useState<{
    url: string;
    name: string;
    onConfirm: () => void;
    onForceDeleteFromApp: () => void;
  } | null>(null);
  const [fileToDeleteStatus, setFileToDeleteStatus] = useState<'idle' | 'deleting'>('idle');
  const [fileToDeleteError, setFileToDeleteError] = useState<string | null>(null);

  // Sync payment status state with initial submission
  useEffect(() => {
    if (initialSubmission) {
      if (initialSubmission.status) {
        setStatus(initialSubmission.status);
      } else if (initialSubmission.buktiPembayaran || (initialSubmission.googleDriveFiles || []).some(f => f.isBuktiPembayaran)) {
        setStatus('Lunas');
      }
    }
  }, [initialSubmission]);

  // When a payment proof is uploaded or selected, automatically upgrade status to 'Lunas' unless explicitly in DP/Cicilan mode
  useEffect(() => {
    if (buktiPembayaranFile || buktiPembayaranDrive) {
      setStatus(prev => (prev === 'DP / Cicilan' ? 'DP / Cicilan' : 'Lunas'));
    }
  }, [buktiPembayaranFile, buktiPembayaranDrive]);

  // Check Drive connection status automatically and refresh quota on mount
  useEffect(() => {
    const checkStatus = async () => {
      try {
        const token = await triggerGoogleDriveAutoRefresh('form-mount', true, false);
        if (token) {
          setIsDriveConnected(true);
        } else {
          const drives = getConnectedDrives();
          setIsDriveConnected(drives.length > 0);
        }
      } catch (_) {
        const token = await ensureValidDriveToken();
        setIsDriveConnected(!!token);
      }
    };
    checkStatus();

    const onDriveUpdated = () => {
      const drives = getConnectedDrives();
      setIsDriveConnected(drives.length > 0 || !!getStoredGoogleDriveToken());
    };

    window.addEventListener('nusantara-drive-updated', onDriveUpdated);
    return () => {
      window.removeEventListener('nusantara-drive-updated', onDriveUpdated);
    };
  }, []);

  const handleConnectDrive = async () => {
    setUploadError('');
    try {
      const result = await googleDriveLogin(undefined, false);
      if (result.accessToken) {
        setIsDriveConnected(true);
      }
    } catch (err: any) {
      setUploadError(`Gagal menghubungkan Google Drive Anda: ${err.message || err}`);
    }
  };

  const downloadGoogleDriveFile = async (url: string, token: string): Promise<Uint8Array | null> => {
    try {
      const match = url.match(/[-\w]{25,}/);
      if (!match) return null;
      const fileId = match[0];
      
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      
      if (!res.ok) {
        console.error(`Failed to download ${url} from Google Drive: ${res.statusText}`);
        return null;
      }
      
      const arrayBuffer = await res.arrayBuffer();
      return new Uint8Array(arrayBuffer);
    } catch (error) {
      console.error(`Error downloading Google Drive file ${url}:`, error);
      return null;
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploadError('');
    const hasInvoiceVendorDoc = fileItems.some(f => f.docType === 'invoice_vendor');

    const newItems = (Array.from(files) as File[]).map((file, idx) => {
      const lowerName = file.name.toLowerCase();
      let docType: string | undefined = undefined;
      if (
        isInvoice &&
        !hasInvoiceVendorDoc &&
        idx === 0
      ) {
        docType = 'invoice_vendor';
      } else if (isInvoice && (lowerName.includes('invoice') || lowerName.includes('tagihan') || lowerName.includes('faktur') || lowerName.includes('nota'))) {
        docType = 'invoice_vendor';
      }

      return {
        id: `local-${Date.now()}-${idx}`,
        name: file.name,
        file: file,
        isDrive: false,
        docType
      };
    });

    setFileItems(prev => [...prev, ...newItems]);
    // Reset file input target value so user can select the same/edited files again
    e.target.value = '';
  };

  const handleSpecificFileUpload = (e: React.ChangeEvent<HTMLInputElement>, docType: string) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setUploadError('');
    const extDoc = REQUIRED_TRANSACTION_DOCS.find(d => d.key === docType);
    const label = extDoc ? extDoc.label : 'Dokumen';

    const newItems = (Array.from(files) as File[]).map((file, idx) => ({
      id: `local-${docType}-${Date.now()}-${idx}`,
      name: `${label} - ${file.name}`,
      file: file,
      isDrive: false,
      docType: docType
    }));

    // Filter out any existing file with this docType to replace it easily
    setFileItems(prev => {
      const filtered = prev.filter(item => item.docType !== docType);
      return [...filtered, ...newItems];
    });

    e.target.value = '';
  };

  const handleDeleteFileItem = (id: string) => {
    const item = fileItems.find(f => f.id === id);
    if (item && item.isDrive && item.url) {
      setFileToDeleteError(null);
      setDriveFileToDelete({
        url: item.url,
        name: item.name,
        onConfirm: async () => {
          setFileToDeleteStatus('deleting');
          const fileId = extractGoogleDriveFileId(item.url || '');
          if (fileId) {
            const token = await ensureValidDriveToken();
            if (token) {
              try {
                const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
                  method: 'DELETE',
                  headers: {
                    'Authorization': `Bearer ${token}`
                  }
                });
                if (res.ok || res.status === 204 || res.status === 404) {
                  setFileItems(prev => prev.filter(f => f.id !== id));
                  setDriveFileToDelete(null);
                } else {
                  const errText = await res.text();
                  console.error('Delete Drive file failed:', errText);
                  setFileToDeleteError(`Google Drive mengembalikan kesalahan (Status ${res.status}). Sesi mungkin sudah kedaluwarsa.`);
                }
              } catch (err: any) {
                console.error('Error deleting file:', err);
                setFileToDeleteError(`Gagal menghubungi Google Drive: ${err.message || err}`);
              } finally {
                setFileToDeleteStatus('idle');
              }
            } else {
              setFileToDeleteError('Sesi koneksi Google Drive tidak aktif. Silakan hubungkan kembali akun Google Drive Anda.');
              setFileToDeleteStatus('idle');
            }
          } else {
            // No file ID could be extracted, just remove from local state
            setFileItems(prev => prev.filter(f => f.id !== id));
            setDriveFileToDelete(null);
          }
        },
        onForceDeleteFromApp: () => {
          setFileItems(prev => prev.filter(f => f.id !== id));
          setDriveFileToDelete(null);
          setFileToDeleteError(null);
        }
      });
    } else {
      setFileItems(prev => prev.filter(f => f.id !== id));
    }
  };

  const handleDeleteBuktiPembayaran = () => {
    if (buktiPembayaranDrive && buktiPembayaranDrive.url) {
      setFileToDeleteError(null);
      setDriveFileToDelete({
        url: buktiPembayaranDrive.url,
        name: buktiPembayaranDrive.name,
        onConfirm: async () => {
          setFileToDeleteStatus('deleting');
          const fileId = extractGoogleDriveFileId(buktiPembayaranDrive.url);
          if (fileId) {
            const token = await ensureValidDriveToken();
            if (token) {
              try {
                const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
                  method: 'DELETE',
                  headers: {
                    'Authorization': `Bearer ${token}`
                  }
                });
                if (res.ok || res.status === 204 || res.status === 404) {
                  setBuktiPembayaranDrive(null);
                  setDriveFileToDelete(null);
                } else {
                  const errText = await res.text();
                  console.error('Delete Drive file failed:', errText);
                  setFileToDeleteError(`Google Drive mengembalikan kesalahan (Status ${res.status}).`);
                }
              } catch (err: any) {
                console.error('Error deleting file:', err);
                setFileToDeleteError(`Gagal menghubungi Google Drive: ${err.message || err}`);
              } finally {
                setFileToDeleteStatus('idle');
              }
            } else {
              setFileToDeleteError('Sesi koneksi Google Drive tidak aktif atau kadaluarsa.');
              setFileToDeleteStatus('idle');
            }
          } else {
            setBuktiPembayaranDrive(null);
            setDriveFileToDelete(null);
          }
        },
        onForceDeleteFromApp: () => {
          setBuktiPembayaranDrive(null);
          setDriveFileToDelete(null);
          setFileToDeleteError(null);
        }
      });
    } else {
      setBuktiPembayaranDrive(null);
    }
  };

  const handleDeletePettyCashDriveFile = () => {
    if (pettyCashDriveFile && pettyCashDriveFile.url) {
      setFileToDeleteError(null);
      setDriveFileToDelete({
        url: pettyCashDriveFile.url,
        name: pettyCashDriveFile.name,
        onConfirm: async () => {
          setFileToDeleteStatus('deleting');
          const fileId = extractGoogleDriveFileId(pettyCashDriveFile.url);
          if (fileId) {
            const token = await ensureValidDriveToken();
            if (token) {
              try {
                const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
                  method: 'DELETE',
                  headers: {
                    'Authorization': `Bearer ${token}`
                  }
                });
                if (res.ok || res.status === 204 || res.status === 404) {
                  setPettyCashDriveFile(null);
                  setDriveFileToDelete(null);
                } else {
                  const errText = await res.text();
                  console.error('Delete Drive file failed:', errText);
                  setFileToDeleteError(`Google Drive mengembalikan kesalahan (Status ${res.status}).`);
                }
              } catch (err: any) {
                console.error('Error deleting file:', err);
                setFileToDeleteError(`Gagal menghubungi Google Drive: ${err.message || err}`);
              } finally {
                setFileToDeleteStatus('idle');
              }
            } else {
              setFileToDeleteError('Sesi koneksi Google Drive tidak aktif atau kadaluarsa.');
              setFileToDeleteStatus('idle');
            }
          } else {
            setPettyCashDriveFile(null);
            setDriveFileToDelete(null);
          }
        },
        onForceDeleteFromApp: () => {
          setPettyCashDriveFile(null);
          setDriveFileToDelete(null);
          setFileToDeleteError(null);
        }
      });
    } else {
      setPettyCashDriveFile(null);
    }
  };

  // Initialize form
  useEffect(() => {
    if (initialSubmission) {
      setId(initialSubmission.id);
      setLokasi(initialSubmission.lokasi);
      setTanggal(initialSubmission.tanggal);
      setJenisPengajuan(initialSubmission.jenisPengajuan || '');
      setKode(initialSubmission.kode);
      setIsManualKode(true);
      setDibayarkanKepada(initialSubmission.dibayarkanKepada);
      setDibayarkanDengan(initialSubmission.dibayarkanDengan);
      setStatus(initialSubmission.status || 'Belum Lunas');
      setDpAmount(initialSubmission.dpAmount !== undefined ? initialSubmission.dpAmount : '');
      setCicilanNotes(initialSubmission.cicilanNotes || '');
      setRekeningTujuan(initialSubmission.rekeningTujuan || '');
      setNotes(initialSubmission.notes);
      const initIsInv = initialSubmission.isInvoice || false;
      setIsInvoice(initIsInv);
      const initInvNum = initialSubmission.invoiceNumber || (initIsInv ? (initialSubmission.kode || '') : '');
      setInvoiceNumber(initInvNum);
      setIsInvoiceNumberCustom(Boolean(initialSubmission.invoiceNumber && initialSubmission.invoiceNumber !== initialSubmission.kode));
      setInvoiceDate(initialSubmission.invoiceDate || '');
      const initInvAmt = initialSubmission.invoiceAmount !== undefined ? initialSubmission.invoiceAmount : '';
      setInvoiceAmount(initInvAmt);
      const initItemsTotal = (initialSubmission.items || []).reduce((s, it) => s + (Number(it.total) || 0), 0);
      setIsInvoiceAmountCustom(Boolean(initialSubmission.invoiceAmount !== undefined && (initialSubmission.invoiceAmount as any) !== '' && Number(initialSubmission.invoiceAmount) !== initItemsTotal));
      setSendToAgenda(initialSubmission.sendToAgenda !== false);
      setSpecialAgendaReminder(Boolean(initialSubmission.specialAgendaReminder));
      setSpecialAgendaDueDate(initialSubmission.specialAgendaDueDate || initialSubmission.tanggal || '');
      setSpecialAgendaNote(initialSubmission.specialAgendaNote || '');
      setIsPettyCash(initialSubmission.isPettyCash || false);
      setPettyCashCustodian(initialSubmission.pettyCashCustodian || '');
      const existingPc = initialSubmission.pettyCashFile || 
        initialSubmission.googleDriveFiles?.find(f => f.docType === 'petty_cash_report' || (f.name && f.name.toUpperCase().startsWith('PETTYCASH')));
      setPettyCashDriveFile(existingPc ? { url: existingPc.url, name: existingPc.name } : null);
      setPettyCashLocalFile(null);
      setGoogleDriveFileUrl(initialSubmission.googleDriveFileUrl || '');
      setGoogleDriveFileName(initialSubmission.googleDriveFileName || '');

      const existingBp = initialSubmission.buktiPembayaran || 
        initialSubmission.googleDriveFiles?.find(f => f.isBuktiPembayaran || (f.name && f.name.toUpperCase().startsWith('BUKTI_BAYAR')));
      setBuktiPembayaranDrive(existingBp ? { url: existingBp.url, name: existingBp.name } : null);

      if (initialSubmission.googleDriveFiles && initialSubmission.googleDriveFiles.length > 0) {
        setGoogleDriveFiles(initialSubmission.googleDriveFiles);
        // Exclude system files (F1, F2, petty cash report, and payment proof) from the editable attachments list
        const filteredAttachmentFiles = initialSubmission.googleDriveFiles.filter(f => {
          if (f.isF1 || f.isF2 || f.isBuktiPembayaran || f.docType === 'petty_cash_report') {
            return false;
          }
          const name = f.name || '';
          if (name.startsWith('F1 - ') && name.endsWith('.pdf')) return false;
          if (name.startsWith('F2 - ') && name.endsWith('.pdf')) return false;
          if (name.startsWith('BUKTI_BAYAR') || name.startsWith('PettyCash')) return false;
          return true;
        });
        setFileItems(filteredAttachmentFiles.map((f, i) => ({
          id: `drive-${i}`,
          name: f.name,
          url: f.url,
          isDrive: true,
          docType: f.docType
        })));
        setIsMergedMethod(initialSubmission.googleDriveFiles.some(f => f.docType === 'merged_all'));
      } else if (initialSubmission.googleDriveFileUrl) {
        const defaultDrive = [{ url: initialSubmission.googleDriveFileUrl, name: initialSubmission.googleDriveFileName || 'Buka di Drive' }];
        setGoogleDriveFiles(defaultDrive);
        setFileItems(defaultDrive.map((f, i) => ({
          id: `drive-${i}`,
          name: f.name,
          url: f.url,
          isDrive: true
        })));
      } else {
        setGoogleDriveFiles([]);
        setFileItems([]);
      }

      setBuktiPembayaranFile(null);

      setDibuatOleh(initialSubmission.dibuatOleh);
      setDisetujuiOleh(initialSubmission.disetujuiOleh);
      setDiverifikasiOleh(initialSubmission.diverifikasiOleh);
      setDiverifikasiJabatan(initialSubmission.diverifikasiJabatan);
      setDisetujuiOleh2(initialSubmission.disetujuiOleh2);
      setDisetujuiJabatan2(initialSubmission.disetujuiJabatan2);
      setDibukukanOleh(initialSubmission.dibukukanOleh);
      setDibukukanJabatan(initialSubmission.dibukukanJabatan);
      if (initialSubmission.showF2 !== undefined) {
        setEnableF2(!!initialSubmission.showF2);
      }

      if (initialSubmission.salaryDetails) {
        const sd = initialSubmission.salaryDetails;
        setNamaKaryawanSalary(sd.namaKaryawan || '');
        setNikJabatanSalary(sd.nikJabatan || '');
        setPeriodeBulanSalary(sd.periodeBulan || '');
        setGajiPokokSalary(sd.gajiPokok !== undefined ? sd.gajiPokok : '');
        setTunjanganJabatanSalary(sd.tunjanganJabatan !== undefined ? sd.tunjanganJabatan : '');
        setTunjanganOperasionalSalary(sd.tunjanganOperasional !== undefined ? sd.tunjanganOperasional : '');
        setUangMakanTransportSalary(sd.uangMakanTransport !== undefined ? sd.uangMakanTransport : '');
        setBonusInsentifSalary(sd.bonusInsentif !== undefined ? sd.bonusInsentif : '');
        setPotonganBpjsSalary(sd.potonganBpjs !== undefined ? sd.potonganBpjs : '');
        setPotonganPajakSalary(sd.potonganPajak !== undefined ? sd.potonganPajak : '');
        setPotonganLainSalary(sd.potonganLain !== undefined ? sd.potonganLain : '');
        setKeteranganPotonganSalary(sd.keteranganPotongan || '');
      }

      setItems(initialSubmission.items.map(item => ({ ...item })));

      // Project & RAB link
      setProjectId(initialSubmission.projectId || '');
      setProjectName(initialSubmission.projectName || '');
      setProjectCode(initialSubmission.projectCode || '');
      setProjectRabItemId(initialSubmission.projectRabItemId || '');
      setProjectRabItemName(initialSubmission.projectRabItemName || '');
      setProjectAccountCode(initialSubmission.projectAccountCode || '');
      setProjectAccountName(initialSubmission.projectAccountName || '');
    } else {
      // Setup default current date (otomatis pilih hari kerja terdekat jika hari ini adalah tanggal merah/akhir pekan)
      const defaultDateInfo = getDefaultTransactionDate();
      setTanggal(defaultDateInfo.dateYMD);
      
      const details = userProfile?.companyDetails;

      // Defaults mapping dynamically from company metadata profile if loaded
      setId('');
      setLokasi(details?.defaultLokasi || 'Lt. 1');
      setJenisPengajuan('');
      setKode(details?.defaultKode || 'HO');
      setIsManualKode(false);
      setDibayarkanKepada('');
      setDibayarkanDengan('Cek/Transfer');
      setStatus('Belum Lunas');
      setDpAmount('');
      setCicilanNotes('');
      setRekeningTujuan('');
      setNotes('');
      setProjectId('');
      setProjectName('');
      setProjectCode('');
      setProjectRabItemId('');
      setProjectRabItemName('');
      setProjectAccountCode('');
      setProjectAccountName('');
      setGoogleDriveFileUrl('');
      setGoogleDriveFileName('');
      setGoogleDriveFiles([]);
      setFileItems([]);
      setBuktiPembayaranFile(null);
      setBuktiPembayaranDrive(null);
      setIsPettyCash(false);
      setPettyCashCustodian('');
      setPettyCashLocalFile(null);
      setPettyCashDriveFile(null);
      const compSignerBundle = resolveCompanySignerBundle(
        normalizeSignerCompanyId(userProfile?.companyId),
        userProfile
      );

      setDibuatOleh(compSignerBundle.creatorName || details?.sigDibuat || userProfile?.fullName || 'Nur Wahyudi');
      setDisetujuiOleh(compSignerBundle.approverName || details?.sigDisetujui || 'Harijon');
      setDiverifikasiOleh(compSignerBundle.verifierName || details?.sigDiverifikasi || details?.sigKeuangan || 'Andi Muhammad Rifki');
      setDiverifikasiJabatan(compSignerBundle.verifierJabatan || details?.sigDiverifikasiJabatan || 'Direktur');
      setDisetujuiOleh2(compSignerBundle.approver2Name || details?.sigDirektur || 'H. Andi Nursyam Halid');
      setDisetujuiJabatan2(compSignerBundle.approver2Jabatan || details?.sigDirekturJabatan || 'Direktur Utama');
      setDibukukanOleh(compSignerBundle.bookkeeperName || details?.sigAccounting || 'Sri Ekowati');
      setDibukukanJabatan(compSignerBundle.bookkeeperJabatan || details?.sigAccountingJabatan || 'Manager Keuangan');

      setItems([
        { id: Math.random().toString(), no: 1, item: '', jumlahVolume: '', total: 0, keterangan: '' }
      ]);
    }
  }, [initialSubmission, userProfile]);

  const handleDateChange = (newDate: string) => {
    setTanggal(newDate);
    if (!newDate) return;
    const compCode = (userProfile?.companyDetails?.code || userProfile?.companyId || 'NMSA').toUpperCase();
    if (isKodeOutOfSyncWithDate(kode, newDate) || !kode || kode === 'HO') {
      const autoKode = generateAutoKode(newDate, compCode, submissions, id);
      if (autoKode) {
        setKode(autoKode);
        setIsManualKode(false);
      }
    }
  };

  // Hook to dynamically generate voucher code automatically on fields changes
  useEffect(() => {
    if (!tanggal) return;
    
    const compCode = (userProfile?.companyDetails?.code || userProfile?.companyId || 'NMSA').toUpperCase();

    // Check if current kode is out of sync with tanggal's month/year
    // (e.g. user moved voucher date to a previous or next month/year)
    const outOfSync = isKodeOutOfSyncWithDate(kode, tanggal);
    
    if (outOfSync || !kode || kode === 'HO') {
      const autoKode = generateAutoKode(tanggal, compCode, submissions, id);
      if (autoKode && autoKode !== kode) {
        setKode(autoKode);
        setIsManualKode(false);
      }
    } else if (!isManualKode) {
      const autoKode = generateAutoKode(tanggal, compCode, submissions, id);
      if (autoKode && autoKode !== kode) {
        setKode(autoKode);
      }
    }
  }, [tanggal, userProfile, submissions, id, isManualKode, kode]);

  // Handle item input updates
  const handleItemChange = (index: number, field: keyof SubmissionItem, value: any) => {
    const updatedItems = [...items];
    updatedItems[index] = {
      ...updatedItems[index],
      [field]: value
    };
    setItems(updatedItems);
  };

  // Add Item Row
  const handleAddItemRow = () => {
    const nextNo = items.length + 1;
    setItems([
      ...items,
      { id: Math.random().toString(), no: nextNo, item: '', jumlahVolume: '', total: 0, keterangan: '' }
    ]);
  };

  // Remove Item Row
  const handleRemoveItemRow = (index: number) => {
    if (items.length <= 1) {
      setValidationError('Minimal harus ada 1 item pengajuan.');
      return;
    }
    const filtered = items.filter((_, i) => i !== index);
    // Re-index row numbers
    const reindexed = filtered.map((item, idx) => ({
      ...item,
      no: idx + 1
    }));
    setItems(reindexed);
    setValidationError('');
  };

  // Run calculation
  const calculatedGrandTotal = items.reduce((sum, item) => sum + (Number(item.total) || 0), 0);

  // Otomatis sesuaikan Nomor Invoice Vendor dengan Kode Dokumen
  useEffect(() => {
    if (isInvoice && !isInvoiceNumberCustom && kode) {
      setInvoiceNumber(kode);
    }
  }, [kode, isInvoice, isInvoiceNumberCustom]);

  // Otomatis sesuaikan Nominal Faktur dengan Total Pembayaran Tagihan
  useEffect(() => {
    if (isInvoice && !isInvoiceAmountCustom) {
      setInvoiceAmount(calculatedGrandTotal > 0 ? calculatedGrandTotal : '');
    }
  }, [calculatedGrandTotal, isInvoice, isInvoiceAmountCustom]);

  // Deteksi Duplikat Item di Dalam Voucher yang Sama (Uraian & Nominal Sama)
  const duplicateItemIndices = useMemo(() => {
    return findDuplicateItemIndices(items);
  }, [items]);

  const handleCleanDuplicateItems = () => {
    const { cleaned, removedCount } = removeDuplicateItems(items);
    if (removedCount > 0) {
      setItems(cleaned);
      setValidationError('');
    }
  };

  // Deteksi Potensi Double Input Lintas Voucher (Ketat: Data Sama + Tanggal Sama + Nomor/Kode Dokumen Sama)
  const potentialDuplicateSubmissions = useMemo(() => {
    return findPotentialDuplicateSubmissions(
      {
        dibayarkanKepada,
        total: calculatedGrandTotal,
        tanggal,
        jenisPengajuan,
        kode,
        items,
        notes,
        id: initialSubmission?.id
      },
      submissions,
      { onlyCompareWithLastTransaction: false, sameMonthOnly: true, sameDateOnly: true, requireSameCode: true }
    );
  }, [dibayarkanKepada, calculatedGrandTotal, tanggal, jenisPengajuan, kode, items, notes, initialSubmission, submissions]);

  const currentDoubleInputKey = useMemo(() => {
    if (potentialDuplicateSubmissions.length === 0) return '';
    const matchIds = potentialDuplicateSubmissions.map(m => m.submission.id).sort().join('_');
    return `${String(tanggal || '').trim()}_${String(kode || '').trim()}_${normalizeText(dibayarkanKepada)}_${normalizeText(jenisPengajuan)}_${calculatedGrandTotal}_${matchIds}`;
  }, [tanggal, kode, dibayarkanKepada, jenisPengajuan, calculatedGrandTotal, potentialDuplicateSubmissions]);

  const isDedicatedDisbursement = !!(initialSubmission?.loanId || (initialSubmission as any)?.memoId);
  const hasUnacknowledgedDuplicates = !isDedicatedDisbursement && !isMarkedLegitimateDraft && potentialDuplicateSubmissions.length > 0 && !acknowledgedDoubleInputKeys.includes(currentDoubleInputKey);

  const [isDuplicateToastDismissed, setIsDuplicateToastDismissed] = useState(false);

  useEffect(() => {
    setIsDuplicateToastDismissed(false);
  }, [currentDoubleInputKey]);

  const matchedDuplicateItemIndices = useMemo(() => {
    if (potentialDuplicateSubmissions.length === 0 || !hasUnacknowledgedDuplicates) return new Set<number>();
    const indices = new Set<number>();
    potentialDuplicateSubmissions.forEach(match => {
      (match.matchedCurrentItemIndices || []).forEach(idx => indices.add(idx));
    });
    return indices;
  }, [potentialDuplicateSubmissions, hasUnacknowledgedDuplicates]);

  const handleMarkAsLegitimateTransaction = () => {
    setIsMarkedLegitimateDraft(true);
    if (currentDoubleInputKey) {
      setAcknowledgedDoubleInputKeys(prev => [...prev, currentDoubleInputKey]);
    }
    try {
      const matchIds = potentialDuplicateSubmissions.map(m => m.submission.id);
      const stored = localStorage.getItem('acknowledged_double_submission_ids');
      const existingIds: string[] = stored ? JSON.parse(stored) : [];
      const merged = Array.from(new Set([...existingIds, ...matchIds]));
      localStorage.setItem('acknowledged_double_submission_ids', JSON.stringify(merged));
    } catch (e) {}
  };

  const handleConfirmDoubleInputSave = async () => {
    setIsDoubleInputConfirmModalOpen(false);
    handleMarkAsLegitimateTransaction();
    // Lanjutkan pengecekan hari libur atau langsung simpan
    if (holidayInfo.isHolidayOrWeekend && !acknowledgedHolidayDates.includes(tanggal)) {
      setIsHolidayConfirmModalOpen(true);
      return;
    }
    await executeSave();
  };

  // Form Submission Execution Logic
  const executeSave = async () => {
    if (isSubmittingRef.current) return;

    // Validation
    if (!dibayarkanKepada.trim()) {
      setValidationError('Penerima pembayaran (Dibayarkan Kepada) wajib diisi.');
      return;
    }
    if (!tanggal) {
      setValidationError('Tanggal pengajuan wajib ditentukan.');
      return;
    }
    if (items.some(item => !item.item.trim())) {
      setValidationError('Nama item pengajuan tidak boleh kosong.');
      return;
    }
    if (isPettyCash && !dibayarkanKepada.trim() && !pettyCashCustodian.trim()) {
      setValidationError('Nama penerima / pemegang Petty cash wajib diisi untuk transaksi kas kecil.');
      return;
    }
    if (status === 'DP / Cicilan') {
      if (dpAmount === '' || isNaN(Number(dpAmount)) || Number(dpAmount) <= 0) {
        setValidationError('Untuk status DP / Cicilan, harap masukkan nominal DP atau pembayaran termin yang telah dilakukan.');
        return;
      }
      if (Number(dpAmount) > calculatedGrandTotal && calculatedGrandTotal > 0) {
        setValidationError('Nominal DP / Cicilan tidak boleh melebihi total nilai transaksi.');
        return;
      }
    }
    if (calculatedGrandTotal < 0) {
      setValidationError('Total Gabungan pengajuan tidak boleh di bawah 0 (negatif). Harap periksa kembali pengeluaran dan pengurangan/potongan Anda.');
      return;
    }

    isSubmittingRef.current = true;
    setValidationError('');
    setIsSaving(true);
    setSaveProgress('Menyiapkan parameter unggahan...');

    try {
      let finalFiles: { url: string; name: string; isF1?: boolean; isF2?: boolean; isBuktiPembayaran?: boolean; docType?: string }[] = [];
      let finalBuktiPembayaran: { url: string; name: string } | undefined = initialSubmission?.buktiPembayaran;
      let finalPettyCashFile: { url: string; name: string } | undefined = initialSubmission?.pettyCashFile;
      let targetFolderId: string | undefined = undefined;

      let token: string | null = null;
      const activeAccount = getActiveGoogleDriveAccount();
      const connectedDrives = getConnectedDrives();
      const hasDriveSetup = connectedDrives.length > 0 || !!activeAccount?.email || isDriveConnected;

      if (hasDriveSetup) {
        setSaveProgress(`Menyiapkan otorisasi Google Drive (${activeAccount?.email || 'NMSA'})...`);
        try {
          token = await ensureValidDriveToken(false);
          if (!token) {
            token = await getOrRenewDriveToken(activeAccount?.email, false);
          }
          if (token) {
            setIsDriveConnected(true);
          }
        } catch (tokErr: any) {
          console.warn('Pengecekan token Drive otomatis saat submit form:', tokErr);
        }
      }

      if (token) {
        try {
          setSaveProgress('Menghitung format tanggal pengajuan...');
        // 1. Resolve Year/Month/Day folder structure parameters
        const parts = (tanggal || '').split('-');
        let yearStr = '';
        let monthStr = '';
        let dayStr = '';

        if (parts.length === 3) {
          yearStr = parts[0];
          const monthIdx = parseInt(parts[1], 10) - 1;
          const INDONESIAN_MONTHS = [
            'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
            'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
          ];
          const mNum = monthIdx + 1;
          const mName = INDONESIAN_MONTHS[monthIdx] || 'Januari';
          monthStr = `${mNum}. ${mName}`;
          dayStr = String(parseInt(parts[2], 10));
        } else {
          const dateObj = new Date();
          yearStr = String(dateObj.getFullYear());
          const INDONESIAN_MONTHS = [
            'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
            'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
          ];
          const mNum = dateObj.getMonth() + 1;
          const mName = INDONESIAN_MONTHS[dateObj.getMonth()];
          monthStr = `${mNum}. ${mName}`;
          dayStr = String(dateObj.getDate());
        }

        // Dynamic companyCode from userProfile so new companies have their own segregated Drive folder
        const activeCompanyCode = (userProfile?.companyDetails?.code || userProfile?.companyId || 'nmsa').toLowerCase().trim();
        const folderCompanyUpper = activeCompanyCode.toUpperCase();
        
        console.log('[Drive Upload] Memulai pembuatan struktur direktori:', { company: folderCompanyUpper, yearStr, monthStr, dayStr });
        
        setSaveProgress('1/6. Mencari/Membuat folder utama: "Voucher-APP"...');
        const rootId = 'root';
        const voucherAppId = await getOrCreateFolder(token, 'Voucher-APP', rootId);
        // CRITICAL: If getOrCreateFolder auto-refreshed an expired token, immediately sync local `token`
        // so all subsequent Drive API calls in this save use the fresh valid token!
        const refreshedTok = getStoredGoogleDriveToken(true);
        if (refreshedTok) {
          token = refreshedTok;
        }
        console.log('[Drive Upload] Folder "Voucher-APP" ID:', voucherAppId);

        setSaveProgress(`2/6. Mencari/Membuat folder perusahaan: "${folderCompanyUpper}"...`);
        const companyId = await getOrCreateFolder(token, folderCompanyUpper, voucherAppId);
        console.log(`[Drive Upload] Folder perusahaan "${folderCompanyUpper}" ID:`, companyId);

        setSaveProgress(`3/6. Mencari/Membuat folder tahun: "${yearStr}"...`);
        const yearId = await getOrCreateFolder(token, yearStr, companyId);
        console.log(`[Drive Upload] Folder tahun "${yearStr}" ID:`, yearId);

        setSaveProgress(`4/6. Mencari/Membuat folder bulan: "${monthStr}"...`);
        const monthId = await getOrCreateFolder(token, monthStr, yearId);
        console.log(`[Drive Upload] Folder bulan "${monthStr}" ID:`, monthId);

        setSaveProgress(`5/6. Mencari/Membuat folder tanggal: "${dayStr}"...`);
        const dayId = await getOrCreateFolder(token, dayStr, monthId);
        console.log(`[Drive Upload] Folder tanggal "${dayStr}" ID:`, dayId);

        // Base name computation based on invoice or standard payment
        const cleanJenis = (jenisPengajuan || 'Pengajuan').trim().replace(/[\/\\?%*:|"<>.]/g, '');
        const cleanPenerima = (dibayarkanKepada || 'Penerima').trim().replace(/[\/\\?%*:|"<>.]/g, '');
        const cleanKode = (kode || '').trim().replace(/[\/\\?%*:|"<>.]/g, '-');
        
        let txBaseName = '';
        if (isInvoice && invoiceNumber) {
          const cleanInv = invoiceNumber.trim().replace(/[\/\\?%*:|"<>.]/g, '');
          txBaseName = `Pembayaran-${cleanInv}`;
        } else {
          txBaseName = `Pembayaran-${cleanJenis}+${cleanPenerima}`;
        }

        const txFolderName = cleanKode ? `${cleanKode} - ${txBaseName}` : txBaseName;

        // Check if date was moved from a previous date
        const oldTanggal = initialSubmission?.tanggal;
        const isDateChanged = Boolean(initialSubmission && oldTanggal && oldTanggal !== tanggal);
        const oldFolderId = (initialSubmission as any)?.googleDriveFolderId;
        
        // 1. Resolve Old Date Hierarchy if transaction date was changed
        let oldDayFolderId: string | null = null;
        let oldDayStr = '';
        if (isDateChanged && oldTanggal) {
          const oldParts = oldTanggal.split('-');
          if (oldParts.length === 3) {
            const oldYearStr = oldParts[0];
            const oldMonthIdx = parseInt(oldParts[1], 10) - 1;
            const INDONESIAN_MONTHS = [
              'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
              'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
            ];
            const oldMNum = oldMonthIdx + 1;
            const oldMName = INDONESIAN_MONTHS[oldMonthIdx] || 'Januari';
            const oldMonthStr = `${oldMNum}. ${oldMName}`;
            oldDayStr = String(parseInt(oldParts[2], 10));

            try {
              const oldYearId = await findExistingFolder(token, oldYearStr, companyId);
              if (oldYearId) {
                const oldMonthId = await findExistingFolder(token, oldMonthStr, oldYearId);
                if (oldMonthId) {
                  oldDayFolderId = await findExistingFolder(token, oldDayStr, oldMonthId);
                }
              }
            } catch (e) {
              console.warn('[Drive Check] Gagal mencari hierarki folder tanggal lama:', e);
            }
          }
        }

        // 2. Search for any existing folders in Google Drive matching this voucher code or name
        // (to handle folders created under previous dates, renamed dates, or duplicates)
        const voucherSearchKey = (cleanKode && cleanKode.length >= 4 && cleanKode !== 'HO') 
          ? cleanKode 
          : (initialSubmission?.kode && initialSubmission.kode.length >= 4 ? initialSubmission.kode.replace(/[\/\\?%*:|"<>.]/g, '-') : '');

        let matchingFolders: Array<{ id: string; name: string; parents?: string[] }> = [];
        if (voucherSearchKey) {
          try {
            const qSearch = `name contains '${voucherSearchKey.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
            const searchResp = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(qSearch)}&fields=files(id,name,parents)`, {
              headers: { Authorization: `Bearer ${token}` }
            });
            if (searchResp.ok) {
              const sData = await searchResp.json();
              if (Array.isArray(sData.files)) {
                matchingFolders = sData.files;
              }
            }
          } catch (e) {
            console.warn('[Drive Search] Warning searching voucher folders:', e);
          }
        }

        // Also check oldFolderId if not in matchingFolders
        if (oldFolderId && !matchingFolders.some(f => f.id === oldFolderId)) {
          try {
            const checkFolderRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${oldFolderId}?fields=id,name,parents,trashed`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (checkFolderRes.ok) {
              const fInfo = await checkFolderRes.json();
              if (!fInfo.trashed) {
                matchingFolders.push(fInfo);
              }
            }
          } catch (_) {}
        }

        // Also check oldDayFolderId if available
        if (oldDayFolderId) {
          try {
            const oldDayFiles = await searchChildFolders(token, oldDayFolderId);
            for (const odf of oldDayFiles) {
              const isMatch = (voucherSearchKey && odf.name.includes(voucherSearchKey)) ||
                              (initialSubmission?.kode && odf.name.includes(initialSubmission.kode)) ||
                              odf.name === txFolderName;
              if (isMatch && !matchingFolders.some(f => f.id === odf.id)) {
                matchingFolders.push({ ...odf, parents: [oldDayFolderId] });
              }
            }
          } catch (_) {}
        }

        // Also check current dayId for legacy folder (e.g. "Tiket Pesawat - Traveloka") or previous duplicates
        const legacyTxFolderName = `${cleanJenis} - ${cleanPenerima}`;
        try {
          const currentDayFiles = await searchChildFolders(token, dayId);
          for (const cdf of currentDayFiles) {
            const isMatch = (voucherSearchKey && cdf.name.includes(voucherSearchKey)) ||
                            (initialSubmission?.kode && cdf.name.includes(initialSubmission.kode)) ||
                            cdf.name === txFolderName ||
                            cdf.name === legacyTxFolderName;
            if (isMatch && !matchingFolders.some(f => f.id === cdf.id)) {
              matchingFolders.push({ ...cdf, parents: [dayId] });
            }
          }
        } catch (_) {}

        console.log(`[Drive Folder Handler] Ditemukan ${matchingFolders.length} folder terkait transaksi:`, matchingFolders);

        // 3. Process matched folders:
        // A. Identify if a folder already exists under the new date folder (`dayId`)
        // Prefer exact standard folder name first, otherwise any match
        const exactMatchInNewDay = matchingFolders.find(f => (f.parents || []).includes(dayId) && f.name === txFolderName);
        const existingInNewDay = exactMatchInNewDay || matchingFolders.find(f => (f.parents || []).includes(dayId));

        if (existingInNewDay) {
          targetFolderId = existingInNewDay.id;
          console.log('[Drive Upload] Menggunakan folder yang sudah ada di tanggal baru:', targetFolderId);
          if (existingInNewDay.name !== txFolderName) {
            await fetch(`https://www.googleapis.com/drive/v3/files/${targetFolderId}`, {
              method: 'PATCH',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: txFolderName }),
            }).catch(() => {});
          }
        }

        // B. If no folder exists in new date folder yet, MOVE an existing folder from the old date!
        if (!targetFolderId && matchingFolders.length > 0) {
          const folderToMove = matchingFolders[0];
          setSaveProgress(`Memindahkan folder dari tanggal ${oldDayStr || 'sebelumnya'} ke tanggal ${dayStr}...`);
          try {
            const oldParentsStr = (folderToMove.parents || []).join(',');
            const moveUrl = `https://www.googleapis.com/drive/v3/files/${folderToMove.id}?addParents=${dayId}${oldParentsStr ? `&removeParents=${oldParentsStr}` : ''}&fields=id,name,parents`;
            const moveRes = await fetch(moveUrl, {
              method: 'PATCH',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: txFolderName }),
            });
            if (moveRes.ok) {
              targetFolderId = folderToMove.id;
              console.log(`[Drive Move] Berhasil memindahkan folder ${folderToMove.id} ke tanggal ${dayStr}!`);
            }
          } catch (mErr) {
            console.warn('[Drive Move] Gagal memindahkan folder, akan membuat folder baru:', mErr);
          }
        }

        // C. If still no targetFolderId, create it now under dayId
        if (!targetFolderId) {
          setSaveProgress(`6/6. Mencari/Membuat folder transaksi khusus: "${txFolderName}"...`);
          targetFolderId = await getOrCreateFolder(token, txFolderName, dayId);
          console.log('[Drive Upload] Folder Transaksi Khusus ID Baru:', targetFolderId);
        }

        // 4. CRITICAL: Clean up, merge files, and DELETE all duplicate folders that remain under the old date or inside dayId!
        // This ensures NO orphan or duplicate folders like 'Tiket Pesawat - Traveloka' are left behind!
        for (const f of matchingFolders) {
          if (f.id !== targetFolderId) {
            try {
              setSaveProgress(`Menggabungkan isi file dari folder duplikat (${f.name})...`);
              console.log(`[Drive Cleanup] Menggabungkan isi folder duplikat di Drive: ${f.name} (ID: ${f.id}) ke ${targetFolderId}`);
              
              // Move all contents from f into targetFolderId
              const childRes = await fetch(
                `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
                  `'${f.id}' in parents and trashed = false`
                )}&fields=files(id,name,mimeType)&pageSize=100`,
                { headers: { Authorization: `Bearer ${token}` } }
              );
              if (childRes.ok) {
                const childData = await childRes.json();
                for (const item of (childData.files || [])) {
                  if (item.mimeType === 'application/vnd.google-apps.folder') {
                    const subDestId = await getOrCreateFolder(token, item.name, targetFolderId);
                    const subChildRes = await fetch(
                      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
                        `'${item.id}' in parents and trashed = false`
                      )}&fields=files(id)&pageSize=100`,
                      { headers: { Authorization: `Bearer ${token}` } }
                    );
                    if (subChildRes.ok) {
                      const scData = await subChildRes.json();
                      for (const sc of (scData.files || [])) {
                        await fetch(`https://www.googleapis.com/drive/v3/files/${sc.id}?addParents=${subDestId}&removeParents=${item.id}`, {
                          method: 'PATCH',
                          headers: { Authorization: `Bearer ${token}` }
                        }).catch(() => {});
                      }
                    }
                    await fetch(`https://www.googleapis.com/drive/v3/files/${item.id}`, {
                      method: 'DELETE',
                      headers: { Authorization: `Bearer ${token}` }
                    }).catch(() => {});
                  } else {
                    await fetch(`https://www.googleapis.com/drive/v3/files/${item.id}?addParents=${targetFolderId}&removeParents=${f.id}`, {
                      method: 'PATCH',
                      headers: { Authorization: `Bearer ${token}` }
                    }).catch(() => {});
                  }
                }
              }

              console.log(`[Drive Cleanup] Menghapus folder duplikat lama di Drive: ${f.name} (ID: ${f.id})`);
              await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` }
              });
              console.log(`✓ [Drive Cleanup] Folder duplikat lama berhasil dihapus: ${f.id}`);
            } catch (delErr) {
              console.warn(`Gagal membersihkan/menghapus folder duplikat lama ${f.id}:`, delErr);
            }
          }
        }

        // Reusable upload function: never destructively deletes existing attachments
        const uploadFileToFolder = async (
          fileName: string,
          fileMimeType: string,
          fileBytes: Uint8Array,
          folderId: string
        ): Promise<{ url: string; name: string }> => {
          return executeDriveApiWithAutoRefresh(async (driveToken) => {
            const fileBlob = new Blob([fileBytes], { type: fileMimeType });
            const compiledFile = new File([fileBlob], fileName, { type: fileMimeType });

            const metadata = {
              name: fileName,
              mimeType: fileMimeType,
              parents: [folderId],
            };

            const formData = new FormData();
            formData.append(
              'metadata',
              new Blob([JSON.stringify(metadata)], { type: 'application/json' })
            );
            formData.append('file', compiledFile);

            const res = await fetch(
              'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${driveToken}`,
                },
                body: formData,
              }
            );

            if (res.status === 401) {
              throw new Error('UNAUTHORIZED_401');
            }

            if (!res.ok) {
              const errorText = await res.text();
              throw new Error(`Gagal mengunggah file '${fileName}' ke Drive: ${errorText}`);
            }

            const fileData = await res.json();

            // Automatically configure resilient multi-account & public sharing permissions
            try {
              await ensureGoogleDriveFileSharing(fileData.id, driveToken);
            } catch (perErr) {
              console.warn('Could not set permissions for uploaded file:', fileName, perErr);
            }

            return {
              url: fileData.webViewLink || `https://drive.google.com/file/d/${fileData.id}/view?usp=drivesdk`,
              name: fileData.name || fileName,
            };
          }, { actionName: `upload ${fileName}` });
        };

        // Create a temporary object representation for PDF drawing (including active company identity & kop surat)
        const resolvedPdfCompanyId = (
          initialSubmission?.companyId ||
          userProfile?.companyId ||
          (typeof window !== 'undefined' ? localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_ID') : '') ||
          'nmsa'
        ).toLowerCase().trim();
        const resolvedPdfCompanyName =
          initialSubmission?.companyName ||
          userProfile?.companyName ||
          userProfile?.companyDetails?.fullName ||
          (typeof window !== 'undefined' ? localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_NAME') : '') ||
          '';
        const resolvedPdfCompanyLogoUrl =
          initialSubmission?.companyLogoUrl ||
          userProfile?.companyDetails?.logoUrl ||
          userProfile?.companyLogoUrl ||
          (typeof window !== 'undefined' ? localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_LOGO_URL') : '') ||
          '';

        const tempSubmissionForPdf: Partial<Submission> = {
          companyId: resolvedPdfCompanyId,
          companyName: resolvedPdfCompanyName,
          companyLogoUrl: resolvedPdfCompanyLogoUrl,
          lokasi,
          tanggal,
          jenisPengajuan,
          kode,
          dibayarkanKepada,
          dibayarkanDengan,
          notes,
          dibuatOleh,
          disetujuiOleh,
          diverifikasiOleh,
          diverifikasiJabatan,
          disetujuiOleh2,
          disetujuiJabatan2,
          dibukukanOleh,
          dibukukanJabatan,
          f1Signers: initialSubmission?.f1Signers,
          f2Signers: initialSubmission?.f2Signers,
          signatureStyle: initialSubmission?.signatureStyle,
          f2ApprovedBy: initialSubmission?.f2ApprovedBy,
          items: items.map(item => ({
            ...item,
            total: Number(item.total) || 0
          }))
        };

        // Helper to delete old F1 & F2 files to avoid duplicates when regenerating
        const deleteOldF1AndF2 = async (folderId: string) => {
          try {
            const res = await fetch(
              `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
                `('${folderId}' in parents and trashed = false) and (name starts with 'F1 -' or name starts with 'F2 -' or name = 'F1.pdf' or name = 'F2.pdf')`
              )}&fields=files(id,name)`,
              {
                headers: {
                  Authorization: `Bearer ${token}`,
                },
              }
            );
            if (res.ok) {
              const data = await res.json();
              if (data.files && data.files.length > 0) {
                console.log('[Drive Upload] Deleting old F1/F2 files to prevent duplicates:', data.files);
                for (const file of data.files) {
                  await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}`, {
                    method: 'DELETE',
                    headers: {
                      Authorization: `Bearer ${token}`,
                    },
                  });
                }
              }
            }
          } catch (err) {
            console.warn('Gagal menghapus F1/F2 lama:', err);
          }
        };

        // Delete old F1 and F2
        await deleteOldF1AndF2(targetFolderId);

        // 2. Generate and Upload F1
        setSaveProgress('Membuat Dokumen PDF Bukti Pengeluaran Kas/Bank (F1)...');
        const f1PdfBytes = await generateF1PdfBytes(tempSubmissionForPdf, calculatedGrandTotal);
        setSaveProgress('Mengunggah Dokumen F1 ke Google Drive...');
        const f1Data = await uploadFileToFolder(`F1 - ${txBaseName}.pdf`, 'application/pdf', f1PdfBytes, targetFolderId);
        finalFiles.push({
          url: f1Data.url,
          name: f1Data.name,
          isF1: true
        });

        // 3. Generate and Upload F2 ONLY IF enableF2 is TRUE
        if (enableF2) {
          setSaveProgress('Membuat Dokumen PDF Form Pengajuan HO (F2)...');
          const f2PdfBytes = await generateF2PdfBytes(tempSubmissionForPdf, calculatedGrandTotal, undefined, false);
          setSaveProgress('Mengunggah Dokumen F2 ke Google Drive...');
          const f2Data = await uploadFileToFolder(`F2 - ${txBaseName}.pdf`, 'application/pdf', f2PdfBytes, targetFolderId);
          finalFiles.push({
            url: f2Data.url,
            name: f2Data.name,
            isF2: true
          });
        }

        // 4. Upload normal selected attachments (fileItems)
        const getFileExtensionForSave = (filename: string): string => {
          const lastDot = filename.lastIndexOf('.');
          return lastDot !== -1 ? filename.substring(lastDot).toLowerCase() : '';
        };

        const getCleanOriginalName = (filename: string): string => {
          if (!filename) return '';
          // Strip system-added prefixes to restore the original name
          let cleaned = filename.replace(/^Lampiran - \([^-]+\s*-\s*[^)]+\)\s*-\s*/i, '');
          cleaned = cleaned.replace(/^File Pendukung Transaksi - \([^-]+\s*-\s*[^)]+\)\s*-\s*/i, '');
          cleaned = cleaned.replace(/^[^-]+ - \([^-]+\s*-\s*[^)]+\)\s*-\s*/i, '');
          
          REQUIRED_TRANSACTION_DOCS.forEach(doc => {
            const rx = new RegExp(`^${doc.label}\\s*-\\s*`, 'i');
            cleaned = cleaned.replace(rx, '');
          });
          return cleaned.trim() || filename;
        };

        const usedNames = new Set<string>();
        // Add system-generated files to usedNames to avoid conflicts
        usedNames.add(`F1 - ${txBaseName}.pdf`.toLowerCase());
        if (enableF2) {
          usedNames.add(`F2 - ${txBaseName}.pdf`.toLowerCase());
        }

        // Pre-scan all items to register existing files and determine starting counters accurately
        let maxB = 0;
        let maxInv = 0;
        let maxPetty = 0;

        for (const item of fileItems) {
          if (item.name) {
            usedNames.add(item.name.toLowerCase());

            const bMatch = item.name.match(/^B(\d+)\s*-\s*/i);
            if (bMatch) {
              const num = parseInt(bMatch[1], 10);
              if (!isNaN(num) && num > maxB) maxB = num;
            }

            const invMatch = item.name.match(/^INV(\d*)\s*-\s*/i);
            if (invMatch) {
              const num = invMatch[1] ? parseInt(invMatch[1], 10) : 1;
              if (!isNaN(num) && num > maxInv) maxInv = num;
            }

            const pcMatch = item.name.match(/^PettyCash(\d*)\s*-\s*/i);
            if (pcMatch) {
              const num = pcMatch[1] ? parseInt(pcMatch[1], 10) : 1;
              if (!isNaN(num) && num > maxPetty) maxPetty = num;
            }
          }
        }

        let bCounter = maxB + 1;
        let invCounter = maxInv + 1;
        let pettyCashCounter = maxPetty + 1;

        for (let i = 0; i < fileItems.length; i++) {
          const item = fileItems[i];
          // Skip if they are older versions of generated F1/F2 files to avoid infinite loops / redundant pages
          const nameStr = item.name || '';
          const isSystemGenerated = 
            (nameStr.startsWith('F1 - ') && nameStr.endsWith('.pdf')) ||
            (nameStr.startsWith('F2 - ') && nameStr.endsWith('.pdf'));
          if (isSystemGenerated) {
            continue;
          }

          if (item.isDrive && item.url) {
            // Berkas sudah ada di Google Drive, tidak perlu diunduh dan diunggah ulang
            finalFiles.push({
              url: item.url,
              name: item.name,
              docType: item.docType
            });
            usedNames.add(item.name.toLowerCase());
            continue;
          }

          setSaveProgress(`Mengunggah Berkas Lampiran (${i + 1}/${fileItems.length}): ${item.name}...`);
          let fileBytes: Uint8Array | null = null;
          let mimeType = 'application/octet-stream';
          const originalName = item.name;

          if (item.file) {
            fileBytes = new Uint8Array(await item.file.arrayBuffer());
            mimeType = item.file.type || 'application/octet-stream';
          } else if (item.isDrive && item.url) {
            fileBytes = await downloadGoogleDriveFile(item.url, token);
            const extLower = getFileExtensionForSave(originalName);
            if (extLower === '.pdf') mimeType = 'application/pdf';
            else if (extLower === '.png') mimeType = 'image/png';
            else if (extLower === '.jpg' || extLower === '.jpeg') mimeType = 'image/jpeg';
            else if (extLower === '.gif') mimeType = 'image/gif';
            else if (extLower === '.webp') mimeType = 'image/webp';
          }

          if (!fileBytes) {
            console.warn('Skipping file as bytes are empty:', originalName);
            if (item.isDrive && item.url) {
              finalFiles.push({
                url: item.url,
                name: item.name,
                docType: item.docType
              });
            }
            continue;
          }

          if (mimeType.startsWith('image/') || /\.jpe?g|\.png/i.test(originalName)) {
            try {
              setSaveProgress(`Mengubah gambar ke PDF (${i + 1}/${fileItems.length}): ${item.name}...`);
              fileBytes = await convertImageToPdf(fileBytes, mimeType);
              mimeType = 'application/pdf';
            } catch (convErr) {
              console.warn('Gagal mengubah gambar ke PDF:', convErr);
            }
          }

          const ext = mimeType === 'application/pdf' ? '.pdf' : (getFileExtensionForSave(originalName) || '.bin');
          
          let finalFileName = '';
          while (true) {
            let prefix = '';
            if (item.docType === 'invoice_vendor') {
              prefix = invCounter === 1 ? 'INV' : `INV${invCounter}`;
              invCounter++;
            } else if (item.docType === 'petty_cash_report') {
              prefix = pettyCashCounter === 1 ? 'PettyCash' : `PettyCash${pettyCashCounter}`;
              pettyCashCounter++;
            } else {
              prefix = `B${bCounter}`;
              bCounter++;
            }

            const candidate = `${prefix} - ${txBaseName}${ext}`;
            if (!usedNames.has(candidate.toLowerCase())) {
              finalFileName = candidate;
              usedNames.add(candidate.toLowerCase());
              break;
            }
          }

          const resData = await uploadFileToFolder(finalFileName, mimeType, fileBytes, targetFolderId);
          finalFiles.push({
            url: resData.url,
            name: resData.name,
            docType: item.docType
          });
        }

        // 5. Upload Bukti Pembayaran file to its special subfolder: "Bukti Pembayaran"
        if (buktiPembayaranFile) {
          setSaveProgress('Membuat/Mencari folder "Bukti Pembayaran"...');
          const folderBuktiBayarId = await getOrCreateFolder(token, 'Bukti Pembayaran', targetFolderId);
          
          setSaveProgress(`Mengunggah berkas Bukti Pembayaran: ${buktiPembayaranFile.name}...`);
          let bytes = new Uint8Array(await buktiPembayaranFile.arrayBuffer());
          let mime = buktiPembayaranFile.type || 'application/octet-stream';
          
          let paymentExt = getFileExtensionForSave(buktiPembayaranFile.name) || '.pdf';
          if (mime.startsWith('image/') || /\.jpe?g|\.png/i.test(buktiPembayaranFile.name)) {
            try {
              setSaveProgress('Mengubah gambar bukti pembayaran ke PDF...');
              bytes = await convertImageToPdf(bytes, mime);
              mime = 'application/pdf';
              paymentExt = '.pdf';
            } catch (convErr) {
              console.warn('Gagal mengubah bukti pembayaran ke PDF:', convErr);
            }
          }
          
          const finalName = `BUKTI_BAYAR - ${txBaseName}${paymentExt}`;
          
          const uploadResult = await uploadFileToFolder(finalName, mime, bytes, folderBuktiBayarId);
          finalBuktiPembayaran = uploadResult;
          finalFiles.push({
            url: uploadResult.url,
            name: uploadResult.name,
            isBuktiPembayaran: true
          });
        } else if (buktiPembayaranDrive) {
          finalBuktiPembayaran = buktiPembayaranDrive;
          if (!finalFiles.some(f => f.url === buktiPembayaranDrive.url)) {
            finalFiles.push({
              url: buktiPembayaranDrive.url,
              name: buktiPembayaranDrive.name,
              isBuktiPembayaran: true
            });
          }
        } else if (initialSubmission) {
          // If no new proof was explicitly uploaded, preserve any previous payment proof files
          const existingProofs = (initialSubmission.googleDriveFiles || []).filter(f => f.isBuktiPembayaran);
          for (const ep of existingProofs) {
            if (!finalFiles.some(f => f.url === ep.url)) {
              finalFiles.push(ep);
            }
          }
        }

        // 6. Upload Petty Cash LPJ file to dedicated Petty Cash directory if isPettyCash is true
        if (isPettyCash) {
          if (pettyCashLocalFile) {
            setSaveProgress('Membuat/Mencari folder Laporan Pertanggungjawaban Petty Cash...');
            const pchyHierarchyId = await getOrCreatePettyCashFolderHierarchy(
              token,
              pettyCashCustodian,
              yearStr,
              monthStr,
              dayStr
            );
            
            setSaveProgress(`Mengunggah berkas Laporan Petty Cash: ${pettyCashLocalFile.name}...`);
            let pchyBytes = new Uint8Array(await pettyCashLocalFile.arrayBuffer());
            let pchyMime = pettyCashLocalFile.type || 'application/octet-stream';
            
            let pchyExt = getFileExtensionForSave(pettyCashLocalFile.name) || '.pdf';
            if (pchyMime.startsWith('image/') || /\.jpe?g|\.png/i.test(pettyCashLocalFile.name)) {
              try {
                setSaveProgress('Mengubah gambar laporan petty cash ke PDF...');
                pchyBytes = await convertImageToPdf(pchyBytes, pchyMime);
                pchyMime = 'application/pdf';
                pchyExt = '.pdf';
              } catch (convErr) {
                console.warn('Gagal mengubah berkas laporan petty cash ke PDF:', convErr);
              }
            }
            
            let pchyFinalName = `PettyCash - ${txBaseName}${pchyExt}`;
            
            const pchyUploadResult = await uploadFileToFolder(pchyFinalName, pchyMime, pchyBytes, pchyHierarchyId);
            finalPettyCashFile = pchyUploadResult;
            
            finalFiles.push({
              url: pchyUploadResult.url,
              name: pchyUploadResult.name,
              docType: 'petty_cash_report'
            });
          } else if (pettyCashDriveFile) {
            finalPettyCashFile = pettyCashDriveFile;
            finalFiles.push({
              url: pettyCashDriveFile.url,
              name: pettyCashDriveFile.name,
              docType: 'petty_cash_report'
            });
          }
        }
      } catch (driveErr: any) {
        console.warn('[Drive Upload Warning] Upload file ke Google Drive gagal/ditunda:', driveErr);
        if (initialSubmission?.googleDriveFiles && initialSubmission.googleDriveFiles.length > 0) {
          finalFiles = initialSubmission.googleDriveFiles;
          finalBuktiPembayaran = initialSubmission.buktiPembayaran || undefined;
          finalPettyCashFile = initialSubmission.pettyCashFile || undefined;
        } else if (fileItems.length > 0) {
          finalFiles = fileItems.map(item => ({
            url: item.url || '',
            name: item.name,
            docType: item.docType
          }));
        }
      }
      } else {
        // If Google Drive is not connected or token is falsy, preserve existing files, payment proof and petty cash
        if (initialSubmission?.googleDriveFiles && initialSubmission.googleDriveFiles.length > 0) {
          finalFiles = initialSubmission.googleDriveFiles;
          finalBuktiPembayaran = initialSubmission.buktiPembayaran || undefined;
          finalPettyCashFile = initialSubmission.pettyCashFile || undefined;
        } else if (fileItems.length > 0) {
          finalFiles = fileItems.map(item => ({
            url: item.url || '',
            name: item.name,
            docType: item.docType
          }));
        }
      }

      // Extract the first non-form attachment link as the legacy single-file fallback URL
      const firstRealAttachment = finalFiles.find(f => !f.isF1 && !f.isF2 && !f.isBuktiPembayaran && f.docType !== 'petty_cash_report');
      const finalFileUrl = firstRealAttachment ? firstRealAttachment.url : '';
      const finalFileName = firstRealAttachment ? firstRealAttachment.name : '';

      const cleanedItems = items.map(item => ({
        ...item,
        total: Number(item.total) || 0
      }));

      // Ensure the Lunas status is determined by the presence of a payment proof document
      // uploaded on the dedicated "bukti pembayaran" uploader, or if marked as paid.
      const hasPaymentProof = !!(
        finalBuktiPembayaran ||
        buktiPembayaranFile ||
        buktiPembayaranDrive ||
        (initialSubmission?.googleDriveFiles || []).some(f => f.isBuktiPembayaran)
      );
      const isLunas = hasPaymentProof || status === 'Lunas' || (initialSubmission?.status === 'Lunas');

      // Normalize dibayarkanKepada: match against registered holders first (case-insensitive / incomplete), fallback to clean Title Case
      const rawPenerima = (dibayarkanKepada || '').trim();
      const matchedHolderForPenerima = effectiveHolders.find(h => areNamesSimilar(h, rawPenerima).isMatch);
      const normalizedPenerima = matchedHolderForPenerima || (rawPenerima ? toTitleCase(rawPenerima) : '');

      // Normalize custodian for Petty Cash (always matches penerima if petty cash)
      const rawCustodian = (pettyCashCustodian || dibayarkanKepada || '').trim();
      const matchedHolderForCustodian = effectiveHolders.find(h => areNamesSimilar(h, rawCustodian).isMatch);
      const normalizedCustodian = isPettyCash 
        ? normalizedPenerima 
        : (matchedHolderForCustodian || (rawCustodian ? toTitleCase(rawCustodian) : (effectiveHolders[0] || 'Suryo Pranoto')));

      const numDp = (status === 'DP / Cicilan' && dpAmount !== '' && !isNaN(Number(dpAmount))) ? Number(dpAmount) : 0;
      
      // Follow the user's explicit status selection.
      // Transactions are NOT cicilan unless explicitly selected as 'DP / Cicilan'.
      // If a payment proof document is present or status was selected as Lunas, mark as 'Lunas'!
      const finalStatus: 'Lunas' | 'Belum Lunas' | 'DP / Cicilan' = status === 'DP / Cicilan'
        ? 'DP / Cicilan'
        : ((status === 'Lunas' || isLunas) ? 'Lunas' : 'Belum Lunas');

      let effectiveRiwayatCicilan: CicilanPaymentRecord[] | undefined = undefined;
      let effectiveDpAmount: number | undefined = undefined;
      let effectiveCicilanNotes: string | undefined = undefined;

      if (finalStatus === 'DP / Cicilan') {
        effectiveDpAmount = numDp > 0 ? numDp : undefined;
        effectiveCicilanNotes = (cicilanNotes || '').trim() || 'Pembayaran DP / Termin Ke-1';
        
        let existingHist = initialSubmission?.riwayatCicilan ? [...initialSubmission.riwayatCicilan] : [];
        if (existingHist.length === 0 && numDp > 0) {
          existingHist = [{
            id: `pay_initial_${Date.now()}`,
            tanggal: tanggal || new Date().toISOString().split('T')[0],
            nominal: numDp,
            sisaSetelahBayar: Math.max(0, calculatedGrandTotal - numDp),
            keterangan: effectiveCicilanNotes,
            buktiPembayaran: finalBuktiPembayaran,
            createdAt: new Date().toISOString()
          }];
        }
        effectiveRiwayatCicilan = existingHist.length > 0 ? existingHist : undefined;
      } else {
        // If the transaction is NOT 'DP / Cicilan' (e.g. Belum Lunas or Lunas Selesai):
        // Only preserve previous installment history if it already had genuine multi-stage history (> 1 payments)
        // and user is completing it to Lunas. Otherwise, wipe any dummy installment residue!
        if (finalStatus === 'Lunas' && initialSubmission?.riwayatCicilan && initialSubmission.riwayatCicilan.length > 1) {
          effectiveRiwayatCicilan = initialSubmission.riwayatCicilan;
          effectiveDpAmount = initialSubmission.dpAmount;
          effectiveCicilanNotes = initialSubmission.cicilanNotes;
        } else {
          effectiveRiwayatCicilan = undefined;
          effectiveDpAmount = undefined;
          effectiveCicilanNotes = undefined;
        }
      }

      const payload: Submission = {
        id: id || `sub-${Date.now()}`,
        companyId: (initialSubmission?.companyId || userProfile?.companyId || localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_ID') || 'nmsa').toLowerCase().trim(),
        companyName: initialSubmission?.companyName || userProfile?.companyName || localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_NAME') || undefined,
        companyLogoUrl: initialSubmission?.companyLogoUrl || userProfile?.companyDetails?.logoUrl || userProfile?.companyLogoUrl || localStorage.getItem('NUSANTARA_ACTIVE_COMPANY_LOGO_URL') || undefined,
        lokasi,
        tanggal,
        jenisPengajuan,
        kode,
        dibayarkanKepada: normalizedPenerima,
        dibayarkanDengan: 'Cek/Transfer',
        status: finalStatus,
        dpAmount: effectiveDpAmount,
        cicilanNotes: effectiveCicilanNotes,
        riwayatCicilan: effectiveRiwayatCicilan,
        rekeningTujuan: rekeningTujuan || undefined,
        notes,
        
        // Save Invoice & Mandatory DJP Bukti Potong (< 5th next month) properties
        isInvoice,
        invoiceNumber: isInvoice ? (invoiceNumber.trim() || kode) : invoiceNumber,
        invoiceDate,
        invoiceAmount: isInvoice
          ? (invoiceAmount !== '' && !isNaN(Number(invoiceAmount)) ? Number(invoiceAmount) : calculatedGrandTotal)
          : (invoiceAmount !== '' ? Number(invoiceAmount) : undefined),
        sendToAgenda: isInvoice ? sendToAgenda : false,
        taxBuktiPotongRequired: isInvoice ? true : false,
        taxReminderActivatedAt: isInvoice
          ? (initialSubmission?.taxReminderActivatedAt || new Date().toISOString())
          : initialSubmission?.taxReminderActivatedAt,
        agendaItemId: initialSubmission?.agendaItemId,
        specialAgendaReminder: Boolean(specialAgendaReminder),
        specialAgendaDueDate: specialAgendaReminder ? (specialAgendaDueDate || tanggal) : undefined,
        specialAgendaNote: specialAgendaReminder ? (specialAgendaNote.trim() || undefined) : undefined,
        pph23Rate: initialSubmission?.pph23Rate,
        pph23Amount: initialSubmission?.pph23Amount,
        dppAmount: initialSubmission?.dppAmount,
        bupotNumber: initialSubmission?.bupotNumber,
        bupotStatus: initialSubmission?.bupotStatus,
        bupotDate: initialSubmission?.bupotDate,
        vendorNpwp: initialSubmission?.vendorNpwp,
        bupotDriveUrl: initialSubmission?.bupotDriveUrl,
        bupotFileName: initialSubmission?.bupotFileName,
        djpReported: initialSubmission?.djpReported,
        djpReportedAt: initialSubmission?.djpReportedAt,
        djpReportedBy: initialSubmission?.djpReportedBy,
        djpReportNote: initialSubmission?.djpReportNote,

        // Save Salary Slip properties
        salaryDetails: (jenisPengajuan.toLowerCase().includes('gaji') || namaKaryawanSalary) ? {
          namaKaryawan: namaKaryawanSalary || dibayarkanKepada,
          nikJabatan: nikJabatanSalary,
          periodeBulan: periodeBulanSalary,
          gajiPokok: gajiPokokSalary !== '' ? Number(gajiPokokSalary) : Number(calculatedGrandTotal),
          tunjanganJabatan: tunjanganJabatanSalary !== '' ? Number(tunjanganJabatanSalary) : 0,
          tunjanganOperasional: tunjanganOperasionalSalary !== '' ? Number(tunjanganOperasionalSalary) : 0,
          uangMakanTransport: uangMakanTransportSalary !== '' ? Number(uangMakanTransportSalary) : 0,
          bonusInsentif: bonusInsentifSalary !== '' ? Number(bonusInsentifSalary) : 0,
          potonganBpjs: potonganBpjsSalary !== '' ? Number(potonganBpjsSalary) : 0,
          potonganPajak: potonganPajakSalary !== '' ? Number(potonganPajakSalary) : 0,
          potonganLain: potonganLainSalary !== '' ? Number(potonganLainSalary) : 0,
          keteranganPotongan: keteranganPotonganSalary,
          totalGajiBersih: (
            (gajiPokokSalary !== '' ? Number(gajiPokokSalary) : Number(calculatedGrandTotal)) +
            (tunjanganJabatanSalary !== '' ? Number(tunjanganJabatanSalary) : 0) +
            (tunjanganOperasionalSalary !== '' ? Number(tunjanganOperasionalSalary) : 0) +
            (uangMakanTransportSalary !== '' ? Number(uangMakanTransportSalary) : 0) +
            (bonusInsentifSalary !== '' ? Number(bonusInsentifSalary) : 0) -
            (potonganBpjsSalary !== '' ? Number(potonganBpjsSalary) : 0) -
            (potonganPajakSalary !== '' ? Number(potonganPajakSalary) : 0) -
            (potonganLainSalary !== '' ? Number(potonganLainSalary) : 0)
          )
        } : undefined,

        // Save Petty Cash properties
        isPettyCash,
        pettyCashCustodian: isPettyCash ? normalizedCustodian : undefined,
        pettyCashFile: isPettyCash ? finalPettyCashFile : undefined,

        googleDriveFileUrl: finalFileUrl,
        googleDriveFileName: finalFileName,
        googleDriveFiles: finalFiles,
        googleDriveFolderId: targetFolderId || (initialSubmission as any)?.googleDriveFolderId,
        buktiPembayaran: finalBuktiPembayaran,
        showF2: enableF2,
        dibuatOleh,
        disetujuiOleh,
        diverifikasiOleh,
        diverifikasiJabatan,
        disetujuiOleh2,
        disetujuiJabatan2,
        dibukukanOleh,
        dibukukanJabatan,
        ...(initialSubmission?.f1Signers ? { f1Signers: initialSubmission.f1Signers } : {}),
        ...(initialSubmission?.f2Signers ? { f2Signers: initialSubmission.f2Signers } : {}),
        ...(initialSubmission?.signatureStyle ? { signatureStyle: initialSubmission.signatureStyle } : {}),
        ...(initialSubmission?.f2ApprovedBy ? { f2ApprovedBy: initialSubmission.f2ApprovedBy } : {}),

        // Project & RAB link (Accurate Online Proyek Integration)
        projectId: projectId || undefined,
        projectName: projectName || undefined,
        projectCode: projectCode || undefined,
        projectRabItemId: projectRabItemId || undefined,
        projectRabItemName: projectRabItemName || undefined,
        projectAccountCode: projectAccountCode || undefined,
        projectAccountName: projectAccountName || undefined,

        // Link to Monthly Recurring Transaction
        recurringTemplateId: initialSubmission?.recurringTemplateId || undefined,
        recurringMonth: initialSubmission?.recurringMonth || undefined,

        items: cleanedItems,
        createdAt: initialSubmission ? initialSubmission.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      // Update recipient history in localStorage for future quick selections
      if (dibayarkanKepada && dibayarkanKepada.trim()) {
        try {
          const currentHist: string[] = JSON.parse(localStorage.getItem('NUSANTARA_RECIPIENT_HISTORY') || '[]');
          const cleanName = dibayarkanKepada.trim().toUpperCase();
          if (!currentHist.includes(cleanName)) {
            const updatedHist = [cleanName, ...currentHist].slice(0, 50);
            localStorage.setItem('NUSANTARA_RECIPIENT_HISTORY', JSON.stringify(updatedHist));
          }
        } catch (e) {}
      }

      // Jika transaksi ini telah ditandai sebagai transaksi sah, pastikan ID nya dicatat ke daftar aman
      if (isMarkedLegitimateDraft || (currentDoubleInputKey && acknowledgedDoubleInputKeys.includes(currentDoubleInputKey))) {
        try {
          const stored = localStorage.getItem('acknowledged_double_submission_ids');
          const existingIds: string[] = stored ? JSON.parse(stored) : [];
          const updated = Array.from(new Set([...existingIds, payload.id]));
          localStorage.setItem('acknowledged_double_submission_ids', JSON.stringify(updated));
        } catch (e) {}
      }

      setSaveProgress('Menyimpan data transaksi ke database Firestore...');
      await onSave(payload);
    } catch (err: any) {
      console.error('[SubmissionForm Submit Error]', err);
      setValidationError(err.message || 'Sesuatu yang salah terjadi saat memproses dokumen.');
    } finally {
      setIsSaving(false);
      isSubmittingRef.current = false;
    }
  };

  // Form Submission Handler dengan Peringatan Double Input, Hari Libur & Tanggal Merah
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validasi cepat awal
    if (!dibayarkanKepada.trim()) {
      setValidationError('Penerima pembayaran (Dibayarkan Kepada) wajib diisi.');
      return;
    }
    if (!tanggal) {
      setValidationError('Tanggal pengajuan wajib ditentukan.');
      return;
    }

    // 1. Intersepsi Potensi Double Input (Transaksi & Nominal Sama di Database)
    if (hasUnacknowledgedDuplicates) {
      setSelectedDuplicateModalIndex(0);
      setIsDoubleInputConfirmModalOpen(true);
      return;
    }

    // 2. Intersepsi Hari Libur / Tanggal Merah / Akhir Pekan (Sabtu & Minggu)
    if (holidayInfo.isHolidayOrWeekend && !acknowledgedHolidayDates.includes(tanggal)) {
      setIsHolidayConfirmModalOpen(true);
      return;
    }

    await executeSave();
  };

  return (
    <div className="bg-white rounded-2xl border border-stone-205 shadow-sm overflow-hidden">
      {/* Top Gold Corporate Accent Line on Form Card */}
      <div className="h-[3px] border-header-gradient w-full"></div>
      
      {/* Form Header */}
      <div className="px-6 py-5.5 bg-stone-50 border-b border-stone-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={onCancel}
            id="btn-form-back"
            className="p-2 hover:bg-stone-150 border border-transparent hover:border-stone-250 text-stone-550 hover:text-stone-900 rounded-xl transition cursor-pointer shadow-3xs"
          >
            <ArrowLeft size={17} />
          </button>
          <h2 className="text-base sm:text-lg font-black font-display text-stone-900 uppercase tracking-wide">
            {initialSubmission ? 'Edit Data Pengajuan HO' : 'Input Pengajuan Baru'}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {isSppd && (
            <button
              type="button"
              onClick={() => setShowSppdModal(true)}
              className="px-3 py-1.5 bg-stone-900 hover:bg-amber-500 hover:text-stone-950 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 transition shadow-xs cursor-pointer"
              title="Integrasi SPPD Repo (yudiakunkerja/SPPD-Perusahaan)"
            >
              <GitBranch size={13} />
              <span>Tarik Data SPPD</span>
            </button>
          )}

          <div className="text-[10px] text-stone-400 font-mono uppercase tracking-wider font-extrabold select-none hidden md:block">
            {userProfile?.companyName || 'PT. Nusantara Mineral Sukses Abadi'}
          </div>
        </div>
      </div>

      {/* FLOATING UI ALERT NOTIFICATION: TERDETEKSI TRANSAKSI DENGAN NAMA/DESKRIPSI & NOMINAL SAMA DI BULAN INI */}
      {potentialDuplicateSubmissions.length > 0 && hasUnacknowledgedDuplicates && !isDuplicateToastDismissed && (
        <div className="sticky top-2 z-[30] mx-3 sm:mx-6 my-2 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white rounded-2xl p-3.5 sm:p-4 shadow-xl border-2 border-amber-300 animate-in fade-in slide-in-from-top-4 duration-300">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="p-2 bg-white/20 rounded-xl shrink-0 mt-0.5 shadow-3xs">
                <AlertTriangle size={20} className="text-white animate-pulse" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black uppercase tracking-wider bg-white/20 px-2 py-0.5 rounded-full">
                    Peringatan Double Input (Tanggal &amp; Kode Sama)
                  </span>
                  <span className="text-[10px] font-mono font-bold bg-amber-900/40 text-amber-100 px-2 py-0.5 rounded-full border border-white/20">
                    {potentialDuplicateSubmissions.length} Data Identik Ditemukan
                  </span>
                </div>
                <p className="text-xs text-amber-50 mt-1 font-medium leading-relaxed">
                  Terdeteksi voucher dengan <strong>Tanggal ({tanggal})</strong>, <strong>Kode ({kode})</strong>, <strong>Penerima ({potentialDuplicateSubmissions[0].matchedNameOrDescription || potentialDuplicateSubmissions[0].submission.dibayarkanKepada})</strong>, dan <strong>Nominal (Rp {potentialDuplicateSubmissions[0].matchedNominal.toLocaleString('id-ID')})</strong> yang sama persis. Ubah nomor/kode dokumen jika ini transaksi berbeda.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 w-full md:w-auto justify-end flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setSelectedDuplicateModalIndex(0);
                  setIsDoubleInputConfirmModalOpen(true);
                }}
                className="px-3 py-1.5 bg-white text-amber-900 hover:bg-amber-50 rounded-xl text-xs font-extrabold shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                <Layers size={13} className="text-amber-700" />
                <span>Bandingkan</span>
              </button>

              <button
                type="button"
                onClick={handleMarkAsLegitimateTransaction}
                className="px-3 py-1.5 bg-amber-900/60 hover:bg-amber-900/80 text-white border border-white/30 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer flex items-center gap-1.5"
              >
                <Check size={13} className="text-emerald-300 font-bold" />
                <span>Tandai Sah</span>
              </button>

              <button
                type="button"
                onClick={() => setIsDuplicateToastDismissed(true)}
                className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-xl transition cursor-pointer"
                title="Tutup Notifikasi"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="p-3.5 sm:p-6 space-y-4 sm:space-y-6 overflow-x-hidden">
        {validationError && (
          <div className="p-4 rounded-2xl border flex items-start justify-between gap-3 text-sm animate-fade-in bg-rose-50 border-rose-200 text-rose-800">
            <div className="flex items-start gap-2.5">
              <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="font-bold text-sm leading-tight text-rose-900">
                  Perhatian Pengisian Form
                </h4>
                <p className="text-xs mt-1 text-rose-700 leading-relaxed">
                  {validationError}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setValidationError('')}
              className="p-1 text-rose-400 hover:text-rose-700 rounded-lg transition cursor-pointer"
              title="Tutup Pesan"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* SECTION 1: Form & Metadata */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 bg-stone-50/50 p-5 rounded-2xl border border-stone-200">
          <div className="lg:col-span-4 pb-2 border-b border-stone-200">
            <h3 className="text-xs font-semibold uppercase font-mono tracking-wider text-stone-500">Form & Identitas</h3>
          </div>

          {/* Lokasi */}
          <div>
            <label className="block text-xs font-medium text-stone-500 mb-1">Lokasi</label>
            <input
              type="text"
              list="preset-lokasi"
              className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
              value={lokasi}
              onChange={(e) => setLokasi(e.target.value)}
            />
            <datalist id="preset-lokasi">
              {COMMON_NAMES.lokasi.map(l => <option key={l} value={l} />)}
            </datalist>
          </div>

          {/* Tanggal */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-stone-500">Tanggal Pengajuan</label>
              {holidayInfo.isHolidayOrWeekend && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 shadow-3xs animate-pulse">
                  <AlertTriangle size={10} className="text-rose-600 shrink-0" />
                  Tanggal Merah
                </span>
              )}
            </div>
            <input
              type="date"
              className={`w-full bg-white border rounded-lg py-2 px-3 text-sm focus:outline-none transition ${
                holidayInfo.isHolidayOrWeekend
                  ? 'border-rose-400 focus:ring-2 focus:ring-rose-300 bg-rose-50/40 text-rose-950 font-medium'
                  : 'border-stone-200 focus:ring-1 focus:ring-stone-400'
              }`}
              value={tanggal}
              onChange={(e) => handleDateChange(e.target.value)}
            />
            {holidayInfo.dayName && (
              <div className="mt-1 flex items-center justify-between text-[11px] font-mono">
                <span className={holidayInfo.isHolidayOrWeekend ? 'text-rose-700 font-bold' : 'text-stone-500'}>
                  {holidayInfo.dayName}
                  {holidayInfo.reason ? ` • ${holidayInfo.reason}` : ''}
                </span>
              </div>
            )}
          </div>

          {/* Jenis Pengajuan */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-medium text-stone-500">Jenis Pengajuan</label>
              {potentialDuplicateSubmissions.some(m => m.matchedFactors.sameType) && (
                <span className="text-[10px] font-mono font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300 animate-pulse">
                  ⚠️ Ada voucher sejenis ({potentialDuplicateSubmissions.filter(m => m.matchedFactors.sameType).length})
                </span>
              )}
            </div>
            <input
              type="text"
              list="preset-jenis"
              className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400 font-semibold"
              placeholder="Ketik jenis pengajuan..."
              value={jenisPengajuan}
              onChange={(e) => setJenisPengajuan(e.target.value)}
            />
            <datalist id="preset-jenis">
              {jenisOptions.map(j => <option key={j} value={j} />)}
            </datalist>
            <div className="flex items-center gap-1.5 mt-1.5">
              <button
                type="button"
                onClick={() => setJenisPengajuan('Petty Cash Lapangan')}
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md transition cursor-pointer border ${
                  jenisPengajuan.toLowerCase().includes('lapangan')
                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-3xs'
                    : 'bg-stone-50 hover:bg-emerald-50 text-stone-600 hover:text-emerald-800 border-stone-200'
                }`}
                title="Pilih Petty Cash Lapangan"
              >
                📍 Lapangan
              </button>
              <button
                type="button"
                onClick={() => setJenisPengajuan('Petty Cash Kantor Pusat')}
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md transition cursor-pointer border ${
                  (jenisPengajuan.toLowerCase().includes('pusat') || jenisPengajuan.toLowerCase().includes('ho'))
                    ? 'bg-amber-600 text-white border-amber-700 shadow-3xs'
                    : 'bg-stone-50 hover:bg-amber-50 text-stone-600 hover:text-amber-900 border-stone-200'
                }`}
                title="Pilih Petty Cash Kantor Pusat"
              >
                🏢 Kantor Pusat
              </button>
            </div>
          </div>

          {/* Kode */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-medium text-stone-500">Kode Dokumen</label>
              {isManualKode && (
                <button
                  type="button"
                  onClick={() => {
                    setIsManualKode(false);
                    const compCode = (userProfile?.companyDetails?.code || userProfile?.companyId || 'NMSA').toUpperCase();
                    const autoKode = generateAutoKode(tanggal, compCode, submissions, id);
                    if (autoKode) {
                      setKode(autoKode);
                    }
                  }}
                  className="text-[10px] text-amber-600 hover:text-amber-700 font-bold flex items-center gap-0.5"
                >
                  <Sparkles size={11} className="text-amber-500" />
                  Reset Otomatis
                </button>
              )}
            </div>
            <input
              type="text"
              className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400 font-mono font-bold"
              value={kode}
              onChange={(e) => {
                setKode(e.target.value);
                setIsManualKode(true);
              }}
            />
          </div>

          {/* Holiday / Weekend Banner Reminder */}
          {holidayInfo.isHolidayOrWeekend && (
            <div className="lg:col-span-4 bg-rose-50 border-2 border-rose-300 rounded-xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-3.5 shadow-xs animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-rose-100 text-rose-700 shrink-0 border border-rose-200 mt-0.5 md:mt-0 shadow-3xs">
                  <CalendarX size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-black text-rose-950 uppercase tracking-wide">
                      Peringatan Hari Libur / Tanggal Merah Terdeteksi
                    </span>
                    <span className="text-[10px] font-mono font-bold bg-rose-200 text-rose-900 px-2 py-0.5 rounded-full border border-rose-300">
                      {holidayInfo.reason}
                    </span>
                  </div>
                  <p className="text-xs text-rose-800 mt-1 leading-relaxed">
                    Tanggal yang Anda pilih (<strong className="text-rose-950">{holidayInfo.formattedDateIndonesian}</strong>) terdeteksi sebagai <strong>{holidayInfo.reason}</strong>. Kebijakan operasional & SOP kantor: <span className="underline decoration-rose-400 font-bold">tidak ada pembuatan transaksi atau pengeluaran kas di hari libur resmi / akhir pekan</span>. Disarankan untuk memindahkan tanggal ke hari kerja.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 w-full md:w-auto pt-2 md:pt-0 border-t md:border-t-0 border-rose-200">
                {holidayInfo.suggestedNextWorkday && (
                  <button
                    type="button"
                    onClick={() => handleDateChange(holidayInfo.suggestedNextWorkday)}
                    className="flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                    title={`Pindahkan tanggal ke: ${formatDateIndonesian(holidayInfo.suggestedNextWorkday)}`}
                  >
                    <CalendarCheck size={14} />
                    <span>Ganti ke Hari Kerja Berikutnya ({holidayInfo.suggestedNextWorkday})</span>
                  </button>
                )}
                {holidayInfo.suggestedPrevWorkday && (
                  <button
                    type="button"
                    onClick={() => handleDateChange(holidayInfo.suggestedPrevWorkday)}
                    className="flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 text-xs font-bold transition cursor-pointer"
                    title={`Pindahkan tanggal ke: ${formatDateIndonesian(holidayInfo.suggestedPrevWorkday)}`}
                  >
                    <span>Hari Kerja Kemarin</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Dibayarkan Kepada */}
          <div className="lg:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <label className="block text-xs font-medium text-stone-600">
                  {isPettyCash ? "Dibayarkan Kepada / Pemegang Kas" : "Dibayarkan Kepada (Penerima)"}
                </label>
                {potentialDuplicateSubmissions.some(m => m.matchedFactors.sameName) && (
                  <span className="text-[10px] font-mono font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300 animate-pulse">
                    ⚠️ Ada voucher senama ({potentialDuplicateSubmissions.filter(m => m.matchedFactors.sameName).length})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isPettyCash && onOpenManageHolders && (
                  <button
                    type="button"
                    onClick={onOpenManageHolders}
                    className="text-[10px] text-amber-700 hover:text-amber-800 font-extrabold flex items-center gap-1 cursor-pointer hover:underline"
                    title="Kelola Master List Pemegang Petty Cash"
                  >
                    <Plus size={10} />
                    <span>Master List Kas</span>
                  </button>
                )}
                {onOpenConsolidateModal && (
                  <button
                    type="button"
                    onClick={onOpenConsolidateModal}
                    className="text-[10px] text-amber-700 hover:text-amber-800 font-extrabold flex items-center gap-1 cursor-pointer hover:underline"
                    title="Periksa nama-nama serupa yang belum distandarisasi"
                  >
                    <Sparkles size={10} />
                    <span>Satukan Nama</span>
                  </button>
                )}
                {isPettyCash && (
                  <span className="text-[10px] text-amber-700 font-mono font-bold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                    Petty Cash
                  </span>
                )}
              </div>
            </div>
            
            <input
              type="text"
              list="preset-penerima"
              className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400 font-semibold text-stone-900"
              placeholder={isPettyCash ? "Pilih atau ketik pemegang kas / penerima..." : "Masukkan nama penerima..."}
              value={dibayarkanKepada}
              onChange={(e) => {
                const val = e.target.value;
                setDibayarkanKepada(val);
                if (isPettyCash) {
                  setPettyCashCustodian(val);
                }
              }}
              onBlur={() => {
                const trimmed = dibayarkanKepada.trim();
                if (!trimmed) return;
                // Auto-snap to exact case-insensitive match
                const exact = recipientHistory.find(r => r.toLowerCase() === trimmed.toLowerCase());
                if (exact && exact !== dibayarkanKepada) {
                  setDibayarkanKepada(exact);
                  if (isPettyCash) {
                    setPettyCashCustodian(exact);
                  }
                }
              }}
            />
            <datalist id="preset-penerima">
              {isPettyCash 
                ? effectiveHolders.map(p => <option key={p} value={p} />)
                : recipientHistory.map(p => <option key={p} value={p} />)
              }
            </datalist>

            {/* Quick chips for Petty Cash Custodians strictly matching category */}
            {isPettyCash && effectiveHolders.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-stone-500 font-mono font-bold">Pilih Cepat:</span>
                  <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                    categoryInfo.category === 'lapangan'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : categoryInfo.category === 'pusat'
                      ? 'bg-amber-50 text-amber-900 border-amber-300'
                      : 'bg-stone-100 text-stone-700 border-stone-250'
                  }`}>
                    {categoryInfo.category === 'lapangan' ? '📍 Lapangan' : categoryInfo.category === 'pusat' ? '🏢 Kantor Pusat' : 'Petty Cash'}
                  </span>
                </div>
                {effectiveHolders.map((holder, idx) => {
                  const isSelected = (dibayarkanKepada || '').trim().toLowerCase() === holder.toLowerCase() ||
                                     (pettyCashCustodian || '').trim().toLowerCase() === holder.toLowerCase();
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setDibayarkanKepada(holder);
                        setPettyCashCustodian(holder);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                        isSelected
                          ? categoryInfo.category === 'lapangan'
                            ? 'bg-emerald-700 text-white shadow-3xs ring-2 ring-emerald-500'
                            : 'bg-amber-600 text-white shadow-3xs ring-2 ring-amber-500'
                          : 'bg-stone-100 hover:bg-amber-100 text-stone-700 hover:text-amber-900 border border-stone-200'
                      }`}
                    >
                      <span className="text-xs">👤</span>
                      <span>{holder}</span>
                      {isSelected && <span className="text-[10px]">✓</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Smart detection suggestion for incomplete name */}
            {(() => {
              const trimmed = (dibayarkanKepada || '').trim();
              if (!trimmed || trimmed.length < 3) return null;
              if (effectiveHolders.some(h => h.toLowerCase() === trimmed.toLowerCase())) return null;
              const matchedSimilar = effectiveHolders.find(h => areNamesSimilar(h, trimmed).isMatch);
              if (!matchedSimilar) return null;
              return (
                <div className="mt-1.5 p-2 bg-amber-50 border border-amber-200 rounded-lg flex items-center justify-between gap-2 text-xs text-amber-900 animate-fade-in">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles size={13} className="text-amber-600 shrink-0" />
                    <span className="truncate">
                      Nama mendekati pemegang resmi: <strong>{matchedSimilar}</strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDibayarkanKepada(matchedSimilar);
                      if (isPettyCash) setPettyCashCustodian(matchedSimilar);
                    }}
                    className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-[11px] font-bold cursor-pointer shrink-0 transition"
                  >
                    Gunakan {matchedSimilar}
                  </button>
                </div>
              );
            })()}
          </div>

          {/* Dibayarkan Dengan (Transfer Only) */}
          <div>
            <label className="block text-xs font-medium text-stone-500 mb-1">Metode Bayar</label>
            <div className="w-full bg-stone-50 border border-stone-200 rounded-lg py-2 px-3 text-sm flex items-center justify-between min-h-[38px] text-stone-800 font-semibold">
              <span>Transfer / Bank</span>
              <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-250 px-2 py-0.5 rounded font-bold">
                Transfer
              </span>
            </div>
          </div>

          {/* Rekening Tujuan / Bank Penerima */}
          <div>
            <label className="block text-xs font-medium text-stone-500 mb-1">
              Rekening / Bank Tujuan <span className="text-stone-400 font-normal">(Opsional)</span>
            </label>
            <input
              type="text"
              placeholder="Contoh: BCA 1234567890 a.n. Penerima"
              className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400 font-medium text-stone-800 placeholder:text-stone-400"
              value={rekeningTujuan}
              onChange={(e) => setRekeningTujuan(e.target.value)}
            />
          </div>

          {/* Status Pembayaran (Belum Lunas, DP / Cicilan, Lunas) */}
          <div>
            <label className="block text-xs font-medium text-stone-500 mb-1">Status Pembayaran</label>
            <select
              className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400 font-semibold text-stone-800"
              value={status}
              onChange={(e) => {
                const newStatus = e.target.value as any;
                setStatus(newStatus);
                if (newStatus !== 'DP / Cicilan') {
                  setDpAmount('');
                  setCicilanNotes('');
                }
              }}
            >
              <option value="Belum Lunas">Belum Lunas</option>
              <option value="DP / Cicilan">DP / Cicilan (Bertahap)</option>
              <option value="Lunas">Lunas (Selesai)</option>
            </select>
            <p className="text-[10px] text-stone-400 mt-1">
              {status === 'DP / Cicilan' ? 'Pembayaran bertahap / uang muka.' : status === 'Lunas' ? 'Transaksi sudah dibayar penuh.' : 'Menunggu pembayaran transfer.'}
            </p>
          </div>

          {/* Catatan / Notes */}
          <div className="lg:col-span-4">
            <label className="block text-xs font-medium text-stone-500 mb-1">Catatan Tambahan (Keterangan/Note)</label>
            <input
              type="text"
              placeholder="Catatan di bagian bawah formulir..."
              className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        {/* PROACTIVE WARNING BANNER: POTENSI DOUBLE INPUT LINTAS VOUCHER (HANYA TRANSAKSI TERAKHIR) */}
        {potentialDuplicateSubmissions.length > 0 && hasUnacknowledgedDuplicates && (
          <div className="p-3 sm:p-5 bg-gradient-to-br from-amber-50/95 via-amber-50/70 to-orange-50/60 border-2 border-amber-400 rounded-2xl animate-fade-in shadow-xs my-4 font-sans">
            <div className="flex items-start gap-2.5 sm:gap-3.5">
              <div className="p-2 sm:p-2.5 bg-amber-200 text-amber-900 rounded-xl shrink-0 border border-amber-300 shadow-3xs mt-0.5">
                <AlertTriangle size={20} className="animate-pulse" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-xs sm:text-sm font-black text-amber-950 uppercase tracking-wide flex items-center gap-1.5 flex-wrap">
                    <span>⚠️ Peringatan: Transaksi Serupa Terdeteksi di Bulan Ini</span>
                    <span className="text-[10px] font-mono font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full border border-amber-300">
                      {potentialDuplicateSubmissions.length} Data Terdeteksi
                    </span>
                  </h4>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {/* Tombol Tandai Sebagai Transaksi yang Sah (Agar tidak terhitung sama lagi dengan yang sebelum-sebelumnya) */}
                    <button
                      type="button"
                      id="btn-mark-legitimate-submission"
                      onClick={handleMarkAsLegitimateTransaction}
                      className="px-3 py-1.5 text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                      title="Tandai bahwa transaksi ini sah agar tidak terhitung sama lagi dengan yang sebelum-sebelumnya"
                    >
                      <Check size={14} className="text-white font-bold" />
                      <span>✓ Tandai Sebagai Transaksi yang Sah</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDuplicateModalIndex(0);
                        setIsDoubleInputConfirmModalOpen(true);
                      }}
                      className="px-2.5 py-1.5 text-xs font-bold bg-white hover:bg-stone-100 text-stone-800 border border-stone-300 rounded-xl shadow-3xs transition cursor-pointer flex items-center gap-1"
                      title="Bandingkan rincian voucher baru dengan voucher lama"
                    >
                      <Layers size={13} className="text-amber-600" />
                      <span>Bandingkan</span>
                    </button>
                  </div>
                </div>

                <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                  Sistem mendeteksi transaksi ini memiliki kemiripan atau sama dengan <strong>transaksi lain di bulan yang sama</strong> (nama penerima, jenis, isi, atau total nominal sama). Ini hanya peringatan. Jika ini transaksi baru yang sah, klik <strong>✓ Tandai Sebagai Transaksi yang Sah</strong> untuk melanjutkan.
                </p>

                <div className="mt-3 space-y-2.5">
                  {potentialDuplicateSubmissions.map((match, idx) => {
                    const isExpanded = expandedDuplicateBannerId === match.submission.id;
                    const itemsCount = match.submission.items?.length || 0;
                    return (
                      <div 
                        key={idx} 
                        className={`bg-white rounded-xl border p-3 text-xs shadow-3xs transition-all ${
                          match.similarityLevel === 'identik' 
                            ? 'border-rose-400 bg-rose-50/40' 
                            : match.similarityLevel === 'tinggi'
                            ? 'border-amber-400 bg-amber-50/30'
                            : 'border-amber-300'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-stone-900 bg-stone-100 px-2 py-0.5 rounded border border-stone-200">
                              {match.submission.kode || 'Tanpa Kode'}
                            </span>
                            <span className="font-semibold text-stone-700">
                              📅 {match.submission.tanggal || '-'}
                            </span>
                            <span className="font-bold text-amber-950 bg-amber-100 px-2 py-0.5 rounded border border-amber-200">
                              💰 Rp {match.matchedNominal.toLocaleString('id-ID')}
                            </span>
                            <span className={`text-[10px] font-bold font-mono px-2 py-0.5 rounded-full border ${
                              match.submission.status === 'Lunas' 
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300' 
                                : 'bg-amber-100 text-amber-800 border-amber-300'
                            }`}>
                              {match.submission.status || 'Belum Lunas'}
                            </span>
                            {match.similarityLevel === 'identik' && (
                              <span className="text-[10px] font-black uppercase tracking-wider bg-rose-600 text-white px-2 py-0.5 rounded-full shadow-3xs">
                                100% Identik
                              </span>
                            )}
                            {match.similarityLevel === 'tinggi' && (
                              <span className="text-[10px] font-bold uppercase tracking-wider bg-amber-600 text-white px-2 py-0.5 rounded-full">
                                Kemiripan Tinggi
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedDuplicateBannerId(isExpanded ? null : match.submission.id)}
                            className="text-[11px] font-bold text-amber-900 hover:text-amber-950 flex items-center gap-1 cursor-pointer self-start sm:self-auto bg-amber-100/70 hover:bg-amber-200/80 px-2 py-1 rounded-md transition"
                          >
                            <Eye size={12} />
                            <span>{isExpanded ? 'Tutup Rincian' : `Lihat Isi (${itemsCount} item)`}</span>
                            {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                          </button>
                        </div>

                        <div className="text-[11px] text-amber-900 mt-2 font-medium">
                          {match.reason}
                        </div>

                        {/* Badges faktor kecocokan */}
                        <div className="flex flex-wrap items-center gap-1.5 mt-2 pt-2 border-t border-amber-100">
                          {match.matchedFactors.sameType && (
                            <span className="text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-200 px-2 py-0.5 rounded">
                              🏷️ Jenis: {match.submission.jenisPengajuan}
                            </span>
                          )}
                          {match.matchedFactors.sameName && (
                            <span className="text-[10px] font-bold bg-blue-100 text-blue-900 border border-blue-200 px-2 py-0.5 rounded">
                              👤 Penerima: {match.submission.dibayarkanKepada}
                            </span>
                          )}
                          {match.matchedFactors.sameContent && (
                            <span className="text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200 px-2 py-0.5 rounded">
                              📝 Rincian Isi Cocok
                            </span>
                          )}
                          {match.matchedFactors.sameNominal && (
                            <span className="text-[10px] font-bold bg-amber-200/90 text-amber-950 border border-amber-300 px-2 py-0.5 rounded">
                              💰 Nominal Cocok (Rp {match.matchedNominal.toLocaleString('id-ID')})
                            </span>
                          )}
                          {match.matchedFactors.sameDate && (
                            <span className="text-[10px] font-bold bg-rose-100 text-rose-900 border border-rose-200 px-2 py-0.5 rounded">
                              📅 Tanggal Sama ({match.submission.tanggal})
                            </span>
                          )}
                        </div>

                        {/* Accordion Rincian Isi Voucher Lama */}
                        {isExpanded && (
                          <div className="mt-3 p-3 bg-stone-50 rounded-xl border border-stone-200 animate-in fade-in slide-in-from-top-1 duration-150">
                            <div className="text-[11px] font-bold text-stone-700 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                              <span>Rincian Item Voucher Sebelumnya ({match.submission.kode || 'HO'}):</span>
                              <span className="font-mono text-stone-500">Total: Rp {match.matchedNominal.toLocaleString('id-ID')}</span>
                            </div>

                            <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                              {match.submission.items?.map((it, itemIdx) => (
                                <div key={itemIdx} className="flex items-center justify-between text-[11px] bg-white p-1.5 rounded border border-stone-200 font-mono">
                                  <div className="flex items-center gap-1.5 truncate">
                                    <span className="text-stone-400 font-bold">{itemIdx + 1}.</span>
                                    <span className="text-stone-900 font-sans truncate">{it.item}</span>
                                    {it.jumlahVolume && (
                                      <span className="text-stone-500 text-[10px]">({it.jumlahVolume})</span>
                                    )}
                                  </div>
                                  <span className="font-bold text-stone-800 shrink-0 ml-2">
                                    Rp {(Number(it.total) || 0).toLocaleString('id-ID')}
                                  </span>
                                </div>
                              ))}
                            </div>

                            {match.submission.notes && (
                              <div className="mt-2 text-[10px] text-stone-600 bg-amber-50/50 p-1.5 rounded border border-amber-200">
                                <strong>Catatan Dokumen Lama:</strong> {match.submission.notes}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 p-2 bg-amber-100/60 rounded-lg text-[11px] text-amber-900 flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-1.5">
                    <Info size={13} className="shrink-0 text-amber-700" />
                    <span>Saat Anda menekan <strong>Simpan Data Pengajuan</strong>, sistem akan meminta konfirmasi final agar tidak terjadi transaksi double.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* KARTU STATUS: TRANSAKSI TELAH DITANDAI SEBAGAI SAH (TIDAK TERHITUNG DOBEL LAGI) */}
        {isMarkedLegitimateDraft && potentialDuplicateSubmissions.length > 0 && (
          <div className="p-3.5 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border-2 border-emerald-400 rounded-2xl animate-fade-in shadow-xs my-4 flex items-center justify-between gap-3 text-xs text-emerald-950 font-bold">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-emerald-200 text-emerald-900 rounded-xl shrink-0 shadow-3xs">
                <Check size={18} className="font-black" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-900 bg-emerald-200 px-2 py-0.5 rounded-full border border-emerald-300">
                    Terverifikasi
                  </span>
                  <span>✓ Transaksi ini telah ditandai sebagai Transaksi Sah</span>
                </div>
                <p className="text-[11px] font-medium text-emerald-800 mt-0.5 leading-relaxed">
                  Data ini tidak akan dihitung sama atau menimbulkan peringatan dobel dengan transaksi sebelum-sebelumnya saat disimpan.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsMarkedLegitimateDraft(false)}
              className="px-3 py-1.5 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-semibold transition cursor-pointer shadow-3xs shrink-0"
              title="Batalkan tanda verifikasi sah"
            >
              Batal Tanda
            </button>
          </div>
        )}

        {/* INTEGRASI KONEKSI RAB & PROYEK (ACCURATE ONLINE STYLE) */}
        <div className={`p-4 rounded-2xl border transition-all my-3 ${
          projectId ? 'bg-gradient-to-r from-emerald-50/80 via-white to-amber-50/60 border-emerald-300 shadow-xs' : 'bg-stone-50/80 border-stone-200'
        }`}>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-3 border-b border-stone-200/80">
            <div className="flex items-center gap-2">
              <div className={`p-2 rounded-xl shrink-0 ${projectId ? 'bg-emerald-600 text-white' : 'bg-stone-200 text-stone-600'}`}>
                <FolderKanban size={18} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-xs font-black text-stone-900 uppercase tracking-wide">
                    Hubungkan ke Rencana Anggaran Biaya (RAB) & Proyek
                  </h4>
                  {projectId && (
                    <span className="text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-300 flex items-center gap-1">
                      <CheckCircle2 size={11} className="text-emerald-700" />
                      <span>Terhubung: {projectCode || projectName}</span>
                    </span>
                  )}
                  {projectAccountCode && (
                    <span className="text-[10px] font-mono font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded-full border border-amber-300">
                      Akun: [{projectAccountCode}] {projectAccountName}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Sambungkan transaksi voucher ini langsung ke Pos Anggaran Proyek (Accurate Style) agar realisasi biaya otomatis tercatat di dashboard RAB.
                </p>
              </div>
            </div>

            {projectId && (
              <button
                type="button"
                onClick={() => {
                  setProjectId('');
                  setProjectName('');
                  setProjectCode('');
                  setProjectRabItemId('');
                  setProjectRabItemName('');
                  setProjectAccountCode('');
                  setProjectAccountName('');
                }}
                className="text-[11px] font-bold text-stone-500 hover:text-rose-600 px-2.5 py-1 rounded-lg hover:bg-rose-50 border border-transparent hover:border-rose-200 transition cursor-pointer"
              >
                ✕ Lepas Hubungan Proyek
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-3">
            {/* Dropdown 1: Pilih Proyek */}
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Building2 size={13} className="text-emerald-600" />
                  <span>Pilih Proyek Terkait</span>
                </span>
                {projects.length > 0 && (
                  <span className="text-[10px] font-mono font-normal text-stone-400">
                    {projects.length} Proyek Aktif
                  </span>
                )}
              </label>
              <select
                className="w-full bg-white border border-stone-250 rounded-xl py-2 px-3 text-xs font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                value={projectId}
                onChange={(e) => {
                  const pId = e.target.value;
                  setProjectId(pId);
                  const foundProj = projects.find(p => p.id === pId);
                  if (foundProj) {
                    setProjectName(foundProj.name);
                    setProjectCode(foundProj.code);
                  } else {
                    setProjectName('');
                    setProjectCode('');
                  }
                  // Reset rab item when project changes
                  setProjectRabItemId('');
                  setProjectRabItemName('');
                  setProjectAccountCode('');
                  setProjectAccountName('');
                }}
              >
                <option value="">-- Tidak Terhubung ke Proyek (Biaya Kantor HO) --</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.code}] {p.name} {p.location ? `• ${p.location}` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Dropdown 2: Pilih Akun & Item RAB */}
            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <Calculator size={13} className="text-amber-600" />
                  <span>Pilih Pos Anggaran / Akun RAB Proyek</span>
                </span>
                {projectId && (
                  <span className="text-[10px] font-mono font-bold text-amber-800">
                    {projectRab.filter(r => r.projectId === projectId).length} Pos Akun RAB
                  </span>
                )}
              </label>
              <select
                disabled={!projectId}
                className="w-full bg-white border border-stone-250 rounded-xl py-2 px-3 text-xs font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-stone-100 disabled:text-stone-400"
                value={projectRabItemId}
                onChange={(e) => {
                  const rId = e.target.value;
                  setProjectRabItemId(rId);
                  const foundRab = projectRab.find(r => r.id === rId);
                  if (foundRab) {
                    setProjectRabItemName(foundRab.name);
                    setProjectAccountCode(foundRab.accountCode || '');
                    setProjectAccountName(foundRab.accountName || '');
                  } else {
                    setProjectRabItemName('');
                    setProjectAccountCode('');
                    setProjectAccountName('');
                  }
                }}
              >
                <option value="">{projectId ? '-- Pilih Pos RAB / Akun COA --' : '-- Pilih Proyek terlebih dahulu --'}</option>
                {projectRab
                  .filter(r => r.projectId === projectId)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      [{r.accountCode || 'COA'}] {r.name} ({r.accountName || r.category}) - Budget: Rp {formatRupiah(r.totalBudget || 0)}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {/* Connected RAB details banner and 1-click apply button */}
          {projectId && projectRabItemId && (() => {
            const activeRabItem = projectRab.find(r => r.id === projectRabItemId);
            if (!activeRabItem) return null;
            const budgetAmt = activeRabItem.totalBudget || 0;
            const spentAmt = activeRabItem.actualSpent || (activeRabItem as any).spentBudget || 0;
            const remaining = budgetAmt - spentAmt;

            return (
              <div className="mt-3 p-3 bg-white/90 border border-emerald-200 rounded-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-extrabold text-emerald-950 font-sans">
                      {activeRabItem.name}
                    </span>
                    <span className="text-[10px] font-mono bg-emerald-100 text-emerald-900 font-bold px-1.5 py-0.5 rounded border border-emerald-300">
                      Akun: {activeRabItem.accountCode} • {activeRabItem.accountName}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px] text-stone-600 flex-wrap">
                    <span>Anggaran: <strong>Rp {formatRupiah(budgetAmt)}</strong></span>
                    <span>•</span>
                    <span>Realisasi Saat Ini: <strong className="text-amber-700">Rp {formatRupiah(spentAmt)}</strong></span>
                    <span>•</span>
                    <span>Sisa: <strong className={remaining < 0 ? 'text-rose-700 font-black' : 'text-emerald-700'}>Rp {formatRupiah(remaining)}</strong></span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (items.length > 0) {
                      const updated = [...items];
                      updated[0] = {
                        ...updated[0],
                        item: `${activeRabItem.name} (${activeRabItem.accountName || activeRabItem.category})`,
                        keterangan: `Realisasi Pos RAB [${activeRabItem.accountCode}] Proyek ${projectName || projectCode}`
                      };
                      setItems(updated);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs shadow-xs transition cursor-pointer shrink-0"
                  title="Salin nama pos RAB dan kode akun ke baris item transaksi voucher pertama"
                >
                  <Sparkles size={13} className="text-amber-300" />
                  <span>Terapkan ke Item Pertama</span>
                </button>
              </div>
            );
          })()}
        </div>

        {/* DP / Cicilan Detail Panel */}
        {status === 'DP / Cicilan' && (
          <div className="p-4 bg-amber-500/10 border border-amber-400/40 rounded-2xl space-y-3 animate-fade-in my-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                <Coins size={14} className="text-amber-600" />
                Rincian Pembayaran Uang Muka (DP) / Cicilan Bertahap
              </span>
              <span className="text-[11px] font-mono font-bold text-amber-800">
                Total Transaksi: Rp {formatRupiah(calculatedGrandTotal)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nominal DP / Cicilan Terbayar (Rp) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-stone-400 font-mono">Rp</span>
                  <input
                    type="text"
                    placeholder="0"
                    className="w-full pl-9 pr-3 py-2 bg-white border border-stone-200 rounded-xl text-sm font-mono font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    value={dpAmount !== '' ? formatRupiah(Number(dpAmount) || 0) : ''}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '');
                      setDpAmount(val ? Number(val) : '');
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Keterangan Termin / Tahapan Pekerjaan
                </label>
                <input
                  type="text"
                  placeholder="Keterangan termin / tahapan pembayaran"
                  className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  value={cicilanNotes}
                  onChange={(e) => setCicilanNotes(e.target.value)}
                />
              </div>
            </div>

            {/* Live calculation balance */}
            <div className="p-2.5 bg-white/80 rounded-xl border border-amber-300/50 flex items-center justify-between text-xs font-mono">
              <span className="text-stone-600">
                Sisa Pembayaran yang Belum Lunas:
              </span>
              <span className="font-bold text-rose-700 text-sm">
                Rp {formatRupiah(Math.max(0, calculatedGrandTotal - (Number(dpAmount) || 0)))}
              </span>
            </div>
          </div>
        )}

        {/* INVOICE MANUAL TOGGLE (EKSPLISIT DIKLIK PENGGUNA) */}
        {!isInvoice && (
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 p-3.5 bg-amber-500/5 border border-amber-300/60 rounded-2xl text-xs">
            <div className="flex items-center gap-2 text-stone-700">
              <FileText size={16} className="text-amber-600 shrink-0" />
              <div>
                <span className="font-bold text-stone-900">Apakah transaksi ini berupa Tagihan / Invoice Vendor?</span>
                <p className="text-[11px] text-stone-500">Klik tombol di samping agar otomatis masuk kolom <strong>Wajib Bupot DJP (&lt; Tgl 5 bulan berikutnya)</strong> di Menu Bulanan.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsInvoice(true);
                setSendToAgenda(true);
              }}
              className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-stone-950 rounded-xl text-xs font-black transition flex items-center gap-1.5 cursor-pointer shadow-3xs shrink-0 active:scale-95"
            >
              <CheckSquare size={13} />
              <span>Tandai Sebagai Invoice</span>
            </button>
          </div>
        )}

        {/* DYNAMIC AUTO-DETECTED TRANSACTIONS (Invoice or Petty Cash) */}
        {(isInvoice || isPettyCash) && (
          <div className="border border-stone-200/80 rounded-2xl p-5 space-y-4 bg-stone-50/25">
            {/* Auto-detected Invoice Section */}
            {isInvoice && (
              <div className="space-y-4 animate-fade-in">
                <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-xl text-[11px] text-amber-800 flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Sparkles size={14} className="text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <span className="font-bold">Transaksi Invoice / Tagihan Vendor (Wajib PPh & Coretax DJP)</span>
                      <p className="text-stone-550">Sistem mengidentifikasi transaksi ini sebagai faktur/invoice vendor yang memerlukan pemotongan PPh dan pelaporan ke Coretax DJP.</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsInvoice(false)}
                    className="text-[10px] text-stone-400 hover:text-rose-600 font-medium underline cursor-pointer shrink-0"
                    title="Hapus status invoice"
                  >
                    Bukan Invoice
                  </button>
                </div>

                {/* Grid Rincian Nomor & Tanggal Invoice */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white p-4 rounded-xl border border-stone-200 shadow-3xs">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider">
                        Nomor Invoice Vendor
                      </label>
                      {isInvoiceNumberCustom ? (
                        <button
                          type="button"
                          onClick={() => {
                            setIsInvoiceNumberCustom(false);
                            setInvoiceNumber(kode);
                          }}
                          className="text-[10px] text-amber-700 hover:text-amber-900 font-bold underline cursor-pointer"
                          title="Kembalikan agar terisi otomatis sesuai Kode Dokumen"
                        >
                          Sinkronkan Kode
                        </button>
                      ) : (
                        <span className="text-[10px] text-teal-700 font-mono font-bold bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                          ⚡ Otomatis Kode
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      placeholder="Sesuai Kode Dokumen"
                      value={invoiceNumber}
                      onChange={(e) => {
                        const val = e.target.value;
                        setInvoiceNumber(val);
                        setIsInvoiceNumberCustom(val !== kode);
                      }}
                      className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-mono font-medium"
                    />
                    <p className="text-[10px] text-stone-400 mt-1 font-mono">
                      Sesuai Kode Dokumen: <strong className="text-stone-700">{kode || '-'}</strong>
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1">
                      Tanggal Invoice Vendor
                    </label>
                    <input
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-mono"
                    />
                    <p className="text-[10px] text-stone-400 mt-1 font-mono">
                      Default: Tanggal Pengajuan
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider">
                        Nominal Faktur
                      </label>
                      {isInvoiceAmountCustom ? (
                        <button
                          type="button"
                          onClick={() => {
                            setIsInvoiceAmountCustom(false);
                            setInvoiceAmount(calculatedGrandTotal > 0 ? calculatedGrandTotal : '');
                          }}
                          className="text-[10px] text-amber-700 hover:text-amber-900 font-bold underline cursor-pointer"
                          title="Kembalikan agar terisi otomatis mengikuti total pembayaran"
                        >
                          Sinkronkan Total
                        </button>
                      ) : (
                        <span className="text-[10px] text-teal-700 font-mono font-bold bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                          ⚡ Otomatis Total
                        </span>
                      )}
                    </div>
                    <input
                      type="number"
                      placeholder="Sesuai total pengajuan"
                      value={invoiceAmount}
                      onChange={(e) => {
                        const val = e.target.value;
                        setInvoiceAmount(val);
                        setIsInvoiceAmountCustom(Number(val) !== Number(calculatedGrandTotal));
                      }}
                      className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-mono font-bold text-stone-900"
                    />
                    <p className="text-[10px] text-stone-400 mt-1 font-mono">
                      Total Tagihan: <strong className="text-stone-700">Rp {formatRupiah(calculatedGrandTotal)}</strong>
                    </p>
                  </div>
                </div>

                {/* KOTAK INFO OTOMATIS WAJIB BUKTI POTONG DJP (< TGL 5 BULAN BERIKUTNYA) / STATUS PENGECUALIAN */}
                {(() => {
                  const taxInfo = calculateTaxDueDate(tanggal);
                  const exemptMatch = findBupotExemptCompanyMatch(dibayarkanKepada, bupotExemptCompanies);
                  const obligatedMatch = exemptMatch
                    ? undefined
                    : findPph23ObligatedCompanyMatch(dibayarkanKepada, pph23ObligatedCompanies);
                  if (exemptMatch) {
                    return (
                      <div className="p-4 bg-stone-100 border border-stone-300 rounded-2xl shadow-3xs">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <ShieldOff size={18} className="text-amber-700 shrink-0 mt-0.5" />
                            <div className="space-y-1 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-black text-stone-900 uppercase tracking-wide">
                                  Dikecualikan dari E-Bupot / Non-Potong PPh 23
                                </span>
                                <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-amber-100 text-amber-900 border border-amber-300 rounded-full">
                                  Terdaftar: {exemptMatch.companyName}
                                </span>
                              </div>
                              <p className="text-[11px] text-stone-600 leading-relaxed">
                                Perusahaan ini berada di <strong>Daftar PT Tidak Kena PPh 23 (Non-Bupot)</strong> ({exemptMatch.reason || 'Tidak dipotong PPh 23'}). Transaksi tetap tersimpan sebagai Invoice, namun tidak akan masuk ke daftar Wajib Bupot DJP &amp; PPh 23.
                              </p>
                            </div>
                          </div>
                          {(onSaveBupotExemptCompanies || onSavePph23Classification) && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextExempt = bupotExemptCompanies.filter(c => c.id !== exemptMatch.id);
                                if (onSavePph23Classification) {
                                  const { nextList: nextObligated } = addCompanyToPph23ObligatedList(
                                    pph23ObligatedCompanies,
                                    dibayarkanKepada.trim() || exemptMatch.companyName,
                                    {
                                      npwpNumber: exemptMatch.npwpNumber,
                                      defaultRate: exemptMatch.npwpNumber ? 2 : 4,
                                      addedBy: userProfile?.fullName,
                                    }
                                  );
                                  onSavePph23Classification({
                                    obligated: nextObligated,
                                    exempt: nextExempt,
                                    deletedExemptId: exemptMatch.id,
                                  });
                                } else {
                                  onSaveBupotExemptCompanies?.(nextExempt, exemptMatch.id);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-stone-700 hover:text-emerald-800 border border-stone-300 text-[11px] font-bold cursor-pointer shrink-0 transition"
                              title="Pindahkan perusahaan ini ke daftar Kena PPh 23 Bupot"
                            >
                              <RotateCcw size={12} />
                              <span>Pindah ke Kena PPh 23</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="p-4 bg-gradient-to-br from-rose-500/10 via-amber-500/10 to-white border border-amber-400 rounded-2xl shadow-3xs">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 flex-1">
                          <Receipt size={18} className="text-rose-600 shrink-0 mt-0.5" />
                          <div className="space-y-1.5 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-black text-stone-900 uppercase tracking-wide flex items-center gap-1.5">
                                Otomatis Masuk Kolom Wajib Bupot DJP
                              </span>
                              <span className="px-2.5 py-0.5 text-[10px] font-mono font-black bg-rose-600 text-white rounded-full">
                                Wajib Sebelum 5 {taxInfo.nextMonthName} {taxInfo.nextYear}
                              </span>
                              {obligatedMatch && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-full">
                                  <ShieldCheck size={11} />
                                  <span>Tersimpan: Kena PPh 23 ({obligatedMatch.defaultRate ?? 2}%)</span>
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-stone-700 leading-relaxed">
                              Seluruh transaksi <strong>Invoice Masa {taxInfo.monthName} {taxInfo.year}</strong> otomatis masuk ke kolom <strong>Wajib Bupot DJP (&lt; Tgl 5)</strong> agar dibuatkan &amp; dilaporkan Bukti Potong pajaknya ke DJP (Coretax) tanpa mencemari kolom Agenda Kerja.
                            </p>
                          </div>
                        </div>
                        {(onSaveBupotExemptCompanies || onSavePph23Classification) && dibayarkanKepada.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              const { nextList: nextExempt } = addCompanyToBupotExemptList(
                                bupotExemptCompanies,
                                dibayarkanKepada.trim(),
                                'Transaksi Invoice tidak dipotong PPh 23',
                                userProfile?.fullName
                              );
                              if (onSavePph23Classification) {
                                const { nextList: nextObligated, removedIds } = removeCompanyMatchFromList(
                                  pph23ObligatedCompanies,
                                  dibayarkanKepada.trim()
                                );
                                onSavePph23Classification({
                                  obligated: nextObligated,
                                  exempt: nextExempt,
                                  deletedObligatedId: removedIds[0],
                                });
                              } else {
                                onSaveBupotExemptCompanies?.(nextExempt);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-stone-100 text-stone-700 border border-stone-300 text-[11px] font-bold cursor-pointer shrink-0 transition"
                            title={`Masukkan "${dibayarkanKepada.trim()}" ke daftar PT Non-Bupot`}
                          >
                            <ShieldOff size={12} className="text-amber-600" />
                            <span>Kecualikan PT Ini</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                <div className="bg-white rounded-xl border border-stone-200 p-4 space-y-3 shadow-3xs">
                  <div className="flex items-center gap-1.5 justify-start text-[11.5px] font-mono font-black uppercase tracking-wider text-stone-700">
                    <FileText size={13} className="text-amber-500" />
                    <span>Lampiran Dokumen / Nota Invoice Resmi Vendor (Opsional)</span>
                  </div>

                  {(() => {
                    const matched = fileItems.find((itm) => 
                      itm.docType === 'invoice_vendor' || 
                      (itm.name || '').toLowerCase().includes('invoice') || 
                      (itm.name || '').toLowerCase().includes('tagihan') || 
                      (itm.name || '').toLowerCase().includes('faktur') || 
                      (itm.name || '').toLowerCase().includes('nota')
                    ) || fileItems.find(itm => !itm.docType && !itm.isDrive);
                    return (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                        <div>
                          {matched ? (
                            <div className="p-3 bg-emerald-50/20 border border-emerald-250 rounded-xl flex items-center justify-between gap-3 shadow-3xs">
                              <div className="min-w-0 flex-1">
                                <span className="block text-xs font-bold text-emerald-800 truncate" title={matched.name}>
                                  {matched.name.includes(' - ') ? matched.name.substring(matched.name.indexOf(' - ') + 3) : matched.name}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[8px] text-emerald-600 font-bold uppercase tracking-widest font-mono mt-0.5">
                                  {matched.isDrive ? '● Terunggah di Google Drive' : '● File Lokal (Belum Disimpan)'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {matched.isDrive && matched.url && (
                                  <a
                                    href={matched.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[9px] bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-250 py-1 px-2.5 rounded-lg font-bold transition flex items-center shadow-3xs"
                                  >
                                    Buka
                                  </a>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFileItem(matched.id)}
                                  className="text-[9px] bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-250 p-1.5 rounded-lg font-bold transition shadow-3xs cursor-pointer"
                                  title="Hapus berkas invoice"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="text-xs text-stone-400 italic bg-stone-100/50 p-3 rounded-xl border border-stone-200 border-dashed">
                              Faktur/Berkas invoice belum terpilih. Silakan klik tombol di samping kanan untuk memilih berkas lampiran invoice resmi.
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col">
                          {!matched && (
                            <label className="cursor-pointer text-xs text-center border border-dashed border-[#D4AF37]/50 hover:bg-[#D4AF37]/5 text-[#6c5513] hover:text-[#52400a] font-extrabold rounded-xl py-4 px-4 transition flex items-center justify-center gap-2 shadow-3xs">
                              <Cloud size={15} className="text-[#D4AF37]" />
                              Klik untuk Pilih & Upload Lampiran Invoice
                              <input
                                type="file"
                                className="hidden"
                                accept="image/*,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/csv,.xlsx,.xls,.doc,.docx,.csv,.txt"
                                onChange={(e) => handleSpecificFileUpload(e, 'invoice_vendor')}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* Auto-detected SPPD / Perjalanan Dinas Section */}
            {isSppd && (
              <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-900 flex items-center justify-between gap-3 animate-fade-in shadow-3xs">
                <div className="flex items-start gap-2">
                  <FileText size={16} className="text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-bold block">Sistem Transaksi Perjalanan Dinas (SPPD)</span>
                    <p className="text-stone-600 text-[11px]">
                      Voucher ini tersinkronisasi otomatis dengan <strong>Modul SPPD</strong>. Input rincian biaya akan langsung masuk sebagai draf SPPD.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSppdModal(true)}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg transition shrink-0 cursor-pointer shadow-3xs flex items-center gap-1"
                >
                  <FileText size={13} />
                  <span>Impor / Panggil SPPD</span>
                </button>
              </div>
            )}

            {/* Auto-detected Petty Cash Section */}
            {isPettyCash && (
              <div className="space-y-4 animate-fade-in">
                <div className="p-3 bg-violet-500/10 border border-violet-500/20 rounded-xl text-[11px] text-violet-800 flex items-start gap-2">
                  <Sparkles size={14} className="text-violet-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-bold">Transaksi Petty Cash / Kas Kecil Lapangan Terdeteksi</span>
                    <p className="text-stone-550">
                      Nama pemegang petty cash otomatis disamakan dengan nama penerima di atas (<strong>{dibayarkanKepada || 'Belum dipilih'}</strong>). Silakan lampirkan berkas LPJ petty cash jika tersedia.
                    </p>
                  </div>
                </div>

                {/* Dedicated Upload space for Laporan Pertanggungjawaban / Laporan Periode Petty Cash (Tidak Wajib) */}
                <div className="bg-white rounded-xl border border-stone-200 p-4 space-y-3 shadow-3xs">
                  <div className="flex items-center gap-1.5 justify-start text-[11px] font-mono font-bold uppercase tracking-wider text-stone-700">
                    <Coins size={13} className="text-violet-500" />
                    <span>Berkas Laporan Pertanggungjawaban Petty Cash Lapangan (Opsional)</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                    <div>
                      {pettyCashLocalFile || pettyCashDriveFile ? (
                        <div className="p-3 bg-emerald-50/20 border border-emerald-250 rounded-xl flex items-center justify-between gap-3 shadow-3xs">
                          <div className="min-w-0 flex-1">
                            <span className="block text-xs font-bold text-emerald-800 truncate" title={pettyCashLocalFile ? pettyCashLocalFile.name : pettyCashDriveFile?.name}>
                              {pettyCashLocalFile ? pettyCashLocalFile.name : pettyCashDriveFile?.name}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[8px] text-emerald-600 font-bold uppercase tracking-widest font-mono mt-0.5">
                              {pettyCashLocalFile ? '● File Berkas Baru (Belum Disimpan)' : '● Terunggah di Google Drive'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!pettyCashLocalFile && pettyCashDriveFile?.url && (
                              <a
                                href={pettyCashDriveFile.url}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1.5 hover:bg-emerald-100/55 rounded-lg text-emerald-700 transition cursor-pointer"
                                title="Buka Berkas di Google Drive"
                              >
                                <ExternalLink size={13} />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (pettyCashLocalFile) {
                                  setPettyCashLocalFile(null);
                                } else if (pettyCashDriveFile) {
                                  handleDeletePettyCashDriveFile();
                                }
                              }}
                              className="p-1.5 hover:bg-rose-150 rounded-lg text-rose-600 transition cursor-pointer"
                              title="Hapus Berkas Laporan"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-stone-400 italic bg-stone-100/50 p-3 rounded-xl border border-stone-200 border-dashed">
                          LPJ Berkas tidak wajib diupload. Jika tersedia, klik tombol di kanan untuk menyertakan Laporan LPJ.
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end">
                      <label className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 hover:bg-stone-50 border border-stone-250 text-stone-850 font-bold rounded-xl transition text-xs shadow-3xs cursor-pointer select-none">
                        <FileUp size={13} className="text-violet-500" />
                        <span>{pettyCashLocalFile || pettyCashDriveFile ? 'Ganti File Laporan' : 'Pilih File Laporan'}</span>
                        <input
                          type="file"
                          className="hidden"
                          accept="image/*,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/csv,.xlsx,.xls,.doc,.docx,.csv,.txt"
                          onChange={(e) => {
                            if (e.target.files && e.target.files.length > 0) {
                              setPettyCashLocalFile(e.target.files[0]);
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  <p className="text-[10px] text-stone-400 leading-relaxed font-mono font-medium">
                    Jika diunggah, berkas LPJ diletakkan pada folder Google Drive:
                    <code className="block mt-1 p-1 bg-stone-50 border border-stone-150 text-[9.5px] text-violet-950 font-mono rounded-lg">
                      Voucher-APP &gt; Petty Cash &gt; [Pemegang Petty Cash] &gt; [Tahun] &gt; [Bulan] &gt; (LPJ File)
                    </code>
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PENANDA TRANSAKSI KHUSUS UNTUK AGENDA & PENGINGAT TUGAS */}
        <div className={`rounded-2xl border p-4 transition ${
          specialAgendaReminder
            ? 'bg-amber-50/70 border-amber-400 shadow-3xs'
            : 'bg-stone-50/50 border-stone-200'
        }`}>
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={specialAgendaReminder}
              onChange={(e) => {
                const checked = e.target.checked;
                setSpecialAgendaReminder(checked);
                if (checked && !specialAgendaDueDate) {
                  setSpecialAgendaDueDate(tanggal || new Date().toISOString().split('T')[0]);
                }
              }}
              className="mt-0.5 w-4 h-4 rounded border-stone-300 text-amber-600 focus:ring-amber-500 accent-amber-600 cursor-pointer shrink-0"
            />
            <div className="space-y-1 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-stone-900">
                  Tandai sebagai Transaksi Khusus (Masuk Kolom Agenda &amp; Pengingat Tugas)
                </span>
                <span className="px-2 py-0.5 rounded-full bg-stone-200 text-stone-700 text-[10px] font-bold">
                  Opsional
                </span>
              </div>
              <p className="text-[11px] text-stone-500">
                Centang hanya jika transaksi ini perlu dipantau khusus di kolom <strong>Agenda &amp; Pengingat Tugas</strong> (seluruh Invoice rutin tetap otomatis masuk ke kolom Wajib Bupot DJP).
              </p>
            </div>
          </label>

          {specialAgendaReminder && (
            <div className="mt-3 pt-3 border-t border-amber-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-stone-700 mb-1">
                  Tanggal Pengingat / Jatuh Tempo Agenda
                </label>
                <input
                  type="date"
                  value={specialAgendaDueDate || tanggal}
                  onChange={(e) => setSpecialAgendaDueDate(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-xl font-mono text-stone-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-stone-700 mb-1">
                  Catatan Pengingat Khusus (Opsional)
                </label>
                <input
                  type="text"
                  value={specialAgendaNote}
                  onChange={(e) => setSpecialAgendaNote(e.target.value)}
                  placeholder="Contoh: Follow up faktur pajak / konfirmasi direksi"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-xl text-stone-900"
                />
              </div>
            </div>
          )}
        </div>

        {/* SECTION FORM SLIP GAJI (Conditional when jenisPengajuan includes "gaji" or "Gaji") */}
        {(jenisPengajuan.toLowerCase().includes('gaji') || !!namaKaryawanSalary) && (
          <div className="border border-emerald-200 bg-emerald-50/20 rounded-2xl p-5 space-y-4 animate-fade-in shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-200 pb-3">
              <div className="flex items-center gap-2">
                <Coins className="text-emerald-600" size={18} />
                <div>
                  <h3 className="text-xs font-black uppercase font-mono tracking-wider text-emerald-950">
                    Rincian Form Slip Gaji Karyawan
                  </h3>
                  <p className="text-[11px] text-emerald-700">Isi rincian gaji pokok, tunjangan, dan potongan karyawan untuk otomatis mencetak Lembar Slip Gaji.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNamaKaryawanSalary(dibayarkanKepada);
                  setNikJabatanSalary('Staff HO');
                  setPeriodeBulanSalary(new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }));
                  setGajiPokokSalary(calculatedGrandTotal);
                }}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-3xs flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Sparkles size={12} />
                Autofill dari Total
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-stone-700 mb-1">
                  Nama Karyawan
                </label>
                <input
                  type="text"
                  value={namaKaryawanSalary || dibayarkanKepada}
                  onChange={(e) => setNamaKaryawanSalary(e.target.value)}
                  placeholder="e.g. Budi Santoso"
                  className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-bold text-stone-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-stone-700 mb-1">
                  NIK / Jabatan Karyawan
                </label>
                <input
                  type="text"
                  value={nikJabatanSalary}
                  onChange={(e) => setNikJabatanSalary(e.target.value)}
                  placeholder="e.g. 2024-001 / Staff Keuangan"
                  className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-bold text-stone-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-stone-700 mb-1">
                  Periode Gaji (Bulan / Tahun)
                </label>
                <input
                  type="text"
                  value={periodeBulanSalary}
                  onChange={(e) => setPeriodeBulanSalary(e.target.value)}
                  placeholder="e.g. Agustus 2026"
                  className="w-full px-3 py-2 bg-white border border-stone-200 rounded-xl text-xs font-bold text-stone-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>

            {/* Rincian Komponen Penerimaan & Potongan */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              {/* Komponen Penerimaan */}
              <div className="bg-white p-3.5 rounded-xl border border-stone-200 space-y-2.5">
                <span className="block text-xs font-extrabold text-emerald-800 uppercase tracking-wider border-b border-stone-100 pb-1">
                  Komponen Penerimaan ( + )
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">Gaji Pokok (Rp)</label>
                    <input
                      type="number"
                      value={gajiPokokSalary}
                      onChange={(e) => setGajiPokokSalary(e.target.value !== '' ? Number(e.target.value) : '')}
                      placeholder={calculatedGrandTotal.toString()}
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg font-mono text-xs font-bold text-stone-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">Tunjangan Jabatan (Rp)</label>
                    <input
                      type="number"
                      value={tunjanganJabatanSalary}
                      onChange={(e) => setTunjanganJabatanSalary(e.target.value !== '' ? Number(e.target.value) : '')}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg font-mono text-xs font-bold text-stone-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">Tunj. Operasional (Rp)</label>
                    <input
                      type="number"
                      value={tunjanganOperasionalSalary}
                      onChange={(e) => setTunjanganOperasionalSalary(e.target.value !== '' ? Number(e.target.value) : '')}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg font-mono text-xs font-bold text-stone-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">Uang Makan & Transport (Rp)</label>
                    <input
                      type="number"
                      value={uangMakanTransportSalary}
                      onChange={(e) => setUangMakanTransportSalary(e.target.value !== '' ? Number(e.target.value) : '')}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg font-mono text-xs font-bold text-stone-900"
                    />
                  </div>
                </div>
              </div>

              {/* Komponen Potongan */}
              <div className="bg-white p-3.5 rounded-xl border border-stone-200 space-y-2.5">
                <span className="block text-xs font-extrabold text-rose-800 uppercase tracking-wider border-b border-stone-100 pb-1">
                  Komponen Potongan ( - )
                </span>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">BPJS (Rp)</label>
                    <input
                      type="number"
                      value={potonganBpjsSalary}
                      onChange={(e) => setPotonganBpjsSalary(e.target.value !== '' ? Number(e.target.value) : '')}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg font-mono text-xs font-bold text-stone-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">PPh 21 / Pajak (Rp)</label>
                    <input
                      type="number"
                      value={potonganPajakSalary}
                      onChange={(e) => setPotonganPajakSalary(e.target.value !== '' ? Number(e.target.value) : '')}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg font-mono text-xs font-bold text-stone-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">Potongan Lain (Rp)</label>
                    <input
                      type="number"
                      value={potonganLainSalary}
                      onChange={(e) => setPotonganLainSalary(e.target.value !== '' ? Number(e.target.value) : '')}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg font-mono text-xs font-bold text-stone-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-stone-500 font-medium">Ket. Potongan</label>
                    <input
                      type="text"
                      value={keteranganPotonganSalary}
                      onChange={(e) => setKeteranganPotonganSalary(e.target.value)}
                      placeholder="e.g. Kasbon / Keterlambatan"
                      className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg text-xs font-medium text-stone-900"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SECTION GOOGLE DRIVE UPLOAD */}
        <div className="border border-stone-200 rounded-2xl p-5 space-y-4 bg-stone-50/20">
          <div className="flex items-center justify-between border-b border-stone-200 pb-2">
            <div className="space-y-0.5">
              <h3 className="text-xs font-semibold uppercase font-mono tracking-wider text-stone-500 flex items-center gap-1.5">
                <Cloud size={14} className="text-[#D4AF37]" />
                File Pendukung Transaksi (Google Drive)
              </h3>
              <p className="text-xs text-stone-400">Unggah file/berkas pendukung atau nota pendukung transaksi langsung ke cloud Google Drive Anda.</p>
            </div>
            
            {isDriveConnected && (
              <button
                type="button"
                onClick={() => {
                  setGoogleDriveToken(null);
                  setIsDriveConnected(false);
                  setGoogleDriveFileUrl('');
                  setGoogleDriveFileName('');
                }}
                className="text-[10px] font-mono font-bold text-rose-600 border border-rose-200 hover:bg-rose-50 px-2.5 py-1 rounded-lg transition"
              >
                Disconnect Drive
              </button>
            )}
          </div>

          {uploadError && (
            <div className="p-3 bg-rose-50 text-rose-750 border border-rose-100 rounded-xl text-xs flex items-start gap-2">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Multi Google Drive Accounts Manager */}
          <div className="mb-6">
            <DriveAccountsManager onConnectionChange={setIsDriveConnected} hideMasterSettings={true} />
          </div>

          <div className="space-y-6">
              {/* General Attachments */}
              <div className="space-y-3">
                <span className="block text-[11px] font-mono font-bold text-stone-500 uppercase tracking-wider">
                  Lampiran & Berkas Pendukung Transaksi
                </span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* General file selector */}
                  <div className="border border-dashed border-stone-300 rounded-xl p-4 flex flex-col items-center justify-center text-center bg-white min-h-[110px]">
                    <label className="cursor-pointer w-full h-full flex flex-col items-center justify-center py-2 space-y-1 hover:bg-stone-50/50 rounded-lg transition duration-250">
                      <Cloud size={20} className="text-stone-400" />
                      <span className="text-xs font-bold text-stone-700">Pilih Berkas Lampiran / Nota</span>
                      <span className="text-[9px] text-stone-400">PDF, Excel, Word, Image, dll. (Dapat memilih beberapa berkas)</span>
                      <input
                        type="file"
                        className="hidden"
                        accept="image/*,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/csv,.xlsx,.xls,.doc,.docx,.csv,.txt"
                        multiple
                        onChange={handleFileUpload}
                      />
                    </label>
                  </div>

                  {/* List of general attachments */}
                  <div className="flex flex-col p-4 bg-white border border-stone-200 rounded-xl max-h-[180px] overflow-y-auto">
                    {(() => {
                      const displayedFiles = fileItems.filter(f => f.docType !== 'invoice_vendor');
                      return (
                        <>
                          <span className="block text-[9px] font-mono font-bold text-stone-400 uppercase tracking-wider mb-1.5">
                            Daftar Lampiran Terlampir ({displayedFiles.length})
                          </span>
                          {displayedFiles.length > 0 ? (
                            <div className="space-y-1.5">
                              {displayedFiles.map((item, idx) => (
                                <div
                                  key={item.id}
                                  className="p-1.5 border border-stone-200 rounded-lg bg-stone-50/50 flex items-center justify-between gap-1.5 text-[11px]"
                                >
                                  <span className="truncate font-medium text-stone-700 flex-1" title={item.name}>
                                    {idx + 1}. {item.name}
                                  </span>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {item.isDrive && item.url && (
                                      <a
                                        href={item.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="bg-[#D4AF37]/10 hover:bg-[#D4AF37]/20 text-[#917118] border border-[#D4AF37]/30 py-0.5 px-1.5 rounded text-[9px] font-bold"
                                      >
                                        Buka
                                      </a>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteFileItem(item.id)}
                                      className="bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-250 p-1 rounded-md cursor-pointer"
                                    >
                                      <Trash2 size={10} />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs italic text-stone-400 my-auto text-center">Belum ada berkas lampiran pendukung.</span>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

          </div>

          {/* Section: Dedicated Bukti Pembayaran */}
          <div className="mt-6 pt-5 border-t border-stone-200">
            <div className="flex items-center justify-between mb-3">
                <div className="space-y-0.5">
                  <h4 className="text-xs font-semibold uppercase font-mono tracking-wider text-[#917118] flex items-center gap-1.5">
                    <Sparkles size={13} className="text-[#D4AF37]" />
                    Bukti Pembayaran Khusus (Transfer Proof)
                  </h4>
                  <p className="text-[11px] text-stone-400">Tombol khusus untuk mengunggah bukti pembayaran hasil transfer kas/bank.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Upload Button */}
                <div className="border border-dashed border-[#D4AF37]/50 rounded-xl p-4 flex flex-col items-center justify-center text-center bg-amber-50/10 hover:bg-amber-50/25 transition">
                  <label className="cursor-pointer w-full h-full flex flex-col items-center justify-center py-2 space-y-1">
                    <Cloud size={20} className="text-[#D4AF37]" />
                    <span className="text-xs font-bold text-stone-700">Upload Bukti Pembayaran</span>
                    <span className="text-[10px] text-stone-400">Pilih file bukti transfer bank</span>
                    <input
                      type="file"
                      className="hidden"
                      accept="image/*,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/csv,.xlsx,.xls,.doc,.docx,.csv,.txt"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          setBuktiPembayaranFile(e.target.files[0]);
                          setBuktiPembayaranDrive(null); // overwrite existing
                        }
                      }}
                    />
                  </label>
                </div>

                {/* Display Current Bukti Pembayaran */}
                <div className="flex flex-col p-4 bg-white border border-stone-200 rounded-xl justify-center min-h-[90px]">
                  <span className="block text-[10px] font-mono font-bold text-[#917118] uppercase tracking-wider mb-2">
                    Bukti Pembayaran Terpilih
                  </span>
                  {buktiPembayaranFile ? (
                    <div className="p-2 border border-[#D4AF37]/30 rounded-lg bg-amber-50/10 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <span className="block font-semibold text-stone-800 truncate" title={buktiPembayaranFile.name}>
                          {buktiPembayaranFile.name}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[8.5px] text-blue-600 font-semibold uppercase tracking-wider mt-0.5">
                          ● Lokal (Menunggu Simpan)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBuktiPembayaranFile(null)}
                        className="bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 p-1 rounded-md transition"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ) : buktiPembayaranDrive ? (
                    <div className="p-2 border border-green-200 rounded-lg bg-green-50/20 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <span className="block font-semibold text-stone-800 truncate" title={buktiPembayaranDrive.name}>
                          {buktiPembayaranDrive.name}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[8.5px] text-emerald-600 font-semibold uppercase tracking-wider mt-0.5">
                          ● Terunggah di Google Drive
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {buktiPembayaranDrive.url && (
                          <a
                            href={buktiPembayaranDrive.url}
                            target="_blank"
                            rel="noreferrer"
                            className="bg-[#D4AF37]/10 hover:bg-[#D4AF37]/20 text-[#917118] border border-[#D4AF37]/30 py-1 px-2 rounded-md text-[10px] font-bold transition"
                          >
                            Buka
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={handleDeleteBuktiPembayaran}
                          className="bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 p-1 rounded-md transition"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-center py-2">
                      <span className="text-xs italic text-stone-400">Belum ada bukti transfer dipilih.</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

        {/* SECTION 2: Dynamic Row Items */}
        <div className="border border-stone-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-stone-200 pb-3 gap-3">
            <div className="space-y-0.5">
              <h3 className="text-xs font-semibold uppercase font-mono tracking-wider text-stone-500 flex items-center gap-2">
                <span>Item & Transaksi Pengeluaran</span>
                {isInvoice && (
                  <span className="text-[10px] bg-amber-100 text-amber-900 font-bold px-2 py-0.5 rounded-md border border-amber-300">
                    Mode Tagihan / Invoice
                  </span>
                )}
              </h3>
              <p className="text-xs text-stone-450">Tulis deskripsi detail item, volume (Qty / Satuan Harga), serta nominal transaksinya.</p>
            </div>
            
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer hover:text-stone-900 select-none bg-stone-100 hover:bg-stone-200/80 px-3 py-1.5 rounded-lg transition border border-stone-200 shadow-3xs">
                <input
                  type="checkbox"
                  checked={showLedgerCols}
                  onChange={(e) => setShowLedgerCols(e.target.checked)}
                  className="rounded border-stone-300 text-stone-900 focus:ring-stone-500 h-3.5 w-3.5 cursor-pointer"
                />
                Kolom Akunting (D/K/Saldo)
              </label>

              <button
                type="button"
                onClick={handleAddItemRow}
                className="flex items-center gap-1.5 text-xs bg-stone-900 hover:bg-stone-850 text-white font-medium px-3 py-1.5 rounded-lg transition shadow-xs cursor-pointer"
              >
                <Plus size={14} />
                Tambah Baris Item
              </button>
            </div>
          </div>

          {/* Quick Tax & Deductions Automation Bar */}
          <div className="p-3.5 bg-stone-50/90 border border-stone-200/80 rounded-xl space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1 bg-amber-100 text-amber-800 rounded-md">
                  <Calculator size={14} />
                </div>
                <div className="text-xs">
                  <span className="font-semibold text-stone-800">Otomatisasi Pajak (PPN & PPh): </span>
                  <span className="font-mono text-stone-600 text-[11px]">
                    Dasar DPP: <strong className="text-stone-900">Rp {formatRupiah(getBaseDppAmount())}</strong>
                  </span>
                </div>
              </div>
              
              {isInvoice && (
                <span className="text-[10px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 font-medium">
                  💡 PPh 2% otomatis dihitung dari transaksi ke-1
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {/* PPN Group */}
              <div className="flex items-center bg-white border border-stone-200 rounded-lg p-1 shadow-3xs">
                <span className="text-[10px] font-mono font-bold text-stone-500 px-2 uppercase flex items-center gap-1 border-r border-stone-200 mr-1">
                  <Percent size={11} className="text-amber-600" />
                  PPN:
                </span>
                <button
                  type="button"
                  onClick={() => handleApplyPpn(11)}
                  className="px-2 py-1 text-xs font-bold text-stone-700 hover:text-amber-700 hover:bg-amber-50 rounded transition cursor-pointer"
                  title={`Hitung PPN 11% dari Rp ${formatRupiah(getBaseDppAmount())} = Rp ${formatRupiah(Math.round(getBaseDppAmount() * 0.11))}`}
                >
                  + PPN 11%
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyPpn(12)}
                  className="px-2 py-1 text-xs font-bold text-stone-700 hover:text-amber-700 hover:bg-amber-50 rounded transition cursor-pointer border-l border-stone-100"
                  title={`Hitung PPN 12% dari Rp ${formatRupiah(getBaseDppAmount())} = Rp ${formatRupiah(Math.round(getBaseDppAmount() * 0.12))}`}
                >
                  + PPN 12%
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyPpn(10)}
                  className="px-2 py-1 text-xs font-bold text-stone-700 hover:text-amber-700 hover:bg-amber-50 rounded transition cursor-pointer border-l border-stone-100"
                  title={`Hitung PPN 10% dari Rp ${formatRupiah(getBaseDppAmount())} = Rp ${formatRupiah(Math.round(getBaseDppAmount() * 0.10))}`}
                >
                  + PPN 10%
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomTaxType('ppn');
                    setCustomTaxMode('percentage');
                    setCustomTaxRateInput('11');
                    setCustomTaxNominalInput(String(Math.round(getBaseDppAmount() * 0.11) || ''));
                    setShowCustomTaxModal(true);
                  }}
                  className="px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100 rounded transition cursor-pointer border-l border-stone-200"
                  title="Input manual PPN dengan tarif kustom atau nominal langsung"
                >
                  ⚙️ PPN Manual
                </button>
              </div>

              {/* PPh Group */}
              <div className="flex items-center bg-white border border-stone-200 rounded-lg p-1 shadow-3xs">
                <span className="text-[10px] font-mono font-bold text-rose-700 px-2 uppercase flex items-center gap-1 border-r border-stone-200 mr-1">
                  <Percent size={11} className="text-rose-600" />
                  PPh:
                </span>
                <button
                  type="button"
                  onClick={() => handleApplyPph(2)}
                  className="px-2.5 py-1 text-xs font-bold text-rose-700 hover:text-rose-900 hover:bg-rose-50 rounded transition cursor-pointer"
                  title={`Hitung Potongan PPh 23 (-2%) dari Rp ${formatRupiah(getBaseDppAmount())} = -Rp ${formatRupiah(Math.round(getBaseDppAmount() * 0.02))}`}
                >
                  + PPh 2% ( -2% )
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyPph(0.5)}
                  className="px-2 py-1 text-xs font-bold text-rose-700 hover:text-rose-900 hover:bg-rose-50 rounded transition cursor-pointer border-l border-stone-100"
                  title={`Hitung Potongan PPh Final (-0.5%) dari Rp ${formatRupiah(getBaseDppAmount())} = -Rp ${formatRupiah(Math.round(getBaseDppAmount() * 0.005))}`}
                >
                  + PPh 0.5%
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomTaxType('pph');
                    setCustomTaxMode('percentage');
                    setCustomTaxRateInput('2');
                    setCustomTaxNominalInput(String(Math.round(getBaseDppAmount() * 0.02) || ''));
                    setShowCustomTaxModal(true);
                  }}
                  className="px-2 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100 rounded transition cursor-pointer border-l border-stone-200"
                  title="Input manual PPh dengan persentase atau nominal langsung"
                >
                  ⚙️ PPh Manual
                </button>
              </div>
            </div>
          </div>

          {/* Duplicate Items Warning Banner */}
          {duplicateItemIndices.size > 0 && (
            <div className="mb-3 p-3 bg-amber-50 border border-amber-300 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-900 animate-fade-in shadow-3xs">
              <div className="flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-600 shrink-0" />
                <div>
                  <span className="font-bold">Terdeteksi {duplicateItemIndices.size} baris dengan uraian & nominal yang sama persis.</span>
                  <span className="text-amber-700 block text-[11px]">Baris yang terindikasi dobel telah diberi tanda oranye pada tabel di bawah.</span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCleanDuplicateItems}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg transition cursor-pointer shadow-3xs flex items-center justify-center gap-1.5 self-start sm:self-auto shrink-0"
                title="Hapus baris duplikat dan pertahankan baris pertama"
              >
                <span>🧹</span>
                <span>Bersihkan Baris Duplikat</span>
              </button>
            </div>
          )}

          {/* Table Container */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 text-stone-550 font-mono text-xs uppercase">
                  <th className="py-2 w-10">No</th>
                  <th className="py-2">Item Deskripsi Pengeluaran</th>
                  <th className="py-2 w-44">Jumlah / Volume</th>
                  {showLedgerCols && (
                    <>
                      <th className="py-2 w-32 text-right">Debit (Rp)</th>
                      <th className="py-2 w-32 text-right">Kredit (Rp)</th>
                      <th className="py-2 w-32 text-right">Saldo (Rp)</th>
                    </>
                  )}
                  <th className="py-2 w-44 text-right">Nilai Total (Rp)</th>
                  <th className="py-2 w-44 pl-4">Keterangan Halaman</th>
                  <th className="py-2 w-12 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {items.map((item, index) => {
                  const volAnalysis = analyzeVolumeInput(item.jumlahVolume);
                  const isItemDuplicate = duplicateItemIndices.has(index);
                  const isMonthExpenseDuplicate = matchedDuplicateItemIndices.has(index);

                  return (
                    <tr key={item.id} className={`transition ${isItemDuplicate || isMonthExpenseDuplicate ? 'bg-amber-50/80 border-l-4 border-l-amber-500' : 'hover:bg-stone-50/50'}`}>
                      <td className="py-3 font-mono text-stone-450">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1">
                            <span>{index + 1}</span>
                            {isItemDuplicate && (
                              <span className="text-[9px] font-bold font-mono px-1 py-0.2 bg-amber-200 text-amber-900 rounded border border-amber-300" title="Baris duplikat dengan uraian & nominal sama">
                                Dobel
                              </span>
                            )}
                          </div>
                          {isMonthExpenseDuplicate && (
                            <span className="text-[8.5px] font-extrabold font-mono px-1 py-0.5 bg-amber-200 text-amber-950 rounded border border-amber-300 whitespace-nowrap animate-pulse" title="Pengeluaran dengan nama/deskripsi dan nominal yang sama dalam rentang bulan ini">
                              ⚠️ Serupa di Bulan Ini
                            </span>
                          )}
                        </div>
                      </td>
                      
                      {/* Item Name */}
                      <td className="py-3 pr-2">
                        <input
                          type="text"
                          placeholder="Rincian pos pengeluaran / uraian barang"
                          className="w-full bg-white border border-stone-200 rounded-lg py-1.5 px-3 text-sm focus:ring-1 focus:ring-stone-400 focus:outline-none"
                          value={item.item}
                          onChange={(e) => handleItemChange(index, 'item', e.target.value)}
                        />
                      </td>

                      {/* Volume with Intelligent Type Detection (Qty vs Satuan Harga vs Custom) */}
                      <td className="py-3 pr-2">
                        <div className="space-y-1">
                          <input
                            type="text"
                            placeholder="e.g. 2 / 5 Box / Rp 500.000"
                            className="w-full bg-white border border-stone-200 rounded-lg py-1.5 px-3 text-sm focus:ring-1 focus:ring-stone-400 focus:outline-none"
                            value={item.jumlahVolume}
                            onChange={(e) => handleItemChange(index, 'jumlahVolume', e.target.value)}
                          />
                          
                          {/* Live Dynamic Badge Indicator */}
                          {item.jumlahVolume && item.jumlahVolume.trim() && (
                            <div className="flex items-center gap-1">
                              {volAnalysis.type === 'qty' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                  <span>📦 {volAnalysis.formattedText.toLowerCase().includes('pcs') ? volAnalysis.formattedText : `Pcs / Qty (${volAnalysis.formattedText})`}</span>
                                </span>
                              )}
                              {volAnalysis.type === 'price' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                                  <span>🏷️ Satuan Harga ({volAnalysis.formattedText})</span>
                                </span>
                              )}
                              {volAnalysis.type === 'volume' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                                  <span>💧 Volume ({volAnalysis.formattedText})</span>
                                </span>
                              )}
                              {volAnalysis.type === 'custom' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-stone-100 text-stone-700 border border-stone-200">
                                  <span>📋 {item.jumlahVolume}</span>
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Conditional Ledger Columns D/K/S */}
                      {showLedgerCols && (
                        <>
                          {/* Debit */}
                          <td className="py-3 pr-2 text-right">
                            <input
                              type="text"
                              placeholder="0"
                              className="w-full bg-white border border-stone-200 rounded-lg py-1.5 px-2 text-right text-xs font-mono focus:ring-1 focus:ring-stone-400 focus:outline-none"
                              value={item.debit ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '' || /^\d+$/.test(val)) {
                                  handleItemChange(index, 'debit', val === '' ? undefined : parseInt(val, 10));
                                }
                              }}
                            />
                          </td>

                          {/* Kredit */}
                          <td className="py-3 pr-2 text-right">
                            <input
                              type="text"
                              placeholder="0"
                              className="w-full bg-white border border-stone-200 rounded-lg py-1.5 px-2 text-right text-xs font-mono focus:ring-1 focus:ring-stone-400 focus:outline-none"
                              value={item.kredit ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '' || /^\d+$/.test(val)) {
                                  handleItemChange(index, 'kredit', val === '' ? undefined : parseInt(val, 10));
                                }
                              }}
                            />
                          </td>

                          {/* Saldo */}
                          <td className="py-3 pr-2 text-right font-medium">
                            <input
                              type="text"
                              placeholder="0"
                              className="w-full bg-amber-50/50 border border-amber-200/60 rounded-lg py-1.5 px-2 text-right text-xs font-mono focus:ring-1 focus:ring-stone-400 focus:outline-none font-semibold text-stone-800"
                              value={item.saldo ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '' || /^\d+$/.test(val)) {
                                  handleItemChange(index, 'saldo', val === '' ? undefined : parseInt(val, 10));
                                }
                              }}
                            />
                          </td>
                        </>
                      )}

                      {/* Numeric Rupiah Total */}
                      <td className="py-3 pr-2 text-right">
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 text-xs font-mono">Rp</span>
                          <input
                            type="text"
                            placeholder="0"
                            className={`w-full bg-white border border-stone-200 rounded-lg py-1.5 pl-8 pr-2 text-right text-sm font-mono focus:ring-1 focus:ring-stone-400 focus:outline-none ${
                              Number(item.total) < 0 ? 'text-rose-600 font-bold' : ''
                            }`}
                            value={item.total}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '' || val === '-' || val === '-0' || /^-?\d+$/.test(val)) {
                                handleItemChange(index, 'total', val);
                              }
                            }}
                          />
                        </div>
                      </td>

                      {/* Column Keterangan */}
                      <td className="py-3 pl-4 pr-2">
                        <input
                          type="text"
                          placeholder="Sesuai nota terlampir"
                          className="w-full bg-white border border-stone-200 rounded-lg py-1.5 px-3 text-sm focus:ring-1 focus:ring-stone-400 focus:outline-none"
                          value={item.keterangan}
                          onChange={(e) => handleItemChange(index, 'keterangan', e.target.value)}
                        />
                      </td>

                      {/* Remove Action */}
                      <td className="py-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveItemRow(index)}
                          className="p-1 text-stone-400 hover:text-rose-600 rounded hover:bg-rose-50 transition cursor-pointer"
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Running Totals visual */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-stone-50 border border-stone-200 rounded-xl font-mono text-sm gap-2">
            <div className="text-xs text-stone-500 font-sans">
              Jumlah Baris Item: <strong>{items.length}</strong> | DPP: <strong>Rp {formatRupiah(getBaseDppAmount())}</strong>
            </div>
            <div className="flex items-center self-end sm:self-auto">
              <span className="text-stone-500 font-sans mr-2 text-xs">Total Bersih Penyerahan: </span>
              <span className="font-bold text-stone-900 bg-amber-100/70 px-3 py-1 rounded-lg border border-amber-300 text-base shadow-3xs">
                Rp {formatRupiah(calculatedGrandTotal)}
              </span>
            </div>
          </div>
        </div>

        {/* Custom Tax / PPN / PPh Input Modal */}
        {showCustomTaxModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] animate-in fade-in">
            <div className="bg-white rounded-2xl max-w-md w-full border border-stone-200 shadow-xl overflow-hidden text-left">
              <div className="p-5 border-b border-stone-100 flex items-center justify-between bg-stone-50">
                <div className="flex items-center gap-2">
                  <div className={`p-2 rounded-xl ${customTaxType === 'ppn' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800'}`}>
                    <Calculator size={18} />
                  </div>
                  <div>
                    <h3 className="font-bold text-stone-900 text-sm">
                      {customTaxType === 'ppn' ? 'Input Manual PPN' : 'Input Manual PPh'}
                    </h3>
                    <p className="text-[11px] text-stone-500 font-mono">
                      DPP Dasar: Rp {formatRupiah(getBaseDppAmount())}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowCustomTaxModal(false)}
                  className="text-stone-400 hover:text-stone-700 p-1.5 rounded-lg hover:bg-stone-100 transition"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-6 space-y-4 text-sm">
                {/* Method selector */}
                <div className="flex rounded-xl bg-stone-100 p-1 border border-stone-200">
                  <button
                    type="button"
                    onClick={() => setCustomTaxMode('percentage')}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition ${
                      customTaxMode === 'percentage' ? 'bg-white text-stone-900 shadow-3xs' : 'text-stone-500'
                    }`}
                  >
                    Berdasarkan Persentase (%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomTaxMode('nominal')}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition ${
                      customTaxMode === 'nominal' ? 'bg-white text-stone-900 shadow-3xs' : 'text-stone-500'
                    }`}
                  >
                    Nominal Langsung (Rp)
                  </button>
                </div>

                {customTaxMode === 'percentage' ? (
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-stone-700">
                      Tarif Persentase (%):
                    </label>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type="number"
                          step="0.1"
                          value={customTaxRateInput}
                          onChange={(e) => setCustomTaxRateInput(e.target.value)}
                          placeholder="e.g. 11, 12, 10, 2, 0.5"
                          className="w-full bg-white border border-stone-300 rounded-xl py-2 px-3 text-sm focus:ring-1 focus:ring-amber-500 focus:outline-none"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 font-bold">%</span>
                      </div>
                      
                      {/* Preset Chips */}
                      {customTaxType === 'ppn' ? (
                        <div className="flex gap-1">
                          {['10', '11', '12'].map(r => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setCustomTaxRateInput(r)}
                              className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition ${
                                customTaxRateInput === r ? 'bg-amber-600 text-white border-amber-600' : 'bg-stone-50 text-stone-700 border-stone-200'
                              }`}
                            >
                              {r}%
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="flex gap-1">
                          {['0.5', '2', '2.5'].map(r => (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setCustomTaxRateInput(r)}
                              className={`px-2.5 py-1 text-xs font-bold rounded-lg border transition ${
                                customTaxRateInput === r ? 'bg-rose-600 text-white border-rose-600' : 'bg-stone-50 text-stone-700 border-stone-200'
                              }`}
                            >
                              {r}%
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="p-3 bg-stone-50 rounded-xl border border-stone-200 text-xs flex justify-between font-mono">
                      <span className="text-stone-500">Hasil Hitung:</span>
                      <strong className={customTaxType === 'ppn' ? 'text-amber-800' : 'text-rose-700'}>
                        {customTaxType === 'pph' ? '- ' : '+ '}
                        Rp {formatRupiah(Math.round(getBaseDppAmount() * (Number(customTaxRateInput) || 0) / 100))}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-stone-700">
                      Nominal Manual (Rp):
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 font-mono text-xs">Rp</span>
                      <input
                        type="number"
                        value={customTaxNominalInput}
                        onChange={(e) => setCustomTaxNominalInput(e.target.value)}
                        placeholder="0"
                        className="w-full bg-white border border-stone-300 rounded-xl py-2 pl-9 pr-3 text-sm focus:ring-1 focus:ring-amber-500 focus:outline-none font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="p-4 bg-stone-50 border-t border-stone-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCustomTaxModal(false)}
                  className="bg-stone-200 hover:bg-stone-300 text-stone-800 font-bold px-4 py-2 rounded-xl text-xs transition"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (customTaxType === 'ppn') {
                      if (customTaxMode === 'percentage') {
                        handleApplyPpn(Number(customTaxRateInput) || 11);
                      } else {
                        handleApplyPpn(0, Number(customTaxNominalInput) || 0);
                      }
                    } else {
                      if (customTaxMode === 'percentage') {
                        handleApplyPph(Number(customTaxRateInput) || 2);
                      } else {
                        handleApplyPph(0, Number(customTaxNominalInput) || 0);
                      }
                    }
                    setShowCustomTaxModal(false);
                  }}
                  className={`font-bold px-4 py-2 rounded-xl text-xs text-white transition ${
                    customTaxType === 'ppn' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  Terapkan ke Tabel Item
                </button>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 3: Signatories and Personnel mapping */}
        <div className="border border-stone-200 rounded-2xl p-5 space-y-4 bg-stone-50/20">
          <div className="border-b border-stone-200 pb-2">
            <h3 className="text-xs font-semibold uppercase font-mono tracking-wider text-stone-500">Otorisasi & Tanda Tangan</h3>
            <p className="text-xs text-stone-450">Tentukan nama penandatangan untuk kedua format dokumen (Formulir PO maupun Kwitansi Kas).</p>
          </div>

          {/* Formulir F2 (Pengajuan Dana HO) Toggle */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 bg-white border border-stone-200 rounded-xl gap-2 shadow-2xs">
            <div>
              <span className="font-bold text-xs text-stone-900 flex items-center gap-1.5">
                <span>Formulir Pengajuan Dana HO (F2)</span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold ${enableF2 ? 'bg-amber-100 text-amber-800' : 'bg-stone-200 text-stone-700'}`}>
                  {enableF2 ? 'AKTIF (F1 + F2)' : 'NON-AKTIF (HANYA F1)'}
                </span>
              </span>
              <span className="text-[11px] text-stone-500">
                {enableF2 
                  ? 'F1 & F2 akan dibuat & diunggah ke Google Drive dengan penanda tangan yang disamakan.' 
                  : 'Hanya Formulir F1 (Bukti Pengeluaran Kas/Bank) yang dibuat & diunggah ke Google Drive.'}
              </span>
            </div>
            <div className="flex bg-stone-200 p-0.5 rounded-lg border border-stone-300 self-start sm:self-auto shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEnableF2(false);
                  localStorage.setItem('nmsa_voucher_show_f2', 'false');
                }}
                className={`px-3 py-1 text-xs font-bold rounded-md transition cursor-pointer ${
                  !enableF2 ? 'bg-stone-800 text-white shadow-2xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                🚫 Non-Aktif (Hanya F1)
              </button>
              <button
                type="button"
                onClick={() => {
                  setEnableF2(true);
                  localStorage.setItem('nmsa_voucher_show_f2', 'true');
                }}
                className={`px-3 py-1 text-xs font-bold rounded-md transition cursor-pointer ${
                  enableF2 ? 'bg-amber-600 text-white shadow-2xs' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                ✓ Aktifkan F2
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Form 1: Dibuat Oleh */}
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Dibuat Oleh (Formulir HO)</label>
              <input
                type="text"
                list="preset-dibuat"
                className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
                value={dibuatOleh}
                onChange={(e) => setDibuatOleh(e.target.value)}
              />
              <datalist id="preset-dibuat">
                {COMMON_NAMES.dibuatOleh.map(n => <option key={n} value={n} />)}
              </datalist>
            </div>

            {/* Form 1: Disetujui Oleh */}
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Disetujui Oleh (Formulir HO)</label>
              <input
                type="text"
                list="preset-disetujui1"
                className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
                value={disetujuiOleh}
                onChange={(e) => setDisetujuiOleh(e.target.value)}
              />
              <datalist id="preset-disetujui1">
                {COMMON_NAMES.disetujuiOleh.map(n => <option key={n} value={n} />)}
              </datalist>
            </div>

            {/* Form 2: Diverifikasi Oleh */}
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Diverifikasi Oleh (Formulir Kasir)</label>
              <input
                type="text"
                list="preset-diverifikasi"
                className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
                value={diverifikasiOleh}
                onChange={(e) => setDiverifikasiOleh(e.target.value)}
              />
              <datalist id="preset-diverifikasi">
                {COMMON_NAMES.diverifikasiOleh.map(n => <option key={n} value={n} />)}
              </datalist>
              <input
                type="text"
                placeholder="Jabatan"
                className="w-full mt-1.5 bg-white border border-stone-150 rounded-lg py-1 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-stone-400 text-stone-500"
                value={diverifikasiJabatan}
                onChange={(e) => setDiverifikasiJabatan(e.target.value)}
              />
            </div>

            {/* Form 2: Disetujui Voucher 1 */}
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Disetujui Voucher (Dir-Keu)</label>
              <input
                type="text"
                list="preset-disetujui2"
                className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
                value={disetujuiOleh}
                onChange={(e) => setDisetujuiOleh(e.target.value)}
              />
            </div>

            {/* Form 2: Disetujui Voucher 2 */}
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Disetujui Voucher (Dir-Utama)</label>
              <input
                type="text"
                list="preset-disetujuiUtama"
                className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
                value={disetujuiOleh2}
                onChange={(e) => setDisetujuiOleh2(e.target.value)}
              />
              <datalist id="preset-disetujuiUtama">
                {COMMON_NAMES.disetujuiOleh2.map(n => <option key={n} value={n} />)}
              </datalist>
              <input
                type="text"
                placeholder="Jabatan"
                className="w-full mt-1.5 bg-white border border-stone-150 rounded-lg py-1 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-stone-400 text-stone-500"
                value={disetujuiJabatan2}
                onChange={(e) => setDisetujuiJabatan2(e.target.value)}
              />
            </div>

            {/* Form 2: Dibukukan Oleh */}
            <div>
              <label className="block text-xs font-medium text-stone-500 mb-1">Dibukukan Oleh (Accounting)</label>
              <input
                type="text"
                list="preset-dibukukan"
                className="w-full bg-white border border-stone-200 rounded-lg py-2 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-stone-400"
                value={dibukukanOleh}
                onChange={(e) => setDibukukanOleh(e.target.value)}
              />
              <datalist id="preset-dibukukan">
                {COMMON_NAMES.dibukukanOleh.map(n => <option key={n} value={n} />)}
              </datalist>
              <input
                type="text"
                placeholder="Jabatan"
                className="w-full mt-1.5 bg-white border border-stone-150 rounded-lg py-1 px-3 text-xs focus:outline-none focus:ring-1 focus:ring-stone-400 text-stone-500"
                value={dibukukanJabatan}
                onChange={(e) => setDibukukanJabatan(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-4 border-t border-stone-200">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="w-full sm:w-auto px-5 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-750 font-semibold rounded-xl transition disabled:opacity-50"
          >
            Batal
          </button>
          
          <button
            type="submit"
            id="btn-save-submission"
            disabled={isSaving}
            className="w-full sm:w-auto flex flex-col items-center justify-center gap-1.5 bg-[#D4AF37] hover:bg-[#Bca031] text-stone-900 font-bold px-6 py-2.5 rounded-xl transition shadow-xs disabled:opacity-75"
          >
            {isSaving ? (
              <div className="flex flex-col items-center text-center">
                <div className="flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin text-stone-900" />
                  <span className="text-sm font-bold">Sedang Diproses...</span>
                </div>
                {saveProgress && (
                  <span className="text-[10px] text-stone-750 font-mono mt-0.5 select-none animate-pulse max-w-[280px] truncate">
                    {saveProgress}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2">
                <Save size={18} />
                <span>Simpan Data Pengajuan</span>
              </div>
            )}
          </button>
        </div>
      </form>

      {/* Google Drive File Delete Confirmation Warning Modal */}
      {driveFileToDelete && (
        <div className="fixed inset-0 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white border border-rose-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-scale-up">
            <div className="flex items-start gap-3">
              <div className="p-3 rounded-xl bg-rose-50 text-rose-600 shrink-0">
                <AlertCircle size={24} className="animate-bounce" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-stone-900 tracking-tight">PERINGATAN KERAS</h3>
                <p className="text-xs text-rose-700 font-semibold bg-rose-50/70 p-2.5 rounded-lg border border-rose-100 leading-relaxed">
                  Menghapus berkas lampiran ini melalui aplikasi akan otomatis menghapus berkas fisik tersebut secara permanen dari sistem Google Drive Anda!
                </p>
              </div>
            </div>

            <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-1">
              <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider font-mono block">Nama Berkas di Drive</span>
              <span className="text-xs font-bold text-stone-800 break-all block">{driveFileToDelete.name}</span>
            </div>

            {fileToDeleteError && (
              <div className="text-[11px] text-rose-650 font-semibold bg-rose-50 border border-rose-100 p-2.5 rounded-lg flex items-start gap-1.5 leading-relaxed">
                <AlertCircle size={12} className="shrink-0 mt-0.5" />
                <span>{fileToDeleteError}</span>
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                disabled={fileToDeleteStatus === 'deleting'}
                onClick={driveFileToDelete.onConfirm}
                className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl transition text-xs shadow-3xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {fileToDeleteStatus === 'deleting' ? (
                  <>
                    <Loader2 size={13} className="animate-spin text-white" />
                    <span>Menghapus Berkas di Google Drive...</span>
                  </>
                ) : (
                  <span>Ya, Hapus Permanen dari Google Drive & Aplikasi</span>
                )}
              </button>

              {fileToDeleteError && (
                <button
                  type="button"
                  onClick={driveFileToDelete.onForceDeleteFromApp}
                  className="w-full py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-250 font-bold rounded-xl transition text-xs cursor-pointer"
                >
                  Hapus Saja dari Aplikasi (Abaikan Error Drive)
                </button>
              )}

              <button
                type="button"
                disabled={fileToDeleteStatus === 'deleting'}
                onClick={() => {
                  setDriveFileToDelete(null);
                  setFileToDeleteError(null);
                }}
                className="w-full py-2 bg-stone-50 hover:bg-stone-100 text-stone-600 border border-stone-200 font-bold rounded-xl transition text-xs cursor-pointer disabled:opacity-50"
              >
                Batalkan
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL SYNC / TARIK DATA SPPD PERUSAHAAN */}
      {showSppdModal && (
        <div className="fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl max-w-2xl w-full border border-stone-200 shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 bg-stone-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitBranch size={18} className="text-amber-400" />
                <h3 className="text-sm font-black uppercase font-display tracking-wider">
                  Impor Data SPPD (yudiakunkerja/SPPD-Perusahaan)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSppdModal(false)}
                className="p-1 text-stone-400 hover:text-white rounded-lg transition"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              <SppdIntegration
                onImportSppdToSubmission={(sppd) => handleImportSppdData(sppd)}
                onClose={() => setShowSppdModal(false)}
              />
            </div>
          </div>
        </div>
      )}

      {/* MODAL PERINGATAN & KONFIRMASI TANGGAL MERAH / HARI LIBUR */}
      {isHolidayConfirmModalOpen && (
        <div className="fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col font-sans animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="bg-rose-50 border-b border-rose-100 p-5 flex items-start gap-3.5">
              <div className="p-2.5 rounded-2xl bg-rose-100 text-rose-700 shrink-0 border border-rose-200 shadow-3xs">
                <CalendarX size={24} />
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-rose-700 bg-rose-200/70 px-2 py-0.5 rounded-full inline-block mb-1">
                    SOP Kalender Operasional
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsHolidayConfirmModalOpen(false)}
                    className="p-1 text-stone-400 hover:text-stone-700 rounded-lg transition"
                  >
                    <X size={16} />
                  </button>
                </div>
                <h3 className="text-base font-black text-rose-950">
                  Tanggal Pengajuan Adalah Hari Libur / Tanggal Merah
                </h3>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 text-sm text-stone-700">
              <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-4">
                <div className="flex items-center justify-between text-xs font-mono text-rose-800 mb-1">
                  <span>Tanggal Terpilih:</span>
                  <span className="font-bold text-rose-950">{holidayInfo.formattedDateIndonesian}</span>
                </div>
                <div className="flex items-center justify-between text-xs font-mono text-rose-800">
                  <span>Status Kalender:</span>
                  <span className="font-black text-rose-700 bg-rose-200/80 px-2 py-0.5 rounded-md">{holidayInfo.reason}</span>
                </div>
              </div>

              <div className="text-xs leading-relaxed text-stone-600 bg-stone-50 rounded-xl p-3.5 border border-stone-200">
                <p className="font-semibold text-stone-900 mb-1">
                  Kebijakan Administrasi & Kas Kantor:
                </p>
                <p>
                  Sesuai ketentuan, <strong className="text-rose-900">tidak ada pengeluaran kas atau pembuatan voucher transaksi di hari libur resmi, tanggal merah, atau akhir pekan (Sabtu/Minggu)</strong>.
                </p>
                <p className="mt-2 text-stone-500">
                  Disarankan untuk mengalihkan tanggal voucher ke <strong>hari kerja resmi terdekat</strong> agar administrasi dan pencatatan kas tetap tertib.
                </p>
              </div>

              {/* Recommended Workday Actions */}
              <div className="space-y-2 pt-1">
                <span className="text-[11px] font-mono font-bold text-stone-500 uppercase tracking-wide block">
                  Pilihan Tindakan yang Direkomendasikan:
                </span>

                {holidayInfo.suggestedNextWorkday && (
                  <button
                    type="button"
                    onClick={() => {
                      handleDateChange(holidayInfo.suggestedNextWorkday);
                      setIsHolidayConfirmModalOpen(false);
                    }}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-3 rounded-xl text-xs transition cursor-pointer flex items-center justify-between shadow-xs"
                  >
                    <div className="flex items-center gap-2.5 text-left">
                      <CalendarCheck size={18} className="text-emerald-200 shrink-0" />
                      <div>
                        <div className="font-black">Ganti ke Hari Kerja Berikutnya</div>
                        <div className="text-[11px] font-normal text-emerald-100 font-mono">
                          {formatDateWithDayIndonesian(holidayInfo.suggestedNextWorkday)}
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] font-mono bg-emerald-800/60 text-white px-2.5 py-1 rounded font-bold">
                      Disarankan
                    </span>
                  </button>
                )}

                {holidayInfo.suggestedPrevWorkday && (
                  <button
                    type="button"
                    onClick={() => {
                      handleDateChange(holidayInfo.suggestedPrevWorkday);
                      setIsHolidayConfirmModalOpen(false);
                    }}
                    className="w-full bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-300 font-bold px-4 py-2.5 rounded-xl text-xs transition cursor-pointer flex items-center justify-between"
                  >
                    <div className="flex items-center gap-2.5 text-left">
                      <CalendarCheck size={18} className="text-stone-500 shrink-0" />
                      <div>
                        <div className="font-bold">Ganti ke Hari Kerja Kemarin</div>
                        <div className="text-[11px] font-normal text-stone-500 font-mono">
                          {formatDateWithDayIndonesian(holidayInfo.suggestedPrevWorkday)}
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] font-mono bg-stone-200 text-stone-700 px-2 py-0.5 rounded">
                      Sebelum Libur
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-stone-50 border-t border-stone-200 flex flex-col sm:flex-row items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => setIsHolidayConfirmModalOpen(false)}
                className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-stone-600 hover:text-stone-900 transition cursor-pointer"
              >
                Batal & Periksa Tanggal
              </button>

              <button
                type="button"
                onClick={async () => {
                  setAcknowledgedHolidayDates(prev => [...prev, tanggal]);
                  setIsHolidayConfirmModalOpen(false);
                  setTimeout(() => {
                    executeSave();
                  }, 50);
                }}
                className="w-full sm:w-auto px-3.5 py-2 text-xs font-bold text-rose-800 hover:text-rose-950 hover:bg-rose-100 border border-rose-300 rounded-xl transition cursor-pointer"
                title="Hanya jika pengeluaran benar-benar darurat di hari libur"
              >
                Tetap Simpan (Pengecualian Khusus)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL PERINGATAN & KONFIRMASI POTENSI DOUBLE INPUT */}
      {isDoubleInputConfirmModalOpen && (
        <div className="fixed inset-0 z-50 bg-stone-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in font-sans">
          <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col my-auto animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-amber-50 via-amber-100/70 to-orange-50 border-b border-amber-200 p-5 flex items-start gap-3.5">
              <div className="p-2.5 rounded-2xl bg-amber-200 text-amber-900 shrink-0 border border-amber-300 shadow-3xs">
                <AlertTriangle size={24} className="animate-pulse" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-amber-900 bg-amber-200 px-2 py-0.5 rounded-full inline-block mb-1 border border-amber-300">
                    Konfirmasi Pencegahan Transaksi Dobel
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsDoubleInputConfirmModalOpen(false)}
                    className="p-1.5 text-stone-400 hover:text-stone-700 rounded-xl hover:bg-stone-200/50 transition cursor-pointer"
                    title="Tutup dialog"
                  >
                    <X size={18} />
                  </button>
                </div>
                <h3 className="text-base sm:text-lg font-black text-amber-950">
                  Konfirmasi: Terdeteksi Double Input (Tanggal &amp; Kode Sama)
                </h3>
                <p className="text-xs text-amber-800 mt-0.5">
                  Voucher dengan Tanggal, Nomor/Kode Dokumen, Penerima, Jenis, dan Nominal yang sama persis sudah ada di sistem. (Jika nomor/kode dokumen berbeda, tidak dianggap duplikat.)
                </p>
              </div>
            </div>

            {/* Modal Body */}
            {(() => {
              const activeIdx = Math.min(selectedDuplicateModalIndex, potentialDuplicateSubmissions.length - 1);
              const activeMatch = potentialDuplicateSubmissions[activeIdx] || potentialDuplicateSubmissions[0];
              if (!activeMatch) return null;

              const existingSub = activeMatch.submission;
              const existingTotal = activeMatch.matchedNominal;

              return (
                <div className="p-5 sm:p-6 space-y-4 text-xs text-stone-700 max-h-[70vh] overflow-y-auto">
                  {/* Notice Banner */}
                  <div className="p-3.5 bg-amber-50 rounded-2xl border border-amber-300 text-amber-950 flex items-start gap-2.5">
                    <Info size={18} className="text-amber-700 shrink-0 mt-0.5" />
                    <div className="leading-relaxed">
                      Sistem menemukan <strong className="text-amber-900 font-bold">{potentialDuplicateSubmissions.length} voucher</strong> dengan <strong>Tanggal, Nomor/Kode Dokumen, Data &amp; Nominal sama persis</strong>. Periksa perbandingan di bawah ini (atau ganti Nomor/Kode Dokumen jika memang dokumen berbeda):
                    </div>
                  </div>

                  {/* Multiple Match Tabs */}
                  {potentialDuplicateSubmissions.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
                      <span className="text-[11px] font-mono text-stone-500 font-semibold shrink-0 mr-1">Voucher Mirip:</span>
                      {potentialDuplicateSubmissions.map((m, mIdx) => (
                        <button
                          key={mIdx}
                          type="button"
                          onClick={() => setSelectedDuplicateModalIndex(mIdx)}
                          className={`px-3 py-1.5 rounded-xl font-bold font-mono text-xs transition cursor-pointer shrink-0 border ${
                            activeIdx === mIdx
                              ? 'bg-amber-600 text-white border-amber-600 shadow-3xs'
                              : 'bg-stone-100 hover:bg-amber-100 text-stone-700 border-stone-200'
                          }`}
                        >
                          #{mIdx + 1}: {m.submission.kode || 'Tanpa Kode'}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Side-by-Side Comparison */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {/* Left: Current Draft */}
                    <div className="bg-amber-50/60 border-2 border-amber-300 rounded-2xl p-4 shadow-3xs flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-amber-200">
                          <span className="text-[11px] font-black uppercase tracking-wider text-amber-950 flex items-center gap-1.5">
                            <span>🟡 Voucher Baru (Sedang Diinput)</span>
                          </span>
                          <span className="text-[10px] font-mono font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded">
                            {kode || 'Draft Baru'}
                          </span>
                        </div>

                        <div className="space-y-2 text-stone-800">
                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Nomor / Kode Dokumen:</span>
                            <span className="font-mono font-bold text-stone-900">{kode || '-'}</span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Tanggal Pengajuan:</span>
                            <span className="font-bold text-stone-900">{tanggal || '-'}</span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Dibayarkan Kepada:</span>
                            <span className="font-bold text-amber-950 text-sm">{dibayarkanKepada || '-'}</span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Jenis Pengajuan:</span>
                            <span className="font-semibold text-stone-800">{jenisPengajuan || '-'}</span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Total Nilai Transaksi:</span>
                            <span className="font-black text-amber-950 text-base font-mono">
                              Rp {calculatedGrandTotal.toLocaleString('id-ID')}
                            </span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Rincian Item ({items.length} item):</span>
                            <div className="bg-white/80 p-2 rounded-lg border border-amber-200 max-h-24 overflow-y-auto space-y-1 font-mono text-[11px]">
                              {items.map((it, idx) => (
                                <div key={idx} className="flex justify-between items-center">
                                  <span className="truncate pr-1">{idx + 1}. {it.item || '(Kosong)'}</span>
                                  <span className="font-bold text-stone-900 shrink-0">Rp {(Number(it.total) || 0).toLocaleString('id-ID')}</span>
                                </div>
                              ))}
                            </div>
                          </div>

                          {notes && (
                            <div>
                              <span className="text-[10px] font-mono text-stone-500 uppercase block">Catatan:</span>
                              <span className="text-stone-700 italic text-[11px]">{notes}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: Existing Submission */}
                    <div className="bg-stone-50 border-2 border-stone-300 rounded-2xl p-4 shadow-3xs flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-stone-200">
                          <span className="text-[11px] font-black uppercase tracking-wider text-stone-900 flex items-center gap-1.5">
                            <span>🔵 Voucher Sebelumnya di Sistem</span>
                          </span>
                          <span className="font-mono font-bold text-xs bg-stone-200 text-stone-900 px-2 py-0.5 rounded border border-stone-300">
                            {existingSub.kode || 'Tanpa Kode'}
                          </span>
                        </div>

                        <div className="space-y-2 text-stone-800">
                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Tanggal Transaksi:</span>
                            <span className="font-bold text-stone-900">{existingSub.tanggal || '-'}</span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Dibayarkan Kepada:</span>
                            <span className="font-bold text-stone-950 text-sm">{existingSub.dibayarkanKepada || '-'}</span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Jenis Pengajuan:</span>
                            <span className="font-semibold text-stone-800">{existingSub.jenisPengajuan || '-'}</span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Total Nilai Transaksi:</span>
                            <span className="font-black text-stone-950 text-base font-mono">
                              Rp {existingTotal.toLocaleString('id-ID')}
                            </span>
                          </div>

                          <div>
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Rincian Item ({existingSub.items?.length || 0} item):</span>
                            <div className="bg-white p-2 rounded-lg border border-stone-200 max-h-24 overflow-y-auto space-y-1 font-mono text-[11px]">
                              {existingSub.items && existingSub.items.length > 0 ? (
                                existingSub.items.map((it, idx) => (
                                  <div key={idx} className="flex justify-between items-center">
                                    <span className="truncate pr-1">{idx + 1}. {it.item}</span>
                                    <span className="font-bold text-stone-900 shrink-0">Rp {(Number(it.total) || 0).toLocaleString('id-ID')}</span>
                                  </div>
                                ))
                              ) : (
                                <span className="text-stone-400 italic">Tidak ada rincian item terpisah</span>
                              )}
                            </div>
                          </div>

                          {existingSub.notes && (
                            <div>
                              <span className="text-[10px] font-mono text-stone-500 uppercase block">Catatan Dokumen:</span>
                              <span className="text-stone-700 italic text-[11px]">{existingSub.notes}</span>
                            </div>
                          )}

                          <div className="pt-1">
                            <span className="text-[10px] font-mono text-stone-500 uppercase block">Status Dokumen:</span>
                            <span className={`inline-block text-[10px] font-bold font-mono px-2 py-0.5 rounded-full border mt-0.5 ${
                              existingSub.status === 'Lunas' 
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300' 
                                : 'bg-amber-100 text-amber-800 border-amber-300'
                            }`}>
                              {existingSub.status || 'Belum Lunas'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Faktor Kemiripan Details */}
                  <div className="bg-stone-50 rounded-2xl p-3.5 border border-stone-200 space-y-2">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-500 block">
                      Analisis Kecocokan Duplikat:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeMatch.matchedFactors.sameCode && (
                        <span className="text-[11px] font-bold bg-stone-200 text-stone-900 border border-stone-300 px-2.5 py-1 rounded-lg font-mono">
                          #️⃣ Kode Sama ({existingSub.kode})
                        </span>
                      )}
                      {activeMatch.matchedFactors.sameType && (
                        <span className="text-[11px] font-bold bg-purple-100 text-purple-900 border border-purple-200 px-2.5 py-1 rounded-lg">
                          🏷️ Jenis Pengajuan Sama ({existingSub.jenisPengajuan})
                        </span>
                      )}
                      {activeMatch.matchedFactors.sameName && (
                        <span className="text-[11px] font-bold bg-blue-100 text-blue-900 border border-blue-200 px-2.5 py-1 rounded-lg">
                          👤 Nama Penerima Sama ({existingSub.dibayarkanKepada})
                        </span>
                      )}
                      {activeMatch.matchedFactors.sameContent && (
                        <span className="text-[11px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200 px-2.5 py-1 rounded-lg">
                          📝 Rincian Isi / Catatan Sama
                        </span>
                      )}
                      {activeMatch.matchedFactors.sameNominal && (
                        <span className="text-[11px] font-bold bg-amber-200 text-amber-950 border border-amber-300 px-2.5 py-1 rounded-lg">
                          💰 Total Nominal Sama (Rp {existingTotal.toLocaleString('id-ID')})
                        </span>
                      )}
                      {activeMatch.matchedFactors.sameDate && (
                        <span className="text-[11px] font-bold bg-rose-100 text-rose-900 border border-rose-200 px-2.5 py-1 rounded-lg">
                          📅 Tanggal Pengajuan Sama ({existingSub.tanggal})
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-stone-600 font-medium leading-relaxed mt-1">
                      {activeMatch.reason}
                    </p>
                  </div>

                  {/* Confirmation Advisory Prompt */}
                  <div className="p-3 bg-amber-100/50 rounded-xl border border-amber-300 text-amber-950 text-xs leading-relaxed">
                    <strong>Pertanyaan Konfirmasi:</strong> Apakah Anda yakin ingin tetap membuat voucher transaksi ini?
                    <ul className="list-disc list-inside mt-1 space-y-0.5 text-stone-700">
                      <li>Jika transaksi ini <strong>tidak sengaja terdobel</strong>: Silakan klik <strong>Batal & Tinjau Kembali</strong> agar tidak terjadi pencatatan ganda.</li>
                      <li>Jika ini adalah <strong>transaksi baru yang sah</strong> (contoh: tagihan rutin periode baru): Silakan konfirmasi untuk tetap menyimpan.</li>
                    </ul>
                  </div>
                </div>
              );
            })()}

            {/* Modal Footer */}
            <div className="p-4 bg-stone-50 border-t border-stone-200 flex flex-col sm:flex-row items-center justify-between gap-2.5">
              <button
                type="button"
                id="btn-cancel-double-voucher"
                onClick={() => setIsDoubleInputConfirmModalOpen(false)}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-bold text-stone-700 hover:text-stone-900 bg-white hover:bg-stone-100 rounded-xl border border-stone-300 transition cursor-pointer flex items-center justify-center gap-1.5 shadow-3xs"
              >
                <span>⛔ Batal & Tinjau Kembali (Cegah Dobel)</span>
              </button>

              <button
                type="button"
                id="btn-confirm-double-voucher"
                onClick={handleConfirmDoubleInputSave}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-black text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-xs transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <span>✓ Tandai Sebagai Transaksi yang Sah &amp; Simpan</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
