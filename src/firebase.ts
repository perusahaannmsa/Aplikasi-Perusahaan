import { initializeApp, getApp, getApps, FirebaseApp, deleteApp } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported, Analytics } from 'firebase/analytics';
import firebaseAppletConfig from '../firebase-applet-config.json';
import { 
  getFirestore, 
  initializeFirestore,
  memoryLocalCache,
  collection, 
  doc, 
  getDocs, 
  setDoc, 
  deleteDoc, 
  query, 
  orderBy,
  where,
  limit,
  Firestore,
  getDocFromServer,
  getDoc,
  onSnapshot,
  writeBatch,
  disableNetwork,
  enableNetwork
} from 'firebase/firestore';
import { 
  getAuth, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  signOut, 
  onAuthStateChanged, 
  Auth, 
  User,
  GoogleAuthProvider,
  signInWithPopup,
  sendPasswordResetEmail,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  setPersistence,
  browserLocalPersistence,
  inMemoryPersistence
} from 'firebase/auth';
import { Submission, SubmissionItem, ActivityLog, NpwpRecord, CompanyProfile, InternalMemo, Worker, MonthlyRecurringTransaction, EmployeeLoan, EmployeeLeaveLetter, BupotExemptCompany, Pph23CompanyRule, Pph23CacheMeta, SavedKopSuratLink, TaxInvoiceKind, TaxInvoiceRecord } from './types';
import { INITIAL_WORKERS } from './constantsAbsen';
import { isPettyCashSubmission, getPettyCashCustodian, isInvoiceSubmission } from './utils';
import { hydrateCompanySignersFromServerSettings } from './utils/companySigners';
import {
  DEFAULT_SAVED_KOP_SURAT_LINKS,
  getDeletedKopSuratIds,
  getSavedKopSuratLinks,
  saveDeletedKopSuratIds,
  saveKopSuratLinks,
} from './utils/memoUtils';
import { apiFetch } from './utils/backendApi';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  }
}

// Global variable holding the active configuration
let firebaseApp: FirebaseApp | null = null;
export let firestoreDb: Firestore | null = null;
let firebaseAuth: Auth | null = null;
let firebaseAnalytics: Analytics | null = null;
let currentUser: User | null = null;

export const getSharedFirebaseApp = (): FirebaseApp | null => {
  if (!firebaseApp) isFirebaseConfigured();
  return firebaseApp;
};

export const getSharedFirestoreDb = (): Firestore | null => {
  if (!firestoreDb) isFirebaseConfigured();
  return firestoreDb;
};

export const getSharedFirebaseAuth = (): Auth | null => {
  if (!firebaseAuth) isFirebaseConfigured();
  return firebaseAuth;
};

export const getSharedFirebaseAnalytics = (): Analytics | null => {
  if (!firebaseApp) isFirebaseConfigured();
  return firebaseAnalytics;
};

export const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, label = 'Operasi Firestore'): Promise<T> => {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err: any = new Error(`${label} melebihi batas waktu (${Math.round(timeoutMs / 1000)} detik).`);
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
};

// 🔒 PERMANENT LOCKED OFFICIAL FIREBASE CONFIGURATION (PT Nusantara Mineral Sukses Abadi)
// JANGAN DIUBAH OLEH AI GITHUB ATAU SISTEM APAPUN - KONFIGURASI RESMI & PERMANEN PERUSAHAAN
export const PERMANENT_LOCKED_FIREBASE_CONFIG = Object.freeze({
  apiKey: "AIzaSyDfIvUOLqAULR9eKy0rkqJfY_99Q4rxy2M",
  authDomain: "pencatatan-voucher-perusahaan.firebaseapp.com",
  databaseURL: "https://pencatatan-voucher-perusahaan-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "pencatatan-voucher-perusahaan",
  storageBucket: "pencatatan-voucher-perusahaan.firebasestorage.app",
  messagingSenderId: "5344554002",
  appId: "1:5344554002:web:9137a500fbb8f3223b7ccb",
  measurementId: "G-1249N852Y5",
  firestoreDatabaseId: "(default)"
});

export const getOfficialFirebaseConfig = () => PERMANENT_LOCKED_FIREBASE_CONFIG;

// Permanently locked Firebase & Firestore configuration: always strip overrides and return official project
export const getStoredFirebaseConfig = (): typeof PERMANENT_LOCKED_FIREBASE_CONFIG => {
  if (typeof window !== 'undefined') {
    try {
      if (localStorage.getItem('NUSANTARA_CUSTOM_CONFIG_MANUAL')) {
        localStorage.removeItem('NUSANTARA_CUSTOM_CONFIG_MANUAL');
      }
      if (localStorage.getItem('NUSANTARA_FIREBASE_CONFIG')) {
        localStorage.removeItem('NUSANTARA_FIREBASE_CONFIG');
      }
    } catch (_) {}
  }
  return PERMANENT_LOCKED_FIREBASE_CONFIG;
};

// TWO-WAY DATA SCHEMAS TRANSLATION / MAPPER UTILITIES
export const mapFirestoreToSubmission = (docId: string, data: any): Submission => {
  let firestoreItems = Array.isArray(data.items) ? data.items : [];
  
  // Reconstruct nested item array if the old record was stored flat at the top-level
  if (firestoreItems.length === 0) {
    const itemName = data.isi_invoice || data.isiInvoice || data.item || data.nama || data.jenis_pengajuan || data.jenisPengajuan || data.jenis || 'Item Penyerahan';
    const itemTotal = parseFloat(data.total_nominal || data.totalNominal || data.nominal || data.total || '0') || 0;
    const itemQty = data.qty !== undefined ? String(data.qty) : (data.jumlahVolume || '1');
    const itemKeterangan = data.no_invoice || data.noInvoice || data.keterangan || '';
    
    firestoreItems = [{
      id: `item-${docId}-flat`,
      no: 1,
      nama: itemName,
      qty: itemQty,
      nominal: itemTotal,
      totalNominal: itemTotal,
      noInvoice: itemKeterangan,
      keterangan: itemKeterangan,
      status: data.status || 'Belum Lunas'
    }];
  }

  // Map internal database nested maps to UI SubmissionItem structures
  const mappedItems: SubmissionItem[] = firestoreItems.map((fi: any, idx: number) => {
    let ket = '';
    if (fi.keterangan !== undefined) {
      ket = fi.keterangan || '';
    } else if (fi.noInvoice !== undefined) {
      const isAutoGenerated = typeof fi.noInvoice === 'string' && fi.noInvoice.startsWith('INV-sub-');
      ket = isAutoGenerated ? '' : (fi.noInvoice || '');
    }
    return {
      id: fi.id || `item-${docId}-${idx}-${Math.random().toString(36).substr(2, 4)}`,
      no: fi.no || (idx + 1),
      item: fi.nama || fi.item || 'Item Penyerahan',
      jumlahVolume: fi.qty !== undefined ? `${fi.qty}` : (fi.jumlahVolume || '1'),
      total: fi.totalNominal || fi.nominal || fi.total || 0,
      keterangan: ket
    };
  });

  // Extract date correctly from Firestore Timestamp, milliseconds, or string representation
  const extractIsoDate = (rawVal: any, fallbackIso: string): string => {
    if (!rawVal) return fallbackIso;
    if (typeof rawVal.toDate === 'function') {
      return rawVal.toDate().toISOString();
    }
    if (typeof rawVal === 'object' && typeof rawVal.seconds === 'number') {
      return new Date(rawVal.seconds * 1000).toISOString();
    }
    return String(rawVal);
  };

  const fallbackNowIso = new Date().toISOString();
  const createdAtStr = extractIsoDate(data.createdAt || data.created_at || data.tanggal, fallbackNowIso);
  const updatedAtStr = extractIsoDate(data.updatedAt || data.updated_at, createdAtStr);

  // Determine which field holds the long document code (e.g. BKK-NMSA/VI/2026/10001)
  let docCode = '';
  const candidates = [
    data.no_invoice,
    data.noInvoice,
    data.kode,
    data.code
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.length > 5) {
      docCode = c;
      break;
    }
  }
  if (!docCode) {
    docCode = data.no_invoice || data.noInvoice || data.kode || data.code || 'BKK-HO/VI/2026/10001';
  }

  const firstItem = firestoreItems[0] || {};
  const hasProof = !!(data.buktiPembayaran || (Array.isArray(data.googleDriveFiles) && data.googleDriveFiles.some((f: any) => f.isBuktiPembayaran)));
  const rawStatus = data.status || firstItem.status;
  const isDocLunas = rawStatus === 'Lunas' || hasProof || (!rawStatus && (data.dibayarkanDengan === 'Cek/Transfer' || data.dibayarkan_dengan === 'Cek/Transfer'));
  const finalStatus: 'Lunas' | 'Belum Lunas' | 'DP / Cicilan' = rawStatus === 'DP / Cicilan'
    ? 'DP / Cicilan'
    : (isDocLunas ? 'Lunas' : (rawStatus || 'Belum Lunas'));

  // Parse DP / Cicilan amount and history
  const rawDp = data.dpAmount !== undefined ? data.dpAmount : (data.dp_amount !== undefined ? data.dp_amount : undefined);
  const parsedDpAmount = typeof rawDp === 'number' ? rawDp : (rawDp && !isNaN(Number(rawDp)) ? Number(rawDp) : undefined);
  const rawCicilanNotes = data.cicilanNotes || data.cicilan_notes || undefined;
  const rawRiwayatCicilan = Array.isArray(data.riwayatCicilan) ? data.riwayatCicilan : (Array.isArray(data.riwayat_cicilan) ? data.riwayat_cicilan : undefined);
  const rawRekeningTujuan = data.rekeningTujuan || data.rekening_tujuan || undefined;

  return {
    id: docId,
    lokasi: data.lokasi || firstItem.lokasi || 'Lt. 1',
    tanggal: data.tanggal || data.tanggal_pengajuan || firstItem.tanggal || new Date().toISOString().split('T')[0],
    jenisPengajuan: data.jenisPengajuan || data.jenis_pengajuan || data.jenis || firstItem.jenis || '',
    kode: docCode,
    dibayarkanKepada: data.dibayarkanKepada || data.dibayarkan_kepada || 'Penerima',
    dibayarkanDengan: data.dibayarkanDengan || data.dibayarkan_dengan || (finalStatus === 'Lunas' ? 'Cek/Transfer' : 'Tunai'),
    status: finalStatus,
    dpAmount: parsedDpAmount,
    cicilanNotes: rawCicilanNotes,
    riwayatCicilan: rawRiwayatCicilan,
    paymentPriority: data.paymentPriority === 'next' ? 'next' : (data.paymentPriority === null ? null : undefined),
    paymentPriorityAt: data.paymentPriorityAt || undefined,
    rekeningTujuan: rawRekeningTujuan,
    notes: data.notes || data.catatan || data.catatan_tambahan || data.catatanTambahan || '',
    
    // Corporate signatures support
    dibuatOleh: data.dibuatOleh || data.createdByEmail || 'Nur Wahyudi',
    disetujuiOleh: data.disetujuiOleh || 'Harijon',
    diverifikasiOleh: data.diverifikasiOleh || 'Andi Dhiya Salsabila',
    diverifikasiJabatan: data.diverifikasiJabatan || 'Keuangan',
    disetujuiOleh2: data.disetujuiOleh2 || 'H. A. Nursyam Halid',
    disetujuiJabatan2: data.disetujuiJabatan2 || 'Direktur Utama',
    dibukukanOleh: data.dibukukanOleh || 'Sri Ekowati',
    dibukukanJabatan: data.dibukukanJabatan || 'Accounting',

    // Google Drive attachment support
    googleDriveFileUrl: data.googleDriveFileUrl || '',
    googleDriveFileName: data.googleDriveFileName || '',
    googleDriveFolderId: data.googleDriveFolderId || undefined,
    driveArchived: data.driveArchived === true ? true : undefined,
    googleDriveFiles: data.googleDriveFiles || (data.googleDriveFileUrl ? [{ url: data.googleDriveFileUrl, name: data.googleDriveFileName || 'Buka di Drive' }] : []),
    buktiPembayaran: data.buktiPembayaran || undefined,

    // Invoice properties mapping
    isInvoice: isInvoiceSubmission(data),
    invoiceNumber: data.invoiceNumber || '',
    invoiceDate: data.invoiceDate || '',
    invoiceAmount: typeof data.invoiceAmount === 'number' ? data.invoiceAmount : undefined,
    sendToAgenda: typeof data.sendToAgenda === 'boolean' ? data.sendToAgenda : undefined,
    agendaItemId: data.agendaItemId || undefined,
    taxBuktiPotongRequired: typeof data.taxBuktiPotongRequired === 'boolean' ? data.taxBuktiPotongRequired : undefined,
    taxReminderActivatedAt: data.taxReminderActivatedAt || undefined,
    djpReported: typeof data.djpReported === 'boolean' ? data.djpReported : undefined,
    djpReportedAt: data.djpReportedAt || undefined,
    djpReportedBy: data.djpReportedBy || undefined,
    djpReportNote: data.djpReportNote || undefined,
    specialAgendaReminder: data.specialAgendaReminder === true ? true : (data.specialAgendaReminder === false ? false : undefined),
    specialAgendaNote: data.specialAgendaNote || undefined,
    specialAgendaDueDate: data.specialAgendaDueDate || undefined,

    // PPh 23 & Bukti Potong properties
    pph23Rate: typeof data.pph23Rate === 'number' ? data.pph23Rate : undefined,
    pph23Amount: typeof data.pph23Amount === 'number' ? data.pph23Amount : undefined,
    dppAmount: typeof data.dppAmount === 'number' ? data.dppAmount : undefined,
    bupotNumber: data.bupotNumber || undefined,
    bupotStatus: data.bupotStatus || undefined,
    bupotDate: data.bupotDate || undefined,
    vendorNpwp: data.vendorNpwp || undefined,
    bupotDriveUrl: data.bupotDriveUrl || undefined,
    bupotFileName: data.bupotFileName || undefined,

    // Petty Cash properties mapping (unified across all menus)
    isPettyCash: isPettyCashSubmission(data),
    pettyCashCustodian: getPettyCashCustodian(data),
    pettyCashFile: data.pettyCashFile || undefined,

    // Accurate Online Mapping properties
    isAccurateMapped: data.isAccurateMapped === true || !!data.accurateMappingReportId || (Array.isArray(data.accurateMappedTransactions) && data.accurateMappedTransactions.length > 0),
    accurateMappedAt: data.accurateMappedAt || '',
    accurateMappingReportId: data.accurateMappingReportId || '',
    accurateMappedTransactions: Array.isArray(data.accurateMappedTransactions) ? data.accurateMappedTransactions : undefined,
    accurateTotalExpense: typeof data.accurateTotalExpense === 'number' ? data.accurateTotalExpense : undefined,
    accurateKasAccountCode: data.accurateKasAccountCode || '',
    accurateKasAccountName: data.accurateKasAccountName || '',
    accurateReportTitle: data.accurateReportTitle || '',
    accuratePeriod: data.accuratePeriod || '',
    accurateMappingPdfUrl: data.accurateMappingPdfUrl || '',
    accurateMappingPdfName: data.accurateMappingPdfName || '',

    // Company & Project / Loan / Monthly links
    companyId: (data.companyId || data.company_id || 'nmsa').toLowerCase().trim(),
    companyName: data.companyName || data.company_name || undefined,
    noRekeningTujuan: data.noRekeningTujuan || undefined,
    namaBankTujuan: data.namaBankTujuan || undefined,
    atasNamaRekeningTujuan: data.atasNamaRekeningTujuan || undefined,
    projectId: data.projectId || undefined,
    projectName: data.projectName || undefined,
    projectCode: data.projectCode || undefined,
    projectRabItemId: data.projectRabItemId || undefined,
    projectRabItemName: data.projectRabItemName || undefined,
    projectAccountCode: data.projectAccountCode || undefined,
    projectAccountName: data.projectAccountName || undefined,
    loanId: data.loanId || undefined,
    loanNumber: data.loanNumber || undefined,
    recurringTemplateId: data.recurringTemplateId || undefined,
    recurringMonth: data.recurringMonth || undefined,
    showF2: data.showF2,
    f2ApprovedBy: data.f2ApprovedBy,
    f1Signers: Array.isArray(data.f1Signers) ? data.f1Signers : undefined,
    f2Signers: Array.isArray(data.f2Signers) ? data.f2Signers : undefined,
    signatureStyle: (data.signatureStyle === 'table' || data.signatureStyle === 'line') ? data.signatureStyle : undefined,
    printConfig: data.printConfig && typeof data.printConfig === 'object' ? data.printConfig : undefined,

    items: mappedItems,
    createdAt: createdAtStr,
    updatedAt: updatedAtStr,
    deletedPageIds: Array.isArray(data.deletedPageIds) ? data.deletedPageIds : []
  };
};

// Deeply sanitize objects to replace undefined/NaN/oversized Base64 values to prevent Firestore write crashes & 1MB limit errors
export const cleanUndefined = (obj: any): any => {
  if (obj === null || obj === undefined) {
    return null;
  }
  if (typeof obj === 'number') {
    return Number.isFinite(obj) ? obj : 0;
  }
  if (typeof obj === 'string') {
    if (obj.startsWith('data:') && obj.length > 150000) {
      return `[LOCAL_BASE64_ATTACHMENT:${Math.round(obj.length / 1024)}KB]`;
    }
    return obj;
  }
  if (obj instanceof Date) {
    return isNaN(obj.getTime()) ? new Date() : obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(item => cleanUndefined(item));
  }
  if (typeof obj === 'object') {
    const cleaned: any = {};
    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val !== undefined && typeof val !== 'function') {
        cleaned[key] = cleanUndefined(val);
      }
    }
    return cleaned;
  }
  return obj;
};

export const sanitizeFirestoreDocId = (rawId: string): string => {
  const cleaned = String(rawId || `sub-${Date.now()}`).replace(/\//g, '-').trim();
  return (cleaned || `sub-${Date.now()}`).slice(0, 128);
};

// Safe helper to strip huge Base64 data URLs (> 300 KB) from Firestore documents to prevent 1MB limit crash
export const sanitizeUrlForFirestore = (url: string | null | undefined, docName: string = 'Dokumen'): string => {
  if (!url) return '';
  // If it's a huge Base64 string that will overflow Firestore's 1MB limit
  if (url.startsWith('data:') && url.length > 300000) {
    console.warn(`⚠️ URL for "${docName}" is a massive Base64 payload (${(url.length / 1024 / 1024).toFixed(2)} MB). Excluded from Firestore document body to comply with 1MB limit.`);
    return `[LOCAL_BASE64_ATTACHMENT:${docName}]`;
  }
  return url;
};

export const mapSubmissionToFirestore = (
  sub: Submission, 
  userEmail?: string, 
  userId?: string,
  userCompanyId: string = 'nmsa',
  userCompanyName: string = 'PT Nusantara Mineral Sukses Abadi'
): any => {
  const hasProof = !!(sub.buktiPembayaran || (Array.isArray(sub.googleDriveFiles) && sub.googleDriveFiles.some(f => f.isBuktiPembayaran)));
  const finalStatus = sub.status === 'DP / Cicilan'
    ? 'DP / Cicilan'
    : (sub.status === 'Lunas' || hasProof ? 'Lunas' : (sub.status || (sub.dibayarkanDengan === 'Cek/Transfer' ? 'Lunas' : 'Belum Lunas')));
  const isLunas = finalStatus === 'Lunas';
  const computedTotal = Array.isArray(sub.items) ? sub.items.reduce((sum, item) => sum + (item.total || 0), 0) : 0;
  const firstItemKeterangan = (sub.items && sub.items[0]?.keterangan) || '';
  const firstItemName = (sub.items && sub.items[0]?.item) || '';

  let shortKode = 'HO';
  if (sub.kode) {
    const upperSubKode = sub.kode.toUpperCase();
    if (upperSubKode.includes('LP')) {
      shortKode = 'LP';
    } else if (upperSubKode.includes('HO')) {
      shortKode = 'HO';
    } else {
      shortKode = userCompanyId ? userCompanyId.toUpperCase() : 'HO';
    }
  }

  const subItemsList = Array.isArray(sub.items) ? sub.items : [];
  const cleanItems = subItemsList.map((item, idx) => {
    // Extract numbers from volume (e.g. "1 Lot" -> 1, "5 Box" -> 5)
    const qtyStr = String(item.jumlahVolume || '1');
    const parsedQty = parseInt(qtyStr.replace(/[^0-9]/g, '')) || 1;
    
    return {
      nama: item.item || '',
      nominal: item.total || 0, 
      qty: parsedQty,
      jenis: sub.jenisPengajuan || '',
      kode: shortKode,
      lokasi: sub.lokasi || 'Lt. 1',
      noInvoice: item.keterangan || '',
      keterangan: item.keterangan || '',
      status: finalStatus,
      tanggal: sub.tanggal || '',
      tglBayar: isLunas && sub.tanggal ? new Date(sub.tanggal) : null,
      totalNominal: item.total || 0
    };
  });

  const parsedCreatedAt = sub.createdAt && !isNaN(new Date(sub.createdAt).getTime())
    ? new Date(sub.createdAt)
    : new Date();
  const parsedUpdatedAt = sub.updatedAt && !isNaN(new Date(sub.updatedAt).getTime())
    ? new Date(sub.updatedAt)
    : new Date();

  return {
    // Both camelCase and snake_case fields for total backwards compatibility
    catatan: sub.notes || '',
    catatan_tambahan: sub.notes || '',
    catatanTambahan: sub.notes || '',
    companyId: (sub.companyId || userCompanyId || 'nmsa').toLowerCase().trim(),
    companyName: sub.companyName || userCompanyName,
    company_id: (sub.companyId || userCompanyId || 'nmsa').toLowerCase().trim(),
    company_name: sub.companyName || userCompanyName,
    createdAt: parsedCreatedAt,
    created_at: parsedCreatedAt,
    createdBy: userId || 'pwsDJv3bKHQamy89PDaAeCoZQcU2',
    createdByEmail: userEmail || LOCKED_FIREBASE_AUTH_EMAIL,
    dibayarkanKepada: sub.dibayarkanKepada || '',
    dibayarkan_kepada: sub.dibayarkanKepada || '',
    dibayarkanDengan: sub.dibayarkanDengan || 'Tunai',
    dibayarkan_dengan: sub.dibayarkanDengan || 'Tunai',
    status: finalStatus,
    totalNominal: computedTotal,
    total_nominal: computedTotal,
    noInvoice: sub.kode || '',
    no_invoice: sub.kode || '',
    isi_invoice: firstItemName,
    isiInvoice: firstItemName,
    files: [],
    
    // Google Drive attachment support (with Firestore 1MB limit safety)
    googleDriveFileUrl: sanitizeUrlForFirestore(sub.googleDriveFileUrl, sub.googleDriveFileName || 'Lampiran'),
    googleDriveFileName: sub.googleDriveFileName || '',
    googleDriveFolderId: sub.googleDriveFolderId || null,
    driveArchived: sub.driveArchived === true ? true : null,
    googleDriveFiles: Array.isArray(sub.googleDriveFiles)
      ? sub.googleDriveFiles.map(f => ({
          ...f,
          url: sanitizeUrlForFirestore(f.url, f.name || 'Lampiran')
        }))
      : [],

    items: cleanItems,
    updatedAt: parsedUpdatedAt,
    updated_at: parsedUpdatedAt,
    
    // Double save native fields so pulling it back preserves signatures
    id: sub.id,
    
    // DP & Cicilan Bertahap synchronization
    dpAmount: typeof sub.dpAmount === 'number' ? sub.dpAmount : (sub.dpAmount && !isNaN(Number(sub.dpAmount)) ? Number(sub.dpAmount) : null),
    dp_amount: typeof sub.dpAmount === 'number' ? sub.dpAmount : (sub.dpAmount && !isNaN(Number(sub.dpAmount)) ? Number(sub.dpAmount) : null),
    cicilanNotes: sub.cicilanNotes || null,
    cicilan_notes: sub.cicilanNotes || null,
    riwayatCicilan: Array.isArray(sub.riwayatCicilan) ? sub.riwayatCicilan : null,
    riwayat_cicilan: Array.isArray(sub.riwayatCicilan) ? sub.riwayatCicilan : null,
    paymentPriority: sub.paymentPriority === 'next' ? 'next' : null,
    paymentPriorityAt: sub.paymentPriority === 'next' ? (sub.paymentPriorityAt || new Date().toISOString()) : null,
    rekeningTujuan: sub.rekeningTujuan || null,
    rekening_tujuan: sub.rekeningTujuan || null,
    noRekeningTujuan: sub.noRekeningTujuan || null,
    namaBankTujuan: sub.namaBankTujuan || null,
    atasNamaRekeningTujuan: sub.atasNamaRekeningTujuan || null,

    isInvoice: isInvoiceSubmission(sub),
    invoiceNumber: sub.invoiceNumber || '',
    invoiceDate: sub.invoiceDate || '',
    invoiceAmount: typeof sub.invoiceAmount === 'number' ? sub.invoiceAmount : null,
    sendToAgenda: typeof sub.sendToAgenda === 'boolean' ? sub.sendToAgenda : null,
    agendaItemId: sub.agendaItemId || null,
    taxBuktiPotongRequired: typeof sub.taxBuktiPotongRequired === 'boolean' ? sub.taxBuktiPotongRequired : null,
    taxReminderActivatedAt: sub.taxReminderActivatedAt || null,
    djpReported: typeof sub.djpReported === 'boolean' ? sub.djpReported : null,
    djpReportedAt: sub.djpReportedAt || null,
    djpReportedBy: sub.djpReportedBy || null,
    djpReportNote: sub.djpReportNote || null,
    specialAgendaReminder: sub.specialAgendaReminder === true ? true : (sub.specialAgendaReminder === false ? false : null),
    specialAgendaNote: sub.specialAgendaNote || null,
    specialAgendaDueDate: sub.specialAgendaDueDate || null,

    pph23Rate: typeof sub.pph23Rate === 'number' ? sub.pph23Rate : null,
    pph23Amount: typeof sub.pph23Amount === 'number' ? sub.pph23Amount : null,
    dppAmount: typeof sub.dppAmount === 'number' ? sub.dppAmount : null,
    bupotNumber: sub.bupotNumber || null,
    bupotStatus: sub.bupotStatus || null,
    bupotDate: sub.bupotDate || null,
    vendorNpwp: sub.vendorNpwp || null,
    bupotDriveUrl: sanitizeUrlForFirestore(sub.bupotDriveUrl, sub.bupotFileName || 'Bukti Potong PPh 23') || null,
    bupotFileName: sub.bupotFileName || null,

    buktiPembayaran: sub.buktiPembayaran ? {
      ...sub.buktiPembayaran,
      url: sanitizeUrlForFirestore(sub.buktiPembayaran.url, sub.buktiPembayaran.name || 'Bukti Pembayaran')
    } : null,

    isPettyCash: isPettyCashSubmission(sub),
    pettyCashCustodian: getPettyCashCustodian(sub),
    pettyCashFile: sub.pettyCashFile ? {
      ...sub.pettyCashFile,
      url: sanitizeUrlForFirestore(sub.pettyCashFile.url, sub.pettyCashFile.name || 'Laporan Petty Cash')
    } : null,
    
    // Accurate Online mapping persistence
    isAccurateMapped: sub.isAccurateMapped === true || !!sub.accurateMappingReportId || (Array.isArray(sub.accurateMappedTransactions) && sub.accurateMappedTransactions.length > 0),
    accurateMappedAt: sub.accurateMappedAt || '',
    accurateMappingReportId: sub.accurateMappingReportId || '',
    accurateMappedTransactions: Array.isArray(sub.accurateMappedTransactions) ? sub.accurateMappedTransactions : null,
    accurateTotalExpense: typeof sub.accurateTotalExpense === 'number' ? sub.accurateTotalExpense : null,
    accurateKasAccountCode: sub.accurateKasAccountCode || '',
    accurateKasAccountName: sub.accurateKasAccountName || '',
    accurateReportTitle: sub.accurateReportTitle || '',
    accuratePeriod: sub.accuratePeriod || '',
    accurateMappingPdfUrl: sub.accurateMappingPdfUrl ? sanitizeUrlForFirestore(sub.accurateMappingPdfUrl, sub.accurateMappingPdfName || 'Pemetaan Accurate Opsi 2.pdf') : '',
    accurateMappingPdfName: sub.accurateMappingPdfName || '',

    lokasi: sub.lokasi || 'Lt. 1',
    tanggal: sub.tanggal || '',
    jenisPengajuan: sub.jenisPengajuan || '',
    jenis_pengajuan: sub.jenisPengajuan || '',
    jenis: sub.jenisPengajuan || '',
    kode: shortKode,
    dibuatOleh: sub.dibuatOleh || '',
    disetujuiOleh: sub.disetujuiOleh || '',
    diverifikasiOleh: sub.diverifikasiOleh || '',
    diverifikasiJabatan: sub.diverifikasiJabatan || '',
    disetujuiOleh2: sub.disetujuiOleh2 || '',
    disetujuiJabatan2: sub.disetujuiJabatan2 || '',
    dibukukanOleh: sub.dibukukanOleh || '',
    dibukukanJabatan: sub.dibukukanJabatan || '',
    projectId: sub.projectId || null,
    projectName: sub.projectName || null,
    projectCode: sub.projectCode || null,
    projectRabItemId: sub.projectRabItemId || null,
    projectRabItemName: sub.projectRabItemName || null,
    projectAccountCode: sub.projectAccountCode || null,
    projectAccountName: sub.projectAccountName || null,
    loanId: sub.loanId || null,
    loanNumber: sub.loanNumber || null,
    recurringTemplateId: sub.recurringTemplateId || null,
    recurringMonth: sub.recurringMonth || null,
    showF2: typeof sub.showF2 === 'boolean' ? sub.showF2 : null,
    f2ApprovedBy: sub.f2ApprovedBy || null,
    f1Signers: Array.isArray(sub.f1Signers) ? sub.f1Signers : null,
    f2Signers: Array.isArray(sub.f2Signers) ? sub.f2Signers : null,
    signatureStyle: (sub.signatureStyle === 'table' || sub.signatureStyle === 'line') ? sub.signatureStyle : null,
    printConfig: sub.printConfig && typeof sub.printConfig === 'object' ? sub.printConfig : null,
    deletedPageIds: sub.deletedPageIds || []
  };
};

export const getUserProfileFromFirestore = async (uid: string): Promise<any> => {
  if (!isFirebaseConfigured() || !firestoreDb || isFirestoreQuotaExceeded() || isFirestoreInternalDegraded()) return null;
  try {
    const docRef = doc(firestoreDb, 'users', uid);
    const snap = await withTimeout(getDoc(docRef), 8000, 'Baca profil user');
    if (snap.exists()) {
      const data = snap.data();
      if (data?.companyId) {
        setActiveCompanyId(data.companyId);
      }
      const rawName = String(data?.fullName || '').trim();
      const sanitizedName = !rawName || rawName.toLowerCase().includes('yudiakungaming') || rawName.includes('@')
        ? 'Nur Wahyudi'
        : rawName;
      return { ...data, fullName: sanitizedName };
    }
  } catch (err) {
    markFirestoreInternalAssertion(err);
    console.warn('Silent read rejection - failed to fetch user profile:', err);
  }
  return null;
};

let activeCompanyId: string = 'nmsa';
export const getActiveCompanyId = () => activeCompanyId;
export const setActiveCompanyId = (id: string) => {
  activeCompanyId = id.toLowerCase().trim();
};

export const getCompanyProfileFromFirestore = async (companyId: string): Promise<any> => {
  const cleanId = companyId.toLowerCase().trim();
  setActiveCompanyId(cleanId);
  
  // Try fetching from Firestore
  if (isFirebaseConfigured() && firestoreDb && hasAuthenticatedFirebaseUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied() && !isFirestoreInternalDegraded()) {
    try {
      const docRef = doc(firestoreDb, 'companies', cleanId);
      const snap = await withTimeout(getDoc(docRef), 8000, 'Baca profil perusahaan');
      if (snap.exists()) {
        const data = snap.data();
        // Auto-load shared Google Drive settings from Firestore strictly for the locked Drive account
        if (Array.isArray(data.googleDrives) && data.googleDrives.length > 0) {
          console.log('🔄 Auto-loaded company-shared Google Drive settings from Firestore:', data.googleDrives.length, 'drives');
          const activeMaster = getMasterDriveEmail();
          const mergedDrives = mergeDrivesWithLocal(data.googleDrives).filter(
            (d: any) => (d?.email || '').trim().toLowerCase() === activeMaster
          );
          localStorage.setItem('NUSANTARA_CONNECTED_DRIVES', JSON.stringify(mergedDrives));
          const activeDrive = mergedDrives.find((d: any) => isDriveTokenValid(d) && (d.quotaLimit - d.quotaUsed > 10 * 1024 * 1024));
          const bestToken = activeDrive ? activeDrive.accessToken : (mergedDrives[0]?.accessToken || null);
          if (bestToken) {
            setGoogleDriveToken(bestToken);
          }
        }
        // Cache fetched company profile & logoUrl for PDF / document generators
        try {
          const cachedComp = { ...data, id: cleanId };
          localStorage.setItem('NUSANTARA_ACTIVE_COMPANY_PROFILE', JSON.stringify(cachedComp));
          localStorage.setItem('NUSANTARA_ACTIVE_COMPANY_LOGO_URL', data.logoUrl || '');
          const savedRaw = localStorage.getItem('NUSANTARA_SAVED_COMPANIES');
          const list: any[] = savedRaw ? JSON.parse(savedRaw) : [];
          if (Array.isArray(list)) {
            const idx = list.findIndex((c: any) => (c.id || c.code || '').toLowerCase().trim() === cleanId);
            if (idx >= 0) list[idx] = { ...list[idx], ...cachedComp };
            else list.push(cachedComp);
            localStorage.setItem('NUSANTARA_SAVED_COMPANIES', JSON.stringify(list));
          }
          if (
            Array.isArray(data.f1Signers) ||
            Array.isArray(data.f2Signers) ||
            Array.isArray(data.listSigners) ||
            typeof data.listShowSigners === 'boolean' ||
            data.listSignatureStyle ||
            data.signatureStyle ||
            data.f2ApprovedBy
          ) {
            hydrateCompanySignersFromServerSettings({
              companySignersByCompany: {
                [cleanId]: {
                  companyId: cleanId,
                  f1Signers: Array.isArray(data.f1Signers) ? data.f1Signers : undefined,
                  f2Signers: Array.isArray(data.f2Signers) ? data.f2Signers : undefined,
                  listSigners: Array.isArray(data.listSigners) ? data.listSigners : undefined,
                  listShowSigners: typeof data.listShowSigners === 'boolean' ? data.listShowSigners : undefined,
                  listSignatureStyle: data.listSignatureStyle,
                  signatureStyle: data.signatureStyle,
                  f2ApprovedBy: data.f2ApprovedBy,
                  creatorName: data.sigDibuat,
                  bookkeeperName: data.sigAccounting,
                  bookkeeperJabatan: data.sigAccountingJabatan,
                  verifierName: data.sigDiverifikasi,
                  verifierJabatan: data.sigDiverifikasiJabatan,
                  approverName: data.sigDisetujui,
                  approver2Name: data.sigDirektur,
                  approver2Jabatan: data.sigDirekturJabatan,
                  updatedAt: data.updatedAt,
                },
              },
            });
          }
        } catch {}
        return data;
      }
    } catch (err) {
      markFirestorePermissionDenied(err);
      markFirestoreInternalAssertion(err);
      console.warn('Silent read rejection - failed to fetch company profile from Firestore:', err);
    }
  }

  // Fallback to locally saved companies
  try {
    const localRaw = localStorage.getItem('NUSANTARA_SAVED_COMPANIES');
    if (localRaw) {
      const list = JSON.parse(localRaw);
      if (Array.isArray(list)) {
        const match = list.find((c: any) => (c.id || c.code || '').toLowerCase().trim() === cleanId);
        if (match) return match;
      }
    }
  } catch (e) {
    console.warn('Fallback local company read warning:', e);
  }

  return null;
};

export const loadAllCompaniesFromFirestore = async (): Promise<any[]> => {
  const result: any[] = [];
  
  if (isFirebaseConfigured() && firestoreDb && !isFirestoreQuotaExceeded() && !isFirestoreInternalDegraded()) {
    try {
      const colRef = collection(firestoreDb, 'companies');
      const snap = await withTimeout(getDocs(colRef), 8000, 'Baca daftar perusahaan');
      snap.forEach((doc) => {
        result.push(doc.data());
      });
    } catch (err) {
      markFirestoreInternalAssertion(err);
      console.warn('Silent read rejection - failed to fetch companies from Firestore:', err);
    }
  }

  // Merge with locally stored companies
  try {
    const localRaw = localStorage.getItem('NUSANTARA_SAVED_COMPANIES');
    if (localRaw) {
      const localList = JSON.parse(localRaw);
      if (Array.isArray(localList)) {
        localList.forEach((localComp: any) => {
          const lId = (localComp.id || localComp.code || '').toLowerCase().trim();
          if (!result.some(r => (r.id || r.code || '').toLowerCase().trim() === lId)) {
            result.push(localComp);
          }
        });
      }
    }
  } catch (e) {
    console.warn('Local companies merge warning:', e);
  }

  return result;
};

// Save or create a new company profile in Firestore with instant local backup
export const saveCompanyProfileToFirestore = async (company: Partial<CompanyProfile>): Promise<void> => {
  const rawCode = company.code || company.id || 'company';
  const cleanId = (company.id || rawCode).toLowerCase().trim().replace(/[^a-z0-9_-]/g, '');
  const cleanCode = rawCode.toUpperCase().trim();
  const companyName = (company.name || company.fullName || cleanCode).trim();
  
  const payload: any = {
    id: cleanId,
    code: cleanCode,
    name: companyName,
    fullName: company.fullName || companyName,
    displayName: company.displayName || companyName,
    defaultJenis: company.defaultJenis || 'Operasional Kantor',
    defaultKode: company.defaultKode || `BKK-${cleanCode}/V/2026/10001`,
    defaultLokasi: company.defaultLokasi || 'Lt. 1',
    no_invoice_prefix: company.no_invoice_prefix || `BKK-${cleanCode}`,
    sigDibuat: company.sigDibuat || 'Nur Wahyudi',
    sigDibuatJabatan: company.sigDibuatJabatan || 'Staff Operasional',
    sigAccounting: company.sigAccounting || 'Sri Ekowati',
    sigAccountingJabatan: company.sigAccountingJabatan || 'Manager Keuangan',
    sigDiverifikasi: company.sigDiverifikasi || 'Andi Muhammad Rifki',
    sigDiverifikasiJabatan: company.sigDiverifikasiJabatan || 'Direktur',
    sigDisetujui: company.sigDisetujui || 'Harijon',
    sigDisetujuiJabatan: company.sigDisetujuiJabatan || 'Direktur Keuangan',
    sigMengetahui: company.sigMengetahui || 'ABDUL AZIZ HALID',
    sigMengetahuiJabatan: company.sigMengetahuiJabatan || 'Direktur Operasional',
    sigDirektur: company.sigDirektur || 'H. Andi Nursyam Halid',
    sigDirekturJabatan: company.sigDirekturJabatan || 'Direktur Utama',
    sigDirKeuangan: company.sigDirKeuangan || 'Harijon',
    sigKeuangan: company.sigKeuangan || 'Sri Ekowati',
    ...(Array.isArray(company.f1Signers) ? { f1Signers: company.f1Signers } : {}),
    ...(Array.isArray(company.f2Signers) ? { f2Signers: company.f2Signers } : {}),
    ...(Array.isArray(company.listSigners) ? { listSigners: company.listSigners } : {}),
    ...(typeof company.listShowSigners === 'boolean' ? { listShowSigners: company.listShowSigners } : {}),
    ...(company.listSignatureStyle ? { listSignatureStyle: company.listSignatureStyle } : {}),
    ...(company.signatureStyle ? { signatureStyle: company.signatureStyle } : {}),
    ...(company.f2ApprovedBy ? { f2ApprovedBy: company.f2ApprovedBy } : {}),
    icon: company.icon || '🏢',
    logoUrl: company.logoUrl || '',
    isActive: company.isActive ?? true,
    updatedAt: new Date().toISOString(),
    createdAt: company.createdAt || new Date().toISOString()
  };

  // Always save to local storage immediately
  try {
    const localRaw = localStorage.getItem('NUSANTARA_SAVED_COMPANIES');
    let list: any[] = [];
    if (localRaw) {
      try { list = JSON.parse(localRaw); } catch (e) { list = []; }
    }
    const idx = list.findIndex((c: any) => (c.id || c.code || '').toLowerCase().trim() === cleanId);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...payload };
    } else {
      list.push(payload);
    }
    localStorage.setItem('NUSANTARA_SAVED_COMPANIES', JSON.stringify(list));
    localStorage.setItem('NUSANTARA_ACTIVE_COMPANY_PROFILE', JSON.stringify(payload));
    localStorage.setItem('NUSANTARA_ACTIVE_COMPANY_LOGO_URL', payload.logoUrl || '');
  } catch (e) {
    console.warn('Local storage company backup warning:', e);
  }

  setActiveCompanyId(cleanId);

  // Sync company profile & isolated signers to server unified-storage
  if (typeof fetch === 'function') {
    fetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companySettings: {
          companyProfiles: {
            [cleanId]: payload,
          },
        },
      }),
    }).catch(() => {});
  }

  // Also persist best-effort to Firestore companies/{cleanId}
  if (isFirebaseConfigured() && firestoreDb && hasAuthenticatedFirebaseUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied() && !isFirestoreInternalDegraded()) {
    try {
      await withTimeout(setDoc(doc(firestoreDb, 'companies', cleanId), cleanUndefined(payload), { merge: true }), 8000, 'Simpan profil perusahaan');
    } catch (err) {
      console.warn('Non-fatal saving company profile to Firestore:', err);
    }
  }
};

