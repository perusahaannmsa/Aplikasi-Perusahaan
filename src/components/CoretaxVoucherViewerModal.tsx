import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Copy,
  Check,
  Building2,
  FileText,
  Receipt,
  Printer,
  ExternalLink,
  Loader2,
  AlertCircle,
  Plus,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { NpwpRecord, Submission } from '../types';
import {
  formatDateIndonesian,
  formatRupiah,
  isVendorOrCompanyMatch,
  numberToTerbilang,
  resolveVoucherCompanyMeta,
} from '../utils';
import { NusantaraLogo, VOUCHER_LOGO_IMG_CLASS } from './NusantaraLogo';
import { VoucherOnlineQr } from './PrintDocument';
import { F1SignaturesBlock } from './F1SignaturesBlock';
import {
  normalizeSignerCompanyId,
  resolveF1SignersForSubmission,
  resolveSignatureStyleForSubmission,
} from '../utils/companySigners';
import {
  getAllConnectedDriveTokens,
  getStoredGoogleDriveToken,
  invalidateDriveToken,
  triggerGoogleDriveAutoRefresh,
} from '../firebase';

interface CoretaxVoucherViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  submissions: Submission[];
  npwpRecords: NpwpRecord[];
  userProfile?: any;
  focusedSubmissionId?: string | null;
  onOpenFullPrint?: (sub: Submission) => void;
  onSaveNpwpRecords?: (
    records: NpwpRecord[]
  ) => Promise<{ firestoreSynced: boolean; error?: string }> | void;
}

interface InvoiceFileCandidate {
  name: string;
  url: string;
  docType?: string;
}

interface RenderedInvoicePage {
  id: string;
  fileName: string;
  pageNumber: number;
  dataUrl: string;
}

const NON_INVOICE_DOC_TYPES = new Set([
  'petty_cash_report',
  'merged_all',
  'po',
  'lhv',
  'draft_survei',
  'bill_of_lading',
  'cargo_manifest',
  'cow_coa_ds_bongkar',
  'bukti_pembayaran_batubara',
  'bukti_shipment_tongkang_founder',
  'bukti_pajak_trader_founder',
]);

const loadPdfJs = (): Promise<any> => {
  return new Promise((resolve, reject) => {
    if ((window as any).pdfjsLib) {
      resolve((window as any).pdfjsLib);
      return;
    }
    const existing = document.querySelector(
      'script[data-pdfjs-viewer="true"]'
    ) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve((window as any).pdfjsLib));
      existing.addEventListener('error', () => reject(new Error('Gagal memuat PDF.js')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.min.js';
    script.setAttribute('data-pdfjs-viewer', 'true');
    script.onload = () => {
      const pdfjsLib = (window as any).pdfjsLib;
      if (!pdfjsLib) {
        reject(new Error('PDF.js tidak tersedia'));
        return;
      }
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
      resolve(pdfjsLib);
    };
    script.onerror = () => reject(new Error('Gagal memuat pustaka PDF.js'));
    document.head.appendChild(script);
  });
};

const extractDriveFileId = (url?: string): string | null => {
  if (!url || typeof url !== 'string') return null;
  const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) return dMatch[1];
  const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) return idMatch[1];
  return null;
};

const getDrivePreviewUrl = (url: string): string => {
  const id = extractDriveFileId(url);
  if (id) return `https://drive.google.com/file/d/${id}/preview`;
  return url;
};

const calculateInvoiceDppLocal = (sub: Submission): number => {
  if (typeof sub.dppAmount === 'number' && sub.dppAmount > 0) {
    return sub.dppAmount;
  }
  const items = sub.items || [];
  const nonTaxItems = items.filter((i) => {
    const raw = (i.item || '').trim().toLowerCase();
    if (/^(ppn|pph|pajak|materai|bea\s*materai)/i.test(raw)) return false;
    if (raw.includes('pajak pertambahan nilai')) return false;
    if (raw.includes('pajak penghasilan')) return false;
    return true;
  });
  if (nonTaxItems.length > 0) {
    const sum = nonTaxItems.reduce((acc, curr) => acc + (Number(curr.total) || 0), 0);
    if (sum > 0) return sum;
  }
  if (typeof sub.invoiceAmount === 'number' && sub.invoiceAmount > 0) {
    return sub.invoiceAmount;
  }
  return items.reduce((acc, itm) => acc + (Number(itm.total) || 0), 0);
};

const formatMasaPajakIndonesian = (dateStr?: string): string => {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length < 2) return dateStr;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  if (isNaN(y) || isNaN(m)) return dateStr;
  const d = new Date(y, m, 1);
  return d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
};

