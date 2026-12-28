import React, { useState, useEffect, useMemo, useRef } from 'react'; 
import QRCode from 'qrcode';
import { Submission, CicilanPaymentRecord } from '../types';
import { 
  formatRupiah, 
  formatDateIndonesian, 
  numberToTerbilang, 
  isPettyCashSubmission, 
  isCicilanSubmission,
  getStandardDriveFolderName,
  getLegacyDriveFolderName,
  resolveVoucherCompanyMeta
} from '../utils';
import { getVoucherShareLink } from '../utils/appLinks';
import { NusantaraLogo, VOUCHER_LOGO_IMG_CLASS } from './NusantaraLogo';
import { Printer, ArrowLeft, Layers, FileText, CheckCircle, Cloud, Loader2, Lock, ShieldAlert, RefreshCw, Share2, Copy, Check, Send, Edit2, Trash, Trash2, RotateCw, Coins, ExternalLink, QrCode, Upload, AlertTriangle, FileSpreadsheet, Receipt } from 'lucide-react';
import { getStoredGoogleDriveToken, ensureValidDriveToken, googleDriveLogin, saveSubmissionToFirestore, getAllConnectedDriveTokens, getConnectedDrives, ensureGoogleDriveFileSharing, triggerGoogleDriveAutoRefresh, invalidateDriveToken, getMasterDriveEmail, maskLockedAccountLabel, loadAccurateMappingsFromFirestore } from '../firebase';
import { SppdSheetContent } from './PrintSppdDocument';
import { SPPDRecord } from './SppdManager';
import { SignerSettingsModal, SignerConfigItem } from './SignerSettingsModal';
import { F1SignaturesBlock } from './F1SignaturesBlock';
import { F2SignaturesBlock } from './F2SignaturesBlock';
import { AccurateCategoryReportPages } from './AccurateCategoryReportPages';
import { groupAccurateTransactionsByCategory } from '../utils/accurateCategoryPdf';
import {
  resolveEffectivePrintConfig,
  saveGlobalPrintConfig,
  loadGlobalPrintConfig,
  encodePrintConfigToQuery,
  summarizePrintConfigLabels,
  isPrintConfigEqual,
} from '../utils/printConfig';
import { PrintTabMode, SubmissionPrintConfig } from '../types';
import { SlidersHorizontal, UserCheck, ChevronDown, ChevronRight, Layout, Settings, EyeOff, Save, Globe } from 'lucide-react';
import {
  normalizeSignerCompanyId,
  resolveF1SignersForSubmission,
  resolveF2SignersForSubmission,
  resolveSignatureStyleForSubmission,
  resolveF2ApprovedByForSubmission,
  saveCompanySignerBundle,
  resetCompanySignerBundle,
  COMPANY_SIGNERS_UPDATED_EVENT,
} from '../utils/companySigners';

/**
 * QR Code component for immediate digital verification and online access of the voucher
 */
export const VoucherOnlineQr: React.FC<{
  submission: Submission;
  size?: number;
  className?: string;
}> = ({ submission, size = 52, className = '' }) => {
  const [qrSrc, setQrSrc] = useState<string>('');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const cleanSlug = (submission.jenisPengajuan || 'transaksi').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const grandTotal = (submission.items || []).reduce((sum, item) => sum + (item.total || 0), 0);
  const companyMeta = resolveVoucherCompanyMeta(submission);
  const encodedQrPrintCfg = encodePrintConfigToQuery(resolveEffectivePrintConfig(submission));
  const targetUrl = getVoucherShareLink(
    submission.id,
    {
      kode: submission.kode || '',
      transaksi: cleanSlug,
      nominal: grandTotal,
      companyId: companyMeta.companyId,
      companyName: companyMeta.name,
      companyLogoUrl: companyMeta.logoUrl,
      pc: encodedQrPrintCfg.pc,
      pt: encodedQrPrintCfg.pt,
      lm: encodedQrPrintCfg.lm,
      v: submission.updatedAt
    },
    { origin }
  );

  useEffect(() => {
    let isMounted = true;
    QRCode.toDataURL(targetUrl, {
      width: Math.max(240, Math.round(size * 4)),
      margin: 1,
      errorCorrectionLevel: 'H',
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    }).then((url: string) => {
      if (isMounted) setQrSrc(url);
    }).catch((err: any) => {
      console.warn('QR Code generation error:', err);
    });
    return () => { isMounted = false; };
  }, [targetUrl, size]);

  if (!qrSrc) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`bg-stone-50 border border-stone-300 rounded-xs flex flex-col items-center justify-center text-[7px] text-stone-400 font-mono ${className}`}
      >
        <span>QR</span>
      </div>
    );
  }

  return (
    <div
      className={`inline-flex flex-col items-center justify-center bg-white border border-black p-0.5 sm:p-1 rounded-xs shadow-3xs cursor-pointer hover:border-stone-800 transition print:shadow-none print:border-black shrink-0 ${className}`}
      title={`Scan barcode / QR untuk verifikasi dokumen resmi (${submission.kode})`}
      onClick={() => {
        if (typeof window !== 'undefined') {
          window.open(targetUrl, '_blank');
        }
      }}
    >
      <img
        src={qrSrc}
        alt={`Barcode / QR ${submission.kode}`}
        style={{ width: `${size}px`, height: `${size}px` }}
        className="block"
      />
    </div>
  );
};

/**
 * QR Code wrapper alias for digital document verification and online voucher access
 */
export const QrCodeWrapper: React.FC<{
  submission: Submission;
  grandTotal?: number;
  size?: number;
  className?: string;
}> = ({ submission, size = 52, className = '' }) => {
  return <VoucherOnlineQr submission={submission} size={size} className={className} />;
};

/**
 * Compact reference badge displayed on Form F1 / F2.
 * Keeps F1 completely uncluttered, preventing any overflow or cutoff.
 * The full payment schedule & history is rendered on its own dedicated sheet (CicilanSheetContent).
 */
export const CicilanBreakdownBlock: React.FC<{
  submission: Submission;
  grandTotal: number;
  density?: 'normal' | 'compact';
}> = ({ submission, grandTotal }) => {
  const isCicilan = isCicilanSubmission(submission);

  if (!isCicilan) return null;

  const totalVoucher = grandTotal || 0;
  const rawPaid = submission.status === 'Lunas' 
    ? totalVoucher 
    : (typeof submission.dpAmount === 'number' ? submission.dpAmount : 0);
  
  const historyPayments = Array.isArray(submission.riwayatCicilan) && submission.riwayatCicilan.length > 0
    ? submission.riwayatCicilan
    : (rawPaid > 0 ? [{
        id: 'init_pay',
        tanggal: submission.tanggal,
        nominal: rawPaid,
        sisaSetelahBayar: Math.max(0, totalVoucher - rawPaid),
        keterangan: submission.cicilanNotes || 'Pembayaran DP / Termin Ke-1',
        createdAt: submission.createdAt
      }] : []);

  const totalPaid = submission.status === 'Lunas'
    ? totalVoucher
    : Math.max(rawPaid, historyPayments.reduce((s, r) => s + (Number(r.nominal) || 0), 0));

  const remainingBalance = Math.max(0, totalVoucher - totalPaid);

  return (
    <div className="flex items-center justify-between px-2.5 py-1 mb-2 bg-amber-50/70 border border-amber-300 rounded text-[9.5px] font-mono print:border-black shrink-0">
      <div className="flex items-center gap-1.5 overflow-hidden">
        <span className="font-extrabold text-amber-900 shrink-0">
          * TRANSAKSI CICILAN:
        </span>
        <span className="text-stone-800 truncate font-semibold">
          Terbayar Rp {formatRupiah(totalPaid)} | Sisa Rp {formatRupiah(remainingBalance)}
        </span>
      </div>
      <span className="text-[9px] font-sans font-bold text-stone-600 italic shrink-0 ml-2">
        (Rincian lengkap pada Lembar Rincian Pembayaran Terpisah)
      </span>
    </div>
  );
};

interface PrintDocumentProps {
  submission: Submission;
  onBack: () => void;
  onEdit?: () => void;
  onOpenSppdEditor?: () => void;
  onNavigateToPettyCashMapping?: (submission: Submission) => void;
  userProfile?: any;
  initialTab?: PrintTabMode;
  onUpdateSubmission?: (updated: Submission) => void;
  isSharedView?: boolean;
  sharedPrintConfigOverride?: Partial<SubmissionPrintConfig>;
}

const getGoogleDriveEmbedUrl = (url: string): string => {
  if (!url) return '';
  if (url.includes('/preview')) return url;
  
  const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) {
    return `https://drive.google.com/file/d/${dMatch[1]}/preview`;
  }
  const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) {
    return `https://drive.google.com/file/d/${idMatch[1]}/preview`;
  }
  return url;
};

const formatDisplayItemTitle = (itemTitle: string): string => {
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
  if (lower.includes('double cabin') || lower.includes('dcabin')) {
    return 'Sewa Mobil Double Cabin';
  }
  if (lower.includes('sewa mobil') || lower.includes('rental mobil')) {
    return 'Sewa Mobil Operasional';
  }
  return itemTitle;
};

const formatDisplayNoteText = (notes?: string): string => {
  if (!notes) return '';
  if (notes.includes('Voucher Biaya Perjalanan Dinas') || notes.includes('Maksud Dinas:') || notes.includes('Kota Tujuan:') || notes.includes('Diposting dari')) {
    const noMatch = notes.match(/SPPD[\/\-][^\s,;|]+/i);
    const destMatch = notes.match(/(?:Tujuan|Kota Tujuan)[:\s]+([^|;\n,.]+)/i);
    const sppdNo = noMatch ? noMatch[0] : '';
    const dest = destMatch ? destMatch[1].trim() : '';
    if (sppdNo && dest) return `SPPD No: ${sppdNo} | Tujuan: ${dest}`;
    if (sppdNo) return `SPPD No: ${sppdNo}`;
  }
  if (notes.length > 140) {
    return notes.substring(0, 137).trim() + '...';
  }
  return notes;
};

export interface RenderedPage {
  id: string;
  fileName: string;
  fileIndex: number;
  pageNumber: number;
  dataUrl: string;
  isLandscape?: boolean;
  isPlaceholder?: boolean;
  errorReason?: string;
  fileId?: string;
  fileUrl?: string;
}

const loadPdfJs = (): Promise<any> => {
  return new Promise((resolve, reject) => {
    if ((window as any).pdfjsLib) {
      resolve((window as any).pdfjsLib);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.min.js';
    script.onload = () => {
      const pdfjsLib = (window as any).pdfjsLib;
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
      resolve(pdfjsLib);
    };
    script.onerror = () => {
      reject(new Error('Gagal memuat pustaka PDF.js'));
    };
    document.head.appendChild(script);
  });
};

// Helper functions for real-time Google Drive synchronization
const findFolderIdForSubmission = async (token: string, sub: any): Promise<string | null> => {
  try {
    // 0. If submission already has googleDriveFolderId stored, verify it directly
    if (sub.googleDriveFolderId) {
      try {
        const chkRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${sub.googleDriveFolderId}?fields=id,trashed`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (chkRes.ok) {
          const chkData = await chkRes.json();
          if (!chkData.trashed) return chkData.id;
        }
      } catch (_) {}
    }

    // 1. Search 'Voucher-APP' folder under root
    const resVoucherApp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        "name = 'Voucher-APP' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false"
      )}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resVoucherApp.ok) return null;
    const dataVoucherApp = await resVoucherApp.json();
    if (!dataVoucherApp.files || dataVoucherApp.files.length === 0) return null;
    const voucherAppId = dataVoucherApp.files[0].id;

    // 2. Resolve Year/Month/Day folder parameters from submission.tanggal
    const parts = (sub.tanggal || '').split('-');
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

    const companyUpper = (sub.companyId || 'nmsa').toUpperCase();

    // 3. Search Company folder under 'Voucher-APP'
    const resCompany = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        `name = '${companyUpper}' and mimeType = 'application/vnd.google-apps.folder' and '${voucherAppId}' in parents and trashed = false`
      )}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resCompany.ok) return null;
    const dataCompany = await resCompany.json();
    if (!dataCompany.files || dataCompany.files.length === 0) return null;
    const companyId = dataCompany.files[0].id;

    // 4. Search Year folder under Company folder
    const resYear = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        `name = '${yearStr}' and mimeType = 'application/vnd.google-apps.folder' and '${companyId}' in parents and trashed = false`
      )}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resYear.ok) return null;
    const dataYear = await resYear.json();
    if (!dataYear.files || dataYear.files.length === 0) return null;
    const yearId = dataYear.files[0].id;

    // 5. Search Month folder under Year folder
    const resMonth = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        `name = '${monthStr}' and mimeType = 'application/vnd.google-apps.folder' and '${yearId}' in parents and trashed = false`
      )}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resMonth.ok) return null;
    const dataMonth = await resMonth.json();
    if (!dataMonth.files || dataMonth.files.length === 0) return null;
    const monthId = dataMonth.files[0].id;

    // 6. Search Day folder under Month folder
    const resDay = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        `name = '${dayStr}' and mimeType = 'application/vnd.google-apps.folder' and '${monthId}' in parents and trashed = false`
      )}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resDay.ok) return null;
    const dataDay = await resDay.json();
    if (!dataDay.files || dataDay.files.length === 0) return null;
    const dayId = dataDay.files[0].id;

    // 7. Search Custom Transaction folder under Day folder
    const standardTxFolderName = getStandardDriveFolderName(sub);
    const legacyTxFolderName = getLegacyDriveFolderName(sub);
    const cleanKode = (sub.kode || '').trim().replace(/[\/\\?%*:|"<>.]/g, '-');

    // 7A. Search exact standard name (e.g. BKK-NMSA-X-26-1025 - Pembayaran-Tiket Pesawat+Traveloka)
    const resStd = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        `name = '${standardTxFolderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and '${dayId}' in parents and trashed = false`
      )}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (resStd.ok) {
      const dataStd = await resStd.json();
      if (dataStd.files && dataStd.files.length > 0) return dataStd.files[0].id;
    }

    // 7B. Search by voucher code under dayId
    if (cleanKode && cleanKode.length >= 4 && cleanKode !== 'HO') {
      const resKode = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
          `name contains '${cleanKode.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and '${dayId}' in parents and trashed = false`
        )}&fields=files(id)`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (resKode.ok) {
        const dataKode = await resKode.json();
        if (dataKode.files && dataKode.files.length > 0) return dataKode.files[0].id;
      }
    }

    // 7C. Fallback to legacy format (e.g. Tiket Pesawat - Traveloka)
    const resTx = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        `name = '${legacyTxFolderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and '${dayId}' in parents and trashed = false`
      )}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resTx.ok) return null;
    const dataTx = await resTx.json();
    if (!dataTx.files || dataTx.files.length === 0) return null;
    return dataTx.files[0].id;
  } catch (err) {
    console.error('Error finding Google Drive folder ID:', err);
    return null;
  }
};

const fetchAllFolderFilesRecursive = async (token: string, folderId: string): Promise<any[]> => {
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        `'${folderId}' in parents and trashed = false`
      )}&fields=files(id,name,webViewLink,mimeType)&pageSize=100`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const topFiles = data.files || [];
    
    let allFiles = [...topFiles];
    
    // Check if there is a "Bukti Pembayaran" folder
    const bpFolder = topFiles.find(f => f.mimeType === 'application/vnd.google-apps.folder' && f.name === 'Bukti Pembayaran');
    if (bpFolder) {
      const bpRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
          `'${bpFolder.id}' in parents and trashed = false`
        )}&fields=files(id,name,webViewLink,mimeType)&pageSize=100`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (bpRes.ok) {
        const bpData = await bpRes.json();
        const bpFiles = (bpData.files || []).map((f: any) => ({
          ...f,
          isBuktiPembayaran: true
        }));
        allFiles = [...allFiles, ...bpFiles];
      }
    }
    
    return allFiles.filter(f => f.mimeType !== 'application/vnd.google-apps.folder');
  } catch (err) {
    console.error('Error recursive listing files:', err);
    return [];
  }
};

const syncDriveFilesToAppFormat = (driveFiles: any[], cleanJenis: string, cleanPenerima: string) => {
  return driveFiles.map(f => {
    const name = f.name || '';
    const url = f.webViewLink || `https://drive.google.com/file/d/${f.id}/view?usp=drivesdk`;
    
    let isF1 = false;
    let isF2 = false;
    let isBuktiPembayaran = !!f.isBuktiPembayaran;
    let docType = '';

    const nameUpper = name.toUpperCase();
    if (nameUpper.startsWith('F1 -') || nameUpper.startsWith('F1-') || nameUpper === 'F1.PDF') {
      isF1 = true;
    } else if (nameUpper.startsWith('F2 -') || nameUpper.startsWith('F2-') || nameUpper === 'F2.PDF') {
      isF2 = true;
    } else if (nameUpper.startsWith('PETTYCASH -') || nameUpper.startsWith('PETTY_CASH -') || nameUpper.startsWith('PETTYCASH-') || nameUpper.includes('PETTYCASH')) {
      docType = 'petty_cash_report';
    } else if (nameUpper.startsWith('INV -') || nameUpper.startsWith('INV-') || nameUpper.startsWith('INVOICE -') || nameUpper.includes('INVOICE')) {
      docType = 'invoice_vendor';
    } else if (nameUpper.startsWith('BUKTI_BAYAR -') || nameUpper.startsWith('BUKTI_BAYAR-') || nameUpper.startsWith('BUKTI_TRANSFER -') || nameUpper.startsWith('BKK -') || nameUpper.startsWith('BKM -')) {
      isBuktiPembayaran = true;
    } else {
      docType = 'attachment';
    }

    return {
      url,
      name,
      isF1,
      isF2,
      isBuktiPembayaran,
      docType
    };
  });
};