// Switch active user company and store locally
export const switchUserCompany = async (
  uid: string,
  companyId: string,
  companyName: string
): Promise<void> => {
  const cleanId = companyId.toLowerCase().trim();
  setActiveCompanyId(cleanId);
  localStorage.setItem('NUSANTARA_ACTIVE_COMPANY_ID', cleanId);
  localStorage.setItem('NUSANTARA_ACTIVE_COMPANY_NAME', companyName);
  console.log(`👤 User [${uid}] company switched to [${cleanId} - ${companyName}] (saved locally)`);
};

export const registerUserToFirebase = async (
  _email: string, 
  _password: string, 
  _fullName: string, 
  _role: string,
  _companyId: string = 'nmsa',
  _companyName: string = 'PT Nusantara Mineral Sukses Abadi',
  _logoUrl: string = ''
): Promise<User> => {
  throw new Error('Fitur pendaftaran akun dinonaktifkan. Aplikasi berstatus tertutup khusus akun terdaftar langsung oleh Administrator di Firebase Console.');
};

// Production configuration for NMSA original database (permanently locked)
export const NMSA_PROD_FIREBASE_CONFIG = PERMANENT_LOCKED_FIREBASE_CONFIG;

// Switch active database to NMSA permanently locked official project
export const switchToProductionDatabase = (): boolean => {
  try {
    localStorage.removeItem('NUSANTARA_CUSTOM_CONFIG_MANUAL');
    localStorage.removeItem('NUSANTARA_FIREBASE_CONFIG');
  } catch (_) {}
  return initializeFirebaseApp(PERMANENT_LOCKED_FIREBASE_CONFIG);
};

// Permanently locked: always resolves to official project pencatatan-voucher-perusahaan
export const switchToAppletDatabase = (): boolean => {
  return switchToProductionDatabase();
};

// Get current active Firebase project ID
export const getActiveFirebaseProjectId = (): string => {
  return PERMANENT_LOCKED_FIREBASE_CONFIG.projectId;
};

const createSafeFirestoreInstance = (app: FirebaseApp, dbId: string): Firestore => {
  try {
    // Use memoryLocalCache + experimentalAutoDetectLongPolling to prevent IndexedDB WatchChangeAggregator (ca9/b815)
    // assertion failures and proxy/iFrame WebChannel stalls; app already persists backups in localStorage & server JSON.
    return initializeFirestore(
      app,
      {
        localCache: memoryLocalCache(),
        experimentalAutoDetectLongPolling: true,
      },
      dbId
    );
  } catch {
    return getFirestore(app, dbId);
  }
};

// Initialize Firebase permanently locked to pencatatan-voucher-perusahaan
export const initializeFirebaseApp = (_customConfig?: any): boolean => {
  const config = getStoredFirebaseConfig();
  if (!config || !config.apiKey || !config.projectId) {
    return false;
  }

  try {
    const defaultApp = getApps().find(a => a.name === '[DEFAULT]');
    if (defaultApp) {
      if (defaultApp.options.projectId !== config.projectId) {
        try {
          deleteApp(defaultApp);
        } catch (_) {}
        firebaseApp = initializeApp(config);
      } else {
        firebaseApp = defaultApp;
      }
    } else {
      firebaseApp = initializeApp(config);
    }

    // Initialize Firebase Analytics safely in supported browser environments
    if (typeof window !== 'undefined' && !firebaseAnalytics && firebaseApp) {
      const appForAnalytics = firebaseApp;
      isAnalyticsSupported()
        .then((supported) => {
          if (supported && !firebaseAnalytics) {
            try {
              firebaseAnalytics = getAnalytics(appForAnalytics);
            } catch (_) {}
          }
        })
        .catch(() => {});
    }

    // Set firestore and auth instances
    const dbId = config.firestoreDatabaseId || (firebaseAppletConfig as any)?.firestoreDatabaseId || "(default)";
    firestoreDb = createSafeFirestoreInstance(firebaseApp, dbId);
    registerFirestoreInstance(firestoreDb);
    firebaseAuth = getAuth(firebaseApp);
    // Keep Firebase Auth persistence so F5 / <30min reopen works, while enforcing 30-minute inactivity timeout
    setPersistence(firebaseAuth, browserLocalPersistence).catch(() => {});
    
    // Register listener for auth states
    onAuthStateChanged(firebaseAuth, (user) => {
      if (isDrivePopupConnecting) return;
      currentUser = user;
      console.log('📡 Auth State Modified. User logged in:', user ? user.email : 'NONE');
      if (user) {
        resetFirestorePermissionDenied();
        if (!isFirestoreQuotaExceeded() && !isPortalSessionExpired()) {
          testConnection();
        }
      }
    });

    console.log('✅ Firebase initialized (PERMANENT LOCKED) with project:', config.projectId);
    
    // If quota is already exceeded, immediately disable network to prevent gRPC Write stream errors
    if (isFirestoreQuotaExceeded()) {
      isFirestoreNetworkDisabledByQuota = true;
      console.log('ℹ️ [Firestore Init] Kuota harian Firestore sedang dalam masa cooldown. Jaringan dinonaktifkan untuk mencegah gRPC Write stream errors.');
      disableNetwork(firestoreDb).catch(() => {});
    }
    return true;
  } catch (e) {
    console.error('❌ Failed to initialize Firebase:', e);
    firebaseApp = null;
    firestoreDb = null;
    firebaseAuth = null;
    return false;
  }
};

// Asynchronously validate connection (at most once per session to conserve daily read quota)
let hasTestedFirestoreConnection = false;
async function testConnection() {
  if (hasTestedFirestoreConnection) return;
  if (!firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) return;
  hasTestedFirestoreConnection = true;
  try {
    await withTimeout(getDocFromServer(doc(firestoreDb, 'test', 'connection')), 6000, 'Tes koneksi Firestore');
    recordFirestoreReads(1);
    console.log('📡 Firestore database connection status: ACTIVE');
  } catch (error: any) {
    markFirestoreInternalAssertion(error);
    if (isFirestorePermissionError(error)) {
      return;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn("Please check your Firebase configuration or network status.");
    }
  }
}

// Registered Firestore instances across the application
const registeredFirestoreInstances = new Set<Firestore>();
let isFirestoreNetworkDisabledByQuota = false;

export const registerFirestoreInstance = (dbInstance: Firestore | null) => {
  if (dbInstance) {
    registeredFirestoreInstances.add(dbInstance);
    if (isFirestoreQuotaExceeded()) {
      isFirestoreNetworkDisabledByQuota = true;
      disableNetwork(dbInstance).catch(() => {});
    }
  }
};

// Circuit breaker for Firebase SDK internal state assertion errors (e.g. b815 / ca9)
let lastInternalAssertionTime = 0;
let lastInternalAssertionLogTime = 0;
const INTERNAL_ASSERTION_COOLDOWN_MS = 60 * 1000;

export const isFirestoreInternalAssertionError = (err?: any): boolean => {
  const errStr = String(err?.message || err?.code || err || '');
  return (
    errStr.includes('INTERNAL ASSERTION FAILED') ||
    errStr.includes('ID: b815') ||
    errStr.includes('ID: ca9') ||
    errStr.includes('Unexpected state')
  );
};

export const isFirestoreInternalDegraded = (): boolean => {
  return lastInternalAssertionTime > 0 && (Date.now() - lastInternalAssertionTime < INTERNAL_ASSERTION_COOLDOWN_MS);
};

export const markFirestoreInternalAssertion = (err?: any) => {
  if (isFirestoreInternalAssertionError(err)) {
    const now = Date.now();
    const wasDegraded = isFirestoreInternalDegraded();
    lastInternalAssertionTime = now;
    if (!wasDegraded && now - lastInternalAssertionLogTime > 15000) {
      lastInternalAssertionLogTime = now;
      console.warn('⚠️ [Firestore SDK Guard] Mendeteksi reset stream Watch internal Firebase SDK (ca9/b815). Menggunakan cadangan lokal/server sementara tanpa membebani kuota.');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('firestore-internal-error'));
      }
    }
  }
};

export const resetFirestoreInternalAssertionCooldown = () => {
  lastInternalAssertionTime = 0;
};

// Global interceptor for unhandled console.error / unhandledrejection from @firebase/firestore
if (typeof window !== 'undefined') {
  const originalConsoleError = console.error;
  console.error = function (...args: any[]) {
    const fullMsg = args
      .map(a => (typeof a === 'object' && a !== null ? (a.message || a.code || JSON.stringify(a)) : String(a)))
      .join(' ');

    if (
      fullMsg.includes('RESOURCE_EXHAUSTED') ||
      fullMsg.includes('Quota exceeded') ||
      fullMsg.includes('quota exceeded') ||
      (fullMsg.includes('Code: 8') && fullMsg.includes('Firestore'))
    ) {
      markFirestoreQuotaExceeded(fullMsg);
      console.warn('⚠️ [Firestore Quota Guard] GrpcConnection stream quota error intercepted. Mengalihkan ke mode lokal & menutup stream jaringan.');
      return;
    }
    if (
      (fullMsg.includes('PERMISSION_DENIED') || fullMsg.includes('Missing or insufficient permissions') || fullMsg.includes('Code: 7')) &&
      (fullMsg.includes('Firestore') || fullMsg.includes('@firebase/firestore') || fullMsg.includes('GrpcConnection'))
    ) {
      markFirestorePermissionDenied(fullMsg);
      return;
    }
    if (isFirestoreInternalAssertionError(fullMsg)) {
      const alreadyDegraded = isFirestoreInternalDegraded();
      markFirestoreInternalAssertion(fullMsg);
      if (alreadyDegraded) {
        return; // Suppress endless SDK assertion flood in console
      }
      return;
    }
    originalConsoleError.apply(console, args);
  };

  window.addEventListener('unhandledrejection', (event) => {
    const msg = String(event?.reason?.message || event?.reason || '');
    if (isFirestoreInternalAssertionError(msg)) {
      markFirestoreInternalAssertion(msg);
      event.preventDefault();
    }
  });

  window.addEventListener('error', (event) => {
    const msg = String(event?.message || event?.error?.message || '');
    if (isFirestoreInternalAssertionError(msg)) {
      markFirestoreInternalAssertion(msg);
      event.preventDefault();
    }
  });
}

// Helper to check configuration readiness
export const isFirebaseConfigured = (): boolean => {
  if (!firestoreDb) {
    return initializeFirebaseApp();
  }
  return true;
};

// Circuit breaker when Firestore daily free quota (Spark Plan) is exhausted
let lastQuotaExceededTime = 0;
const QUOTA_COOLDOWN_MS = 60 * 1000; // 60 seconds cooldown so transient quota errors recover automatically without locking out writes

export const isFirestoreQuotaExceeded = (): boolean => {
  if (lastQuotaExceededTime === 0) {
    try {
      const stored = localStorage.getItem('nmsa_fs_quota_exceeded') || sessionStorage.getItem('nmsa_fs_quota_exceeded');
      if (stored) {
        const ts = parseInt(stored, 10);
        if (Date.now() - ts < QUOTA_COOLDOWN_MS) {
          lastQuotaExceededTime = ts;
          return true;
        }
      }
    } catch (_) {}
    return false;
  }
  return Date.now() - lastQuotaExceededTime < QUOTA_COOLDOWN_MS;
};

export const markFirestoreQuotaExceeded = (err?: any) => {
  const errStr = String(err?.message || err?.code || err || '');
  const isQuota = 
    err?.code === 'resource-exhausted' ||
    err?.code === 8 ||
    errStr.includes('RESOURCE_EXHAUSTED') ||
    errStr.includes('Quota exceeded') ||
    errStr.includes('quota exceeded') ||
    errStr.includes('resource-exhausted') ||
    errStr.includes('Code: 8');

  if (isQuota) {
    const wasAlreadyExceeded = isFirestoreQuotaExceeded();
    lastQuotaExceededTime = Date.now();
    isFirestoreNetworkDisabledByQuota = true;
    try {
      localStorage.setItem('nmsa_fs_quota_exceeded', String(lastQuotaExceededTime));
      sessionStorage.setItem('nmsa_fs_quota_exceeded', String(lastQuotaExceededTime));
      window.dispatchEvent(new CustomEvent('firestore-quota-exceeded'));
    } catch (_) {}

    if (!wasAlreadyExceeded) {
      console.warn('⚠️ [Firestore Quota Guard] Kuota harian gratis Firebase (Spark Plan) telah tercapai (RESOURCE_EXHAUSTED). Mengalihkan operasi tulis ke penyimpanan lokal dan backend server sementara.');
    }

    // CRITICAL: Shut down the GrpcConnection RPC 'Write' stream immediately on ALL instances ONLY when quota is exceeded
    for (const inst of registeredFirestoreInstances) {
      disableNetwork(inst).catch(() => {});
    }
    if (firestoreDb) {
      disableNetwork(firestoreDb).catch(() => {});
    }
  }
};

export const resetFirestoreQuotaCooldown = async () => {
  lastQuotaExceededTime = 0;
  resetFirestoreInternalAssertionCooldown();
  try {
    localStorage.removeItem('nmsa_fs_quota_exceeded');
    sessionStorage.removeItem('nmsa_fs_quota_exceeded');
    window.dispatchEvent(new CustomEvent('firestore-quota-reset'));
  } catch (_) {}
  if (!isFirestoreNetworkDisabledByQuota) {
    return;
  }
  isFirestoreNetworkDisabledByQuota = false;
  for (const inst of registeredFirestoreInstances) {
    try {
      await withTimeout(enableNetwork(inst), 4000, 'Aktifkan kembali jaringan Firestore');
    } catch (_) {}
  }
  if (firestoreDb) {
    try {
      await withTimeout(enableNetwork(firestoreDb), 4000, 'Aktifkan kembali jaringan Firestore');
    } catch (_) {}
  }
};

// Guard auth & permission-denied state across Firestore operations
let lastPermissionDeniedTime = 0;
const PERMISSION_DENIED_COOLDOWN_MS = 60 * 1000;

export const hasAuthenticatedFirebaseUser = (): boolean => {
  return Boolean(firebaseAuth?.currentUser || currentUser);
};

export const getFirebaseAuthIdToken = async (): Promise<string | null> => {
  try {
    const user = firebaseAuth?.currentUser || currentUser;
    if (!user) return null;
    return await user.getIdToken();
  } catch {
    return null;
  }
};

export const isFirestorePermissionError = (err?: any): boolean => {
  const errStr = String(err?.message || err?.code || err || '');
  return (
    err?.code === 'permission-denied' ||
    err?.code === 7 ||
    errStr.includes('PERMISSION_DENIED') ||
    errStr.includes('permission-denied') ||
    errStr.includes('insufficient permissions')
  );
};

export const isFirestorePermissionDenied = (): boolean => {
  return lastPermissionDeniedTime > 0 && (Date.now() - lastPermissionDeniedTime < PERMISSION_DENIED_COOLDOWN_MS);
};

export const markFirestorePermissionDenied = (err?: any) => {
  if (isFirestorePermissionError(err)) {
    const wasDenied = isFirestorePermissionDenied();
    lastPermissionDeniedTime = Date.now();
    if (!wasDenied) {
      console.warn('⚠️ [Firestore Rules Guard] Penulisan/pembacaan Firestore diblokir oleh Security Rules (PERMISSION_DENIED). Pastikan user sudah login dan Firestore Rules telah dipublikasikan di Firebase Console.');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('firestore-permission-denied'));
      }
    }
  }
};

export const resetFirestorePermissionDenied = () => {
  lastPermissionDeniedTime = 0;
};

// ═════════════════════════════════════════════════════════════════════
// 📊 REAL-TIME FIREBASE FIRESTORE QUOTA USAGE & MONITORING (SPARK TIER)
// ═════════════════════════════════════════════════════════════════════
export interface FirestoreQuotaMetrics {
  date: string;
  reads: number;
  writes: number;
  deletes: number;
  sessionReads: number;
  sessionWrites: number;
  sessionDeletes: number;
  maxDailyReads: number;   // 50,000 document reads/hari (Spark Plan Gratis)
  maxDailyWrites: number;  // 20,000 document writes/hari (Spark Plan Gratis)
  maxDailyDeletes: number; // 20,000 document deletes/hari (Spark Plan Gratis)
  maxStorageBytes: number; // 1 GiB free storage
  isQuotaExceeded: boolean;
  pendingQueueCount: number;
  lastSyncTime: string | null;
  connectedProjectId: string;
  activeDatabaseId: string;
}

let sessionReads = 0;
let sessionWrites = 0;
let sessionDeletes = 0;
let lastSyncTimestamp: string | null = null;

const getTodayDateString = (): string => {
  return new Date().toISOString().split('T')[0];
};

export const getFirestoreQuotaMetrics = (): FirestoreQuotaMetrics => {
  const today = getTodayDateString();
  let storedMetrics = { date: today, reads: 0, writes: 0, deletes: 0 };
  try {
    const raw = localStorage.getItem('nmsa_fs_quota_metrics');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today) {
        storedMetrics = {
          date: today,
          reads: Number(parsed.reads) || 0,
          writes: Number(parsed.writes) || 0,
          deletes: Number(parsed.deletes) || 0
        };
      }
    }
  } catch (_) {}

  return {
    date: today,
    reads: storedMetrics.reads,
    writes: storedMetrics.writes,
    deletes: storedMetrics.deletes,
    sessionReads,
    sessionWrites,
    sessionDeletes,
    maxDailyReads: 50000,
    maxDailyWrites: 20000,
    maxDailyDeletes: 20000,
    maxStorageBytes: 1073741824,
    isQuotaExceeded: isFirestoreQuotaExceeded(),
    pendingQueueCount: firestoreWriteQueue.length,
    lastSyncTime: lastSyncTimestamp || localStorage.getItem('nmsa_fs_last_sync') || null,
    connectedProjectId: getActiveFirebaseProjectId(),
    activeDatabaseId: "(default)"
  };
};

const notifyQuotaUpdate = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('firestore-quota-updated', { detail: getFirestoreQuotaMetrics() }));
  }
};

export const recordFirestoreReads = (count: number = 1) => {
  if (count <= 0) return;
  sessionReads += count;
  const today = getTodayDateString();
  try {
    let current = { date: today, reads: 0, writes: 0, deletes: 0 };
    const raw = localStorage.getItem('nmsa_fs_quota_metrics');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today) current = parsed;
    }
    current.reads += count;
    current.date = today;
    localStorage.setItem('nmsa_fs_quota_metrics', JSON.stringify(current));
  } catch (_) {}
  notifyQuotaUpdate();
};

export const recordFirestoreWrites = (count: number = 1) => {
  if (count <= 0) return;
  sessionWrites += count;
  const today = getTodayDateString();
  try {
    let current = { date: today, reads: 0, writes: 0, deletes: 0 };
    const raw = localStorage.getItem('nmsa_fs_quota_metrics');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today) current = parsed;
    }
    current.writes += count;
    current.date = today;
    localStorage.setItem('nmsa_fs_quota_metrics', JSON.stringify(current));
    lastSyncTimestamp = new Date().toISOString();
    localStorage.setItem('nmsa_fs_last_sync', lastSyncTimestamp);
  } catch (_) {}
  notifyQuotaUpdate();
};

export const recordFirestoreDeletes = (count: number = 1) => {
  if (count <= 0) return;
  sessionDeletes += count;
  const today = getTodayDateString();
  try {
    let current = { date: today, reads: 0, writes: 0, deletes: 0 };
    const raw = localStorage.getItem('nmsa_fs_quota_metrics');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today) current = parsed;
    }
    current.deletes += count;
    current.date = today;
    localStorage.setItem('nmsa_fs_quota_metrics', JSON.stringify(current));
    lastSyncTimestamp = new Date().toISOString();
    localStorage.setItem('nmsa_fs_last_sync', lastSyncTimestamp);
  } catch (_) {}
  notifyQuotaUpdate();
};

export const resetFirestoreSessionCounters = () => {
  sessionReads = 0;
  sessionWrites = 0;
  sessionDeletes = 0;
  notifyQuotaUpdate();
};

// Custom Firestore standard error reporter
function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errStr = error instanceof Error ? error.message : String(error);
  const isQuota = (error as any)?.code === 'resource-exhausted' || errStr.includes('RESOURCE_EXHAUSTED') || errStr.includes('Quota exceeded');
  if (isQuota) {
    markFirestoreQuotaExceeded(error);
  }

  const errInfo: FirestoreErrorInfo = {
    error: errStr,
    authInfo: {
      userId: currentUser?.uid || 'ANONYMOUS_CLIENT_DASHBOARD',
      email: currentUser?.email || null,
      emailVerified: currentUser?.emailVerified || null,
      isAnonymous: currentUser?.isAnonymous || true,
      tenantId: currentUser?.tenantId || null,
      providerInfo: currentUser?.providerData || []
    },
    operationType,
    path
  };
  console.warn('Firestore Notice: ', JSON.stringify(errInfo));
  if (!isQuota) {
    throw new Error(JSON.stringify(errInfo));
  }
}

// ═════════ PORTAL LOGIN SESSION TIMEOUT (30 MENIT) ═════════
export const PORTAL_SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 menit
const PORTAL_LAST_ACTIVITY_KEY = 'NUSANTARA_LAST_ACTIVITY_AT';
const PORTAL_SESSION_EXPIRED_NOTICE_KEY = 'NUSANTARA_SESSION_EXPIRED_NOTICE';

export const recordPortalActivity = (clearExpiredNotice = false): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PORTAL_LAST_ACTIVITY_KEY, String(Date.now()));
    if (clearExpiredNotice) {
      sessionStorage.removeItem(PORTAL_SESSION_EXPIRED_NOTICE_KEY);
    }
  } catch (_) {}
};

export const clearPortalActivity = (): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PORTAL_LAST_ACTIVITY_KEY);
    localStorage.removeItem('NUSANTARA_ACTIVE_TAB_HEARTBEAT');
    sessionStorage.removeItem('NUSANTARA_SESSION_ACTIVE');
  } catch (_) {}
};

export const setPortalSessionExpiredNotice = (message: string): void => {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(PORTAL_SESSION_EXPIRED_NOTICE_KEY, message);
  } catch (_) {}
};

export const consumePortalSessionExpiredNotice = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    const msg = sessionStorage.getItem(PORTAL_SESSION_EXPIRED_NOTICE_KEY);
    if (msg) {
      sessionStorage.removeItem(PORTAL_SESSION_EXPIRED_NOTICE_KEY);
    }
    return msg;
  } catch (_) {
    return null;
  }
};

export const isPortalSessionExpired = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const rawLast = localStorage.getItem(PORTAL_LAST_ACTIVITY_KEY);
    if (!rawLast) {
      // If user has never recorded activity under the 30-min policy, require fresh login
      return true;
    }
    const lastTs = Number(rawLast);
    if (!Number.isFinite(lastTs) || lastTs <= 0) {
      return true;
    }
    return Date.now() - lastTs > PORTAL_SESSION_TIMEOUT_MS;
  } catch (_) {
    return false;
  }
};

// Firebase Auth API Wrappers
export const loginToFirebase = async (email: string, password: string): Promise<User> => {
  if (!firebaseAuth) {
    throw new Error('Firebase Auth is not initialized. Please configure credentials first.');
  }
  const cleanEmail = (email || LOCKED_FIREBASE_AUTH_EMAIL).trim();
  if (!cleanEmail) {
    throw new Error('Alamat E-Mail wajib diisi.');
  }
  try {
    await setPersistence(firebaseAuth, browserLocalPersistence).catch(() => {});
    // Record fresh session timestamp BEFORE signInWithEmailAndPassword fires onAuthStateChanged
    recordPortalActivity(true);
    const creds = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
    currentUser = creds.user;
    recordPortalActivity(true);
    return creds.user;
  } catch (error) {
    clearPortalActivity();
    console.error('Authentication Failed:', error);
    throw error;
  }
};

export const loginWithGoogle = async (): Promise<User> => {
  throw new Error('Login Akun Google dinonaktifkan. Aplikasi berstatus tertutup khusus akun terdaftar di Firebase Console.');
};

export const isNonDeliverableAuthEmail = (email: string): boolean => {
  const lower = (email || '').trim().toLowerCase();
  if (!lower.includes('@')) return false;
  const domain = lower.split('@')[1] || '';
  return domain === 'nmsa.com' || domain === 'example.com' || domain === 'test.com' || domain === 'localhost';
};

export const resetPasswordViaEmail = async (email: string): Promise<void> => {
  if (!firebaseAuth) {
    throw new Error('Firebase Auth belum dikonfigurasi.');
  }
  const cleanEmail = (email || '').trim();
  if (!cleanEmail) {
    throw new Error('Silakan masukkan alamat e-mail terlebih dahulu.');
  }
  if (isNonDeliverableAuthEmail(cleanEmail)) {
    throw new Error(
      `Alamat "${cleanEmail}" adalah email internal tanpa kotak masuk (inbox), sehingga email reset tidak dapat terkirim. Gunakan alamat Gmail aktif yang terdaftar atau reset langsung melalui Firebase Auth Console.`
    );
  }
  await sendPasswordResetEmail(firebaseAuth, cleanEmail);
};

export const changeCurrentUserPassword = async (
  currentPassword: string,
  newPassword: string
): Promise<void> => {
  if (!firebaseAuth || !firebaseAuth.currentUser) {
    throw new Error('Tidak ada sesi akun yang sedang aktif. Silakan login ulang terlebih dahulu.');
  }
  const user = firebaseAuth.currentUser;
  if (!user.email) {
    throw new Error('Akun saat ini tidak memiliki alamat email login.');
  }
  if (!currentPassword.trim()) {
    throw new Error('Kata sandi saat ini wajib diisi.');
  }
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Kata sandi baru minimal 6 karakter.');
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
};

export const ensureUserProfile = async (
  user: User,
  defaults: { companyId?: string; companyName?: string } = {}
): Promise<void> => {
  if (!user) return;
  const companyId = (defaults.companyId || 'nmsa').toLowerCase().trim();
  const companyName = defaults.companyName || 'PT Nusantara Mineral Sukses Abadi';
  setActiveCompanyId(companyId);

  try {
    const cleanName = user.displayName && !user.displayName.toLowerCase().includes('yudiakungaming') && !user.displayName.includes('@')
      ? user.displayName
      : 'Nur Wahyudi';
    const cachedProfile = {
      uid: user.uid,
      email: user.email,
      fullName: cleanName,
      role: 'Divisi Keuangan',
      companyId: companyId,
      companyName: companyName,
      createdAt: new Date().toISOString()
    };
    localStorage.setItem(`user_profile_${user.uid}`, JSON.stringify(cachedProfile));
  } catch (err) {
    console.warn('Failed to cache user profile locally:', err);
  }
};

export const logoutFromFirebase = async (): Promise<void> => {
  clearPortalActivity();
  if (!firebaseAuth) return;
  await signOut(firebaseAuth);
  currentUser = null;
};

let isDrivePopupConnecting = false;

export const getFirebaseUser = (): User | null => {
  return currentUser;
};

export const registerAuthChangeListener = (callback: (user: User | null) => void): (() => void) => {
  if (!firebaseAuth) {
    return () => {};
  }
  return onAuthStateChanged(firebaseAuth, (user) => {
    if (isDrivePopupConnecting) {
      console.log('🛡️ Menahan perubahan user portal saat menghubungkan token Google Drive.');
      return;
    }
    currentUser = user;
    callback(user);
  });
};

// ═════════ GOOGLE DRIVE / OAUTH PERSISTENCE UTILITIES ═════════
export interface ConnectedDrive {
  email: string;
  accessToken: string;
  displayName: string;
  photoURL?: string;
  quotaUsed: number;   // Bytes
  quotaLimit: number;  // Bytes
  lastChecked: string; // ISO String
  isExpired?: boolean;
  issuedAt?: number;   // Epoch timestamp of token issue
  expiresAt?: number;  // Epoch timestamp of token expiration
}

// Google OAuth token standard lifetime is 3600 seconds (60 mins).
// We set token lifespan to 55 minutes to allow a safe 5-minute buffer,
// and proactively trigger auto-refresh every 50 minutes (1x per 50 menit).
export const TOKEN_LIFESPAN_MS = 55 * 60 * 1000;
export const DRIVE_AUTO_REFRESH_INTERVAL_MS = 50 * 60 * 1000;

const DRIVE_LAST_AUTO_REFRESH_KEY = 'NUSANTARA_DRIVE_LAST_AUTO_REFRESH_AT';
const DRIVE_LAST_REFRESH_METHOD_KEY = 'NUSANTARA_DRIVE_LAST_REFRESH_METHOD';
const DRIVE_LAST_REFRESH_OUTCOME_KEY = 'NUSANTARA_DRIVE_LAST_REFRESH_OUTCOME';

export interface DriveAutoRefreshStatus {
  intervalMinutes: number;
  lastRefreshAt: number;
  nextRefreshAt: number;
  method: string;
  lastOutcome: string;
}

let serviceAccountDriveTokenCache: { accessToken: string; expiresAt: number; clientEmail: string } | null = null;

/**
 * Checks whether a Google Drive token is still valid within its official time window.
 * This guarantees a token is NEVER falsely marked as expired immediately after connection.
 */
export const isDriveTokenValid = (drive: ConnectedDrive | null | undefined): boolean => {
  if (!drive || !drive.accessToken) return false;
  const now = Date.now();
  if (drive.expiresAt && typeof drive.expiresAt === 'number') {
    return now < drive.expiresAt;
  }
  if (drive.issuedAt && typeof drive.issuedAt === 'number') {
    return (now - drive.issuedAt) < TOKEN_LIFESPAN_MS;
  }
  if (drive.lastChecked) {
    const lastCheckedMs = new Date(drive.lastChecked).getTime();
    if (!isNaN(lastCheckedMs)) {
      return (now - lastCheckedMs) < TOKEN_LIFESPAN_MS && !drive.isExpired;
    }
  }
  return !drive.isExpired;
};

/**
 * Computes remaining minutes of validity for a given connected drive token.
 */
export const getDriveRemainingMinutes = (drive: ConnectedDrive): number => {
  const now = Date.now();
  if (drive.expiresAt && typeof drive.expiresAt === 'number') {
    return Math.max(0, Math.round((drive.expiresAt - now) / 60000));
  }
  if (drive.issuedAt && typeof drive.issuedAt === 'number') {
    const remaining = TOKEN_LIFESPAN_MS - (now - drive.issuedAt);
    return Math.max(0, Math.round(remaining / 60000));
  }
  if (drive.lastChecked) {
    const lastCheckedMs = new Date(drive.lastChecked).getTime();
    if (!isNaN(lastCheckedMs)) {
      const remaining = TOKEN_LIFESPAN_MS - (now - lastCheckedMs);
      return Math.max(0, Math.round(remaining / 60000));
    }
  }
  return drive.isExpired ? 0 : 55;
};

/**
 * Merges remote Firestore drives with local drives, ensuring fresh valid local tokens
 * are NEVER overwritten by stale or expired records stored in the cloud.
 */
export const mergeDrivesWithLocal = (remoteDrives: ConnectedDrive[]): ConnectedDrive[] => {
  const activeMaster = getMasterDriveEmail();
  let localDrives: ConnectedDrive[] = [];
  try {
    const raw = localStorage.getItem('NUSANTARA_CONNECTED_DRIVES');
    if (raw) localDrives = JSON.parse(raw);
  } catch (e) {}

  const cleanRemote = (Array.isArray(remoteDrives) ? remoteDrives : []).filter(
    d => d && d.email && d.email.trim().toLowerCase() === activeMaster
  );
  const cleanLocal = (Array.isArray(localDrives) ? localDrives : []).filter(
    d => d && d.email && d.email.trim().toLowerCase() === activeMaster
  );

  if (cleanRemote.length === 0) return cleanLocal;
  if (cleanLocal.length === 0) return cleanRemote;

  const result: ConnectedDrive[] = [...cleanRemote];

  for (const local of cleanLocal) {
    const idx = result.findIndex(r => r.email.toLowerCase() === local.email.toLowerCase());
    if (idx === -1) {
      result.push(local);
    } else {
      const remote = result[idx];
      const localIssued = local.issuedAt || 0;
      const remoteIssued = remote.issuedAt || 0;
      const localValid = isDriveTokenValid(local);
      const remoteValid = isDriveTokenValid(remote);

      // Preserve local if local is valid and remote expired, OR local issuedAt is more recent
      if ((localValid && !remoteValid) || (localIssued >= remoteIssued && local.accessToken)) {
        result[idx] = {
          ...remote,
          ...local,
          isExpired: !localValid ? remote.isExpired : false
        };
      }
    }
  }

  return result;
};

let googleDriveTokenMemory: string | null = null;

export const setGoogleDriveToken = (token: string | null) => {
  googleDriveTokenMemory = token;
  if (token) {
    localStorage.setItem('NUSANTARA_GOOGLE_DRIVE_TOKEN', token);
  } else {
    localStorage.removeItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
  }
};

// 🔒 KONFIGURASI AKUN RESMI DEFAULT & TERKUNCI (PT Nusantara Mineral Sukses Abadi)
// Akun default Google Drive adalah akuncoding211@gmail.com, hanya dapat diganti secara eksplisit melalui Pengaturan Akun Drive.
export const CUSTOM_LOCKED_DRIVE_EMAIL_KEY = 'NUSANTARA_CUSTOM_LOCKED_DRIVE_EMAIL';

export const PERMANENT_LOCKED_ACCOUNTS = Object.freeze({
  firebaseAuthEmail: 'yudiakungaming@gmail.com',
  googleDriveEmail: 'akuncoding211@gmail.com',
  vercelEmail: 'perusahaannmsa@gmail.com'
});

export const LOCKED_FIREBASE_AUTH_EMAIL = PERMANENT_LOCKED_ACCOUNTS.firebaseAuthEmail;
export const PRIMARY_MASTER_DRIVE_EMAIL = PERMANENT_LOCKED_ACCOUNTS.googleDriveEmail;
export const LOCKED_MASTER_DRIVE_EMAIL = PERMANENT_LOCKED_ACCOUNTS.googleDriveEmail;
export const LOCKED_VERCEL_EMAIL = PERMANENT_LOCKED_ACCOUNTS.vercelEmail;

export const DEFAULT_AUTHORIZED_DRIVE_EMAILS: string[] = [
  'akuncoding211@gmail.com'
];

export const isBlockedLegacyDriveEmail = (_email?: string | null): boolean => {
  return false;
};

export const isAuthorizedPortalFirebaseEmail = (email?: string | null): boolean => {
  if (!email) return false;
  return email.trim().toLowerCase() === LOCKED_FIREBASE_AUTH_EMAIL;
};

export const maskLockedAccountLabel = (
  email?: string | null,
  fallbackLabel = 'Belum Terhubung'
): string => {
  if (!email || !email.trim()) return fallbackLabel;
  return email.trim();
};

// Isolated secondary FirebaseApp + Auth solely for Google Drive OAuth token acquisition,
// guaranteeing that Drive OAuth popups NEVER overwrite or sign out the primary Firebase Auth user.
let driveOAuthApp: FirebaseApp | null = null;
let driveOAuthAuth: Auth | null = null;

export const getIsolatedDriveAuth = (): Auth => {
  const config = getStoredFirebaseConfig() || PERMANENT_LOCKED_FIREBASE_CONFIG;
  if (!driveOAuthApp || driveOAuthApp.options.projectId !== config.projectId) {
    const existing = getApps().find((a) => a.name === 'NMSA_DRIVE_OAUTH');
    driveOAuthApp = existing || initializeApp(config, 'NMSA_DRIVE_OAUTH');
    driveOAuthAuth = null;
  }
  if (!driveOAuthAuth) {
    driveOAuthAuth = getAuth(driveOAuthApp);
    setPersistence(driveOAuthAuth, inMemoryPersistence).catch(() => {});
  }
  return driveOAuthAuth;
};

export const getMasterDriveEmail = (): string => {
  if (typeof window !== 'undefined') {
    try {
      const custom = (localStorage.getItem(CUSTOM_LOCKED_DRIVE_EMAIL_KEY) || '').trim().toLowerCase();
      if (custom && custom.includes('@') && custom.includes('.')) {
        return custom;
      }
    } catch (_) {}
  }
  return LOCKED_MASTER_DRIVE_EMAIL;
};

// Enforce permanent lock of Google Drive (defaulting to akuncoding211@gmail.com unless explicitly changed) on boot
if (typeof window !== 'undefined') {
  try {
    const activeMaster = getMasterDriveEmail();
    localStorage.setItem('NUSANTARA_MASTER_DRIVE_EMAIL', activeMaster);
    localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', activeMaster);
    localStorage.setItem('g_user_email', activeMaster);
    localStorage.setItem('NUSANTARA_AUTHORIZED_DRIVES', JSON.stringify([activeMaster]));
    localStorage.setItem('NUSANTARA_DRIVE_FLEXIBLE_MODE', 'false');
    localStorage.setItem('NMSA_DEFAULT_DUAL_ACCOUNTS_V2', 'true');

    // Strip any non-locked Google Drive records persisted in localStorage
    const rawDrives = localStorage.getItem('NUSANTARA_CONNECTED_DRIVES');
    if (rawDrives) {
      try {
        const parsedDrives = JSON.parse(rawDrives);
        if (Array.isArray(parsedDrives)) {
          const onlyLocked = parsedDrives
            .filter((d: any) => (d?.email || '').trim().toLowerCase() === activeMaster)
            .map((d: any) => ({ ...d, email: activeMaster }));
          if (onlyLocked.length !== parsedDrives.length) {
            localStorage.setItem('NUSANTARA_CONNECTED_DRIVES', JSON.stringify(onlyLocked));
          }
        }
      } catch {}
    }
  } catch (e) {}
}