/**
 * Ambil HANYA berkas Invoice / Tagihan milik voucher (tanpa F1, F2, Bukti Bayar, atau lampiran non-invoice)
 */
const extractInvoiceFilesOnly = (sub: Submission): InvoiceFileCandidate[] => {
  const pool: InvoiceFileCandidate[] = [];
  const seen = new Set<string>();

  const pushUnique = (item?: { url?: string; name?: string; docType?: string; isF1?: boolean; isF2?: boolean; isBuktiPembayaran?: boolean; dataUrl?: string; base64?: string }) => {
    if (!item) return;
    const resolvedUrl = (item.url || item.dataUrl || item.base64 || '').trim();
    const resolvedName = (item.name || 'Dokumen Invoice').trim();
    if (!resolvedUrl) return;
    if (item.isF1 || item.isF2 || item.isBuktiPembayaran) return;
    if (item.docType && NON_INVOICE_DOC_TYPES.has(item.docType)) return;

    const lowerName = resolvedName.toLowerCase();
    if (
      lowerName.startsWith('f1 -') ||
      lowerName.startsWith('f1_') ||
      lowerName.startsWith('f2 -') ||
      lowerName.startsWith('f2_') ||
      lowerName.includes('bukti bayar') ||
      lowerName.includes('bukti transfer') ||
      lowerName.includes('bukti_pembayaran') ||
      lowerName.includes('bukti pembayaran')
    ) {
      return;
    }

    const key = resolvedUrl || resolvedName;
    if (seen.has(key)) return;
    seen.add(key);
    pool.push({ url: resolvedUrl, name: resolvedName, docType: item.docType });
  };

  if (Array.isArray(sub.googleDriveFiles)) {
    sub.googleDriveFiles.forEach((f) => pushUnique(f));
  }
  if (Array.isArray(sub.files)) {
    sub.files.forEach((f) => pushUnique(f));
  }
  if (sub.googleDriveFileUrl) {
    pushUnique({
      url: sub.googleDriveFileUrl,
      name: sub.googleDriveFileName || 'Invoice Vendor',
    });
  }

  // Prioritaskan berkas yang eksplisit bertipe atau bernama Invoice / Tagihan / Faktur
  const explicitInvoices = pool.filter((f) => {
    const n = f.name.toLowerCase();
    return (
      f.docType === 'invoice_vendor' ||
      n.includes('invoice') ||
      n.includes('tagihan') ||
      n.includes('faktur') ||
      /\binv\b/.test(n) ||
      n.startsWith('inv-') ||
      n.startsWith('inv_')
    );
  });

  if (explicitInvoices.length > 0) return explicitInvoices;
  return pool;
};