// PageScaleWrapper wraps a print sheet to fit the responsive layout of the viewport on screen while remaining unscaled in print
const PageScaleWrapper: React.FC<{ children: React.ReactNode; isLandscape?: boolean; isLastPage?: boolean; isImagePage?: boolean }> = ({ children, isLandscape, isLastPage, isImagePage }) => {
  const [scale, setScale] = useState(1);
  const containerRef = React.useRef<HTMLDivElement>(null);
  
  // A4 dimensions at 96 DPI: 
  // Portrait: 210mm x 297mm -> 794px x 1123px
  // Landscape: 297mm x 210mm -> 1123px x 794px
  const targetWidth = isLandscape ? 1123 : 794;
  const targetHeight = isLandscape ? 794 : 1123;

  useEffect(() => {
    const handleResize = () => {
      if (!containerRef.current) return;
      const viewportWidth = window.innerWidth;
      const parentRectWidth = containerRef.current.parentElement?.getBoundingClientRect().width || viewportWidth;
      
      // Resolve circular dependency where parent stretches to fit child:
      // We bound parentRectWidth by viewportWidth to ensure it never exceeds the screen width on mobile devices.
      const parentWidth = Math.min(parentRectWidth, viewportWidth);
      const padding = 24; // responsive margin padding
      const availableWidth = parentWidth - padding;
      
      if (availableWidth < targetWidth) {
        setScale(availableWidth / targetWidth);
      } else {
        setScale(1);
      }
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    
    const timer = setTimeout(handleResize, 150);

    return () => {
      window.removeEventListener('resize', handleResize);
      clearTimeout(timer);
    };
  }, [targetWidth]);

  if (scale < 1) {
    return (
      <div 
        ref={containerRef} 
        className={`w-full flex flex-col items-center justify-center print:!block print:!w-full print:!max-w-full print:!h-auto print:!overflow-visible print:!p-0 print:!m-0 ${isImagePage ? (isLandscape ? "print-image-page-wrapper print-landscape-wrapper" : "print-image-page-wrapper") : ""} ${!isLastPage ? "print-force-page-break" : "print:!break-after-avoid print:!page-break-after-avoid"}`}
      >
        <div 
          style={{ 
            width: `${targetWidth * scale}px`,
            height: `${targetHeight * scale}px`,
          }}
          className="relative overflow-hidden flex items-start justify-start print:!w-full print:!max-w-full print:!h-auto print:!overflow-visible print:!block print:!static print:!p-0 print:!m-0"
        >
          <div 
            style={{ 
              transform: `scale(${scale})`, 
              transformOrigin: 'top left',
              width: `${targetWidth}px`,
              height: `${targetHeight}px`,
            }}
            className="origin-top-left shrink-0 print:!transform-none print:!w-full print:!max-w-full print:!h-auto print:!overflow-visible print:!block print:!p-0 print:!m-0 print:!static"
          >
            {children}
          </div>
        </div>
      </div>
    );
  }

  // Normal scale (no scaling needed)
  return (
    <div ref={containerRef} className={`w-full flex flex-col items-center print:!block print:!w-full print:!max-w-full print:!h-auto print:!overflow-visible print:!p-0 print:!m-0 ${isImagePage ? (isLandscape ? "print-image-page-wrapper print-landscape-wrapper" : "print-image-page-wrapper") : ""} ${!isLastPage ? "print-force-page-break" : "print:!break-after-avoid print:!page-break-after-avoid"}`}>
      <div className="shrink-0 print:!block print:!w-full print:!max-w-full print:!h-auto print:!overflow-visible print:!p-0 print:!m-0">
        {children}
      </div>
    </div>
  );
};

/**
 * Dedicated Sheet / Page: LEMBAR RINCIAN PEMBAYARAN BERTAHAP / CICILAN
 * Rendered as an official standalone A4 document page so Form F1 remains clean and un-truncated.
 */
export const CicilanSheetContent: React.FC<{
  submission: Submission;
  grandTotal: number;
  f1Signers?: SignerConfigItem[];
  signatureTableStyle?: string;
  userProfile?: any;
  effectiveLogoUrl?: string;
  isLastPage?: boolean;
}> = ({
  submission,
  grandTotal,
  f1Signers,
  signatureTableStyle = 'classic_border',
  userProfile,
  effectiveLogoUrl,
  isLastPage = false,
}) => {
  const totalVoucher = grandTotal || 0;
  const rawPaid = (typeof submission.dpAmount === 'number' && submission.dpAmount > 0)
    ? submission.dpAmount
    : (submission.status === 'Lunas' ? totalVoucher : 0);
  
  let historyPayments: CicilanPaymentRecord[] = Array.isArray(submission.riwayatCicilan) && submission.riwayatCicilan.length > 0
    ? [...submission.riwayatCicilan]
    : (rawPaid > 0 ? [{
        id: 'init_pay',
        tanggal: submission.tanggal,
        nominal: rawPaid,
        sisaSetelahBayar: Math.max(0, totalVoucher - rawPaid),
        keterangan: submission.cicilanNotes || 'Pembayaran DP / Termin Ke-1',
        createdAt: submission.createdAt
      }] : []);

  const totalPaid = submission.status === 'Lunas'
    ? totalVoucher
    : Math.max(rawPaid, historyPayments.reduce((s, r) => s + (Number(r.nominal) || 0), 0));

  // 🛡️ Self-heal & Restore: If historyPayments sum is less than totalPaid (e.g. earlier DP was omitted when adding second installment)
  const sumExistingHist = historyPayments.reduce((s, r) => s + (Number(r.nominal) || 0), 0);
  if (totalPaid > sumExistingHist && (totalPaid - sumExistingHist) > 0) {
    const missingInitial = totalPaid - sumExistingHist;
    const priorProof = (submission.googleDriveFiles || []).find((f: any) => 
      f.isBuktiPembayaran && f.name !== historyPayments[0]?.buktiPembayaran?.name && f.url !== historyPayments[0]?.buktiPembayaran?.url
    ) || (submission.buktiPembayaran && submission.buktiPembayaran.url !== historyPayments[0]?.buktiPembayaran?.url ? submission.buktiPembayaran : undefined);

    historyPayments.unshift({
      id: `heal_dp_${submission.id}`,
      tanggal: submission.tanggal,
      nominal: missingInitial,
      sisaSetelahBayar: Math.max(0, totalVoucher - missingInitial),
      keterangan: 'Pembayaran DP / Termin Ke-1',
      buktiPembayaran: priorProof,
      createdAt: submission.createdAt || submission.tanggal
    });
  }

  // Recalculate accurate running balance on every installment stage
  let runningPaid = 0;
  historyPayments = historyPayments.map((item) => {
    runningPaid += (Number(item.nominal) || 0);
    return {
      ...item,
      sisaSetelahBayar: Math.max(0, totalVoucher - runningPaid)
    };
  });

  const remainingBalance = Math.max(0, totalVoucher - totalPaid);
  const percentPaid = totalVoucher > 0 ? Math.min(100, Math.round((totalPaid / totalVoucher) * 100)) : 100;
  const isLunas = submission.status === 'Lunas' || remainingBalance === 0;

  // 🛡️ Helper to cleanly split Tahap/Termin and Catatan / Lampiran
  const parseTahapDanCatatan = (item: CicilanPaymentRecord, idx: number, totalCount: number) => {
    const isFirst = idx === 0;
    const isLunasRow = item.sisaSetelahBayar === 0;
    const rawKet = (item.keterangan || '').trim();

    // 1. Stage Title (HANYA berisi pembayaran ke 1 atau DP, atau cicilan ke 2 dan seterusnya)
    let tahapTitle = '';
    if (isFirst) {
      if (/dp|uang muka/i.test(rawKet)) {
        tahapTitle = 'Pembayaran DP / Termin Ke-1';
      } else if (/termin\s*1|ke-?1/i.test(rawKet)) {
        tahapTitle = 'Pembayaran Ke-1 (Termin 1)';
      } else {
        tahapTitle = 'Pembayaran Ke-1 (DP)';
      }
    } else {
      const stageNum = idx + 1;
      if (isLunasRow) {
        tahapTitle = `Cicilan Ke-${stageNum} (Pelunasan)`;
      } else {
        tahapTitle = `Cicilan Ke-${stageNum}`;
      }
    }

    // 2. Catatan (keterangan seperti bukti bayar pembayaran terlampir, nomor referensi, dsb.)
    const catatanParts: string[] = [];
    
    // Extract custom note if user typed one that isn't just generic stage name
    if (rawKet) {
      const isGeneric = 
        /^(pembayaran dp|termin ke-1|pembayaran dp \/ termin ke-1|cicilan lanjutan|cicilan ke-\d+|pelunasan penuh|pembayaran cicilan)$/i.test(rawKet);
      if (!isGeneric) {
        catatanParts.push(rawKet);
      }
    }

    // Add proof attachment note
    if (item.buktiPembayaran?.name) {
      catatanParts.push(`Bukti: ${item.buktiPembayaran.name}`);
    } else if (item.buktiPembayaran?.url) {
      catatanParts.push('Bukti transfer terlampir');
    }

    if (catatanParts.length === 0) {
      catatanParts.push(isLunasRow ? 'Bukti transfer pelunasan terlampir' : 'Bukti transfer terlampir');
    }

    return {
      tahapTitle,
      catatanText: catatanParts.join(' • ')
    };
  };

  // 🛡️ Adaptive density & 1-page fit calculation:
  const count = historyPayments.length;
  const isUltraDense = count > 12;
  const isDense = count > 6 && count <= 12;
  const isCompact = count > 3 && count <= 6;

  const spacingClass = isUltraDense ? 'space-y-1.5' : isDense ? 'space-y-2' : isCompact ? 'space-y-2.5' : 'space-y-3.5';
  const tablePadY = isUltraDense ? 'py-1' : isDense ? 'py-1.5' : 'py-2';
  const tableTextSize = isUltraDense ? 'text-[8.5px]' : isDense ? 'text-[9.5px]' : 'text-[10.5px]';

  return (
    <PageScaleWrapper isLandscape={false} isLastPage={isLastPage}>
      {/* Lembar cicilan dirancang pas dan ringkas (tidak memanjang ke bawah berlebihan & pas 1 halaman) */}
      <div className={`w-[210mm] max-w-full print:!w-full print:!max-w-full bg-white ${
        isUltraDense ? 'p-[6mm]' : isDense ? 'p-[8mm]' : 'p-[10mm]'
      } border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none print:!py-[8mm] print:!px-[12mm] print:!m-0 page-break flex flex-col box-border overflow-hidden print:overflow-hidden print:!max-h-[288mm]`}>
        
        {/* Main Content Area */}
        <div className={spacingClass}>
          
          {/* 1. Header (Corporate Logo + Code + Date + QR) */}
          <div className="flex justify-between items-start border-b-[2px] border-black pb-2.5">
            <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={resolveVoucherCompanyMeta(submission, userProfile).name} logoUrl={effectiveLogoUrl} />
            <div className="flex items-start gap-2.5">
              <div className="text-right">
                <div className="inline-block border-[1.5px] border-black px-2.5 py-0.5 bg-stone-50 text-xs font-mono font-bold text-stone-900 rounded-xs">
                  {submission.kode || '-'}
                </div>
                <div className="text-[10.5px] font-sans font-semibold text-stone-700 mt-0.5">
                  Tanggal: {formatDateIndonesian(submission.tanggal)}
                </div>
                <div className="text-[9px] font-mono text-amber-800 font-bold uppercase tracking-wider mt-0.5">
                  Lampiran Khusus Formulir F1
                </div>
              </div>
              <QrCodeWrapper submission={submission} grandTotal={grandTotal} size={isUltraDense ? 36 : (isDense ? 40 : 46)} />
            </div>
          </div>

          {/* 2. Document Title Banner */}
          <div className={`border-[2px] border-black bg-stone-100 ${isUltraDense ? 'py-1 px-2' : isDense ? 'py-1.5 px-3' : 'py-2 px-4'} text-center`}>
            <h1 className={`${isUltraDense ? 'text-xs' : 'text-sm sm:text-base'} font-bold text-black uppercase tracking-wider font-sans`}>
              LEMBAR RINCIAN PEMBAYARAN BERTAHAP / CICILAN
            </h1>
            <p className="text-[9.5px] font-medium text-stone-600 uppercase tracking-widest mt-0.5">
              Lampiran Resmi Bukti Pengeluaran Kas / Bank (Voucher Ref: {submission.kode})
            </p>
          </div>

          {/* 3. Transaction & Beneficiary Information */}
          <div className={`border border-black ${isUltraDense ? 'p-1.5 text-[10px]' : 'p-2.5 text-[11px]'} bg-stone-50/40 font-sans`}>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              <div className="flex items-start">
                <span className="w-32 font-bold text-stone-700 shrink-0">Dibayarkan Kepada</span>
                <span className="mr-1.5 font-bold">:</span>
                <span className="font-extrabold text-black truncate">{submission.dibayarkanKepada || '-'}</span>
              </div>
              <div className="flex items-start">
                <span className="w-32 font-bold text-stone-700 shrink-0">Status Pembayaran</span>
                <span className="mr-1.5 font-bold">:</span>
                <span className={`inline-block px-2 py-0.5 text-[9.5px] font-mono font-extrabold uppercase border rounded-xs ${
                  isLunas 
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-500' 
                    : 'bg-amber-100 text-amber-900 border-amber-500'
                }`}>
                  {isLunas ? 'LUNAS (100%)' : 'DP / CICILAN BERJALAN'}
                </span>
              </div>
              <div className="flex items-start">
                <span className="w-32 font-bold text-stone-700 shrink-0">Jenis Pengajuan</span>
                <span className="mr-1.5 font-bold">:</span>
                <span className="font-medium text-stone-800 truncate">{submission.jenisPengajuan || '-'}</span>
              </div>
              <div className="flex items-start">
                <span className="w-32 font-bold text-stone-700 shrink-0">Metode & Rekening</span>
                <span className="mr-1.5 font-bold">:</span>
                <span className="font-mono text-stone-800 truncate">
                  {submission.dibayarkanDengan || 'Transfer'} 
                  {submission.rekeningTujuan ? ` • ${submission.rekeningTujuan}` : ''}
                </span>
              </div>
              {submission.cicilanNotes && (
                <div className="flex items-start col-span-2 border-t border-stone-200 pt-1 mt-0.5">
                  <span className="w-32 font-bold text-stone-700 shrink-0">Keterangan Termin</span>
                  <span className="mr-1.5 font-bold">:</span>
                  <span className="font-semibold text-amber-950 italic">{submission.cicilanNotes}</span>
                </div>
              )}
            </div>
          </div>

          {/* 4. Financial Summary Cards (3 KPI Boxes) */}
          <div className="grid grid-cols-3 gap-2.5 font-mono">
            {/* Box 1: Total Nilai Tagihan */}
            <div className={`border-[1.5px] border-black ${isUltraDense ? 'p-1.5' : 'p-2'} bg-stone-50 rounded-xs text-left`}>
              <span className="text-[8.5px] uppercase tracking-wider font-sans font-bold text-stone-500 block">
                Total Nilai Tagihan
              </span>
              <div className={`${isUltraDense ? 'text-xs' : 'text-sm'} font-black text-black mt-0.5`}>
                Rp {formatRupiah(totalVoucher)}
              </div>
              <div className="text-[8px] italic font-sans text-stone-600 line-clamp-1 mt-0.5">
                "{numberToTerbilang(totalVoucher)}"
              </div>
            </div>

            {/* Box 2: Total Realisasi Pembayaran */}
            <div className={`border-[1.5px] border-emerald-800 ${isUltraDense ? 'p-1.5' : 'p-2'} bg-emerald-50/60 rounded-xs text-left`}>
              <div className="flex justify-between items-center">
                <span className="text-[8.5px] uppercase tracking-wider font-sans font-bold text-emerald-800 block">
                  Total Terbayar
                </span>
                <span className="text-[8.5px] font-bold text-emerald-900 bg-emerald-200/80 px-1 rounded">
                  {percentPaid}%
                </span>
              </div>
              <div className={`${isUltraDense ? 'text-xs' : 'text-sm'} font-black text-emerald-900 mt-0.5`}>
                Rp {formatRupiah(totalPaid)}
              </div>
              <div className="text-[8px] font-sans font-semibold text-emerald-800 mt-0.5">
                {historyPayments.length} kali pencairan termin
              </div>
            </div>

            {/* Box 3: Sisa Belum Lunas */}
            <div className={`border-[1.5px] ${isUltraDense ? 'p-1.5' : 'p-2'} rounded-xs text-left ${
              remainingBalance === 0 
                ? 'border-emerald-800 bg-emerald-50/60' 
                : 'border-rose-800 bg-rose-50/60'
            }`}>
              <div className="flex justify-between items-center">
                <span className={`text-[8.5px] uppercase tracking-wider font-sans font-bold block ${
                  remainingBalance === 0 ? 'text-emerald-800' : 'text-rose-800'
                }`}>
                  Sisa Tagihan
                </span>
                <span className={`text-[8.5px] font-bold px-1 rounded ${
                  remainingBalance === 0 ? 'text-emerald-900 bg-emerald-200/80' : 'text-rose-900 bg-rose-200/80'
                }`}>
                  {remainingBalance === 0 ? '0%' : `${100 - percentPaid}%`}
                </span>
              </div>
              <div className={`${isUltraDense ? 'text-xs' : 'text-sm'} font-black mt-0.5 ${
                remainingBalance === 0 ? 'text-emerald-900' : 'text-rose-900'
              }`}>
                Rp {formatRupiah(remainingBalance)}
              </div>
              <div className={`text-[8px] font-sans font-semibold mt-0.5 ${
                remainingBalance === 0 ? 'text-emerald-800' : 'text-rose-800'
              }`}>
                {remainingBalance === 0 ? 'Lunas Sepenuhnya' : 'Menunggu Pelunasan'}
              </div>
            </div>
          </div>

          {/* 5. Detailed Payment Schedule & Realization Table (Dengan Kolom Catatan Samping Sisa Tagihan) */}
          <div className="border-[1.5px] border-black overflow-hidden bg-white">
            <div className="bg-stone-200 px-3 py-1 border-b-[1.5px] border-black flex justify-between items-center">
              <span className="text-[11px] font-bold text-black uppercase tracking-wider font-sans">
                Rincian Riwayat Pembayaran & Pelunasan Bertahap
              </span>
              <span className="text-[9.5px] font-mono text-stone-700">
                Total: {historyPayments.length} Tahapan
              </span>
            </div>

            <table className={`w-full ${tableTextSize} font-mono border-collapse table-fixed`}>
              <thead>
                <tr className="bg-stone-100 border-b border-black text-black font-bold text-[9.5px]">
                  <th className="py-1.5 px-1 text-center w-[4%] border-r border-black">NO</th>
                  <th className="py-1.5 px-1.5 text-left w-[15%] border-r border-black whitespace-nowrap">TANGGAL BAYAR</th>
                  <th className="py-1.5 px-2 text-left w-[28%] border-r border-black">TAHAP / TERMIN PEMBAYARAN</th>
                  <th className="py-1.5 px-1.5 text-right w-[17%] border-r border-black">NOMINAL DIBAYAR</th>
                  <th className="py-1.5 px-1.5 text-right w-[17%] border-r border-black">SISA TAGIHAN</th>
                  <th className="py-1.5 px-2 text-left w-[19%]">CATATAN</th>
                </tr>
              </thead>
              <tbody>
                {historyPayments.map((item, idx) => {
                  const { tahapTitle, catatanText } = parseTahapDanCatatan(item, idx, historyPayments.length);
                  return (
                    <tr key={item.id || idx} className="border-b border-stone-300 last:border-b-0 hover:bg-stone-50">
                      <td className={`${tablePadY} px-1 text-center border-r border-black font-bold text-stone-600 text-[8.5px]`}>
                        {idx + 1}
                      </td>
                      <td className={`${tablePadY} px-1.5 font-semibold text-black border-r border-black whitespace-nowrap text-[8.5px]`}>
                        {formatDateIndonesian(item.tanggal)}
                      </td>
                      <td className={`${tablePadY} px-2 text-stone-900 border-r border-black font-sans font-bold leading-snug break-words whitespace-normal`}>
                        <span className="text-[9px] block">
                          {tahapTitle}
                        </span>
                      </td>
                      <td className={`${tablePadY} px-1.5 text-right font-mono font-bold text-emerald-800 border-r border-black whitespace-nowrap text-[9px]`}>
                        Rp {formatRupiah(item.nominal)}
                      </td>
                      <td className={`${tablePadY} px-1.5 text-right font-mono font-bold text-rose-800 border-r border-black whitespace-nowrap text-[9px]`}>
                        Rp {formatRupiah(item.sisaSetelahBayar)}
                      </td>
                      <td className={`${tablePadY} px-2 text-stone-700 font-sans text-[8px] leading-tight break-words whitespace-normal`}>
                        <div className="flex items-start gap-1">
                          <span className="shrink-0 text-stone-400">📎</span>
                          <span className="break-words" title={catatanText}>{catatanText}</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-stone-100 border-t-[1.5px] border-black font-bold text-[9px]">
                  <td colSpan={3} className="py-1.5 px-2 text-center border-r border-black uppercase tracking-wider font-sans">
                    TOTAL AKUMULASI TERBAYAR
                  </td>
                  <td className="py-1.5 px-1.5 text-right font-mono text-emerald-900 border-r border-black whitespace-nowrap text-[9px]">
                    Rp {formatRupiah(totalPaid)}
                  </td>
                  <td className={`py-1.5 px-1.5 text-right font-mono border-r border-black whitespace-nowrap text-[9px] ${remainingBalance === 0 ? 'text-emerald-900' : 'text-rose-900'}`}>
                    Rp {formatRupiah(remainingBalance)}
                  </td>
                  <td className="py-1.5 px-2 text-left font-sans text-[8px] text-stone-700 font-semibold break-words whitespace-normal leading-tight">
                    {remainingBalance === 0 ? '✓ Lunas Sepenuhnya' : 'Sisa Menunggu Pelunasan'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* 6. Legal / Audit Notes Box */}
          <div className="border border-black p-2 bg-stone-50/50 rounded-xs text-[9px] font-sans text-stone-700 leading-snug">
            <span className="font-bold text-black uppercase block mb-0.5">Catatan Validasi Kas & Verifikasi Bank:</span>
            <p>
              Dokumen ini merupakan lampiran rincian resmi pembayaran transaksi bertahap/cicilan yang terhubung secara sah dengan Voucher Pengeluaran Kas/Bank ({submission.kode}). Seluruh mutasi pembayaran telah dicocokkan dengan rekening koran, bukti transfer perbankan, dan disahkan oleh pihak yang berwenang.
            </p>
          </div>

        </div>

      </div>
    </PageScaleWrapper>
  );
};

export const PrintDocument: React.FC<PrintDocumentProps> = ({ 
  submission, 
  onBack, 
  onEdit, 
  onOpenSppdEditor, 
  onNavigateToPettyCashMapping,
  userProfile, 
  initialTab, 
  onUpdateSubmission, 
  isSharedView,
  sharedPrintConfigOverride
}) => {
  const initialResolvedPrintCfg = useMemo(
    () =>
      resolveEffectivePrintConfig(submission, {
        isSharedView,
        urlOverride: sharedPrintConfigOverride,
      }),
    [submission.id]
  );

  const [activeTab, setActiveTab] = useState<PrintTabMode>(
    (initialTab as PrintTabMode) || initialResolvedPrintCfg.defaultTab || 'both'
  );
  // Pengaturan default cetak per bagian dokumen (sinkron dengan link yang dibagikan & server)
  const [includeF1InAll, setIncludeF1InAll] = useState<boolean>(initialResolvedPrintCfg.includeF1);
  const [includeBuktiBayarInAll, setIncludeBuktiBayarInAll] = useState<boolean>(initialResolvedPrintCfg.includeBuktiBayar);
  const [includeInvoiceDocsInAll, setIncludeInvoiceDocsInAll] = useState<boolean>(initialResolvedPrintCfg.includeInvoiceDocs);
  const [includePettyCashFileInAll, setIncludePettyCashFileInAll] = useState<boolean>(initialResolvedPrintCfg.includePettyCashFile);
  const [includeSalarySlipInAll, setIncludeSalarySlipInAll] = useState<boolean>(initialResolvedPrintCfg.includeSalarySlip);
  const [includeAccurateMappingInAll, setIncludeAccurateMappingInAll] = useState<boolean>(initialResolvedPrintCfg.includeAccurateMapping);
  const [includeSppdInAll, setIncludeSppdInAll] = useState<boolean>(initialResolvedPrintCfg.includeSppd);
  const [includeCicilanInAll, setIncludeCicilanInAll] = useState<boolean>(initialResolvedPrintCfg.includeCicilan);
  const [isSavingPrintConfig, setIsSavingPrintConfig] = useState<boolean>(false);
  const [printConfigNotice, setPrintConfigNotice] = useState<{ type: 'tx' | 'global' | 'reset'; text: string } | null>(null);
  const [fallbackAccurateMapping, setFallbackAccurateMapping] = useState<any | null>(null);

  const isCicilan = useMemo(() => isCicilanSubmission(submission), [submission]);

  useEffect(() => {
    const resolved = resolveEffectivePrintConfig(submission, {
      isSharedView,
      urlOverride: sharedPrintConfigOverride,
    });
    setIncludeF1InAll(resolved.includeF1);
    setShowF2(resolved.includeF2);
    setPrintLayoutMode(resolved.layoutMode);
    setIncludeBuktiBayarInAll(resolved.includeBuktiBayar);
    setIncludeInvoiceDocsInAll(resolved.includeInvoiceDocs);
    setIncludePettyCashFileInAll(resolved.includePettyCashFile);
    setIncludeSalarySlipInAll(resolved.includeSalarySlip);
    setIncludeAccurateMappingInAll(resolved.includeAccurateMapping);
    setIncludeSppdInAll(resolved.includeSppd);
    setIncludeCicilanInAll(resolved.includeCicilan);
    if (isSharedView) {
      setActiveTab(resolved.defaultTab);
    } else if (!initialTab) {
      setActiveTab(resolved.defaultTab);
    }
    setFallbackAccurateMapping(null);
  }, [submission.id, submission.printConfig, isSharedView]);

  useEffect(() => {
    setPrintConfigNotice(null);
  }, [submission.id]);

  useEffect(() => {
    if (!isCicilan && activeTab === 'lembar_cicilan') {
      setActiveTab('both');
    }
  }, [isCicilan, activeTab]);

  const isPettyCash = useMemo(() => {
    return isPettyCashSubmission(submission) || Boolean(submission.isPettyCash) || (submission.jenisPengajuan?.toLowerCase().includes('petty') ?? false);
  }, [submission]);

  // Fallback load from Firestore accurate_mappings if this Petty Cash voucher was mapped before embedded persistence
  useEffect(() => {
    if (!isPettyCash) return;
    if (Array.isArray(submission.accurateMappedTransactions) && submission.accurateMappedTransactions.length > 0) return;
    let active = true;
    loadAccurateMappingsFromFirestore()
      .then((list) => {
        if (!active || !Array.isArray(list)) return;
        const found = list.find((m: any) =>
          (m?.submissionId && m.submissionId === submission.id) ||
          (m?.id && submission.accurateMappingReportId && m.id === submission.accurateMappingReportId) ||
          (m?.submissionCode && submission.kode && m.submissionCode === submission.kode)
        );
        if (found && Array.isArray(found.transactions) && found.transactions.length > 0) {
          setFallbackAccurateMapping(found);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [isPettyCash, submission.id, submission.kode, submission.accurateMappingReportId, submission.accurateMappedTransactions]);

  const accurateMappingData = useMemo(() => {
    const companyMeta = resolveVoucherCompanyMeta(submission);
    const localFromCache = (() => {
      try {
        if (submission.id) {
          const raw = localStorage.getItem(`accurate_mapping_sub_${submission.id}`);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.transactions) && parsed.transactions.length > 0) return parsed;
          }
        }
        if (submission.kode) {
          const raw = localStorage.getItem(`accurate_mapping_code_${submission.kode}`);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.transactions) && parsed.transactions.length > 0) return parsed;
          }
        }
      } catch (_) {}
      return null;
    })();

    const drivePdfEntry = (submission.googleDriveFiles || []).find(
      (f: any) => f?.docType === 'accurate_mapping_pdf' || (f?.name || '').startsWith('Pemetaan_Accurate_Opsi2_')
    );

    const txs =
      (Array.isArray(submission.accurateMappedTransactions) && submission.accurateMappedTransactions.length > 0
        ? submission.accurateMappedTransactions
        : null) ||
      (Array.isArray(localFromCache?.transactions) && localFromCache.transactions.length > 0
        ? localFromCache.transactions
        : null) ||
      (Array.isArray(fallbackAccurateMapping?.transactions) && fallbackAccurateMapping.transactions.length > 0
        ? fallbackAccurateMapping.transactions
        : null);

    if (!txs || txs.length === 0) return null;

    const groups = groupAccurateTransactionsByCategory(txs);
    const estimatedPages = Math.max(1, Math.ceil((groups.length * 2 + txs.length + 10) / 30));

    return {
      companyName: (companyMeta.name || submission.companyName || userProfile?.companyName || 'PT NUSANTARA MINERAL SUKSES ABADI').toUpperCase(),
      reportTitle: submission.accurateReportTitle || localFromCache?.title || fallbackAccurateMapping?.title || `Laporan Petty Cash ${submission.kode || ''}`.trim(),
      period: submission.accuratePeriod || localFromCache?.period || fallbackAccurateMapping?.period || (submission.tanggal ? submission.tanggal.slice(0, 7) : ''),
      kasAccountCode: submission.accurateKasAccountCode || localFromCache?.selectedKasCode || localFromCache?.kasAccountCode || fallbackAccurateMapping?.selectedKasCode || fallbackAccurateMapping?.kasAccountCode || '110102',
      kasAccountName: submission.accurateKasAccountName || localFromCache?.kasAccountName || fallbackAccurateMapping?.kasAccountName || 'Petty Cash Lapangan',
      custodianName: submission.pettyCashCustodian || localFromCache?.custodian || fallbackAccurateMapping?.custodian || submission.dibayarkanKepada,
      mappedAt: submission.accurateMappedAt || localFromCache?.updatedAt || localFromCache?.savedAt || fallbackAccurateMapping?.updatedAt || fallbackAccurateMapping?.savedAt,
      transactions: txs,
      groupCount: groups.length,
      estimatedPages,
      drivePdfUrl: submission.accurateMappingPdfUrl || drivePdfEntry?.url || localFromCache?.driveBackupUrl || fallbackAccurateMapping?.driveBackupUrl || '',
      drivePdfName: submission.accurateMappingPdfName || drivePdfEntry?.name || '',
    };
  }, [submission, fallbackAccurateMapping, userProfile]);

  const isSppdSubmission = useMemo(() => {
    const jp = (submission.jenisPengajuan || '').toLowerCase();
    const kd = (submission.kode || '').toLowerCase();
    return jp.includes('perjalanan dinas') || jp.includes('sppd') || kd.includes('sppd') || !!submission.isSppd;
  }, [submission]);

  const effectiveSppdRecord = useMemo<SPPDRecord | null>(() => {
    if (submission.sppdRecord) return submission.sppdRecord;

    try {
      const raw = localStorage.getItem('sppd_records_v1');
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          if (submission.sppdId) {
            const found = list.find((r: any) => r.id === submission.sppdId);
            if (found) return found;
          }
          if (submission.sppdNo) {
            const found = list.find((r: any) => r.noSppd === submission.sppdNo);
            if (found) return found;
          }
          const byKode = list.find((r: any) => submission.kode?.includes(r.noSppd) || submission.notes?.includes(r.noSppd));
          if (byKode) return byKode;
          const byNameAndDate = list.find((r: any) => (r.namaPekerja === submission.dibayarkanKepada || r.namaPegawai === submission.dibayarkanKepada) && (r.tanggalMulai === submission.tanggal || r.tanggalBerangkat === submission.tanggal));
          if (byNameAndDate) return byNameAndDate;
        }
      }
    } catch (e) {}

    if (!isSppdSubmission) return null;

    return {
      id: submission.sppdId || 'sppd_' + submission.id,
      noSppd: submission.sppdNo || submission.kode || 'SPPD/HO/2026',
      namaPekerja: submission.dibayarkanKepada || 'Karyawan',
      jabatan: 'Supervisor / Staff',
      divisi: 'Operasional & Finance',
      kotaAsal: 'Jakarta (HO)',
      kotaTujuan: submission.lokasi || 'Site / Proyek',
      transportasi: 'Pesawat / Kendaraan Operasional',
      lamaPerjalanan: 'Perjalanan Dinas',
      tanggalMulai: submission.tanggal,
      tanggalSelesai: submission.tanggal,
      tujuanPerjalanan: submission.notes || 'Perjalanan Dinas Lapangan',
      keteranganSppd: 'Bukti fisik dan kwitansi terlampir.',
      pemberiPerintah: submission.disetujuiOleh2 || 'H. A. Nursyam Halid',
      pemberiPerintahJabatan: submission.disetujuiJabatan2 || 'Direktur Utama',
      sppdDisetujuiName: submission.disetujuiOleh || 'Harijon',
      sppdDisetujuiJabatan: 'Head of Operational',
      sppdMengetahuiName: submission.dibayarkanKepada || 'Karyawan',
      costItems: submission.items.map((it, idx) => ({
        id: it.id || `ci_${idx}`,
        kategori: it.item,
        rincian: it.keterangan || it.item,
        jumlah: it.total,
        hargaAcuan: it.total
      })),
      status: 'Disetujui',
      createdAt: submission.createdAt || new Date().toISOString()
    };
  }, [submission, isSppdSubmission]);

  // Dynamic company identity & logo URL: prefers voucher level, then saved company registry / active company profile
  const activeCompanyId = useMemo(
    () => normalizeSignerCompanyId(submission.companyId, userProfile?.companyId),
    [submission.companyId, userProfile?.companyId]
  );
  const voucherCompanyMeta = useMemo(
    () => resolveVoucherCompanyMeta(submission, userProfile),
    [submission, userProfile]
  );
  const effectiveLogoUrl = voucherCompanyMeta.logoUrl;

  const [printLayoutMode, setPrintLayoutMode] = useState<'standard' | 'compact_70' | 'eco_1page'>(
    initialResolvedPrintCfg.layoutMode
  );
  const [signatureTableStyle, setSignatureTableStyle] = useState<'table' | 'line'>(() =>
    resolveSignatureStyleForSubmission(submission, { companyId: activeCompanyId, userProfile })
  );
  const [showF2, setShowF2] = useState<boolean>(initialResolvedPrintCfg.includeF2);
  const [f1Verifier, setF1Verifier] = useState<'rifki' | 'nursyam'>(() => {
    if (submission.diverifikasiOleh?.toLowerCase().includes('nursyam')) return 'nursyam';
    return 'rifki';
  });
  // Default Penanda Tangan F2 per perusahaan
  const [f2ApprovedBy, setF2ApprovedBy] = useState<'harijon' | 'nursyam' | 'none'>(() =>
    resolveF2ApprovedByForSubmission(submission, { companyId: activeCompanyId, userProfile })
  );

  // Manual & Persistent Per-Company Signers State (F1 & F2)
  const [f1Signers, setF1Signers] = useState<SignerConfigItem[]>(() =>
    resolveF1SignersForSubmission(submission, {
      companyId: activeCompanyId,
      userProfile,
      verifierOverride: submission.diverifikasiOleh?.toLowerCase().includes('nursyam') ? 'nursyam' : undefined,
    })
  );
  const [f2Signers, setF2Signers] = useState<SignerConfigItem[]>(() =>
    resolveF2SignersForSubmission(submission, { companyId: activeCompanyId, userProfile })
  );
  const [isSignerModalOpen, setIsSignerModalOpen] = useState(false);

  // Sync signer states whenever submission or active company changes or company signers are updated elsewhere
  useEffect(() => {
    const syncFromCompany = () => {
      setSignatureTableStyle(
        resolveSignatureStyleForSubmission(submission, { companyId: activeCompanyId, userProfile })
      );
      setF2ApprovedBy(
        resolveF2ApprovedByForSubmission(submission, { companyId: activeCompanyId, userProfile })
      );
      setF1Signers(
        resolveF1SignersForSubmission(submission, { companyId: activeCompanyId, userProfile })
      );
      setF2Signers(
        resolveF2SignersForSubmission(submission, { companyId: activeCompanyId, userProfile })
      );
    };
    syncFromCompany();
    if (typeof window !== 'undefined') {
      window.addEventListener(COMPANY_SIGNERS_UPDATED_EVENT, syncFromCompany);
      return () => window.removeEventListener(COMPANY_SIGNERS_UPDATED_EVENT, syncFromCompany);
    }
  }, [
    submission.id,
    submission.companyId,
    submission.f1Signers,
    submission.f2Signers,
    submission.signatureStyle,
    submission.f2ApprovedBy,
    activeCompanyId,
    userProfile,
  ]);

  const handleSaveSigners = (
    newF1: SignerConfigItem[],
    newF2: SignerConfigItem[],
    newStyle: 'table' | 'line',
    saveAsDefault: boolean
  ) => {
    setF1Signers(newF1);
    setF2Signers(newF2);
    setSignatureTableStyle(newStyle);
    if (saveAsDefault) {
      saveCompanySignerBundle(activeCompanyId, {
        f1Signers: newF1,
        f2Signers: newF2,
        signatureStyle: newStyle,
        f2ApprovedBy,
      });
      if (submission.f1Signers || submission.f2Signers || submission.signatureStyle) {
        const cleanedSub: Submission = {
          ...submission,
          f1Signers: undefined,
          f2Signers: undefined,
          signatureStyle: undefined,
        };
        if (onUpdateSubmission) onUpdateSubmission(cleanedSub);
        saveSubmissionToFirestore(
          cleanedSub,
          activeCompanyId,
          submission.companyName || userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi'
        ).catch(() => {});
      }
    } else {
      const updatedSub: Submission = {
        ...submission,
        f1Signers: newF1,
        f2Signers: newF2,
        signatureStyle: newStyle,
      };
      if (onUpdateSubmission) onUpdateSubmission(updatedSub);
      saveSubmissionToFirestore(
        updatedSub,
        activeCompanyId,
        submission.companyName || userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi'
      ).catch(() => {});
    }
  };

  const handleResetSigners = () => {
    const freshBundle = resetCompanySignerBundle(activeCompanyId, userProfile);
    setF1Signers(freshBundle.f1Signers);
    setF2Signers(freshBundle.f2Signers);
    setSignatureTableStyle(freshBundle.signatureStyle);
    setF2ApprovedBy(freshBundle.f2ApprovedBy);
    if (submission.f1Signers || submission.f2Signers || submission.signatureStyle) {
      const cleanedSub: Submission = {
        ...submission,
        f1Signers: undefined,
        f2Signers: undefined,
        signatureStyle: undefined,
      };
      if (onUpdateSubmission) onUpdateSubmission(cleanedSub);
    }
  };

  const handleChangeSignatureStyle = (newStyle: 'table' | 'line') => {
    setSignatureTableStyle(newStyle);
    saveCompanySignerBundle(activeCompanyId, { signatureStyle: newStyle });
  };

  const handleChangeF2ApprovedBy = (mode: 'harijon' | 'nursyam' | 'none') => {
    setF2ApprovedBy(mode);
    saveCompanySignerBundle(activeCompanyId, { f2ApprovedBy: mode });
  };

  const handleSelectF1Verifier = (v: 'rifki' | 'nursyam') => {
    setF1Verifier(v);
    setF1Signers((prev) => {
      const updated = [...prev];
      if (v === 'nursyam') {
        updated[2] = { title: updated[2]?.title || 'Diverifikasi', name: 'H. Andi Nursyam Halid', role: 'Direktur Utama', enabled: true };
      } else {
        updated[2] = { title: updated[2]?.title || 'Diverifikasi', name: 'Andi Muhammad Rifki', role: 'Direktur', enabled: true };
      }
      saveCompanySignerBundle(activeCompanyId, { f1Signers: updated });
      return updated;
    });
  };
  const [renderedPages, setRenderedPages] = useState<RenderedPage[]>([]);
  const [deletedPageIds, setDeletedPageIds] = useState<string[]>([]);
  const [pageRotations, setPageRotations] = useState<{[key: string]: number}>({});
  const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
  const [isSavingPages, setIsSavingPages] = useState(false);
  const [savePagesSuccess, setSavePagesSuccess] = useState(false);
  const [isLoadingPages, setIsLoadingPages] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState('');
  const [loadError, setLoadError] = useState('');
  const [reloadTrigger, setReloadTrigger] = useState(0);

  const [fileOwnership, setFileOwnership] = useState<{[key: string]: 'mine' | 'others' | 'unknown'}>({});
  const [isCopying, setIsCopying] = useState<{[key: string]: boolean}>({});

  const [isConnectedToDrive, setIsConnectedToDrive] = useState(!!getStoredGoogleDriveToken());
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isCopied, setIsCopied] = useState(false);

  // Real-time synced file state from Google Drive
  const [syncedDriveFiles, setSyncedDriveFiles] = useState<any[]>(() => submission.googleDriveFiles || []);
  const [isSyncingDriveFiles, setIsSyncingDriveFiles] = useState(false);

  // Reordering of attachment documents after F1 & F2
  const [attachmentOrderPreset, setAttachmentOrderPreset] = useState<'lampiran_first' | 'transfer_first' | 'petty_first' | 'custom'>('lampiran_first');
  const [customFileOrder, setCustomFileOrder] = useState<string[]>([]);

  // Dropdown states for streamlined, tiered toolbar (Menu Bertingkat)
  const [isTabDropdownOpen, setIsTabDropdownOpen] = useState(false);
  const [isSettingsMenuOpen, setIsSettingsMenuOpen] = useState(false);
  const [activeTieredSubmenu, setActiveTieredSubmenu] = useState<'f2' | 'layout' | 'ttd' | 'f1_signer' | 'f2_signer' | null>(null);

  const tabDropdownRef = useRef<HTMLDivElement>(null);
  const settingsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (tabDropdownRef.current && !tabDropdownRef.current.contains(event.target as Node)) {
        setIsTabDropdownOpen(false);
      }
      if (settingsMenuRef.current && !settingsMenuRef.current.contains(event.target as Node)) {
        setIsSettingsMenuOpen(false);
        setActiveTieredSubmenu(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // Sync deleted pages state when submission prop changes (reset local changes on save)
  useEffect(() => {
    setDeletedPageIds([]);
  }, [submission.deletedPageIds]);

  // Keep syncedDriveFiles directly in sync when submission prop updates
  useEffect(() => {
    if (submission.googleDriveFiles && submission.googleDriveFiles.length > 0) {
      setSyncedDriveFiles(submission.googleDriveFiles);
    }
  }, [submission.id, submission.updatedAt, submission.googleDriveFiles]);

  // Sync files from Google Drive in real-time
  useEffect(() => {
    const syncFiles = async () => {
      const token = getStoredGoogleDriveToken();
      if (!token) return;

      setIsSyncingDriveFiles(true);
      try {
        let folderId = (submission as any).googleDriveFolderId;
        if (!folderId) {
          folderId = await findFolderIdForSubmission(token, submission);
        }

        if (folderId) {
          const driveFiles = await fetchAllFolderFilesRecursive(token, folderId);
          const cleanJenis = (submission.jenisPengajuan || 'Pengajuan').trim().replace(/[\/\\?%*:|"<>.]/g, '');
          const cleanPenerima = (submission.dibayarkanKepada || 'Penerima').trim().replace(/[\/\\?%*:|"<>.]/g, '');
          const formattedFiles = syncDriveFilesToAppFormat(driveFiles, cleanJenis, cleanPenerima);
          
          if (formattedFiles.length > 0) {
            setSyncedDriveFiles(formattedFiles);
          }
        }
      } catch (err) {
        console.error('Error syncing files from Google Drive:', err);
      } finally {
        setIsSyncingDriveFiles(false);
      }
    };

    syncFiles();
  }, [submission, reloadTrigger]);

  const handleConnectDriveFromWarning = async () => {
    setIsConnectingDrive(true);
    try {
      const loginRes = await googleDriveLogin();
      if (loginRes.accessToken) {
        setIsConnectedToDrive(true);
        setReloadTrigger(prev => prev + 1);
      }
    } catch (err: any) {
      alert("Gagal menghubungkan Google Drive Anda: " + (err.message || err));
    } finally {
      setIsConnectingDrive(false);
    }
  };

  const grandTotal = submission.items.reduce((sum, item) => sum + item.total, 0);

  const displayFiles = syncedDriveFiles.length > 0 ? syncedDriveFiles : (submission.googleDriveFiles || []);

  const billFiles = displayFiles.filter(
    (f: any) =>
      !f.isF1 &&
      !f.isF2 &&
      !f.isBuktiPembayaran &&
      f.docType !== 'petty_cash_report' &&
      !(
        accurateMappingData &&
        (f.docType === 'accurate_mapping_pdf' || (f.name || '').startsWith('Pemetaan_Accurate_Opsi2_'))
      )
  );
  
  const legacyFiles = !(submission.googleDriveFiles && submission.googleDriveFiles.length > 0) && submission.googleDriveFileUrl
    ? [{ url: submission.googleDriveFileUrl, name: submission.googleDriveFileName || 'Lampiran Bukti' }]
    : [];
    
  const activeBillFiles = billFiles.length > 0 ? billFiles : legacyFiles;

  // 🛡️ Gather ALL payment proofs across all stages (DP, termin lanjutan, pelunasan)
  const allPaymentProofFiles = useMemo(() => {
    const list: any[] = [];
    const seenKeys = new Set<string>();

    const addProof = (file: any, defaultLabel: string) => {
      if (!file || (!file.url && !file.name)) return;
      const key = (file.url || file.name).trim();
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      list.push({
        ...file,
        isBuktiPembayaran: true,
        customLabel: file.paymentNote || file.customLabel || defaultLabel
      });
    };

    // 1. Files in displayFiles with isBuktiPembayaran
    const driveProofs = displayFiles.filter((f: any) => f.isBuktiPembayaran);
    driveProofs.forEach((f: any, idx: number) => {
      addProof(f, driveProofs.length > 1 ? `Bukti Bayar - Termin ${idx + 1}` : 'Bukti Bayar');
    });

    // 2. Proof from each installment in riwayatCicilan
    if (Array.isArray(submission.riwayatCicilan)) {
      submission.riwayatCicilan.forEach((item, idx) => {
        if (item.buktiPembayaran) {
          addProof(item.buktiPembayaran, `Bukti Bayar - ${item.keterangan || `Termin ${idx + 1}`}`);
        }
      });
    }

    // 3. Primary submission.buktiPembayaran
    if (submission.buktiPembayaran) {
      addProof(submission.buktiPembayaran, 'Bukti Bayar');
    }

    return list;
  }, [displayFiles, submission.riwayatCicilan, submission.buktiPembayaran]);

  const pettyCashReportFile = submission.pettyCashFile || displayFiles.find((f: any) => f.docType === 'petty_cash_report');
  
  const handleMoveAttachmentFile = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= attachmentFiles.length) return;
    const newFiles = [...attachmentFiles];
    const temp = newFiles[index];
    newFiles[index] = newFiles[targetIndex];
    newFiles[targetIndex] = temp;
    setAttachmentOrderPreset('custom');
    setCustomFileOrder(newFiles.map(f => f.url || f.name || ''));
  };

  const attachmentFiles = useMemo(() => {
    let files: any[] = [];
    if (attachmentOrderPreset === 'transfer_first') {
      files = [
        ...allPaymentProofFiles,
        ...activeBillFiles,
        ...(pettyCashReportFile ? [{ ...pettyCashReportFile, docType: 'petty_cash_report' }] : [])
      ];
    } else if (attachmentOrderPreset === 'petty_first') {
      files = [
        ...(pettyCashReportFile ? [{ ...pettyCashReportFile, docType: 'petty_cash_report' }] : []),
        ...allPaymentProofFiles,
        ...activeBillFiles
      ];
    } else {
      // Default: lampiran / nota / invoice first, followed by all payment proofs
      files = [
        ...activeBillFiles,
        ...allPaymentProofFiles,
        ...(pettyCashReportFile ? [{ ...pettyCashReportFile, docType: 'petty_cash_report' }] : [])
      ];
    }

    if (customFileOrder.length > 0) {
      files.sort((a, b) => {
        const keyA = a.url || a.name || '';
        const keyB = b.url || b.name || '';
        const idxA = customFileOrder.indexOf(keyA);
        const idxB = customFileOrder.indexOf(keyB);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return 0;
      });
    }

    return files;
  }, [activeBillFiles, allPaymentProofFiles, pettyCashReportFile, attachmentOrderPreset, customFileOrder]);

  // Check which files are owned by the current user vs others in Drive
  useEffect(() => {
    const checkFilesOwnership = async () => {
      const token = getStoredGoogleDriveToken();
      if (!token || attachmentFiles.length === 0) return;

      const newOwnership: {[key: string]: 'mine' | 'others' | 'unknown'} = {};
      
      for (const file of attachmentFiles) {
        if (!file.url) continue;
        const dMatch = file.url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
        const idMatch = file.url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
        const fileId = (dMatch && dMatch[1]) || (idMatch && idMatch[1]);
        
        if (fileId) {
          try {
            const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=owners(me,emailAddress)`, {
              headers: {
                'Authorization': `Bearer ${token}`
              }
            });
            if (res.ok) {
              const data = await res.json();
              const isMine = data.owners && data.owners.some((o: any) => o.me === true);
              newOwnership[fileId] = isMine ? 'mine' : 'others';
            } else {
              // If we fail because we don't own it or can't see owners, it's owned by others
              newOwnership[fileId] = 'others';
            }
          } catch (err) {
            newOwnership[fileId] = 'unknown';
          }
        }
      }
      
      setFileOwnership(prev => ({ ...prev, ...newOwnership }));
    };

    checkFilesOwnership();
  }, [submission, reloadTrigger]);

  const handleCopyFileToMyDrive = async (fileUrl: string, fileName: string) => {
    const dMatch = fileUrl ? fileUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) : null;
    const idMatch = fileUrl ? fileUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/) : null;
    const fileId = (dMatch && dMatch[1]) || (idMatch && idMatch[1]);
    
    if (!fileId) {
      alert("Maaf, ID berkas tidak ditemukan di URL ini.");
      return;
    }
    
    let token = getStoredGoogleDriveToken();
    if (!token) {
      try {
        const loginRes = await googleDriveLogin();
        token = loginRes.accessToken;
      } catch (err: any) {
        alert("Gagal menghubungkan Google Drive Anda: " + (err.message || err));
        return;
      }
    }
    
    if (!token) {
      alert("Silakan hubungkan akun Google Drive Anda terlebih dahulu.");
      return;
    }
    
    setIsCopying(prev => ({ ...prev, [fileId]: true }));
    
    try {
      // 1. Copy the file in Drive using copy API
      const copyRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/copy?fields=id,name,webViewLink`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: fileName
        })
      });
      
      if (!copyRes.ok) {
        const errText = await copyRes.text();
        throw new Error(`Google API error ${copyRes.status}: ${errText}`);
      }
      
      const newFileData = await copyRes.json();
      const newFileId = newFileData.id;
      const newFileUrl = `https://docs.google.com/uc?export=view&id=${newFileId}`;
      
      // 2. Grant permissions to anyone with link as reader
      try {
        await fetch(`https://www.googleapis.com/drive/v3/files/${newFileId}/permissions`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            role: 'reader',
            type: 'anyone'
          })
        });
      } catch (perErr) {
        console.warn("Could not set permissions for copied file:", perErr);
      }
      
      // 3. Update paths in Firestore
      const updatedSubmission = { ...submission };
      
      if (updatedSubmission.googleDriveFileUrl === fileUrl) {
        updatedSubmission.googleDriveFileUrl = newFileUrl;
      }
      
      if (updatedSubmission.buktiPembayaran && updatedSubmission.buktiPembayaran.url === fileUrl) {
        updatedSubmission.buktiPembayaran = {
          ...updatedSubmission.buktiPembayaran,
          url: newFileUrl
        };
      }
      
      if (updatedSubmission.googleDriveFiles) {
        updatedSubmission.googleDriveFiles = updatedSubmission.googleDriveFiles.map(f => {
          if (f.url === fileUrl) {
            return {
              ...f,
              url: newFileUrl
            };
          }
          return f;
        });
      }
      
      await saveSubmissionToFirestore(
        updatedSubmission,
        userProfile?.companyId || 'nmsa',
        userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi'
      );
      
      // Update local states
      setFileOwnership(prev => ({ ...prev, [newFileId]: 'mine' }));
      
      alert(`Sukses menyalin berkas "${fileName}" ke Google Drive Anda! Sekarang berkas aman tersimpan di akun Anda.`);
      
      setReloadTrigger(prev => prev + 1);
    } catch (err: any) {
      console.error("Failed to copy file:", err);
      const errMsg = err.message || String(err);
      if (errMsg.includes("404") || errMsg.toLowerCase().includes("not found")) {
        alert(`Dokumen asli "${fileName}" tidak ditemukan di Google Drive.\n\nKemungkinan:\n1. Berkas telah dihapus atau dipindahkan ke Sampah oleh pemiliknya.\n2. Berkas diunggah menggunakan akun Google Apps yang berbeda, sehingga akun Anda saat ini tidak memiliki hak akses.\n\nSaran: Silakan periksa atau unggah ulang berkas dokumen pendukung Anda melalui tombol "Edit Transaksi".`);
      } else {
        alert("Gagal menyalin berkas ke Google Drive Anda: " + errMsg);
      }
    } finally {
      setIsCopying(prev => ({ ...prev, [fileId]: false }));
    }
  };

  // State and logic for direct attachment replacement / upload
  const [isReplacingFile, setIsReplacingFile] = useState<{[key: string]: boolean}>({});
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const [pendingReplaceIndex, setPendingReplaceIndex] = useState<number | null>(null);

  const triggerReplaceFile = (fileIndex: number) => {
    setPendingReplaceIndex(fileIndex);
    if (replaceFileInputRef.current) {
      replaceFileInputRef.current.value = '';
      replaceFileInputRef.current.click();
    }
  };

  const handleFileReplacementSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || pendingReplaceIndex === null) return;

    const targetFileObj = attachmentFiles[pendingReplaceIndex];
    if (!targetFileObj) return;

    const fileKey = targetFileObj.url || `${pendingReplaceIndex}`;
    setIsReplacingFile(prev => ({ ...prev, [fileKey]: true }));
    setLoadingProgress(`Mengunggah berkas pengganti "${file.name}"...`);

    try {
      // 1. Convert to dataUrl for guaranteed instant offline & multi-device preview
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      let newDriveUrl = targetFileObj.url;
      let newDriveName = file.name;

      // 2. Try to upload to active Google Drive
      let token = getStoredGoogleDriveToken();
      if (!token) {
        try {
          token = await ensureValidDriveToken();
        } catch (e) {}
      }

      if (token) {
        try {
          const folderId = submission.googleDriveFolderId || 'root';
          const metadata = {
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            parents: folderId !== 'root' ? [folderId] : undefined,
          };
          const formData = new FormData();
          formData.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
          formData.append('file', file);

          const upRes = await fetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
              body: formData,
            }
          );

          if (upRes.ok) {
            const upData = await upRes.json();
            newDriveUrl = upData.webViewLink || `https://drive.google.com/file/d/${upData.id}/view`;
            newDriveName = upData.name || file.name;

            // Ensure public reader + master drive permissions
            await ensureGoogleDriveFileSharing(upData.id, token);
          }
        } catch (upErr) {
          console.warn('Google Drive direct upload notice during replacement:', upErr);
        }
      }

      // 3. Update Submission object
      const updatedSubmission: Submission = { ...submission };

      // Update in googleDriveFiles
      if (updatedSubmission.googleDriveFiles && updatedSubmission.googleDriveFiles.length > 0) {
        updatedSubmission.googleDriveFiles = updatedSubmission.googleDriveFiles.map((f, idx) => {
          if (idx === pendingReplaceIndex || f.url === targetFileObj.url) {
            return { ...f, url: newDriveUrl, name: newDriveName };
          }
          return f;
        });
      }

      // Update in files array (with dataUrl fallback)
      if (!updatedSubmission.files) {
        updatedSubmission.files = [];
      }
      const existingFileIdx = updatedSubmission.files.findIndex(
        f => f.url === targetFileObj.url || f.name === targetFileObj.name
      );
      if (existingFileIdx >= 0) {
        updatedSubmission.files[existingFileIdx] = {
          ...updatedSubmission.files[existingFileIdx],
          name: newDriveName,
          url: newDriveUrl,
          dataUrl: dataUrl,
        };
      } else {
        updatedSubmission.files.push({
          name: newDriveName,
          url: newDriveUrl,
          dataUrl: dataUrl,
        });
      }

      // Single file legacy fields
      if (updatedSubmission.googleDriveFileUrl === targetFileObj.url) {
        updatedSubmission.googleDriveFileUrl = newDriveUrl;
        updatedSubmission.googleDriveFileName = newDriveName;
      }
      if (updatedSubmission.buktiPembayaran && updatedSubmission.buktiPembayaran.url === targetFileObj.url) {
        updatedSubmission.buktiPembayaran = { url: newDriveUrl, name: newDriveName };
      }

      // 4. Save to Firestore
      await saveSubmissionToFirestore(
        updatedSubmission,
        userProfile?.companyId || 'nmsa',
        userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi'
      );

      if (onUpdateSubmission) {
        onUpdateSubmission(updatedSubmission);
      }

      alert(`✅ Berkas lampiran berhasil diganti dengan "${newDriveName}"! Dokumen siap dicetak.`);
      setReloadTrigger(prev => prev + 1);
    } catch (err: any) {
      console.error('Failed replacing file:', err);
      alert('Gagal mengganti berkas: ' + (err.message || String(err)));
    } finally {
      setIsReplacingFile(prev => ({ ...prev, [fileKey]: false }));
      setPendingReplaceIndex(null);
    }
  };

  // Dynamic document title based on "Jenis Pengajuan & Nomor Kode" for proper PDF download naming
  useEffect(() => {
    const originalTitle = document.title;
    if (submission) {
      const jenis = submission.jenisPengajuan || 'Pengajuan';
      const kode = submission.kode || 'Dokumen';
      const cleanTitle = `${jenis}-${kode}`
        .replace(/[\s/\\_]+/g, '-') // Replace spaces, slashes, backslashes, underscores with '-'
        .replace(/-+/g, '-')        // Collapse consecutive '-' to a single '-'
        .trim()                     // Trim leading/trailing whitespace
        .replace(/^-+|-+$/g, '');   // Trim leading/trailing dashes

      document.title = cleanTitle || originalTitle;
    }
    return () => {
      document.title = originalTitle;
    };
  }, [submission]);

  useEffect(() => {
    if (attachmentFiles.length === 0) {
      setRenderedPages([]);
      return;
    }

    let isMounted = true;
    const processFiles = async () => {
      setIsLoadingPages(true);
      setLoadError('');
      setRenderedPages([]);

      try {
        // Proactively ensure freshest Google Drive token and refreshed quota before downloading attachments
        let token = getStoredGoogleDriveToken();
        try {
          const freshTok = await triggerGoogleDriveAutoRefresh('print-mount', true, false);
          if (freshTok) token = freshTok;
        } catch (_) {}

        if (!token) {
          try {
            token = await ensureValidDriveToken(true);
          } catch (e) {
            // Proceed if token cannot be discovered silently
          }
        }
        const allDriveTokens = getAllConnectedDriveTokens();
        if (token && !allDriveTokens.includes(token)) {
          allDriveTokens.unshift(token);
        }
        const tempPages: RenderedPage[] = [];

        for (let i = 0; i < attachmentFiles.length; i++) {
          const file = attachmentFiles[i];
          if (isMounted) {
            setLoadingProgress(`Mengunduh berkas ${i + 1} dari ${attachmentFiles.length}: ${file.name}...`);
          }

          if (file.url && (file.url.startsWith('data:') || file.url.startsWith('blob:'))) {
            const isPdf = /\.pdf/i.test(file.name || '') || file.url.startsWith('data:application/pdf');
            if (isPdf) {
              if (isMounted) {
                setLoadingProgress(`Membaca dokumen PDF ${file.name}...`);
              }
              try {
                const pdfjsLib = await loadPdfJs();
                let pdfData: any = file.url;
                if (file.url.startsWith('data:application/pdf;base64,')) {
                  const base64Content = file.url.split(',')[1];
                  const binStr = atob(base64Content);
                  const len = binStr.length;
                  const bytes = new Uint8Array(len);
                  for (let j = 0; j < len; j++) {
                    bytes[j] = binStr.charCodeAt(j);
                  }
                  pdfData = { data: bytes.buffer };
                }
                const pdf = await pdfjsLib.getDocument(pdfData).promise;

                for (let pNum = 1; pNum <= pdf.numPages; pNum++) {
                  if (isMounted) {
                    setLoadingProgress(`Merender PDF ${file.name} - Halaman ${pNum} dari ${pdf.numPages}...`);
                  }
                  const page = await pdf.getPage(pNum);
                  // High-definition 3.0 scale for crisp, razor-sharp print and PDF export
                  const viewport = page.getViewport({ scale: 3.0 });
                  const canvas = document.createElement('canvas');
                  const context = canvas.getContext('2d', { alpha: false });
                  if (!context) continue;

                  canvas.height = viewport.height;
                  canvas.width = viewport.width;
                  context.imageSmoothingEnabled = true;
                  context.imageSmoothingQuality = 'high';

                  await page.render({
                    canvasContext: context,
                    viewport: viewport
                  }).promise;

                  const dataUrl = canvas.toDataURL('image/jpeg', 0.98);
                  const isLandscape = viewport.width > viewport.height;
                  tempPages.push({
                    id: `b64-pdf-${i}-p${pNum}`,
                    fileName: file.name,
                    fileIndex: i,
                    pageNumber: pNum,
                    dataUrl,
                    isLandscape
                  });
                }
              } catch (pdfErr) {
                console.error('Error rendering base64 PDF, falling back to direct:', pdfErr);
                tempPages.push({
                  id: `direct-b64-${i}-${Date.now()}`,
                  fileName: file.name,
                  fileIndex: i,
                  pageNumber: 1,
                  dataUrl: file.url,
                  isLandscape: false
                });
              }
            } else {
              let isLandscape = false;
              try {
                const img = new Image();
                img.src = file.url;
                await new Promise((resolve) => {
                  img.onload = () => {
                    isLandscape = img.width > img.height;
                    resolve(null);
                  };
                  img.onerror = () => resolve(null);
                });
              } catch (e) {
                console.warn('Failed to parse direct file orientation, defaulting to portrait', e);
              }
              tempPages.push({
                id: `direct-b64-${i}-${Date.now()}`,
                fileName: file.name,
                fileIndex: i,
                pageNumber: 1,
                dataUrl: file.url,
                isLandscape
              });
            }
            continue;
          }

          const dMatch = file.url ? file.url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) : null;
          const idMatch = file.url ? file.url.match(/[?&]id=([a-zA-Z0-9_-]+)/) : null;
          const fileId = (dMatch && dMatch[1]) || (idMatch && idMatch[1]);

          if (!fileId) {
            console.warn('Tidak dapat menemukan file ID untuk', file?.url);
            continue;
          }

          try {
            const isPdf = /\.pdf/i.test(file.name || '') || file.url.includes('.pdf');

            // Download file content via multi-account authenticated direct API or server-side CORS proxy
            let fileBlob: Blob | null = null;
            try {
              // 1. Try downloading via each connected Google Drive account token
              for (const curToken of allDriveTokens) {
                if (fileBlob) break;
                try {
                  const headers: HeadersInit = {
                    'Authorization': `Bearer ${curToken}`
                  };
                  const fileRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, { headers });
                  if (fileRes.ok) {
                    fileBlob = await fileRes.blob();
                    break;
                  } else if (fileRes.status === 401) {
                    invalidateDriveToken(curToken);
                    // Proactively attempt refresh and retry
                    try {
                      const freshToken = await triggerGoogleDriveAutoRefresh('attachment-401-detect', true);
                      if (freshToken && freshToken !== curToken) {
                        const retryRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
                          headers: { Authorization: `Bearer ${freshToken}` }
                        });
                        if (retryRes.ok) {
                          fileBlob = await retryRes.blob();
                          break;
                        }
                      }
                    } catch (_) {}
                  }
                } catch (tokenErr) {
                  // Try next available token
                }
              }

              // 2. If direct tokens failed, use the server-side CORS proxy passing ALL available tokens
              if (!fileBlob) {
                const tokensParam = allDriveTokens.length > 0 ? `&tokens=${encodeURIComponent(allDriveTokens.join(','))}` : '';
                const proxyUrl = `/api/drive-proxy?id=${fileId}${token ? `&token=${encodeURIComponent(token)}` : ''}${tokensParam}`;
                const proxyRes = await fetch(proxyUrl, {
                  headers: token ? { Authorization: `Bearer ${token}` } : {}
                });
                if (proxyRes.ok) {
                  fileBlob = await proxyRes.blob();
                } else {
                  console.warn(`Proxy server mengembalikan status ${proxyRes.status}, mencoba fallback langsung...`);
                }
              }
            } catch (err) {
              console.warn('Gagal unduh lewat token/proxy, mencoba fallback langsung:', err);
            }

            if (!fileBlob) {
              try {
                if (!isPdf) {
                  // Non-PDF files (images) fallback direct export
                  const dataUrl = `https://docs.google.com/uc?export=view&id=${fileId}`;
                  let isLandscape = false;
                  try {
                    const img = new Image();
                    img.src = dataUrl;
                    await new Promise((resolve) => {
                      img.onload = () => {
                        isLandscape = img.width > img.height;
                        resolve(null);
                      };
                      img.onerror = () => resolve(null);
                    });
                  } catch (e) {
                    console.warn('Failed to parse fallback image orientation, defaulting to portrait', e);
                  }

                  tempPages.push({
                    id: `${fileId}-fallback-img`,
                    fileName: file.name,
                    fileIndex: i,
                    pageNumber: 1,
                    dataUrl,
                    isLandscape
                  });
                  continue;
                } else {
                  // Fallback direct download
                  const publicRes = await fetch(`https://docs.google.com/uc?export=download&id=${fileId}`);
                  if (publicRes.ok) {
                    const blob = await publicRes.blob();
                    // Validate if it is a real PDF by inspecting magic bytes
                    const testSlice = await blob.slice(0, 5).arrayBuffer();
                    const sliceStr = String.fromCharCode(...new Uint8Array(testSlice));
                    if (sliceStr.startsWith('%PDF')) {
                      fileBlob = blob;
                    } else {
                      throw new Error('Akses file Google Drive membutuhkan izin otorisasi token.');
                    }
                  } else {
                    throw new Error(`HTTP ${publicRes.status}`);
                  }
                }
              } catch (fallbackErr) {
                throw new Error(`Gagal mengunduh dokumen dari Google Drive. Pastikan berkas diatur "Akses Publik" atau perbarui token Google Drive Anda.`);
              }
            }

            if (isPdf && fileBlob) {
              if (isMounted) {
                setLoadingProgress(`Membaca dokumen PDF ${file.name}...`);
              }
              const arrayBuffer = await fileBlob.arrayBuffer();

              // Safe verification: Check magic bytes for PDF header (%PDF-)
              const headerBytes = new Uint8Array(arrayBuffer.slice(0, 5));
              const headerStr = String.fromCharCode(...headerBytes);
              if (!headerStr.startsWith('%PDF')) {
                // Not a valid PDF byte stream (e.g. Google Drive HTML warning/login page)
                throw new Error('Berkas lampiran dari Google Drive memerlukan otorisasi atau token aktif.');
              }

              const pdfjsLib = await loadPdfJs();
              const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

              for (let pNum = 1; pNum <= pdf.numPages; pNum++) {
                if (isMounted) {
                  setLoadingProgress(`Merender PDF ${file.name} - Halaman ${pNum} dari ${pdf.numPages}...`);
                }
                const page = await pdf.getPage(pNum);
                // High-definition 3.0 scale for crisp, razor-sharp print resolution
                const viewport = page.getViewport({ scale: 3.0 });
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('2d', { alpha: false });
                if (!context) continue;

                canvas.height = viewport.height;
                canvas.width = viewport.width;
                context.imageSmoothingEnabled = true;
                context.imageSmoothingQuality = 'high';

                await page.render({
                  canvasContext: context,
                  viewport: viewport
                }).promise;

                const dataUrl = canvas.toDataURL('image/jpeg', 0.98);
                const isLandscape = viewport.width > viewport.height;
                tempPages.push({
                  id: `${fileId}-p${pNum}`,
                  fileName: file.name,
                  fileIndex: i,
                  pageNumber: pNum,
                  dataUrl,
                  isLandscape
                });
              }
            } else if (fileBlob) {
              // Treat as single-page image
              const dataUrl = URL.createObjectURL(fileBlob);
              
              // Asynchronously load the image to determine its orientation (portrait or landscape)
              let isLandscape = false;
              try {
                const img = new Image();
                img.src = dataUrl;
                await new Promise((resolve) => {
                  img.onload = () => {
                    isLandscape = img.width > img.height;
                    resolve(null);
                  };
                  img.onerror = () => resolve(null);
                });
              } catch (e) {
                console.warn('Failed to parse image orientation, defaulting to portrait', e);
              }

              tempPages.push({
                id: `${fileId}-img`,
                fileName: file.name,
                fileIndex: i,
                pageNumber: 1,
                dataUrl,
                isLandscape
              });
            }
          } catch (fileErr: any) {
            console.warn(`Error rendering individual attachment ${file.name}:`, fileErr);
            tempPages.push({
              id: `${fileId}-placeholder-error`,
              fileName: file.name,
              fileIndex: i,
              pageNumber: 1,
              dataUrl: '',
              isLandscape: false,
              isPlaceholder: true,
              errorReason: fileErr.message || String(fileErr),
              fileId: fileId,
              fileUrl: file.url
            });
          }
        }

        if (isMounted) {
          setRenderedPages(tempPages);
        }
      } catch (err: any) {
        console.error('Failure rendering attachments:', err);
        if (isMounted) {
          setLoadError(`Gagal mempersiapkan dokumen lampiran bukti: ${err.message || err}. Silakan hubungkan ulang Google Drive Anda.`);
        }
      } finally {
        if (isMounted) {
          setIsLoadingPages(false);
        }
      }
    };

    processFiles();

    return () => {
      isMounted = false;
    };
  }, [submission, reloadTrigger]);

  const handlePrint = () => {
    window.print();
  };

  const getFilesToBeDeletedFromDrive = (): any[] => {
    const token = getStoredGoogleDriveToken();
    if (!token) return [];

    const filesToDelete: any[] = [];
    
    attachmentFiles.forEach((file, fileIdx) => {
      // Find all pages belonging to this file index in renderedPages
      const pagesForFile = renderedPages.filter(p => p.fileIndex === fileIdx);
      if (pagesForFile.length === 0) return;

      // Check if every page for this file is in the newly deleted page IDs
      const allPagesDeleted = pagesForFile.every(p => deletedPageIds.includes(p.id));
      if (allPagesDeleted) {
        // Find the Google Drive file ID
        const url = file.url || '';
        const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
        const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
        const fileId = (dMatch && dMatch[1]) || (idMatch && idMatch[1]);
        if (fileId) {
          filesToDelete.push({
            fileId,
            name: file.name,
            fileIndex: fileIdx
          });
        }
      }
    });

    return filesToDelete;
  };

  const handleSaveDeletedPages = async () => {
    setIsSavingPages(true);
    setSavePagesSuccess(false);
    setIsConfirmDeleteOpen(false);
    try {
      const token = getStoredGoogleDriveToken();
      const filesToDelete = getFilesToBeDeletedFromDrive();
      
      // Delete from Google Drive if token and file IDs are present
      if (token && filesToDelete.length > 0) {
        for (const file of filesToDelete) {
          try {
            await fetch(`https://www.googleapis.com/drive/v3/files/${file.fileId}`, {
              method: 'DELETE',
              headers: {
                'Authorization': `Bearer ${token}`
              }
            });
            console.log(`Deleted file ${file.name} from Google Drive.`);
          } catch (driveErr) {
            console.error(`Failed to delete file ${file.name} from Google Drive:`, driveErr);
          }
        }
      }

      // Update submission state
      const mergedDeletedPageIds = [
        ...(submission.deletedPageIds || []),
        ...deletedPageIds
      ];

      // Remove deleted files from the submission's file list to synchronize
      let updatedFiles = submission.googleDriveFiles ? [...submission.googleDriveFiles] : [];
      let updatedFileUrl = submission.googleDriveFileUrl;
      let updatedFileName = submission.googleDriveFileName;

      if (filesToDelete.length > 0) {
        const deletedIds = filesToDelete.map(f => f.fileId);
        
        // Filter out deleted files from googleDriveFiles list
        if (submission.googleDriveFiles) {
          updatedFiles = submission.googleDriveFiles.filter(f => {
            const fMatch = f.url?.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || f.url?.match(/[?&]id=([a-zA-Z0-9_-]+)/);
            const fId = fMatch ? fMatch[1] : null;
            return !deletedIds.includes(fId);
          });
        }

        // If the main legacy URL matches a deleted file, clear it
        if (submission.googleDriveFileUrl) {
          const lMatch = submission.googleDriveFileUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || submission.googleDriveFileUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
          const lId = lMatch ? lMatch[1] : null;
          if (deletedIds.includes(lId)) {
            updatedFileUrl = '';
            updatedFileName = '';
          }
        }
      }

      const updatedSubmission: Submission = {
        ...submission,
        deletedPageIds: mergedDeletedPageIds,
        googleDriveFiles: updatedFiles,
        googleDriveFileUrl: updatedFileUrl,
        googleDriveFileName: updatedFileName
      };

      await saveSubmissionToFirestore(
        updatedSubmission,
        userProfile?.companyId || 'nmsa',
        userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi'
      );
      
      // Notify parent of the updated submission to keep app state synchronized
      if (onUpdateSubmission) {
        onUpdateSubmission(updatedSubmission);
      }

      // Trigger success state
      setSavePagesSuccess(true);
      setDeletedPageIds([]); // Reset local state
      setTimeout(() => setSavePagesSuccess(false), 3000);
    } catch (err: any) {
      console.error("Failed to save deleted pages:", err);
      alert("Gagal menyimpan susunan halaman: " + (err.message || String(err)));
    } finally {
      setIsSavingPages(false);
    }
  };

  const isAttachmentCategoryVisible = (fileObj: any): boolean => {
    if (!fileObj) return false;
    if (activeTab === 'pengeluaran') return fileObj.isBuktiPembayaran === true;
    if (activeTab === 'lampiran') return !fileObj.isBuktiPembayaran;
    if (fileObj.isBuktiPembayaran) return includeBuktiBayarInAll;
    if (fileObj.docType === 'petty_cash_report') return includePettyCashFileInAll;
    return includeInvoiceDocsInAll;
  };

  const visiblePages = renderedPages.filter(page => {
    const savedDeletedIds = submission.deletedPageIds || [];
    if (savedDeletedIds.includes(page.id) || deletedPageIds.includes(page.id)) {
      return false;
    }
    const fileObj = attachmentFiles[page.fileIndex];
    return isAttachmentCategoryVisible(fileObj);
  });

  const isSalarySubmission = (submission.jenisPengajuan || '').toLowerCase().includes('gaji') || !!submission.salaryDetails;
  const includeSalaryInBoth = isSalarySubmission && includeSalarySlipInAll;
  const includeAccurateInBoth = Boolean(accurateMappingData) && includeAccurateMappingInAll;
  const includeSppdInBoth = Boolean(effectiveSppdRecord) && includeSppdInAll;
  const includeCicilanInBoth = isCicilan && includeCicilanInAll;

  const currentPrintConfig: Required<Omit<SubmissionPrintConfig, 'updatedAt'>> = {
    defaultTab: activeTab,
    includeF1: includeF1InAll,
    includeF2: showF2,
    layoutMode: printLayoutMode,
    includeBuktiBayar: includeBuktiBayarInAll,
    includeInvoiceDocs: includeInvoiceDocsInAll,
    includePettyCashFile: includePettyCashFileInAll,
    includeAccurateMapping: includeAccurateMappingInAll,
    includeSalarySlip: includeSalarySlipInAll,
    includeSppd: includeSppdInAll,
    includeCicilan: includeCicilanInAll,
  };

  const savedEffectiveConfig = resolveEffectivePrintConfig(submission, {
    isSharedView,
    urlOverride: sharedPrintConfigOverride,
  });
  const hasUnsavedPrintConfigChanges = !isSharedView && !isPrintConfigEqual(currentPrintConfig, savedEffectiveConfig);
  const currentPrintSummaryLabels = summarizePrintConfigLabels(currentPrintConfig, {
    hasPettyCash: isPettyCash,
    hasAccurateMapping: Boolean(accurateMappingData),
    isSalary: isSalarySubmission,
    hasSppd: Boolean(effectiveSppdRecord),
    isCicilan,
  });

  const handleSavePrintConfigToTransaction = async () => {
    setIsSavingPrintConfig(true);
    try {
      const nextCfg: SubmissionPrintConfig = {
        ...currentPrintConfig,
        updatedAt: new Date().toISOString(),
      };
      const updatedSub: Submission = {
        ...submission,
        showF2: nextCfg.includeF2,
        printConfig: nextCfg,
        updatedAt: new Date().toISOString(),
      };
      if (onUpdateSubmission) {
        onUpdateSubmission(updatedSub);
      }
      await Promise.allSettled([
        saveSubmissionToFirestore(
          updatedSub,
          activeCompanyId,
          submission.companyName || userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi'
        ),
        fetch('/api/sync-submissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ submission: updatedSub }),
        }),
      ]);
      setPrintConfigNotice({ type: 'tx', text: 'Tersimpan ke transaksi & link!' });
      setTimeout(() => setPrintConfigNotice(null), 3500);
    } catch (err: any) {
      alert('Gagal menyimpan pengaturan cetak: ' + (err?.message || String(err)));
    } finally {
      setIsSavingPrintConfig(false);
    }
  };

  const handleSaveGlobalPrintDefault = () => {
    saveGlobalPrintConfig(currentPrintConfig);
    setPrintConfigNotice({ type: 'global', text: 'Disimpan sebagai default global!' });
    setTimeout(() => setPrintConfigNotice(null), 3500);
  };

  const handleResetSubmissionPrintConfig = async () => {
    const globalCfg = loadGlobalPrintConfig();
    const nextResolved = resolveEffectivePrintConfig(
      { ...submission, printConfig: undefined },
      { isSharedView: false }
    );
    setIncludeF1InAll(nextResolved.includeF1);
    setShowF2(nextResolved.includeF2);
    setPrintLayoutMode(nextResolved.layoutMode);
    setIncludeBuktiBayarInAll(nextResolved.includeBuktiBayar);
    setIncludeInvoiceDocsInAll(nextResolved.includeInvoiceDocs);
    setIncludePettyCashFileInAll(nextResolved.includePettyCashFile);
    setIncludeSalarySlipInAll(nextResolved.includeSalarySlip);
    setIncludeAccurateMappingInAll(nextResolved.includeAccurateMapping);
    setIncludeSppdInAll(nextResolved.includeSppd);
    setIncludeCicilanInAll(nextResolved.includeCicilan);
    setActiveTab(nextResolved.defaultTab);

    if (submission.printConfig) {
      const cleanedSub: Submission = {
        ...submission,
        printConfig: undefined,
        updatedAt: new Date().toISOString(),
      };
      if (onUpdateSubmission) onUpdateSubmission(cleanedSub);
      Promise.allSettled([
        saveSubmissionToFirestore(
          cleanedSub,
          activeCompanyId,
          submission.companyName || userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi'
        ),
        fetch('/api/sync-submissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ submission: cleanedSub }),
        }),
      ]).catch(() => {});
    }
    setPrintConfigNotice({
      type: 'reset',
      text: globalCfg ? 'Kembali ke default global.' : 'Kembali ke standar aplikasi.',
    });
    setTimeout(() => setPrintConfigNotice(null), 3000);
  };

  const showF1InCurrentView = activeTab === 'pengajuan' || (activeTab === 'both' && includeF1InAll);
  const showF2InCurrentView = showF2 && (activeTab === 'pengajuan' || activeTab === 'both');
  const accuratePagesCount = accurateMappingData ? accurateMappingData.estimatedPages : 0;
  const salarySlipPagesCount = isSalarySubmission ? 1 : 0;
  const sppdPagesCount = effectiveSppdRecord ? 2 : 0;
  const cicilanPagesCount = isCicilan ? 1 : 0;
  const basePagesCount =
    printLayoutMode === 'eco_1page'
      ? (showF1InCurrentView || showF2InCurrentView ? 1 : 0)
      : (showF1InCurrentView ? 1 : 0) + (showF2InCurrentView ? 1 : 0);
  const totalPagesCount = activeTab === 'pengajuan'
    ? (printLayoutMode === 'eco_1page' ? 1 : 1 + (showF2 ? 1 : 0))
    : activeTab === 'slip_gaji'
    ? salarySlipPagesCount
    : activeTab === 'sppd_sheet'
    ? sppdPagesCount
    : activeTab === 'lembar_cicilan'
    ? cicilanPagesCount
    : activeTab === 'accurate_mapping'
    ? accuratePagesCount
    : (activeTab === 'pengeluaran' || activeTab === 'lampiran' 
        ? visiblePages.length 
        : basePagesCount + (includeCicilanInBoth ? cicilanPagesCount : 0) + (includeSalaryInBoth ? salarySlipPagesCount : 0) + (includeSppdInBoth ? sppdPagesCount : 0) + (includeAccurateInBoth ? accuratePagesCount : 0) + visiblePages.length);

  const hasMoreAfterF1 = (activeTab === 'both' && (showF2 || includeCicilanInBoth || includeSalaryInBoth || includeSppdInBoth || includeAccurateInBoth || visiblePages.length > 0)) || (activeTab === 'pengajuan' && showF2);
  const hasMoreAfterF2 = (activeTab === 'both' && (includeCicilanInBoth || includeSalaryInBoth || includeSppdInBoth || includeAccurateInBoth || visiblePages.length > 0));
  const hasMoreAfterCicilan = (activeTab === 'both' && (includeSalaryInBoth || includeSppdInBoth || includeAccurateInBoth || visiblePages.length > 0));
  const hasMoreAfterSalarySlip = (activeTab === 'both' && (includeSppdInBoth || includeAccurateInBoth || visiblePages.length > 0));
  const hasMoreAfterSppd = (activeTab === 'both' && (includeAccurateInBoth || visiblePages.length > 0));
  const hasMoreAfterAccurate = (activeTab === 'both' && visiblePages.length > 0);

  return (
    <div className="space-y-6">
      {/* Tab Controls / Print Actions */}
      {!isSharedView && (
        <div className="bg-white rounded-2xl border border-stone-250 shadow-xs p-5 space-y-4 print:hidden">
        {/* Row 1: Title block & Action buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-stone-100">
          <div className="flex items-center gap-3 text-left">
            <button
              onClick={onBack}
              id="btn-print-back"
              className="p-2 hover:bg-stone-100 text-stone-500 hover:text-stone-900 rounded-xl transition cursor-pointer"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="space-y-0.5">
              <h3 className="font-display font-black text-stone-900 text-lg leading-tight">Preview & Cetak Dokumen</h3>
              <p className="text-xs text-stone-500">Sesuaikan format cetak berkas dan bagikan tautan transaksi terpadu Anda.</p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full sm:w-auto">
            {effectiveSppdRecord && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('sppd_sheet');
                  setTimeout(() => window.print(), 250);
                }}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-600 text-stone-950 font-extrabold px-4 py-2.5 rounded-xl transition cursor-pointer shadow-3xs text-sm shrink-0"
                title="Cetak Khusus Dokumen SPPD & Lembar Visum"
              >
                <FileText size={16} />
                <span>Cetak SPPD</span>
              </button>
            )}
            {isSppdSubmission && onOpenSppdEditor && (
              <button
                type="button"
                onClick={onOpenSppdEditor}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-bold px-4 py-2.5 rounded-xl transition cursor-pointer shadow-3xs text-sm shrink-0"
                title="Edit Form SPPD & Lembar Perjalanan Dinas"
              >
                <Edit2 size={16} />
                <span>Edit Form SPPD</span>
              </button>
            )}
            {/* Menu Petakan LPJ Transaksi Ini (Khusus Transaksi Petty Cash) */}
            {isPettyCash && onNavigateToPettyCashMapping && (
              <button
                type="button"
                onClick={() => onNavigateToPettyCashMapping(submission)}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-emerald-700 hover:bg-emerald-800 text-white font-black px-4 sm:px-5 py-2.5 rounded-xl transition cursor-pointer shadow-3xs text-sm shrink-0 border border-emerald-800"
                title="Petakan LPJ dari transaksi ini ke Pemetaan Akun (Accurate)"
              >
                <FileSpreadsheet size={16} className="text-emerald-200" />
                <span>Petakan LPJ Transaksi Ini</span>
              </button>
            )}
            {onEdit && (
              <button
                onClick={onEdit}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-300 font-bold px-5 py-2.5 rounded-xl transition cursor-pointer shadow-3xs text-sm shrink-0"
              >
                <Edit2 size={16} />
                <span>Edit Transaksi</span>
              </button>
            )}
            <button
              onClick={() => setIsShareModalOpen(true)}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-amber-600 hover:bg-amber-700 text-white font-bold px-5 py-2.5 rounded-xl transition cursor-pointer shadow-3xs text-sm shrink-0"
            >
              <Share2 size={16} />
              <span>Bagikan Transaksi</span>
            </button>
            
            <button
              onClick={handlePrint}
              id="btn-print-document"
              className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-stone-900 hover:bg-stone-850 text-white font-bold px-5 py-2.5 rounded-xl transition cursor-pointer shadow-3xs text-sm shrink-0"
            >
              <Printer size={16} />
              <span>Cetak PDF / A4</span>
            </button>
          </div>
        </div>

        {/* Row 2: Tab Selection & Layout Mode Selector & Status Lampiran */}
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          {/* Toolbar Pilihan Dokumen & Menu Pengaturan Bertingkat */}
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2.5 bg-stone-100/90 border border-stone-200/90 p-2 sm:p-2.5 rounded-2xl shadow-3xs">
              {/* Sisi Kiri: Pilihan Dokumen yang Dicetak (Dropdown Tab) */}
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-stone-500 uppercase tracking-wider font-mono pl-1 hidden sm:inline">
                  Dokumen:
                </span>

                <div className="relative" ref={tabDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setIsTabDropdownOpen((prev) => !prev)}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition border cursor-pointer select-none ${
                      isTabDropdownOpen
                        ? 'bg-stone-900 text-white border-stone-900 shadow-sm'
                        : 'bg-white hover:bg-stone-50 text-stone-850 border-stone-250 shadow-3xs'
                    }`}
                    title="Pilih lembar atau bagian dokumen yang ingin dicetak"
                  >
                    {activeTab === 'both' && <Layers size={14} className={isTabDropdownOpen ? 'text-white' : 'text-amber-600'} />}
                    {activeTab === 'pengajuan' && <FileText size={14} className={isTabDropdownOpen ? 'text-white' : 'text-amber-600'} />}
                    {activeTab === 'pengeluaran' && <CheckCircle size={14} className={isTabDropdownOpen ? 'text-white' : 'text-emerald-600'} />}
                    {activeTab === 'lembar_cicilan' && <Receipt size={14} className={isTabDropdownOpen ? 'text-white' : 'text-amber-600'} />}
                    {activeTab === 'sppd_sheet' && <FileText size={14} className={isTabDropdownOpen ? 'text-white' : 'text-amber-600'} />}
                    {activeTab === 'slip_gaji' && <Coins size={14} className={isTabDropdownOpen ? 'text-white' : 'text-amber-600'} />}
                    {activeTab === 'accurate_mapping' && <FileSpreadsheet size={14} className={isTabDropdownOpen ? 'text-white' : 'text-emerald-600'} />}
                    {activeTab === 'lampiran' && <Cloud size={14} className={isTabDropdownOpen ? 'text-white' : 'text-amber-600'} />}

                    <span className="font-semibold">
                      {activeTab === 'both' && (attachmentFiles.length > 0 ? `Cetak Semua (${isLoadingPages ? '...' : totalPagesCount} Hal)` : `Cetak Semua (${totalPagesCount} Hal)`)}
                      {activeTab === 'pengajuan' && 'Hanya Pengajuan ( F1 & F2 )'}
                      {activeTab === 'pengeluaran' && 'Hanya Bukti Bayar'}
                      {activeTab === 'lembar_cicilan' && 'Lembar Cicilan'}
                      {activeTab === 'sppd_sheet' && 'Form SPPD & Visum'}
                      {activeTab === 'slip_gaji' && 'Slip Gaji Karyawan'}
                      {activeTab === 'accurate_mapping' && 'Pemetaan Accurate (Opsi 2)'}
                      {activeTab === 'lampiran' && 'Hanya Lampiran'}
                    </span>
                    <ChevronDown size={14} className={`transition-transform duration-200 ${isTabDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {/* Menu Pilihan Tab Dokumen */}
                  {isTabDropdownOpen && (
                    <div className="absolute left-0 top-full mt-1.5 w-80 max-w-[calc(100vw-2rem)] max-h-[78vh] overflow-y-auto bg-white rounded-2xl shadow-xl border border-stone-200 p-2 z-50 animate-in fade-in zoom-in-95 duration-100 text-left">
                      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-stone-100 mb-1">
                        <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider">
                          Pilihan Lembar / Dokumen Cetak
                        </span>
                        {submission.printConfig && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                            Tersimpan
                          </span>
                        )}
                      </div>
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('both');
                            setIsTabDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-left transition cursor-pointer ${
                            activeTab === 'both' ? 'bg-amber-50 text-amber-900 font-bold border border-amber-200' : 'text-stone-700 hover:bg-stone-50 font-medium'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <Layers size={14} className="text-amber-600 shrink-0" />
                            <div>
                              <div className="leading-tight">Cetak Semua</div>
                              <div className="text-[10px] text-stone-400 font-normal">Seluruh voucher & lampiran berkas</div>
                            </div>
                          </div>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-stone-100 text-stone-600 shrink-0">
                            {isLoadingPages ? '...' : totalPagesCount} Hal
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('pengajuan');
                            setIsTabDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-left transition cursor-pointer ${
                            activeTab === 'pengajuan' ? 'bg-amber-50 text-amber-900 font-bold border border-amber-200' : 'text-stone-700 hover:bg-stone-50 font-medium'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <FileText size={14} className="text-amber-600 shrink-0" />
                            <div>
                              <div className="leading-tight">Hanya Pengajuan ( F1 & F2 )</div>
                              <div className="text-[10px] text-stone-400 font-normal">Formulir pengajuan dana & kas</div>
                            </div>
                          </div>
                          {activeTab === 'pengajuan' && <Check size={14} className="text-amber-600" />}
                        </button>

                        {isCicilan && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('lembar_cicilan');
                              setIsTabDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-left transition cursor-pointer ${
                              activeTab === 'lembar_cicilan' ? 'bg-amber-50 text-amber-900 font-bold border border-amber-200' : 'text-stone-700 hover:bg-stone-50 font-medium'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <Receipt size={14} className="text-amber-600 shrink-0" />
                              <div>
                                <div className="leading-tight">Lembar Cicilan</div>
                                <div className="text-[10px] text-stone-400 font-normal">Rincian pembayaran bertahap</div>
                              </div>
                            </div>
                            {activeTab === 'lembar_cicilan' && <Check size={14} className="text-amber-600" />}
                          </button>
                        )}

                        {effectiveSppdRecord && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('sppd_sheet');
                              setIsTabDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-left transition cursor-pointer ${
                              activeTab === 'sppd_sheet' ? 'bg-amber-50 text-amber-900 font-bold border border-amber-200' : 'text-stone-700 hover:bg-stone-50 font-medium'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <FileText size={14} className="text-amber-600 shrink-0" />
                              <div>
                                <div className="leading-tight">Form SPPD &amp; Visum</div>
                                <div className="text-[10px] text-stone-400 font-normal">Surat tugas &amp; lembar visum dinas</div>
                              </div>
                            </div>
                            {activeTab === 'sppd_sheet' && <Check size={14} className="text-amber-600" />}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('pengeluaran');
                            setIsTabDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-left transition cursor-pointer ${
                            activeTab === 'pengeluaran' ? 'bg-amber-50 text-amber-900 font-bold border border-amber-200' : 'text-stone-700 hover:bg-stone-50 font-medium'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <CheckCircle size={14} className="text-emerald-600 shrink-0" />
                            <div>
                              <div className="leading-tight">Hanya Bukti Bayar</div>
                              <div className="text-[10px] text-stone-400 font-normal">Lembar bukti pengeluaran kas saja</div>
                            </div>
                          </div>
                          {activeTab === 'pengeluaran' && <Check size={14} className="text-amber-600" />}
                        </button>

                        {isSalarySubmission && (
                          <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-1.5 space-y-1">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('slip_gaji');
                                setIsTabDropdownOpen(false);
                              }}
                              className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs text-left transition cursor-pointer ${
                                activeTab === 'slip_gaji' ? 'bg-amber-100 text-amber-950 font-bold border border-amber-300' : 'text-stone-800 hover:bg-white font-semibold'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <Coins size={14} className="text-amber-600 shrink-0" />
                                <div>
                                  <div className="leading-tight">Hanya Slip Gaji Karyawan</div>
                                  <div className="text-[10px] text-stone-500 font-normal">Cetak rincian slip gaji saja</div>
                                </div>
                              </div>
                              {activeTab === 'slip_gaji' && <Check size={14} className="text-amber-700 shrink-0" />}
                            </button>

                            <label
                              className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[11px] text-amber-950 hover:bg-white/80 transition cursor-pointer select-none"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={includeSalarySlipInAll}
                                  onChange={(e) => {
                                    setIncludeSalarySlipInAll(e.target.checked);
                                    if (activeTab !== 'both') {
                                      setActiveTab('both');
                                    }
                                  }}
                                  className="w-3.5 h-3.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500 cursor-pointer accent-amber-600"
                                />
                                <span className="font-semibold leading-tight">Ikutkan Slip Gaji di Cetak Semua</span>
                              </div>
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                                includeSalarySlipInAll ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200/80 text-stone-600'
                              }`}>
                                {includeSalarySlipInAll ? 'Aktif' : 'Nonaktif'}
                              </span>
                            </label>
                          </div>
                        )}

                        {accurateMappingData && (
                          <div className="rounded-xl border border-emerald-200/90 bg-emerald-50/60 p-1.5 space-y-1">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('accurate_mapping');
                                setIsTabDropdownOpen(false);
                              }}
                              className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs text-left transition cursor-pointer ${
                                activeTab === 'accurate_mapping' ? 'bg-emerald-700 text-white font-bold' : 'text-emerald-950 hover:bg-white font-semibold'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <FileSpreadsheet size={14} className={activeTab === 'accurate_mapping' ? 'text-white shrink-0' : 'text-emerald-700 shrink-0'} />
                                <div className="min-w-0">
                                  <div className="leading-tight truncate">Pemetaan Akun Accurate</div>
                                  <div className={`text-[10px] font-normal truncate ${activeTab === 'accurate_mapping' ? 'text-emerald-100' : 'text-emerald-700'}`}>
                                    PDF Opsi 2 &bull; Per Kategori ({accurateMappingData.groupCount} Akun)
                                  </div>
                                </div>
                              </div>
                              {activeTab === 'accurate_mapping' ? (
                                <Check size={14} className="text-white shrink-0" />
                              ) : (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white border border-emerald-200 text-emerald-800 shrink-0">
                                  Opsi 2
                                </span>
                              )}
                            </button>

                            <label
                              className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-[11px] text-emerald-950 hover:bg-white/80 transition cursor-pointer select-none"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={includeAccurateMappingInAll}
                                  onChange={(e) => {
                                    setIncludeAccurateMappingInAll(e.target.checked);
                                    if (activeTab !== 'both') setActiveTab('both');
                                  }}
                                  className="w-3.5 h-3.5 rounded border-emerald-400 text-emerald-700 focus:ring-emerald-500 cursor-pointer accent-emerald-700"
                                />
                                <span className="font-semibold leading-tight">Ikutkan di Cetak Semua</span>
                              </div>
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                                includeAccurateMappingInAll ? 'bg-emerald-200 text-emerald-900' : 'bg-stone-200/80 text-stone-600'
                              }`}>
                                {includeAccurateMappingInAll ? 'Aktif' : 'Nonaktif'}
                              </span>
                            </label>
                          </div>
                        )}

                        {attachmentFiles.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('lampiran');
                              setIsTabDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs text-left transition cursor-pointer ${
                              activeTab === 'lampiran' ? 'bg-amber-50 text-amber-900 font-bold border border-amber-200' : 'text-stone-700 hover:bg-stone-50 font-medium'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <Cloud size={14} className="text-amber-600 shrink-0" />
                              <div>
                                <div className="leading-tight">Hanya Lampiran</div>
                                <div className="text-[10px] text-stone-400 font-normal">Berkas fisik &amp; bukti transaksi</div>
                              </div>
                            </div>
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-stone-100 text-stone-600 shrink-0">
                              {attachmentFiles.length} Berkas
                            </span>
                          </button>
                        )}
                      </div>

                      {/* PENGATURAN DEFAULT CETAK (Berlaku untuk Cetak & Link yang Dibagikan) */}
                      <div className="mt-2 pt-2 border-t border-stone-200/80">
                        <div className="flex items-center justify-between px-2 mb-1.5">
                          <div className="flex items-center gap-1.5">
                            <Settings size={12} className="text-stone-500" />
                            <span className="text-[10px] font-bold text-stone-600 uppercase tracking-wider">
                              Pengaturan Default Cetak
                            </span>
                          </div>
                          {submission.printConfig && (
                            <button
                              type="button"
                              onClick={handleResetSubmissionPrintConfig}
                              className="text-[10px] font-semibold text-stone-400 hover:text-rose-600 transition cursor-pointer"
                              title="Hapus pengaturan khusus transaksi ini dan kembali ke default global"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                        <p className="text-[10px] text-stone-500 px-2 mb-2 leading-snug">
                          Pilih halaman yang ikut dicetak pada <b>Cetak Semua</b> &amp; <b>link yang dibagikan</b>:
                        </p>

                        <div className="space-y-1 bg-stone-50/90 border border-stone-200/80 rounded-xl p-1.5">
                          {[
                            {
                              key: 'f1',
                              label: 'Formulir F1 (Bukti Kas/Bank)',
                              checked: includeF1InAll,
                              toggle: (v: boolean) => {
                                setIncludeF1InAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: true,
                            },
                            {
                              key: 'f2',
                              label: 'Formulir F2 (Pengajuan Dana)',
                              checked: showF2,
                              toggle: (v: boolean) => {
                                setShowF2(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: true,
                            },
                            {
                              key: 'bb',
                              label: 'Bukti Pembayaran / Transfer',
                              checked: includeBuktiBayarInAll,
                              toggle: (v: boolean) => {
                                setIncludeBuktiBayarInAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: true,
                            },
                            {
                              key: 'inv',
                              label: 'Invoice / Dokumen B1',
                              checked: includeInvoiceDocsInAll,
                              toggle: (v: boolean) => {
                                setIncludeInvoiceDocsInAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: true,
                            },
                            {
                              key: 'lpj',
                              label: 'Berkas LPJ Petty Cash',
                              checked: includePettyCashFileInAll,
                              toggle: (v: boolean) => {
                                setIncludePettyCashFileInAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: isPettyCash || Boolean(pettyCashReportFile),
                            },
                            {
                              key: 'am',
                              label: 'Pemetaan Accurate (Opsi 2)',
                              checked: includeAccurateMappingInAll,
                              toggle: (v: boolean) => {
                                setIncludeAccurateMappingInAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: Boolean(accurateMappingData),
                            },
                            {
                              key: 'sg',
                              label: 'Slip Gaji Karyawan',
                              checked: includeSalarySlipInAll,
                              toggle: (v: boolean) => {
                                setIncludeSalarySlipInAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: isSalarySubmission,
                            },
                            {
                              key: 'sp',
                              label: 'SPPD & Lembar Visum',
                              checked: includeSppdInAll,
                              toggle: (v: boolean) => {
                                setIncludeSppdInAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: Boolean(effectiveSppdRecord),
                            },
                            {
                              key: 'cc',
                              label: 'Lembar Rincian Cicilan',
                              checked: includeCicilanInAll,
                              toggle: (v: boolean) => {
                                setIncludeCicilanInAll(v);
                                if (activeTab !== 'both') setActiveTab('both');
                              },
                              show: isCicilan,
                            },
                          ]
                            .filter((item) => item.show)
                            .map((item) => (
                              <label
                                key={item.key}
                                className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-white transition cursor-pointer select-none"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={item.checked}
                                    onChange={(e) => item.toggle(e.target.checked)}
                                    className="w-3.5 h-3.5 rounded border-stone-300 accent-emerald-700 cursor-pointer shrink-0"
                                  />
                                  <span className="text-[11px] font-semibold text-stone-800 truncate">
                                    {item.label}
                                  </span>
                                </span>
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                                    item.checked
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-stone-200 text-stone-500'
                                  }`}
                                >
                                  {item.checked ? 'Ikut' : 'Lewati'}
                                </span>
                              </label>
                            ))}
                        </div>

                        {printConfigNotice && (
                          <div className="mt-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800 flex items-center gap-1.5">
                            <Check size={12} className="shrink-0" />
                            <span>{printConfigNotice.text}</span>
                          </div>
                        )}

                        {hasUnsavedPrintConfigChanges && !printConfigNotice && (
                          <div className="mt-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800">
                            Ada perubahan belum disimpan ke link transaksi.
                          </div>
                        )}

                        <div className="mt-2 flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isSavingPrintConfig}
                            onClick={handleSavePrintConfigToTransaction}
                            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-[11px] font-bold transition cursor-pointer shadow-3xs"
                            title="Simpan ke transaksi ini & sinkronkan otomatis dengan link yang dibagikan"
                          >
                            {isSavingPrintConfig ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Save size={12} />
                            )}
                            <span>Simpan ke Link</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveGlobalPrintDefault}
                            className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 border border-stone-250 text-stone-800 text-[11px] font-bold transition cursor-pointer"
                            title="Jadikan default untuk semua transaksi lain yang belum diatur khusus"
                          >
                            <Globe size={12} />
                            <span>Default Global</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Sisi Kanan: Menu Dropdown Bertingkat & Tombol Pintas TTD */}
              {(activeTab === 'both' || activeTab === 'pengajuan') && (
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  {/* Tombol Dropdown Bertingkat: Pengaturan & Format Cetak */}
                  <div className="relative" ref={settingsMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        setIsSettingsMenuOpen((prev) => !prev);
                        setActiveTieredSubmenu(null);
                      }}
                      className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition border cursor-pointer select-none ${
                        isSettingsMenuOpen
                          ? 'bg-amber-600 text-white border-amber-700 shadow-sm'
                          : 'bg-white hover:bg-stone-50 text-stone-850 border-stone-250 shadow-3xs'
                      }`}
                      title="Menu bertingkat untuk mengatur tata letak, formulir F2, tanda tangan, dan verifikator"
                    >
                      <SlidersHorizontal size={14} className={isSettingsMenuOpen ? 'text-white' : 'text-amber-600'} />
                      <span>Pengaturan &amp; Format Cetak</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold hidden sm:inline-block ${
                        isSettingsMenuOpen ? 'bg-amber-700 text-white' : 'bg-stone-100 text-stone-600'
                      }`}>
                        {showF2 ? 'F2: Aktif' : 'F2: Non-Aktif'} • {printLayoutMode === 'standard' ? 'Standard' : printLayoutMode === 'compact_70' ? 'Separuh' : 'Eco'}
                      </span>
                      <ChevronDown size={14} className={`transition-transform duration-200 ${isSettingsMenuOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {/* Dropdown Panel Utama (Tier 1) */}
                    {isSettingsMenuOpen && (
                      <div className="absolute right-0 top-full mt-1.5 w-72 sm:w-80 bg-white rounded-2xl shadow-xl border border-stone-200 p-2 z-50 animate-in fade-in zoom-in-95 duration-100 text-left">
                        <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-stone-100 mb-1">
                          <span className="text-[10px] font-bold text-stone-400 uppercase tracking-wider">
                            Pengaturan &amp; Format Dokumen
                          </span>
                          <span className="text-[10px] text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded font-bold">
                            Menu Bertingkat
                          </span>
                        </div>

                        <div className="space-y-1">
                          {/* Tier 1 Item 1: Formulir F2 */}
                          <div
                            className="relative"
                            onMouseEnter={() => setActiveTieredSubmenu('f2')}
                          >
                            <button
                              type="button"
                              onClick={() => setActiveTieredSubmenu(activeTieredSubmenu === 'f2' ? null : 'f2')}
                              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                                activeTieredSubmenu === 'f2'
                                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                  : 'text-stone-700 hover:bg-stone-50'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <FileText size={14} className="text-amber-600 shrink-0" />
                                <span>Formulir F2</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                  showF2 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                                }`}>
                                  {showF2 ? 'Aktif' : 'Non-Aktif'}
                                </span>
                                <ChevronRight size={13} className="text-stone-400" />
                              </div>
                            </button>

                            {/* Tier 2 Submenu: Formulir F2 */}
                            {activeTieredSubmenu === 'f2' && (
                              <div className="sm:absolute sm:right-full sm:top-0 sm:mr-1.5 w-full sm:w-64 bg-white rounded-xl shadow-xl border border-stone-200 p-2 z-55 mt-1 sm:mt-0 animate-in fade-in duration-100">
                                <div className="text-[10px] font-bold text-stone-400 uppercase tracking-wider px-2 py-1 mb-1 border-b border-stone-100">
                                  Opsi Formulir F2
                                </div>
                                <div className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowF2(true);
                                      localStorage.setItem('nmsa_voucher_show_f2', 'true');
                                    }}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      showF2 ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold flex items-center gap-1.5">
                                        <CheckCircle size={12} />
                                        <span>Aktifkan F2</span>
                                      </div>
                                      <div className={`text-[10px] ${showF2 ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        2 Lembar: Pengeluaran + Pengajuan
                                      </div>
                                    </div>
                                    {showF2 && <Check size={14} className="shrink-0" />}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowF2(false);
                                      localStorage.setItem('nmsa_voucher_show_f2', 'false');
                                    }}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      !showF2 ? 'bg-stone-850 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold flex items-center gap-1.5">
                                        <span>🚫 Non-Aktif F2</span>
                                      </div>
                                      <div className={`text-[10px] ${!showF2 ? 'text-stone-300' : 'text-stone-400'} font-normal`}>
                                        Hanya 1 Lembar Bukti F1
                                      </div>
                                    </div>
                                    {!showF2 && <Check size={14} className="shrink-0" />}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Tier 1 Item 2: Tata Letak / Layout Mode */}
                          <div
                            className="relative"
                            onMouseEnter={() => setActiveTieredSubmenu('layout')}
                          >
                            <button
                              type="button"
                              onClick={() => setActiveTieredSubmenu(activeTieredSubmenu === 'layout' ? null : 'layout')}
                              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                                activeTieredSubmenu === 'layout'
                                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                  : 'text-stone-700 hover:bg-stone-50'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <Layout size={14} className="text-amber-600 shrink-0" />
                                <span>Tata Letak (Layout)</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-stone-100 text-stone-600">
                                  {printLayoutMode === 'standard' ? 'Standard' : printLayoutMode === 'compact_70' ? 'Separuh' : 'Eco'}
                                </span>
                                <ChevronRight size={13} className="text-stone-400" />
                              </div>
                            </button>

                            {/* Tier 2 Submenu: Layout Mode */}
                            {activeTieredSubmenu === 'layout' && (
                              <div className="sm:absolute sm:right-full sm:top-0 sm:mr-1.5 w-full sm:w-64 bg-white rounded-xl shadow-xl border border-stone-200 p-2 z-55 mt-1 sm:mt-0 animate-in fade-in duration-100">
                                <div className="text-[10px] font-bold text-stone-400 uppercase tracking-wider px-2 py-1 mb-1 border-b border-stone-100">
                                  Pilihan Tata Letak
                                </div>
                                <div className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => setPrintLayoutMode('standard')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      printLayoutMode === 'standard' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">Standard (100%)</div>
                                      <div className={`text-[10px] ${printLayoutMode === 'standard' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Format dokumen lebar penuh
                                      </div>
                                    </div>
                                    {printLayoutMode === 'standard' && <Check size={14} className="shrink-0" />}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => setPrintLayoutMode('compact_70')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      printLayoutMode === 'compact_70' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">Separuh Atas</div>
                                      <div className={`text-[10px] ${printLayoutMode === 'compact_70' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        50% Ruang atas dokumen
                                      </div>
                                    </div>
                                    {printLayoutMode === 'compact_70' && <Check size={14} className="shrink-0" />}
                                  </button>

                                  {showF2 && (
                                    <button
                                      type="button"
                                      onClick={() => setPrintLayoutMode('eco_1page')}
                                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                        printLayoutMode === 'eco_1page' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                      }`}
                                    >
                                      <div>
                                        <div className="font-bold">🌱 Eco (F1+F2 1 Lembar)</div>
                                        <div className={`text-[10px] ${printLayoutMode === 'eco_1page' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                          F1 &amp; F2 pas dalam 1 lembar A4
                                        </div>
                                      </div>
                                      {printLayoutMode === 'eco_1page' && <Check size={14} className="shrink-0" />}
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Tier 1 Item 3: Format Tanda Tangan */}
                          <div
                            className="relative"
                            onMouseEnter={() => setActiveTieredSubmenu('ttd')}
                          >
                            <button
                              type="button"
                              onClick={() => setActiveTieredSubmenu(activeTieredSubmenu === 'ttd' ? null : 'ttd')}
                              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                                activeTieredSubmenu === 'ttd'
                                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                  : 'text-stone-700 hover:bg-stone-50'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <CheckCircle size={14} className="text-amber-600 shrink-0" />
                                <span>Format Tanda Tangan</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-stone-100 text-stone-600">
                                  {signatureTableStyle === 'table' ? 'Tabel Kotak' : 'Garis'}
                                </span>
                                <ChevronRight size={13} className="text-stone-400" />
                              </div>
                            </button>

                            {/* Tier 2 Submenu: Format TTD */}
                            {activeTieredSubmenu === 'ttd' && (
                              <div className="sm:absolute sm:right-full sm:top-0 sm:mr-1.5 w-full sm:w-64 bg-white rounded-xl shadow-xl border border-stone-200 p-2 z-55 mt-1 sm:mt-0 animate-in fade-in duration-100">
                                <div className="text-[10px] font-bold text-stone-400 uppercase tracking-wider px-2 py-1 mb-1 border-b border-stone-100">
                                  Gaya Tanda Tangan
                                </div>
                                <div className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => handleChangeSignatureStyle('table')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      signatureTableStyle === 'table' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">▦ Tabel Kotak</div>
                                      <div className={`text-[10px] ${signatureTableStyle === 'table' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Format kotak berbingkai lengkap
                                      </div>
                                    </div>
                                    {signatureTableStyle === 'table' && <Check size={14} className="shrink-0" />}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleChangeSignatureStyle('line')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      signatureTableStyle === 'line' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">━ Garis Terbuka</div>
                                      <div className={`text-[10px] ${signatureTableStyle === 'line' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Format garis bawah terbuka minimalis
                                      </div>
                                    </div>
                                    {signatureTableStyle === 'line' && <Check size={14} className="shrink-0" />}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Tier 1 Item 4: Diverifikasi (F1) */}
                          <div
                            className="relative"
                            onMouseEnter={() => setActiveTieredSubmenu('f1_signer')}
                          >
                            <button
                              type="button"
                              onClick={() => setActiveTieredSubmenu(activeTieredSubmenu === 'f1_signer' ? null : 'f1_signer')}
                              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                                activeTieredSubmenu === 'f1_signer'
                                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                  : 'text-stone-700 hover:bg-stone-50'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <UserCheck size={14} className="text-amber-600 shrink-0" />
                                <span>Diverifikasi (F1)</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-stone-100 text-stone-600 max-w-[85px] truncate">
                                  {f1Verifier === 'nursyam' ? 'Nursyam' : 'Rifki'}
                                </span>
                                <ChevronRight size={13} className="text-stone-400" />
                              </div>
                            </button>

                            {/* Tier 2 Submenu: Diverifikasi F1 */}
                            {activeTieredSubmenu === 'f1_signer' && (
                              <div className="sm:absolute sm:right-full sm:top-0 sm:mr-1.5 w-full sm:w-64 bg-white rounded-xl shadow-xl border border-stone-200 p-2 z-55 mt-1 sm:mt-0 animate-in fade-in duration-100">
                                <div className="text-[10px] font-bold text-stone-400 uppercase tracking-wider px-2 py-1 mb-1 border-b border-stone-100">
                                  Pilihan Verifikator F1
                                </div>
                                <div className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => handleSelectF1Verifier('rifki')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      f1Verifier === 'rifki' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">Andi Muhammad Rifki</div>
                                      <div className={`text-[10px] ${f1Verifier === 'rifki' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Direktur
                                      </div>
                                    </div>
                                    {f1Verifier === 'rifki' && <Check size={14} className="shrink-0" />}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleSelectF1Verifier('nursyam')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      f1Verifier === 'nursyam' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">Andi Nursyam Halid</div>
                                      <div className={`text-[10px] ${f1Verifier === 'nursyam' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Direktur Utama
                                      </div>
                                    </div>
                                    {f1Verifier === 'nursyam' && <Check size={14} className="shrink-0" />}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Tier 1 Item 5: Disetujui (F2) */}
                          <div
                            className="relative"
                            onMouseEnter={() => {
                              if (showF2) setActiveTieredSubmenu('f2_signer');
                            }}
                          >
                            <button
                              type="button"
                              disabled={!showF2}
                              onClick={() => {
                                if (showF2) setActiveTieredSubmenu(activeTieredSubmenu === 'f2_signer' ? null : 'f2_signer');
                              }}
                              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                                !showF2
                                  ? 'opacity-40 cursor-not-allowed text-stone-400'
                                  : activeTieredSubmenu === 'f2_signer'
                                  ? 'bg-amber-50 text-amber-900 border border-amber-200'
                                  : 'text-stone-700 hover:bg-stone-50'
                              }`}
                              title={!showF2 ? 'Aktifkan Formulir F2 untuk mengatur persetujuan F2' : 'Pilih penanda tangan persetujuan F2'}
                            >
                              <div className="flex items-center gap-2">
                                <CheckCircle size={14} className="text-amber-600 shrink-0" />
                                <span>Disetujui (F2)</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-stone-100 text-stone-600 max-w-[85px] truncate">
                                  {!showF2 ? 'F2 Non-Aktif' : f2ApprovedBy === 'harijon' ? 'Harijon' : f2ApprovedBy === 'nursyam' ? 'Nursyam' : 'Tanpa Disetujui'}
                                </span>
                                <ChevronRight size={13} className="text-stone-400" />
                              </div>
                            </button>

                            {/* Tier 2 Submenu: Disetujui F2 */}
                            {showF2 && activeTieredSubmenu === 'f2_signer' && (
                              <div className="sm:absolute sm:right-full sm:top-0 sm:mr-1.5 w-full sm:w-64 bg-white rounded-xl shadow-xl border border-stone-200 p-2 z-55 mt-1 sm:mt-0 animate-in fade-in duration-100">
                                <div className="text-[10px] font-bold text-stone-400 uppercase tracking-wider px-2 py-1 mb-1 border-b border-stone-100">
                                  Pilihan Penyetuju F2
                                </div>
                                <div className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => handleChangeF2ApprovedBy('harijon')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      f2ApprovedBy === 'harijon' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">Harijon</div>
                                      <div className={`text-[10px] ${f2ApprovedBy === 'harijon' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Direktur Keuangan
                                      </div>
                                    </div>
                                    {f2ApprovedBy === 'harijon' && <Check size={14} className="shrink-0" />}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleChangeF2ApprovedBy('nursyam')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      f2ApprovedBy === 'nursyam' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">Andi Nursyam Halid</div>
                                      <div className={`text-[10px] ${f2ApprovedBy === 'nursyam' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Direktur Utama
                                      </div>
                                    </div>
                                    {f2ApprovedBy === 'nursyam' && <Check size={14} className="shrink-0" />}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleChangeF2ApprovedBy('none')}
                                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left transition cursor-pointer ${
                                      f2ApprovedBy === 'none' ? 'bg-amber-600 text-white font-bold shadow-3xs' : 'text-stone-700 hover:bg-stone-50'
                                    }`}
                                  >
                                    <div>
                                      <div className="font-bold">🚫 Tanpa Disetujui</div>
                                      <div className={`text-[10px] ${f2ApprovedBy === 'none' ? 'text-amber-100' : 'text-stone-400'} font-normal`}>
                                        Hanya 1 TTD: Dibuat Oleh saja
                                      </div>
                                    </div>
                                    {f2ApprovedBy === 'none' && <Check size={14} className="shrink-0" />}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Divider */}
                          <div className="border-t border-stone-150 my-1.5" />

                          {/* Item Aksi Langsung: Atur Penanda Tangan Lengkap */}
                          <button
                            type="button"
                            onClick={() => {
                              setIsSignerModalOpen(true);
                              setIsSettingsMenuOpen(false);
                              setActiveTieredSubmenu(null);
                            }}
                            className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-bold text-amber-900 bg-amber-50 hover:bg-amber-100/80 transition cursor-pointer border border-amber-200"
                          >
                            <div className="flex items-center gap-2">
                              <SlidersHorizontal size={14} className="text-amber-600 shrink-0" />
                              <span>Atur Kolom Penanda Tangan</span>
                            </div>
                            <span className="text-[10px] bg-amber-600 text-white font-extrabold px-2 py-0.5 rounded-full">
                              {f1Signers.filter((s) => s.enabled !== false).length} Kolom
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Direct Shortcut Button: Atur Penanda Tangan (5 Kolom) */}
                  <button
                    type="button"
                    onClick={() => setIsSignerModalOpen(true)}
                    className="px-3.5 py-2 text-xs font-bold rounded-xl transition cursor-pointer bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white shadow-3xs flex items-center gap-1.5 shrink-0"
                    title="Atur Nama, Jabatan, dan Status Penanda Tangan (Disetujui/Dibuat/Diverifikasi) secara Manual &amp; Permanen (Hingga 8 Kolom)"
                  >
                    <SlidersHorizontal size={13} />
                    <span>Atur Penanda Tangan</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-white/25 font-black">
                      {f1Signers.filter((s) => s.enabled !== false).length} Kolom
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Status Lampiran & Reorder Control */}
          {attachmentFiles.length > 0 && (
            <div className="flex flex-col gap-2 p-3 bg-stone-50 border border-stone-200 rounded-xl print:hidden w-full lg:max-w-[360px] text-left">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Cloud size={14} className="text-amber-600" />
                  <span className="font-semibold text-stone-700 text-xs">Urutan Halaman & Lampiran:</span>
                </div>
                <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded-sm">
                  {attachmentFiles.length} Berkas
                </span>
              </div>
              <div className="text-[11px] max-h-[160px] overflow-y-auto space-y-1.5 scrollbar-thin">
                {attachmentFiles.map((file, i) => {
                  const url = file.url || '';
                  const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
                  const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
                  const fileId = (dMatch && dMatch[1]) || (idMatch && idMatch[1]);
                  
                  const ownership = fileId ? fileOwnership[fileId] : 'unknown';
                  const copying = fileId ? isCopying[fileId] : false;

                  const isBuktiTransfer = file.isBuktiPembayaran;
                  const isPettyCash = file.docType === 'petty_cash_report';

                  return (
                    <div key={i} className="p-1.5 bg-white border border-stone-200 rounded-lg flex flex-col gap-1 shadow-3xs">
                      <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono font-bold text-stone-400">#{i + 1}</span>
                            <a 
                              href={url} 
                              target="_blank" 
                              rel="noreferrer" 
                              className="font-bold text-stone-850 hover:text-amber-700 hover:underline block truncate flex-1"
                              title={file.name}
                            >
                              {file.name}
                            </a>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            {isBuktiTransfer && (
                              <span className="inline-block text-[9px] px-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-semibold">
                                Bukti Transfer
                              </span>
                            )}
                            {!isBuktiTransfer && !isPettyCash && (
                              <span className="inline-block text-[9px] px-1 bg-stone-100 text-stone-600 border border-stone-200 rounded font-semibold">
                                Invoice / Dokumen B1
                              </span>
                            )}
                            {!isAttachmentCategoryVisible(file) && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 bg-amber-50 text-amber-800 border border-amber-200 rounded font-bold" title="Berkas tetap aman di Drive, namun dilewati saat cetak & di link berbagi">
                                <EyeOff size={9} />
                                <span>Tidak Dicetak</span>
                              </span>
                            )}
                          </div>
                          {isPettyCash && (
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span className="inline-block text-[9px] px-1 bg-sky-50 text-sky-700 border border-sky-200 rounded font-semibold">
                                LPJ Petty Cash
                              </span>
                              {accurateMappingData && (
                                <button
                                  type="button"
                                  onClick={() => setActiveTab('accurate_mapping')}
                                  className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.2 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-bold transition cursor-pointer"
                                  title="Lihat hasil Pemetaan Akun Accurate (PDF Opsi 2) langsung di sini"
                                >
                                  <FileSpreadsheet size={10} />
                                  <span>Lihat Pemetaan (Opsi 2)</span>
                                </button>
                              )}
                              {onNavigateToPettyCashMapping && (
                                <button
                                  type="button"
                                  onClick={() => onNavigateToPettyCashMapping(submission)}
                                  className="inline-flex items-center gap-1 text-[9px] px-1.5 py-0.2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded font-bold transition cursor-pointer"
                                  title="Petakan LPJ berkas ini ke Pemetaan Akun Accurate"
                                >
                                  <FileSpreadsheet size={10} className="text-emerald-700" />
                                  <span>{accurateMappingData ? 'Ubah Pemetaan' : 'Petakan Akun'}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Reorder Buttons (Move Up / Down) */}
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveAttachmentFile(i, 'up')}
                            disabled={i === 0}
                            className="p-1 text-stone-600 hover:text-stone-900 disabled:opacity-30 hover:bg-stone-100 rounded text-[10px] font-bold cursor-pointer"
                            title="Naikkan Urutan Berkas"
                          >
                            ⬆️
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveAttachmentFile(i, 'down')}
                            disabled={i === attachmentFiles.length - 1}
                            className="p-1 text-stone-600 hover:text-stone-900 disabled:opacity-30 hover:bg-stone-100 rounded text-[10px] font-bold cursor-pointer"
                            title="Turunkan Urutan Berkas"
                          >
                            ⬇️
                          </button>
                        </div>
                      </div>
                      
                      <div className="flex items-center justify-between gap-2 border-t border-stone-100 pt-1 mt-0.5">
                        <span className="text-[9px] font-mono leading-none flex items-center gap-1">
                          {ownership === 'mine' ? (
                            <span className="text-emerald-600 font-semibold flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                              Tersimpan di Drive Anda
                            </span>
                          ) : ownership === 'others' ? (
                            <span className="text-amber-600 font-semibold flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                              Di Drive Akun Lain
                            </span>
                          ) : (
                            <span className="text-stone-400">Memeriksa kepemilikan...</span>
                          )}
                        </span>

                        {fileId && ownership === 'others' && (
                          <button
                            onClick={() => handleCopyFileToMyDrive(url, file.name)}
                            disabled={copying}
                            className="text-[9px] bg-amber-600 hover:bg-amber-700 disabled:bg-stone-200 text-white font-bold px-2 py-0.5 rounded transition flex items-center gap-0.5 shrink-0 cursor-pointer"
                          >
                            {copying ? (
                              <>
                                <Loader2 size={10} className="animate-spin" />
                                <span>Menyalin...</span>
                              </>
                            ) : (
                              <>
                                <Cloud size={10} />
                                <span>Salin ke Drive Saya</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Row 3: Page Customization / Filter Controls */}
        {(() => {
          if (deletedPageIds.length === 0) return null;

          return (
            <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3.5 bg-amber-50/70 border border-amber-200 text-amber-950 text-xs rounded-xl print:hidden">
              <div className="flex items-center gap-2">
                <span className="p-1.5 bg-amber-100/80 rounded-lg text-amber-800 shrink-0">
                  <FileText size={14} />
                </span>
                <span>
                  Terdapat <strong>{deletedPageIds.length}</strong> halaman lampiran baru disembunyikan dari cetakan PDF ini.
                  <span className="text-stone-500 ml-1 font-semibold block sm:inline">
                    (Perubahan belum disimpan)
                  </span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDeletedPageIds([])}
                  className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-[11px] transition cursor-pointer self-start sm:self-center shrink-0"
                >
                  Pulihkan Semua Halaman
                </button>
                <button
                  type="button"
                  disabled={isSavingPages}
                  onClick={() => setIsConfirmDeleteOpen(true)}
                  className={`px-3.5 py-1.5 text-white font-bold rounded-lg text-[11px] transition cursor-pointer self-start sm:self-center shrink-0 flex items-center gap-1.5 ${
                    savePagesSuccess 
                      ? 'bg-emerald-600 hover:bg-emerald-700' 
                      : 'bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50'
                  }`}
                >
                  {isSavingPages ? (
                    <>
                      <Loader2 size={12} className="animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : savePagesSuccess ? (
                    <>
                      <CheckCircle size={12} />
                      <span>Tersimpan!</span>
                    </>
                  ) : (
                    <>
                      <Check size={12} />
                      <span>Simpan Konfigurasi</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })()}
        </div>
      )}

      {/* Confirm Delete Pages Modal */}
      {isConfirmDeleteOpen && (() => {
        const filesToDelete = getFilesToBeDeletedFromDrive();
        const hasToken = !!getStoredGoogleDriveToken();

        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] print:hidden">
            <div className="bg-white rounded-2xl max-w-md w-full border border-stone-200 shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 text-left">
              {/* Header */}
              <div className="p-5 border-b border-stone-100 flex items-center gap-3 bg-rose-50 text-rose-900">
                <div className="p-2 bg-rose-100 rounded-xl text-rose-700 shrink-0">
                  <ShieldAlert size={20} />
                </div>
                <div>
                  <h3 className="font-sans font-black text-stone-900 text-sm leading-tight">Peringatan Penghapusan Permanen</h3>
                  <p className="text-[10px] text-rose-700 font-mono">Tindakan ini tidak dapat dibatalkan</p>
                </div>
              </div>

              {/* Content */}
              <div className="p-6 space-y-4 font-sans text-sm">
                <div className="bg-rose-50/50 border border-rose-200 rounded-xl p-4 text-xs text-rose-950 leading-relaxed space-y-2">
                  <p className="font-semibold text-rose-900">
                    Apakah Anda yakin ingin menyimpan perubahan konfigurasi halaman ini?
                  </p>
                  <p>
                    Halaman yang sudah Anda hapus (jumlah: <strong>{deletedPageIds.length}</strong>) akan disembunyikan secara <strong>permanen</strong> dari tampilan cetak dokumen dan tidak akan pernah bisa dipulihkan kembali seperti semula.
                  </p>
                </div>

                {filesToDelete.length > 0 && (
                  <div className="space-y-2 bg-stone-50 border border-stone-200 rounded-xl p-3 text-xs">
                    <p className="font-bold text-stone-700 uppercase tracking-wide text-[9px] font-mono">
                      Sinkronisasi Google Drive:
                    </p>
                    <p className="text-stone-600">
                      Karena seluruh halaman dari berkas berikut telah Anda hapus, sistem juga akan menghapus berkas asli ini dari folder Google Drive Anda agar data tetap sinkron:
                    </p>
                    <ul className="list-disc pl-4 space-y-1 font-mono text-[10px] text-amber-800">
                      {filesToDelete.map((f, idx) => (
                        <li key={idx} className="truncate max-w-full">
                          {f.name}
                        </li>
                      ))}
                    </ul>
                    {!hasToken && (
                      <p className="text-[9px] text-amber-600 font-medium italic mt-1.5">
                        * Catatan: Penghapusan berkas di Google Drive memerlukan koneksi otorisasi Google Drive Anda yang aktif.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="p-4 bg-stone-50 border-t border-stone-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsConfirmDeleteOpen(false)}
                  className="bg-stone-200 hover:bg-stone-300 text-stone-800 font-bold px-4 py-2 rounded-xl text-xs transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleSaveDeletedPages}
                  disabled={isSavingPages}
                  className="bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white font-bold px-4 py-2 rounded-xl text-xs transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  {isSavingPages ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Menyimpan...</span>
                    </>
                  ) : (
                    <>
                      <Trash size={13} />
                      <span>Ya, Hapus Permanen</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Share Modal Dialog Box */}
      {isShareModalOpen && (() => {
        const cleanSlug = (text: string) => (text || 'transaksi').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
        const shareSlug = cleanSlug(submission.jenisPengajuan);
        const isLunas = (submission.status || '').toLowerCase() === 'lunas' || submission.dibayarkanDengan === 'Cek/Transfer';

        const shareParams = new URLSearchParams();
        shareParams.set('id', submission.id);
        if (submission.kode) shareParams.set('kode', submission.kode);
        shareParams.set('transaksi', shareSlug);
        shareParams.set('nominal', String(grandTotal));
        if (submission.dibayarkanKepada) shareParams.set('kepada', submission.dibayarkanKepada);
        if (submission.tanggal) shareParams.set('tanggal', submission.tanggal);
        if (submission.status) shareParams.set('status', submission.status);
        if (submission.dibayarkanDengan) shareParams.set('bayar', submission.dibayarkanDengan);
        if (voucherCompanyMeta.companyId) shareParams.set('companyId', voucherCompanyMeta.companyId);
        if (voucherCompanyMeta.name) shareParams.set('companyName', voucherCompanyMeta.name);
        if (
          voucherCompanyMeta.logoUrl &&
          !voucherCompanyMeta.logoUrl.startsWith('data:') &&
          voucherCompanyMeta.logoUrl.length <= 1000
        ) {
          shareParams.set('companyLogoUrl', voucherCompanyMeta.logoUrl);
        }
        if (submission.items && submission.items.length > 0) {
          try {
            shareParams.set('items', JSON.stringify(submission.items.slice(0, 10)));
          } catch (_) {}
        }

        const encodedSharePrintCfg = encodePrintConfigToQuery(currentPrintConfig);
        const shareUrl = getVoucherShareLink(submission.id, {
          kode: submission.kode,
          transaksi: shareSlug,
          nominal: grandTotal,
          kepada: submission.dibayarkanKepada,
          tanggal: submission.tanggal,
          status: submission.status,
          bayar: submission.dibayarkanDengan,
          companyId: voucherCompanyMeta.companyId,
          companyName: voucherCompanyMeta.name,
          companyLogoUrl: voucherCompanyMeta.logoUrl,
          pc: encodedSharePrintCfg.pc,
          pt: encodedSharePrintCfg.pt,
          lm: encodedSharePrintCfg.lm,
          v: submission.updatedAt
        });
        const shareImageUrl = `/api/share-image?${shareParams.toString()}`;

        // Ensure backend memory and persistent store has the latest submission record & printConfig for shared view
        try {
          const syncedSub = {
            ...submission,
            showF2: currentPrintConfig.includeF2,
            printConfig: currentPrintConfig,
          };
          fetch('/api/sync-submissions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ submission: syncedSub })
          }).catch(() => {});
        } catch (_) {}

        const itemsListText = (submission.items || [])
          .slice(0, 5)
          .map((it, idx) => `   ${idx + 1}. ${it.item} (Rp ${(it.total || 0).toLocaleString('id-ID')})`)
          .join('\n');

        const waText = `🧾 *BUKTI PENGELUARAN KAS / BANK (VOUCHER)*\n` +
          `*${voucherCompanyMeta.name.toUpperCase()}*\n` +
          `─────────────────────────────\n` +
          `• *No. Voucher:* ${submission.kode}\n` +
          `• *Dibayarkan Kepada:* ${submission.dibayarkanKepada}\n` +
          `• *Tanggal:* ${formatDateIndonesian(submission.tanggal)}\n` +
          `• *Jenis Pengajuan:* ${submission.jenisPengajuan || 'Dokumen Transaksi'}\n` +
          `• *Isi Transaksi:*\n${itemsListText || `   1. ${submission.jenisPengajuan || 'Transaksi'} (Rp ${grandTotal.toLocaleString('id-ID')})`}\n` +
          `• *Total Jumlah:* Rp ${grandTotal.toLocaleString('id-ID')}\n` +
          `• *Status:* ${isLunas ? '✅ Lunas' : '⏳ Belum Lunas'}\n` +
          `─────────────────────────────\n\n` +
          `Silakan klik tautan di bawah ini untuk melihat detail lengkap transaksi beserta gambar voucher & bukti bayar:\n` +
          `${shareUrl}`;
        const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(waText)}`;

        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-[9999] print:hidden animate-fade-in">
            <div className="bg-white rounded-3xl max-w-lg w-full border border-stone-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 text-left max-h-[92vh] flex flex-col">
              {/* Header */}
              <div className="p-5 border-b border-stone-800 flex items-center justify-between bg-stone-900 text-white">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-xl">
                    <Share2 size={18} />
                  </div>
                  <div>
                    <h3 className="font-sans font-black text-white text-sm tracking-tight">Bagikan Dokumen Transaksi</h3>
                    <p className="text-[11px] text-stone-400 font-mono">Kode Voucher: {submission.kode}</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsShareModalOpen(false)}
                  className="text-stone-400 hover:text-white p-1.5 rounded-lg hover:bg-stone-800 transition font-mono font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {/* Content */}
              <div className="p-5 space-y-4 font-sans overflow-y-auto">
                {/* Visual Card Preview */}
                <div className="rounded-2xl border border-stone-250 bg-stone-50 overflow-hidden shadow-xs">
                  <div className="aspect-[1200/630] w-full bg-stone-100 relative overflow-hidden flex items-center justify-center border-b border-stone-200">
                    <img
                      src={shareImageUrl}
                      alt={submission.jenisPengajuan}
                      className="w-full h-full object-contain"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = 'none';
                      }}
                    />
                    <div className="absolute top-2 left-2 px-2.5 py-1 bg-white/95 backdrop-blur-xs border border-stone-300 text-stone-900 text-[10px] font-mono font-bold rounded-lg shadow-xs">
                      {submission.kode}
                    </div>
                  </div>
                  <div className="p-3.5 space-y-1.5 bg-white">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                        {submission.jenisPengajuan || 'Transaksi'}
                      </span>
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${isLunas ? 'bg-teal-50 text-teal-700 border border-teal-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}`}>
                        {isLunas ? 'LUNAS' : 'BELUM LUNAS'}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <p className="text-[10px] text-stone-500 font-medium">Dibayarkan Kepada:</p>
                        <p className="text-xs font-bold text-stone-900 truncate">{submission.dibayarkanKepada}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] text-stone-500 font-medium">Total Jumlah:</p>
                        <p className="text-base font-black font-mono text-stone-900">
                          Rp {formatRupiah(grandTotal)}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Tampilan Link Info & Sync */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <span className="block text-[10px] font-bold text-emerald-900 uppercase tracking-wider">
                        Isi Tampilan Link Mengikuti Pengaturan Cetak
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {currentPrintSummaryLabels.map((lbl) => (
                          <span
                            key={lbl}
                            className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-emerald-250 text-emerald-900"
                          >
                            {lbl}
                          </span>
                        ))}
                      </div>
                    </div>
                    {hasUnsavedPrintConfigChanges && (
                      <button
                        type="button"
                        disabled={isSavingPrintConfig}
                        onClick={handleSavePrintConfigToTransaction}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[10px] font-bold cursor-pointer transition"
                      >
                        {isSavingPrintConfig ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
                        <span>Simpan ke Server</span>
                      </button>
                    )}
                  </div>
                  {hasUnsavedPrintConfigChanges && (
                    <p className="text-[10px] text-amber-800 font-medium leading-tight">
                      Klik <b>Simpan ke Server</b> agar tautan yang sudah/akan dibagikan selalu memuat tampilan yang sama di semua perangkat.
                    </p>
                  )}
                </div>

                {/* Shareable Link Input */}
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-mono font-bold text-stone-500 uppercase tracking-wider">
                    Link Publik Transaksi (Memuat Gambar, Judul & Nominal):
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      onClick={(e) => (e.target as HTMLInputElement).select()}
                      className="flex-1 bg-stone-50 border border-stone-250 rounded-xl px-3.5 py-2.5 text-xs font-mono text-stone-800 select-all focus:outline-none"
                    />
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(shareUrl);
                        setIsCopied(true);
                        setTimeout(() => setIsCopied(false), 2000);
                      }}
                      className={`px-4 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shrink-0 ${
                        isCopied 
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white' 
                          : 'bg-stone-900 hover:bg-stone-850 text-white'
                      }`}
                    >
                      {isCopied ? <Check size={14} /> : <Copy size={14} />}
                      {isCopied ? 'Tersalin' : 'Salin Link'}
                    </button>
                  </div>
                </div>

                {/* Individual Attachment Links */}
                {attachmentFiles.length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-[10px] font-mono font-bold text-stone-500 uppercase tracking-wider">
                      Daftar Link Berkas Google Drive Langsung:
                    </label>
                    <div className="max-h-[100px] overflow-y-auto border border-stone-200 rounded-xl p-2 bg-stone-50/50 space-y-2 divide-y divide-stone-100">
                      {attachmentFiles.map((f, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs pt-1.5 first:pt-0">
                          <span className="font-mono text-[11px] text-stone-600 truncate max-w-[280px]">
                            {idx + 1}. {f.name}
                          </span>
                          <a
                            href={f.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-amber-700 hover:underline hover:text-amber-900 font-bold text-[11px]"
                          >
                            Buka Berkas asli ↗
                          </a>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* WhatsApp & Preview Buttons */}
                <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 flex items-center justify-center gap-2 bg-[#25D366] hover:bg-[#20ba5a] text-white font-bold py-3 px-4 rounded-2xl transition text-xs uppercase tracking-wider cursor-pointer shadow-sm text-center"
                  >
                    <Send size={15} />
                    Kirim via WhatsApp
                  </a>
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="py-3 px-4 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-2xl text-xs font-bold transition flex items-center justify-center gap-1.5 border border-stone-250 cursor-pointer"
                  >
                    <ExternalLink size={15} />
                    Pratinjau
                  </a>
                </div>
              </div>

              {/* Footer */}
              <div className="p-4 bg-stone-50 border-t border-stone-100 flex justify-end">
                <button
                  onClick={() => setIsShareModalOpen(false)}
                  className="bg-stone-200 hover:bg-stone-300 text-stone-800 font-bold px-4 py-2 rounded-xl text-xs transition cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Signer Settings Modal (Isolated per Company) */}
      <SignerSettingsModal
        isOpen={isSignerModalOpen}
        onClose={() => setIsSignerModalOpen(false)}
        companyId={activeCompanyId}
        companyName={submission.companyName || userProfile?.companyName}
        f1Signers={f1Signers}
        f2Signers={f2Signers}
        signatureStyle={signatureTableStyle}
        onSave={handleSaveSigners}
        onReset={handleResetSigners}
      />

      {/* DENSITY CALCULATION FOR SINGLE-PAGE GUARANTEE */}
      {(() => {
        return null;
      })()}

      {/* DOCUMENT PAGE HOLDER */}
      {(() => {
        const itemCount = submission.items?.length || 0;
        const totalItemLines = (submission.items || []).reduce((acc, it) => acc + Math.ceil((it.item?.length || 0) / 45), 0);
        const isUltraDenseF1 = itemCount >= 10 || totalItemLines >= 14;
        const isDenseF1 = !isUltraDenseF1 && (itemCount >= 6 || totalItemLines >= 9);
        const isFewItems = itemCount <= 2 && totalItemLines <= 3;

        return (
          <div className="flex flex-col items-center space-y-8 print:space-y-0 print:bg-white">
            {/* ================= PAGE 1: BUKTI PENGELUARAN KAS / BANK ================= */}
            {/* ================= PAGE 1: BUKTI PENGELUARAN KAS / BANK (STANDARD 100% LAYOUT) ================= */}
            {printLayoutMode === 'standard' && showF1InCurrentView && (
              <PageScaleWrapper isLandscape={false} isLastPage={!hasMoreAfterF1}>
                <div className={`w-[210mm] max-w-full print:!w-full print:!max-w-full ${isUltraDenseF1 ? 'min-h-[297mm] p-[8mm] sm:p-[10mm]' : isDenseF1 ? 'min-h-[297mm] p-[10mm] sm:p-[12mm]' : 'min-h-[297mm] p-[14mm] sm:p-[15mm]'} bg-white border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none print:!py-[8mm] print:!px-[12mm] print:!m-0 print:!min-h-0 print:!h-auto print:!max-h-[288mm] print:!overflow-hidden page-break flex flex-col justify-between box-border`}>
                  
                  {/* Top Content: Header, Meta, Table & Terbilang */}
                  <div className="flex-1 flex flex-col justify-start">
                    {/* Header Block Left (Logo) & Right (Code & Tanggal) */}
                    <div className={`flex justify-between items-start ${isUltraDenseF1 ? 'mb-3' : isDenseF1 ? 'mb-3' : isFewItems ? 'mb-5' : 'mb-4'}`}>
                      <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={voucherCompanyMeta.name} logoUrl={effectiveLogoUrl} />

                      <div className="flex items-start gap-2.5 sm:gap-3.5 pt-0.5">
                        <div className="flex flex-col items-end">
                          <div className={`border border-black ${isUltraDenseF1 ? 'px-4 py-1 text-xs' : isDenseF1 ? 'px-6 py-1 text-sm' : 'px-8 py-1.5 text-base'} font-bold text-black bg-stone-50 mb-1 min-w-[120px] text-center font-mono`}>
                            {submission.kode}
                          </div>
                          <div className={`${isUltraDenseF1 ? 'text-[11px]' : 'text-xs'} text-black font-semibold whitespace-nowrap`}>
                            Tanggal : <span className="font-normal">{formatDateIndonesian(submission.tanggal)}</span>
                          </div>
                        </div>
                        <VoucherOnlineQr submission={submission} size={isUltraDenseF1 ? 48 : isDenseF1 ? 52 : 56} />
                      </div>
                    </div>

                    {/* Document Title Block */}
                    <div className={`border-[2px] border-black bg-white ${isUltraDenseF1 ? 'py-1 mb-2' : isDenseF1 ? 'py-1.5 mb-3' : isFewItems ? 'py-2 mb-4' : 'py-2 mb-4'} text-center`}>
                      <h1 className={`${isUltraDenseF1 ? 'text-xs tracking-[1px]' : 'text-sm tracking-[1.5px]'} font-bold text-black font-sans uppercase`}>
                        BUKTI PENGELUARAN KAS / BANK
                      </h1>
                    </div>

                    {/* Metadata Fields Area */}
                    <div className={`${isUltraDenseF1 ? 'text-[11px] mb-2 space-y-1' : isDenseF1 ? 'text-xs mb-3 space-y-1.5' : 'text-sm mb-4 space-y-2'} font-sans px-1`}>
                      <div className={`grid grid-cols-[165px_10px_1fr] ${isUltraDenseF1 ? 'gap-y-0.5' : isDenseF1 ? 'gap-y-1.5' : 'gap-y-2'}`}>
                        <span className="font-semibold text-black">Dibayarkan Kepada</span>
                        <span className="text-black">:</span>
                        <span className="text-black font-bold">{submission.dibayarkanKepada}</span>

                        {submission.isPettyCash && (
                          <>
                            <span className="font-semibold text-black whitespace-nowrap">Pemegang Petty Cash</span>
                            <span className="text-black">:</span>
                            <span className="text-black font-bold text-violet-800">{submission.pettyCashCustodian}</span>
                          </>
                        )}

                        <span className="font-semibold text-black">Jenis Pengajuan</span>
                        <span className="text-black">:</span>
                        <span className="text-black">{submission.jenisPengajuan}</span>

                        <span className="font-semibold text-black">Kode</span>
                        <span className="text-black">:</span>
                        <span className="text-black font-mono">{submission.kode}</span>

                        <span className="font-semibold text-black">Dibayarkan dengan</span>
                        <span className="text-black">:</span>
                        <div className="flex items-center gap-6">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-5 border border-black flex items-center justify-center font-bold text-black bg-stone-50 font-mono">
                              {submission.dibayarkanDengan === 'Tunai' ? 'X' : ''}
                            </div>
                            <span>Tunai</span>
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="w-8 h-5 border border-black flex items-center justify-center font-bold text-black bg-stone-50 font-mono">
                              {submission.dibayarkanDengan === 'Cek/Transfer' ? 'X' : ''}
                            </div>
                            <span>Cek / Transfer</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Table Voucher */}
                    <div className={`voucher-table-wrapper w-full pr-[2px] pl-[1px] box-border ${isUltraDenseF1 ? 'mb-2' : isDenseF1 ? 'mb-3' : 'mb-4'}`}>
                      <table className="voucher-table w-full border-collapse border-2 border-black text-sm box-border">
                        <thead>
                          <tr className="bg-stone-100 border-b-2 border-black text-black font-bold uppercase text-xs">
                            <th className="border-l-2 border-r-2 border-black py-2.5 px-4 text-left">JENIS PENGAJUAN</th>
                            <th className="border-r-2 border-black py-2.5 px-4 text-right w-64">JUMLAH</th>
                          </tr>
                        </thead>
                        <tbody>
                          {submission.items.map((item) => (
                            <tr key={item.id} className="border-b border-black text-black">
                              <td className={`border-l-2 border-r-2 border-black ${isUltraDenseF1 ? 'py-1 px-2.5 text-[11px]' : isDenseF1 ? 'py-2 px-3 text-xs' : 'py-2.5 px-4 text-sm'} leading-relaxed font-semibold`}>
                                {item.item}
                              </td>
                              <td className={`border-r-2 border-black py-2 px-4 text-right font-mono font-bold ${isUltraDenseF1 ? 'text-xs' : isDenseF1 ? 'text-sm' : 'text-base'}`}>
                                <div className="flex items-center justify-between">
                                  <span>Rp</span>
                                  <span>{formatRupiah(item.total)}</span>
                                </div>
                              </td>
                            </tr>
                          ))}
                          
                          <tr className="border-t-2 border-b-2 border-black font-bold text-black bg-stone-50">
                            <td className="border-l-2 border-r-2 border-black py-2.5 px-4 text-center uppercase tracking-wider text-xs font-bold bg-stone-100">
                              TOTAL
                            </td>
                            <td className={`border-r-2 border-black py-2.5 px-4 text-right font-mono font-bold bg-[#fcfcfc] ${isUltraDenseF1 ? 'text-xs' : isDenseF1 ? 'text-sm' : 'text-base'}`}>
                              <div className="flex items-center justify-between">
                                <span>Rp</span>
                                <span>{formatRupiah(grandTotal)}</span>
                              </div>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* Terbilang block */}
                    <div className={`border border-black ${isUltraDenseF1 ? 'p-1.5 mb-2 text-[11px]' : isDenseF1 ? 'p-2 mb-3 text-xs' : 'p-3 mb-3.5 text-sm'} bg-stone-50/30 flex gap-2`}>
                      <span className="font-bold text-black shrink-0">Terbilang :</span>
                      <span className="text-black italic font-medium leading-tight">
                        "{numberToTerbilang(grandTotal)}"
                      </span>
                    </div>

                    {/* Note column on F1: Below Terbilang, Above Signatures with clear spacing */}
                    <div className={`border border-black ${isUltraDenseF1 ? 'p-1.5 mb-3 min-h-[28px] text-[11px]' : isDenseF1 ? 'p-2 mb-3.5 min-h-[38px] text-xs' : 'p-3 mb-4 min-h-[52px] text-sm'} bg-stone-50/30 flex items-start gap-2`}>
                      <span className="font-bold text-black shrink-0">Note :</span>
                      <span className="text-stone-800 font-sans leading-snug whitespace-pre-wrap break-words flex-1">
                        {submission.notes && submission.notes.trim() !== '' ? formatDisplayNoteText(submission.notes) : '\u00A0'}
                      </span>
                    </div>

                    {/* Cicilan / Pembayaran Bertahap Block (if applicable) */}
                    <CicilanBreakdownBlock submission={submission} grandTotal={grandTotal} density={isUltraDenseF1 ? 'compact' : 'normal'} />
                  </div>

                  {/* Bottom Content: Spacious Signatures */}
                  <div className="mt-auto pt-3">
                    {/* 4 Signers: Strict Proportional Flexbox / Grid Table or Line layout */}
                    <F1SignaturesBlock
                      signers={f1Signers}
                      style={signatureTableStyle}
                      density={isUltraDenseF1 ? 'ultra_dense' : isDenseF1 ? 'dense' : isFewItems ? 'few_items' : 'normal'}
                    />
                  </div>

                </div>
              </PageScaleWrapper>
            )}

        {/* ================= PAGE 1: BUKTI PENGELUARAN KAS / BANK (COMPACT TOP LAYOUT) ================= */}
        {printLayoutMode === 'compact_70' && showF1InCurrentView && (
          <PageScaleWrapper isLandscape={false} isLastPage={!hasMoreAfterF1}>
            <div className="w-[210mm] print:w-full min-h-[297mm] print:!min-h-0 print:!h-auto print:!max-h-[288mm] bg-white p-[8mm] print:!py-[8mm] print:!px-[12mm] border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none page-break flex flex-col justify-between box-border overflow-hidden print:!overflow-hidden">
              
              {/* Top Half (50%): F1 Box */}
              <div className="w-full border-[1.5px] border-black p-4 bg-white text-xs sm:text-sm flex-1 flex flex-col justify-between box-border overflow-hidden">
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={voucherCompanyMeta.name} logoUrl={effectiveLogoUrl} />
                    <div className="flex items-start gap-2.5">
                      <div className="flex flex-col items-end">
                        <div className="border border-black px-3 py-1 font-bold text-xs text-black bg-stone-50 mb-1 font-mono">
                          {submission.kode}
                        </div>
                        <div className="text-xs text-black font-semibold whitespace-nowrap">
                          Tanggal : <span className="font-normal">{formatDateIndonesian(submission.tanggal)}</span>
                        </div>
                      </div>
                      <VoucherOnlineQr submission={submission} size={46} />
                    </div>
                  </div>

                  <div className="border border-black bg-white py-1 text-center font-bold text-xs sm:text-sm uppercase tracking-wider mb-2">
                    BUKTI PENGELUARAN KAS / BANK
                  </div>

                  <div className="border border-black p-2 text-xs sm:text-sm grid grid-cols-[140px_10px_1fr] gap-y-1 mb-2 font-sans">
                    <span className="font-semibold text-black">Dibayarkan Kepada</span>
                    <span>:</span>
                    <span className="font-bold">{submission.dibayarkanKepada}</span>

                    {submission.isPettyCash && (
                      <>
                        <span className="font-semibold text-black">Pemegang Petty Cash</span>
                        <span>:</span>
                        <span className="font-bold text-violet-800">{submission.pettyCashCustodian}</span>
                      </>
                    )}

                    <span className="font-semibold text-black">Jenis Pengajuan</span>
                    <span>:</span>
                    <span>{submission.jenisPengajuan}</span>

                    <span className="font-semibold text-black">Kode</span>
                    <span>:</span>
                    <span className="font-mono">{submission.kode}</span>
                  </div>

                  <div className="voucher-table-wrapper w-full pr-[2px] pl-[1px] box-border mb-2">
                    <table className="voucher-table w-full border-collapse border-2 border-black text-xs sm:text-sm box-border">
                      <thead>
                        <tr className="bg-stone-100 border-b-2 border-black font-bold uppercase text-xs">
                          <th className="border-l-2 border-r-2 border-black p-1.5 text-left">JENIS PENGAJUAN</th>
                          <th className="border-r-2 border-black p-1.5 text-right w-44">JUMLAH</th>
                        </tr>
                      </thead>
                      <tbody>
                        {submission.items.map((item) => (
                          <tr key={item.id} className="border-b border-black">
                            <td className="border-l-2 border-r-2 border-black p-1.5 font-semibold">{formatDisplayItemTitle(item.item)}</td>
                            <td className="border-r-2 border-black p-1.5 text-right font-mono font-bold">
                              Rp <span className="float-right">{formatRupiah(item.total)}</span>
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t-2 border-b-2 border-black font-bold text-black bg-stone-50">
                          <td className="border-l-2 border-r-2 border-black p-1.5 uppercase">TOTAL</td>
                          <td className="border-r-2 border-black p-1.5 text-right font-mono font-bold">
                            Rp <span className="float-right">{formatRupiah(grandTotal)}</span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="border border-black p-1.5 bg-stone-50/50 text-xs sm:text-sm flex gap-2 mb-2">
                    <span className="font-bold shrink-0">Terbilang :</span>
                    <span className="italic font-medium">"{numberToTerbilang(grandTotal)}"</span>
                  </div>

                  {/* Note column on F1 (Compact 70%): Below Terbilang, Above Signatures with spacing */}
                  <div className="border border-black p-1.5 bg-stone-50/30 text-xs flex items-start gap-2 mb-2.5 min-h-[26px]">
                    <span className="font-bold text-black shrink-0">Note :</span>
                    <span className="text-stone-800 font-sans leading-tight whitespace-pre-wrap break-words flex-1">
                      {submission.notes && submission.notes.trim() !== '' ? formatDisplayNoteText(submission.notes) : '\u00A0'}
                    </span>
                  </div>

                  {/* Cicilan / Pembayaran Bertahap Block (if applicable) */}
                  <CicilanBreakdownBlock submission={submission} grandTotal={grandTotal} density="compact" />
                </div>

                <div className="pt-1.5">
                  {/* 4 Signers: Strict Proportional Flexbox / Grid Table or Line layout */}
                  <F1SignaturesBlock
                    signers={f1Signers}
                    style={signatureTableStyle}
                    isCompact={true}
                  />
                </div>
              </div>

              {/* Center Separator Line */}
              <div className="w-full border-t-2 border-dashed border-stone-300 my-3 shrink-0 print:hidden" />

              {/* Bottom Half Empty Space Box */}
              <div className="w-full border-2 border-dashed border-stone-250 rounded-lg flex-1 flex items-center justify-center print:border-none print:bg-transparent text-center">
                <span className="text-xs text-stone-400 font-mono font-medium italic print:hidden">
                  Space Kosong 50% (Bagian Bawah Halaman A4 Biarkan Kosong)
                </span>
              </div>
            </div>
          </PageScaleWrapper>
        )}

        {/* Divider for Screen View, hidden during printing */}
        {showF1InCurrentView && showF2 && (printLayoutMode === 'standard' || printLayoutMode === 'compact_70') && activeTab === 'both' && (
          <div className="w-[210mm] border-t-2 border-dashed border-stone-300 py-2 print:hidden flex justify-center">
            <span className="text-xs bg-stone-100 text-stone-500 px-3 py-1 rounded-full font-semibold">BATAS HALAMAN CETAK (PAGE BREAK)</span>
          </div>
        )}

        {/* ================= PAGE 2: FORMULIR PENGAJUAN HO (STANDARD 100% LAYOUT) ================= */}
        {showF2 && printLayoutMode === 'standard' && (activeTab === 'both' || activeTab === 'pengajuan') && (() => {
          const isUltraDenseF2 = itemCount >= 12 || totalItemLines >= 16;
          const isDenseF2 = !isUltraDenseF2 && (itemCount >= 8 || totalItemLines >= 12);
          const isFewItemsF2 = itemCount <= 3 && totalItemLines <= 4;

          return (
            <PageScaleWrapper isLandscape={false} isLastPage={!hasMoreAfterF2}>
              <div className={`w-[210mm] max-w-full print:!w-full print:!max-w-full ${isUltraDenseF2 ? 'min-h-[297mm] p-[8mm] sm:p-[10mm]' : isDenseF2 ? 'min-h-[297mm] p-[10mm] sm:p-[12mm]' : 'min-h-[297mm] p-[14mm] sm:p-[15mm]'} bg-white border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none print:!py-[8mm] print:!px-[12mm] print:!m-0 print:!min-h-0 print:!h-auto print:!max-h-[288mm] print:!overflow-hidden page-break flex flex-col justify-between box-border`}>
                
                {/* Top Content: Header, Meta & Table */}
                <div className="flex-1 flex flex-col justify-start">
                  {/* Header Area */}
                  <div className={`flex justify-between items-start ${isUltraDenseF2 ? 'mb-3' : isDenseF2 ? 'mb-3' : isFewItemsF2 ? 'mb-6' : 'mb-5'}`}>
                    <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={voucherCompanyMeta.name} logoUrl={effectiveLogoUrl} />
                  </div>

                  {/* Document Title Block */}
                  <div className={`border-[2px] border-black bg-[#D9D9D9] ${isUltraDenseF2 ? 'py-1 mb-2' : isDenseF2 ? 'py-1.5 mb-3' : isFewItemsF2 ? 'py-2.5 mb-6' : 'py-2 mb-5'} text-center`}>
                    <h1 className={`${isUltraDenseF2 ? 'text-sm' : 'text-base'} font-bold text-black font-sans uppercase tracking-[1px]`}>
                      FORMULIR PENGAJUAN DANA
                    </h1>
                  </div>

                  {/* Metadata Fields Box */}
                  <div className={`border border-black ${isUltraDenseF2 ? 'p-2 mb-2 text-xs' : isDenseF2 ? 'p-3 mb-3 text-xs' : isFewItemsF2 ? 'p-4 mb-6 text-sm' : 'p-3.5 mb-5 text-sm'} font-sans`}>
                    <div className={`grid grid-cols-[140px_10px_1fr] ${isUltraDenseF2 ? 'gap-y-0.5' : isDenseF2 ? 'gap-y-1' : 'gap-y-2'}`}>
                      <span className="font-semibold text-black">Lokasi</span>
                      <span className="text-black">:</span>
                      <span className="text-black">{submission.lokasi}</span>

                      <span className="font-semibold text-black">Tanggal</span>
                      <span className="text-black">:</span>
                      <span className="text-black">{formatDateIndonesian(submission.tanggal)}</span>

                      <span className="font-semibold text-black">Jenis Pengajuan</span>
                      <span className="text-black">:</span>
                      <span className="text-black">{submission.jenisPengajuan}</span>

                      <span className="font-semibold text-black">Kode</span>
                      <span className="text-black">:</span>
                      <span className="text-black font-mono">{submission.kode}</span>
                    </div>
                  </div>

                  {/* Main Items Table */}
                  <div className={`voucher-table-wrapper w-full pr-[2px] pl-[1px] box-border ${isUltraDenseF2 ? 'mb-2' : isDenseF2 ? 'mb-3' : isFewItemsF2 ? 'mb-6' : 'mb-5'}`}>
                    <table className="voucher-table w-full border-collapse border-2 border-black text-sm table-fixed box-border">
                      <thead>
                        <tr className="bg-[#D9D9D9]/30 border-b-2 border-black text-black font-bold uppercase text-xs">
                          <th className="border-l-2 border-r border-black py-2 px-1 text-center w-[5%]">NO</th>
                          <th className="border-r border-black py-2 px-2 text-left w-[41%]">ITEM DETIL (INVOICE / DESKRIPSI)</th>
                          <th className="border-r border-black py-2 px-1 text-center w-[8%]">VOL</th>
                          <th className="border-r border-black py-2 px-2 text-center w-[24%]">TOTAL (RP)</th>
                          <th className="border-r-2 border-black py-2 px-2 text-left w-[22%]">KETERANGAN</th>
                        </tr>
                      </thead>
                      <tbody>
                        {submission.items.map((item, idx) => (
                          <tr key={item.id} className="border-b border-black align-top text-black">
                            <td className={`border-l-2 border-r border-black ${isUltraDenseF2 ? 'py-1 px-1 text-[10px]' : isDenseF2 ? 'py-1.5 px-1 text-xs' : isFewItemsF2 ? 'py-4 px-1 text-xs' : 'py-2.5 px-1 text-xs'} text-center font-mono`}>{idx + 1}</td>
                            <td className={`border-r border-black ${isUltraDenseF2 ? 'py-1 px-2 text-[11px]' : isDenseF2 ? 'py-1.5 px-2 text-xs' : isFewItemsF2 ? 'py-4 px-3 text-xs' : 'py-2.5 px-3 text-xs'} font-semibold leading-relaxed break-words whitespace-pre-wrap text-stone-900`}>{formatDisplayItemTitle(item.item)}</td>
                            <td className={`border-r border-black ${isUltraDenseF2 ? 'py-1 px-1 text-[11px]' : isDenseF2 ? 'py-1.5 px-1 text-xs' : isFewItemsF2 ? 'py-4 px-2 text-xs' : 'py-2.5 px-2 text-xs'} text-center text-stone-800`}>{item.jumlahVolume || '-'}</td>
                            <td className={`border-r border-black ${isUltraDenseF2 ? 'py-1 px-2 text-[11px]' : isDenseF2 ? 'py-1.5 px-2 text-xs' : isFewItemsF2 ? 'py-4 px-3 text-xs' : 'py-2.5 px-3 text-xs'} text-right font-mono font-bold`}>
                              {formatRupiah(item.total)}
                            </td>
                            <td className={`border-r-2 border-black py-1 px-2 text-stone-700 ${isUltraDenseF2 ? 'text-[9px]' : isDenseF2 ? 'text-[10px]' : 'text-[10px]'} italic break-all break-words whitespace-pre-wrap leading-tight text-left`}>{item.keterangan || '-'}</td>
                          </tr>
                        ))}
                        
                        {/* Total Row */}
                        <tr className="border-t-2 border-b-2 border-black font-bold text-black bg-stone-50">
                          <td colSpan={3} className="border-l-2 border-r border-black py-2.5 px-3 text-center uppercase tracking-wider text-xs">
                             TOTAL PENYERAHAN
                          </td>
                          <td className={`border-r border-black py-2.5 px-2 text-right font-mono font-bold bg-amber-50/10 ${isUltraDenseF2 ? 'text-xs' : 'text-sm'}`}>
                            {formatRupiah(grandTotal)}
                          </td>
                          <td className="border-r-2 border-black py-2.5 px-2 bg-stone-50"></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Cicilan / Pembayaran Bertahap Block (if applicable) */}
                  <CicilanBreakdownBlock submission={submission} grandTotal={grandTotal} density={isUltraDenseF2 ? 'compact' : 'normal'} />
                </div>

                {/* Bottom Content: Spacious Signatures & Notes */}
                <div className="mt-auto pt-3">
                  {/* Signatures Row */}
                  <F2SignaturesBlock
                    signers={f2Signers}
                    style={signatureTableStyle}
                    showApproved={f2ApprovedBy !== 'none'}
                    density={isUltraDenseF2 ? 'ultra_dense' : isDenseF2 ? 'dense' : isFewItemsF2 ? 'few_items' : 'normal'}
                  />

                  {/* Notes Section - only render if note exists */}
                  {submission.notes && submission.notes.trim() !== '' && (
                    <div className={isUltraDenseF2 ? 'mt-1.5' : isDenseF2 ? 'mt-2' : isFewItemsF2 ? 'mt-4' : 'mt-3'}>
                      <span className="block text-[10px] font-bold text-black tracking-wide uppercase mb-0.5">
                        NOTE :
                      </span>
                      <div className="border-[1.5px] border-black p-2.5 rounded-xs text-xs sm:text-sm text-stone-800 leading-snug font-sans bg-stone-50/30">
                        {formatDisplayNoteText(submission.notes)}
                      </div>
                    </div>
                  )}
                </div>

              </div>
            </PageScaleWrapper>
          );
        })()}

        {/* ================= PAGE 2: FORMULIR PENGAJUAN HO (COMPACT TOP LAYOUT) ================= */}
        {showF2 && printLayoutMode === 'compact_70' && (activeTab === 'both' || activeTab === 'pengajuan') && (
          <PageScaleWrapper isLandscape={false} isLastPage={!hasMoreAfterF2}>
            <div className="w-[210mm] print:w-full min-h-[297mm] print:!min-h-0 print:!h-auto print:!max-h-[288mm] bg-white p-[8mm] print:!py-[8mm] print:!px-[12mm] border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none page-break flex flex-col justify-between box-border overflow-hidden print:!overflow-hidden">
              
              {/* Top Half (50%): F2 Box */}
              <div className="w-full border-[1.5px] border-black p-4 bg-white text-xs sm:text-sm flex-1 flex flex-col justify-between box-border overflow-hidden">
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={voucherCompanyMeta.name} logoUrl={effectiveLogoUrl} />
                    <div className="flex flex-col items-end">
                      <div className="border border-black px-3 py-1 font-bold text-xs text-black bg-stone-50 mb-1 font-mono">
                        {submission.kode}
                      </div>
                      <div className="text-xs text-black font-semibold whitespace-nowrap">
                        Tanggal : <span className="font-normal">{formatDateIndonesian(submission.tanggal)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="border border-black bg-[#D9D9D9] py-1 text-center font-bold text-xs sm:text-sm uppercase tracking-wider mb-2">
                    FORMULIR PENGAJUAN DANA
                  </div>

                  <div className="border border-black p-2 text-xs sm:text-sm grid grid-cols-[140px_10px_1fr] gap-y-1 mb-2 font-sans">
                    <span className="font-semibold text-black">Lokasi</span>
                    <span>:</span>
                    <span>{submission.lokasi}</span>

                    <span className="font-semibold text-black">Tanggal</span>
                    <span>:</span>
                    <span>{formatDateIndonesian(submission.tanggal)}</span>

                    <span className="font-semibold text-black">Jenis Pengajuan</span>
                    <span>:</span>
                    <span>{submission.jenisPengajuan}</span>

                    <span className="font-semibold text-black">Kode</span>
                    <span>:</span>
                    <span className="font-mono">{submission.kode}</span>
                  </div>

                  <div className="voucher-table-wrapper w-full pr-[2px] pl-[1px] box-border mb-2">
                    <table className="voucher-table w-full border-collapse border-2 border-black text-xs sm:text-sm mb-2 table-fixed box-border">
                      <thead>
                        <tr className="bg-[#D9D9D9]/30 border-b-2 border-black font-bold uppercase text-xs">
                          <th className="border-l-2 border-r border-black p-1.5 text-center w-[5%]">NO</th>
                          <th className="border-r border-black p-1.5 text-left w-[41%]">ITEM DETIL</th>
                          <th className="border-r border-black p-1.5 text-center w-[8%]">VOL</th>
                          <th className="border-r border-black p-1.5 text-center w-[24%]">TOTAL (RP)</th>
                          <th className="border-r-2 border-black p-1.5 text-left w-[22%]">KET</th>
                        </tr>
                      </thead>
                      <tbody>
                        {submission.items.map((item, idx) => (
                          <tr key={item.id} className="border-b border-black align-top">
                            <td className="border-l-2 border-r border-black p-1.5 text-center font-mono">{idx + 1}</td>
                            <td className="border-r border-black p-1.5 font-semibold leading-tight">{formatDisplayItemTitle(item.item)}</td>
                            <td className="border-r border-black p-1.5 text-center">{item.jumlahVolume || '-'}</td>
                            <td className="border-r border-black p-1.5 text-right font-mono font-bold">
                              {formatRupiah(item.total)}
                            </td>
                            <td className="border-r-2 border-black p-1.5 text-xs italic">{item.keterangan || '-'}</td>
                          </tr>
                        ))}
                        <tr className="border-t-2 border-b-2 border-black font-bold bg-stone-50">
                          <td colSpan={3} className="border-l-2 border-r border-black p-1.5 text-center uppercase">TOTAL PENYERAHAN</td>
                          <td className="border-r border-black p-1.5 text-right font-mono font-bold">{formatRupiah(grandTotal)}</td>
                          <td className="border-r-2 border-black p-1.5"></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <F2SignaturesBlock
                    signers={f2Signers}
                    style={signatureTableStyle}
                    showApproved={f2ApprovedBy !== 'none'}
                    isCompact={true}
                  />

                  {submission.notes && (
                    <div className="mt-1 text-xs">
                      <span className="font-bold block uppercase text-black mb-0.5">NOTE :</span>
                      <div className="border border-black p-1.5 text-stone-800 bg-stone-50/30 font-sans leading-tight">
                        {formatDisplayNoteText(submission.notes)}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Center Separator Line */}
              <div className="w-full border-t-2 border-dashed border-stone-300 my-3 shrink-0 print:hidden" />

              {/* Bottom Half Empty Space Box */}
              <div className="w-full border-2 border-dashed border-stone-250 rounded-lg flex-1 flex items-center justify-center print:border-none print:bg-transparent text-center">
                <span className="text-xs text-stone-400 font-mono font-medium italic print:hidden">
                  Space Kosong 50% (Bagian Bawah Halaman A4 Biarkan Kosong)
                </span>
              </div>
            </div>
          </PageScaleWrapper>
        )}

        {/* ================= ECO 1-PAGE COMBINED LAYOUT (50% F1 / 50% F2) ================= */}
        {printLayoutMode === 'eco_1page' && (showF1InCurrentView || showF2InCurrentView) && (
          <PageScaleWrapper isLandscape={false} isLastPage={!hasMoreAfterF2}>
            <div className="w-[210mm] print:w-full min-h-[297mm] print:!min-h-0 print:!h-auto print:!max-h-[288mm] bg-white p-[8mm] print:!py-[8mm] print:!px-[12mm] border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none page-break flex flex-col justify-between box-border overflow-hidden">
              
              {/* Top Half (50%): F1 (BUKTI PENGELUARAN KAS / BANK) */}
              <div className="w-full border-[1.5px] border-black p-4 bg-white text-xs sm:text-sm flex-1 flex flex-col justify-between box-border overflow-hidden">
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={voucherCompanyMeta.name} logoUrl={effectiveLogoUrl} />
                    <div className="flex items-start gap-2.5">
                      <div className="flex flex-col items-end">
                        <div className="border border-black px-3 py-1 font-bold text-xs text-black bg-stone-50 mb-1 font-mono">
                          {submission.kode}
                        </div>
                        <div className="text-xs text-black font-semibold whitespace-nowrap">
                          Tanggal : <span className="font-normal">{formatDateIndonesian(submission.tanggal)}</span>
                        </div>
                      </div>
                      <VoucherOnlineQr submission={submission} size={46} />
                    </div>
                  </div>

                  <div className="border border-black bg-white py-1 text-center font-bold text-xs sm:text-sm uppercase tracking-wider mb-2">
                    BUKTI PENGELUARAN KAS / BANK
                  </div>

                  <div className="border border-black p-2 text-xs sm:text-sm grid grid-cols-[140px_10px_1fr] gap-y-1 mb-2 font-sans">
                    <span className="font-semibold text-black">Dibayarkan Kepada</span>
                    <span>:</span>
                    <span className="font-bold">{submission.dibayarkanKepada}</span>

                    {submission.isPettyCash && (
                      <>
                        <span className="font-semibold text-black">Pemegang Petty Cash</span>
                        <span>:</span>
                        <span className="font-bold text-violet-800">{submission.pettyCashCustodian}</span>
                      </>
                    )}

                    <span className="font-semibold text-black">Jenis Pengajuan</span>
                    <span>:</span>
                    <span>{submission.jenisPengajuan}</span>

                    <span className="font-semibold text-black">Kode</span>
                    <span>:</span>
                    <span className="font-mono">{submission.kode}</span>
                  </div>

                  <div className="voucher-table-wrapper w-full pr-[2px] pl-[1px] box-border mb-2">
                    <table className="voucher-table w-full border-collapse border-2 border-black text-xs sm:text-sm box-border">
                      <thead>
                        <tr className="bg-stone-100 border-b-2 border-black font-bold uppercase text-xs">
                          <th className="border-l-2 border-r-2 border-black p-1.5 text-left">JENIS PENGAJUAN</th>
                          <th className="border-r-2 border-black p-1.5 text-right w-44">JUMLAH</th>
                        </tr>
                      </thead>
                      <tbody>
                        {submission.items.map((item) => (
                          <tr key={item.id} className="border-b border-black">
                            <td className="border-l-2 border-r-2 border-black p-1.5 font-semibold">{formatDisplayItemTitle(item.item)}</td>
                            <td className="border-r-2 border-black p-1.5 text-right font-mono font-bold">
                              Rp <span className="float-right">{formatRupiah(item.total)}</span>
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t-2 border-b-2 border-black font-bold text-black bg-stone-50">
                          <td className="border-l-2 border-r-2 border-black p-1.5 uppercase">TOTAL</td>
                          <td className="border-r-2 border-black p-1.5 text-right font-mono font-bold">
                            Rp <span className="float-right">{formatRupiah(grandTotal)}</span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="border border-black p-1.5 bg-stone-50/50 text-xs sm:text-sm flex gap-2 mb-2">
                    <span className="font-bold shrink-0">Terbilang :</span>
                    <span className="italic font-medium">"{numberToTerbilang(grandTotal)}"</span>
                  </div>

                  {/* Note column on F1 (Eco 1-Page): Below Terbilang, Above Signatures with spacing */}
                  <div className="border border-black p-1.5 bg-stone-50/30 text-xs flex items-start gap-2 mb-2.5 min-h-[26px]">
                    <span className="font-bold text-black shrink-0">Note :</span>
                    <span className="text-stone-800 font-sans leading-tight whitespace-pre-wrap break-words flex-1">
                      {submission.notes && submission.notes.trim() !== '' ? formatDisplayNoteText(submission.notes) : '\u00A0'}
                    </span>
                  </div>

                  {/* Cicilan / Pembayaran Bertahap Block (if applicable) */}
                  <CicilanBreakdownBlock submission={submission} grandTotal={grandTotal} density="compact" />
                </div>

                <div className="pt-1.5">
                  {/* 4 Signers: Strict Proportional Flexbox / Grid Table or Line layout */}
                  <F1SignaturesBlock
                    signers={f1Signers}
                    style={signatureTableStyle}
                    isCompact={true}
                  />
                </div>
              </div>

              {/* Center Divider Line (Exact Middle between F1 and F2, no text) */}
              <div className="w-full border-t-2 border-dashed border-stone-400 my-3 shrink-0" />

              {/* Bottom Half (50%): F2 (FORMULIR PENGAJUAN DANA) or Space Kosong */}
              {showF2 ? (
                <div className="w-full border-[1.5px] border-black p-4 bg-white text-xs sm:text-sm flex-1 flex flex-col justify-between box-border overflow-hidden">
                  <div>
                    <div className="flex justify-between items-start mb-3">
                      <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={voucherCompanyMeta.name} logoUrl={effectiveLogoUrl} />
                      <div className="flex flex-col items-end">
                        <div className="border border-black px-3 py-1 font-bold text-xs text-black bg-stone-50 mb-1 font-mono">
                          {submission.kode}
                        </div>
                        <div className="text-xs text-black font-semibold whitespace-nowrap">
                          Tanggal : <span className="font-normal">{formatDateIndonesian(submission.tanggal)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="border border-black bg-[#D9D9D9] py-1 text-center font-bold text-xs sm:text-sm uppercase tracking-wider mb-2">
                      FORMULIR PENGAJUAN DANA
                    </div>

                    <div className="border border-black p-2 text-xs sm:text-sm grid grid-cols-[140px_10px_1fr] gap-y-1 mb-2 font-sans">
                      <span className="font-semibold text-black">Lokasi</span>
                      <span>:</span>
                      <span>{submission.lokasi}</span>

                      <span className="font-semibold text-black">Tanggal</span>
                      <span>:</span>
                      <span>{formatDateIndonesian(submission.tanggal)}</span>

                      <span className="font-semibold text-black">Jenis Pengajuan</span>
                      <span>:</span>
                      <span>{submission.jenisPengajuan}</span>

                      <span className="font-semibold text-black">Kode</span>
                      <span>:</span>
                      <span className="font-mono">{submission.kode}</span>
                    </div>

                    <div className="voucher-table-wrapper w-full pr-[2px] pl-[1px] box-border mb-2">
                      <table className="voucher-table w-full border-collapse border-2 border-black text-xs sm:text-sm table-fixed box-border">
                        <thead>
                          <tr className="bg-[#D9D9D9]/30 border-b-2 border-black font-bold uppercase text-xs">
                            <th className="border-l-2 border-r border-black p-1.5 text-center w-[5%]">NO</th>
                            <th className="border-r border-black p-1.5 text-left w-[41%]">ITEM DETIL</th>
                            <th className="border-r border-black p-1.5 text-center w-[8%]">VOL</th>
                            <th className="border-r border-black p-1.5 text-center w-[24%]">TOTAL (RP)</th>
                            <th className="border-r-2 border-black p-1.5 text-left w-[22%]">KET</th>
                          </tr>
                        </thead>
                        <tbody>
                          {submission.items.map((item, idx) => (
                            <tr key={item.id} className="border-b border-black align-top">
                              <td className="border-l-2 border-r border-black p-1.5 text-center font-mono">{idx + 1}</td>
                              <td className="border-r border-black p-1.5 font-semibold leading-tight">{item.item}</td>
                              <td className="border-r border-black p-1.5 text-center">{item.jumlahVolume || '-'}</td>
                              <td className="border-r border-black p-1.5 text-right font-mono font-bold">
                                {formatRupiah(item.total)}
                              </td>
                              <td className="border-r-2 border-black p-1.5 text-xs italic">{item.keterangan || '-'}</td>
                            </tr>
                          ))}
                          <tr className="border-t-2 border-b-2 border-black font-bold bg-stone-50">
                            <td colSpan={3} className="border-l-2 border-r border-black p-1.5 text-center uppercase">TOTAL PENYERAHAN</td>
                            <td className="border-r border-black p-1.5 text-right font-mono font-bold">{formatRupiah(grandTotal)}</td>
                            <td className="border-r-2 border-black p-1.5"></td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div>
                    <F2SignaturesBlock
                      signers={f2Signers}
                      style={signatureTableStyle}
                      showApproved={f2ApprovedBy !== 'none'}
                      isCompact={true}
                    />

                    {submission.notes && (
                      <div className="mt-1 text-xs">
                        <span className="font-bold block uppercase text-black mb-0.5">NOTE :</span>
                        <div className="border border-black p-1.5 text-stone-800 bg-stone-50/30 font-sans leading-tight">
                          {formatDisplayNoteText(submission.notes)}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="w-full border-2 border-dashed border-stone-250 rounded-lg flex-1 flex items-center justify-center print:border-none print:bg-transparent text-center">
                  <span className="text-xs text-stone-400 font-mono font-medium italic print:hidden">
                    Space Kosong 50% (Bagian Bawah Halaman A4 Biarkan Kosong)
                  </span>
                </div>
              )}
            </div>
          </PageScaleWrapper>
        )}

        {/* ================= PAGE: LEMBAR RINCIAN PEMBAYARAN BERTAHAP / CICILAN ================= */}
        {(activeTab === 'lembar_cicilan' || (activeTab === 'both' && includeCicilanInBoth)) && isCicilan && (
          <>
            {activeTab === 'both' && (
              <div className="w-[210mm] border-t-2 border-dashed border-amber-300 py-2 print:hidden flex justify-center">
                <span className="text-xs bg-amber-50 text-amber-800 px-3 py-1 rounded-full font-bold">
                  LEMBAR RINCIAN PEMBAYARAN BERTAHAP / CICILAN
                </span>
              </div>
            )}
            <CicilanSheetContent
              submission={submission}
              grandTotal={grandTotal}
              f1Signers={f1Signers}
              signatureTableStyle={signatureTableStyle}
              userProfile={userProfile}
              effectiveLogoUrl={effectiveLogoUrl}
              isLastPage={activeTab === 'lembar_cicilan' || !hasMoreAfterCicilan}
            />
          </>
        )}

        {/* ================= PAGE: SLIP GAJI KARYAWAN ================= */}
        {(activeTab === 'slip_gaji' || (activeTab === 'both' && includeSalarySlipInAll)) && isSalarySubmission && (() => {
          const sd = submission.salaryDetails || {};
          const namaKaryawan = sd.namaKaryawan || submission.dibayarkanKepada;
          const nikJabatan = sd.nikJabatan || 'Staff / Karyawan';
          const periodeBulan = sd.periodeBulan || 'Bulan Berjalan';
          
          const gajiPokok = sd.gajiPokok !== undefined ? sd.gajiPokok : grandTotal;
          const tunjJabatan = sd.tunjanganJabatan || 0;
          const tunjOps = sd.tunjanganOperasional || 0;
          const makanTrans = sd.uangMakanTransport || 0;
          const bonus = sd.bonusInsentif || 0;
          
          const potBpjs = sd.potonganBpjs || 0;
          const potPajak = sd.potonganPajak || 0;
          const potLain = sd.potonganLain || 0;
          const ketPot = sd.keteranganPotongan || '';

          const totalPenerimaan = gajiPokok + tunjJabatan + tunjOps + makanTrans + bonus;
          const totalPotongan = potBpjs + potPajak + potLain;
          const gajiBersih = sd.totalGajiBersih !== undefined ? sd.totalGajiBersih : (totalPenerimaan - totalPotongan);

          return (
            <>
              {activeTab === 'both' && (
                <div className="w-[210mm] border-t-2 border-dashed border-amber-300 py-2 print:hidden flex justify-center">
                  <span className="text-xs bg-amber-50 text-amber-800 px-3 py-1 rounded-full font-bold">SLIP GAJI KARYAWAN</span>
                </div>
              )}
              <PageScaleWrapper isLandscape={false} isLastPage={activeTab === 'slip_gaji' || !hasMoreAfterSalarySlip}>
                <div className="w-[210mm] max-w-full print:!w-full print:!max-w-full min-h-[297mm] print:!min-h-0 print:!h-auto print:!max-h-[288mm] bg-white p-[15mm] border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none print:!py-[8mm] print:!px-[12mm] print:!m-0 page-break box-border">
                  
                  {/* Header */}
                  <div className="flex justify-between items-start mb-6 border-b border-black pb-4">
                    <NusantaraLogo size="md" imgClassName={VOUCHER_LOGO_IMG_CLASS} className="items-start text-left" companyName={voucherCompanyMeta.name} logoUrl={effectiveLogoUrl} />
                    <div className="text-right">
                      <div className="text-xs font-mono font-bold text-stone-700">REF / VOUCHER: {submission.kode}</div>
                      <div className="text-xs text-stone-600 mt-1">TANGGAL: {formatDateIndonesian(submission.tanggal)}</div>
                    </div>
                  </div>

                  {/* Title Banner */}
                  <div className="border-[2px] border-black bg-stone-100 py-2.5 text-center mb-6">
                    <h1 className="text-base font-bold text-black uppercase tracking-wider font-sans">
                      SLIP GAJI KARYAWAN
                    </h1>
                  </div>

                  {/* Details Grid */}
                  <div className="border border-black p-4 mb-6 bg-stone-50/50 text-xs font-sans">
                    <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
                      <div className="grid grid-cols-[110px_10px_1fr]">
                        <span className="font-semibold text-stone-700">Nama Karyawan</span>
                        <span>:</span>
                        <span className="font-bold text-black">{namaKaryawan}</span>
                      </div>
                      <div className="grid grid-cols-[110px_10px_1fr]">
                        <span className="font-semibold text-stone-700">NIK / Jabatan</span>
                        <span>:</span>
                        <span className="font-bold text-stone-900">{nikJabatan}</span>
                      </div>
                      <div className="grid grid-cols-[110px_10px_1fr]">
                        <span className="font-semibold text-stone-700">Periode Gaji</span>
                        <span>:</span>
                        <span className="font-medium text-stone-900">{periodeBulan}</span>
                      </div>
                      <div className="grid grid-cols-[110px_10px_1fr]">
                        <span className="font-semibold text-stone-700">Metode Bayar</span>
                        <span>:</span>
                        <span className="font-bold text-emerald-800">{submission.dibayarkanDengan} ({submission.status || 'Lunas'})</span>
                      </div>
                    </div>
                  </div>

                  {/* Tables for Penerimaan & Potongan */}
                  <div className={totalPotongan > 0 ? "grid grid-cols-2 gap-4 mb-6" : "mb-6"}>
                    {/* Penerimaan */}
                    <div className="border border-black">
                      <div className="bg-stone-200 border-b border-black py-2 px-3 font-bold text-xs uppercase text-center text-black">
                        PENERIMAAN ( + )
                      </div>
                      <table className="w-full text-xs">
                        <tbody className="divide-y divide-stone-200">
                          <tr>
                            <td className="py-2 px-3 text-stone-700">Gaji Pokok</td>
                            <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(gajiPokok)}</td>
                          </tr>
                          {tunjJabatan > 0 && (
                            <tr>
                              <td className="py-2 px-3 text-stone-700">Tunjangan Jabatan</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(tunjJabatan)}</td>
                            </tr>
                          )}
                          {tunjOps > 0 && (
                            <tr>
                              <td className="py-2 px-3 text-stone-700">Tunjangan Operasional</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(tunjOps)}</td>
                            </tr>
                          )}
                          {makanTrans > 0 && (
                            <tr>
                              <td className="py-2 px-3 text-stone-700">Uang Makan & Transport</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(makanTrans)}</td>
                            </tr>
                          )}
                          {bonus > 0 && (
                            <tr>
                              <td className="py-2 px-3 text-stone-700">Bonus / Insentif</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(bonus)}</td>
                            </tr>
                          )}
                        </tbody>
                        <tfoot>
                          <tr className="bg-stone-100 font-bold border-t border-black">
                            <td className="py-2.5 px-3 uppercase text-[10px]">Total Penerimaan</td>
                            <td className="py-2.5 px-3 text-right font-mono text-xs text-black">Rp {formatRupiah(totalPenerimaan)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    {/* Potongan (Only displayed if totalPotongan > 0) */}
                    {totalPotongan > 0 && (
                      <div className="border border-black">
                        <div className="bg-stone-200 border-b border-black py-2 px-3 font-bold text-xs uppercase text-center text-black">
                          POTONGAN ( - )
                        </div>
                        <table className="w-full text-xs">
                          <tbody className="divide-y divide-stone-200">
                            {potBpjs > 0 && (
                              <tr>
                                <td className="py-2 px-3 text-stone-700">BPJS Ketenagakerjaan / Kesehatan</td>
                                <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(potBpjs)}</td>
                              </tr>
                            )}
                            {potPajak > 0 && (
                              <tr>
                                <td className="py-2 px-3 text-stone-700">Pajak Penghasilan (PPh 21)</td>
                                <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(potPajak)}</td>
                              </tr>
                            )}
                            {potLain > 0 && (
                              <tr>
                                <td className="py-2 px-3 text-stone-700">
                                  Potongan Lain {ketPot ? `(${ketPot})` : ''}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-semibold">Rp {formatRupiah(potLain)}</td>
                              </tr>
                            )}
                          </tbody>
                          <tfoot>
                            <tr className="bg-stone-100 font-bold border-t border-black">
                              <td className="py-2.5 px-3 uppercase text-[10px]">Total Potongan</td>
                              <td className="py-2.5 px-3 text-right font-mono text-xs text-rose-800">Rp {formatRupiah(totalPotongan)}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Total Gaji Bersih Banner */}
                  <div className="border-[2px] border-black p-4 mb-8 bg-stone-50 flex justify-between items-center">
                    <div>
                      <span className="block text-xs font-bold text-stone-700 uppercase tracking-wider">TOTAL GAJI BERSIH (TAKE HOME PAY)</span>
                      <span className="text-[11px] italic text-stone-600 mt-1 block">Terbilang: "{numberToTerbilang(gajiBersih)}"</span>
                    </div>
                    <div className="text-xl font-black font-mono text-black">
                      Rp {formatRupiah(gajiBersih)}
                    </div>
                  </div>

                  {/* Signatures Row - Only Staff Keuangan as requested */}
                  <div className="flex justify-end mt-16 text-center text-xs pr-8">
                    <div>
                      <p className="text-stone-600 font-medium mb-16">Disetujui / Keuangan,</p>
                      <p className="font-bold border-b border-black pb-0.5 inline-block px-8">
                        {submission.dibuatOleh || 'Nur Wahyudi'}
                      </p>
                      <p className="text-[10px] text-stone-500 mt-1">Staff Keuangan HO</p>
                    </div>
                  </div>

                </div>
              </PageScaleWrapper>
            </>
          );
        })()}

        {/* ================= PAGE: FORMULIR SPPD RESMI & LEMBAR VISUM ================= */}
        {(activeTab === 'sppd_sheet' || (activeTab === 'both' && includeSppdInBoth)) && effectiveSppdRecord && (
          <div className="w-full flex flex-col items-center">
            {activeTab === 'both' && (
              <div className="w-[210mm] border-t-2 border-dashed border-amber-400 py-2 print:hidden flex justify-center">
                <span className="text-xs bg-amber-100 text-amber-900 px-3 py-1 rounded-full font-bold">
                  HALAMAN SPPD RESMI &amp; VISUM PERJALANAN DINAS
                </span>
              </div>
            )}
            <SppdSheetContent sppd={effectiveSppdRecord} includeVisum={true} isLastPage={activeTab === 'sppd_sheet' || !hasMoreAfterSppd} />
          </div>
        )}

        {/* ================= PAGE: HASIL PEMETAAN AKUN ACCURATE (PDF OPSI 2 - PER KATEGORI) ================= */}
        {(activeTab === 'accurate_mapping' || (activeTab === 'both' && includeAccurateInBoth)) && accurateMappingData && (
          <div className="w-full flex flex-col items-center">
            {activeTab === 'both' && (
              <div className="w-full max-w-[210mm] border-t-2 border-dashed border-emerald-400 py-2 print:hidden flex justify-center">
                <span className="text-xs bg-emerald-100 text-emerald-900 px-3 py-1 rounded-full font-bold">
                  PEMETAAN AKUN ACCURATE &bull; FORMAT OPSI 2 (PER KATEGORI, URUT WAKTU)
                </span>
              </div>
            )}
            <AccurateCategoryReportPages
              companyName={accurateMappingData.companyName}
              reportTitle={accurateMappingData.reportTitle}
              period={accurateMappingData.period}
              kasAccountCode={accurateMappingData.kasAccountCode}
              kasAccountName={accurateMappingData.kasAccountName}
              custodianName={accurateMappingData.custodianName}
              mappedAt={accurateMappingData.mappedAt}
              submissionCode={submission.kode}
              transactions={accurateMappingData.transactions}
              drivePdfUrl={accurateMappingData.drivePdfUrl}
              drivePdfName={accurateMappingData.drivePdfName}
              onEditMapping={
                onNavigateToPettyCashMapping
                  ? () => onNavigateToPettyCashMapping(submission)
                  : undefined
              }
              isLastPage={activeTab === 'accurate_mapping' || !hasMoreAfterAccurate}
              isSharedView={isSharedView}
            />
          </div>
        )}

        {/* Loading state indicator on screen only */}
        {isLoadingPages && (
          <div className="w-[210mm] min-h-[140mm] bg-white border border-stone-250 shadow-md rounded-xl p-8 flex flex-col items-center justify-center gap-3 print:hidden">
            <Loader2 size={36} className="animate-spin text-amber-500" />
            <span className="text-sm font-semibold text-stone-700">Mempersiapkan Lembar Lampiran Pendukung Transaksi...</span>
            <span className="text-xs text-stone-400 font-mono animate-pulse">{loadingProgress}</span>
          </div>
        )}

        {/* Error state indicator on screen only */}
        {loadError && (
          <div className="w-[210mm] min-h-[100mm] bg-rose-50 border border-rose-250 rounded-xl p-8 flex flex-col items-center justify-center gap-3 print:hidden shadow-xs">
            <Cloud size={36} className="text-rose-500" />
            <span className="text-sm font-bold text-rose-800 text-center">{loadError}</span>
            <p className="text-xs text-rose-600 text-center max-w-lg mb-2 leading-relaxed">
              Sesi koneksi Google Drive Anda kemungkinan sudah kedaluwarsa (berlaku maksimum 60 menit semenjak login terakhir demi keamanan Google), atau berkas tidak diatur agar dapat diakses oleh publik. Silakan sambungkan kembali.
            </p>
            <button
              onClick={async () => {
                try {
                  setIsLoadingPages(true);
                  setLoadError('');
                  setLoadingProgress('Menghubungkan ke Google Drive...');
                  const res = await googleDriveLogin();
                  if (res && res.accessToken) {
                    setReloadTrigger(prev => prev + 1);
                  } else {
                    throw new Error('Gagal mendapatkan token akses baru.');
                  }
                } catch (err: any) {
                  setLoadError(`Gagal menyambungkan kembali Google Drive: ${err?.message || err}`);
                } finally {
                  setIsLoadingPages(false);
                }
              }}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-2 shadow-xs cursor-pointer"
            >
              <Cloud size={14} />
              Sambungkan Ulang Google Drive
            </button>
          </div>
        )}

        {/* ================= PAGE 3+: LAMPIRAN DOKUMEN BUKTI (DYNAMIC SEVERAL PAGES) ================= */}
        {(activeTab === 'both' || activeTab === 'lampiran' || activeTab === 'pengeluaran') && !isLoadingPages && visiblePages.map((page, idx) => {
          const fileObj = attachmentFiles[page.fileIndex];
          const fileLabel = fileObj?.customLabel ? fileObj.customLabel
                          : fileObj?.isBuktiPembayaran ? 'Bukti Bayar'
                          : fileObj?.docType === 'po' ? 'PO'
                          : fileObj?.docType === 'lhv' ? 'LHV'
                          : fileObj?.docType === 'draft_survei' ? 'Survei'
                          : fileObj?.docType === 'bill_of_lading' ? 'Bill of Lading'
                          : fileObj?.docType === 'cargo_manifest' ? 'Cargo'
                          : fileObj?.docType === 'cow_coa_ds_bongkar' ? 'COW & COA DS Bongkar'
                          : fileObj?.docType === 'bukti_pembayaran_batubara' ? 'P.Batubara'
                          : fileObj?.docType === 'bukti_shipment_tongkang_founder' ? 'S.Tongkang'
                          : fileObj?.docType === 'bukti_pajak_trader_founder' ? 'Pajak Trader'
                          : fileObj?.docType === 'petty_cash_report' ? 'LPJ Petty Cash'
                          : fileObj?.docType === 'merged_all' ? 'Gabungan Dokumen Utama'
                          : `Lampiran B${page.fileIndex + 1}`;

          const isLandscape = false;

          return (
            <React.Fragment key={page.id}>
              {/* Divider for Screen View, hidden during printing */}
              {activeTab === 'both' && (
                <div className={`${isLandscape ? 'w-[297mm]' : 'w-[210mm]'} border-t-2 border-dashed border-stone-300 py-3 print:hidden flex justify-center transition-all duration-200`}>
                  <span className="text-xs bg-stone-100 text-[#917118] px-3 py-1 rounded-full font-semibold uppercase font-mono">
                    BATAS HALAMAN {fileLabel.toUpperCase()} (PAGE BREAK - {isLandscape ? 'LANDSCAPE' : 'PORTRAIT'})
                  </span>
                </div>
              )}

              <PageScaleWrapper isLandscape={isLandscape} isLastPage={idx === visiblePages.length - 1} isImagePage={true}>
                {/* Responsive container matching orientation format on screen & print */}
                <div 
                  className={`bg-white border border-stone-250 shadow-md rounded-xl print:shadow-none print:border-none print:rounded-none print:!p-0 print:!m-0 page-break is-image-page relative overflow-hidden bg-stone-50/10 flex items-center justify-center transition-all duration-200 ${
                    isLandscape 
                      ? 'w-[297mm] min-h-[210mm] h-[210mm] print-landscape' 
                      : 'w-[210mm] min-h-[297mm] h-[297mm] print-portrait'
                  }`}
                >
                  {/* Floating Action for Hiding / Deleting / Rotating Page from PDF Print */}
                  {!isSharedView && (
                    <div className="absolute top-4 right-4 flex gap-2 z-20 print:hidden">
                      <button
                        type="button"
                        onClick={() => {
                          setPageRotations(prev => ({ ...prev, [page.id]: ((prev[page.id] || 0) + 90) % 360 }));
                        }}
                        className="bg-blue-600 hover:bg-blue-700 text-white font-sans font-bold text-[11px] px-3 py-1.5 rounded-xl flex items-center gap-1.5 shadow-md border border-blue-500 transition-all cursor-pointer hover:scale-105 active:scale-95"
                        title="Putar Halaman"
                      >
                        <RotateCw size={13} />
                        <span>Putar Halaman</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeletedPageIds(prev => [...prev, page.id]);
                        }}
                        className="bg-rose-600 hover:bg-rose-700 text-white font-sans font-bold text-[11px] px-3 py-1.5 rounded-xl flex items-center gap-1.5 shadow-md border border-rose-500 transition-all cursor-pointer hover:scale-105 active:scale-95"
                        title="Hapus Halaman Ini"
                      >
                        <Trash2 size={13} />
                        <span>Hapus Halaman</span>
                      </button>
                    </div>
                  )}

                  {page.isPlaceholder && page.fileId ? (
                    <div className="w-full h-full relative flex flex-col items-center justify-between bg-stone-100 overflow-hidden">
                    {/* Native Google Drive Embedded Viewer */}
                    <div 
                      className="absolute inset-0 m-auto flex items-center justify-center transition-all duration-300" 
                      style={{ 
                        transform: `rotate(${pageRotations[page.id] || 0}deg) scale(${(pageRotations[page.id] || 0) % 180 !== 0 ? 210/297 : 1})`,
                        width: '100%',
                        height: '100%'
                      }}
                    >
                      {/* Top Warning Ribbon with Direct Access & Account Lock */}
                      <div className="absolute top-0 left-0 right-0 bg-stone-900/90 text-white px-4 py-2 text-xs font-sans font-bold flex items-center justify-between gap-2 z-20 print:hidden shadow-sm backdrop-blur-xs">
                        <div className="flex items-center gap-2 truncate">
                          <Lock size={14} className="text-[#D4AF37] shrink-0" />
                          <span className="truncate text-[11px] text-stone-200">
                            Google Drive Resmi: <strong className="text-amber-400">{maskLockedAccountLabel(getMasterDriveEmail(), 'Master Drive NMSA (Terkunci)')}</strong>
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={`https://drive.google.com/file/d/${page.fileId}/view?usp=sharing`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer shadow-xs"
                            title="Buka atau unduh berkas lampiran langsung di Google Drive"
                          >
                            <ExternalLink size={12} />
                            <span>Buka / Unduh Berkas</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => triggerReplaceFile(page.fileIndex)}
                            disabled={page.fileId ? isReplacingFile[page.fileId] : false}
                            className="bg-emerald-700 hover:bg-emerald-800 text-white px-2.5 py-1 rounded-lg text-[11px] font-bold transition flex items-center gap-1 cursor-pointer shadow-xs"
                            title="Unggah ulang berkas baru ke Master Google Drive"
                          >
                            <Upload size={12} />
                            <span>Unggah Ulang</span>
                          </button>
                        </div>
                      </div>

                      <iframe
                        src={`https://drive.google.com/file/d/${page.fileId}/preview`}
                        className="w-full h-full border-0 z-0 bg-stone-50"
                        allow="autoplay"
                        referrerPolicy="no-referrer"
                      />
                    </div>

                    {/* Floating Controls Overlay specifically configured for quick sync, replace, and manual copy overrides */}
                    <div className="absolute bottom-4 left-4 right-4 bg-stone-900/95 hover:bg-stone-950 text-white rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-xl backdrop-blur-md z-10 print:hidden transition-all duration-150 border border-stone-800">
                      <div className="flex items-center gap-2">
                        <div className="p-1.5 bg-amber-500/10 border border-amber-500/35 rounded-lg text-[#D4AF37]">
                          <Cloud size={14} />
                        </div>
                        <div className="text-left">
                          <p className="text-[10px] font-extrabold tracking-wide uppercase text-stone-300">Pratinjau Langsung Google Drive</p>
                          <p className="text-[9px] text-stone-400 font-medium">Jika file tidak muncul karena berbeda akun, klik "Unggah Berkas Baru" atau "Salin ke GDrive Saya".</p>
                        </div>
                      </div>

                      {(() => {
                        const file = attachmentFiles[page.fileIndex];
                        const url = file?.url || '';
                        const copying = isCopying[page.fileId!];
                        const replacing = page.fileId ? isReplacingFile[page.fileId] : false;

                        return (
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => triggerReplaceFile(page.fileIndex)}
                              disabled={replacing}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-stone-700 text-white font-extrabold rounded-lg text-[10px] transition flex items-center gap-1.5 cursor-pointer shadow-sm"
                              title="Pilih berkas baru dari komputer/HP untuk mengganti lampiran ini"
                            >
                              {replacing ? (
                                <>
                                  <Loader2 size={11} className="animate-spin text-white" />
                                  <span>Mengunggah...</span>
                                </>
                              ) : (
                                <>
                                  <Upload size={11} className="text-white" />
                                  <span>Unggah Berkas Baru</span>
                                </>
                              )}
                            </button>

                            <button
                              onClick={handleConnectDriveFromWarning}
                              disabled={isConnectingDrive}
                              className="px-3 py-1.5 bg-stone-800 hover:bg-stone-750 text-white font-bold rounded-lg text-[10px] transition cursor-pointer flex items-center gap-1.5"
                            >
                              <RefreshCw size={11} className={isConnectingDrive ? 'animate-spin' : ''} />
                              Ganti Akun
                            </button>

                            <button
                              onClick={() => handleCopyFileToMyDrive(url, file.name)}
                              disabled={copying}
                              className="px-3 py-1.5 bg-[#D4AF37] hover:bg-[#Bca031] disabled:bg-stone-700 text-stone-950 font-extrabold rounded-lg text-[10px] transition flex items-center gap-1.5 cursor-pointer"
                            >
                              {copying ? (
                                <>
                                  <Loader2 size={11} className="animate-spin text-stone-950" />
                                  Menyalin...
                                </>
                              ) : (
                                <>
                                  <Cloud size={11} className="text-stone-950" />
                                  Salin ke GDrive Saya
                                </>
                              )}
                            </button>
                            
                            <a
                              href={`https://drive.google.com/file/d/${page.fileId}/view`}
                              target="_blank"
                              rel="noreferrer"
                              className="px-3 py-1.5 bg-stone-800 hover:bg-stone-750 text-white font-bold rounded-lg text-[10px] transition flex items-center gap-1.5 cursor-pointer no-underline"
                            >
                              Buka di Tab Baru ↗
                            </a>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                ) : page.isPlaceholder ? (
                  <div className="flex flex-col items-center justify-center text-center p-8 max-w-xl animate-fade-in">
                    {/* Modern Secure Lock Badge */}
                    <div className="relative mb-6">
                      <div className="absolute inset-0 bg-[#D4AF37]/10 rounded-full blur-xl opacity-60 animate-pulse"></div>
                      <div className="relative h-20 w-20 rounded-full bg-stone-50 border border-stone-200 flex items-center justify-center shadow-xs">
                        <div className="h-16 w-16 rounded-full bg-amber-50/50 border border-amber-100 flex items-center justify-center">
                          <Lock className="text-[#917118] w-7 h-7" />
                        </div>
                      </div>
                    </div>

                    <h4 className="text-base font-bold text-stone-900 tracking-wide uppercase mb-1">
                      Lampiran Dokumen: {fileLabel}
                    </h4>
                    <span className="text-[10px] text-stone-500 font-mono mb-6 bg-stone-100 border border-stone-200 px-3 py-1 rounded-full max-w-sm truncate inline-block">
                      {page.fileName}
                    </span>

                    {/* Classy Corporate Notification Box */}
                    <div className="bg-white border border-stone-250 border-t-4 border-t-[#D4AF37] rounded-2xl p-6 text-left max-w-md shadow-sm space-y-4">
                      <div className="flex items-start gap-3">
                        <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-xl text-[#917118] shrink-0 mt-0.5">
                          <ShieldAlert size={18} />
                        </div>
                        <div className="space-y-1">
                          <h5 className="text-[11px] font-extrabold text-stone-900 tracking-wide uppercase">
                            Proteksi Dokumen Google Drive
                          </h5>
                          <p className="text-[11px] text-stone-600 leading-relaxed">
                            Akun aktif Anda saat ini belum memiliki hak akses langsung atau otorisasi penuh untuk menampilkan berkas ini dari pihak pengunggah asal.
                          </p>
                        </div>
                      </div>

                      <div className="bg-stone-50 rounded-xl p-3.5 border border-stone-200 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <div className="w-1.5 h-1.5 rounded-full bg-[#D4AF37]"></div>
                          <span className="text-[9px] font-bold uppercase tracking-wider text-stone-500 font-mono">Langkah Solusi</span>
                        </div>
                        <p className="text-[11px] text-stone-600 leading-relaxed font-medium">
                          Silakan tautkan akun Google Drive Anda atau lakukan penyalinan berkas secara instan ke Drive pribadi Anda demi kenyamanan pratinjau dan pencetakan dokumen.
                        </p>
                      </div>

                      {/* Action Interface */}
                      {(() => {
                        const file = attachmentFiles[page.fileIndex];
                        const url = file?.url || '';
                        const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
                        const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
                        const fileId = (dMatch && dMatch[1]) || (idMatch && idMatch[1]);
                        const copying = fileId ? isCopying[fileId] : false;
                        const replacing = fileId ? isReplacingFile[fileId] : false;

                        return (
                          <div className="pt-3 border-t border-stone-150 flex flex-col gap-2">
                            <button
                              type="button"
                              onClick={() => triggerReplaceFile(page.fileIndex)}
                              disabled={replacing}
                              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-stone-300 text-white font-extrabold rounded-xl text-xs transition duration-150 shadow-3xs cursor-pointer"
                            >
                              {replacing ? (
                                <>
                                  <Loader2 size={14} className="animate-spin text-white" />
                                  <span>Mengunggah Berkas Baru...</span>
                                </>
                              ) : (
                                <>
                                  <Upload size={14} className="text-white" />
                                  <span>Unggah Ulang / Ganti Berkas Lampiran Ini</span>
                                </>
                              )}
                            </button>

                            <button
                              onClick={handleConnectDriveFromWarning}
                              disabled={isConnectingDrive}
                              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-stone-900 hover:bg-stone-850 disabled:bg-stone-300 text-white font-extrabold rounded-xl text-xs transition duration-150 shadow-3xs cursor-pointer"
                            >
                              <Cloud size={14} className="text-[#D4AF37]" />
                              <span>{isConnectedToDrive ? 'Ganti Otorisasi Google Drive' : 'Hubungkan Akun Google Drive'}</span>
                            </button>

                            {fileId && (
                              <button
                                onClick={() => handleCopyFileToMyDrive(url, file.name)}
                                disabled={copying}
                                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-[#D4AF37] hover:bg-[#Bca031] disabled:bg-stone-200 disabled:text-stone-400 text-stone-900 font-extrabold rounded-xl text-xs transition duration-150 shadow-3xs cursor-pointer"
                              >
                                {copying ? (
                                  <>
                                    <Loader2 size={13} className="animate-spin text-stone-900" />
                                    <span>Menyalin Dokumen...</span>
                                  </>
                                ) : (
                                  <>
                                    <Cloud size={13} className="text-stone-900" />
                                    <span>Salin ke GDrive Saya & Tampilkan</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                ) : (
                  <div 
                    className="absolute inset-0 m-auto flex items-center justify-center transition-all duration-300 print:!relative print:!transform-none print:!w-full print:!h-full" 
                    style={{ 
                      transform: `rotate(${pageRotations[page.id] || 0}deg) scale(${(pageRotations[page.id] || 0) % 180 !== 0 ? 210/297 : 1})`,
                      width: '100%',
                      height: '100%'
                    }}
                  >
                    <img
                      src={page.dataUrl}
                      alt={page.fileName}
                      className="w-full h-full object-contain print:!w-full print:!h-full print:!object-contain print:!block"
                    />
                  </div>
                )}
              </div>
              </PageScaleWrapper>
            </React.Fragment>
          );
        })}

          </div>
        );
      })()}

      {/* Styled inline media-print stylesheet to dynamically align perfectly fit elements */}
      <style>{`
        @media print {
          *, *::before, *::after {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
          }
          @page {
            size: A4 portrait;
            margin: 0mm;
          }
          @page image-page {
            size: A4 portrait;
            margin: 0mm;
          }
          @page landscape-page {
            size: A4 landscape;
            margin: 0mm;
          }
          html, body, #app-root, main, #app-root > main {
            background-color: white !important;
            background: white !important;
            color: #000000 !important;
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            height: auto !important;
            display: block !important;
            box-shadow: none !important;
            border: none !important;
            -webkit-font-smoothing: antialiased !important;
            -moz-osx-font-smoothing: grayscale !important;
            text-rendering: geometricPrecision !important;
          }
          /* Typography sharpness & true black contrast */
          p, span, div, td, th, h1, h2, h3, h4, h5, h6 {
            -webkit-font-smoothing: antialiased !important;
            -moz-osx-font-smoothing: grayscale !important;
            text-rendering: geometricPrecision !important;
          }
          /* Razor-sharp image & barcode rendering */
          img, canvas, svg {
            image-rendering: -webkit-optimize-contrast !important;
            image-rendering: crisp-edges !important;
            image-rendering: high-quality !important;
          }
          /* Ensure wrapper elements do not carry external paddings/spacings in print content */
          .space-y-6, .space-y-8, .space-y-4, .space-y-2 {
            gap: 0 !important;
          }
          .space-y-6 > *, .space-y-8 > *, .space-y-4 > *, .space-y-2 > *,
          .space-y-6 > * + *, .space-y-8 > * + * {
            margin-top: 0 !important;
            margin-bottom: 0 !important;
            padding-top: 0 !important;
            padding-bottom: 0 !important;
            gap: 0 !important;
          }
          .print\\:hidden {
            display: none !important;
          }
          /* Reset screen scale and prevent rasterization blur */
          .origin-top-left,
          [style*="scale("] {
            transform: none !important;
          }
          /* Force solid black on voucher tables, signatures, and document text */
          .voucher-table, .voucher-table th, .voucher-table td,
          .signature-sub-table, .signature-sub-table th, .signature-sub-table td {
            color: #000000 !important;
            border-color: #000000 !important;
          }
          /* Ensure each form fits exactly on a single A4 page with balanced 8mm 12mm margins */
          .page-break {
            border: none !important;
            padding: 0 !important;
            margin: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            max-height: 290mm !important;
            overflow: hidden !important;
            box-sizing: border-box !important;
            box-shadow: none !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .page-break:not(.is-image-page) {
            padding: 8mm 12mm 8mm 12mm !important;
            max-height: 290mm !important;
          }
          .print-image-page-wrapper {
            page: image-page !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .print-image-page-wrapper.print-landscape-wrapper {
            page: landscape-page !important;
          }
          .page-break.is-image-page {
            page: image-page !important;
            width: 100% !important;
            max-width: 100% !important;
            height: 296mm !important;
            max-height: 296mm !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
          }
          .page-break.is-image-page.print-landscape {
            page: landscape-page !important;
            width: 100% !important;
            max-width: 100% !important;
            height: 209mm !important;
            max-height: 209mm !important;
          }
          .page-break.is-image-page img {
            width: 100% !important;
            height: 100% !important;
            object-fit: contain !important;
            object-position: center center !important;
            display: block !important;
            margin: 0 auto !important;
            max-width: 100% !important;
            max-height: 100% !important;
          }
          .company-logo-img {
            max-width: 100% !important;
            object-fit: contain !important;
          }
          .print-force-page-break {
            page-break-after: always !important;
            break-after: page !important;
          }
          /* Anti-blank-page: The last printed page must never force a page break */
          .page-break:last-child,
          .page-break:last-of-type,
          .print-force-page-break:last-child,
          .print-force-page-break:last-of-type,
          div:last-child > .print-force-page-break,
          div:last-child > .page-break,
          *:last-child > .print-force-page-break {
            page-break-after: avoid !important;
            break-after: avoid !important;
          }
          /* Ensure no cutoffs or overlapping content */
          table, tr, td, th {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
        }
      `}</style>

      {/* Hidden file input for direct file replacement */}
      <input
        type="file"
        ref={replaceFileInputRef}
        onChange={handleFileReplacementSelected}
        accept="image/*,application/pdf"
        className="hidden"
      />

    </div>
  );
};

/* 
 * =========================================================================
 * 🛑 CRITICAL PRINT LAYOUT ZONE - DO NOT MODIFY WITHOUT EXTREME CAUTION 🛑
 * =========================================================================
 * 
 * ATURAN PENTING (AGENT/AI):
 * 1. Jangan ubah struktur `@media print` style, PageScaleWrapper, atau
 *    penempatan CSS class seperti `print:hidden`, `print:!transform-none`.
 * 2. Layout cetakan A4 ini sangat rapuh jika ada perubahan orientasi,
 *    `absolute` vs `relative`, dan margin (terutama untuk iframe/img).
 * 3. Gambar lampiran (image pages) mengandalkan `.is-image-page` untuk
 *    menetapkan dimensi tinggi absolut saat dicetak.
 * 4. Jika ada perbaikan layout cetak, LAKUKAN HANYA PADA BAGIAN YANG 
 *    SPESIFIK (jangan hapus atau reset seluruh kelas Tailwind!).
 * 
 * =========================================================================
 */