/**
 * Explicitly switches the permanently locked Google Drive account (ONLY triggered by user from Settings).
 * Never resets when switching companies.
 */
export const changeLockedDriveAccount = async (newEmail: string): Promise<string> => {
  const clean = (newEmail || '').trim().toLowerCase();
  if (!clean || !clean.includes('@') || !clean.includes('.')) {
    throw new Error('Masukkan alamat email Google yang valid (contoh: akunbaru@gmail.com).');
  }
  const previous = getMasterDriveEmail();
  if (typeof window !== 'undefined') {
    if (clean === LOCKED_MASTER_DRIVE_EMAIL) {
      localStorage.removeItem(CUSTOM_LOCKED_DRIVE_EMAIL_KEY);
    } else {
      localStorage.setItem(CUSTOM_LOCKED_DRIVE_EMAIL_KEY, clean);
    }
    localStorage.setItem('NUSANTARA_MASTER_DRIVE_EMAIL', clean);
    localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', clean);
    localStorage.setItem('g_user_email', clean);
    localStorage.setItem('NUSANTARA_AUTHORIZED_DRIVES', JSON.stringify([clean]));

    if (previous !== clean) {
      // Clear cached tokens from previous account so the new account binds cleanly
      localStorage.removeItem('NUSANTARA_CONNECTED_DRIVES');
      setGoogleDriveToken(null);
      localStorage.removeItem('g_access_token');
      localStorage.removeItem('g_access_token_time');
    }
  }

  try {
    fetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ masterDriveEmail: clean, googleDrives: previous !== clean ? [] : undefined })
    }).catch(() => {});
  } catch (_) {}

  if (
    isFirebaseConfigured() &&
    firestoreDb &&
    hasAuthenticatedFirebaseUser() &&
    !isFirestoreQuotaExceeded() &&
    !isFirestorePermissionDenied() &&
    !isFirestoreInternalDegraded()
  ) {
    const targetIds = Array.from(new Set([activeCompanyId || 'nmsa', 'nmsa'].filter(Boolean)));
    const payload = {
      masterDriveEmail: clean,
      ...(previous !== clean ? { googleDrives: [] } : {}),
      updatedAt: new Date().toISOString()
    };
    Promise.all(
      targetIds.map((compId) =>
        setDoc(doc(firestoreDb!, 'companies', compId), payload, { merge: true }).catch((err) => {
          markFirestorePermissionDenied(err);
        })
      )
    ).catch(() => {});
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nusantara-drive-updated', {
      detail: {
        activeAccount: getActiveGoogleDriveAccount(),
        masterEmail: clean,
        hasToken: previous === clean && Boolean(getStoredGoogleDriveToken(false))
      }
    }));
  }

  return clean;
};

export const resetLockedDriveAccountToDefault = async (): Promise<string> => {
  return changeLockedDriveAccount(LOCKED_MASTER_DRIVE_EMAIL);
};

/**
 * Flexible mode is disabled: only the locked master Google Drive account is used.
 */
export const isDriveFlexibleMode = (): boolean => {
  return false;
};

export const setDriveFlexibleMode = async (_enabled: boolean): Promise<void> => {
  const activeMaster = getMasterDriveEmail();
  try {
    localStorage.setItem('NUSANTARA_DRIVE_FLEXIBLE_MODE', 'false');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nusantara-drive-updated', {
        detail: { flexibleMode: false, masterEmail: activeMaster }
      }));
    }
  } catch (e) {
    console.warn('Drive flexible mode permanently locked:', e);
  }
};

export const getAuthorizedDriveEmails = (): string[] => {
  return [getMasterDriveEmail()];
};

export const saveAuthorizedDriveEmails = async (_emails: string[]): Promise<void> => {
  const activeMaster = getMasterDriveEmail();
  try {
    localStorage.setItem('NUSANTARA_AUTHORIZED_DRIVES', JSON.stringify([activeMaster]));
  } catch (e) {
    console.error('Failed to persist locked drive email:', e);
  }
};

export const addAuthorizedDriveEmail = async (email: string): Promise<string[]> => {
  const clean = (email || '').trim().toLowerCase();
  const activeMaster = getMasterDriveEmail();
  if (clean !== activeMaster) {
    throw new Error(`Penyimpanan Google Drive dikunci hanya ke akun ${activeMaster}. Gunakan tombol "Ganti Akun Google Terhubung" jika memang ingin mengganti akun.`);
  }
  await saveAuthorizedDriveEmails([activeMaster]);
  return [activeMaster];
};

export const updateAuthorizedDriveEmail = async (_oldEmail: string, newEmail: string): Promise<string[]> => {
  const updated = await changeLockedDriveAccount(newEmail);
  return [updated];
};

export const removeAuthorizedDriveEmail = async (_emailToRemove: string): Promise<string[]> => {
  const activeMaster = getMasterDriveEmail();
  throw new Error(`Akun Google Drive utama (${activeMaster}) dikunci di aplikasi dan tidak dapat dihapus.`);
};

/**
 * Strict check: ONLY allows the active locked Google Drive account (default akuncoding211@gmail.com).
 */
export const isStrictlyAuthorizedDriveEmail = (email?: string | null): boolean => {
  if (!email) return false;
  return email.trim().toLowerCase() === getMasterDriveEmail();
};

export const isDriveEmailAuthorized = (email?: string | null): boolean => {
  return isStrictlyAuthorizedDriveEmail(email);
};

export const getTokenForRegisteredDriveEmail = (email?: string | null): string | null => {
  if (!email || !isStrictlyAuthorizedDriveEmail(email)) return null;
  const clean = email.trim().toLowerCase();
  const drives = getConnectedDrives();
  const match = drives.find(d => d.email.trim().toLowerCase() === clean);
  if (match && isDriveTokenValid(match) && match.accessToken) {
    return match.accessToken;
  }
  return null;
};

export const setMasterDriveEmail = async (email?: string): Promise<void> => {
  const activeMaster = email && email.includes('@') && email.includes('.')
    ? email.trim().toLowerCase()
    : getMasterDriveEmail();
  try {
    if (activeMaster !== getMasterDriveEmail()) {
      await changeLockedDriveAccount(activeMaster);
      return;
    }
    localStorage.setItem('NUSANTARA_MASTER_DRIVE_EMAIL', activeMaster);
    localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', activeMaster);
    localStorage.setItem('g_user_email', activeMaster);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nusantara-drive-updated', {
        detail: {
          activeAccount: getActiveGoogleDriveAccount(),
          masterEmail: activeMaster
        }
      }));
    }
  } catch (e) {
    console.error('Failed to enforce master drive email:', e);
  }
};

export const ensureGoogleDriveFileSharing = async (fileId: string, driveToken: string): Promise<void> => {
  if (!fileId || !driveToken) return;

  // 1. Set public reader permission (anyone with link)
  try {
    await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?supportsAllDrives=true&sendNotificationEmail=false`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${driveToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    });
  } catch (err) {
    console.warn('Could not set public anyone permission on Drive file:', fileId, err);
  }

  // 2. Explicitly share with Master Drive account
  const masterEmail = getMasterDriveEmail();
  if (masterEmail) {
    try {
      await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?supportsAllDrives=true&sendNotificationEmail=false`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${driveToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'writer',
          type: 'user',
          emailAddress: masterEmail,
        }),
      });
    } catch {}
  }

  // 3. Explicitly share with all authorized & connected company accounts
  const targets = new Set<string>();
  getAuthorizedDriveEmails().forEach(e => { if (e) targets.add(e.toLowerCase()); });
  getConnectedDrives().forEach(d => { if (d.email) targets.add(d.email.toLowerCase()); });

  for (const email of targets) {
    if (email === masterEmail?.toLowerCase()) continue;
    try {
      await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?supportsAllDrives=true&sendNotificationEmail=false`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${driveToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'user',
          emailAddress: email,
        }),
      });
    } catch {}
  }
};

export const getConnectedDrives = (): ConnectedDrive[] => {
  try {
    const raw = localStorage.getItem('NUSANTARA_CONNECTED_DRIVES');
    if (raw) {
      const parsed: ConnectedDrive[] = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        let changed = false;
        const filteredDrives = parsed.filter(d => 
          d && d.email && 
          !isBlockedLegacyDriveEmail(d.email) &&
          isDriveEmailAuthorized(d.email)
        );
        const normalized = filteredDrives.map(d => {
          const isValidTime = isDriveTokenValid(d);
          if (isValidTime && d.isExpired) {
            d.isExpired = false;
            changed = true;
          } else if (!isValidTime && !d.isExpired) {
            d.isExpired = true;
            changed = true;
          }
          return d;
        });
        if (changed || filteredDrives.length !== parsed.length) {
          try {
            localStorage.setItem('NUSANTARA_CONNECTED_DRIVES', JSON.stringify(normalized));
          } catch (e) {}
        }
        return normalized;
      }
    }
  } catch (e) {
    console.error('Failed to parse connected drives list', e);
  }

  // Fallback / migration for legacy single token
  const legacyToken = localStorage.getItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
  if (legacyToken) {
    const now = Date.now();
    const masterEmail = getMasterDriveEmail();
    const initialDrive: ConnectedDrive = {
      email: masterEmail,
      accessToken: legacyToken,
      displayName: `Master Drive (${masterEmail})`,
      quotaUsed: 0,
      quotaLimit: 15 * 1024 * 1024 * 1024, // 15 GB
      lastChecked: new Date().toISOString(),
      issuedAt: now,
      expiresAt: now + TOKEN_LIFESPAN_MS,
      isExpired: false
    };
    return [initialDrive];
  }
  return [];
};

let lastServerDriveHydrateTime = 0;
let lastFirestoreDriveSyncSignature = '';
let lastServerDriveSyncSignature = '';
let lastFailedServiceAccountCheckAt = 0;

export const loadConnectedDrivesFromFirestore = async (
  companyId: string = '',
  bypassCooldown = false
): Promise<ConnectedDrive[]> => {
  const localDrives = getConnectedDrives();
  const hasValidLocal = localDrives.some((d) => isDriveTokenValid(d) && d.accessToken && !d.isExpired);
  if (hasValidLocal && !bypassCooldown) {
    return localDrives;
  }

  const now = Date.now();
  // Minimum 30s cooldown on silent polling even if bypassCooldown=true wasn't user-triggered,
  // and 4s cooldown for explicit manual/startup retries
  if (!bypassCooldown && now - lastServerDriveHydrateTime < 60000) {
    return localDrives;
  }
  if (bypassCooldown && now - lastServerDriveHydrateTime < 4000) {
    return localDrives;
  }
  lastServerDriveHydrateTime = now;

  let bestMerged: ConnectedDrive[] = localDrives;
  let activeMaster = getMasterDriveEmail();

  // 1. Check backend unified storage first (lightweight drives scope only)
  try {
    const res = await fetch('/api/unified-storage?scope=drives');
    if (res.ok) {
      const data = await res.json();
      const serverMaster = typeof data?.masterDriveEmail === 'string'
        ? data.masterDriveEmail.trim().toLowerCase()
        : '';
      if (serverMaster && serverMaster.includes('@') && serverMaster.includes('.')) {
        const localCustom = typeof window !== 'undefined'
          ? (localStorage.getItem(CUSTOM_LOCKED_DRIVE_EMAIL_KEY) || '').trim().toLowerCase()
          : '';
        if (!localCustom && serverMaster !== LOCKED_MASTER_DRIVE_EMAIL) {
          localStorage.setItem(CUSTOM_LOCKED_DRIVE_EMAIL_KEY, serverMaster);
          localStorage.setItem('NUSANTARA_MASTER_DRIVE_EMAIL', serverMaster);
          localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', serverMaster);
          localStorage.setItem('g_user_email', serverMaster);
          localStorage.setItem('NUSANTARA_AUTHORIZED_DRIVES', JSON.stringify([serverMaster]));
          activeMaster = serverMaster;
        }
      }
      const serverDrives: ConnectedDrive[] = Array.isArray(data?.googleDrives) ? data.googleDrives : [];
      if (serverDrives.length > 0) {
        const merged = mergeDrivesWithLocal(serverDrives);
        const validMerged = merged.filter((d) => (d?.email || '').trim().toLowerCase() === activeMaster);
        if (validMerged.length > 0) {
          bestMerged = validMerged;
          localStorage.setItem('NUSANTARA_CONNECTED_DRIVES', JSON.stringify(validMerged));
          const activeDrive = validMerged.find((d) => isDriveTokenValid(d) && d.accessToken && !d.isExpired);
          if (activeDrive?.accessToken) {
            setGoogleDriveToken(activeDrive.accessToken);
            localStorage.setItem('g_access_token', activeDrive.accessToken);
            localStorage.setItem('g_access_token_time', String(activeDrive.issuedAt || Date.now()));
            return validMerged;
          }
        }
      }
    }
  } catch (_) {}

  // 2. Check Firestore company documents (active company + 'nmsa' shared fallback) when authenticated
  if (
    isFirebaseConfigured() &&
    firestoreDb &&
    hasAuthenticatedFirebaseUser() &&
    !isFirestoreQuotaExceeded() &&
    !isFirestorePermissionDenied() &&
    !isFirestoreInternalDegraded()
  ) {
    const targetIds = Array.from(
      new Set([(companyId || activeCompanyId || 'nmsa').toLowerCase().trim(), 'nmsa'].filter(Boolean))
    );
    for (const compId of targetIds) {
      try {
        const snap = await withTimeout(getDoc(doc(firestoreDb, 'companies', compId)), 6000, 'Baca token Drive perusahaan');
        if (snap.exists()) {
          const data = snap.data();
          const cloudDrives: ConnectedDrive[] = Array.isArray(data?.googleDrives) ? data.googleDrives : [];
          if (cloudDrives.length > 0) {
            const merged = mergeDrivesWithLocal(cloudDrives);
            const validMerged = merged.filter((d) => (d?.email || '').trim().toLowerCase() === activeMaster);
            if (validMerged.length > 0) {
              bestMerged = validMerged;
              localStorage.setItem('NUSANTARA_CONNECTED_DRIVES', JSON.stringify(validMerged));
              const activeDrive = validMerged.find((d) => isDriveTokenValid(d) && d.accessToken && !d.isExpired);
              if (activeDrive?.accessToken) {
                setGoogleDriveToken(activeDrive.accessToken);
                localStorage.setItem('g_access_token', activeDrive.accessToken);
                localStorage.setItem('g_access_token_time', String(activeDrive.issuedAt || Date.now()));
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('nusantara-drive-updated', {
                    detail: {
                      drives: validMerged,
                      activeAccount: getActiveGoogleDriveAccount(),
                      accessToken: activeDrive.accessToken,
                      hasToken: true
                    }
                  }));
                }
                return validMerged;
              }
            }
          }
        }
      } catch (err) {
        markFirestorePermissionDenied(err);
        markFirestoreInternalAssertion(err);
        if (isFirestorePermissionError(err)) break;
      }
    }
  }

  return bestMerged;
};

export const getActiveGoogleDriveAccount = (): { email: string; displayName?: string; photoURL?: string } | null => {
  const activeMaster = getMasterDriveEmail();
  const drives = getConnectedDrives();
  const lockedDrive = drives.find(d => d.email?.trim().toLowerCase() === activeMaster);
  if (lockedDrive) {
    return {
      email: activeMaster,
      displayName: lockedDrive.displayName,
      photoURL: lockedDrive.photoURL
    };
  }
  return { email: activeMaster, displayName: 'Master Drive Permanen' };
};

export const saveConnectedDrives = async (drives: ConnectedDrive[]) => {
  try {
    const activeMaster = getMasterDriveEmail();
    const cleanDrives = (Array.isArray(drives) ? drives : [])
      .filter(d => d && d.email && d.email.trim().toLowerCase() === activeMaster)
      .map(d => ({ ...d, email: activeMaster }));
    localStorage.setItem('NUSANTARA_CONNECTED_DRIVES', JSON.stringify(cleanDrives));
    // Synced with legacy single token to maintain maximum compatibility with existing code
    const activeDrive = cleanDrives.find(d => !d.isExpired && (d.quotaLimit - d.quotaUsed > 10 * 1024 * 1024));
    const bestToken = activeDrive ? activeDrive.accessToken : (cleanDrives[0]?.accessToken || null);
    setGoogleDriveToken(bestToken);

    localStorage.setItem('NUSANTARA_MASTER_DRIVE_EMAIL', activeMaster);
    localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', activeMaster);
    localStorage.setItem('g_user_email', activeMaster);

    const signature = cleanDrives.map((d) => `${d.email}:${d.issuedAt || 0}:${d.isExpired ? 1 : 0}:${Math.round((d.quotaUsed || 0) / (1024 * 1024))}`).join('|');

    // Backup to server unified storage only when token/quota meaningfully changes
    if (signature !== lastServerDriveSyncSignature) {
      lastServerDriveSyncSignature = signature;
      try {
        fetch('/api/unified-storage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ googleDrives: cleanDrives, masterDriveEmail: activeMaster })
        }).catch(() => {});
      } catch (_) {}
    }

    // Sync valid active tokens to Firestore companies so other devices & PT (NMSA <-> NH) auto-connect silently
    const hasFreshToken = cleanDrives.some((d) => isDriveTokenValid(d) && Boolean(d.accessToken) && !d.isExpired);
    if (
      hasFreshToken &&
      signature &&
      signature !== lastFirestoreDriveSyncSignature &&
      isFirebaseConfigured() &&
      firestoreDb &&
      hasAuthenticatedFirebaseUser() &&
      !isFirestoreQuotaExceeded() &&
      !isFirestorePermissionDenied() &&
      !isFirestoreInternalDegraded()
    ) {
      lastFirestoreDriveSyncSignature = signature;
      const targetIds = Array.from(new Set([activeCompanyId || 'nmsa', 'nmsa'].filter(Boolean)));
      const payload = {
        googleDrives: cleanDrives,
        masterDriveEmail: activeMaster,
        updatedAt: new Date().toISOString(),
      };
      Promise.all(
        targetIds.map((compId) =>
          setDoc(doc(firestoreDb!, 'companies', compId), payload, { merge: true }).catch((err) => {
            markFirestorePermissionDenied(err);
          })
        )
      ).catch(() => {});
    }

    // Notify all active application components about the updated Drive account
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nusantara-drive-updated', {
        detail: {
          drives: cleanDrives,
          activeAccount: getActiveGoogleDriveAccount(),
          masterEmail: activeMaster,
          accessToken: bestToken,
          hasToken: !!bestToken
        }
      }));
    }
  } catch (e) {
    console.error('Failed to save connected drives list', e);
  }
};

export const fetchDriveQuotaMetadata = async (token: string): Promise<{
  email: string;
  displayName: string;
  photoURL?: string;
  quotaUsed: number;
  quotaLimit: number;
}> => {
  try {
    const response = await fetch('https://www.googleapis.com/drive/v3/about?fields=user,storageQuota', {
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });
    if (response.ok) {
      const data = await response.json();
      return {
        email: data.user?.emailAddress || getMasterDriveEmail(),
        displayName: data.user?.displayName || 'Google Drive',
        photoURL: data.user?.photoLink || '',
        quotaUsed: parseInt(data.storageQuota?.usage || '0', 10),
        quotaLimit: parseInt(data.storageQuota?.limit || '16106127360', 10) // default 15GB in bytes
      };
    }
    if (response.status === 401) {
      throw new Error('UNAUTHORIZED_401');
    }
  } catch (err: any) {
    if (err?.message?.includes('UNAUTHORIZED_401') || err?.message?.includes('401')) {
      throw err;
    }
  }

  // Fallback: Check token validity via lightweight userinfo probe
  try {
    const uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (uRes.ok) {
      const uData = await uRes.json();
      return {
        email: uData.email || getMasterDriveEmail(),
        displayName: uData.name || 'Google Drive',
        photoURL: uData.picture || '',
        quotaUsed: 0,
        quotaLimit: 15 * 1024 * 1024 * 1024
      };
    }
    if (uRes.status === 401) {
      throw new Error('UNAUTHORIZED_401');
    }
  } catch (err: any) {
    if (err?.message?.includes('UNAUTHORIZED_401') || err?.message?.includes('401')) {
      throw err;
    }
  }

  return {
    email: getMasterDriveEmail(),
    displayName: 'Google Drive',
    photoURL: '',
    quotaUsed: 0,
    quotaLimit: 15 * 1024 * 1024 * 1024
  };
};

/**
 * Connect Google Drive directly using a manual OAuth Access Token or Authorization Code.
 * Validates the token immediately with Google Drive API and persists the connection.
 */
export const connectDriveWithManualToken = async (
  tokenInput: string,
  targetEmailHint?: string
): Promise<ConnectedDrive> => {
  const cleanToken = (tokenInput || '').trim().replace(/^Bearer\s+/i, '');
  if (!cleanToken) {
    throw new Error('Kode token Google Drive tidak boleh kosong.');
  }

  // 1. Validate token directly with Google Drive API / userinfo
  let verifiedEmail = '';
  let displayName = 'Google Drive';
  let photoURL = '';
  let quotaUsed = 0;
  let quotaLimit = 15 * 1024 * 1024 * 1024;

  try {
    const aboutRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=user,storageQuota', {
      headers: { Authorization: `Bearer ${cleanToken}` }
    });
    if (aboutRes.status === 401) {
      throw new Error('UNAUTHORIZED_401');
    }
    if (aboutRes.ok) {
      const data = await aboutRes.json();
      verifiedEmail = (data.user?.emailAddress || '').trim().toLowerCase();
      displayName = data.user?.displayName || 'Google Drive';
      photoURL = data.user?.photoLink || '';
      quotaUsed = parseInt(data.storageQuota?.usage || '0', 10);
      quotaLimit = parseInt(data.storageQuota?.limit || '16106127360', 10);
    }
    if (!verifiedEmail) {
      const uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${cleanToken}` }
      });
      if (uRes.status === 401) {
        throw new Error('UNAUTHORIZED_401');
      }
      if (uRes.ok) {
        const uData = await uRes.json();
        verifiedEmail = (uData.email || '').trim().toLowerCase();
        displayName = uData.name || displayName;
        photoURL = uData.picture || photoURL;
      }
    }
  } catch (err: any) {
    console.error('Manual token validation error:', err);
    throw new Error(
      'Kode token Google Drive tidak valid atau sudah kedaluwarsa.\n' +
      'Pastikan Anda memasukkan Access Token Google yang masih aktif (biasanya berawalan "ya29.").'
    );
  }

  const activeMaster = getMasterDriveEmail();
  const email = (verifiedEmail || targetEmailHint || '').trim().toLowerCase();
  if (email !== activeMaster) {
    throw new Error(
      `Akses Ditolak: Token berasal dari '${email || '(tidak diketahui)'}'.\n` +
      `Penyimpanan Google Drive aplikasi saat ini dikunci untuk akun ${activeMaster}. Jika ingin mengganti akun Google terhubung, gunakan fitur "Ganti Akun Google Terhubung" di Pengaturan.`
    );
  }

  const now = Date.now();
  const newDrive: ConnectedDrive = {
    email: activeMaster,
    accessToken: cleanToken,
    displayName: displayName || `Google Drive (${activeMaster})`,
    photoURL,
    quotaUsed,
    quotaLimit,
    lastChecked: new Date().toISOString(),
    isExpired: false,
    issuedAt: now,
    expiresAt: now + TOKEN_LIFESPAN_MS
  };

  await saveConnectedDrives([newDrive]);
  await saveAuthorizedDriveEmails([activeMaster]);
  await setMasterDriveEmail(activeMaster);
  localStorage.setItem('g_access_token', cleanToken);
  localStorage.setItem('g_access_token_time', Date.now().toString());
  localStorage.setItem('g_user_email', activeMaster);
  localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', activeMaster);

  return newDrive;
};

let activeQuotaRefreshPromise: Promise<ConnectedDrive[]> | null = null;

export const refreshAllDrivesQuota = async (forceCloudHydrate = false): Promise<ConnectedDrive[]> => {
  if (activeQuotaRefreshPromise) {
    return activeQuotaRefreshPromise;
  }

  activeQuotaRefreshPromise = (async () => {
    try {
      let drives = getConnectedDrives();
      if (forceCloudHydrate || drives.length === 0 || !drives.some((d) => isDriveTokenValid(d) && d.accessToken && !d.isExpired)) {
        try {
          const hydrated = await loadConnectedDrivesFromFirestore('', true);
          if (hydrated.length > 0) drives = hydrated;
        } catch (_) {}
      }

      if (drives.length === 0) return [];

      lastDriveQuotaCheckTime = Date.now();

      const updatedDrives = await Promise.all(
        drives.map(async (drive) => {
          if (!drive.accessToken) {
            return { ...drive, isExpired: true };
          }
          try {
            const meta = await fetchDriveQuotaMetadata(drive.accessToken);
            return {
              ...drive,
              email: getMasterDriveEmail(),
              displayName: meta.displayName || drive.displayName,
              photoURL: meta.photoURL || drive.photoURL,
              quotaUsed: meta.quotaUsed ?? drive.quotaUsed,
              quotaLimit: meta.quotaLimit ?? drive.quotaLimit,
              lastChecked: new Date().toISOString(),
              isExpired: false
            };
          } catch (err: any) {
            console.warn(`Drive quota check note for ${drive.email}:`, err);
            const isAuthError = err?.message?.includes('401') || err?.message?.includes('UNAUTHORIZED');

            if (isAuthError) {
              // Real 401 from Google API: invalidate stale token and check if cloud/server holds a newer token
              invalidateDriveToken(drive.accessToken, true);
              try {
                const cloudDrives = await loadConnectedDrivesFromFirestore('', true);
                const cloudCandidate = cloudDrives.find(
                  (cd) =>
                    cd.email?.toLowerCase() === drive.email?.toLowerCase() &&
                    cd.accessToken &&
                    cd.accessToken !== drive.accessToken &&
                    !cd.isExpired
                );
                if (cloudCandidate?.accessToken) {
                  const retryMeta = await fetchDriveQuotaMetadata(cloudCandidate.accessToken);
                  return {
                    ...cloudCandidate,
                    email: getMasterDriveEmail(),
                    displayName: retryMeta.displayName || cloudCandidate.displayName,
                    photoURL: retryMeta.photoURL || cloudCandidate.photoURL,
                    quotaUsed: retryMeta.quotaUsed ?? cloudCandidate.quotaUsed,
                    quotaLimit: retryMeta.quotaLimit ?? cloudCandidate.quotaLimit,
                    lastChecked: new Date().toISOString(),
                    isExpired: false
                  };
                }
              } catch (_) {}
            }

            return {
              ...drive,
              lastChecked: new Date().toISOString(),
              isExpired: isAuthError ? true : (drive.isExpired ?? false)
            };
          }
        })
      );

      await saveConnectedDrives(updatedDrives);
      return updatedDrives;
    } finally {
      activeQuotaRefreshPromise = null;
    }
  })();

  return activeQuotaRefreshPromise;
};

export const autoCleanDriveFolders = async (activeSubmissions: any[]) => {
  const token = getStoredGoogleDriveToken();
  if (!token) return;

  try {
    console.log('[Auto-Sync] Memeriksa sinkronisasi data dengan Google Drive...');
  } catch (error) {
    console.error('[Auto-Sync] Error during auto clean:', error);
  }
};

export const deleteGoogleDriveFile = async (fileId: string): Promise<void> => {
  return executeDriveApiWithAutoRefresh(async (token) => {
    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?supportsAllDrives=true`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    if (response.ok || response.status === 404) {
      console.log(`[Google Drive] Successfully deleted file/folder ${fileId}`);
      return;
    }

    if (response.status === 401) {
      throw new Error('UNAUTHORIZED_401');
    }

    const trashResponse = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?supportsAllDrives=true`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ trashed: true })
    });

    if (trashResponse.ok || trashResponse.status === 404) {
      console.log(`[Google Drive] Successfully moved file/folder ${fileId} to Trash`);
      return;
    }

    const errorData = await response.json().catch(() => null);
    throw new Error(`Failed to delete file/folder: ${response.status} ${response.statusText} - ${errorData?.error?.message || ''}`);
  }, { actionName: `delete file ${fileId}` });
};

// Invalidate a specific token or current active token so next calls trigger fresh renewal
export const invalidateDriveToken = (badToken?: string | null, forceExpire = true): void => {
  const currentDrives = getConnectedDrives();
  let changed = false;
  const now = Date.now();

  if (badToken) {
    currentDrives.forEach(d => {
      if (d.accessToken === badToken) {
        const isFresh = !forceExpire && d.issuedAt && (now - d.issuedAt < 3 * 60 * 1000);
        if (!isFresh) {
          d.isExpired = true;
          changed = true;
        }
      }
    });
    if (googleDriveTokenMemory === badToken) {
      googleDriveTokenMemory = null;
      localStorage.removeItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
      changed = true;
    }
    if (localStorage.getItem('g_access_token') === badToken) {
      localStorage.removeItem('g_access_token');
    }
  } else {
    const active = currentDrives.find(d => !d.isExpired);
    if (active) {
      const isFresh = !forceExpire && active.issuedAt && (now - active.issuedAt < 3 * 60 * 1000);
      if (!isFresh) {
        active.isExpired = true;
        changed = true;
      }
    }
    googleDriveTokenMemory = null;
    localStorage.removeItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
    localStorage.removeItem('g_access_token');
  }

  if (changed) {
    saveConnectedDrives(currentDrives);
  }
};

export const getStoredGoogleDriveToken = (strictFreshnessCheck = false): string | null => {
  const drives = getConnectedDrives();
  if (drives.length === 0) {
    if (strictFreshnessCheck) return null;
    if (googleDriveTokenMemory) return googleDriveTokenMemory;
    try {
      return localStorage.getItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
    } catch {
      return null;
    }
  }

  // Find first active drive with available storage space and valid lifetime
  const availableDrive = drives.find(d => {
    if (strictFreshnessCheck && (!isDriveTokenValid(d) || d.isExpired)) return false;
    if (!strictFreshnessCheck && d.isExpired) return false;
    const remainingBytes = d.quotaLimit - d.quotaUsed;
    return remainingBytes > 10 * 1024 * 1024; // 10MB
  });

  if (availableDrive && availableDrive.accessToken) {
    return availableDrive.accessToken;
  }

  if (strictFreshnessCheck) {
    if (serviceAccountDriveTokenCache && Date.now() < serviceAccountDriveTokenCache.expiresAt - 60000) {
      return serviceAccountDriveTokenCache.accessToken;
    }
    return null;
  }

  // Fallback to any drive with an access token if not strict
  const fallbackDrive = drives.find(d => !!d.accessToken && !d.isExpired);
  if (fallbackDrive) {
    return fallbackDrive.accessToken;
  }

  if (serviceAccountDriveTokenCache && Date.now() < serviceAccountDriveTokenCache.expiresAt - 60000) {
    return serviceAccountDriveTokenCache.accessToken;
  }

  return googleDriveTokenMemory || localStorage.getItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
};

export const getAllConnectedDriveTokens = (): string[] => {
  const drives = getConnectedDrives();
  const tokens: string[] = [];
  drives.forEach(d => {
    if (d.accessToken && !tokens.includes(d.accessToken)) {
      tokens.push(d.accessToken);
    }
  });
  if (googleDriveTokenMemory && !tokens.includes(googleDriveTokenMemory)) {
    tokens.push(googleDriveTokenMemory);
  }
  try {
    const legacy = localStorage.getItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
    if (legacy && !tokens.includes(legacy)) {
      tokens.push(legacy);
    }
  } catch {}
  return tokens;
};

// ═════════ CLOUD SETTINGS & MULTI-DEVICE SYNC ENGINE ═════════

export interface CompanyCloudSettings {
  sppdPedomanRates?: any[];
  sppdMonthlyCounters?: Record<string, number>;
  authorizedDriveEmails?: string[];
  masterDriveEmail?: string;
  pettyCashHolders?: string[];
  pettyCashReports?: any[];
  npwpRecords?: any[];
  sppdRecords?: any[];
  agendaItems?: any[];
  recipientHistory?: string[];
  theme?: string;
  accurateMappedReports?: any[];
  googleDrives?: ConnectedDrive[];
  updatedAt?: string;
}

export const saveCompanySettingsToFirestore = async (
  partialSettings: Partial<CompanyCloudSettings>,
  companyId: string = 'nmsa'
): Promise<void> => {
  const compId = companyId || activeCompanyId || 'nmsa';
  const activeMaster = getMasterDriveEmail();
  
  // 1. Sync to local memory / localStorage immediately for instantaneous responsiveness
  if (partialSettings.sppdPedomanRates) {
    localStorage.setItem('sppd_pedoman_rates', JSON.stringify(partialSettings.sppdPedomanRates));
  }
  if (partialSettings.sppdMonthlyCounters) {
    localStorage.setItem('sppd_monthly_counters', JSON.stringify(partialSettings.sppdMonthlyCounters));
  }
  if (partialSettings.authorizedDriveEmails) {
    localStorage.setItem('NUSANTARA_AUTHORIZED_DRIVES', JSON.stringify([activeMaster]));
  }
  if (partialSettings.masterDriveEmail) {
    localStorage.setItem('NUSANTARA_MASTER_DRIVE_EMAIL', activeMaster);
    localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', activeMaster);
  }
  if (partialSettings.pettyCashHolders) {
    localStorage.setItem('petty_cash_holders_v2', JSON.stringify(partialSettings.pettyCashHolders));
  }
  if (partialSettings.pettyCashReports) {
    localStorage.setItem('petty_cash_reports', JSON.stringify(partialSettings.pettyCashReports));
  }
  if (partialSettings.npwpRecords) {
    localStorage.setItem('npwp_records_v1', JSON.stringify(partialSettings.npwpRecords));
  }
  if (partialSettings.sppdRecords) {
    localStorage.setItem('sppd_records_v1', JSON.stringify(partialSettings.sppdRecords));
  }
  if (partialSettings.agendaItems) {
    localStorage.setItem('nmsa_agenda_items_v1', JSON.stringify(partialSettings.agendaItems));
  }
  if (partialSettings.theme) {
    localStorage.setItem('NUSANTARA_THEME', partialSettings.theme);
  }
  if (partialSettings.recipientHistory) {
    localStorage.setItem('NUSANTARA_RECIPIENT_HISTORY', JSON.stringify(partialSettings.recipientHistory));
  }

  // 2. Persist to server /api/shared-state as secondary persistent backup
  try {
    fetch('/api/shared-state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partialSettings)
    }).catch(() => {});
  } catch (apiErr) {}
};

export const subscribeToCompanySettingsFromFirestore = (
  _onSettingsUpdate: (settings: CompanyCloudSettings) => void,
  _companyId: string = 'nmsa'
): (() => void) => {
  return () => {};
};

// Global Single-Flight Mutex to ensure simultaneous uploads NEVER collide or open duplicate popups
let activeDriveRenewalPromise: Promise<string> | null = null;

// Helper function to silently auto-refresh token if it's expired or about to expire
export const ensureValidDriveToken = async (forceRefresh = false): Promise<string | null> => {
  if (forceRefresh) {
    try {
      await loadConnectedDrivesFromFirestore('', true);
    } catch (e) {}
  }

  let token = getStoredGoogleDriveToken(!forceRefresh);
  if (token && !forceRefresh) {
    return token;
  }

  try {
    const cloudDrives = await loadConnectedDrivesFromFirestore('', forceRefresh);
    if (cloudDrives && cloudDrives.length > 0) {
      const activeDrive = cloudDrives.find(d => isDriveTokenValid(d) && !d.isExpired && (d.quotaLimit - d.quotaUsed > 15 * 1024 * 1024));
      if (activeDrive && activeDrive.accessToken) {
        setGoogleDriveToken(activeDrive.accessToken);
        return activeDrive.accessToken;
      }
    }
  } catch (e) {}

  if (!forceRefresh) {
    return googleDriveTokenMemory || localStorage.getItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
  }
  return null;
};

// Auto-Renew Token with Anti-Collision Mutex Protection
export const getOrRenewDriveToken = async (
  targetEmail?: string,
  interactiveIfRequired = false
): Promise<string> => {
  if (activeDriveRenewalPromise) {
    return activeDriveRenewalPromise;
  }

  activeDriveRenewalPromise = (async () => {
    try {
      const preferredMaster = getMasterDriveEmail().toLowerCase();
      const currentDrives = getConnectedDrives();
      const masterValid = currentDrives.find(
        d => d.email?.toLowerCase() === preferredMaster && isDriveTokenValid(d) && !d.isExpired && (d.quotaLimit - d.quotaUsed > 10 * 1024 * 1024)
      );
      const currentValid = masterValid || currentDrives.find(d => isDriveTokenValid(d) && !d.isExpired && (d.quotaLimit - d.quotaUsed > 10 * 1024 * 1024));
      if (currentValid && currentValid.accessToken) {
        setGoogleDriveToken(currentValid.accessToken);
        localStorage.setItem('g_access_token', currentValid.accessToken);
        localStorage.setItem('g_access_token_time', String(currentValid.issuedAt || Date.now()));
        return currentValid.accessToken;
      }

      // Check server unified-storage & Firestore for latest synced cloud drive token from other tabs/devices (throttled)
      try {
        const cloudDrives = await loadConnectedDrivesFromFirestore('', false);
        if (cloudDrives && cloudDrives.length > 0) {
          const validMaster = cloudDrives.find(
            d => d.email?.toLowerCase() === preferredMaster && isDriveTokenValid(d) && !d.isExpired && d.accessToken
          );
          const validDrive = validMaster || cloudDrives.find(d => isDriveTokenValid(d) && !d.isExpired && d.accessToken);
          if (validDrive && validDrive.accessToken) {
            setGoogleDriveToken(validDrive.accessToken);
            localStorage.setItem('g_access_token', validDrive.accessToken);
            localStorage.setItem('g_access_token_time', String(validDrive.issuedAt || Date.now()));
            return validDrive.accessToken;
          }
        }
      } catch (fsErr) {}

      const activeAccount = getActiveGoogleDriveAccount();
      const emailToUse = (targetEmail || activeAccount?.email || preferredMaster || LOCKED_MASTER_DRIVE_EMAIL).trim().toLowerCase();

      if (!interactiveIfRequired) {
        const gisSilentTok = await trySilentGisTokenRefresh(emailToUse).catch(() => null);
        if (gisSilentTok) {
          return gisSilentTok;
        }
        const saTok = await tryServerServiceAccountDriveToken().catch(() => null);
        if (saTok) {
          return saTok;
        }
        const fallback = googleDriveTokenMemory || localStorage.getItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
        if (fallback) return fallback;
      }

      if (interactiveIfRequired) {
        try {
          const loginRes = await googleDriveLogin(emailToUse, false);
          if (loginRes.accessToken) {
            localStorage.setItem('g_access_token', loginRes.accessToken);
            localStorage.setItem('g_access_token_time', Date.now().toString());
            return loginRes.accessToken;
          }
        } catch (err: any) {
          console.warn('Drive token renewal notice:', err);
          const saTok = await tryServerServiceAccountDriveToken().catch(() => null);
          if (saTok) {
            return saTok;
          }
          throw err;
        }
      }

      return '';
    } finally {
      setTimeout(() => {
        activeDriveRenewalPromise = null;
      }, 300);
    }
  })();

  return activeDriveRenewalPromise;
};