const InvoiceFilePreviewCard: React.FC<{ file: InvoiceFileCandidate; idx: number }> = ({
  file,
  idx,
}) => {
  const [pages, setPages] = useState<RenderedInvoicePage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [useIframeFallback, setUseIframeFallback] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const fileId = useMemo(() => extractDriveFileId(file.url), [file.url]);
  const previewIframeUrl = useMemo(() => getDrivePreviewUrl(file.url), [file.url]);

  useEffect(() => {
    let isMounted = true;
    const objectUrls: string[] = [];

    const loadInvoiceContent = async () => {
      setIsLoading(true);
      setErrorMsg(null);
      setUseIframeFallback(false);
      setPages([]);

      try {
        const isDataOrBlob = file.url.startsWith('data:') || file.url.startsWith('blob:');
        const isPdfHint =
          /\.pdf(\?|$)/i.test(file.name) ||
          /\.pdf(\?|$)/i.test(file.url) ||
          file.url.startsWith('data:application/pdf');

        if (isDataOrBlob) {
          if (isPdfHint) {
            const pdfjsLib = await loadPdfJs();
            let pdfData: any = file.url;
            if (file.url.startsWith('data:application/pdf;base64,')) {
              const base64 = file.url.split(',')[1];
              const bin = atob(base64);
              const bytes = new Uint8Array(bin.length);
              for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
              pdfData = { data: bytes.buffer };
            }
            const pdf = await pdfjsLib.getDocument(pdfData).promise;
            const rendered: RenderedInvoicePage[] = [];
            for (let p = 1; p <= pdf.numPages; p++) {
              const page = await pdf.getPage(p);
              const viewport = page.getViewport({ scale: 2.2 });
              const canvas = document.createElement('canvas');
              const ctx = canvas.getContext('2d', { alpha: false });
              if (!ctx) continue;
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              await page.render({ canvasContext: ctx, viewport }).promise;
              rendered.push({
                id: `${file.name}-p${p}`,
                fileName: file.name,
                pageNumber: p,
                dataUrl: canvas.toDataURL('image/jpeg', 0.94),
              });
            }
            if (isMounted) setPages(rendered);
          } else {
            if (isMounted) {
              setPages([
                {
                  id: `${file.name}-img`,
                  fileName: file.name,
                  pageNumber: 1,
                  dataUrl: file.url,
                },
              ]);
            }
          }
          if (isMounted) setIsLoading(false);
          return;
        }

        if (!fileId) {
          if (isMounted) {
            setUseIframeFallback(true);
            setIsLoading(false);
          }
          return;
        }

        // Download blob from Google Drive via tokens or proxy
        const allTokens = getAllConnectedDriveTokens();
        const primaryToken = getStoredGoogleDriveToken();
        let fileBlob: Blob | null = null;

        for (const curToken of allTokens) {
          if (fileBlob) break;
          try {
            const res = await fetch(
              `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`,
              { headers: { Authorization: `Bearer ${curToken}` } }
            );
            if (res.ok) {
              fileBlob = await res.blob();
              break;
            }
            if (res.status === 401) {
              invalidateDriveToken(curToken);
              const fresh = await triggerGoogleDriveAutoRefresh('coretax-invoice-viewer', true).catch(() => null);
              if (fresh && fresh !== curToken) {
                const retry = await fetch(
                  `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`,
                  { headers: { Authorization: `Bearer ${fresh}` } }
                );
                if (retry.ok) {
                  fileBlob = await retry.blob();
                  break;
                }
              }
            }
          } catch (_) {}
        }

        if (!fileBlob) {
          const tokensParam =
            allTokens.length > 0 ? `&tokens=${encodeURIComponent(allTokens.join(','))}` : '';
          const proxyUrl = `/api/drive-proxy?id=${fileId}${
            primaryToken ? `&token=${encodeURIComponent(primaryToken)}` : ''
          }${tokensParam}`;
          const proxyRes = await fetch(proxyUrl, {
            headers: primaryToken ? { Authorization: `Bearer ${primaryToken}` } : {},
          });
          if (proxyRes.ok) {
            fileBlob = await proxyRes.blob();
          }
        }

        if (!fileBlob) {
          if (isMounted) {
            setUseIframeFallback(true);
            setIsLoading(false);
          }
          return;
        }

        const headerBytes = new Uint8Array(await fileBlob.slice(0, 5).arrayBuffer());
        const headerStr = String.fromCharCode(...headerBytes);
        const isActualPdf = headerStr.startsWith('%PDF') || fileBlob.type === 'application/pdf';
        const isImageBlob = fileBlob.type.startsWith('image/');

        if (isActualPdf) {
          const buf = await fileBlob.arrayBuffer();
          const pdfjsLib = await loadPdfJs();
          const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
          const rendered: RenderedInvoicePage[] = [];
          for (let p = 1; p <= pdf.numPages; p++) {
            const page = await pdf.getPage(p);
            const viewport = page.getViewport({ scale: 2.2 });
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d', { alpha: false });
            if (!ctx) continue;
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            await page.render({ canvasContext: ctx, viewport }).promise;
            rendered.push({
              id: `${fileId}-p${p}`,
              fileName: file.name,
              pageNumber: p,
              dataUrl: canvas.toDataURL('image/jpeg', 0.94),
            });
          }
          if (isMounted) setPages(rendered);
        } else if (isImageBlob || !isPdfHint) {
          const objUrl = URL.createObjectURL(fileBlob);
          objectUrls.push(objUrl);
          if (isMounted) {
            setPages([
              {
                id: `${fileId}-img`,
                fileName: file.name,
                pageNumber: 1,
                dataUrl: objUrl,
              },
            ]);
          }
        } else {
          if (isMounted) setUseIframeFallback(true);
        }
      } catch (err: any) {
        if (isMounted) {
          setErrorMsg(err?.message || 'Gagal memuat berkas invoice');
          if (fileId) setUseIframeFallback(true);
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    loadInvoiceContent();

    return () => {
      isMounted = false;
      objectUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [file.url, file.name, fileId, reloadTick]);

  return (
    <div className="border border-stone-200 rounded-xl bg-white overflow-hidden shadow-3xs">
      <div className="px-3.5 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Receipt size={14} className="text-amber-600 shrink-0" />
          <span className="text-xs font-bold text-stone-800 truncate" title={file.name}>
            Invoice {idx + 1}: {file.name}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {fileId && (
            <button
              type="button"
              onClick={() => setUseIframeFallback((prev) => !prev)}
              className="px-2 py-1 rounded-lg bg-white hover:bg-stone-100 border border-stone-200 text-[10px] font-semibold text-stone-700 cursor-pointer transition"
              title="Ganti tampilan antara gambar render & preview Google Drive"
            >
              {useIframeFallback ? 'Mode Gambar' : 'Preview Drive'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="p-1 rounded-lg hover:bg-stone-200/70 text-stone-500 hover:text-stone-800 cursor-pointer transition"
            title="Muat ulang berkas invoice"
          >
            <RefreshCw size={12} />
          </button>
          <a
            href={fileId ? `https://drive.google.com/file/d/${fileId}/view` : file.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-900 no-underline transition"
          >
            <span>Buka Tab</span>
            <ExternalLink size={10} />
          </a>
        </div>
      </div>

      <div className="p-3 bg-stone-100/70">
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-stone-500">
            <Loader2 size={22} className="animate-spin text-amber-600" />
            <span className="text-xs font-medium">Memuat dokumen Invoice...</span>
          </div>
        ) : useIframeFallback ? (
          <div className="space-y-2">
            {errorMsg && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg">
                Menampilkan via pratinjau Google Drive langsung.
              </p>
            )}
            <iframe
              src={previewIframeUrl}
              title={file.name}
              className="w-full h-[560px] rounded-lg border border-stone-200 bg-white"
              allow="autoplay"
            />
          </div>
        ) : pages.length > 0 ? (
          <div className="space-y-3">
            {pages.map((p) => (
              <div
                key={p.id}
                className="bg-white border border-stone-200 rounded-lg overflow-hidden shadow-xs"
              >
                {pages.length > 1 && (
                  <div className="px-2.5 py-1 bg-stone-50 border-b border-stone-150 text-[10px] font-mono text-stone-500">
                    Halaman {p.pageNumber} dari {pages.length}
                  </div>
                )}
                <img
                  src={p.dataUrl}
                  alt={`${p.fileName} - Hal ${p.pageNumber}`}
                  className="w-full h-auto block object-contain bg-white"
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-stone-500">
            Pratinjau tidak tersedia. Gunakan tombol &ldquo;Buka Tab&rdquo; di atas untuk melihat berkas.
          </div>
        )}
      </div>
    </div>
  );
};

export const CoretaxVoucherViewerModal: React.FC<CoretaxVoucherViewerModalProps> = ({
  isOpen,
  onClose,
  title,
  submissions,
  npwpRecords,
  userProfile,
  focusedSubmissionId,
  onOpenFullPrint,
  onSaveNpwpRecords,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [quickAddSubId, setQuickAddSubId] = useState<string | null>(null);
  const [quickNpwpNumber, setQuickNpwpNumber] = useState('');
  const [quickTaxStatus, setQuickTaxStatus] = useState<'PKP' | 'Non-PKP'>('PKP');
  const [isSavingNpwp, setIsSavingNpwp] = useState(false);

  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (isOpen && focusedSubmissionId && sectionRefs.current[focusedSubmissionId]) {
      setTimeout(() => {
        sectionRefs.current[focusedSubmissionId]?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 100);
    }
  }, [isOpen, focusedSubmissionId]);

  if (!isOpen) return null;

  const copyValue = (key: string, value: string) => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const findNpwpForVendor = (vendorName?: string): NpwpRecord | undefined => {
    if (!vendorName) return undefined;
    return npwpRecords.find((r) => isVendorOrCompanyMatch(r.companyName, vendorName));
  };

  const handleQuickSaveNpwp = async (sub: Submission) => {
    if (!onSaveNpwpRecords || !quickNpwpNumber.trim()) return;
    setIsSavingNpwp(true);
    try {
      const now = new Date().toISOString();
      const newRecord: NpwpRecord = {
        id: 'npwp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        companyName: (sub.dibayarkanKepada || '').trim(),
        npwpNumber: quickNpwpNumber.trim(),
        taxStatus: quickTaxStatus,
        createdAt: now,
        updatedAt: now,
      };
      await onSaveNpwpRecords([newRecord, ...npwpRecords]);
      setQuickAddSubId(null);
      setQuickNpwpNumber('');
    } finally {
      setIsSavingNpwp(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center p-2 sm:p-4 bg-stone-950/75 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-150 print:hidden"
      onClick={onClose}
    >
      <div
        className="bg-stone-100 border border-stone-300 rounded-2xl shadow-2xl w-full max-w-[1440px] h-[90vh] max-h-[90dvh] my-auto flex flex-col overflow-hidden text-stone-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-stone-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-amber-500 text-stone-950 shrink-0">
              <FileText size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-black tracking-tight truncate">
                  {title || 'Rincian F1, Invoice & NPWP untuk Coretax'}
                </h3>
                <span className="px-2 py-0.5 rounded-md bg-amber-500 text-stone-950 text-[10px] font-mono font-black shrink-0">
                  {submissions.length} Voucher • F1 &amp; Invoice Saja
                </span>
              </div>
              <p className="text-[11px] text-stone-300 truncate">
                Menampilkan NPWP Perusahaan dari Daftar NPWP, lembar F1, dan Invoice agar mudah input Bukti Potong ke Coretax DJP.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-stone-800 text-stone-300 hover:text-white transition cursor-pointer shrink-0"
            title="Tutup"
          >
            <X size={18} />
          </button>
        </div>

        {/* Quick Jump Strip when multiple vouchers are shown */}
        {submissions.length > 1 && (
          <div className="px-4 sm:px-6 py-2 bg-white border-b border-stone-200 flex items-center gap-2 overflow-x-auto shrink-0">
            <span className="text-[11px] font-bold text-stone-500 uppercase tracking-wider shrink-0">
              Daftar Voucher ({submissions.length}):
            </span>
            {submissions.map((sub, idx) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => {
                  sectionRefs.current[sub.id]?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  });
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-mono font-bold text-amber-950 transition cursor-pointer shrink-0"
              >
                #{idx + 1} {sub.kode}
                {sub.invoiceNumber ? ` · Inv ${sub.invoiceNumber}` : ''}
              </button>
            ))}
          </div>
        )}

        {/* Scrollable Body showing ALL linked vouchers immediately */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-6">
          {submissions.map((sub, idx) => {
            const matchedNpwp = findNpwpForVendor(sub.dibayarkanKepada);
            const effectiveNpwpRaw = matchedNpwp?.npwpNumber || sub.vendorNpwp || '';
            const effectiveNpwpDigits = effectiveNpwpRaw.replace(/\D/g, '');
            const dppAmount = calculateInvoiceDppLocal(sub);
            const grandTotal = (sub.items || []).reduce((s, it) => s + (Number(it.total) || 0), 0);
            const pphRate =
              sub.pph23Rate !== undefined ? sub.pph23Rate : effectiveNpwpRaw ? 2 : 4;
            const pphAmount =
              sub.pph23Amount !== undefined
                ? sub.pph23Amount
                : Math.round(dppAmount * (pphRate / 100));
            const masaPajak = formatMasaPajakIndonesian(sub.tanggal);

            const activeCompanyId = normalizeSignerCompanyId(
              sub.companyId,
              userProfile?.companyId
            );
            const voucherCompanyMeta = resolveVoucherCompanyMeta(sub, userProfile);
            const effectiveLogoUrl = voucherCompanyMeta.logoUrl;
            const f1Signers = resolveF1SignersForSubmission(sub, {
              companyId: activeCompanyId,
              userProfile,
              verifierOverride: sub.diverifikasiOleh?.toLowerCase().includes('nursyam')
                ? 'nursyam'
                : undefined,
            });
            const signatureTableStyle = resolveSignatureStyleForSubmission(sub, {
              companyId: activeCompanyId,
              userProfile,
            });

            const invoiceFiles = extractInvoiceFilesOnly(sub);
            const isQuickAddingThis = quickAddSubId === sub.id;

            return (
              <div
                key={sub.id}
                ref={(el) => {
                  sectionRefs.current[sub.id] = el;
                }}
                className="bg-white border border-stone-250 rounded-2xl shadow-sm overflow-hidden"
              >
                {/* Voucher + NPWP Coretax Header Card */}
                <div className="p-4 sm:p-5 bg-gradient-to-r from-amber-50/90 via-white to-stone-50 border-b border-stone-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-stone-900 text-white text-xs font-mono font-black">
                        Voucher #{idx + 1}: {sub.kode}
                      </span>
                      {sub.invoiceNumber && (
                        <button
                          type="button"
                          onClick={() => copyValue(`inv-${sub.id}`, sub.invoiceNumber!)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-xs font-mono font-bold text-indigo-900 cursor-pointer transition"
                          title="Salin Nomor Invoice untuk Dokumen Referensi Coretax"
                        >
                          <span>No. Inv: {sub.invoiceNumber}</span>
                          {copiedKey === `inv-${sub.id}` ? (
                            <Check size={12} className="text-emerald-600" />
                          ) : (
                            <Copy size={12} className="text-indigo-600" />
                          )}
                        </button>
                      )}
                      <span className="px-2.5 py-1 rounded-lg bg-stone-100 border border-stone-200 text-xs font-semibold text-stone-700">
                        Masa Pajak: <strong>{masaPajak}</strong>
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-stone-100 border border-stone-200 text-xs text-stone-600">
                        Tgl: <strong>{formatDateIndonesian(sub.tanggal)}</strong>
                      </span>
                    </div>

                    {onOpenFullPrint && (
                      <button
                        type="button"
                        onClick={() => onOpenFullPrint(sub)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-stone-800 cursor-pointer transition"
                      >
                        <Printer size={13} />
                        <span>Buka Mode Cetak Lengkap</span>
                      </button>
                    )}
                  </div>

                  {/* Coretax Helper Strip: Nama Perusahaan, NPWP dari Daftar NPWP, DPP & Est PPh */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {/* Box 1: Perusahaan & NPWP */}
                    <div className="md:col-span-2 p-3.5 rounded-xl border border-amber-200 bg-white space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-400 flex items-center gap-1">
                            <Building2 size={11} className="text-amber-600" />
                            <span>Data Wajib Pajak / Rekanan (Dari Daftar NPWP)</span>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-black text-stone-900">
                              {matchedNpwp?.companyName || sub.dibayarkanKepada || '-'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                copyValue(
                                  `name-${sub.id}`,
                                  matchedNpwp?.companyName || sub.dibayarkanKepada || ''
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-100 hover:bg-stone-200 text-[10px] font-semibold text-stone-700 cursor-pointer transition"
                            >
                              {copiedKey === `name-${sub.id}` ? (
                                <>
                                  <Check size={10} className="text-emerald-600" />
                                  <span>Tersalin</span>
                                </>
                              ) : (
                                <>
                                  <Copy size={10} />
                                  <span>Salin Nama</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        {matchedNpwp?.taxStatus && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              matchedNpwp.taxStatus === 'PKP'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-stone-100 text-stone-700 border-stone-200'
                            }`}
                          >
                            {matchedNpwp.taxStatus}
                          </span>
                        )}
                      </div>

                      {effectiveNpwpRaw ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 font-mono text-sm font-black tracking-wide flex items-center gap-2">
                            <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                            <span>NPWP: {effectiveNpwpRaw}</span>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              copyValue(
                                `npwp-digits-${sub.id}`,
                                effectiveNpwpDigits.length >= 15
                                  ? effectiveNpwpDigits
                                  : effectiveNpwpRaw
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-stone-950 text-xs font-black cursor-pointer transition shadow-3xs"
                            title="Salin angka NPWP bersih tanpa titik/strip untuk langsung ditempel ke Coretax"
                          >
                            {copiedKey === `npwp-digits-${sub.id}` ? (
                              <>
                                <Check size={13} />
                                <span>NPWP Tersalin!</span>
                              </>
                            ) : (
                              <>
                                <Copy size={13} />
                                <span>Salin NPWP (Coretax)</span>
                              </>
                            )}
                          </button>

                          {matchedNpwp?.kppName && (
                            <span className="text-[11px] text-stone-500">
                              KPP: <strong className="text-stone-700">{matchedNpwp.kppName}</strong>
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="pt-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
                              <AlertCircle size={13} className="text-rose-600 shrink-0" />
                              <span>
                                NPWP perusahaan &ldquo;{sub.dibayarkanKepada}&rdquo; belum tersimpan di Daftar NPWP
                              </span>
                            </span>
                            {onSaveNpwpRecords && !isQuickAddingThis && (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickAddSubId(sub.id);
                                  setQuickNpwpNumber('');
                                  setQuickTaxStatus('PKP');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-stone-950 text-xs font-black cursor-pointer transition"
                              >
                                <Plus size={12} />
                                <span>Simpan NPWP Sekarang</span>
                              </button>
                            )}
                          </div>

                          {isQuickAddingThis && (
                            <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                              <input
                                type="text"
                                value={quickNpwpNumber}
                                onChange={(e) => setQuickNpwpNumber(e.target.value)}
                                placeholder="Masukkan 15/16 digit NPWP..."
                                className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-mono"
                              />
                              <select
                                value={quickTaxStatus}
                                onChange={(e) =>
                                  setQuickTaxStatus(e.target.value as 'PKP' | 'Non-PKP')
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-bold"
                              >
                                <option value="PKP">PKP</option>
                                <option value="Non-PKP">Non-PKP</option>
                              </select>
                              <button
                                type="button"
                                disabled={isSavingNpwp || !quickNpwpNumber.trim()}
                                onClick={() => handleQuickSaveNpwp(sub)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                              >
                                {isSavingNpwp ? 'Menyimpan...' : 'Simpan'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setQuickAddSubId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-xs font-semibold text-stone-600 cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {matchedNpwp?.address && (
                        <p className="text-[11px] text-stone-500 leading-snug">
                          Alamat: {matchedNpwp.address}
                        </p>
                      )}
                    </div>

                    {/* Box 2: Ringkasan DPP & PPh untuk Coretax */}
                    <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/70 flex flex-col justify-between space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-stone-400">
                            Dasar Pengenaan Pajak (DPP)
                          </div>
                          <div className="text-base font-mono font-black text-stone-900">
                            Rp {formatRupiah(dppAmount)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyValue(`dpp-${sub.id}`, String(Math.round(dppAmount)))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-bold text-stone-800 cursor-pointer transition shrink-0"
                          title="Salin nominal DPP (angka bersih) untuk Coretax"
                        >
                          {copiedKey === `dpp-${sub.id}` ? (
                            <>
                              <Check size={11} className="text-emerald-600" />
                              <span>Tersalin</span>
                            </>
                          ) : (
                            <>
                              <Copy size={11} />
                              <span>Salin DPP</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="pt-2 border-t border-stone-200 flex items-center justify-between text-xs">
                        <span className="text-stone-600">
                          Est. PPh 23 ({pphRate}%):
                        </span>
                        <span className="font-mono font-black text-rose-700">
                          Rp {formatRupiah(pphAmount)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Two Columns: ONLY F1 (Left) & Invoice (Right) */}
                <div className="p-4 sm:p-5 bg-stone-50/60 grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
                  {/* Column 1: Lembar F1 (Bukti Pengeluaran Kas / Bank) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-xs font-black uppercase tracking-wider text-stone-700 flex items-center gap-1.5">
                        <FileText size={14} className="text-amber-600" />
                        Lembar F1 — Bukti Pengeluaran Kas / Bank
                      </span>
                      <span className="text-[11px] font-mono text-stone-500">
                        Total Voucher: Rp {formatRupiah(grandTotal)}
                      </span>
                    </div>

                    <div className="bg-white border border-stone-300 rounded-xl shadow-xs p-5 sm:p-6 text-black">
                      {/* Header F1 */}
                      <div className="flex justify-between items-start gap-3 mb-4">
                        <NusantaraLogo
                          size="md"
                          imgClassName={VOUCHER_LOGO_IMG_CLASS}
                          className="items-start text-left"
                          companyName={voucherCompanyMeta.name}
                          logoUrl={effectiveLogoUrl}
                        />
                        <div className="flex items-start gap-2.5">
                          <div className="flex flex-col items-end">
                            <div className="border border-black px-4 py-1 text-sm font-bold text-black bg-stone-50 mb-1 min-w-[110px] text-center font-mono">
                              {sub.kode}
                            </div>
                            <div className="text-[11px] text-black font-semibold whitespace-nowrap">
                              Tanggal :{' '}
                              <span className="font-normal">
                                {formatDateIndonesian(sub.tanggal)}
                              </span>
                            </div>
                          </div>
                          <VoucherOnlineQr submission={sub} size={46} />
                        </div>
                      </div>

                      {/* Title F1 */}
                      <div className="border-2 border-black bg-white py-1.5 mb-3 text-center">
                        <h4 className="text-xs font-bold text-black uppercase tracking-[1.2px]">
                          BUKTI PENGELUARAN KAS / BANK
                        </h4>
                      </div>

                      {/* Meta F1 */}
                      <div className="text-xs font-sans mb-3 px-0.5">
                        <div className="grid grid-cols-[140px_10px_1fr] gap-y-1">
                          <span className="font-semibold">Dibayarkan Kepada</span>
                          <span>:</span>
                          <span className="font-bold">{sub.dibayarkanKepada}</span>

                          {sub.isPettyCash && (
                            <>
                              <span className="font-semibold">Pemegang Petty Cash</span>
                              <span>:</span>
                              <span className="font-bold text-violet-800">
                                {sub.pettyCashCustodian}
                              </span>
                            </>
                          )}

                          <span className="font-semibold">Jenis Pengajuan</span>
                          <span>:</span>
                          <span>{sub.jenisPengajuan}</span>

                          <span className="font-semibold">Kode</span>
                          <span>:</span>
                          <span className="font-mono">{sub.kode}</span>

                          <span className="font-semibold">Dibayarkan dengan</span>
                          <span>:</span>
                          <div className="flex items-center gap-4">
                            <div className="flex items-center gap-1.5">
                              <div className="w-6 h-4 border border-black flex items-center justify-center font-bold bg-stone-50 font-mono text-[10px]">
                                {sub.dibayarkanDengan === 'Tunai' ? 'X' : ''}
                              </div>
                              <span>Tunai</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <div className="w-6 h-4 border border-black flex items-center justify-center font-bold bg-stone-50 font-mono text-[10px]">
                                {sub.dibayarkanDengan === 'Cek/Transfer' ? 'X' : ''}
                              </div>
                              <span>Cek / Transfer</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Items Table F1 */}
                      <table className="w-full border-collapse border-2 border-black text-xs mb-3">
                        <thead>
                          <tr className="bg-stone-100 border-b-2 border-black font-bold uppercase text-[11px]">
                            <th className="border-r-2 border-black py-2 px-3 text-left">
                              JENIS PENGAJUAN
                            </th>
                            <th className="py-2 px-3 text-right w-40">JUMLAH</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(sub.items || []).map((itm) => (
                            <tr key={itm.id} className="border-b border-black">
                              <td className="border-r-2 border-black py-2 px-3 font-semibold leading-snug">
                                {itm.item}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold">
                                <div className="flex items-center justify-between">
                                  <span>Rp</span>
                                  <span>{formatRupiah(itm.total)}</span>
                                </div>
                              </td>
                            </tr>
                          ))}
                          <tr className="border-t-2 border-black font-bold bg-stone-50">
                            <td className="border-r-2 border-black py-2 px-3 text-center uppercase tracking-wider text-[11px] bg-stone-100">
                              TOTAL
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold">
                              <div className="flex items-center justify-between">
                                <span>Rp</span>
                                <span>{formatRupiah(grandTotal)}</span>
                              </div>
                            </td>
                          </tr>
                        </tbody>
                      </table>

                      {/* Terbilang */}
                      <div className="border border-black p-2 mb-3 text-xs bg-stone-50/40 flex gap-2">
                        <span className="font-bold shrink-0">Terbilang :</span>
                        <span className="italic font-medium leading-tight">
                          &ldquo;{numberToTerbilang(grandTotal)}&rdquo;
                        </span>
                      </div>

                      {/* Note column on F1 */}
                      <div className="border border-black p-2 mb-4 min-h-[38px] text-xs bg-stone-50/40 flex items-start gap-2">
                        <span className="font-bold shrink-0">Note :</span>
                        <span className="text-stone-800 leading-snug whitespace-pre-wrap break-words flex-1">
                          {sub.notes && sub.notes.trim() !== '' ? sub.notes : '\u00A0'}
                        </span>
                      </div>

                      {/* F1 Signatures */}
                      <F1SignaturesBlock
                        signers={f1Signers}
                        style={signatureTableStyle}
                        density="dense"
                        isCompact
                      />
                    </div>
                  </div>

                  {/* Column 2: Dokumen Invoice Saja */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-xs font-black uppercase tracking-wider text-stone-700 flex items-center gap-1.5">
                        <Receipt size={14} className="text-amber-600" />
                        Dokumen Invoice ({invoiceFiles.length})
                      </span>
                      {sub.invoiceNumber && (
                        <span className="text-[11px] font-mono font-bold text-indigo-800">
                          No. Inv: {sub.invoiceNumber}
                        </span>
                      )}
                    </div>

                    {invoiceFiles.length === 0 ? (
                      <div className="border border-dashed border-stone-300 rounded-xl bg-white p-8 text-center space-y-2">
                        <Receipt size={28} className="mx-auto text-stone-300" />
                        <h5 className="text-xs font-bold text-stone-700">
                          Belum Ada Berkas Invoice Terlampir
                        </h5>
                        <p className="text-[11px] text-stone-500 max-w-sm mx-auto">
                          Voucher <strong>{sub.kode}</strong> belum memiliki file scan/PDF Invoice yang diunggah, namun data nominal dan F1 sudah tersedia di sebelah kiri.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {invoiceFiles.map((file, fIdx) => (
                          <InvoiceFilePreviewCard
                            key={`${sub.id}-${file.url}-${fIdx}`}
                            file={file}
                            idx={fIdx}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 bg-white border-t border-stone-200 flex items-center justify-between shrink-0">
          <p className="text-[11px] text-stone-500">
            Menampilkan khusus lembar <strong>F1</strong>, dokumen <strong>Invoice</strong>, dan <strong>NPWP Perusahaan</strong> untuk memudahkan input Bukti Potong Coretax.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold cursor-pointer transition"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