// Cooldown timestamp to prevent repeated/annoying popups when user closes or cancels an auth popup
let lastDrivePopupCancelledAt = 0;

// Universal High-Reliability Google Drive API Executor with Auto-Token Precheck, Auto-Retry & Auto-Quota Refresh
export const executeDriveApiWithAutoRefresh = async <T>(
  action: (token: string) => Promise<T>,
  options?: {
    actionName?: string;
    maxRetries?: number;
    interactiveIfRequired?: boolean;
    targetEmail?: string;
    skipPostQuotaRefresh?: boolean;
  }
): Promise<T> => {
  const maxRetries = options?.maxRetries ?? 2;
  const popupInCooldown = Date.now() - lastDrivePopupCancelledAt < 15000;
  const allowInteractive = (options?.interactiveIfRequired ?? true) && !popupInCooldown;
  const masterTarget = options?.targetEmail || getMasterDriveEmail() || LOCKED_MASTER_DRIVE_EMAIL;
  let attempts = 0;

  while (attempts <= maxRetries) {
    attempts++;

    // Obtain valid token (hydrates fresh token from server/Firestore on retry or when missing)
    let token = await ensureValidDriveToken(attempts > 1);
    if (!token) {
      token = await getOrRenewDriveToken(masterTarget, allowInteractive);
    }
    if (!token && attempts === 1) {
      token = googleDriveTokenMemory || localStorage.getItem('NUSANTARA_GOOGLE_DRIVE_TOKEN') || '';
    }

    if (!token || token.trim() === '') {
      throw new Error(
        `Sesi Google Drive (${masterTarget}) belum aktif atau telah berakhir. ` +
        'Klik "Sambungkan" pada dialog otorisasi Google agar penyimpanan dan kuota Drive otomatis aktif kembali.'
      );
    }

    try {
      const result = await action(token);

      if (result instanceof Response && result.status === 401) {
        console.warn(`⚠️ [Google Drive Auto-Check] Mendeteksi respons 401 pada ${options?.actionName || 'Drive API'}. Memperbarui token & kuota otomatis (Percobaan ${attempts}/${maxRetries + 1})...`);
        if (attempts <= maxRetries) {
          invalidateDriveToken(token, true);
          await loadConnectedDrivesFromFirestore('', true).catch(() => []);
          const freshToken = await getOrRenewDriveToken(masterTarget, allowInteractive);
          token = freshToken;
          continue;
        }
      }

      // Automatically refresh Drive quota after saving/uploading or accessing Drive across any menu
      if (!options?.skipPostQuotaRefresh && Date.now() - lastDriveQuotaCheckTime > 4000) {
        refreshAllDrivesQuota(false).catch(() => {});
      }

      return result;
    } catch (err: any) {
      const errMsg = String(err?.message || err);
      const isAuthErr = 
        errMsg.includes('401') || 
        errMsg.includes('UNAUTHORIZED') ||
        errMsg.includes('UNAUTHENTICATED') ||
        errMsg.includes('Invalid Credentials') ||
        errMsg.includes('invalid_grant') ||
        errMsg.includes('TOKEN_EXPIRED') ||
        err?.status === 401;

      if (isAuthErr && attempts <= maxRetries) {
        console.warn(`⚠️ [Google Drive Auto-Check] Token kedaluwarsa (${errMsg}). Memperbarui token Google Drive secara otomatis (Percobaan ${attempts}/${maxRetries + 1})...`);
        invalidateDriveToken(token, true);
        await loadConnectedDrivesFromFirestore('', true).catch(() => []);
        try {
          const freshToken = await getOrRenewDriveToken(masterTarget, allowInteractive);
          if (freshToken) {
            token = freshToken;
            localStorage.setItem('g_access_token', freshToken);
            continue;
          }
        } catch (renewErr) {
          console.warn('Auto renewal attempt error:', renewErr);
        }
      }
      throw err;
    }
  }

  throw new Error(`Operasi Google Drive gagal setelah ${maxRetries + 1} percobaan.`);
};

// Periodic Background Auto-Keeper for Google Drive connection & 50-minute quota/token refresh
let tokenAutoRefreshIntervalId: any = null;
let fiftyMinuteDriveIntervalId: any = null;
let autoRefreshActiveConsumers = 0;
let autoRefreshCleanupListeners: (() => void) | null = null;
let activeAutoRefreshPromise: Promise<string | null> | null = null;
let active50MinRefreshPromise: Promise<string | null> | null = null;
let lastDriveRefreshTime = 0;
let lastDriveQuotaCheckTime = 0;

const recordDriveAutoRefreshOutcome = (method: string, outcome: string, timestamp = Date.now()) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DRIVE_LAST_AUTO_REFRESH_KEY, String(timestamp));
    localStorage.setItem(DRIVE_LAST_REFRESH_METHOD_KEY, method);
    localStorage.setItem(DRIVE_LAST_REFRESH_OUTCOME_KEY, outcome);
  } catch {}
};

export const getDriveAutoRefreshStatus = (): DriveAutoRefreshStatus => {
  let lastRefreshAt = 0;
  let method = 'auto-50m';
  let lastOutcome = 'standby';
  if (typeof window !== 'undefined') {
    try {
      lastRefreshAt = Number(localStorage.getItem(DRIVE_LAST_AUTO_REFRESH_KEY) || 0) || 0;
      method = localStorage.getItem(DRIVE_LAST_REFRESH_METHOD_KEY) || 'auto-50m';
      lastOutcome = localStorage.getItem(DRIVE_LAST_REFRESH_OUTCOME_KEY) || 'standby';
    } catch {}
  }
  const master = getMasterDriveEmail().toLowerCase();
  const drives = getConnectedDrives();
  const activeDrive = drives.find((d) => d.email?.toLowerCase() === master) || drives[0];
  const anchor = Math.max(lastRefreshAt, activeDrive?.issuedAt || 0);
  const baseTime = anchor > 0 ? anchor : Date.now();
  return {
    intervalMinutes: 50,
    lastRefreshAt: anchor,
    nextRefreshAt: baseTime + DRIVE_AUTO_REFRESH_INTERVAL_MS,
    method,
    lastOutcome,
  };
};

let gisScriptLoadPromise: Promise<boolean> | null = null;
const loadGoogleIdentityScript = (): Promise<boolean> => {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as any).google?.accounts?.oauth2) return Promise.resolve(true);
  if (gisScriptLoadPromise) return gisScriptLoadPromise;

  gisScriptLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      setTimeout(() => resolve(Boolean((window as any).google?.accounts?.oauth2)), 1500);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    const timer = setTimeout(() => resolve(false), 5000);
    script.onload = () => {
      clearTimeout(timer);
      resolve(Boolean((window as any).google?.accounts?.oauth2));
    };
    script.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return gisScriptLoadPromise;
};

export const trySilentGisTokenRefresh = async (targetEmail?: string): Promise<string | null> => {
  if (typeof window === 'undefined') return null;
  const clientId = String(
    (firebaseAppletConfig as any)?.oAuthClientId ||
      (import.meta as any)?.env?.VITE_GOOGLE_CLIENT_ID ||
      ''
  ).trim();
  if (!clientId) return null;

  const ready = await loadGoogleIdentityScript();
  const oauth2 = (window as any).google?.accounts?.oauth2;
  if (!ready || !oauth2?.initTokenClient) return null;

  const activeMaster = (targetEmail || getMasterDriveEmail() || LOCKED_MASTER_DRIVE_EMAIL).trim().toLowerCase();

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const timeout = setTimeout(() => finish(null), 8000);

    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.file',
        hint: activeMaster,
        callback: async (resp: any) => {
          clearTimeout(timeout);
          if (!resp || resp.error || !resp.access_token) {
            finish(null);
            return;
          }
          try {
            const accessToken = String(resp.access_token);
            const meta = await fetchDriveQuotaMetadata(accessToken);
            const verifiedEmail = (meta.email || activeMaster).trim().toLowerCase();
            if (verifiedEmail !== activeMaster) {
              finish(null);
              return;
            }
            const now = Date.now();
            const refreshedDrive: ConnectedDrive = {
              email: activeMaster,
              accessToken,
              displayName: meta.displayName || activeMaster,
              photoURL: meta.photoURL || '',
              quotaUsed: meta.quotaUsed || 0,
              quotaLimit: meta.quotaLimit || 15 * 1024 * 1024 * 1024,
              lastChecked: new Date().toISOString(),
              isExpired: false,
              issuedAt: now,
              expiresAt: now + TOKEN_LIFESPAN_MS,
            };
            lastDriveQuotaCheckTime = now;
            await saveConnectedDrives([refreshedDrive]);
            localStorage.setItem('g_access_token', accessToken);
            localStorage.setItem('g_access_token_time', String(now));
            localStorage.setItem('g_user_email', activeMaster);
            finish(accessToken);
          } catch {
            finish(null);
          }
        },
        error_callback: () => {
          clearTimeout(timeout);
          finish(null);
        },
      });
      client.requestAccessToken({ prompt: '' });
    } catch {
      clearTimeout(timeout);
      finish(null);
    }
  });
};

export const tryServerServiceAccountDriveToken = async (): Promise<string | null> => {
  if (typeof window === 'undefined') return null;
  if (
    serviceAccountDriveTokenCache &&
    Date.now() < serviceAccountDriveTokenCache.expiresAt - 60 * 1000
  ) {
    return serviceAccountDriveTokenCache.accessToken;
  }
  if (Date.now() - lastFailedServiceAccountCheckAt < 10 * 60 * 1000) {
    return null;
  }
  try {
    const res = await apiFetch('/api/drive-token');
    if (!res.ok) {
      lastFailedServiceAccountCheckAt = Date.now();
      return null;
    }
    const data = await res.json().catch(() => null);
    if (data?.success && data?.accessToken) {
      const expiresAt =
        typeof data.expiresAt === 'number' && data.expiresAt > Date.now()
          ? data.expiresAt
          : Date.now() + 50 * 60 * 1000;
      serviceAccountDriveTokenCache = {
        accessToken: String(data.accessToken),
        expiresAt,
        clientEmail: String(data.clientEmail || getMasterDriveEmail()),
      };
      return serviceAccountDriveTokenCache.accessToken;
    }
    lastFailedServiceAccountCheckAt = Date.now();
  } catch {
    lastFailedServiceAccountCheckAt = Date.now();
  }
  return null;
};

/**
 * Proactive 50-minute Google Drive token + quota auto-refresh cycle.
 * 1. Attempts silent GIS OAuth refresh (if Web OAuth Client ID is configured).
 * 2. Hydrates newer cloud/server tokens across tabs/devices.
 * 3. Pre-warms server Service Account fallback if available.
 * 4. Refreshes live Google Drive storage quota & dispatches status update event.
 */
export const perform50MinuteDriveRefresh = async (reason = '50m-timer'): Promise<string | null> => {
  if (typeof window === 'undefined') return null;
  if (active50MinRefreshPromise) return active50MinRefreshPromise;

  active50MinRefreshPromise = (async (): Promise<string | null> => {
    const masterEmail = getMasterDriveEmail();
    const now = Date.now();
    try {
      // 1. Try silent GIS token refresh first (renews 60m Google token cleanly at 50m mark when GIS client ID is available)
      const silentToken = await trySilentGisTokenRefresh(masterEmail).catch(() => null);
      if (silentToken) {
        await refreshAllDrivesQuota(false).catch(() => []);
        recordDriveAutoRefreshOutcome('gis-silent', 'success', now);
        window.dispatchEvent(new CustomEvent('nusantara-drive-updated', {
          detail: {
            drives: getConnectedDrives(),
            activeAccount: getActiveGoogleDriveAccount(),
            masterEmail,
            accessToken: silentToken,
            hasToken: true,
            autoRefreshReason: reason,
          },
        }));
        return silentToken;
      }

      // 2. Check newer synced token from server/Firestore
      await loadConnectedDrivesFromFirestore('', true).catch(() => []);

      // 3. Check optional server Service Account fallback
      const saToken = await tryServerServiceAccountDriveToken().catch(() => null);

      // 4. Refresh live Google Drive storage quota metadata
      const updatedDrives = await refreshAllDrivesQuota(true).catch(() => []);
      const validDrive = updatedDrives.find((d) => isDriveTokenValid(d) && !d.isExpired && d.accessToken);
      const bestToken = validDrive?.accessToken || getStoredGoogleDriveToken(true) || saToken || null;

      if (saToken && !validDrive?.accessToken) {
        recordDriveAutoRefreshOutcome('service-account', 'success', now);
      } else if (validDrive?.accessToken) {
        recordDriveAutoRefreshOutcome('quota-sync', 'quota-only', now);
      } else {
        recordDriveAutoRefreshOutcome('auto-50m', 'needs-reauth', now);
      }

      window.dispatchEvent(new CustomEvent('nusantara-drive-updated', {
        detail: {
          drives: getConnectedDrives(),
          activeAccount: getActiveGoogleDriveAccount(),
          masterEmail,
          accessToken: bestToken,
          hasToken: Boolean(bestToken),
          autoRefreshReason: reason,
        },
      }));

      return bestToken;
    } catch (err) {
      console.warn('[Google Drive 50m Auto-Refresh] Notice:', err);
      recordDriveAutoRefreshOutcome('auto-50m', 'needs-reauth', now);
      return getStoredGoogleDriveToken(true);
    } finally {
      active50MinRefreshPromise = null;
    }
  })();

  return active50MinRefreshPromise;
};

/**
 * Universal Trigger for Google Drive Token & Quota Auto-Refresh.
 * Automatically refreshes live quota whenever any menu accesses or saves to Google Drive
 * without forcing the user to return to Settings.
 */
export const triggerGoogleDriveAutoRefresh = async (
  reason = 'manual', 
  force = false, 
  allowInteractive = false
): Promise<string | null> => {
  if (typeof window === 'undefined') return null;
  const now = Date.now();

  if (reason === '30s-timer' && document.visibilityState === 'hidden') {
    return getStoredGoogleDriveToken(true);
  }

  if (activeAutoRefreshPromise && !force) {
    return activeAutoRefreshPromise;
  }

  if (!force && (now - lastDriveRefreshTime < 60000)) {
    return getStoredGoogleDriveToken(true);
  }

  lastDriveRefreshTime = now;

  const runner = (async (): Promise<string | null> => {
    try {
      const status = getDriveAutoRefreshStatus();
      const isFiftyMinDue =
        reason === '50m-timer' ||
        reason === '50m-elapsed-catchup' ||
        (status.lastRefreshAt > 0 && now - status.lastRefreshAt >= DRIVE_AUTO_REFRESH_INTERVAL_MS);

      if (isFiftyMinDue) {
        return await perform50MinuteDriveRefresh(reason);
      }

      // Ensure cloud/server token hydration when missing or forced
      let currentToken = getStoredGoogleDriveToken(true);
      if (!currentToken || force) {
        await loadConnectedDrivesFromFirestore('', force).catch(() => []);
        currentToken = getStoredGoogleDriveToken(true);
      }

      if (!currentToken && (force || allowInteractive || reason === 'startup')) {
        const freshToken = await getOrRenewDriveToken(getMasterDriveEmail(), allowInteractive);
        if (freshToken) {
          currentToken = freshToken;
        }
      }

      // Refresh quota immediately on explicit actions/startup, or if > 5 minutes since last check
      const quotaAgeMs = Date.now() - lastDriveQuotaCheckTime;
      const shouldRefreshQuota =
        force ||
        (reason !== '30s-timer' && reason !== 'user-activity' && quotaAgeMs > 12000) ||
        quotaAgeMs > 5 * 60 * 1000;

      if (shouldRefreshQuota && (currentToken || getConnectedDrives().length > 0)) {
        try {
          const updated = await refreshAllDrivesQuota(force);
          const validDrive = updated.find((d) => isDriveTokenValid(d) && !d.isExpired && d.accessToken);
          if (validDrive?.accessToken) {
            recordDriveAutoRefreshOutcome('quota-sync', 'quota-only', Date.now());
            return validDrive.accessToken;
          }
          // Token expired on Google's side -> recover from GIS/SA/cloud/interactive if permitted
          const recovered = await getOrRenewDriveToken(getMasterDriveEmail(), allowInteractive);
          if (recovered) {
            await refreshAllDrivesQuota(false).catch(() => []);
            recordDriveAutoRefreshOutcome('auto-recover', 'success', Date.now());
            return recovered;
          }
        } catch (qErr: any) {
          const errMsg = String(qErr?.message || qErr);
          if (errMsg.includes('401') || errMsg.includes('UNAUTHORIZED')) {
            if (currentToken) invalidateDriveToken(currentToken, true);
            const recovered = await getOrRenewDriveToken(getMasterDriveEmail(), allowInteractive);
            if (recovered) {
              await refreshAllDrivesQuota(false).catch(() => []);
              recordDriveAutoRefreshOutcome('auto-recover', 'success', Date.now());
              return recovered;
            }
          }
        }
      }

      return getStoredGoogleDriveToken(true);
    } catch (err) {
      console.warn('[Google Drive Auto-Keeper] Error saat auto-refresh:', err);
      return getStoredGoogleDriveToken(true);
    } finally {
      activeAutoRefreshPromise = null;
    }
  })();

  activeAutoRefreshPromise = runner;
  return runner;
};

export const startGoogleDriveTokenAutoRefresh = (intervalSeconds = 30): (() => void) => {
  if (typeof window === 'undefined') return () => {};

  autoRefreshActiveConsumers += 1;

  // Initialize only once across the app lifecycle so duplicate mounts never stack duplicate intervals
  if (autoRefreshActiveConsumers === 1) {
    // Check immediately on launch (runs 50-min refresh right away if >=50m since last refresh)
    const status = getDriveAutoRefreshStatus();
    if (status.lastRefreshAt > 0 && Date.now() - status.lastRefreshAt >= DRIVE_AUTO_REFRESH_INTERVAL_MS) {
      perform50MinuteDriveRefresh('startup-overdue').catch(() => {});
    } else {
      triggerGoogleDriveAutoRefresh('startup', true).catch(() => {});
    }

    // Dedicated 50-minute (1x per 50 menit) automatic Drive token & quota refresh timer
    if (fiftyMinuteDriveIntervalId) clearInterval(fiftyMinuteDriveIntervalId);
    fiftyMinuteDriveIntervalId = setInterval(() => {
      perform50MinuteDriveRefresh('50m-timer').catch(() => {});
    }, DRIVE_AUTO_REFRESH_INTERVAL_MS);

    // Lightweight 30-second health watcher (catches elapsed 50-minute windows after laptop sleep/tab background)
    if (tokenAutoRefreshIntervalId) clearInterval(tokenAutoRefreshIntervalId);
    const intervalMs = Math.max(30, intervalSeconds) * 1000;
    tokenAutoRefreshIntervalId = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const curStatus = getDriveAutoRefreshStatus();
      if (curStatus.lastRefreshAt > 0 && Date.now() - curStatus.lastRefreshAt >= DRIVE_AUTO_REFRESH_INTERVAL_MS) {
        perform50MinuteDriveRefresh('50m-elapsed-catchup').catch(() => {});
      } else if (!getStoredGoogleDriveToken(true)) {
        triggerGoogleDriveAutoRefresh('30s-timer', false, false).catch(() => {});
      }
    }, intervalMs);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const curStatus = getDriveAutoRefreshStatus();
        if (curStatus.lastRefreshAt > 0 && Date.now() - curStatus.lastRefreshAt >= DRIVE_AUTO_REFRESH_INTERVAL_MS) {
          perform50MinuteDriveRefresh('50m-elapsed-catchup').catch(() => {});
        } else {
          triggerGoogleDriveAutoRefresh('tab-visible', false).catch(() => {});
        }
      }
    };

    const onWindowFocus = () => {
      const curStatus = getDriveAutoRefreshStatus();
      if (curStatus.lastRefreshAt > 0 && Date.now() - curStatus.lastRefreshAt >= DRIVE_AUTO_REFRESH_INTERVAL_MS) {
        perform50MinuteDriveRefresh('50m-elapsed-catchup').catch(() => {});
      } else {
        triggerGoogleDriveAutoRefresh('window-focus', false).catch(() => {});
      }
    };

    let lastUserActivityCheck = 0;
    const onUserActivity = () => {
      const t = Date.now();
      if (t - lastUserActivityCheck > 30000) {
        lastUserActivityCheck = t;
        const activeTok = getStoredGoogleDriveToken(true);
        if (!activeTok) {
          triggerGoogleDriveAutoRefresh('user-activity', false, false).catch(() => {});
        }
      }
    };

    window.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('pointerdown', onUserActivity, { passive: true });
    window.addEventListener('keydown', onUserActivity, { passive: true });
    window.addEventListener('popstate', onUserActivity, { passive: true });

    autoRefreshCleanupListeners = () => {
      window.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('keydown', onUserActivity);
      window.removeEventListener('popstate', onUserActivity);
    };
  }

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    autoRefreshActiveConsumers = Math.max(0, autoRefreshActiveConsumers - 1);
    if (autoRefreshActiveConsumers === 0) {
      if (fiftyMinuteDriveIntervalId) {
        clearInterval(fiftyMinuteDriveIntervalId);
        fiftyMinuteDriveIntervalId = null;
      }
      if (tokenAutoRefreshIntervalId) {
        clearInterval(tokenAutoRefreshIntervalId);
        tokenAutoRefreshIntervalId = null;
      }
      if (autoRefreshCleanupListeners) {
        autoRefreshCleanupListeners();
        autoRefreshCleanupListeners = null;
      }
    }
  };
};

export const googleDriveLogin = async (
  loginHint?: string,
  _forceSelectAccount = false,
  extraScopes: string[] = []
): Promise<{ user: User; accessToken: string; driveDetails?: any }> => {
  const config = getStoredFirebaseConfig();
  if (!config) {
    throw new Error('Database autentikasi belum beroperasi.');
  }

  const activeMaster = getMasterDriveEmail();
  const targetAuth = getIsolatedDriveAuth();
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive');
  provider.addScope('https://www.googleapis.com/auth/drive.file');
  for (const sc of extraScopes) {
    if (sc && typeof sc === 'string') provider.addScope(sc);
  }

  const effectiveHint = (loginHint && loginHint.includes('@') ? loginHint.trim().toLowerCase() : activeMaster);
  provider.setCustomParameters({
    login_hint: effectiveHint
  });

  const TIMEOUT_MS = 45000;
  let timeoutTimer: any = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutTimer = setTimeout(() => {
      reject(new Error(
        'Waktu tunggu koneksi Google Drive habis (45 detik).\n\n' +
        'Penyebab umum: Jendela pop-up login ditutup, diblokir browser, atau domain belum diizinkan.\n\n' +
        'SOLUSI INSTAN: Anda dapat menggunakan fitur "Input Token Manual" untuk menyambungkan Google Drive dalam hitungan detik tanpa perlu pop-up!'
      ));
    }, TIMEOUT_MS);
  });

  isDrivePopupConnecting = true;
  const savedPortalUser = currentUser;

  try {
    const result = await Promise.race([
      signInWithPopup(targetAuth, provider),
      timeoutPromise
    ]);

    if (timeoutTimer) clearTimeout(timeoutTimer);

    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Sesi otentikasi Google gagal menyuplai kunci akses (Access Token).');
    }

    let driveDetails: any = null;
    try {
      const aboutRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=user,storageQuota', {
        headers: { Authorization: `Bearer ${credential.accessToken}` }
      });
      if (aboutRes.ok) {
        const data = await aboutRes.json();
        driveDetails = {
          email: data.user?.emailAddress || result.user.email || '',
          displayName: data.user?.displayName || result.user.displayName || 'Google Drive',
          photoURL: data.user?.photoLink || result.user.photoURL || '',
          quotaUsed: parseInt(data.storageQuota?.usage || '0', 10),
          quotaLimit: parseInt(data.storageQuota?.limit || '16106127360', 10)
        };
      }
    } catch (apiErr) {
      console.warn('Failed to fetch Drive metadata, checking auth user email', apiErr);
    }

    const userEmail = (driveDetails?.email || result.user.email || '').trim().toLowerCase();
    if (!userEmail) {
      await signOut(targetAuth).catch(() => {});
      throw new Error('Gagal membaca alamat email akun Google Drive yang dipilih.');
    }

    if (userEmail !== activeMaster) {
      await signOut(targetAuth).catch(() => {});
      throw new Error(
        `Akses Ditolak: Anda masuk sebagai '${userEmail}'.\n` +
        `Penyimpanan Google Drive aplikasi saat ini dikunci ke akun ${activeMaster}. Silakan pilih akun ${activeMaster} saat otorisasi, atau ganti akun terhubung di Pengaturan Google Drive.`
      );
    }

    if (!driveDetails) {
      driveDetails = {
        email: activeMaster,
        displayName: result.user.displayName || activeMaster,
        photoURL: result.user.photoURL || '',
        quotaUsed: 0,
        quotaLimit: 15 * 1024 * 1024 * 1024
      };
    }

    await saveAuthorizedDriveEmails([activeMaster]);
    await setMasterDriveEmail(activeMaster);
    localStorage.setItem('NUSANTARA_LAST_ACTIVE_EMAIL', activeMaster);

    const now = Date.now();
    const newDrive: ConnectedDrive = {
      email: activeMaster,
      accessToken: credential.accessToken,
      displayName: driveDetails.displayName || activeMaster,
      photoURL: driveDetails.photoURL,
      quotaUsed: driveDetails.quotaUsed,
      quotaLimit: driveDetails.quotaLimit,
      lastChecked: new Date().toISOString(),
      isExpired: false,
      issuedAt: now,
      expiresAt: now + TOKEN_LIFESPAN_MS
    };

    lastDriveQuotaCheckTime = now;
    await saveConnectedDrives([newDrive]);
    localStorage.setItem('g_access_token', credential.accessToken);
    localStorage.setItem('g_access_token_time', Date.now().toString());
    localStorage.setItem('g_user_email', activeMaster);

    return { user: result.user, accessToken: credential.accessToken, driveDetails: { ...driveDetails, email: activeMaster } };
  } catch (error: any) {
    if (timeoutTimer) clearTimeout(timeoutTimer);

    if (error?.code === 'auth/popup-closed-by-user' || String(error?.message).includes('popup-closed-by-user')) {
      lastDrivePopupCancelledAt = Date.now();
      throw new Error('Jendela pop-up Google ditutup sebelum login selesai. Silakan klik Sambungkan kembali atau gunakan "Input Token Manual".');
    }
    if (error?.code === 'auth/cancelled-popup-request' || String(error?.message).includes('cancelled-popup-request')) {
      lastDrivePopupCancelledAt = Date.now();
      throw new Error('Permintaan pop-up Google dibatalkan karena ada jendela otentikasi lain.');
    }
    if (error?.code === 'auth/popup-blocked' || String(error?.message).includes('popup-blocked')) {
      throw new Error('Jendela pop-up Google diblokir oleh browser. Silakan izinkan pop-up (Pop-ups Allowed) di pengaturan browser Anda atau gunakan tombol "Input Token Manual".');
    }
    if (error?.code === 'auth/unauthorized-domain' || String(error?.message).includes('unauthorized-domain')) {
      const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
      console.warn(`[Firebase Auth] Domain '${currentHost}' belum terdaftar di Authorized Domains.`);
      throw new Error(
        `Domain aplikasi ini (${currentHost}) belum didaftarkan di Firebase Authentication Authorized Domains.\n\n` +
        `SOLUSI INSTAN (TANPA BUKA FIREBASE CONSOLE):\n` +
        `Gunakan tombol "Input Token Manual" di menu Google Drive untuk menghubungkan akun Google Anda secara instan!`
      );
    }
    console.error('Error Google Drive connection:', error);
    throw error;
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    setTimeout(() => {
      isDrivePopupConnecting = false;
      if (savedPortalUser) {
        currentUser = savedPortalUser;
      }
    }, 1000);
  }
};

// ═════════ FIRESTORE REST DATA OPERATION & CROSS-DEVICE SYNC ═════════

const DELETED_SUBMISSIONS_STORAGE_KEY = 'NUSANTARA_DELETED_SUBMISSION_IDS';

// Hapus cache lokal hanya bila diminta secara eksplisit (forceWipe = true)
export const purgeAllLocalSubmissionCaches = (forceWipe: boolean = false): void => {
  if (!forceWipe || typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [
      'NUSANTARA_HO_SUBMISSIONS',
      'voucher_submissions',
      DELETED_SUBMISSIONS_STORAGE_KEY,
    ];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('NUSANTARA_HO_SUBMISSIONS_')) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => {
      try { localStorage.removeItem(k); } catch (_) {}
    });
  } catch (_) {}
};

export const sortSubmissionsList = (list: Submission[]): Submission[] => {
  return [...list].sort((a, b) => {
    const dateA = a.tanggal || '';
    const dateB = b.tanggal || '';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    const suffixA = a.kode ? parseInt(a.kode.split('/').pop() || '0', 10) : 0;
    const suffixB = b.kode ? parseInt(b.kode.split('/').pop() || '0', 10) : 0;
    if (!isNaN(suffixA) && !isNaN(suffixB) && suffixA !== suffixB) {
      return suffixB - suffixA;
    }
    const timeC = a.createdAt || '';
    const timeD = b.createdAt || '';
    if (timeC !== timeD) return timeD.localeCompare(timeC);
    return String(b.id || '').localeCompare(String(a.id || ''));
  });
};

export const getLocalDeletedSubmissionIds = (): string[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DELETED_SUBMISSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? Array.from(new Set(parsed.map(String).filter(Boolean))) : [];
  } catch (_) {
    return [];
  }
};

export const saveLocalDeletedSubmissionIds = (ids: string[]) => {
  if (typeof localStorage === 'undefined') return;
  try {
    const unique = Array.from(new Set((ids || []).map((x) => String(x).trim()).filter(Boolean))).slice(-1000);
    if (unique.length === 0) {
      localStorage.removeItem(DELETED_SUBMISSIONS_STORAGE_KEY);
    } else {
      localStorage.setItem(DELETED_SUBMISSIONS_STORAGE_KEY, JSON.stringify(unique));
    }
  } catch (_) {}
};

export const addLocalDeletedSubmissionId = (id: string): string[] => {
  const cleanId = String(id || '').trim();
  if (!cleanId) return getLocalDeletedSubmissionIds();
  const next = Array.from(new Set([...getLocalDeletedSubmissionIds(), cleanId]));
  saveLocalDeletedSubmissionIds(next);
  return next;
};

export const removeLocalDeletedSubmissionId = (id: string): string[] => {
  const cleanId = String(id || '').trim().toLowerCase();
  if (!cleanId) return getLocalDeletedSubmissionIds();
  const next = getLocalDeletedSubmissionIds().filter((x) => x.toLowerCase().trim() !== cleanId);
  saveLocalDeletedSubmissionIds(next);
  return next;
};

const PENDING_FIRESTORE_DELETES_KEY = 'NUSANTARA_PENDING_FIRESTORE_DELETE_IDS';

export const getPendingFirestoreDeleteIds = (): string[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_FIRESTORE_DELETES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? Array.from(new Set(parsed.map((x: any) => String(x || '').trim()).filter(Boolean))) : [];
  } catch (_) {
    return [];
  }
};

const savePendingFirestoreDeleteIds = (ids: string[]) => {
  if (typeof localStorage === 'undefined') return;
  try {
    const unique = Array.from(new Set((ids || []).map((x) => String(x || '').trim()).filter(Boolean))).slice(-1000);
    if (unique.length === 0) {
      localStorage.removeItem(PENDING_FIRESTORE_DELETES_KEY);
    } else {
      localStorage.setItem(PENDING_FIRESTORE_DELETES_KEY, JSON.stringify(unique));
    }
  } catch (_) {}
};

export const addPendingFirestoreDeleteId = (id: string): string[] => {
  const cleanId = String(id || '').trim();
  if (!cleanId) return getPendingFirestoreDeleteIds();
  const next = Array.from(new Set([...getPendingFirestoreDeleteIds(), cleanId]));
  savePendingFirestoreDeleteIds(next);
  return next;
};

export const removePendingFirestoreDeleteId = (id: string): string[] => {
  const cleanLower = String(id || '').trim().toLowerCase();
  if (!cleanLower) return getPendingFirestoreDeleteIds();
  const next = getPendingFirestoreDeleteIds().filter((x) => x.toLowerCase().trim() !== cleanLower);
  savePendingFirestoreDeleteIds(next);
  return next;
};

export const loadDeletedSubmissionIdsFromFirestore = async (): Promise<string[]> => {
  return getLocalDeletedSubmissionIds();
};

export const syncDeletedSubmissionIdToCloud = async (id: string): Promise<void> => {
  addLocalDeletedSubmissionId(id);
};

export const subscribeToDeletedSubmissionIdsFromFirestore = (
  _onUpdate: (deletedIds: string[]) => void
): (() => void) => {
  return () => {};
};

export const normalizeCompanyKey = (raw?: string | null): string => {
  const val = String(raw || '').toLowerCase().trim();
  if (!val || val === 'nmsa' || val.includes('nusantara mineral sukses abadi')) {
    return 'nmsa';
  }
  return val;
};

const stripHeavyFieldsForLocalCache = (list: Submission[]): Submission[] => {
  return (list || []).map((sub) => {
    const cleanFiles = Array.isArray(sub.files)
      ? sub.files.map((f: any) => ({
          id: f.id,
          name: f.name,
          url: f.url,
          isDrive: f.isDrive,
          docType: f.docType,
        }))
      : undefined;
    const { files: _ignoreFiles, ...rest } = sub as any;
    return cleanFiles ? { ...rest, files: cleanFiles } : rest;
  });
};

export const loadAllLocalSubmissionsForCompany = (companyId: string = 'nmsa'): Submission[] => {
  if (typeof localStorage === 'undefined') return [];
  const targetComp = normalizeCompanyKey(companyId);
  const delLower = new Set(getLocalDeletedSubmissionIds().map((x) => x.toLowerCase()));
  const keys = [
    `NUSANTARA_HO_SUBMISSIONS_${targetComp}`,
    'NUSANTARA_HO_SUBMISSIONS',
    'voucher_submissions',
  ];
  const map = new Map<string, Submission>();

  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (!item || !item.id) continue;
        const idLower = String(item.id).toLowerCase();
        if (delLower.has(idLower)) continue;
        const itemComp = normalizeCompanyKey(item.companyId);
        if (itemComp !== targetComp) continue;
        if (!map.has(idLower)) {
          map.set(idLower, item);
        }
      }
    } catch (_) {}
  }

  return sortSubmissionsList(Array.from(map.values()));
};

export const persistSubmissionsToLocalCaches = (list: Submission[], companyId: string = 'nmsa') => {
  if (typeof localStorage === 'undefined' || !Array.isArray(list)) return;
  const targetComp = normalizeCompanyKey(companyId);
  const delLower = new Set(getLocalDeletedSubmissionIds().map((x) => String(x || '').toLowerCase().trim()).filter(Boolean));
  const filteredList = list.filter((s) => s && s.id && !delLower.has(String(s.id).toLowerCase().trim()));
  const lightweight = stripHeavyFieldsForLocalCache(filteredList);
  const serialized = JSON.stringify(lightweight);
  try {
    localStorage.setItem(`NUSANTARA_HO_SUBMISSIONS_${targetComp}`, serialized);
  } catch (_) {}
  try {
    if (targetComp === 'nmsa') {
      localStorage.setItem('NUSANTARA_HO_SUBMISSIONS', serialized);
    } else if (delLower.size > 0) {
      const legacyShared = localStorage.getItem('NUSANTARA_HO_SUBMISSIONS');
      if (legacyShared) {
        const parsed = JSON.parse(legacyShared);
        if (Array.isArray(parsed)) {
          const pruned = parsed.filter((s: any) => s && s.id && !delLower.has(String(s.id).toLowerCase().trim()));
          if (pruned.length !== parsed.length) {
            localStorage.setItem('NUSANTARA_HO_SUBMISSIONS', JSON.stringify(pruned));
          }
        }
      }
    }
  } catch (_) {}
  // Prune any deleted IDs from legacy voucher_submissions key so deleted transactions never resurrect
  if (delLower.size > 0) {
    try {
      const legacyRaw = localStorage.getItem('voucher_submissions');
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw);
        if (Array.isArray(parsed)) {
          const pruned = parsed.filter((s: any) => s && s.id && !delLower.has(String(s.id).toLowerCase().trim()));
          if (pruned.length !== parsed.length) {
            localStorage.setItem('voucher_submissions', JSON.stringify(pruned));
          }
        }
      }
    } catch (_) {}
  }
};

const getSubmissionTimestamp = (sub: Partial<Submission> | null | undefined): number => {
  if (!sub) return 0;
  const raw = (sub as any).updatedAt || sub.createdAt || '';
  if (!raw) return 0;
  const parsed = Date.parse(String(raw));
  return isNaN(parsed) ? 0 : parsed;
};

const pickRicherSubmission = (existing: Submission, incoming: Submission): Submission => {
  const existingTs = getSubmissionTimestamp(existing);
  const incomingTs = getSubmissionTimestamp(incoming);

  // Choose the newer record; if timestamps match or are absent, prefer incoming
  const winner = incomingTs >= existingTs ? incoming : existing;
  const loser = winner === incoming ? existing : incoming;

  // Preserve file/Drive attachments if the winner happens to come from a lightweight cache without them
  const winnerFiles = Array.isArray(winner.files) ? winner.files : [];
  const loserFiles = Array.isArray(loser.files) ? loser.files : [];
  const mergedFiles =
    winnerFiles.length > 0
      ? winnerFiles
      : loserFiles.length > 0
      ? loserFiles
      : winner.files;

  const mergedDriveFiles =
    Array.isArray(winner.googleDriveFiles) && winner.googleDriveFiles.length > 0
      ? winner.googleDriveFiles
      : loser.googleDriveFiles;

  return {
    ...winner,
    ...(mergedFiles !== undefined ? { files: mergedFiles } : {}),
    ...(mergedDriveFiles !== undefined ? { googleDriveFiles: mergedDriveFiles } : {}),
    googleDriveFileUrl: winner.googleDriveFileUrl || loser.googleDriveFileUrl,
    googleDriveFolderId: winner.googleDriveFolderId || loser.googleDriveFolderId,
    buktiPembayaran: winner.buktiPembayaran || loser.buktiPembayaran,
    bupotDriveUrl: winner.bupotDriveUrl || loser.bupotDriveUrl,
    bupotFileName: winner.bupotFileName || loser.bupotFileName,
    bupotNumber: winner.bupotNumber || loser.bupotNumber,
  };
};

export const mergeSubmissionsSafely = (
  lists: Submission[][],
  deletedIds?: string[]
): Submission[] => {
  const delSet = new Set(
    (deletedIds ?? getLocalDeletedSubmissionIds()).map((x) => String(x || '').toLowerCase().trim()).filter(Boolean)
  );
  const map = new Map<string, Submission>();

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || !item.id) continue;
      const idLower = String(item.id).toLowerCase().trim();
      if (delSet.has(idLower)) continue;
      const existing = map.get(idLower);
      if (!existing) {
        map.set(idLower, item);
      } else {
        map.set(idLower, pickRicherSubmission(existing, item));
      }
    }
  }

  return sortSubmissionsList(Array.from(map.values()));
};

// Single-flight deduplication for submissions collection reads per company
const inFlightSubmissionsLoadMap = new Map<string, Promise<{
  list: Submission[];
  ok: boolean;
  error?: string;
  errorCode?: string;
  totalCloudDocs?: number;
  skippedByCompany?: number;
  skippedDeleted?: number;
}>>();

// Safe loader from Cloud Firestore that returns explicit diagnostics instead of throwing or hanging
export const loadSubmissionsFromFirestoreSafe = async (
  companyId?: string
): Promise<{
  list: Submission[];
  ok: boolean;
  error?: string;
  errorCode?: string;
  totalCloudDocs?: number;
  skippedByCompany?: number;
  skippedDeleted?: number;
}> => {
  if (!isFirebaseConfigured() || !firestoreDb) {
    return {
      list: [],
      ok: false,
      error: 'Konfigurasi Firebase Firestore belum siap.',
      errorCode: 'not-configured'
    };
  }
  if (!hasAuthenticatedFirebaseUser()) {
    return {
      list: [],
      ok: false,
      error: 'Sesi login Firebase belum aktif.',
      errorCode: 'unauthenticated'
    };
  }
  if (isFirestoreQuotaExceeded()) {
    return {
      list: [],
      ok: false,
      error: 'Kuota harian Spark Firestore sedang cooldown sementara.',
      errorCode: 'resource-exhausted'
    };
  }
  if (isFirestoreInternalDegraded()) {
    return {
      list: [],
      ok: false,
      error: 'Stream Firestore SDK sedang dalam pemulihan sementara.',
      errorCode: 'internal-sdk-error'
    };
  }

  const targetComp = companyId ? normalizeCompanyKey(companyId) : '';
  const dedupeKey = targetComp || '__all__';
  const existingPromise = inFlightSubmissionsLoadMap.get(dedupeKey);
  if (existingPromise) {
    return existingPromise;
  }

  const path = 'submissions';
  const loadPromise = (async () => {
    try {
      const snapshot = await withTimeout(
        getDocs(collection(firestoreDb!, path)),
        12000,
        'Memuat voucher dari Firestore'
      );
      recordFirestoreReads(Math.max(1, snapshot.size));
      resetFirestorePermissionDenied();
      const delLower = new Set(getLocalDeletedSubmissionIds().map((x) => x.toLowerCase()));
      const list: Submission[] = [];
      let skippedDeleted = 0;
      let skippedByCompany = 0;

      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const mapped = mapFirestoreToSubmission(docSnap.id, data);
        const docIdLow = String(mapped.id || '').toLowerCase().trim();
        const dataIdLow = String(data?.id || '').toLowerCase().trim();
        const safeDataIdLow = dataIdLow ? sanitizeFirestoreDocId(dataIdLow).toLowerCase() : '';
        if (delLower.has(docIdLow) || (dataIdLow && delLower.has(dataIdLow)) || (safeDataIdLow && delLower.has(safeDataIdLow))) {
          skippedDeleted++;
          return;
        }
        const docComp = normalizeCompanyKey(data.companyId || data.company_id);

        if (!targetComp || docComp === targetComp) {
          list.push(mapped);
        } else {
          skippedByCompany++;
        }
      });

      const sorted = sortSubmissionsList(list);
      return {
        list: sorted,
        ok: true,
        totalCloudDocs: snapshot.size,
        skippedByCompany,
        skippedDeleted,
      };
    } catch (error: any) {
      markFirestoreQuotaExceeded(error);
      markFirestorePermissionDenied(error);
      markFirestoreInternalAssertion(error);
      const errorCode = isFirestoreInternalAssertionError(error)
        ? 'internal-sdk-error'
        : (error?.code || 'unknown');
      const errorMsg = error?.message || String(error);
      console.warn(`⚠️ [Firestore Safe Load] Gagal membaca koleksi "${path}" (${errorCode}):`, errorMsg);
      return {
        list: [],
        ok: false,
        error: errorMsg,
        errorCode
      };
    } finally {
      inFlightSubmissionsLoadMap.delete(dedupeKey);
    }
  })();

  inFlightSubmissionsLoadMap.set(dedupeKey, loadPromise);
  return loadPromise;
};

// Fetch submissions from Cloud Firestore with safe local cache fallback on error/empty
export const loadSubmissionsFromFirestore = async (companyId?: string): Promise<Submission[]> => {
  const res = await loadSubmissionsFromFirestoreSafe(companyId);
  const localBackup = loadAllLocalSubmissionsForCompany(companyId || 'nmsa');
  if (res.ok && res.list.length > 0) {
    return mergeSubmissionsSafely([localBackup, res.list]);
  }
  if (localBackup.length > 0) {
    return localBackup;
  }
  return res.list;
};

// Real-time Firestore snapshot subscription for submissions across all devices
export const subscribeToSubmissionsFromFirestore = (
  companyId: string = 'nmsa',
  onUpdate: (cloudSubmissions: Submission[]) => void,
  onError?: (err: any) => void
): (() => void) => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return () => {};
  }
  const targetComp = normalizeCompanyKey(companyId || 'nmsa');
  let isInitialSnapshot = true;

  try {
    const unsub = onSnapshot(
      collection(firestoreDb, 'submissions'),
      (snapshot) => {
        if (snapshot.empty && snapshot.metadata?.fromCache) {
          return;
        }
        const readUnits = isInitialSnapshot
          ? Math.max(1, snapshot.size)
          : Math.max(1, snapshot.docChanges().length);
        isInitialSnapshot = false;
        recordFirestoreReads(readUnits);

        const delLower = new Set(getLocalDeletedSubmissionIds().map((x) => x.toLowerCase()));
        const list: Submission[] = [];
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          const mapped = mapFirestoreToSubmission(docSnap.id, data);
          const docIdLow = String(mapped.id || '').toLowerCase().trim();
          const dataIdLow = String(data?.id || '').toLowerCase().trim();
          const safeDataIdLow = dataIdLow ? sanitizeFirestoreDocId(dataIdLow).toLowerCase() : '';
          if (delLower.has(docIdLow) || (dataIdLow && delLower.has(dataIdLow)) || (safeDataIdLow && delLower.has(safeDataIdLow))) return;
          const docComp = normalizeCompanyKey(data.companyId || data.company_id);
          if (!targetComp || docComp === targetComp) {
            list.push(mapped);
          }
        });

        const sorted = sortSubmissionsList(list);
        onUpdate(sorted);
      },
      (err: any) => {
        markFirestoreQuotaExceeded(err);
        markFirestorePermissionDenied(err);
        markFirestoreInternalAssertion(err);
        console.warn('⚠️ Realtime listener submissions notice:', err?.message || err);
        if (onError) onError(err);
      }
    );
    return unsub;
  } catch (err) {
    markFirestoreInternalAssertion(err);
    console.warn('Failed to subscribe to submissions:', err);
    return () => {};
  }
};

// Fetch single submission from Firestore by its ID
export const getSubmissionFromFirestore = async (docId: string): Promise<Submission | null> => {
  if (!isFirebaseConfigured() || !firestoreDb) return null;
  try {
    const docRef = doc(firestoreDb, 'submissions', docId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return mapFirestoreToSubmission(snap.id, snap.data());
    }

    // Secondary fallback: query by field 'kode' or 'id'
    try {
      const qKode = query(collection(firestoreDb, 'submissions'), where('kode', '==', docId), limit(1));
      const snapKode = await getDocs(qKode);
      if (!snapKode.empty) {
        const first = snapKode.docs[0];
        return mapFirestoreToSubmission(first.id, first.data());
      }
    } catch (_) {}

    try {
      const qId = query(collection(firestoreDb, 'submissions'), where('id', '==', docId), limit(1));
      const snapId = await getDocs(qId);
      if (!snapId.empty) {
        const first = snapId.docs[0];
        return mapFirestoreToSubmission(first.id, first.data());
      }
    } catch (_) {}
  } catch (err) {
    console.warn('Error fetching single submission:', err);
  }
  return null;
};

// ═════════ IN-MEMORY FIRESTORE QUEUE (NON-VOUCHER COLLECTIONS ONLY) ═════════

export interface FirestoreQueueItem {
  id: string; // unique key: `${path}/${docId}`
  path: string;
  docId: string;
  payload: any;
  addedAt: number;
  retries: number;
  description?: string;
}

let firestoreWriteQueue: FirestoreQueueItem[] = [];
let isProcessingFirestoreQueue = false;
let queueFlushTimer: any = null;

const loadPersistedFirestoreQueue = (): FirestoreQueueItem[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('NUSANTARA_FIRESTORE_WRITE_QUEUE');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item: any) => item?.path && item.path !== 'submissions');
      }
    }
  } catch (e) {}
  return [];
};

const persistFirestoreQueue = () => {
  if (typeof window === 'undefined') return;
  try {
    const nonSub = firestoreWriteQueue.filter(item => item.path !== 'submissions');
    if (nonSub.length === 0) {
      localStorage.removeItem('NUSANTARA_FIRESTORE_WRITE_QUEUE');
    } else {
      localStorage.setItem('NUSANTARA_FIRESTORE_WRITE_QUEUE', JSON.stringify(nonSub));
    }
  } catch (e) {}
};

if (typeof window !== 'undefined') {
  firestoreWriteQueue = loadPersistedFirestoreQueue();
}

export const getPendingFirestoreSyncCount = (): number => {
  return firestoreWriteQueue.length;
};

export const isFirestoreSyncing = (): boolean => {
  return isProcessingFirestoreQueue;
};

export const notifyFirestoreQueueStatus = (isSyncing: boolean = isProcessingFirestoreQueue) => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('firestore-queue-status', {
      detail: {
        pendingCount: firestoreWriteQueue.length,
        isSyncing
      }
    }));
  }
};

export const removeFromFirestoreQueue = (path: string, docId: string): void => {
  const key = `${path}/${docId}`;
  const beforeLen = firestoreWriteQueue.length;
  firestoreWriteQueue = firestoreWriteQueue.filter(item => item.id !== key);
  if (firestoreWriteQueue.length !== beforeLen) {
    persistFirestoreQueue();
    notifyFirestoreQueueStatus();
  }
};

export const enqueueFirestoreWrite = (
  path: string, 
  docId: string, 
  payload: any, 
  description?: string
): void => {
  // Voucher 'submissions' writes are always direct-only to Firestore (no temporary local queue)
  const ALLOWED_COLLECTIONS = ['npwp_records', 'attendance', 'workers'];
  if (!ALLOWED_COLLECTIONS.includes(path)) {
    return;
  }

  const key = `${path}/${docId}`;
  const now = Date.now();

  const existingIdx = firestoreWriteQueue.findIndex(item => item.id === key);
  const newItem: FirestoreQueueItem = {
    id: key,
    path,
    docId,
    payload,
    addedAt: now,
    retries: 0,
    description: description || `Write to ${key}`
  };

  if (existingIdx !== -1) {
    firestoreWriteQueue[existingIdx] = newItem;
  } else {
    firestoreWriteQueue.push(newItem);
  }

  persistFirestoreQueue();
  notifyFirestoreQueueStatus();

  if (isFirestoreQuotaExceeded()) {
    return;
  }

  if (!queueFlushTimer) {
    queueFlushTimer = setTimeout(() => {
      queueFlushTimer = null;
      flushFirestoreQueue().catch(() => {});
    }, 80);
  }
};

export const flushFirestoreQueue = async (): Promise<{ processed: number; remaining: number }> => {
  if (isProcessingFirestoreQueue) {
    return { processed: 0, remaining: firestoreWriteQueue.length };
  }

  if (firestoreWriteQueue.length === 0) {
    return { processed: 0, remaining: 0 };
  }

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser()) {
    return { processed: 0, remaining: firestoreWriteQueue.length };
  }

  if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return { processed: 0, remaining: firestoreWriteQueue.length };
  }

  isProcessingFirestoreQueue = true;
  notifyFirestoreQueueStatus(true);
  let processed = 0;

  try {
    await flushPendingFirestoreDeletes().catch(() => {});
    while (firestoreWriteQueue.length > 0) {
      if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
        break;
      }

      const item = firestoreWriteQueue[0];
      try {
        const docRef = doc(firestoreDb, item.path, item.docId);
        await withTimeout(setDoc(docRef, item.payload, { merge: true }), 10000, `Simpan antrean ${item.id}`);
        
        firestoreWriteQueue.shift();
        processed++;
        recordFirestoreWrites(1);
        persistFirestoreQueue();
        notifyFirestoreQueueStatus(true);
      } catch (err: any) {
        console.warn(`[Firestore Queue] Gagal sinkronisasi data ${item.id}:`, err?.message || err);
        markFirestoreQuotaExceeded(err);
        markFirestorePermissionDenied(err);
        markFirestoreInternalAssertion(err);
        
        item.retries = (item.retries || 0) + 1;
        persistFirestoreQueue();
        break;
      }
    }
  } finally {
    isProcessingFirestoreQueue = false;
    notifyFirestoreQueueStatus(false);
  }

  return { processed, remaining: firestoreWriteQueue.length };
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    flushPendingFirestoreDeletes().catch(() => {});
    flushFirestoreQueue().catch(() => {});
  });
}

// Put/Save single submission DIRECTLY to Cloud Firestore
export const saveSubmissionToFirestore = async (
  submission: Submission, 
  userCompanyId: string = 'nmsa',
  userCompanyName: string = 'PT Nusantara Mineral Sukses Abadi',
  _options?: { waitForCloudAck?: boolean }
): Promise<{ syncedToCloud: boolean; error?: string }> => {
  removeLocalDeletedSubmissionId(submission.id);
  const cleanComp = normalizeCompanyKey(submission.companyId || userCompanyId || activeCompanyId);
  const stampedSubmission: Submission = {
    ...submission,
    companyId: cleanComp,
    companyName: submission.companyName || userCompanyName,
    updatedAt: new Date().toISOString()
  };

  const path = 'submissions';
  const fPayload = mapSubmissionToFirestore(
    stampedSubmission, 
    currentUser?.email || LOCKED_FIREBASE_AUTH_EMAIL, 
    currentUser?.uid || 'pwsDJv3bKHQamy89PDaAeCoZQcU2',
    cleanComp,
    userCompanyName
  );
  const cleanedPayload = cleanUndefined(fPayload);
  const safeDocId = sanitizeFirestoreDocId(stampedSubmission.id);

  if (!isFirebaseConfigured() || !firestoreDb) {
    return {
      syncedToCloud: false,
      error: 'Konfigurasi Firebase Firestore belum aktif.'
    };
  }

  if (!hasAuthenticatedFirebaseUser()) {
    return {
      syncedToCloud: false,
      error: 'Sesi login Firebase Auth belum aktif. Silakan login terlebih dahulu.'
    };
  }

  if (isFirestoreQuotaExceeded()) {
    return {
      syncedToCloud: false,
      error: 'Kuota Firestore sedang cooldown sementara. Coba lagi sebentar atau klik Sinkron Cloud.'
    };
  }
  if (isFirestoreInternalDegraded()) {
    return {
      syncedToCloud: false,
      error: 'Koneksi Firestore SDK sedang dipulihkan sementara. Data aman di penyimpanan lokal/server.'
    };
  }

  try {
    await withTimeout(setDoc(doc(firestoreDb, path, safeDocId), cleanedPayload, { merge: true }), 12000, 'Simpan voucher ke Firestore');
    recordFirestoreWrites(1);
    resetFirestorePermissionDenied();
    console.log(`☁️ [Firestore Direct] Voucher ${stampedSubmission.kode || stampedSubmission.id} langsung tersimpan ke Firebase Firestore.`);
    return { syncedToCloud: true };
  } catch (error: any) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    markFirestoreInternalAssertion(error);
    const msg = error?.message || String(error);
    console.warn(`⚠️ [Firestore Direct] Gagal menyimpan voucher (${safeDocId}):`, msg);
    return { syncedToCloud: false, error: msg };
  }
};

// Batch save/update multiple submissions DIRECTLY in Firestore
export const saveSubmissionsBatchToFirestore = async (
  submissions: Submission[],
  userCompanyId: string = 'nmsa',
  userCompanyName: string = 'PT Nusantara Mineral Sukses Abadi'
): Promise<{ success: boolean; count: number; error?: string }> => {
  if (submissions.length === 0) {
    return { success: true, count: 0 };
  }

  const cleanComp = normalizeCompanyKey(userCompanyId || activeCompanyId || 'nmsa');

  if (!isFirebaseConfigured() || !firestoreDb) {
    return { success: false, count: 0, error: 'Firebase Firestore belum terhubung.' };
  }
  if (!hasAuthenticatedFirebaseUser()) {
    return { success: false, count: 0, error: 'Sesi login Firebase Auth belum aktif. Silakan login ulang.' };
  }
  if (isFirestoreQuotaExceeded()) {
    return { success: false, count: 0, error: 'Kuota Firestore sedang cooldown sementara.' };
  }
  if (isFirestoreInternalDegraded()) {
    return { success: false, count: 0, error: 'Stream Firestore SDK sedang dalam pemulihan sementara.' };
  }

  const BATCH_SIZE = 400;
  let totalSaved = 0;
  let lastError = '';

  for (let i = 0; i < submissions.length; i += BATCH_SIZE) {
    if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) break;
    const chunk = submissions.slice(i, i + BATCH_SIZE);
    const batch = writeBatch(firestoreDb);

    for (const sub of chunk) {
      const fPayload = mapSubmissionToFirestore(
        sub,
        currentUser?.email || LOCKED_FIREBASE_AUTH_EMAIL,
        currentUser?.uid || 'pwsDJv3bKHQamy89PDaAeCoZQcU2',
        normalizeCompanyKey(sub.companyId || cleanComp),
        sub.companyName || userCompanyName
      );
      const cleaned = cleanUndefined(fPayload);
      const docId = sanitizeFirestoreDocId(sub.id);
      const subRef = doc(firestoreDb, 'submissions', docId);
      batch.set(subRef, cleaned, { merge: true });
    }

    try {
      await withTimeout(batch.commit(), 15000, 'Upload batch voucher ke Firestore');
      totalSaved += chunk.length;
      recordFirestoreWrites(chunk.length);
      resetFirestorePermissionDenied();
      console.log(`☁️ Batch saved ${chunk.length} submissions directly to Firestore.`);
    } catch (err: any) {
      lastError = err?.message || String(err);
      markFirestoreQuotaExceeded(err);
      markFirestoreInternalAssertion(err);
      if (isFirestorePermissionError(err)) {
        markFirestorePermissionDenied(err);
        break;
      }
      if (isFirestoreInternalDegraded() || err?.code === 'deadline-exceeded') {
        break;
      }
      console.warn('Batch write fallback -> trying per-document direct writes for chunk:', err);
      for (const sub of chunk) {
        if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) break;
        const payload = cleanUndefined(
          mapSubmissionToFirestore(
            sub,
            currentUser?.email || LOCKED_FIREBASE_AUTH_EMAIL,
            currentUser?.uid || 'pwsDJv3bKHQamy89PDaAeCoZQcU2',
            normalizeCompanyKey(sub.companyId || cleanComp),
            sub.companyName || userCompanyName
          )
        );
        const docId = sanitizeFirestoreDocId(sub.id);
        try {
          if (!isFirestoreQuotaExceeded()) {
            await withTimeout(setDoc(doc(firestoreDb, 'submissions', docId), payload, { merge: true }), 8000, `Simpan voucher ${docId}`);
            totalSaved += 1;
            recordFirestoreWrites(1);
          }
        } catch (docErr: any) {
          lastError = docErr?.message || String(docErr);
          markFirestoreQuotaExceeded(docErr);
          markFirestorePermissionDenied(docErr);
          markFirestoreInternalAssertion(docErr);
          console.warn(`⚠️ Gagal simpan individu voucher ${sub.kode || docId}:`, docErr);
          if (isFirestorePermissionError(docErr) || isFirestoreInternalDegraded()) break;
        }
      }
    }
  }

  return { success: totalSaved > 0, count: totalSaved, error: totalSaved === 0 ? lastError : undefined };
};

// Restore backup submissions into Cloud Firestore
export const restoreSubmissionsToFirestore = async (
  submissions: Submission[],
  companyId: string = 'nmsa',
  companyName: string = 'PT Nusantara Mineral Sukses Abadi'
): Promise<{ successCount: number; total: number; error?: string }> => {
  resetFirestorePermissionDenied();
  await resetFirestoreQuotaCooldown().catch(() => {});
  const targetComp = normalizeCompanyKey(companyId || 'nmsa');
  const validSubs = (submissions || []).filter((s) => s && s.id);
  const res = await saveSubmissionsBatchToFirestore(validSubs, targetComp, companyName);
  return {
    successCount: res.count,
    total: validSubs.length,
    error: res.error
  };
};

// Cloud loader with safe fallback
export const reconcileSubmissionsWithCloud = async (
  companyId: string = 'nmsa',
  _companyName: string = 'PT Nusantara Mineral Sukses Abadi',
  options?: { forceResetQuota?: boolean; localSnapshot?: Submission[] }
): Promise<{
  merged: Submission[];
  uploadedCount: number;
  cloudCount: number;
  deletedIds: string[];
  usedOfflineFallback: boolean;
}> => {
  const cleanComp = normalizeCompanyKey(companyId || 'nmsa');

  if (options?.forceResetQuota) {
    await resetFirestoreQuotaCooldown();
  }

  const localFallback = options?.localSnapshot && options.localSnapshot.length > 0
    ? options.localSnapshot
    : loadAllLocalSubmissionsForCompany(cleanComp);

  if (!isFirebaseConfigured() || !firestoreDb || isFirestoreQuotaExceeded()) {
    return {
      merged: localFallback,
      uploadedCount: 0,
      cloudCount: 0,
      deletedIds: getLocalDeletedSubmissionIds(),
      usedOfflineFallback: true
    };
  }

  try {
    const safeRes = await loadSubmissionsFromFirestoreSafe(cleanComp);
    return {
      merged: safeRes.ok && safeRes.list.length > 0 ? safeRes.list : localFallback,
      uploadedCount: 0,
      cloudCount: safeRes.list.length,
      deletedIds: getLocalDeletedSubmissionIds(),
      usedOfflineFallback: !safeRes.ok
    };
  } catch (err) {
    console.warn('⚠️ [Firestore Direct] Gagal memuat data langsung dari Firestore:', err);
    return {
      merged: localFallback,
      uploadedCount: 0,
      cloudCount: 0,
      deletedIds: getLocalDeletedSubmissionIds(),
      usedOfflineFallback: true
    };
  }
};

// Delete single submission directly from Firestore (by doc ID, sanitized ID, and matching field `id`) and record tombstone
export const deleteSubmissionFromFirestore = async (
  id: string
): Promise<{
  deletedFromCloud: boolean;
  deletedDocIds: string[];
  queuedForRetry?: boolean;
  error?: string;
}> => {
  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { deletedFromCloud: false, deletedDocIds: [], error: 'ID transaksi tidak valid.' };
  }

  addLocalDeletedSubmissionId(cleanId);

  if (!isFirebaseConfigured() || !firestoreDb) {
    addPendingFirestoreDeleteId(cleanId);
    return {
      deletedFromCloud: false,
      deletedDocIds: [],
      queuedForRetry: true,
      error: 'Konfigurasi Firebase Firestore belum siap.'
    };
  }

  if (!hasAuthenticatedFirebaseUser()) {
    addPendingFirestoreDeleteId(cleanId);
    return {
      deletedFromCloud: false,
      deletedDocIds: [],
      queuedForRetry: true,
      error: 'Sesi login Firebase Auth belum aktif.'
    };
  }

  if (isFirestoreQuotaExceeded()) {
    addPendingFirestoreDeleteId(cleanId);
    return {
      deletedFromCloud: false,
      deletedDocIds: [],
      queuedForRetry: true,
      error: 'Kuota Firestore sedang cooldown sementara.'
    };
  }
  if (isFirestoreInternalDegraded()) {
    addPendingFirestoreDeleteId(cleanId);
    return {
      deletedFromCloud: false,
      deletedDocIds: [],
      queuedForRetry: true,
      error: 'Koneksi Firestore SDK sedang dipulihkan sementara.'
    };
  }

  const path = 'submissions';
  const safeId = sanitizeFirestoreDocId(cleanId);
  const candidateDocIds = new Set<string>([cleanId]);
  if (safeId && safeId !== cleanId) {
    candidateDocIds.add(safeId);
  }

  // Also check if any legacy Firestore doc has auto-generated docSnap.id with field data.id === cleanId
  try {
    const qByFieldId = query(collection(firestoreDb, path), where('id', '==', cleanId));
    const fieldSnap = await withTimeout(getDocs(qByFieldId), 6000, `Cari dokumen Firestore ${cleanId}`);
    fieldSnap.forEach((docSnap) => {
      if (docSnap.id) {
        candidateDocIds.add(docSnap.id);
        addLocalDeletedSubmissionId(docSnap.id);
      }
    });
  } catch (_) {
    // Non-fatal; proceed with direct doc IDs
  }

  const deletedDocIds: string[] = [];
  let lastErrorMsg = '';
  let anyFailed = false;

  for (const targetDocId of Array.from(candidateDocIds)) {
    try {
      await withTimeout(deleteDoc(doc(firestoreDb, path, targetDocId)), 10000, `Hapus voucher ${targetDocId}`);
      deletedDocIds.push(targetDocId);
    } catch (error: any) {
      anyFailed = true;
      lastErrorMsg = error?.message || String(error);
      markFirestoreQuotaExceeded(error);
      markFirestorePermissionDenied(error);
      markFirestoreInternalAssertion(error);
      console.warn(`⚠️ Gagal menghapus dokumen Firestore ${path}/${targetDocId}:`, lastErrorMsg);
    }
  }

  if (!anyFailed && deletedDocIds.length > 0) {
    recordFirestoreDeletes(deletedDocIds.length);
    resetFirestorePermissionDenied();
    removePendingFirestoreDeleteId(cleanId);
    deletedDocIds.forEach((dId) => removePendingFirestoreDeleteId(dId));
    console.log(`☁️ Submission ${cleanId} deleted directly from Firestore (${deletedDocIds.join(', ')}).`);
    return { deletedFromCloud: true, deletedDocIds };
  }

  const isPermErr = isFirestorePermissionDenied();
  if (!isPermErr) {
    addPendingFirestoreDeleteId(cleanId);
  }
  return {
    deletedFromCloud: false,
    deletedDocIds,
    queuedForRetry: !isPermErr,
    error: lastErrorMsg || 'Gagal menghapus dokumen di Cloud Firestore.'
  };
};

export const flushPendingFirestoreDeletes = async (): Promise<{ deletedCount: number; remainingCount: number }> => {
  const pendingIds = getPendingFirestoreDeleteIds();
  if (pendingIds.length === 0) return { deletedCount: 0, remainingCount: 0 };
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return { deletedCount: 0, remainingCount: pendingIds.length };
  }

  let deletedCount = 0;
  for (const id of pendingIds) {
    if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) break;
    const res = await deleteSubmissionFromFirestore(id);
    if (res.deletedFromCloud) {
      deletedCount++;
    } else if (!res.queuedForRetry) {
      break;
    }
  }
  return { deletedCount, remainingCount: getPendingFirestoreDeleteIds().length };
};

// Fetch activity logs (stored locally to conserve daily free Firestore quota)
export const loadActivityLogsFromFirestore = async (_companyId?: string): Promise<ActivityLog[]> => {
  try {
    const stored = localStorage.getItem('NUSANTARA_ACTIVITY_LOGS');
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
};

// Push a single activity log to local cache (saved locally to conserve daily Firestore quota)
export const saveActivityLogToFirestore = async (
  action: string,
  details: string,
  category: 'info' | 'success' | 'warning' = 'info',
  submissionId?: string,
  submissionCode?: string,
  userProfile?: any
): Promise<void> => {
  const logId = `log-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
  const timestamp = new Date().toISOString();
  
  const activeUser = currentUser;
  const userId = activeUser?.uid || 'anonymous';
  const userEmail = activeUser?.email || 'offline_user';
  const userName = userProfile?.fullName || activeUser?.email?.split('@')[0] || 'Sistem';

  const logPayload: ActivityLog = {
    id: logId,
    timestamp,
    userId,
    userEmail,
    userName,
    action,
    details,
    category,
    submissionId: submissionId || '',
    submissionCode: submissionCode || ''
  };

  // Cache to local storage list
  try {
    const stored = localStorage.getItem('NUSANTARA_ACTIVITY_LOGS');
    const list: ActivityLog[] = stored ? JSON.parse(stored) : [];
    const updatedList = [logPayload, ...list].slice(0, 500); // limit to latest 500 logs to prevent overflow
    localStorage.setItem('NUSANTARA_ACTIVITY_LOGS', JSON.stringify(updatedList));
  } catch (e) {
    console.warn('Failed to save log to localStorage:', e);
  }
};

export const mergeNpwpListsSafely = (
  primary: NpwpRecord[],
  secondary: NpwpRecord[],
  deletedIds: string[]
): NpwpRecord[] => {
  const delSet = new Set(deletedIds.map((x) => String(x || '').trim()).filter(Boolean));
  const map = new Map<string, NpwpRecord>();
  (secondary || []).forEach((r) => {
    if (r && r.id && !delSet.has(r.id)) map.set(r.id, r);
  });
  (primary || []).forEach((r) => {
    if (r && r.id && !delSet.has(r.id)) {
      const existing = map.get(r.id);
      if (!existing) {
        map.set(r.id, r);
      } else {
        const existingTs = Date.parse((existing as any).updatedAt || existing.createdAt || '') || 0;
        const primaryTs = Date.parse((r as any).updatedAt || r.createdAt || '') || 0;
        map.set(r.id, primaryTs >= existingTs ? r : existing);
      }
    }
  });
  return Array.from(map.values());
};

const readLocalNpwpBackup = (delSet: Set<string>): NpwpRecord[] => {
  try {
    const stored = localStorage.getItem('npwp_records_v1');
    const parsed: NpwpRecord[] = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed)
      ? parsed.filter((r) => r && r.id && !delSet.has(r.id))
      : [];
  } catch {
    return [];
  }
};

const NPWP_CACHE_HYDRATED_KEY = 'nmsa_npwp_firebase_hydrated_v1';

// Fetch NPWP Records Cache-First (read from cache if populated; query Firestore only when cache is empty or forceRefresh=true)
export const loadNpwpRecordsFromFirestore = async (forceRefresh: boolean = false): Promise<NpwpRecord[]> => {
  const deletedList = getDeletedNpwpIds();
  const delSet = new Set(deletedList);
  const localRecords = readLocalNpwpBackup(delSet);
  const isHydrated = (() => {
    try {
      return localStorage.getItem(NPWP_CACHE_HYDRATED_KEY) === '1';
    } catch {
      return false;
    }
  })();

  if (!forceRefresh && localRecords.length > 0 && isHydrated) {
    return localRecords;
  }

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return localRecords;
  }

  const path = 'npwp_records';
  try {
    const snapshot = await withTimeout(getDocs(collection(firestoreDb, path)), 10000, 'Memuat data NPWP');
    recordFirestoreReads(snapshot.size || 1);
    const cloudList: NpwpRecord[] = [];
    const cloudIds = new Set<string>();
    
    snapshot.forEach(docSnap => {
      const data = docSnap.data();
      const docId = docSnap.id || data?.id;
      if (data && data.companyName && docId && !delSet.has(docId)) {
        cloudIds.add(docId);
        cloudList.push({
          id: docId,
          companyName: data.companyName,
          npwpNumber: data.npwpNumber || '',
          address: data.address || '',
          kppName: data.kppName || '',
          taxStatus: data.taxStatus || 'PKP',
          contactPerson: data.contactPerson || '',
          notes: data.notes || '',
          createdAt: data.createdAt || new Date().toISOString(),
          ...(data.updatedAt ? { updatedAt: data.updatedAt } : {})
        });
      }
    });
    
    // If collection was empty, check company doc snapshot
    if (cloudList.length === 0) {
      try {
        const compSnap = await withTimeout(getDoc(doc(firestoreDb, 'companies', 'nmsa')), 6000, 'Baca company NPWP');
        recordFirestoreReads(1);
        if (compSnap.exists()) {
          const compData = compSnap.data();
          if (compData && Array.isArray(compData.npwpRecords) && compData.npwpRecords.length > 0) {
            compData.npwpRecords.forEach((r: any) => {
              if (r && r.companyName && r.id && !delSet.has(r.id)) cloudList.push(r);
            });
          }
        }
      } catch (compErr) {
        console.warn('Fallback reading company doc NPWP:', compErr);
      }
    }

    let merged = mergeNpwpListsSafely(cloudList, localRecords, deletedList);

    // Tertiary fallback: check server endpoint if still empty
    if (merged.length === 0) {
      try {
        const srvRes = await fetch('/api/npwp/firebase-restore');
        if (srvRes.ok) {
          const srvData = await srvRes.json();
          if (srvData && Array.isArray(srvData.npwpRecords) && srvData.npwpRecords.length > 0) {
            merged = mergeNpwpListsSafely(srvData.npwpRecords, localRecords, deletedList);
          }
        }
      } catch {}
    }

    // Push any local/recovered NPWP records not yet stored in npwp_records collection
    const unsyncedToCloud = merged.filter((rec) => rec && rec.id && !cloudIds.has(rec.id) && !delSet.has(rec.id));
    if (unsyncedToCloud.length > 0 && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
      try {
        const batch = writeBatch(firestoreDb);
        unsyncedToCloud.slice(0, 400).forEach((rec) => {
          batch.set(doc(firestoreDb!, path, rec.id), cleanUndefined({
            ...rec,
            createdAt: rec.createdAt || new Date().toISOString(),
            updatedAt: rec.updatedAt || rec.createdAt || new Date().toISOString(),
          }), { merge: true });
        });
        await batch.commit();
        recordFirestoreWrites(Math.min(unsyncedToCloud.length, 400));
        console.log(`☁️ [NPWP Firestore] ${unsyncedToCloud.length} data NPWP disinkronkan ke koleksi npwp_records.`);
      } catch (backfillErr) {
        markFirestoreQuotaExceeded(backfillErr);
        markFirestorePermissionDenied(backfillErr);
        console.warn('NPWP Firestore backfill skipped:', backfillErr);
      }
    }

    if (merged.length > 0) {
      localStorage.setItem('npwp_records_v1', JSON.stringify(merged));
    }
    try {
      localStorage.setItem(NPWP_CACHE_HYDRATED_KEY, '1');
    } catch (_) {}
    return merged;
  } catch (error) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    markFirestoreInternalAssertion(error);
    if (!isFirestorePermissionError(error)) {
      console.warn('Gagal memuat data NPWP dari Firestore:', error);
    }
    return localRecords;
  }
};

// Real-time Cloud Firestore subscription for NPWP records
export const subscribeToNpwpRecordsFromFirestore = (
  onUpdate: (records: NpwpRecord[]) => void
): (() => void) => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) return () => {};
  try {
    const unsub = onSnapshot(collection(firestoreDb, 'npwp_records'), (snapshot) => {
      if (snapshot.empty && snapshot.metadata?.fromCache) {
        return;
      }
      const deletedList = getDeletedNpwpIds();
      const delSet = new Set(deletedList);
      const localRecords = readLocalNpwpBackup(delSet);

      if (snapshot.empty) {
        if (delSet.size > 0) {
          localStorage.setItem('npwp_records_v1', JSON.stringify(localRecords));
          onUpdate(localRecords);
        }
        return;
      }

      const list: NpwpRecord[] = [];
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const docId = docSnap.id || data?.id;
        if (data && data.companyName && docId && !delSet.has(docId)) {
          list.push({
            id: docId,
            companyName: data.companyName,
            npwpNumber: data.npwpNumber || '',
            address: data.address || '',
            kppName: data.kppName || '',
            taxStatus: data.taxStatus || 'PKP',
            contactPerson: data.contactPerson || '',
            notes: data.notes || '',
            createdAt: data.createdAt || new Date().toISOString(),
            ...(data.updatedAt ? { updatedAt: data.updatedAt } : {})
          });
        }
      });

      const merged = mergeNpwpListsSafely(list, localRecords, deletedList);
      localStorage.setItem('npwp_records_v1', JSON.stringify(merged));
      onUpdate(merged);
    }, (error) => {
      markFirestoreQuotaExceeded(error);
      markFirestorePermissionDenied(error);
      markFirestoreInternalAssertion(error);
      if (!isFirestorePermissionError(error)) {
        console.warn('Real-time listener notice for npwp_records:', error);
      }
    });
    return unsub;
  } catch (err) {
    markFirestoreInternalAssertion(err);
    console.warn('Failed to subscribe to npwp_records:', err);
    return () => {};
  }
};

// Save single NPWP record to Firestore (hemat kuota Spark Plan - hanya 1 penulisan dokumen spesifik)
export const saveSingleNpwpRecordToFirestore = async (
  record: NpwpRecord
): Promise<{ savedToFirestore: boolean; error?: string }> => {
  if (!record || !record.id) return { savedToFirestore: false, error: 'ID NPWP tidak valid' };

  const nowIso = new Date().toISOString();
  const normalizedRecord: NpwpRecord = {
    ...record,
    createdAt: record.createdAt || nowIso,
    updatedAt: record.updatedAt || nowIso,
  };

  // Hapus dari daftar tombstone jika record disimpan ulang
  try {
    const nextDeleted = getDeletedNpwpIds().filter((x) => x !== record.id);
    localStorage.setItem(DELETED_NPWP_KEY, JSON.stringify(nextDeleted));
  } catch (_) {}

  // 1. Update localStorage segera
  try {
    const stored = localStorage.getItem('npwp_records_v1');
    let list: NpwpRecord[] = stored ? JSON.parse(stored) : [];
    const idx = list.findIndex(r => r.id === normalizedRecord.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...normalizedRecord, updatedAt: nowIso };
    } else {
      list.unshift(normalizedRecord);
    }
    localStorage.setItem('npwp_records_v1', JSON.stringify(list));
    localStorage.setItem(NPWP_CACHE_HYDRATED_KEY, '1');

    // 2. Persist to server unified-storage
    fetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ npwpRecords: list })
    }).catch(() => {});
  } catch (_) {}

  // 3. Write ONLY single document to Firestore (hanya 1 penulisan)
  if (!isFirebaseConfigured() || !firestoreDb) {
    return { savedToFirestore: false, error: 'Firebase belum terkonfigurasi.' };
  }
  if (!hasAuthenticatedFirebaseUser()) {
    return { savedToFirestore: false, error: 'Sesi login Firebase belum aktif.' };
  }
  if (isFirestoreQuotaExceeded()) {
    return { savedToFirestore: false, error: 'Kuota harian Firestore sedang penuh (tersimpan lokal & server).' };
  }
  if (isFirestorePermissionDenied()) {
    return { savedToFirestore: false, error: 'Izin akses Firestore ditolak.' };
  }

  const path = 'npwp_records';
  try {
    await setDoc(doc(firestoreDb, path, normalizedRecord.id), cleanUndefined(normalizedRecord), { merge: true });
    recordFirestoreWrites(1);
    console.log(`☁️ [NPWP Firestore] Dokumen NPWP "${normalizedRecord.companyName}" (${normalizedRecord.id}) berhasil disimpan ke Firestore.`);
    return { savedToFirestore: true };
  } catch (error: any) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    if (!isFirestorePermissionError(error)) {
      console.warn('Gagal menyimpan single NPWP ke Firestore:', error);
    }
    return { savedToFirestore: false, error: error?.message || 'Gagal menulis dokumen ke Firestore' };
  }
};

// Save all or single NPWP Record to Firestore & sync everywhere
export const saveNpwpRecordsToFirestore = async (
  records: NpwpRecord[]
): Promise<{ savedToFirestore: boolean; count: number; error?: string }> => {
  try {
    localStorage.setItem('npwp_records_v1', JSON.stringify(records));
    localStorage.setItem(NPWP_CACHE_HYDRATED_KEY, '1');
  } catch (e) {
    console.warn('Gagal menyimpan NPWP ke localStorage:', e);
  }

  // 1. Persist to server /api/unified-storage & /api/npwp/firebase-sync
  try {
    fetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ npwpRecords: records })
    }).catch(() => {});
  } catch {}

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser()) {
    return { savedToFirestore: false, count: 0, error: 'Sesi Firebase belum siap.' };
  }
  if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) {
    return { savedToFirestore: false, count: 0, error: 'Batas kuota atau izin Firestore tercapai.' };
  }

  const path = 'npwp_records';
  try {
    // 2. Save records in npwp_records collection (batch for efficiency, breaks cleanly on first permission/quota error)
    const validRecords = (records || []).filter((r) => r && r.id);
    if (validRecords.length === 0) return { savedToFirestore: true, count: 0 };

    const batch = writeBatch(firestoreDb);
    const slice = validRecords.slice(0, 400);
    slice.forEach((rec) => {
      batch.set(doc(firestoreDb!, path, rec.id), cleanUndefined({
        ...rec,
        createdAt: rec.createdAt || new Date().toISOString(),
        updatedAt: rec.updatedAt || rec.createdAt || new Date().toISOString(),
      }), { merge: true });
    });
    await batch.commit();
    recordFirestoreWrites(slice.length);
    console.log(`☁️ ${slice.length} NPWP records synced to Firestore.`);
    return { savedToFirestore: true, count: slice.length };
  } catch (error: any) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    if (!isFirestorePermissionError(error)) {
      console.warn('Gagal menyimpan NPWP ke Firestore:', error);
    }
    return { savedToFirestore: false, count: 0, error: error?.message || 'Gagal batch simpan NPWP' };
  }
};


// Save Accurate Petty Cash Mappings to localStorage (Firestore writes disabled to conserve daily free quota)
export const saveAccurateMappingToFirestore = async (mappingData: any): Promise<void> => {
  const docId = mappingData.id || `acc-map-${Date.now()}`;
  const payload = {
    ...mappingData,
    id: docId,
    updatedAt: new Date().toISOString()
  };

  try {
    const existingRaw = localStorage.getItem('accurate_mapped_reports_v1');
    const existingList = existingRaw ? JSON.parse(existingRaw) : [];
    const updatedList = [payload, ...existingList.filter((item: any) => item.id !== docId)];
    localStorage.setItem('accurate_mapped_reports_v1', JSON.stringify(updatedList));
  } catch (e) {
    console.warn('Gagal menyimpan pemetaan Accurate ke localStorage:', e);
  }
};

// Delete Accurate Petty Cash Mapping from localStorage
export const deleteAccurateMappingFromFirestore = async (id: string): Promise<void> => {
  try {
    const stored = localStorage.getItem('accurate_mapped_reports_v1');
    if (stored) {
      const list = JSON.parse(stored);
      const filtered = list.filter((item: any) => item.id !== id);
      localStorage.setItem('accurate_mapped_reports_v1', JSON.stringify(filtered));
    }
  } catch (e) {
    console.warn('Gagal menghapus pemetaan Accurate dari localStorage:', e);
  }
};

// Load Accurate Petty Cash Mappings from localStorage
export const loadAccurateMappingsFromFirestore = async (): Promise<any[]> => {
  try {
    const stored = localStorage.getItem('accurate_mapped_reports_v1');
    const list = stored ? JSON.parse(stored) : [];
    list.sort((a: any, b: any) => {
      const timeA = new Date(a.updatedAt || a.savedAt || 0).getTime();
      const timeB = new Date(b.updatedAt || b.savedAt || 0).getTime();
      return timeB - timeA;
    });
    return list;
  } catch {
    return [];
  }
};

// Save Absen Harian NMSA records & weekly reports to localStorage (central attendance is in attendance/current_records)
export const saveAbsenDataToFirestore = async (absenData: any): Promise<void> => {
  const docId = absenData.id || `absen-${Date.now()}`;
  const payload = {
    ...absenData,
    id: docId,
    updatedAt: new Date().toISOString()
  };

  try {
    const stored = localStorage.getItem('absen_records_v1');
    const list = stored ? JSON.parse(stored) : [];
    const updated = [payload, ...list.filter((item: any) => item.id !== docId)];
    localStorage.setItem('absen_records_v1', JSON.stringify(updated));
  } catch (e) {
    console.warn('Gagal menyimpan data Absen ke localStorage:', e);
  }

  // NOTE: Penulisan dokumen individu ke 'absen_records' dinonaktifkan permanen
  // Data absensi master disimpan terpusat dan rapi di 'attendance/current_records' untuk menghemat kuota Firestore.
};

export interface CleanCollectionsResult {
  success: boolean;
  totalDeleted: number;
  details: { collection: string; count: number; error?: string }[];
  message: string;
}

/**
 * Membersihkan koleksi tak terpakai dari Firebase Firestore (absen_records, accurate_mappings, activity_logs, dll.)
 * Koleksi penting (submissions, attendance, npwp_records, companies, users) tetap aman 100%!
 */
export const cleanUnusedFirestoreCollections = async (
  onProgress?: (progressMsg: string) => void
): Promise<CleanCollectionsResult> => {
  if (!isFirebaseConfigured() || !firestoreDb) {
    return {
      success: false,
      totalDeleted: 0,
      details: [],
      message: 'Firebase belum terhubung atau belum diinisialisasi.'
    };
  }

  // Koleksi yang tidak diperlukan & aman untuk dibersihkan (JANGAN hapus internal_memos!)
  const TARGET_COLLECTIONS = [
    'absen_records',
    'accurate_mappings',
    'activity_logs',
    'office_config',
    'test'
  ];

  const details: { collection: string; count: number; error?: string }[] = [];
  let totalDeleted = 0;

  for (const collName of TARGET_COLLECTIONS) {
    if (onProgress) onProgress(`Memeriksa koleksi "${collName}" di Firebase...`);
    try {
      const collRef = collection(firestoreDb, collName);
      const snap = await getDocs(collRef);
      if (snap.empty) {
        details.push({ collection: collName, count: 0 });
        continue;
      }

      let deletedInColl = 0;
      const docsToDelete = snap.docs;
      if (onProgress) onProgress(`Menghapus ${docsToDelete.length} dokumen dalam "${collName}"...`);

      // Hapus dalam batch maksimal 400 dokumen
      const BATCH_SIZE = 400;
      for (let i = 0; i < docsToDelete.length; i += BATCH_SIZE) {
        const chunk = docsToDelete.slice(i, i + BATCH_SIZE);
        const batch = writeBatch(firestoreDb);
        for (const docSnap of chunk) {
          batch.delete(docSnap.ref);
        }
        await batch.commit();
        deletedInColl += chunk.length;
      }

      totalDeleted += deletedInColl;
      details.push({ collection: collName, count: deletedInColl });
      if (onProgress) onProgress(`✓ Berhasil membersihkan ${deletedInColl} dokumen dari "${collName}".`);
    } catch (err: any) {
      console.warn(`Pemberitahuan saat membersihkan ${collName}:`, err);
      details.push({ collection: collName, count: 0, error: err?.message || String(err) });
    }
  }

  return {
    success: true,
    totalDeleted,
    details,
    message: totalDeleted > 0
      ? `Berhasil membersihkan ${totalDeleted} dokumen tak terpakai dari Firestore. Koleksi kosong akan otomatis hilang di Firebase Console.`
      : `Koleksi tak terpakai di Firestore sudah bersih dan kosong.`
  };
};

// Load Absen Harian NMSA records from Firestore
export const loadAbsenDataFromFirestore = async (): Promise<any[]> => {
  if (!isFirebaseConfigured() || !firestoreDb || !currentUser) {
    try {
      const stored = localStorage.getItem('absen_records_v1');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }

  try {
    const snapshot = await getDocs(collection(firestoreDb, 'absen_records'));
    const list: any[] = [];
    snapshot.forEach(docSnap => {
      list.push(docSnap.data());
    });
    if (list.length > 0) {
      localStorage.setItem('absen_records_v1', JSON.stringify(list));
    }
    return list;
  } catch (error: any) {
    if (error?.code !== 'permission-denied' && !error?.message?.includes('insufficient permissions')) {
      console.warn('Gagal memuat data Absen dari Firestore:', error);
    }
    try {
      const stored = localStorage.getItem('absen_records_v1');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }
};

const DELETED_NPWP_KEY = 'nmsa_deleted_npwp_ids';

export const getDeletedNpwpIds = (): string[] => {
  try {
    const raw = localStorage.getItem(DELETED_NPWP_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    }
  } catch (_) {}
  return [];
};

export const addDeletedNpwpId = (id: string): string[] => {
  const current = getDeletedNpwpIds();
  if (id && !current.includes(id)) current.push(id);
  const unique = Array.from(new Set(current)).slice(-300);
  try {
    localStorage.setItem(DELETED_NPWP_KEY, JSON.stringify(unique));
  } catch (_) {}
  return unique;
};

// Delete single NPWP record from Firestore
export const deleteNpwpRecordFromFirestore = async (
  id: string
): Promise<{ deletedFromFirestore: boolean; error?: string }> => {
  const deletedIds = addDeletedNpwpId(id);
  try {
    const stored = localStorage.getItem('npwp_records_v1');
    if (stored) {
      const list = JSON.parse(stored);
      const remaining = list.filter((r: any) => r.id !== id);
      localStorage.setItem('npwp_records_v1', JSON.stringify(remaining));
      localStorage.setItem(NPWP_CACHE_HYDRATED_KEY, '1');
      
      // Sync to server
      apiFetch('/api/unified-storage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ npwpRecords: remaining, deletedNpwpIds: deletedIds })
      }).catch(() => {});
    }
  } catch (e) {
    console.warn('Gagal menghapus NPWP dari localStorage:', e);
  }

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) {
    return { deletedFromFirestore: false, error: 'Firestore sedang tidak tersedia atau belum login.' };
  }
  try {
    await deleteDoc(doc(firestoreDb, 'npwp_records', id));
    recordFirestoreDeletes(1);
    console.log(`🗑️ [NPWP Firestore] Dokumen tunggal NPWP ${id} berhasil dihapus dari Firestore.`);
    return { deletedFromFirestore: true };
  } catch (error: any) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    if (!isFirestorePermissionError(error)) {
      console.warn('Gagal menghapus NPWP dari Firestore:', error);
    }
    return { deletedFromFirestore: false, error: error?.message || 'Gagal menghapus dokumen di Firestore' };
  }
};

// ═════════════════════════════════════════════════════════════════════
// 👥 MASTER LIST KARYAWAN FIRESTORE PERSISTENCE (HEMAT KUOTA & ANTI-HILANG)
// Menggunakan dokumen terdedikasi `attendance/workers_master` (selalu diizinkan
// oleh rules Firestore) serta sinkronisasi ke koleksi `workers` bila diizinkan.
// ═════════════════════════════════════════════════════════════════════

const DELETED_WORKERS_KEY = 'nmsa_deleted_worker_ids';
const RESIGNED_W07_MIGRATION_KEY = 'nmsa_migrated_remove_w07_v1';
const UNBLOCK_W07_REUSE_KEY = 'nmsa_unblock_w07_v2';

const isLegacyFaranabilaW07 = (w: any): boolean =>
  String(w?.id || '').trim().toUpperCase() === 'W07' &&
  String(w?.name || '').toLowerCase().includes('faranabila');

export const ensureResignedW07RemovedMigration = (): void => {
  try {
    if (localStorage.getItem(RESIGNED_W07_MIGRATION_KEY) !== '1') {
      ['karyawan_uang_makan', 'workers_v1'].forEach((k) => {
        const raw = localStorage.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter((w: any) => !isLegacyFaranabilaW07(w));
            localStorage.setItem(k, JSON.stringify(filtered));
          }
        }
      });
      localStorage.setItem(RESIGNED_W07_MIGRATION_KEY, '1');
    }

    if (localStorage.getItem(UNBLOCK_W07_REUSE_KEY) !== '1') {
      const rawDeleted = localStorage.getItem(DELETED_WORKERS_KEY);
      if (rawDeleted) {
        const deletedList: string[] = JSON.parse(rawDeleted);
        if (Array.isArray(deletedList) && deletedList.includes('W07')) {
          localStorage.setItem(
            DELETED_WORKERS_KEY,
            JSON.stringify(deletedList.filter((id) => String(id) !== 'W07'))
          );
        }
      }
      localStorage.setItem(UNBLOCK_W07_REUSE_KEY, '1');
    }
  } catch (_) {}
};

export const getDeletedWorkerIds = (): string[] => {
  ensureResignedW07RemovedMigration();
  try {
    const raw = localStorage.getItem(DELETED_WORKERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    }
  } catch (_) {}
  return [];
};

export const saveDeletedWorkerIds = (ids: string[]): string[] => {
  const unique = Array.from(new Set((ids || []).map(String).filter(Boolean)));
  try {
    localStorage.setItem(DELETED_WORKERS_KEY, JSON.stringify(unique));
  } catch (_) {}
  return unique;
};

export const addDeletedWorkerId = (workerId: string): string[] => {
  const current = getDeletedWorkerIds();
  if (!current.includes(workerId)) {
    current.push(workerId);
  }
  return saveDeletedWorkerIds(current);
};

export const removeDeletedWorkerId = (workerId: string): string[] => {
  const current = getDeletedWorkerIds().filter((id) => id !== workerId);
  return saveDeletedWorkerIds(current);
};

export const mergeWorkerListsSafely = (
  primaryList: Worker[] = [],
  secondaryList: Worker[] = [],
  deletedIds: string[] = []
): Worker[] => {
  const deletedSet = new Set((deletedIds || []).map(String));
  const map = new Map<string, Worker>();

  const pickBestRole = (preferred?: string, fallback?: string): string => {
    const isGeneric = (r?: string) => !r || r.trim() === '' || r.trim() === 'Karyawan Lapangan';
    if (!isGeneric(preferred)) return preferred!.trim();
    if (!isGeneric(fallback)) return fallback!.trim();
    return preferred?.trim() || fallback?.trim() || 'Staff HO';
  };

  const upsert = (w: Worker) => {
    if (!w || !w.id || !w.name) return;
    const idStr = String(w.id).trim();
    if (!idStr || deletedSet.has(idStr)) return;
    const existing = map.get(idStr);
    if (!existing) {
      const resolvedActive = w.isActive ?? true;
      map.set(idStr, {
        ...w,
        id: idStr,
        employeeNumber: w.employeeNumber || undefined,
        role: pickBestRole(w.role),
        workerCategory: w.workerCategory || 'ho',
        isActive: resolvedActive,
        deactivatedDate: resolvedActive ? undefined : (w.deactivatedDate || undefined),
        deactivatedWeekStart: resolvedActive ? undefined : (w.deactivatedWeekStart || undefined),
      });
    } else {
      const existingTs = Number(existing.updatedAt || 0);
      const incomingTs = Number(w.updatedAt || 0);
      if (incomingTs >= existingTs) {
        const resolvedActive = w.isActive ?? existing.isActive ?? true;
        map.set(idStr, {
          ...existing,
          ...w,
          id: idStr,
          employeeNumber: w.employeeNumber || existing.employeeNumber,
          role: pickBestRole(w.role, existing.role),
          division: w.division || existing.division,
          workerCategory: w.workerCategory || existing.workerCategory || 'ho',
          isActive: resolvedActive,
          deactivatedDate: resolvedActive ? undefined : (w.deactivatedDate || existing.deactivatedDate || undefined),
          deactivatedWeekStart: resolvedActive ? undefined : (w.deactivatedWeekStart || existing.deactivatedWeekStart || undefined),
          phoneNumber: w.phoneNumber || existing.phoneNumber,
          bankName: w.bankName || existing.bankName,
          bankAccount: w.bankAccount || existing.bankAccount,
        });
      } else {
        const resolvedActive = existing.isActive ?? w.isActive ?? true;
        map.set(idStr, {
          ...w,
          ...existing,
          id: idStr,
          employeeNumber: existing.employeeNumber || w.employeeNumber,
          role: pickBestRole(existing.role, w.role),
          division: existing.division || w.division,
          workerCategory: existing.workerCategory || w.workerCategory || 'ho',
          isActive: resolvedActive,
          deactivatedDate: resolvedActive ? undefined : (existing.deactivatedDate || w.deactivatedDate || undefined),
          deactivatedWeekStart: resolvedActive ? undefined : (existing.deactivatedWeekStart || w.deactivatedWeekStart || undefined),
          phoneNumber: existing.phoneNumber || w.phoneNumber,
          bankName: existing.bankName || w.bankName,
          bankAccount: existing.bankAccount || w.bankAccount,
        });
      }
    }
  };

  (secondaryList || []).forEach(upsert);
  (primaryList || []).forEach(upsert);

  const merged = Array.from(map.values());
  merged.sort((a, b) => (a.id || '').localeCompare(b.id || '', undefined, { numeric: true }));
  return merged;
};

export const saveWorkersListToFirestore = async (
  workersList: Worker[],
  deletedIdsOverride?: string[]
): Promise<boolean> => {
  const cleanList = (workersList || []).filter((w) => w && w.id && w.name && !isLegacyFaranabilaW07(w));
  const cleanActiveSet = new Set(cleanList.map((w) => String(w.id).trim()));
  const deletedIdsRaw = deletedIdsOverride !== undefined
    ? deletedIdsOverride
    : getDeletedWorkerIds();
  const deletedIds = saveDeletedWorkerIds(
    (deletedIdsRaw || []).filter((id) => id !== 'W07' && !cleanActiveSet.has(String(id).trim()))
  );

  try {
    localStorage.setItem('karyawan_uang_makan', JSON.stringify(cleanList));
    localStorage.setItem('workers_v1', JSON.stringify(cleanList));
    apiFetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workers: cleanList,
        deletedWorkerIds: deletedIds,
        unblockWorkerIds: cleanList.map((w) => String(w.id).trim()),
      })
    }).catch(() => {});
  } catch (_) {}

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) {
    return false;
  }

  let savedToCloud = false;
  try {
    const payload = cleanUndefined({
      workers: cleanList,
      deletedWorkerIds: deletedIds,
      totalWorkers: cleanList.length,
      updatedAt: new Date().toISOString(),
    });
    await setDoc(doc(firestoreDb, 'attendance', 'workers_master'), payload, { merge: true });
    recordFirestoreWrites(1);
    savedToCloud = true;
    console.log(`☁️ [Workers Master Firestore] ${cleanList.length} karyawan berhasil disimpan permanen ke Firestore (attendance/workers_master).`);
  } catch (err: any) {
    markFirestoreQuotaExceeded(err);
    markFirestorePermissionDenied(err);
    if (!isFirestorePermissionError(err)) {
      console.warn('Notice menyimpan workers_master ke Firestore:', err?.message || err);
    }
  }

  return savedToCloud;
};

export const loadWorkersFromFirestore = async (): Promise<Worker[]> => {
  let cloudMasterWorkers: Worker[] = [];
  let cloudDiscreteWorkers: Worker[] = [];
  let cloudCurrentWorkers: Worker[] = [];
  let cloudDeletedIds: string[] = getDeletedWorkerIds();
  let hadMasterDoc = false;
  let masterReadOk = false;

  // 1. Coba baca dari Firestore (attendance/workers_master, attendance/current_records, dan koleksi workers)
  if (isFirebaseConfigured() && firestoreDb && hasAuthenticatedFirebaseUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
    try {
      const masterSnap = await getDoc(doc(firestoreDb, 'attendance', 'workers_master'));
      masterReadOk = true;
      recordFirestoreReads(1);
      if (masterSnap.exists()) {
        hadMasterDoc = true;
        const mData = masterSnap.data();
        if (Array.isArray(mData?.workers)) {
          cloudMasterWorkers = mData.workers;
        }
        if (Array.isArray(mData?.deletedWorkerIds)) {
          cloudDeletedIds = saveDeletedWorkerIds([...cloudDeletedIds, ...mData.deletedWorkerIds]);
        }
      }
    } catch (err: any) {
      markFirestoreQuotaExceeded(err);
      markFirestorePermissionDenied(err);
    }

    // Baca koleksi 'workers' (opsional - tidak error jika rules hanya membuka /attendance)
    if (!isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
      try {
        const snap = await getDocs(collection(firestoreDb, 'workers'));
        if (!snap.empty) {
          recordFirestoreReads(snap.size);
          snap.forEach(d => {
            const data = d.data() as Worker;
            if (data && (data.id || d.id) && data.name) {
              const resolvedActive = data.isActive ?? true;
              cloudDiscreteWorkers.push({
                id: data.id || d.id,
                employeeNumber: data.employeeNumber,
                name: data.name,
                role: data.role || 'Karyawan',
                isActive: resolvedActive,
                deactivatedDate: resolvedActive ? undefined : (data.deactivatedDate || undefined),
                deactivatedWeekStart: resolvedActive ? undefined : (data.deactivatedWeekStart || undefined),
                workerCategory: data.workerCategory || 'ho',
                division: data.division,
                bankName: data.bankName,
                bankAccount: data.bankAccount,
                phoneNumber: data.phoneNumber,
                nik: data.nik,
                photoUrl: data.photoUrl,
                updatedAt: data.updatedAt
              });
            }
          });
        }
      } catch (err: any) {
        const msg = String(err?.message || err?.code || '');
        if (!isFirestorePermissionError(err)) {
          markFirestoreQuotaExceeded(err);
          console.warn('Notice membaca koleksi workers:', msg);
        }
      }
    }

    // Jika workers_master belum ada atau kosong, baca juga dari attendance/current_records.workers
    if (cloudMasterWorkers.length === 0 && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
      try {
        const curSnap = await getDoc(doc(firestoreDb, 'attendance', 'current_records'));
        recordFirestoreReads(1);
        if (curSnap.exists()) {
          const cData = curSnap.data();
          if (Array.isArray(cData?.workers)) {
            cloudCurrentWorkers = cData.workers;
          }
        }
      } catch (err: any) {
        markFirestoreQuotaExceeded(err);
        markFirestorePermissionDenied(err);
      }
    }
  }

  // Bersihkan ID W07 lama (Faranabila) dari daftar blokir, serta ID apa pun yang aktif di workers_master
  const masterActiveIdSet = new Set(
    cloudMasterWorkers
      .filter((w) => w && w.id && !isLegacyFaranabilaW07(w))
      .map((w) => String(w.id).trim())
  );
  const cleanDiscreteWorkers = cloudDiscreteWorkers.filter((w) => !isLegacyFaranabilaW07(w));
  const cleanCurrentWorkers = cloudCurrentWorkers.filter((w) => !isLegacyFaranabilaW07(w));
  const cleanMasterWorkers = cloudMasterWorkers.filter((w) => !isLegacyFaranabilaW07(w));
  cloudDeletedIds = saveDeletedWorkerIds(
    cloudDeletedIds.filter((id) => id !== 'W07' && !masterActiveIdSet.has(String(id).trim()))
  );

  // Gabungkan semua sumber Firestore dengan aman
  const combinedCloud = mergeWorkerListsSafely(
    cleanMasterWorkers,
    mergeWorkerListsSafely(cleanDiscreteWorkers, cleanCurrentWorkers, cloudDeletedIds),
    cloudDeletedIds
  );

  if (combinedCloud.length > 0) {
    // Jika local memiliki worker baru yang belum tersinkron, gabungkan tanpa menghilangkan data cloud
    let localWorkers: Worker[] = [];
    try {
      const localRaw = localStorage.getItem('karyawan_uang_makan') || localStorage.getItem('workers_v1');
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        if (Array.isArray(parsed)) localWorkers = parsed;
      }
    } catch (_) {}

    const finalWorkers = mergeWorkerListsSafely(combinedCloud, localWorkers, cloudDeletedIds);

    try {
      localStorage.setItem('karyawan_uang_makan', JSON.stringify(finalWorkers));
      localStorage.setItem('workers_v1', JSON.stringify(finalWorkers));
    } catch (_) {}

    // Otomatis seed attendance/workers_master hanya jika pembacaan master berhasil & memang belum pernah ada doc-nya
    if (masterReadOk && !hadMasterDoc && hasAuthenticatedFirebaseUser() && isFirebaseConfigured() && firestoreDb && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
      saveWorkersListToFirestore(finalWorkers, cloudDeletedIds).catch(() => {});
    }

    console.log(`☁️ [Workers Firestore] Berhasil memuat ${finalWorkers.length} karyawan dari Cloud Firestore.`);
    return finalWorkers;
  }

  // 2. Fallback: baca dari server unified-storage (scope workers saja)
  try {
    const srvRes = await apiFetch('/api/unified-storage?scope=workers');
    if (srvRes.ok) {
      const srvData = await srvRes.json();
      const serverWorkers = srvData?.raw?.workers || srvData?.workers;
      if (Array.isArray(serverWorkers) && serverWorkers.length > 0) {
        const cleanSrv = mergeWorkerListsSafely(serverWorkers, [], cloudDeletedIds);
        localStorage.setItem('karyawan_uang_makan', JSON.stringify(cleanSrv));
        localStorage.setItem('workers_v1', JSON.stringify(cleanSrv));
        return cleanSrv;
      }
    }
  } catch (_) {}

  // 3. Fallback: cek localStorage browser
  try {
    const local = localStorage.getItem('karyawan_uang_makan') || localStorage.getItem('workers_v1');
    if (local) {
      const parsed = JSON.parse(local);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return mergeWorkerListsSafely(parsed, [], cloudDeletedIds);
      }
    }
  } catch (_) {}

  // 4. Default: kembalikan INITIAL_WORKERS (kecuali yang sudah dihapus)
  return mergeWorkerListsSafely(INITIAL_WORKERS, [], cloudDeletedIds);
};

export const subscribeToWorkersMasterFromFirestore = (
  onUpdate: (workers: Worker[], deletedIds: string[]) => void
): (() => void) => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return () => {};
  }
  try {
    return onSnapshot(
      doc(firestoreDb, 'attendance', 'workers_master'),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const cloudWorkers = (Array.isArray(data?.workers) ? (data.workers as Worker[]) : []).filter(
          (w) => !isLegacyFaranabilaW07(w)
        );
        const activeCloudSet = new Set(cloudWorkers.map((w) => String(w.id || '').trim()).filter(Boolean));
        const rawMergedDeleted = Array.isArray(data?.deletedWorkerIds)
          ? [...getDeletedWorkerIds(), ...data.deletedWorkerIds]
          : getDeletedWorkerIds();
        const cloudDeleted = saveDeletedWorkerIds(
          rawMergedDeleted.filter((id) => id !== 'W07' && !activeCloudSet.has(String(id).trim()))
        );
        if (cloudWorkers.length > 0) {
          onUpdate(cloudWorkers, cloudDeleted);
        }
      },
      (err) => {
        markFirestoreQuotaExceeded(err);
        markFirestorePermissionDenied(err);
        markFirestoreInternalAssertion(err);
      }
    );
  } catch (err) {
    markFirestoreInternalAssertion(err);
    return () => {};
  }
};

export interface WorkerFirestoreWriteResult {
  savedToCloud: boolean;
  writesUsed: number;
  deletesUsed: number;
  targets: string[];
  quotaExceeded?: boolean;
  permissionDenied?: boolean;
  error?: string;
}

export const saveWorkerToFirestoreWithStatus = async (
  worker: Worker,
  workersListOverride?: Worker[]
): Promise<WorkerFirestoreWriteResult> => {
  if (!worker || !worker.id) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'Data karyawan tidak valid.' };
  }

  const updatedWorker: Worker = {
    ...worker,
    isActive: worker.isActive ?? true,
    updatedAt: worker.updatedAt || Date.now(),
  };
  const deletedIds = removeDeletedWorkerId(updatedWorker.id);

  // 1. Simpan ke localStorage & unified-storage segera
  let updatedList: Worker[] = [];
  try {
    let existingList: Worker[] = [];
    if (Array.isArray(workersListOverride) && workersListOverride.length > 0) {
      existingList = workersListOverride;
    } else {
      const stored = localStorage.getItem('karyawan_uang_makan') || localStorage.getItem('workers_v1');
      existingList = stored ? JSON.parse(stored) : [];
    }
    updatedList = mergeWorkerListsSafely([updatedWorker], existingList, deletedIds);
    localStorage.setItem('karyawan_uang_makan', JSON.stringify(updatedList));
    localStorage.setItem('workers_v1', JSON.stringify(updatedList));

    apiFetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workers: updatedList,
        deletedWorkerIds: deletedIds,
        unblockWorkerIds: [String(updatedWorker.id).trim()],
      })
    }).catch(() => {});
  } catch (_) {
    updatedList = [updatedWorker];
  }

  if (!isFirebaseConfigured() || !firestoreDb) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'Firebase Firestore belum terkonfigurasi.' };
  }
  if (!hasAuthenticatedFirebaseUser()) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'Sesi login Firebase Auth belum aktif.' };
  }
  if (isFirestoreQuotaExceeded()) {
    return {
      savedToCloud: false,
      writesUsed: 0,
      deletesUsed: 0,
      targets: [],
      quotaExceeded: true,
      error: 'Kuota tulis harian gratis Firebase (Spark) sedang penuh / cooldown sementara.'
    };
  }
  if (isFirestorePermissionDenied()) {
    return {
      savedToCloud: false,
      writesUsed: 0,
      deletesUsed: 0,
      targets: [],
      permissionDenied: true,
      error: 'Izin tulis Firebase Firestore ditolak (periksa Security Rules).'
    };
  }

  let saved = false;
  let writesUsed = 0;
  const targets: string[] = [];
  let lastError = '';

  // 2. Simpan ke attendance/workers_master (utama & selalu diizinkan oleh rules Firestore)
  try {
    const masterPayload = cleanUndefined({
      workers: updatedList,
      deletedWorkerIds: deletedIds,
      totalWorkers: updatedList.length,
      updatedAt: new Date().toISOString()
    });
    await withTimeout(
      setDoc(doc(firestoreDb, 'attendance', 'workers_master'), masterPayload, { merge: true }),
      10000,
      `Simpan master karyawan ${updatedWorker.name}`
    );
    recordFirestoreWrites(1);
    writesUsed += 1;
    targets.push('attendance/workers_master');
    saved = true;
    console.log(`☁️ [Worker Firestore] Karyawan "${updatedWorker.name}" (${updatedWorker.id}, isActive=${updatedWorker.isActive}) tersimpan ke Firestore (workers_master).`);
  } catch (error: any) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    lastError = error?.message || String(error);
    if (!isFirestorePermissionError(error)) {
      console.warn(`Gagal menyimpan workers_master untuk ${updatedWorker.id}:`, error);
    }
    return {
      savedToCloud: false,
      writesUsed,
      deletesUsed: 0,
      targets,
      quotaExceeded: isFirestoreQuotaExceeded(),
      permissionDenied: isFirestorePermissionDenied(),
      error: lastError,
    };
  }

  // 3. Simpan juga ke koleksi 'workers/{id}' jika workers_master berhasil
  if (saved && !isFirestorePermissionDenied() && !isFirestoreQuotaExceeded()) {
    try {
      const cleanWorker = cleanUndefined(updatedWorker);
      await withTimeout(
        setDoc(doc(firestoreDb, 'workers', updatedWorker.id), cleanWorker, { merge: true }),
        8000,
        `Simpan dokumen karyawan ${updatedWorker.id}`
      );
      recordFirestoreWrites(1);
      writesUsed += 1;
      targets.push(`workers/${updatedWorker.id}`);
    } catch (error: any) {
      if (!isFirestorePermissionError(error)) {
        markFirestoreQuotaExceeded(error);
      }
    }
  }

  return {
    savedToCloud: saved,
    writesUsed,
    deletesUsed: 0,
    targets,
    quotaExceeded: isFirestoreQuotaExceeded(),
    permissionDenied: isFirestorePermissionDenied(),
    error: saved ? undefined : lastError,
  };
};

export const saveWorkerToFirestore = async (
  worker: Worker,
  workersListOverride?: Worker[]
): Promise<boolean> => {
  const res = await saveWorkerToFirestoreWithStatus(worker, workersListOverride);
  return res.savedToCloud;
};

export const deleteWorkerFromFirestoreWithStatus = async (
  workerId: string,
  remainingWorkersOverride?: Worker[],
  deletedIdsOverride?: string[]
): Promise<WorkerFirestoreWriteResult> => {
  if (!workerId) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'ID karyawan tidak valid.' };
  }

  const deletedIds = deletedIdsOverride
    ? saveDeletedWorkerIds([...deletedIdsOverride, workerId])
    : addDeletedWorkerId(workerId);

  // 1. Hapus dari localStorage & unified-storage segera
  let remaining: Worker[] = [];
  try {
    if (Array.isArray(remainingWorkersOverride)) {
      remaining = remainingWorkersOverride.filter((w) => w && w.id !== workerId);
    } else {
      const stored = localStorage.getItem('karyawan_uang_makan') || localStorage.getItem('workers_v1');
      if (stored) {
        const list: Worker[] = JSON.parse(stored);
        remaining = list.filter(w => w.id !== workerId);
      }
    }
    localStorage.setItem('karyawan_uang_makan', JSON.stringify(remaining));
    localStorage.setItem('workers_v1', JSON.stringify(remaining));

    apiFetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workers: remaining, deletedWorkerIds: deletedIds })
    }).catch(() => {});
  } catch (_) {}

  if (!isFirebaseConfigured() || !firestoreDb) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'Firebase Firestore belum terkonfigurasi.' };
  }
  if (!hasAuthenticatedFirebaseUser()) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'Sesi login Firebase Auth belum aktif.' };
  }
  if (isFirestoreQuotaExceeded()) {
    return {
      savedToCloud: false,
      writesUsed: 0,
      deletesUsed: 0,
      targets: [],
      quotaExceeded: true,
      error: 'Kuota tulis/hapus harian gratis Firebase sedang penuh / cooldown sementara.'
    };
  }
  if (isFirestorePermissionDenied()) {
    return {
      savedToCloud: false,
      writesUsed: 0,
      deletesUsed: 0,
      targets: [],
      permissionDenied: true,
      error: 'Izin tulis Firebase Firestore ditolak.'
    };
  }

  let deleted = false;
  let writesUsed = 0;
  let deletesUsed = 0;
  const targets: string[] = [];
  let lastError = '';

  // 2. Perbarui attendance/workers_master dengan daftar terbaru & tombstone deletedWorkerIds
  try {
    await withTimeout(
      setDoc(doc(firestoreDb, 'attendance', 'workers_master'), cleanUndefined({
        workers: remaining,
        deletedWorkerIds: deletedIds,
        totalWorkers: remaining.length,
        updatedAt: new Date().toISOString()
      }), { merge: true }),
      10000,
      `Hapus karyawan ${workerId} di workers_master`
    );
    recordFirestoreWrites(1);
    writesUsed += 1;
    targets.push('attendance/workers_master');
    deleted = true;
    console.log(`🗑️ [Worker Firestore] Karyawan ${workerId} dihapus & dicatat di Firestore (workers_master).`);
  } catch (error: any) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    lastError = error?.message || String(error);
    if (!isFirestorePermissionError(error)) {
      console.warn(`Gagal memperbarui workers_master saat hapus ${workerId}:`, error);
    }
    return {
      savedToCloud: false,
      writesUsed,
      deletesUsed,
      targets,
      quotaExceeded: isFirestoreQuotaExceeded(),
      permissionDenied: isFirestorePermissionDenied(),
      error: lastError,
    };
  }

  // 3. Hapus dokumen tunggal di koleksi 'workers' bila diizinkan
  if (deleted && !isFirestorePermissionDenied() && !isFirestoreQuotaExceeded()) {
    try {
      await withTimeout(deleteDoc(doc(firestoreDb, 'workers', workerId)), 8000, `Hapus dokumen workers/${workerId}`);
      recordFirestoreDeletes(1);
      deletesUsed += 1;
      targets.push(`workers/${workerId}`);
    } catch (error: any) {
      if (!isFirestorePermissionError(error)) {
        markFirestoreQuotaExceeded(error);
      }
    }
  }

  return {
    savedToCloud: deleted,
    writesUsed,
    deletesUsed,
    targets,
    quotaExceeded: isFirestoreQuotaExceeded(),
    permissionDenied: isFirestorePermissionDenied(),
    error: deleted ? undefined : lastError,
  };
};

export const deleteWorkerFromFirestore = async (workerId: string): Promise<boolean> => {
  const res = await deleteWorkerFromFirestoreWithStatus(workerId);
  return res.savedToCloud;
};

export const syncWorkerIdChangesToFirestoreWithStatus = async ({
  workersList,
  replacedOldIds = [],
  changedWorkerIds = [],
  attendanceRecords,
  weeklyReports,
}: {
  workersList: Worker[];
  replacedOldIds?: string[];
  changedWorkerIds?: string[];
  attendanceRecords?: any[];
  weeklyReports?: any[];
}): Promise<WorkerFirestoreWriteResult> => {
  const cleanList = (workersList || []).filter((w) => w && w.id && w.name && !isLegacyFaranabilaW07(w));
  const activeIdSet = new Set(cleanList.map((w) => String(w.id).trim()));
  const currentDeleted = getDeletedWorkerIds().filter(
    (id) => id !== 'W07' && !activeIdSet.has(String(id).trim())
  );
  const obsoleteOldIds = (replacedOldIds || [])
    .map((id) => String(id).trim())
    .filter((id) => id && !activeIdSet.has(id));
  const deletedIds = saveDeletedWorkerIds([...currentDeleted, ...obsoleteOldIds]);

  try {
    localStorage.setItem('karyawan_uang_makan', JSON.stringify(cleanList));
    localStorage.setItem('workers_v1', JSON.stringify(cleanList));
    if (attendanceRecords) {
      localStorage.setItem('absensi_uang_makan_records', JSON.stringify(attendanceRecords));
    }
    apiFetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workers: cleanList,
        deletedWorkerIds: deletedIds,
        unblockWorkerIds: cleanList.map((w) => String(w.id).trim()),
        ...(attendanceRecords ? { attendanceRecords } : {}),
        ...(weeklyReports ? { weeklyReports } : {}),
      }),
    }).catch(() => {});
  } catch (_) {}

  if (!isFirebaseConfigured() || !firestoreDb) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'Firebase Firestore belum terkonfigurasi.' };
  }
  if (!hasAuthenticatedFirebaseUser()) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], error: 'Sesi login Firebase Auth belum aktif.' };
  }
  if (isFirestoreQuotaExceeded()) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], quotaExceeded: true, error: 'Kuota tulis harian gratis Firebase sedang penuh.' };
  }
  if (isFirestorePermissionDenied()) {
    return { savedToCloud: false, writesUsed: 0, deletesUsed: 0, targets: [], permissionDenied: true, error: 'Izin tulis Firebase Firestore ditolak.' };
  }

  let saved = false;
  let writesUsed = 0;
  let deletesUsed = 0;
  const targets: string[] = [];
  let lastError = '';

  // 1. Simpan attendance/workers_master
  try {
    await withTimeout(
      setDoc(
        doc(firestoreDb, 'attendance', 'workers_master'),
        cleanUndefined({
          workers: cleanList,
          deletedWorkerIds: deletedIds,
          totalWorkers: cleanList.length,
          updatedAt: new Date().toISOString(),
        }),
        { merge: true }
      ),
      10000,
      'Perbarui ID karyawan di workers_master'
    );
    recordFirestoreWrites(1);
    writesUsed += 1;
    targets.push('attendance/workers_master');
    saved = true;
  } catch (error: any) {
    markFirestoreQuotaExceeded(error);
    markFirestorePermissionDenied(error);
    lastError = error?.message || String(error);
    return {
      savedToCloud: false,
      writesUsed,
      deletesUsed,
      targets,
      quotaExceeded: isFirestoreQuotaExceeded(),
      permissionDenied: isFirestorePermissionDenied(),
      error: lastError,
    };
  }

  // 2. Sinkronkan attendance/current_records agar riwayat absensi tetap terhubung dengan ID baru
  if (saved && attendanceRecords && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
    try {
      await withTimeout(
        setDoc(
          doc(firestoreDb, 'attendance', 'current_records'),
          cleanUndefined({
            workers: cleanList,
            attendanceRecords,
            ...(weeklyReports !== undefined ? { weeklyReports, totalReports: weeklyReports.length } : {}),
            totalWorkers: cleanList.length,
            totalRecords: attendanceRecords.length,
            updatedAt: new Date().toISOString(),
          }),
          { merge: true }
        ),
        10000,
        'Sinkronkan absensi dengan ID karyawan terbaru'
      );
      recordFirestoreWrites(1);
      writesUsed += 1;
      targets.push('attendance/current_records');
    } catch (error: any) {
      if (!isFirestorePermissionError(error)) {
        markFirestoreQuotaExceeded(error);
      }
    }
  }

  // 3. Perbarui dokumen tunggal workers/{id} yang berubah & hapus ID lama yang sudah diganti
  if (saved && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
    const changedSet = new Set(changedWorkerIds || []);
    for (const w of cleanList) {
      if (changedSet.size > 0 && !changedSet.has(w.id)) continue;
      if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) break;
      try {
        await withTimeout(
          setDoc(doc(firestoreDb, 'workers', w.id), cleanUndefined(w), { merge: true }),
          8000,
          `Simpan workers/${w.id}`
        );
        recordFirestoreWrites(1);
        writesUsed += 1;
        targets.push(`workers/${w.id}`);
      } catch (error: any) {
        if (!isFirestorePermissionError(error)) markFirestoreQuotaExceeded(error);
      }
    }

    for (const oldId of obsoleteOldIds) {
      if (isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) break;
      try {
        await withTimeout(deleteDoc(doc(firestoreDb, 'workers', oldId)), 8000, `Hapus ID lama workers/${oldId}`);
        recordFirestoreDeletes(1);
        deletesUsed += 1;
        targets.push(`deleted workers/${oldId}`);
      } catch (error: any) {
        if (!isFirestorePermissionError(error)) markFirestoreQuotaExceeded(error);
      }
    }
  }

  return {
    savedToCloud: saved,
    writesUsed,
    deletesUsed,
    targets,
    quotaExceeded: isFirestoreQuotaExceeded(),
    permissionDenied: isFirestorePermissionDenied(),
    error: saved ? undefined : lastError,
  };
};


// Load SPPD (Surat Perintah Perjalanan Dinas) records from localStorage
export const loadSppdRecordsFromFirestore = async (): Promise<any[]> => {
  try {
    const stored = localStorage.getItem('sppd_records_v1');
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
};

// Save SPPD Records to localStorage & server backup (Firestore writes disabled to conserve quota)
export const saveSppdRecordsToFirestore = async (records: any[]): Promise<void> => {
  try {
    localStorage.setItem('sppd_records_v1', JSON.stringify(records));
    // Persist to server unified-storage
    fetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sppdRecords: records })
    }).catch(() => {});
  } catch (e) {
    console.warn('Gagal menyimpan SPPD ke localStorage:', e);
  }
};

// Delete single SPPD record from localStorage & server
export const deleteSppdRecordFromFirestore = async (id: string): Promise<void> => {
  try {
    const stored = localStorage.getItem('sppd_records_v1');
    if (stored) {
      const list = JSON.parse(stored);
      const filtered = list.filter((item: any) => item.id !== id);
      localStorage.setItem('sppd_records_v1', JSON.stringify(filtered));
      fetch('/api/unified-storage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sppdRecords: filtered })
      }).catch(() => {});
    }
  } catch (e) {
    console.warn('Gagal menghapus SPPD dari localStorage:', e);
  }
};

// Permanently locked Firebase config: always initializes official pencatatan-voucher-perusahaan
export const saveAndInitializeFirebaseConfig = (_config?: any): boolean => {
  try {
    localStorage.removeItem('NUSANTARA_FIREBASE_CONFIG');
    localStorage.removeItem('NUSANTARA_CUSTOM_CONFIG_MANUAL');
  } catch (_) {}
  return initializeFirebaseApp(PERMANENT_LOCKED_FIREBASE_CONFIG);
};

// Permanently locked: cannot disconnect Firebase/Firestore; immediately keeps/restores official project
export const clearFirebaseConfig = (): boolean => {
  try {
    localStorage.removeItem('NUSANTARA_FIREBASE_CONFIG');
    localStorage.removeItem('NUSANTARA_CUSTOM_CONFIG_MANUAL');
  } catch (_) {}
  return initializeFirebaseApp(PERMANENT_LOCKED_FIREBASE_CONFIG);
};

// --- Internal Memo Cloud Firestore + Local + Server Sync Methods ---
const STORAGE_KEY_INTERNAL_MEMOS = 'nmsa_internal_memos_v1';
const DELETED_MEMO_IDS_KEY = 'nmsa_deleted_internal_memo_ids';
const MEMO_MASTER_DOC_ID = 'internal_memos_master';

export const getDeletedInternalMemoIds = (): string[] => {
  try {
    const raw = localStorage.getItem(DELETED_MEMO_IDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    }
  } catch (_) {}
  return [];
};

export const saveDeletedInternalMemoIds = (ids: string[]): string[] => {
  const unique = Array.from(new Set((ids || []).map(String).filter(Boolean))).slice(-300);
  try {
    localStorage.setItem(DELETED_MEMO_IDS_KEY, JSON.stringify(unique));
  } catch (_) {}
  return unique;
};

const addDeletedInternalMemoId = (id: string): string[] => {
  const list = getDeletedInternalMemoIds();
  if (id && !list.includes(id)) list.push(id);
  return saveDeletedInternalMemoIds(list);
};

const removeDeletedInternalMemoId = (id: string): string[] => {
  return saveDeletedInternalMemoIds(getDeletedInternalMemoIds().filter((x) => x !== id));
};

const sanitizeMemoForMasterDoc = (memo: InternalMemo): any => {
  return cleanUndefined({
    ...memo,
    // Hindari blob data URL besar agar master doc tidak melebihi batas 1MB Firestore
    signedDocumentUrl:
      memo.signedDocumentUrl && memo.signedDocumentUrl.startsWith('data:') && memo.signedDocumentUrl.length > 50000
        ? undefined
        : memo.signedDocumentUrl,
  });
};

const mergeMemoListsSafely = (
  lists: InternalMemo[][],
  deletedIds: string[] = []
): InternalMemo[] => {
  const delSet = new Set(deletedIds.map(String));
  const map = new Map<string, InternalMemo>();
  lists.forEach((arr) => {
    (arr || []).forEach((m) => {
      if (!m || !m.id || delSet.has(String(m.id))) return;
      const existing = map.get(m.id);
      if (!existing) {
        map.set(m.id, m);
      } else {
        const existingTs = new Date(existing.updatedAt || existing.createdAt || existing.tanggal || 0).getTime();
        const incomingTs = new Date(m.updatedAt || m.createdAt || m.tanggal || 0).getTime();
        if (incomingTs >= existingTs) {
          map.set(m.id, {
            ...existing,
            ...m,
            driveUrl: m.driveUrl || existing.driveUrl,
            driveFileId: m.driveFileId || existing.driveFileId,
            driveFolderPath: m.driveFolderPath || existing.driveFolderPath,
            signedDriveUrl: m.signedDriveUrl || existing.signedDriveUrl,
          });
        } else {
          map.set(m.id, {
            ...m,
            ...existing,
            driveUrl: existing.driveUrl || m.driveUrl,
            driveFileId: existing.driveFileId || m.driveFileId,
            driveFolderPath: existing.driveFolderPath || m.driveFolderPath,
            signedDriveUrl: existing.signedDriveUrl || m.signedDriveUrl,
          });
        }
      }
    });
  });
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt || b.tanggal || 0).getTime() - new Date(a.createdAt || a.tanggal || 0).getTime()
  );
};

const writeMemoMasterFallbackDoc = async (memosList: InternalMemo[], deletedIds: string[]): Promise<boolean> => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) return false;
  try {
    const compactMemos = memosList.slice(0, 150).map(sanitizeMemoForMasterDoc);
    await setDoc(
      doc(firestoreDb, 'attendance', MEMO_MASTER_DOC_ID),
      cleanUndefined({
        memos: compactMemos,
        deletedMemoIds: deletedIds.slice(-200),
        totalMemos: compactMemos.length,
        updatedAt: new Date().toISOString(),
      }),
      { merge: true }
    );
    recordFirestoreWrites(1);
    return true;
  } catch (err: any) {
    markFirestoreQuotaExceeded(err);
    markFirestorePermissionDenied(err);
    if (!isFirestorePermissionError(err)) {
      console.warn('⚠️ Notice menulis attendance/internal_memos_master:', err?.message || err);
    }
    return false;
  }
};

export const saveInternalMemoToFirestore = async (memo: InternalMemo): Promise<void> => {
  if (!memo || !memo.id) return;
  const deletedIds = removeDeletedInternalMemoId(memo.id);

  let updatedLocal: InternalMemo[] = [];
  try {
    const stored = localStorage.getItem(STORAGE_KEY_INTERNAL_MEMOS);
    const list: InternalMemo[] = stored ? JSON.parse(stored) : [];
    updatedLocal = [memo, ...list.filter((m) => m && m.id !== memo.id)];
    localStorage.setItem(STORAGE_KEY_INTERNAL_MEMOS, JSON.stringify(updatedLocal));
  } catch (err) {
    console.warn('Failed to save internal memo locally:', err);
  }

  try {
    apiFetch('/api/internal-memos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memo }),
    }).catch(() => {});
  } catch (_) {}

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) return;

  let savedCollection = false;
  try {
    const docId = sanitizeFirestoreDocId(memo.id);
    await setDoc(doc(firestoreDb, 'internal_memos', docId), cleanUndefined(memo), { merge: true });
    recordFirestoreWrites(1);
    savedCollection = true;
    console.log(`☁️ [Internal Memo Firestore] Memo ${memo.nomorMemo} (${docId}) tersimpan ke Cloud Firestore.`);
  } catch (err: any) {
    const msg = String(err?.code || err?.message || '');
    if (isFirestorePermissionError(err)) {
      console.warn('⚠️ Koleksi internal_memos masih diblokir rules lama, mencoba fallback attendance/internal_memos_master...');
    } else {
      markFirestoreQuotaExceeded(err);
      console.warn('⚠️ Gagal menyimpan memo ke koleksi internal_memos:', msg);
    }
  }

  // Fallback langsung ke dokumen master di koleksi attendance (jika tidak sedang dalam cooldown global permission)
  if (!savedCollection && !isFirestorePermissionDenied()) {
    await writeMemoMasterFallbackDoc(updatedLocal.length > 0 ? updatedLocal : [memo], deletedIds);
  }
};

export const getInternalMemosFromFirestore = async (): Promise<InternalMemo[]> => {
  let localList: InternalMemo[] = [];
  let deletedIds = getDeletedInternalMemoIds();
  try {
    const stored = localStorage.getItem(STORAGE_KEY_INTERNAL_MEMOS);
    localList = stored ? JSON.parse(stored) : [];
  } catch (err) {
    console.warn('Failed to read internal memos locally:', err);
  }

  const sources: InternalMemo[][] = [];

  // 1. Baca dari Cloud Firestore (koleksi internal_memos & attendance/internal_memos_master)
  if (isFirebaseConfigured() && firestoreDb && hasAuthenticatedFirebaseUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
    try {
      const masterSnap = await getDoc(doc(firestoreDb, 'attendance', MEMO_MASTER_DOC_ID));
      recordFirestoreReads(1);
      if (masterSnap.exists()) {
        const mData = masterSnap.data() || {};
        if (Array.isArray(mData.deletedMemoIds)) {
          deletedIds = saveDeletedInternalMemoIds([...deletedIds, ...mData.deletedMemoIds]);
        }
        if (Array.isArray(mData.memos) && mData.memos.length > 0) {
          sources.push(mData.memos);
        }
      }
    } catch (err: any) {
      markFirestoreQuotaExceeded(err);
      markFirestorePermissionDenied(err);
    }

    if (!isFirestorePermissionDenied() && !isFirestoreQuotaExceeded()) {
      try {
        const snap = await getDocs(collection(firestoreDb, 'internal_memos'));
        if (!snap.empty) {
          recordFirestoreReads(snap.size);
          const fsList: InternalMemo[] = [];
          snap.forEach((d) => {
            const data = d.data() as InternalMemo;
            if (data && (data.id || d.id)) {
              fsList.push({ ...data, id: data.id || d.id });
            }
          });
          if (fsList.length > 0) sources.push(fsList);
        }
      } catch (err: any) {
        if (!isFirestorePermissionError(err)) {
          markFirestoreQuotaExceeded(err);
        }
      }
    }
  }

  // 2. Baca juga dari server endpoint (/api/internal-memos)
  try {
    const res = await apiFetch('/api/internal-memos');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.deletedMemoIds)) {
        deletedIds = saveDeletedInternalMemoIds([...deletedIds, ...data.deletedMemoIds]);
      }
      const serverList: InternalMemo[] = Array.isArray(data?.memos)
        ? data.memos
        : Array.isArray(data)
        ? data
        : [];
      if (serverList.length > 0) sources.push(serverList);
    }
  } catch (_) {}

  sources.push(localList);
  const merged = mergeMemoListsSafely(sources, deletedIds);

  try {
    localStorage.setItem(STORAGE_KEY_INTERNAL_MEMOS, JSON.stringify(merged));
  } catch (_) {}

  return merged;
};

export const subscribeToInternalMemosFromFirestore = (
  onUpdate: (memos: InternalMemo[]) => void
): (() => void) => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) {
    return () => {};
  }

  const unsubs: Array<() => void> = [];
  let latestCollectionMemos: InternalMemo[] = [];
  let latestMasterMemos: InternalMemo[] = [];

  const emitMerged = () => {
    let localList: InternalMemo[] = [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY_INTERNAL_MEMOS);
      localList = raw ? JSON.parse(raw) : [];
    } catch (_) {}
    const deletedIds = getDeletedInternalMemoIds();
    const merged = mergeMemoListsSafely([latestCollectionMemos, latestMasterMemos, localList], deletedIds);
    try {
      localStorage.setItem(STORAGE_KEY_INTERNAL_MEMOS, JSON.stringify(merged));
    } catch (_) {}
    onUpdate(merged);
  };

  try {
    const unsubMaster = onSnapshot(
      doc(firestoreDb, 'attendance', MEMO_MASTER_DOC_ID),
      (snap) => {
        recordFirestoreReads(1);
        if (!snap.exists()) return;
        const data = snap.data() || {};
        if (Array.isArray(data.deletedMemoIds)) {
          saveDeletedInternalMemoIds([...getDeletedInternalMemoIds(), ...data.deletedMemoIds]);
        }
        latestMasterMemos = Array.isArray(data.memos) ? data.memos : [];
        emitMerged();
      },
      (err: any) => {
        markFirestoreQuotaExceeded(err);
        markFirestorePermissionDenied(err);
      }
    );
    unsubs.push(unsubMaster);
  } catch (_) {}

  try {
    const unsubColl = onSnapshot(
      collection(firestoreDb, 'internal_memos'),
      (snap) => {
        recordFirestoreReads(Math.max(1, snap.size));
        const list: InternalMemo[] = [];
        snap.forEach((d) => {
          const data = d.data() as InternalMemo;
          if (data && (data.id || d.id)) {
            list.push({ ...data, id: data.id || d.id });
          }
        });
        latestCollectionMemos = list;
        emitMerged();
      },
      (err: any) => {
        if (!isFirestorePermissionError(err)) {
          markFirestoreQuotaExceeded(err);
        }
      }
    );
    unsubs.push(unsubColl);
  } catch (_) {}

  return () => {
    unsubs.forEach((u) => {
      try { u(); } catch (_) {}
    });
  };
};

export const deleteInternalMemoFromFirestore = async (id: string): Promise<void> => {
  if (!id) return;
  const deletedIds = addDeletedInternalMemoId(id);

  let remaining: InternalMemo[] = [];
  try {
    const stored = localStorage.getItem(STORAGE_KEY_INTERNAL_MEMOS);
    if (stored) {
      const list: InternalMemo[] = JSON.parse(stored);
      remaining = list.filter((m) => m && m.id !== id);
      localStorage.setItem(STORAGE_KEY_INTERNAL_MEMOS, JSON.stringify(remaining));
    }
  } catch (err) {
    console.warn('Failed to delete internal memo locally:', err);
  }

  try {
    apiFetch(`/api/internal-memos/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  } catch (_) {}

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) return;

  try {
    await deleteDoc(doc(firestoreDb, 'internal_memos', sanitizeFirestoreDocId(id)));
    recordFirestoreDeletes(1);
  } catch (err: any) {
    if (!isFirestorePermissionError(err)) {
      markFirestoreQuotaExceeded(err);
    }
  }

  // Perbarui master doc agar penghapusan langsung tersinkron ke perangkat lain
  if (!isFirestorePermissionDenied()) {
    await writeMemoMasterFallbackDoc(remaining, deletedIds).catch(() => {});
  }
};

// --- Employee Loans Cloud Firestore + Local + Server Sync Methods ---
const STORAGE_KEY_EMPLOYEE_LOANS_SYNC = 'nmsa_employee_loans_v1';
const DELETED_LOAN_IDS_KEY = 'nmsa_deleted_employee_loan_ids';
const LOANS_MASTER_DOC_ID = 'employee_loans_master';

export const getDeletedLoanIds = (): string[] => {
  try {
    const raw = localStorage.getItem(DELETED_LOAN_IDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    }
  } catch (_) {}
  return [];
};

export const saveDeletedLoanIds = (ids: string[]): string[] => {
  const unique = Array.from(new Set((ids || []).map(String).filter(Boolean))).slice(-300);
  try {
    localStorage.setItem(DELETED_LOAN_IDS_KEY, JSON.stringify(unique));
  } catch (_) {}
  return unique;
};

export const addDeletedLoanId = (loanId: string): string[] => {
  const current = getDeletedLoanIds();
  if (loanId && !current.includes(loanId)) current.push(loanId);
  return saveDeletedLoanIds(current);
};

export const mergeEmployeeLoansSafely = (
  lists: EmployeeLoan[][],
  deletedIds: string[] = []
): EmployeeLoan[] => {
  const delSet = new Set(deletedIds.map(String));
  const map = new Map<string, EmployeeLoan>();
  lists.forEach((arr) => {
    (arr || []).forEach((loan) => {
      if (!loan || !loan.id || delSet.has(String(loan.id))) return;
      const existing = map.get(loan.id);
      if (!existing) {
        map.set(loan.id, loan);
      } else {
        const existingTs = new Date(existing.updatedAt || existing.createdAt || existing.tanggalPermohonan || 0).getTime();
        const incomingTs = new Date(loan.updatedAt || loan.createdAt || loan.tanggalPermohonan || 0).getTime();
        if (incomingTs >= existingTs) {
          map.set(loan.id, {
            ...existing,
            ...loan,
            driveUrl: loan.driveUrl || existing.driveUrl,
            driveFileId: loan.driveFileId || existing.driveFileId,
            driveFolderPath: loan.driveFolderPath || existing.driveFolderPath,
          });
        } else {
          map.set(loan.id, {
            ...loan,
            ...existing,
            driveUrl: existing.driveUrl || loan.driveUrl,
            driveFileId: existing.driveFileId || loan.driveFileId,
            driveFolderPath: existing.driveFolderPath || loan.driveFolderPath,
          });
        }
      }
    });
  });
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt || b.tanggalPermohonan || 0).getTime() - new Date(a.createdAt || a.tanggalPermohonan || 0).getTime()
  );
};

const writeLoansMasterDoc = async (loansList: EmployeeLoan[], deletedIds: string[]): Promise<boolean> => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) return false;
  try {
    const cleanLoans = cleanUndefined(loansList.slice(0, 200));
    await setDoc(
      doc(firestoreDb, 'attendance', LOANS_MASTER_DOC_ID),
      {
        employeeLoans: cleanLoans,
        deletedLoanIds: deletedIds.slice(-200),
        totalLoans: cleanLoans.length,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    recordFirestoreWrites(1);
    return true;
  } catch (err: any) {
    markFirestoreQuotaExceeded(err);
    markFirestorePermissionDenied(err);
    if (!isFirestorePermissionError(err)) {
      console.warn('⚠️ Notice menyimpan attendance/employee_loans_master:', err?.message || err);
    }
    return false;
  }
};

export const loadEmployeeLoansFromFirestore = async (): Promise<EmployeeLoan[] | null> => {
  let localList: EmployeeLoan[] = [];
  let deletedIds = getDeletedLoanIds();
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC);
    if (raw) localList = JSON.parse(raw);
  } catch (_) {}

  const sources: EmployeeLoan[][] = [];

  if (isFirebaseConfigured() && firestoreDb && hasAuthenticatedFirebaseUser() && !isFirestoreQuotaExceeded() && !isFirestorePermissionDenied()) {
    try {
      const masterSnap = await getDoc(doc(firestoreDb, 'attendance', LOANS_MASTER_DOC_ID));
      recordFirestoreReads(1);
      if (masterSnap.exists()) {
        const mData = masterSnap.data() || {};
        if (Array.isArray(mData.deletedLoanIds)) {
          deletedIds = saveDeletedLoanIds([...deletedIds, ...mData.deletedLoanIds]);
        }
        if (Array.isArray(mData.employeeLoans) && mData.employeeLoans.length > 0) {
          sources.push(mData.employeeLoans);
        }
      }
    } catch (err: any) {
      markFirestoreQuotaExceeded(err);
      markFirestorePermissionDenied(err);
    }

    if (!isFirestorePermissionDenied() && !isFirestoreQuotaExceeded()) {
      try {
        const snap = await getDocs(collection(firestoreDb, 'employee_loans'));
        if (!snap.empty) {
          recordFirestoreReads(snap.size);
          const fsLoans: EmployeeLoan[] = [];
          snap.forEach((d) => {
            const data = d.data() as EmployeeLoan;
            if (data && (data.id || d.id)) {
              fsLoans.push({ ...data, id: data.id || d.id });
            }
          });
          if (fsLoans.length > 0) sources.push(fsLoans);
        }
      } catch (err: any) {
        if (!isFirestorePermissionError(err)) {
          markFirestoreQuotaExceeded(err);
        }
      }
    }
  }

  try {
    const res = await apiFetch('/api/unified-storage?scope=loans');
    if (res.ok) {
      const srv = await res.json();
      if (Array.isArray(srv?.deletedLoanIds)) {
        deletedIds = saveDeletedLoanIds([...deletedIds, ...srv.deletedLoanIds]);
      }
      const srvLoans = srv?.employeeLoans || srv?.raw?.employeeLoans;
      if (Array.isArray(srvLoans) && srvLoans.length > 0) {
        sources.push(srvLoans);
      }
    }
  } catch (_) {}

  if (sources.length === 0 && localList.length === 0) return null;
  sources.push(localList);
  const merged = mergeEmployeeLoansSafely(sources, deletedIds);
  try {
    localStorage.setItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC, JSON.stringify(merged));
  } catch (_) {}
  return merged;
};

export const saveSingleEmployeeLoanToFirestore = async (loan: EmployeeLoan): Promise<boolean> => {
  if (!loan || !loan.id) return false;
  const deletedIds = saveDeletedLoanIds(getDeletedLoanIds().filter((x) => x !== loan.id));

  let updatedLocal: EmployeeLoan[] = [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC);
    const list: EmployeeLoan[] = raw ? JSON.parse(raw) : [];
    updatedLocal = [loan, ...list.filter((l) => l && l.id !== loan.id)];
    localStorage.setItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC, JSON.stringify(updatedLocal));
  } catch (_) {}

  apiFetch('/api/employee-loans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loan, deletedLoanIds: deletedIds }),
  }).catch(() => {});

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) return false;

  // Simpan master doc terlebih dahulu agar aman; baru simpan dokumen per item jika tidak ditolak rules
  const savedMaster = await writeLoansMasterDoc(updatedLocal.length > 0 ? updatedLocal : [loan], deletedIds);

  let savedDoc = false;
  if (!isFirestorePermissionDenied() && !isFirestoreQuotaExceeded()) {
    try {
      await setDoc(doc(firestoreDb, 'employee_loans', sanitizeFirestoreDocId(loan.id)), cleanUndefined(loan), { merge: true });
      recordFirestoreWrites(1);
      savedDoc = true;
    } catch (err: any) {
      if (!isFirestorePermissionError(err)) {
        markFirestoreQuotaExceeded(err);
      }
    }
  }

  return savedDoc || savedMaster;
};

export const saveEmployeeLoansToFirestore = async (
  loansList: EmployeeLoan[],
  deletedIdsOverride?: string[]
): Promise<boolean> => {
  const deletedIds = deletedIdsOverride !== undefined
    ? saveDeletedLoanIds(deletedIdsOverride)
    : getDeletedLoanIds();

  const delSet = new Set(deletedIds.map(String));
  const cleanList = (loansList || []).filter((l) => l && l.id && !delSet.has(String(l.id)));

  try {
    localStorage.setItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC, JSON.stringify(cleanList));
  } catch (_) {}

  apiFetch('/api/unified-storage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeLoans: cleanList, deletedLoanIds: deletedIds }),
  }).catch(() => {});

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) return false;

  const savedMaster = await writeLoansMasterDoc(cleanList, deletedIds);
  if (!savedMaster || isFirestorePermissionDenied() || isFirestoreQuotaExceeded()) {
    return savedMaster;
  }

  // Sync per-document juga jika rules mengizinkan
  try {
    const batch = writeBatch(firestoreDb);
    cleanList.slice(0, 100).forEach((l) => {
      batch.set(doc(firestoreDb!, 'employee_loans', sanitizeFirestoreDocId(l.id)), cleanUndefined(l), { merge: true });
    });
    await batch.commit();
    recordFirestoreWrites(cleanList.slice(0, 100).length);
  } catch (err: any) {
    if (!isFirestorePermissionError(err)) {
      markFirestoreQuotaExceeded(err);
    }
  }

  return savedMaster;
};

export const deleteEmployeeLoanFromFirestore = async (loanId: string): Promise<boolean> => {
  if (!loanId) return false;
  const deletedIds = addDeletedLoanId(loanId);

  let remaining: EmployeeLoan[] = [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC);
    if (raw) {
      const list: EmployeeLoan[] = JSON.parse(raw);
      remaining = list.filter((l) => l && l.id !== loanId);
      localStorage.setItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC, JSON.stringify(remaining));
    }
  } catch (_) {}

  apiFetch(`/api/employee-loans/${encodeURIComponent(loanId)}`, { method: 'DELETE' }).catch(() => {});

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) return false;

  const savedMaster = await writeLoansMasterDoc(remaining, deletedIds);
  if (savedMaster && !isFirestorePermissionDenied() && !isFirestoreQuotaExceeded()) {
    try {
      await deleteDoc(doc(firestoreDb, 'employee_loans', sanitizeFirestoreDocId(loanId)));
      recordFirestoreDeletes(1);
    } catch (err: any) {
      if (!isFirestorePermissionError(err)) {
        markFirestoreQuotaExceeded(err);
      }
    }
  }

  return savedMaster;
};

export const subscribeToEmployeeLoansFromFirestore = (
  onUpdate: (loans: EmployeeLoan[], deletedIds: string[]) => void
): (() => void) => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied()) {
    return () => {};
  }

  const unsubs: Array<() => void> = [];
  let masterLoans: EmployeeLoan[] = [];
  let collLoans: EmployeeLoan[] = [];

  const emitMerged = () => {
    let localList: EmployeeLoan[] = [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC);
      if (raw) localList = JSON.parse(raw);
    } catch (_) {}
    const deletedIds = getDeletedLoanIds();
    const merged = mergeEmployeeLoansSafely([collLoans, masterLoans, localList], deletedIds);
    try {
      localStorage.setItem(STORAGE_KEY_EMPLOYEE_LOANS_SYNC, JSON.stringify(merged));
    } catch (_) {}
    onUpdate(merged, deletedIds);
  };

  try {
    const unsubMaster = onSnapshot(
      doc(firestoreDb, 'attendance', LOANS_MASTER_DOC_ID),
      (snap) => {
        recordFirestoreReads(1);
        if (!snap.exists()) return;
        const data = snap.data() || {};
        if (Array.isArray(data.deletedLoanIds)) {
          saveDeletedLoanIds([...getDeletedLoanIds(), ...data.deletedLoanIds]);
        }
        masterLoans = Array.isArray(data.employeeLoans) ? data.employeeLoans : [];
        emitMerged();
      },
      (err: any) => {
        markFirestoreQuotaExceeded(err);
        markFirestorePermissionDenied(err);
      }
    );
    unsubs.push(unsubMaster);
  } catch (_) {}

  try {
    const unsubColl = onSnapshot(
      collection(firestoreDb, 'employee_loans'),
      (snap) => {
        recordFirestoreReads(Math.max(1, snap.size));
        const list: EmployeeLoan[] = [];
        snap.forEach((d) => {
          const data = d.data() as EmployeeLoan;
          if (data && (data.id || d.id)) {
            list.push({ ...data, id: data.id || d.id });
          }
        });
        collLoans = list;
        emitMerged();
      },
      (err: any) => {
        if (!isFirestorePermissionError(err)) {
          markFirestoreQuotaExceeded(err);
        }
      }
    );
    unsubs.push(unsubColl);
  } catch (_) {}

  return () => {
    unsubs.forEach((u) => {
      try { u(); } catch (_) {}
    });
  };
};

// --- Monthly Recurring Transactions Cloud Sync (Single master doc on existing attendance collection) ---
export const loadMonthlyTransactionsFromFirestore = async (): Promise<{ items: MonthlyRecurringTransaction[]; deletedIds: string[] } | null> => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) return null;
  const docPath = 'attendance/monthly_transactions_master';
  try {
    const docRef = doc(firestoreDb, 'attendance', 'monthly_transactions_master');
    const snap = await withTimeout(getDoc(docRef), 10000, 'Memuat transaksi bulanan');
    recordFirestoreReads(1);
    if (snap.exists()) {
      const data = snap.data() || {};
      const items: MonthlyRecurringTransaction[] = Array.isArray(data.monthlyTransactions) ? data.monthlyTransactions : [];
      const deletedIds: string[] = Array.isArray(data.deletedMonthlyIds) ? data.deletedMonthlyIds.map(String) : [];
      return { items, deletedIds };
    }
    return { items: [], deletedIds: [] };
  } catch (err: any) {
    if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
      markFirestoreQuotaExceeded(err);
    } else if (isFirestorePermissionError(err)) {
      markFirestorePermissionDenied(err);
    } else {
      markFirestoreInternalAssertion(err);
      console.warn(`⚠️ Gagal memuat ${docPath} dari Firestore:`, err?.message || err);
    }
    return null;
  }
};

export const saveMonthlyTransactionsToFirestore = async (
  items: MonthlyRecurringTransaction[],
  deletedIds: string[] = []
): Promise<boolean> => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) return false;
  const docPath = 'attendance/monthly_transactions_master';
  try {
    const docRef = doc(firestoreDb, 'attendance', 'monthly_transactions_master');
    const delSet = new Set(deletedIds.map(String));
    const cleanItems = cleanUndefined(
      items.filter(item => item && item.id && !delSet.has(String(item.id)))
    );
    await withTimeout(
      setDoc(
        docRef,
        {
          monthlyTransactions: cleanItems,
          deletedMonthlyIds: Array.from(delSet).slice(-200),
          totalItems: cleanItems.length,
          updatedAt: new Date().toISOString()
        },
        { merge: true }
      ),
      10000,
      'Menyimpan transaksi bulanan'
    );
    recordFirestoreWrites(1);
    return true;
  } catch (err: any) {
    if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
      markFirestoreQuotaExceeded(err);
    } else if (isFirestorePermissionError(err)) {
      markFirestorePermissionDenied(err);
    } else {
      markFirestoreInternalAssertion(err);
      console.warn(`⚠️ Gagal menyimpan ${docPath} ke Firestore:`, err?.message || err);
    }
    return false;
  }
};

export const subscribeToMonthlyTransactionsFromFirestore = (
  onUpdate: (items: MonthlyRecurringTransaction[], deletedIds: string[]) => void
): (() => void) => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return () => {};
  }
  try {
    const docRef = doc(firestoreDb, 'attendance', 'monthly_transactions_master');
    return onSnapshot(
      docRef,
      (snap) => {
        recordFirestoreReads(1);
        if (snap.exists()) {
          const data = snap.data() || {};
          const items: MonthlyRecurringTransaction[] = Array.isArray(data.monthlyTransactions) ? data.monthlyTransactions : [];
          const deletedIds: string[] = Array.isArray(data.deletedMonthlyIds) ? data.deletedMonthlyIds.map(String) : [];
          onUpdate(items, deletedIds);
        }
      },
      (err: any) => {
        if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
          markFirestoreQuotaExceeded(err);
        } else if (isFirestorePermissionError(err)) {
          markFirestorePermissionDenied(err);
        } else {
          markFirestoreInternalAssertion(err);
          console.warn('⚠️ Realtime listener monthly_transactions_master notice:', err?.message || err);
        }
      }
    );
  } catch (err) {
    markFirestoreInternalAssertion(err);
    return () => {};
  }
};

// --- Employee Leave Letters (Surat Permohonan Cuti) Cloud Sync ---
const STORAGE_KEY_LEAVE_LETTERS_SYNC = 'nmsa_leave_letters_v1';
const DELETED_LEAVE_LETTER_IDS_KEY = 'nmsa_deleted_leave_letter_ids';
const LEAVE_LETTERS_MASTER_DOC_ID = 'leave_letters_master';

export const getDeletedLeaveLetterIds = (): string[] => {
  try {
    const raw = localStorage.getItem(DELETED_LEAVE_LETTER_IDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    }
  } catch (_) {}
  return [];
};

export const saveDeletedLeaveLetterIds = (ids: string[]): string[] => {
  const unique = Array.from(new Set((ids || []).map(String).filter(Boolean))).slice(-300);
  try {
    localStorage.setItem(DELETED_LEAVE_LETTER_IDS_KEY, JSON.stringify(unique));
  } catch (_) {}
  return unique;
};

export const addDeletedLeaveLetterId = (letterId: string): string[] => {
  const current = getDeletedLeaveLetterIds();
  if (letterId && !current.includes(letterId)) current.push(letterId);
  return saveDeletedLeaveLetterIds(current);
};

export const mergeLeaveLettersSafely = (
  lists: EmployeeLeaveLetter[][],
  deletedIds: string[] = []
): EmployeeLeaveLetter[] => {
  const delSet = new Set(deletedIds.map(String));
  const map = new Map<string, EmployeeLeaveLetter>();
  lists.forEach((arr) => {
    (arr || []).forEach((item) => {
      if (!item || !item.id || delSet.has(String(item.id))) return;
      const existing = map.get(item.id);
      if (!existing) {
        map.set(item.id, item);
      } else {
        const existingTs = new Date(existing.updatedAt || existing.createdAt || existing.tanggalSurat || 0).getTime();
        const incomingTs = new Date(item.updatedAt || item.createdAt || item.tanggalSurat || 0).getTime();
        map.set(item.id, incomingTs >= existingTs ? { ...existing, ...item } : { ...item, ...existing });
      }
    });
  });
  return Array.from(map.values()).sort(
    (a, b) =>
      new Date(b.updatedAt || b.createdAt || b.tanggalSurat || 0).getTime() -
      new Date(a.updatedAt || a.createdAt || a.tanggalSurat || 0).getTime()
  );
};

export const loadLeaveLettersFromFirestore = async (): Promise<EmployeeLeaveLetter[] | null> => {
  let localList: EmployeeLeaveLetter[] = [];
  let deletedIds = getDeletedLeaveLetterIds();
  try {
    const raw = localStorage.getItem(STORAGE_KEY_LEAVE_LETTERS_SYNC);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) localList = parsed;
    }
  } catch (_) {}

  const sources: EmployeeLeaveLetter[][] = [];

  if (
    isFirebaseConfigured() &&
    firestoreDb &&
    hasAuthenticatedFirebaseUser() &&
    !isFirestoreQuotaExceeded() &&
    !isFirestorePermissionDenied() &&
    !isFirestoreInternalDegraded()
  ) {
    try {
      const masterSnap = await withTimeout(
        getDoc(doc(firestoreDb, 'attendance', LEAVE_LETTERS_MASTER_DOC_ID)),
        10000,
        'Memuat surat cuti'
      );
      recordFirestoreReads(1);
      if (masterSnap.exists()) {
        const data = masterSnap.data() || {};
        if (Array.isArray(data.deletedLeaveLetterIds)) {
          deletedIds = saveDeletedLeaveLetterIds([...deletedIds, ...data.deletedLeaveLetterIds]);
        }
        if (Array.isArray(data.leaveLetters) && data.leaveLetters.length > 0) {
          sources.push(data.leaveLetters);
        }
      }
    } catch (err: any) {
      markFirestoreQuotaExceeded(err);
      markFirestorePermissionDenied(err);
      markFirestoreInternalAssertion(err);
    }
  }

  try {
    const res = await apiFetch('/api/unified-storage?scope=leave_letters');
    if (res.ok) {
      const srv = await res.json();
      if (Array.isArray(srv?.deletedLeaveLetterIds)) {
        deletedIds = saveDeletedLeaveLetterIds([...deletedIds, ...srv.deletedLeaveLetterIds]);
      }
      if (Array.isArray(srv?.leaveLetters) && srv.leaveLetters.length > 0) {
        sources.push(srv.leaveLetters);
      }
    }
  } catch (_) {}

  if (sources.length === 0 && localList.length === 0) return [];
  const merged = mergeLeaveLettersSafely([...sources, localList], deletedIds);
  try {
    localStorage.setItem(STORAGE_KEY_LEAVE_LETTERS_SYNC, JSON.stringify(merged));
  } catch (_) {}
  return merged;
};

export const saveLeaveLettersToFirestore = async (
  letters: EmployeeLeaveLetter[],
  deletedIdsOverride?: string[]
): Promise<boolean> => {
  const deletedIds = deletedIdsOverride ?? getDeletedLeaveLetterIds();
  const cleanList = cleanUndefined(
    (letters || []).filter((l) => l && l.id && !deletedIds.includes(String(l.id)))
  );
  try {
    localStorage.setItem(STORAGE_KEY_LEAVE_LETTERS_SYNC, JSON.stringify(cleanList));
  } catch (_) {}

  apiFetch('/api/unified-storage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      leaveLetters: cleanList,
      deletedLeaveLetterIds: deletedIds.slice(-300),
    }),
  }).catch(() => {});

  if (
    !isFirebaseConfigured() ||
    !firestoreDb ||
    !hasAuthenticatedFirebaseUser() ||
    isFirestoreQuotaExceeded() ||
    isFirestorePermissionDenied() ||
    isFirestoreInternalDegraded()
  ) {
    return false;
  }

  try {
    await withTimeout(
      setDoc(
        doc(firestoreDb, 'attendance', LEAVE_LETTERS_MASTER_DOC_ID),
        {
          leaveLetters: cleanList.slice(0, 250),
          deletedLeaveLetterIds: deletedIds.slice(-250),
          totalLetters: cleanList.length,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      ),
      10000,
      'Menyimpan surat cuti'
    );
    recordFirestoreWrites(1);
    return true;
  } catch (err: any) {
    markFirestoreQuotaExceeded(err);
    markFirestorePermissionDenied(err);
    markFirestoreInternalAssertion(err);
    return false;
  }
};

export const deleteLeaveLetterFromFirestore = async (
  letterId: string,
  remainingLetters: EmployeeLeaveLetter[]
): Promise<boolean> => {
  const updatedDelIds = addDeletedLeaveLetterId(letterId);
  const filtered = (remainingLetters || []).filter((l) => l.id !== letterId);
  return saveLeaveLettersToFirestore(filtered, updatedDelIds);
};

export const subscribeToLeaveLettersFromFirestore = (
  onUpdate: (letters: EmployeeLeaveLetter[], deletedIds: string[]) => void
): (() => void) => {
  if (
    !isFirebaseConfigured() ||
    !firestoreDb ||
    !hasAuthenticatedFirebaseUser() ||
    isFirestoreQuotaExceeded() ||
    isFirestorePermissionDenied() ||
    isFirestoreInternalDegraded()
  ) {
    return () => {};
  }
  try {
    const docRef = doc(firestoreDb, 'attendance', LEAVE_LETTERS_MASTER_DOC_ID);
    return onSnapshot(
      docRef,
      (snap) => {
        recordFirestoreReads(1);
        if (snap.exists()) {
          const data = snap.data() || {};
          const letters: EmployeeLeaveLetter[] = Array.isArray(data.leaveLetters) ? data.leaveLetters : [];
          const delIds: string[] = Array.isArray(data.deletedLeaveLetterIds)
            ? data.deletedLeaveLetterIds.map(String)
            : [];
          onUpdate(letters, delIds);
        }
      },
      (err: any) => {
        markFirestoreQuotaExceeded(err);
        markFirestorePermissionDenied(err);
        markFirestoreInternalAssertion(err);
      }
    );
  } catch (_) {
    return () => {};
  }
};

// --- Daftar Perusahaan Kena PPh 23 Bupot & Bebas E-Bupot (Cache-First Cloud Sync) ---
const BUPOT_EXEMPT_MASTER_DOC_ID = 'bupot_exempt_companies_master';
const PPH23_COMPANIES_MASTER_DOC_ID = 'pph23_companies_master';
const PPH23_OBLIGATED_STORAGE_KEY = 'nmsa_pph23_obligated_companies_v1';
const PPH23_OBLIGATED_DELETED_KEY = 'nmsa_pph23_obligated_deleted_ids_v1';
const BUPOT_EXEMPT_STORAGE_KEY = 'nmsa_bupot_exempt_companies_v1';
const BUPOT_EXEMPT_DELETED_KEY = 'nmsa_bupot_exempt_deleted_ids_v1';
const PPH23_CACHE_META_KEY = 'nmsa_pph23_firebase_cache_meta_v1';

const mergeClassificationItemsById = <T extends { id: string; createdAt?: string; updatedAt?: string }>(
  lists: T[][],
  deletedIds: string[] = []
): T[] => {
  const delSet = new Set((deletedIds || []).map(String));
  const map = new Map<string, T>();
  lists.forEach((arr) => {
    (arr || []).forEach((item) => {
      if (!item || !item.id || delSet.has(String(item.id))) return;
      const key = String(item.id);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, item);
      } else {
        const tEx = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
        const tIn = new Date(item.updatedAt || item.createdAt || 0).getTime();
        map.set(key, tIn >= tEx ? { ...existing, ...item } : { ...item, ...existing });
      }
    });
  });
  return Array.from(map.values());
};

export const readLocalPph23ClassificationCache = (): {
  obligated: Pph23CompanyRule[];
  exempt: BupotExemptCompany[];
  deletedObligatedIds: string[];
  deletedExemptIds: string[];
  meta: Pph23CacheMeta;
} => {
  let obligated: Pph23CompanyRule[] = [];
  let exempt: BupotExemptCompany[] = [];
  let deletedObligatedIds: string[] = [];
  let deletedExemptIds: string[] = [];
  let meta: Pph23CacheMeta = {
    hydratedFromFirebase: false,
    lastReadAt: null,
    lastSavedAt: null,
    source: 'cache',
    obligatedCount: 0,
    exemptCount: 0,
  };
  try {
    const obRaw = localStorage.getItem(PPH23_OBLIGATED_STORAGE_KEY);
    if (obRaw) {
      const parsed = JSON.parse(obRaw);
      if (Array.isArray(parsed)) obligated = parsed;
    }
    const obDelRaw = localStorage.getItem(PPH23_OBLIGATED_DELETED_KEY);
    if (obDelRaw) {
      const parsed = JSON.parse(obDelRaw);
      if (Array.isArray(parsed)) deletedObligatedIds = parsed.map(String);
    }
    const exRaw = localStorage.getItem(BUPOT_EXEMPT_STORAGE_KEY);
    if (exRaw) {
      const parsed = JSON.parse(exRaw);
      if (Array.isArray(parsed)) exempt = parsed;
    }
    const exDelRaw = localStorage.getItem(BUPOT_EXEMPT_DELETED_KEY);
    if (exDelRaw) {
      const parsed = JSON.parse(exDelRaw);
      if (Array.isArray(parsed)) deletedExemptIds = parsed.map(String);
    }
    const metaRaw = localStorage.getItem(PPH23_CACHE_META_KEY);
    if (metaRaw) {
      const parsed = JSON.parse(metaRaw);
      if (parsed && typeof parsed === 'object') {
        meta = { ...meta, ...parsed };
      }
    }
  } catch (_) {}
  meta.obligatedCount = obligated.length;
  meta.exemptCount = exempt.length;
  return { obligated, exempt, deletedObligatedIds, deletedExemptIds, meta };
};

export const writeLocalPph23ClassificationCache = (params: {
  obligated: Pph23CompanyRule[];
  exempt: BupotExemptCompany[];
  deletedObligatedIds: string[];
  deletedExemptIds: string[];
  metaPatch?: Partial<Pph23CacheMeta>;
}): Pph23CacheMeta => {
  const prev = readLocalPph23ClassificationCache().meta;
  const nextMeta: Pph23CacheMeta = {
    ...prev,
    ...(params.metaPatch || {}),
    obligatedCount: params.obligated.length,
    exemptCount: params.exempt.length,
  };
  try {
    localStorage.setItem(PPH23_OBLIGATED_STORAGE_KEY, JSON.stringify(params.obligated));
    localStorage.setItem(PPH23_OBLIGATED_DELETED_KEY, JSON.stringify(params.deletedObligatedIds));
    localStorage.setItem(BUPOT_EXEMPT_STORAGE_KEY, JSON.stringify(params.exempt));
    localStorage.setItem(BUPOT_EXEMPT_DELETED_KEY, JSON.stringify(params.deletedExemptIds));
    localStorage.setItem(PPH23_CACHE_META_KEY, JSON.stringify(nextMeta));
  } catch (_) {}
  return nextMeta;
};

let inFlightPph23CacheFirstLoad: Promise<{
  obligated: Pph23CompanyRule[];
  exempt: BupotExemptCompany[];
  deletedObligatedIds: string[];
  deletedExemptIds: string[];
  fromCache: boolean;
  meta: Pph23CacheMeta;
}> | null = null;

/**
 * Membaca data Perusahaan Kena PPh 23 Bupot & Tidak Kena PPh 23 dengan pola Cache-First:
 * - Jika cache lokal sudah terisi (atau sudah pernah terhidrasi & tidak kosong), langsung kembalikan dari cache (0 read Firebase).
 * - Jika cache lokal kosong (atau forceRefresh = true), baru membaca 1 dokumen master dari Firebase Firestore lalu menyimpannya ke cache.
 */
export const loadPph23CompaniesCacheFirst = async (
  forceRefresh: boolean = false
): Promise<{
  obligated: Pph23CompanyRule[];
  exempt: BupotExemptCompany[];
  deletedObligatedIds: string[];
  deletedExemptIds: string[];
  fromCache: boolean;
  meta: Pph23CacheMeta;
}> => {
  const local = readLocalPph23ClassificationCache();
  const hasCachedRecords = local.obligated.length > 0 || local.exempt.length > 0;

  if (!forceRefresh && hasCachedRecords && local.meta.hydratedFromFirebase) {
    return {
      obligated: local.obligated,
      exempt: local.exempt,
      deletedObligatedIds: local.deletedObligatedIds,
      deletedExemptIds: local.deletedExemptIds,
      fromCache: true,
      meta: { ...local.meta, source: 'cache' },
    };
  }

  if (inFlightPph23CacheFirstLoad && !forceRefresh) {
    return inFlightPph23CacheFirstLoad;
  }

  const runner = (async () => {
    let cloudObligated: Pph23CompanyRule[] = [];
    let cloudExempt: BupotExemptCompany[] = [];
    let cloudDelObligated: string[] = [];
    let cloudDelExempt: string[] = [];
    let readSucceeded = false;

    if (
      isFirebaseConfigured() &&
      firestoreDb &&
      hasAuthenticatedFirebaseUser() &&
      !isFirestoreQuotaExceeded() &&
      !isFirestorePermissionDenied() &&
      !isFirestoreInternalDegraded()
    ) {
      try {
        const masterRef = doc(firestoreDb, 'attendance', PPH23_COMPANIES_MASTER_DOC_ID);
        const snap = await withTimeout(getDoc(masterRef), 10000, 'Memuat data perusahaan PPh 23 Bupot');
        recordFirestoreReads(1);
        readSucceeded = true;

        if (snap.exists()) {
          const data = snap.data() || {};
          cloudObligated = Array.isArray(data.pph23ObligatedCompanies) ? data.pph23ObligatedCompanies : [];
          cloudExempt = Array.isArray(data.bupotExemptCompanies) ? data.bupotExemptCompanies : [];
          cloudDelObligated = Array.isArray(data.deletedPph23ObligatedIds) ? data.deletedPph23ObligatedIds.map(String) : [];
          cloudDelExempt = Array.isArray(data.deletedBupotExemptIds) ? data.deletedBupotExemptIds.map(String) : [];
        } else {
          // Migrasi satu kali dari dokumen lama bupot_exempt_companies_master jika master baru belum dibuat
          const legacyRef = doc(firestoreDb, 'attendance', BUPOT_EXEMPT_MASTER_DOC_ID);
          const legacySnap = await withTimeout(getDoc(legacyRef), 10000, 'Memuat data lama bebas E-Bupot');
          recordFirestoreReads(1);
          if (legacySnap.exists()) {
            const legacyData = legacySnap.data() || {};
            cloudExempt = Array.isArray(legacyData.bupotExemptCompanies) ? legacyData.bupotExemptCompanies : [];
            cloudDelExempt = Array.isArray(legacyData.deletedBupotExemptIds) ? legacyData.deletedBupotExemptIds.map(String) : [];
          }
        }
      } catch (err: any) {
        if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
          markFirestoreQuotaExceeded(err);
        } else if (isFirestorePermissionError(err)) {
          markFirestorePermissionDenied(err);
        } else {
          markFirestoreInternalAssertion(err);
          console.warn('⚠️ Gagal membaca pph23_companies_master dari Firestore:', err?.message || err);
        }
      }
    }

    // Jika cache kosong dan Firebase belum tersedia/kosong, cek cadangan server unified-storage (0 read Firebase)
    let serverObligated: Pph23CompanyRule[] = [];
    let serverExempt: BupotExemptCompany[] = [];
    let serverDelObligated: string[] = [];
    let serverDelExempt: string[] = [];
    try {
      const srvRes = await apiFetch('/api/unified-storage?scope=pph23');
      if (srvRes.ok) {
        const srv = await srvRes.json();
        serverObligated = Array.isArray(srv?.pph23ObligatedCompanies) ? srv.pph23ObligatedCompanies : [];
        serverExempt = Array.isArray(srv?.bupotExemptCompanies) ? srv.bupotExemptCompanies : [];
        serverDelObligated = Array.isArray(srv?.deletedPph23ObligatedIds) ? srv.deletedPph23ObligatedIds.map(String) : [];
        serverDelExempt = Array.isArray(srv?.deletedBupotExemptIds) ? srv.deletedBupotExemptIds.map(String) : [];
      }
    } catch (_) {}

    const mergedDelObligated = Array.from(
      new Set([...local.deletedObligatedIds, ...cloudDelObligated, ...serverDelObligated])
    ).slice(-300);
    const mergedDelExempt = Array.from(
      new Set([...local.deletedExemptIds, ...cloudDelExempt, ...serverDelExempt])
    ).slice(-300);

    const mergedObligated = mergeClassificationItemsById(
      [local.obligated, cloudObligated, serverObligated],
      mergedDelObligated
    );
    const mergedExempt = mergeClassificationItemsById(
      [local.exempt, cloudExempt, serverExempt],
      mergedDelExempt
    );

    const nowIso = new Date().toISOString();
    const nextMeta = writeLocalPph23ClassificationCache({
      obligated: mergedObligated,
      exempt: mergedExempt,
      deletedObligatedIds: mergedDelObligated,
      deletedExemptIds: mergedDelExempt,
      metaPatch: {
        hydratedFromFirebase: readSucceeded || local.meta.hydratedFromFirebase || mergedObligated.length > 0 || mergedExempt.length > 0,
        lastReadAt: readSucceeded ? nowIso : local.meta.lastReadAt,
        source: readSucceeded ? 'firebase' : 'cache',
      },
    });

    return {
      obligated: mergedObligated,
      exempt: mergedExempt,
      deletedObligatedIds: mergedDelObligated,
      deletedExemptIds: mergedDelExempt,
      fromCache: !readSucceeded,
      meta: nextMeta,
    };
  })().finally(() => {
    inFlightPph23CacheFirstLoad = null;
  });

  if (!forceRefresh) {
    inFlightPph23CacheFirstLoad = runner;
  }
  return runner;
};

/**
 * Menyimpan seluruh daftar Perusahaan Kena PPh 23 Bupot & Tidak Kena PPh 23 ke cache lokal dan 1 dokumen Firestore.
 */
export const savePph23CompaniesToFirestore = async (
  obligatedItems: Pph23CompanyRule[],
  exemptItems: BupotExemptCompany[],
  deletedObligatedIds: string[] = [],
  deletedExemptIds: string[] = []
): Promise<{ savedToFirestore: boolean; meta: Pph23CacheMeta }> => {
  const delObSet = new Set((deletedObligatedIds || []).map(String));
  const delExSet = new Set((deletedExemptIds || []).map(String));
  const cleanObligated = cleanUndefined(
    (obligatedItems || []).filter((item) => item && item.id && !delObSet.has(String(item.id)))
  ) as Pph23CompanyRule[];
  const cleanExempt = cleanUndefined(
    (exemptItems || []).filter((item) => item && item.id && !delExSet.has(String(item.id)))
  ) as BupotExemptCompany[];

  const nowIso = new Date().toISOString();
  const nextMeta = writeLocalPph23ClassificationCache({
    obligated: cleanObligated,
    exempt: cleanExempt,
    deletedObligatedIds: Array.from(delObSet).slice(-300),
    deletedExemptIds: Array.from(delExSet).slice(-300),
    metaPatch: {
      hydratedFromFirebase: true,
      lastSavedAt: nowIso,
      source: 'cache',
    },
  });

  if (
    !isFirebaseConfigured() ||
    !firestoreDb ||
    !hasAuthenticatedFirebaseUser() ||
    isFirestoreQuotaExceeded() ||
    isFirestorePermissionDenied() ||
    isFirestoreInternalDegraded()
  ) {
    return { savedToFirestore: false, meta: nextMeta };
  }

  try {
    const docRef = doc(firestoreDb, 'attendance', PPH23_COMPANIES_MASTER_DOC_ID);
    await withTimeout(
      setDoc(
        docRef,
        {
          pph23ObligatedCompanies: cleanObligated,
          deletedPph23ObligatedIds: Array.from(delObSet).slice(-300),
          bupotExemptCompanies: cleanExempt,
          deletedBupotExemptIds: Array.from(delExSet).slice(-300),
          totalObligated: cleanObligated.length,
          totalExempt: cleanExempt.length,
          updatedAt: nowIso,
        },
        { merge: true }
      ),
      10000,
      'Menyimpan daftar perusahaan PPh 23 & Bebas E-Bupot'
    );
    recordFirestoreWrites(1);
    const updatedMeta = writeLocalPph23ClassificationCache({
      obligated: cleanObligated,
      exempt: cleanExempt,
      deletedObligatedIds: Array.from(delObSet).slice(-300),
      deletedExemptIds: Array.from(delExSet).slice(-300),
      metaPatch: {
        hydratedFromFirebase: true,
        lastSavedAt: nowIso,
        source: 'firebase',
      },
    });
    return { savedToFirestore: true, meta: updatedMeta };
  } catch (err: any) {
    if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
      markFirestoreQuotaExceeded(err);
    } else if (isFirestorePermissionError(err)) {
      markFirestorePermissionDenied(err);
    } else {
      markFirestoreInternalAssertion(err);
      console.warn(`⚠️ Gagal menyimpan attendance/${PPH23_COMPANIES_MASTER_DOC_ID} ke Firestore:`, err?.message || err);
    }
    return { savedToFirestore: false, meta: nextMeta };
  }
};

export const loadBupotExemptCompaniesFromFirestore = async (): Promise<{
  items: BupotExemptCompany[];
  deletedIds: string[];
} | null> => {
  const res = await loadPph23CompaniesCacheFirst(false);
  return { items: res.exempt, deletedIds: res.deletedExemptIds };
};

export const saveBupotExemptCompaniesToFirestore = async (
  items: BupotExemptCompany[],
  deletedIds: string[] = []
): Promise<boolean> => {
  const cached = readLocalPph23ClassificationCache();
  const res = await savePph23CompaniesToFirestore(
    cached.obligated,
    items,
    cached.deletedObligatedIds,
    deletedIds
  );
  return res.savedToFirestore;
};

export const subscribeToBupotExemptCompaniesFromFirestore = (
  _onUpdate: (items: BupotExemptCompany[], deletedIds: string[]) => void
): (() => void) => {
  // Dinonaktifkan untuk menghemat kuota baca harian Firebase; sinkronisasi menggunakan mode Cache-First.
  return () => {};
};

// --- Daftar Link Kop Surat Internal Memo (Firestore + Cache + Unified Storage Sync) ---
const KOP_SURAT_MASTER_DOC_ID = 'kop_surat_links_master';
const KOP_SURAT_SYNC_META_KEY = 'NMSA_KOP_SURAT_SYNC_META_V1';

interface KopSuratSyncMeta {
  hydratedFromFirebase: boolean;
  lastSyncedAt: string | null;
  lastLocalMutationAt: string | null;
  pendingSync: boolean;
}

let hasHydratedKopSuratThisSession = false;
let inFlightKopSuratLoad: Promise<{
  links: SavedKopSuratLink[];
  deletedIds: string[];
  syncedFromFirestore: boolean;
}> | null = null;

const readKopSuratSyncMeta = (): KopSuratSyncMeta => {
  try {
    const raw = localStorage.getItem(KOP_SURAT_SYNC_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          hydratedFromFirebase: Boolean(parsed.hydratedFromFirebase),
          lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
          lastLocalMutationAt: typeof parsed.lastLocalMutationAt === 'string' ? parsed.lastLocalMutationAt : null,
          pendingSync: Boolean(parsed.pendingSync),
        };
      }
    }
  } catch (_) {}
  return {
    hydratedFromFirebase: false,
    lastSyncedAt: null,
    lastLocalMutationAt: null,
    pendingSync: false,
  };
};

const writeKopSuratSyncMeta = (patch: Partial<KopSuratSyncMeta>): KopSuratSyncMeta => {
  const prev = readKopSuratSyncMeta();
  const next: KopSuratSyncMeta = {
    ...prev,
    ...patch,
  };
  try {
    localStorage.setItem(KOP_SURAT_SYNC_META_KEY, JSON.stringify(next));
  } catch (_) {}
  return next;
};

const mergeKopSuratLists = (
  primary: SavedKopSuratLink[],
  secondary: SavedKopSuratLink[],
  deletedIds: string[]
): SavedKopSuratLink[] => {
  const delSet = new Set((deletedIds || []).map(String));
  const map = new Map<string, SavedKopSuratLink>();

  [primary, secondary].forEach((arr) => {
    (arr || []).forEach((item) => {
      if (!item || !item.id || delSet.has(String(item.id))) return;
      const key = String(item.id);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, item);
      } else {
        const tEx = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
        const tIn = new Date(item.updatedAt || item.createdAt || 0).getTime();
        map.set(key, tIn > tEx ? { ...existing, ...item } : { ...item, ...existing });
      }
    });
  });

  return Array.from(map.values());
};

/**
 * Memuat daftar Link Kop Surat dari Cloud Firestore (attendance/kop_surat_links_master)
 * dengan perlindungan kuota (maksimal 1 read per sesi browser kecuali dipaksa refresh atau ada pending sync).
 */
export const loadKopSuratLinksFromFirestore = async (
  forceRefresh: boolean = false
): Promise<{
  links: SavedKopSuratLink[];
  deletedIds: string[];
  syncedFromFirestore: boolean;
}> => {
  const localMeta = readKopSuratSyncMeta();
  const localLinks = getSavedKopSuratLinks();
  const localDeletedIds = getDeletedKopSuratIds();

  if (!forceRefresh && hasHydratedKopSuratThisSession && !localMeta.pendingSync && localMeta.hydratedFromFirebase) {
    return {
      links: localLinks,
      deletedIds: localDeletedIds,
      syncedFromFirestore: false,
    };
  }

  if (inFlightKopSuratLoad && !forceRefresh) {
    return inFlightKopSuratLoad;
  }

  const runner = (async () => {
    let cloudExists = false;
    let cloudLinks: SavedKopSuratLink[] = [];
    let cloudDeletedIds: string[] = [];
    let cloudUpdatedAt: string | null = null;
    let readSucceeded = false;

    if (
      isFirebaseConfigured() &&
      firestoreDb &&
      hasAuthenticatedFirebaseUser() &&
      !isFirestoreQuotaExceeded() &&
      !isFirestorePermissionDenied() &&
      !isFirestoreInternalDegraded()
    ) {
      try {
        const masterRef = doc(firestoreDb, 'attendance', KOP_SURAT_MASTER_DOC_ID);
        const snap = await withTimeout(getDoc(masterRef), 10000, 'Memuat daftar Link Kop Surat');
        recordFirestoreReads(1);
        readSucceeded = true;
        if (snap.exists()) {
          cloudExists = true;
          const data = snap.data() || {};
          cloudLinks = Array.isArray(data.links) ? data.links : [];
          cloudDeletedIds = Array.isArray(data.deletedIds) ? data.deletedIds.map(String) : [];
          cloudUpdatedAt = typeof data.updatedAt === 'string' ? data.updatedAt : null;
        }
      } catch (err: any) {
        if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
          markFirestoreQuotaExceeded(err);
        } else if (isFirestorePermissionError(err)) {
          markFirestorePermissionDenied(err);
        } else {
          markFirestoreInternalAssertion(err);
          console.warn(`⚠️ Gagal membaca attendance/${KOP_SURAT_MASTER_DOC_ID} dari Firestore:`, err?.message || err);
        }
      }
    }

    // Cadangan server unified-storage (0 read Firebase)
    let serverLinks: SavedKopSuratLink[] = [];
    let serverDeletedIds: string[] = [];
    try {
      const srvRes = await apiFetch('/api/unified-storage?scope=kop_surat');
      if (srvRes.ok) {
        const srv = await srvRes.json();
        serverLinks = Array.isArray(srv?.kopSuratLinks) ? srv.kopSuratLinks : [];
        serverDeletedIds = Array.isArray(srv?.deletedKopSuratIds) ? srv.deletedKopSuratIds.map(String) : [];
      }
    } catch (_) {}

    const defaultIdSet = new Set(DEFAULT_SAVED_KOP_SURAT_LINKS.map((d) => d.id));
    let finalLinks: SavedKopSuratLink[] = localLinks;
    let finalDeletedIds: string[] = localDeletedIds;
    let shouldPushBackToCloud = false;

    if (readSucceeded && cloudExists) {
      const cloudTime = cloudUpdatedAt ? new Date(cloudUpdatedAt).getTime() : 0;
      const localMutationTime = localMeta.lastLocalMutationAt
        ? new Date(localMeta.lastLocalMutationAt).getTime()
        : 0;

      if (localMeta.pendingSync && localMutationTime >= cloudTime) {
        // Perubahan lokal offline lebih baru daripada Firestore: pertahankan perubahan lokal (tetap hormati deletedIds cloud jika baru)
        finalDeletedIds = Array.from(new Set([...localDeletedIds, ...cloudDeletedIds])).slice(-200);
        const delSet = new Set(finalDeletedIds);
        finalLinks = localLinks.filter((l) => l && l.id && !delSet.has(String(l.id)));
        shouldPushBackToCloud = true;
      } else {
        // Firestore menjadi sumber kebenaran utama (mendukung edit, hapus, ubah default, dan pulihkan default lintas perangkat)
        finalDeletedIds = cloudDeletedIds;
        const cloudDelSet = new Set(finalDeletedIds);
        finalLinks = cloudLinks.filter((l) => l && l.id && !cloudDelSet.has(String(l.id)));

        // Migrasi satu kali: jika browser ini memiliki link custom lokal sebelum fitur sync Firestore aktif
        // dan link custom tersebut belum pernah dihapus di Firestore, gabungkan lalu dorong ke Firestore
        if (!localMeta.hydratedFromFirebase) {
          const unsyncedCustomLocal = localLinks.filter(
            (item) =>
              item &&
              item.id &&
              !defaultIdSet.has(item.id) &&
              !cloudDelSet.has(String(item.id)) &&
              !finalLinks.some((c) => c.id === item.id || c.url.trim() === item.url.trim())
          );
          if (unsyncedCustomLocal.length > 0) {
            finalLinks = mergeKopSuratLists(finalLinks, unsyncedCustomLocal, finalDeletedIds);
            shouldPushBackToCloud = true;
          }
        }
      }
    } else if (readSucceeded && !cloudExists) {
      // Dokumen master belum ada di Firestore: gabungkan lokal + server lalu seed ke Firestore
      finalDeletedIds = Array.from(new Set([...localDeletedIds, ...serverDeletedIds])).slice(-200);
      finalLinks = mergeKopSuratLists(localLinks, serverLinks, finalDeletedIds);
      shouldPushBackToCloud = finalLinks.length > 0 || finalDeletedIds.length > 0;
    } else {
      // Firestore sedang tidak tersedia: gabungkan lokal + cadangan server tanpa menghidupkan yang sudah dihapus
      finalDeletedIds = Array.from(new Set([...localDeletedIds, ...serverDeletedIds])).slice(-200);
      finalLinks = mergeKopSuratLists(localLinks, serverLinks, finalDeletedIds);
    }

    saveDeletedKopSuratIds(finalDeletedIds);
    saveKopSuratLinks(finalLinks);

    const nowIso = new Date().toISOString();
    if (readSucceeded) {
      hasHydratedKopSuratThisSession = true;
      writeKopSuratSyncMeta({
        hydratedFromFirebase: true,
        lastSyncedAt: nowIso,
        pendingSync: shouldPushBackToCloud,
      });
    }

    if (shouldPushBackToCloud) {
      await saveKopSuratLinksToFirestore(finalLinks, finalDeletedIds);
    }

    return {
      links: finalLinks,
      deletedIds: finalDeletedIds,
      syncedFromFirestore: readSucceeded,
    };
  })().finally(() => {
    inFlightKopSuratLoad = null;
  });

  if (!forceRefresh) {
    inFlightKopSuratLoad = runner;
  }
  return runner;
};

/**
 * Menyimpan seluruh perubahan Link Kop Surat (tambah, edit, hapus, ubah default, pulihkan default)
 * ke localStorage, server unified-storage, dan Cloud Firestore (attendance/kop_surat_links_master).
 */
export const saveKopSuratLinksToFirestore = async (
  links: SavedKopSuratLink[],
  explicitDeletedIds?: string[]
): Promise<{ savedToFirestore: boolean; error?: string }> => {
  const nowIso = new Date().toISOString();
  const baseDeleted = explicitDeletedIds !== undefined ? explicitDeletedIds : getDeletedKopSuratIds();
  const activeIdSet = new Set((links || []).filter((l) => l && l.id).map((l) => String(l.id)));
  const cleanDeletedIds = Array.from(
    new Set(baseDeleted.map(String).filter((id) => id && !activeIdSet.has(id)))
  ).slice(-200);
  const delSet = new Set(cleanDeletedIds);

  const cleanLinks = cleanUndefined(
    (links || [])
      .filter((item) => item && item.id && !delSet.has(String(item.id)))
      .map((item) => ({
        ...item,
        id: String(item.id),
        name: String(item.name || '').trim(),
        url: String(item.url || '').trim(),
        isDefault: Boolean(item.isDefault),
        createdAt: item.createdAt || nowIso,
        updatedAt: item.updatedAt || nowIso,
      }))
  ) as SavedKopSuratLink[];

  saveDeletedKopSuratIds(cleanDeletedIds);
  saveKopSuratLinks(cleanLinks);
  writeKopSuratSyncMeta({
    hydratedFromFirebase: true,
    lastLocalMutationAt: nowIso,
    pendingSync: true,
  });

  try {
    apiFetch('/api/unified-storage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kopSuratLinks: cleanLinks,
        deletedKopSuratIds: cleanDeletedIds,
      }),
    }).catch(() => {});
  } catch (_) {}

  if (!isFirebaseConfigured() || !firestoreDb) {
    return { savedToFirestore: false, error: 'Konfigurasi Firebase belum aktif.' };
  }
  if (!hasAuthenticatedFirebaseUser()) {
    return { savedToFirestore: false, error: 'Sesi login Firebase belum aktif; tersimpan lokal sementara.' };
  }
  if (isFirestoreQuotaExceeded()) {
    return { savedToFirestore: false, error: 'Kuota harian Firestore sedang dalam cooldown; tersimpan lokal sementara.' };
  }
  if (isFirestorePermissionDenied()) {
    return { savedToFirestore: false, error: 'Akses Firestore ditolak (periksa izin akun).' };
  }
  if (isFirestoreInternalDegraded()) {
    return { savedToFirestore: false, error: 'Koneksi Firestore sedang memulihkan diri; tersimpan lokal sementara.' };
  }

  try {
    const docRef = doc(firestoreDb, 'attendance', KOP_SURAT_MASTER_DOC_ID);
    await withTimeout(
      setDoc(
        docRef,
        cleanUndefined({
          links: cleanLinks,
          deletedIds: cleanDeletedIds,
          totalLinks: cleanLinks.length,
          updatedAt: nowIso,
        }),
        { merge: true }
      ),
      10000,
      'Menyimpan daftar Link Kop Surat ke Firestore'
    );
    recordFirestoreWrites(1);
    hasHydratedKopSuratThisSession = true;
    writeKopSuratSyncMeta({
      hydratedFromFirebase: true,
      lastSyncedAt: nowIso,
      lastLocalMutationAt: nowIso,
      pendingSync: false,
    });
    return { savedToFirestore: true };
  } catch (err: any) {
    if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
      markFirestoreQuotaExceeded(err);
    } else if (isFirestorePermissionError(err)) {
      markFirestorePermissionDenied(err);
    } else {
      markFirestoreInternalAssertion(err);
      console.warn(`⚠️ Gagal menyimpan attendance/${KOP_SURAT_MASTER_DOC_ID} ke Firestore:`, err?.message || err);
    }
    return {
      savedToFirestore: false,
      error: err?.message || 'Gagal menyinkronkan ke Firestore.',
    };
  }
};

// =============================================================================
// REKAP FAKTUR PAJAK (CORETAX DJP) — BUCKETED LOCAL + FIRESTORE SYNC
// Stored under existing `attendance` collection using doc IDs:
//   - attendance/faktur_pajak_index
//   - attendance/faktur_pajak_{keluaran|masukan}_{yearKey}
// Keeping one doc per (kind, yearKey) guarantees < 1MB doc size and 1 write per sheet.
// =============================================================================
const STORAGE_KEY_TAX_INVOICES_PREFIX = 'nmsa_faktur_pajak_v1_';
const STORAGE_KEY_TAX_INVOICES_INDEX = 'nmsa_faktur_pajak_index_v1';
const TAX_INVOICE_INDEX_DOC_ID = 'faktur_pajak_index';

export interface TaxInvoiceBucketIndexEntry {
  kind: TaxInvoiceKind;
  yearKey: string;
  count: number;
  updatedAt: string;
}

const makeTaxBucketDocId = (kind: TaxInvoiceKind, yearKey: string): string => {
  const safeYear = String(yearKey || 'draft').toLowerCase().replace(/[^a-z0-9]/g, '') || 'draft';
  return `faktur_pajak_${kind}_${safeYear}`;
};

const makeTaxBucketLocalKey = (kind: TaxInvoiceKind, yearKey: string): string => {
  const safeYear = String(yearKey || 'draft').toLowerCase().replace(/[^a-z0-9]/g, '') || 'draft';
  return `${STORAGE_KEY_TAX_INVOICES_PREFIX}${kind}_${safeYear}`;
};

export const readTaxInvoiceIndexLocal = (): TaxInvoiceBucketIndexEntry[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_TAX_INVOICES_INDEX);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const writeTaxInvoiceIndexLocal = (entries: TaxInvoiceBucketIndexEntry[]): void => {
  try {
    localStorage.setItem(STORAGE_KEY_TAX_INVOICES_INDEX, JSON.stringify(entries));
  } catch {}
};

export const loadTaxInvoiceBucketLocal = (kind: TaxInvoiceKind, yearKey: string): TaxInvoiceRecord[] => {
  try {
    const raw = localStorage.getItem(makeTaxBucketLocalKey(kind, yearKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveTaxInvoiceBucketLocal = (
  kind: TaxInvoiceKind,
  yearKey: string,
  records: TaxInvoiceRecord[]
): void => {
  const nowIso = new Date().toISOString();
  try {
    localStorage.setItem(makeTaxBucketLocalKey(kind, yearKey), JSON.stringify(records));
  } catch {}
  const idx = readTaxInvoiceIndexLocal();
  const safeYear = String(yearKey || 'draft').toLowerCase();
  const filtered = idx.filter((e) => !(e.kind === kind && String(e.yearKey).toLowerCase() === safeYear));
  filtered.push({ kind, yearKey: safeYear, count: records.length, updatedAt: nowIso });
  writeTaxInvoiceIndexLocal(filtered);
};

export const saveTaxInvoiceBucketToFirestore = async (
  kind: TaxInvoiceKind,
  yearKey: string,
  records: TaxInvoiceRecord[]
): Promise<{ savedToFirestore: boolean; error?: string }> => {
  saveTaxInvoiceBucketLocal(kind, yearKey, records);
  const nowIso = new Date().toISOString();

  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser()) {
    return { savedToFirestore: false, error: 'Tersimpan lokal (login Firebase untuk sinkron antar perangkat).' };
  }
  if (isFirestoreQuotaExceeded()) {
    return { savedToFirestore: false, error: 'Kuota Firestore harian habis; data tetap tersimpan lokal.' };
  }
  if (isFirestorePermissionDenied()) {
    return { savedToFirestore: false, error: 'Izin Firestore ditolak; data tetap tersimpan lokal.' };
  }
  if (isFirestoreInternalDegraded()) {
    return { savedToFirestore: false, error: 'Koneksi Firestore sedang memulihkan diri; data tetap tersimpan lokal.' };
  }

  const safeYear = String(yearKey || 'draft').toLowerCase().replace(/[^a-z0-9]/g, '') || 'draft';
  const docId = makeTaxBucketDocId(kind, safeYear);
  const cleanRecords = cleanUndefined(records);

  try {
    const docRef = doc(firestoreDb, 'attendance', docId);
    await withTimeout(
      setDoc(
        docRef,
        {
          kind,
          yearKey: safeYear,
          records: cleanRecords,
          totalRecords: cleanRecords.length,
          updatedAt: nowIso,
        },
        { merge: true }
      ),
      15000,
      `Menyimpan Rekap ${docId}`
    );
    recordFirestoreWrites(1);

    const updatedIndex = readTaxInvoiceIndexLocal();
    const indexRef = doc(firestoreDb, 'attendance', TAX_INVOICE_INDEX_DOC_ID);
    await withTimeout(
      setDoc(
        indexRef,
        {
          buckets: updatedIndex,
          updatedAt: nowIso,
        },
        { merge: true }
      ),
      10000,
      'Memperbarui indeks Faktur Pajak'
    );
    recordFirestoreWrites(1);

    return { savedToFirestore: true };
  } catch (err: any) {
    if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
      markFirestoreQuotaExceeded(err);
    } else if (isFirestorePermissionError(err)) {
      markFirestorePermissionDenied(err);
    } else {
      markFirestoreInternalAssertion(err);
      console.warn(`⚠️ Gagal menyimpan attendance/${docId}:`, err?.message || err);
    }
    return {
      savedToFirestore: false,
      error: err?.message || 'Gagal menyimpan ke Firestore; tersimpan lokal.',
    };
  }
};

export const loadTaxInvoiceBucketFromFirestore = async (
  kind: TaxInvoiceKind,
  yearKey: string,
  forceRefresh = false
): Promise<TaxInvoiceRecord[] | null> => {
  if (!forceRefresh) {
    const local = loadTaxInvoiceBucketLocal(kind, yearKey);
    if (local.length > 0) return local;
  }
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return null;
  }
  const safeYear = String(yearKey || 'draft').toLowerCase().replace(/[^a-z0-9]/g, '') || 'draft';
  const docId = makeTaxBucketDocId(kind, safeYear);
  try {
    const docRef = doc(firestoreDb, 'attendance', docId);
    const snap = await withTimeout(getDoc(docRef), 12000, `Memuat ${docId}`);
    recordFirestoreReads(1);
    if (snap.exists()) {
      const data = snap.data() || {};
      const records: TaxInvoiceRecord[] = Array.isArray(data.records) ? data.records : [];
      saveTaxInvoiceBucketLocal(kind, safeYear, records);
      return records;
    }
    return [];
  } catch (err: any) {
    if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
      markFirestoreQuotaExceeded(err);
    } else if (isFirestorePermissionError(err)) {
      markFirestorePermissionDenied(err);
    } else {
      markFirestoreInternalAssertion(err);
      console.warn(`⚠️ Gagal memuat attendance/${docId}:`, err?.message || err);
    }
    return null;
  }
};

export const loadTaxInvoiceIndexFromFirestore = async (): Promise<TaxInvoiceBucketIndexEntry[] | null> => {
  if (!isFirebaseConfigured() || !firestoreDb || !hasAuthenticatedFirebaseUser() || isFirestoreQuotaExceeded() || isFirestorePermissionDenied() || isFirestoreInternalDegraded()) {
    return null;
  }
  try {
    const indexRef = doc(firestoreDb, 'attendance', TAX_INVOICE_INDEX_DOC_ID);
    const snap = await withTimeout(getDoc(indexRef), 10000, 'Memuat indeks Faktur Pajak');
    recordFirestoreReads(1);
    if (snap.exists()) {
      const data = snap.data() || {};
      const buckets: TaxInvoiceBucketIndexEntry[] = Array.isArray(data.buckets) ? data.buckets : [];
      if (buckets.length > 0) {
        writeTaxInvoiceIndexLocal(buckets);
      }
      return buckets;
    }
    return [];
  } catch (err: any) {
    if (err?.code === 'resource-exhausted' || err?.message?.includes('Quota exceeded')) {
      markFirestoreQuotaExceeded(err);
    } else if (isFirestorePermissionError(err)) {
      markFirestorePermissionDenied(err);
    } else {
      markFirestoreInternalAssertion(err);
      console.warn('⚠️ Gagal memuat indeks faktur pajak:', err?.message || err);
    }
    return null;
  }
};

// Load initial config checking
initializeFirebaseApp();


