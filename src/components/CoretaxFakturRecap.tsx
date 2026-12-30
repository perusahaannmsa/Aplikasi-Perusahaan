import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  NpwpRecord,
  TaxInvoiceKind,
  TaxInvoiceRecord,
} from '../types';
import {
  ALL_YEARS_KEY,
  DEFAULT_YEAR_KEYS,
  INDONESIAN_MONTHS,
  ParsedCoretaxSheet,
  STANDARD_TAX_STATUSES,
  TAX_TOTAL_MODE_OPTIONS,
  TaxTotalDisplayMode,
  buildTaxInvoiceId,
  computeDisplayedTotal,
  computeTaxInvoiceSummary,
  exportTaxInvoiceRecapExcel,
  formatIdCurrencyNumber,
  getTaxRecapTitle,
  isMaskedCompanyName,
  lookupCompanyNameByNpwp,
  lookupVendorNpwpFromRecords,
  normalizeInvoiceNumber,
  normalizeNpwpForMatch,
  normalizeStatusFaktur,
  parseCoretaxExcelFile,
  sortTaxInvoices,
  syncTaxInvoicesWithNpwpMaster,
} from '../utils/coretaxFakturParser';
import { generateCoretaxFakturPdf } from '../utils/coretaxFakturPdf';
import {
  loadTaxInvoiceBucketFromFirestore,
  loadTaxInvoiceBucketLocal,
  loadTaxInvoiceIndexFromFirestore,
  readTaxInvoiceIndexLocal,
  saveTaxInvoiceBucketToFirestore,
} from '../firebase';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronDown,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface CoretaxFakturRecapProps {
  npwpRecords: NpwpRecord[];
  onSaveNpwpRecords?: (newRecords: NpwpRecord[]) => Promise<{ firestoreSynced: boolean; error?: string }> | void;
  onOpenNpwp?: () => void;
  activeCompanyId?: string;
  activeCompanyName?: string;
  onBackToVoucher?: () => void;
  onOpenPph23?: () => void;
}

type ImportMergeMode = 'merge_update' | 'only_new' | 'replace';

interface ImportSheetPreview extends ParsedCoretaxSheet {
  fileName: string;
  targetKind: TaxInvoiceKind;
  targetYearKey: string;
  include: boolean;
}

interface EditorDraft {
  id?: string;
  npwp: string;
  nama: string;
  kodeTransaksi: string;
  nomorFakturPajak: string;
  tanggalFakturPajak: string;
  masaPajak: string;
  tahun: string;
  statusFaktur: string;
  hargaJual: string;
  dppNilaiLain: string;
  ppn: string;
  referensi: string;
}

const CUSTOM_YEARS_STORAGE_KEY = 'nmsa_faktur_pajak_years_v1';
const TOTAL_MODE_STORAGE_KEY = 'nmsa_faktur_pajak_total_mode_v1';

const STATUS_BADGE_CLASSES: Record<string, string> = {
  CREDITED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  APPROVED: 'bg-sky-50 text-sky-800 border-sky-200',
  CANCELED: 'bg-rose-50 text-rose-800 border-rose-200',
  AMENDED: 'bg-amber-50 text-amber-800 border-amber-200',
};

function makeEmptyDraft(yearKey: string): EditorDraft {
  const numericYear =
    yearKey === 'draft' ? String(new Date().getFullYear()) : yearKey;
  const nowMonth = INDONESIAN_MONTHS[new Date().getMonth()];
  return {
    npwp: '',
    nama: '',
    kodeTransaksi: '',
    nomorFakturPajak: '',
    tanggalFakturPajak: '',
    masaPajak: nowMonth,
    tahun: numericYear,
    statusFaktur: 'APPROVED',
    hargaJual: '',
    dppNilaiLain: '',
    ppn: '',
    referensi: '',
  };
}

function makeBucketMapKey(kind: TaxInvoiceKind, yearKey: string): string {
  return `${kind}__${String(yearKey || 'draft').toLowerCase()}`;
}

export const CoretaxFakturRecap: React.FC<CoretaxFakturRecapProps> = ({
  npwpRecords = [],
  onSaveNpwpRecords,
  onOpenNpwp,
  activeCompanyId,
  activeCompanyName = 'PT. Nusantara Mineral Sukses Abadi',
  onBackToVoucher,
  onOpenPph23,
}) => {
  const [activeKind, setActiveKind] = useState<TaxInvoiceKind>('keluaran');
  const [activeYearKey, setActiveYearKey] = useState<string>(() => {
    const y = String(new Date().getFullYear());
    return ['2025', '2026', '2027'].includes(y) ? y : '2026';
  });

  const [availableYearKeys, setAvailableYearKeys] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CUSTOM_YEARS_STORAGE_KEY) || '[]');
      const set = new Set<string>([...DEFAULT_YEAR_KEYS]);
      if (Array.isArray(saved)) {
        saved.forEach((k) => {
          const clean = String(k).trim().toLowerCase();
          if (clean) set.add(clean);
        });
      }
      const idx = readTaxInvoiceIndexLocal();
      idx.forEach((e) => {
        if (e.yearKey) set.add(String(e.yearKey).toLowerCase());
      });
      return Array.from(set).sort((a, b) => {
        if (a === 'draft') return 1;
        if (b === 'draft') return -1;
        return a.localeCompare(b);
      });
    } catch {
      return [...DEFAULT_YEAR_KEYS];
    }
  });

  const [buckets, setBuckets] = useState<Record<string, TaxInvoiceRecord[]>>({});
  const [bucketCounts, setBucketCounts] = useState<Record<string, number>>({});
  const [isLoadingBucket, setIsLoadingBucket] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [isSyncingNpwp, setIsSyncingNpwp] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
    showNpwpLink?: boolean;
  } | null>(null);

  // Filters & Bottom Total Status Dropdown
  const [monthFilter, setMonthFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [totalDisplayMode, setTotalDisplayMode] = useState<TaxTotalDisplayMode>(() => {
    try {
      const saved = localStorage.getItem(TOTAL_MODE_STORAGE_KEY) as TaxTotalDisplayMode | null;
      if (saved && TAX_TOTAL_MODE_OPTIONS.some((o) => o.value === saved)) return saved;
    } catch {}
    return 'ALL';
  });

  useEffect(() => {
    try {
      localStorage.setItem(TOTAL_MODE_STORAGE_KEY, totalDisplayMode);
    } catch {}
  }, [totalDisplayMode]);

  // Combined Dropdown Popups
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const actionMenuRef = useRef<HTMLDivElement | null>(null);
  const downloadMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setActionMenuOpen(false);
      }
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isParsingImport, setIsParsingImport] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importPreviews, setImportPreviews] = useState<ImportSheetPreview[]>([]);
  const [importMergeMode, setImportMergeMode] = useState<ImportMergeMode>('merge_update');
  const [autoSaveNewNpwp, setAutoSaveNewNpwp] = useState(true);
  const [isDragOver, setIsDragOver] = useState(false);

  // Add/Edit row modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDraft, setEditorDraft] = useState<EditorDraft>(() => makeEmptyDraft('2026'));

  // Add year modal
  const [addYearOpen, setAddYearOpen] = useState(false);
  const [newYearInput, setNewYearInput] = useState('2028');

  // Clear tab confirm modal
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const showNotice = useCallback(
    (type: 'success' | 'error' | 'info', text: string, showNpwpLink = false) => {
      setFeedback({ type, text, showNpwpLink });
    },
    []
  );

  const ensureYearKeyListed = useCallback((yk: string) => {
    const clean = String(yk || 'draft').toLowerCase();
    setAvailableYearKeys((prev) => {
      if (prev.includes(clean)) return prev;
      const next = [...prev, clean].sort((a, b) => {
        if (a === 'draft') return 1;
        if (b === 'draft') return -1;
        return a.localeCompare(b);
      });
      try {
        localStorage.setItem(CUSTOM_YEARS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  // Hydrate badge counts from local index on mount
  useEffect(() => {
    const idx = readTaxInvoiceIndexLocal();
    const counts: Record<string, number> = {};
    idx.forEach((entry) => {
      counts[makeBucketMapKey(entry.kind, entry.yearKey)] = entry.count;
    });
    setBucketCounts(counts);

    loadTaxInvoiceIndexFromFirestore()
      .then((remoteIdx) => {
        if (!remoteIdx || remoteIdx.length === 0) return;
        setBucketCounts((prev) => {
          const next = { ...prev };
          remoteIdx.forEach((entry) => {
            next[makeBucketMapKey(entry.kind, entry.yearKey)] = entry.count;
            ensureYearKeyListed(entry.yearKey);
          });
          return next;
        });
      })
      .catch(() => {});
  }, [ensureYearKeyListed]);

  const numericYearKeys = useMemo(
    () => availableYearKeys.filter((yk) => yk !== 'draft' && yk !== ALL_YEARS_KEY),
    [availableYearKeys]
  );

  // Load active bucket (or all numeric year buckets when activeYearKey === 'all')
  useEffect(() => {
    if (activeYearKey === ALL_YEARS_KEY) {
      let cancelled = false;
      const missingRemote: string[] = [];
      const nextLoaded: Record<string, TaxInvoiceRecord[]> = {};
      const nextCounts: Record<string, number> = {};

      for (const yk of numericYearKeys) {
        const key = makeBucketMapKey(activeKind, yk);
        const localRows = loadTaxInvoiceBucketLocal(activeKind, yk);
        if (localRows.length > 0) {
          nextLoaded[key] = localRows;
          nextCounts[key] = localRows.length;
        } else if ((bucketCounts[key] ?? 0) > 0) {
          missingRemote.push(yk);
        }
      }

      if (Object.keys(nextLoaded).length > 0) {
        setBuckets((prev) => ({ ...prev, ...nextLoaded }));
        setBucketCounts((prev) => ({ ...prev, ...nextCounts }));
      }

      if (missingRemote.length === 0) return;

      setIsLoadingBucket(true);
      Promise.all(
        missingRemote.map(async (yk) => {
          const rows = await loadTaxInvoiceBucketFromFirestore(activeKind, yk, false);
          return { yk, rows };
        })
      )
        .then((results) => {
          if (cancelled) return;
          const fetchedBuckets: Record<string, TaxInvoiceRecord[]> = {};
          const fetchedCounts: Record<string, number> = {};
          results.forEach(({ yk, rows }) => {
            if (rows) {
              const key = makeBucketMapKey(activeKind, yk);
              fetchedBuckets[key] = rows;
              fetchedCounts[key] = rows.length;
            }
          });
          if (Object.keys(fetchedBuckets).length > 0) {
            setBuckets((prev) => ({ ...prev, ...fetchedBuckets }));
            setBucketCounts((prev) => ({ ...prev, ...fetchedCounts }));
          }
        })
        .finally(() => {
          if (!cancelled) setIsLoadingBucket(false);
        });

      return () => {
        cancelled = true;
      };
    }

    const key = makeBucketMapKey(activeKind, activeYearKey);
    const localRows = loadTaxInvoiceBucketLocal(activeKind, activeYearKey);
    if (localRows.length > 0) {
      setBuckets((prev) => ({ ...prev, [key]: localRows }));
      setBucketCounts((prev) => ({ ...prev, [key]: localRows.length }));
      return;
    }

    let cancelled = false;
    setIsLoadingBucket(true);
    loadTaxInvoiceBucketFromFirestore(activeKind, activeYearKey, false)
      .then((rows) => {
        if (cancelled || !rows) return;
        setBuckets((prev) => ({ ...prev, [key]: rows }));
        setBucketCounts((prev) => ({ ...prev, [key]: rows.length }));
      })
      .finally(() => {
        if (!cancelled) setIsLoadingBucket(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeKind, activeYearKey, numericYearKeys]);

  const activeBucketKey = makeBucketMapKey(activeKind, activeYearKey);
  const rawActiveRecords = useMemo(() => {
    if (activeYearKey === ALL_YEARS_KEY) {
      const combined: TaxInvoiceRecord[] = [];
      for (const yk of numericYearKeys) {
        const rows = buckets[makeBucketMapKey(activeKind, yk)] || loadTaxInvoiceBucketLocal(activeKind, yk);
        if (rows.length > 0) combined.push(...rows);
      }
      return sortTaxInvoices(combined);
    }
    return sortTaxInvoices(buckets[activeBucketKey] || []);
  }, [buckets, activeBucketKey, activeKind, activeYearKey, numericYearKeys]);

  const allYearsTotalCount = useMemo(() => {
    let total = 0;
    for (const yk of numericYearKeys) {
      total += bucketCounts[makeBucketMapKey(activeKind, yk)] ?? 0;
    }
    return total;
  }, [numericYearKeys, bucketCounts, activeKind]);

  // Dynamically resolve masked names (**** or XXX) from Daftar NPWP and clean sibling rows
  // so edits made in Daftar NPWP immediately reflect everywhere in table, PDF & Excel.
  const activeRecords = useMemo(() => {
    if (rawActiveRecords.length === 0) return rawActiveRecords;

    const cleanMasterByNpwp = new Map<string, string>();
    for (const r of npwpRecords) {
      const nk = normalizeNpwpForMatch(r.npwpNumber || '');
      const nm = String(r.companyName || '').trim();
      if (nk && nm && !isMaskedCompanyName(nm) && !cleanMasterByNpwp.has(nk)) {
        cleanMasterByNpwp.set(nk, nm);
      }
    }

    const cleanBatchByNpwp = new Map<string, string>();
    for (const rec of rawActiveRecords) {
      const nk = normalizeNpwpForMatch(rec.npwp || '');
      const nm = String(rec.nama || '').trim();
      if (nk && nm && !isMaskedCompanyName(nm)) {
        const prev = cleanBatchByNpwp.get(nk);
        if (!prev || nm.length > prev.length) cleanBatchByNpwp.set(nk, nm);
      }
    }

    return rawActiveRecords.map((rec) => {
      const nk = normalizeNpwpForMatch(rec.npwp || '');
      let resolvedNama = rec.nama || '';
      let resolvedNpwp = rec.npwp || '';

      if (!resolvedNpwp && resolvedNama && !isMaskedCompanyName(resolvedNama)) {
        const matchedNpwp = lookupVendorNpwpFromRecords(resolvedNama, npwpRecords);
        if (matchedNpwp) resolvedNpwp = matchedNpwp;
      }

      if (nk && (!resolvedNama || isMaskedCompanyName(resolvedNama))) {
        const replacement = cleanMasterByNpwp.get(nk) || cleanBatchByNpwp.get(nk);
        if (replacement) resolvedNama = replacement;
      }

      if (resolvedNama !== rec.nama || resolvedNpwp !== rec.npwp) {
        return { ...rec, nama: resolvedNama, npwp: resolvedNpwp };
      }
      return rec;
    });
  }, [rawActiveRecords, npwpRecords]);

  // Count how many rows still have masked names (* or XXX) or unregistered NPWPs
  const npwpHealth = useMemo(() => {
    const knownNpwpSet = new Set(
      npwpRecords.map((r) => normalizeNpwpForMatch(r.npwpNumber || '')).filter(Boolean)
    );
    let maskedCount = 0;
    const unregisteredSet = new Set<string>();
    for (const rec of activeRecords) {
      if (isMaskedCompanyName(rec.nama)) maskedCount++;
      const nk = normalizeNpwpForMatch(rec.npwp || '');
      if (nk && nk.length >= 10 && !knownNpwpSet.has(nk)) {
        unregisteredSet.add(nk);
      }
    }
    return { maskedCount, unregisteredCount: unregisteredSet.size };
  }, [activeRecords, npwpRecords]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeRecords.filter((rec) => {
      if (monthFilter !== 'ALL' && rec.masaPajak.toLowerCase() !== monthFilter.toLowerCase()) {
        return false;
      }
      if (statusFilter !== 'ALL' && normalizeStatusFaktur(rec.statusFaktur) !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${rec.npwp} ${rec.nama} ${rec.nomorFakturPajak} ${rec.referensi} ${rec.masaPajak} ${rec.statusFaktur}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeRecords, monthFilter, statusFilter, searchQuery]);

  const summary = useMemo(
    () => computeTaxInvoiceSummary(filteredRecords),
    [filteredRecords]
  );

  const displayedTotal = useMemo(
    () => computeDisplayedTotal(summary, totalDisplayMode),
    [summary, totalDisplayMode]
  );

  const persistBucket = useCallback(
    async (
      kind: TaxInvoiceKind,
      yearKey: string,
      nextRows: TaxInvoiceRecord[],
      noticeText?: string,
      showNpwpLink = false
    ) => {
      const sorted = sortTaxInvoices(nextRows);
      const mapKey = makeBucketMapKey(kind, yearKey);
      setBuckets((prev) => ({ ...prev, [mapKey]: sorted }));
      setBucketCounts((prev) => ({ ...prev, [mapKey]: sorted.length }));
      ensureYearKeyListed(yearKey);
      setIsSaving(true);
      try {
        const res = await saveTaxInvoiceBucketToFirestore(kind, yearKey, sorted);
        if (noticeText) {
          if (res.savedToFirestore) {
            showNotice('success', `${noticeText} (tersinkron ke Firebase).`, showNpwpLink);
          } else {
            showNotice('info', `${noticeText} (${res.error || 'tersimpan lokal'}).`, showNpwpLink);
          }
        }
      } finally {
        setIsSaving(false);
      }
    },
    [ensureYearKeyListed, showNotice]
  );

  const handleRefreshFromCloud = async () => {
    setIsSyncingCloud(true);
    try {
      const remoteIdx = await loadTaxInvoiceIndexFromFirestore();
      if (remoteIdx) {
        setBucketCounts((prev) => {
          const next = { ...prev };
          remoteIdx.forEach((e) => {
            next[makeBucketMapKey(e.kind, e.yearKey)] = e.count;
            ensureYearKeyListed(e.yearKey);
          });
          return next;
        });
      }
      if (activeYearKey === ALL_YEARS_KEY) {
        let totalLoaded = 0;
        const yearsToFetch = new Set<string>(numericYearKeys);
        remoteIdx?.forEach((e) => {
          if (e.kind === activeKind && e.yearKey !== 'draft' && e.yearKey !== ALL_YEARS_KEY) {
            yearsToFetch.add(String(e.yearKey).toLowerCase());
          }
        });
        for (const yk of yearsToFetch) {
          const rows = await loadTaxInvoiceBucketFromFirestore(activeKind, yk, true);
          if (rows !== null) {
            const key = makeBucketMapKey(activeKind, yk);
            setBuckets((prev) => ({ ...prev, [key]: rows }));
            setBucketCounts((prev) => ({ ...prev, [key]: rows.length }));
            totalLoaded += rows.length;
          }
        }
        showNotice(
          'success',
          `Berhasil menyinkronkan ${totalLoaded} faktur ${activeKind === 'keluaran' ? 'FPK (Keluaran)' : 'FPM (Masukan)'} dari semua tahun.`
        );
      } else {
        const rows = await loadTaxInvoiceBucketFromFirestore(activeKind, activeYearKey, true);
        if (rows !== null) {
          setBuckets((prev) => ({ ...prev, [activeBucketKey]: rows }));
          setBucketCounts((prev) => ({ ...prev, [activeBucketKey]: rows.length }));
          showNotice(
            'success',
            `Berhasil menyinkronkan ${rows.length} faktur untuk ${activeKind === 'keluaran' ? 'FPK (Keluaran)' : 'FPM (Masukan)'} ${activeYearKey === 'draft' ? '(Draft)' : activeYearKey}.`
          );
        } else {
          showNotice('info', 'Belum dapat terhubung ke Firebase; menampilkan data lokal.');
        }
      }
    } finally {
      setIsSyncingCloud(false);
    }
  };

  // --- Sync active tab with Daftar NPWP (unmask names + register missing NPWPs) ---
  const handleSyncWithNpwpMaster = async () => {
    if (rawActiveRecords.length === 0) {
      showNotice('info', 'Belum ada data faktur pada tab ini untuk disinkronkan.');
      return;
    }

    setIsSyncingNpwp(true);
    try {
      const res = await (async () => {
        const syncedAll = syncTaxInvoicesWithNpwpMaster({
          records: rawActiveRecords,
          npwpRecords,
          autoRegisterMissing: true,
        });
        if (syncedAll.hasRecordChanges) {
          if (activeYearKey === ALL_YEARS_KEY) {
            const byYear = new Map<string, TaxInvoiceRecord[]>();
            syncedAll.updatedRecords.forEach((rec) => {
              const yk = String(rec.yearKey || rec.tahun || new Date().getFullYear()).toLowerCase();
              if (!byYear.has(yk)) byYear.set(yk, []);
              byYear.get(yk)!.push(rec);
            });
            for (const [yk, rows] of byYear.entries()) {
              await persistBucket(activeKind, yk, rows);
            }
          } else {
            await persistBucket(activeKind, activeYearKey, syncedAll.updatedRecords);
          }
        }
        return syncedAll;
      })();

      if (res.newNpwpRecords.length > 0 && onSaveNpwpRecords) {
        await onSaveNpwpRecords([...npwpRecords, ...res.newNpwpRecords]);
      }

      const parts: string[] = [];
      if (res.unmaskedCount > 0) parts.push(`${res.unmaskedCount} nama tersamarkan berhasil dicocokkan`);
      if (res.filledNpwpCount > 0) parts.push(`${res.filledNpwpCount} NPWP kosong terisi`);
      if (res.newNpwpRecords.length > 0) parts.push(`${res.newNpwpRecords.length} NPWP baru disimpan ke Daftar NPWP`);

      if (parts.length === 0) {
        showNotice('info', 'Semua NPWP di tab ini sudah tersinkron dengan Daftar NPWP.', true);
      } else {
        showNotice(
          'success',
          `Sinkronisasi Daftar NPWP selesai: ${parts.join(', ')}.`,
          res.newNpwpRecords.length > 0 || res.updatedRecords.some((r) => isMaskedCompanyName(r.nama))
        );
      }
    } finally {
      setIsSyncingNpwp(false);
      setActionMenuOpen(false);
    }
  };

  // --- Import Excel Coretax (supports multi-file & multi-sheet) ---
  const processUploadedFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) =>
      /\.(xlsx|xls|csv)$/i.test(f.name)
    );
    if (files.length === 0) {
      showNotice('error', 'Pilih file Excel/CSV dari Coretax (.xlsx, .xls, atau .csv).');
      return;
    }

    setIsParsingImport(true);
    setActionMenuOpen(false);
    try {
      const collected: ImportSheetPreview[] = [];
      for (const file of files) {
        const parsed = await parseCoretaxExcelFile(file, {
          defaultKind: activeKind,
          defaultYearKey: activeYearKey,
          npwpRecords,
          companyId: activeCompanyId,
        });
        parsed.sheets.forEach((s) => {
          collected.push({
            ...s,
            fileName: file.name,
            targetKind: s.detectedKind,
            targetYearKey:
              s.detectedYears && s.detectedYears.length > 1 && s.detectedYearKey !== 'draft'
                ? 'auto'
                : s.detectedYearKey || (activeYearKey === ALL_YEARS_KEY ? String(new Date().getFullYear()) : activeYearKey),
            include: true,
          });
        });
      }

      if (collected.length === 0) {
        showNotice(
          'error',
          'Tidak ditemukan tabel faktur pajak yang valid di file tersebut. Pastikan ada kolom Nomor Faktur Pajak dan Harga Jual/DPP/PPN.'
        );
        return;
      }

      setImportPreviews(collected);
      setImportMergeMode('merge_update');
      setAutoSaveNewNpwp(true);
      setImportModalOpen(true);
    } catch (err: any) {
      showNotice('error', `Gagal membaca file Excel: ${err?.message || 'Format tidak dikenali'}`);
    } finally {
      setIsParsingImport(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    const selected = importPreviews.filter((p) => p.include && p.rows.length > 0);
    if (selected.length === 0) {
      showNotice('error', 'Pilih minimal 1 sheet untuk diimpor.');
      return;
    }

    setIsSaving(true);
    try {
      const grouped = new Map<string, { kind: TaxInvoiceKind; yearKey: string; rows: TaxInvoiceRecord[] }>();
      for (const sheet of selected) {
        const rawTarget = String(sheet.targetYearKey || '').trim().toLowerCase();
        const isExplicitDraft = rawTarget === 'draft';
        const isAutoSplit = !rawTarget || rawTarget === 'auto' || rawTarget === ALL_YEARS_KEY;
        const nowIso = new Date().toISOString();

        sheet.rows.forEach((r) => {
          const rowYear =
            isExplicitDraft
              ? 'draft'
              : isAutoSplit
              ? r.tahun >= 2000 && r.tahun <= 2100
                ? String(r.tahun)
                : sheet.detectedYearKey || String(new Date().getFullYear())
              : rawTarget;
          const gKey = makeBucketMapKey(sheet.targetKind, rowYear);
          if (!grouped.has(gKey)) {
            grouped.set(gKey, { kind: sheet.targetKind, yearKey: rowYear, rows: [] });
          }
          grouped.get(gKey)!.rows.push({
            ...r,
            kind: sheet.targetKind,
            yearKey: rowYear,
            isDraft: rowYear === 'draft',
            id: buildTaxInvoiceId(sheet.targetKind, r.nomorFakturPajak, r.nama),
            updatedAt: nowIso,
          });
        });
      }

      let totalAdded = 0;
      let totalUpdated = 0;
      let totalUnmasked = 0;
      let firstTarget: { kind: TaxInvoiceKind; yearKey: string } | null = null;
      const accumulatedNewNpwpMap = new Map<string, NpwpRecord>();
      let runningNpwpMaster = [...npwpRecords];

      for (const { kind, yearKey, rows: incomingRows } of grouped.values()) {
        if (!firstTarget) firstTarget = { kind, yearKey };
        const existingLocal =
          buckets[makeBucketMapKey(kind, yearKey)] ?? loadTaxInvoiceBucketLocal(kind, yearKey);

        let merged: TaxInvoiceRecord[] = [];
        if (importMergeMode === 'replace') {
          merged = [...incomingRows];
          totalAdded += incomingRows.length;
        } else {
          const map = new Map<string, TaxInvoiceRecord>();
          existingLocal.forEach((rec) => {
            const k = normalizeInvoiceNumber(rec.nomorFakturPajak) || rec.id;
            map.set(k, rec);
          });
          incomingRows.forEach((inc) => {
            const k = normalizeInvoiceNumber(inc.nomorFakturPajak) || inc.id;
            if (map.has(k)) {
              if (importMergeMode === 'merge_update') {
                const prev = map.get(k)!;
                const incomingMasked = isMaskedCompanyName(inc.nama);
                const prevMasked = isMaskedCompanyName(prev.nama);
                map.set(k, {
                  ...prev,
                  ...inc,
                  npwp: inc.npwp || prev.npwp || '',
                  // Never overwrite a clean company name with a masked one from Coretax
                  nama: incomingMasked && !prevMasked && prev.nama ? prev.nama : inc.nama || prev.nama,
                  createdAt: prev.createdAt || inc.createdAt,
                  updatedAt: new Date().toISOString(),
                });
                totalUpdated += 1;
              }
            } else {
              map.set(k, inc);
              totalAdded += 1;
            }
          });
          merged = Array.from(map.values());
        }

        // Match & unmask with Daftar NPWP + queue missing NPWPs for auto-save
        const syncRes = syncTaxInvoicesWithNpwpMaster({
          records: merged,
          npwpRecords: runningNpwpMaster,
          autoRegisterMissing: autoSaveNewNpwp,
        });
        totalUnmasked += syncRes.unmaskedCount;

        if (autoSaveNewNpwp && syncRes.newNpwpRecords.length > 0) {
          syncRes.newNpwpRecords.forEach((nr) => {
            const nk = normalizeNpwpForMatch(nr.npwpNumber);
            if (nk && !accumulatedNewNpwpMap.has(nk)) {
              accumulatedNewNpwpMap.set(nk, nr);
              runningNpwpMaster.push(nr);
            }
          });
        }

        await persistBucket(kind, yearKey, syncRes.updatedRecords);
      }

      const newNpwpList = Array.from(accumulatedNewNpwpMap.values());
      if (autoSaveNewNpwp && newNpwpList.length > 0 && onSaveNpwpRecords) {
        await onSaveNpwpRecords([...npwpRecords, ...newNpwpList]);
      }

      setImportModalOpen(false);
      setImportPreviews([]);
      if (firstTarget) {
        setActiveKind(firstTarget.kind);
        setActiveYearKey(firstTarget.yearKey);
      }
      setMonthFilter('ALL');
      setStatusFilter('ALL');

      const summaryParts: string[] = [];
      if (totalAdded > 0) summaryParts.push(`${totalAdded} faktur baru ditambahkan`);
      if (totalUpdated > 0) summaryParts.push(`${totalUpdated} faktur diperbarui`);
      if (totalUnmasked > 0) summaryParts.push(`${totalUnmasked} nama tersamarkan otomatis dilengkapi`);
      if (newNpwpList.length > 0) summaryParts.push(`${newNpwpList.length} NPWP baru tersimpan ke Daftar NPWP`);

      showNotice(
        'success',
        `Import Coretax berhasil: ${summaryParts.join(', ') || 'data sudah sinkron'}.`,
        newNpwpList.length > 0
      );
    } finally {
      setIsSaving(false);
    }
  };

  // --- Quick Inline Status Change (writes straight back to the row's own year bucket) ---
  const handleInlineStatusChange = async (record: TaxInvoiceRecord, newStatus: string) => {
    const targetYear = String(record.yearKey || (activeYearKey === ALL_YEARS_KEY ? record.tahun : activeYearKey) || 'draft').toLowerCase();
    const bucketRows =
      buckets[makeBucketMapKey(activeKind, targetYear)] || loadTaxInvoiceBucketLocal(activeKind, targetYear);
    const updated = bucketRows.map((r) =>
      r.id === record.id
        ? { ...r, statusFaktur: newStatus, updatedAt: new Date().toISOString() }
        : r
    );
    await persistBucket(
      activeKind,
      targetYear,
      updated,
      `Status ${record.nomorFakturPajak} diubah ke ${newStatus}`
    );
  };

  // --- Manual Add / Edit Row ---
  const handleOpenAddModal = () => {
    setActionMenuOpen(false);
    setEditorDraft(makeEmptyDraft(activeYearKey));
    setEditorOpen(true);
  };

  const handleOpenEditModal = (rec: TaxInvoiceRecord) => {
    setEditorDraft({
      id: rec.id,
      npwp: rec.npwp || '',
      nama: rec.nama || '',
      kodeTransaksi: rec.kodeTransaksi || '',
      nomorFakturPajak: rec.nomorFakturPajak || '',
      tanggalFakturPajak: rec.tanggalFakturPajak || '',
      masaPajak: rec.masaPajak || 'Januari',
      tahun: rec.tahun ? String(rec.tahun) : activeYearKey === 'draft' ? String(new Date().getFullYear()) : activeYearKey,
      statusFaktur: normalizeStatusFaktur(rec.statusFaktur),
      hargaJual: String(rec.hargaJual || ''),
      dppNilaiLain: String(rec.dppNilaiLain || ''),
      ppn: String(rec.ppn || ''),
      referensi: rec.referensi || '',
    });
    setEditorOpen(true);
  };

  const handleAutoComputePpn = () => {
    const hj = Number(String(editorDraft.hargaJual).replace(/[^\d.-]/g, '')) || 0;
    if (hj <= 0) return;
    const dppLain = Math.round((hj * 11) / 12);
    const ppn = Math.round(dppLain * 0.12);
    setEditorDraft((prev) => ({
      ...prev,
      dppNilaiLain: String(dppLain),
      ppn: String(ppn),
    }));
  };

  const handleLookupNpwpOrName = () => {
    if (editorDraft.npwp.trim()) {
      const cleanName = lookupCompanyNameByNpwp(editorDraft.npwp, npwpRecords);
      if (cleanName) {
        setEditorDraft((prev) => ({ ...prev, nama: cleanName }));
        showNotice('success', `Nama perusahaan ditemukan dari Daftar NPWP: ${cleanName}`);
        return;
      }
    }
    if (editorDraft.nama.trim()) {
      const found = lookupVendorNpwpFromRecords(editorDraft.nama, npwpRecords);
      if (found) {
        setEditorDraft((prev) => ({ ...prev, npwp: found }));
        showNotice('success', `NPWP ditemukan dari Daftar NPWP: ${found}`);
        return;
      }
    }
    showNotice('info', 'Belum ditemukan kecocokan di Daftar NPWP Rekanan.');
  };

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNo = normalizeInvoiceNumber(editorDraft.nomorFakturPajak);
    if (!cleanNo) {
      showNotice('error', 'Nomor Faktur Pajak wajib diisi.');
      return;
    }
    if (!editorDraft.nama.trim()) {
      showNotice('error', activeKind === 'keluaran' ? 'Nama Pembeli wajib diisi.' : 'Nama Penjual wajib diisi.');
      return;
    }

    const targetYear =
      activeYearKey === ALL_YEARS_KEY
        ? String(Number(editorDraft.tahun) || new Date().getFullYear())
        : activeYearKey;

    const nowIso = new Date().toISOString();
    const recordObj: TaxInvoiceRecord = {
      id: editorDraft.id || buildTaxInvoiceId(activeKind, cleanNo, editorDraft.nama),
      kind: activeKind,
      yearKey: targetYear,
      npwp: editorDraft.npwp.trim(),
      nama: editorDraft.nama.trim(),
      kodeTransaksi: editorDraft.kodeTransaksi.trim(),
      nomorFakturPajak: cleanNo,
      tanggalFakturPajak: editorDraft.tanggalFakturPajak.trim(),
      masaPajak: editorDraft.masaPajak,
      tahun: Number(editorDraft.tahun) || new Date().getFullYear(),
      statusFaktur: normalizeStatusFaktur(editorDraft.statusFaktur),
      hargaJual: Number(String(editorDraft.hargaJual).replace(/[^\d.-]/g, '')) || 0,
      dppNilaiLain: Number(String(editorDraft.dppNilaiLain).replace(/[^\d.-]/g, '')) || 0,
      ppn: Number(String(editorDraft.ppn).replace(/[^\d.-]/g, '')) || 0,
      referensi: editorDraft.referensi.trim(),
      isDraft: targetYear === 'draft',
      companyId: activeCompanyId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const existingTargetRows =
      buckets[makeBucketMapKey(activeKind, targetYear)] || loadTaxInvoiceBucketLocal(activeKind, targetYear);

    const nextRows = editorDraft.id
      ? existingTargetRows.map((r) => (r.id === editorDraft.id ? { ...r, ...recordObj, createdAt: r.createdAt } : r))
      : [...existingTargetRows.filter((r) => normalizeInvoiceNumber(r.nomorFakturPajak) !== cleanNo), recordObj];

    // If user typed a new NPWP not yet in Daftar NPWP, auto-save it
    const nk = normalizeNpwpForMatch(recordObj.npwp);
    let savedNewNpwp = false;
    if (
      nk &&
      nk.length >= 10 &&
      onSaveNpwpRecords &&
      !npwpRecords.some((r) => normalizeNpwpForMatch(r.npwpNumber || '') === nk)
    ) {
      await onSaveNpwpRecords([
        ...npwpRecords,
        {
          id: `npwp_coretax_${nk}`,
          companyName: recordObj.nama,
          npwpNumber: recordObj.npwp,
          taxStatus: 'PKP',
          notes: isMaskedCompanyName(recordObj.nama)
            ? 'Auto-import dari Rekap Faktur Pajak — silakan ubah nama perusahaan.'
            : 'Auto-import dari Rekap Faktur Pajak Coretax.',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ]);
      savedNewNpwp = true;
    }

    setEditorOpen(false);
    await persistBucket(
      activeKind,
      targetYear,
      nextRows,
      editorDraft.id
        ? `Faktur ${cleanNo} diperbarui`
        : `Faktur ${cleanNo} ditambahkan ke ${targetYear === 'draft' ? 'Draft' : `Tahun ${targetYear}`}${savedNewNpwp ? ' & NPWP disimpan ke Daftar NPWP' : ''}`,
      savedNewNpwp
    );
  };

  const handleDeleteRow = async (rec: TaxInvoiceRecord) => {
    const targetYear = String(rec.yearKey || (activeYearKey === ALL_YEARS_KEY ? rec.tahun : activeYearKey) || 'draft').toLowerCase();
    const bucketRows =
      buckets[makeBucketMapKey(activeKind, targetYear)] || loadTaxInvoiceBucketLocal(activeKind, targetYear);
    const nextRows = bucketRows.filter((r) => r.id !== rec.id);
    await persistBucket(
      activeKind,
      targetYear,
      nextRows,
      `Faktur ${rec.nomorFakturPajak} dihapus`
    );
  };

  const handleClearActiveTab = async () => {
    setConfirmClearOpen(false);
    await persistBucket(
      activeKind,
      activeYearKey,
      [],
      `Isi tab ${activeKind === 'keluaran' ? 'FP Keluaran' : 'FP Masukan'} ${activeYearKey === 'draft' ? '(Draft)' : activeYearKey} dikosongkan`
    );
  };

  const handleExportPdf = () => {
    setDownloadMenuOpen(false);
    if (filteredRecords.length === 0) {
      showNotice('error', 'Belum ada data faktur pada tampilan ini untuk dibuat PDF.');
      return;
    }
    try {
      generateCoretaxFakturPdf({
        kind: activeKind,
        yearKey: activeYearKey,
        monthFilter,
        records: filteredRecords,
        companyName: activeCompanyName,
        totalDisplayMode,
      });
      showNotice('success', 'File PDF Rekap Faktur Pajak berhasil dibuat dan diunduh.');
    } catch (err: any) {
      showNotice('error', `Gagal membuat PDF: ${err?.message || 'Error tidak diketahui'}`);
    }
  };

  const handleExportExcel = () => {
    setDownloadMenuOpen(false);
    if (filteredRecords.length === 0) {
      showNotice('error', 'Belum ada data faktur pada tampilan ini untuk diekspor ke Excel.');
      return;
    }
    try {
      exportTaxInvoiceRecapExcel({
        kind: activeKind,
        yearKey: activeYearKey,
        monthFilter,
        records: filteredRecords,
        totalDisplayMode,
      });
      showNotice('success', 'File Excel Rekap Faktur Pajak berhasil diunduh.');
    } catch (err: any) {
      showNotice('error', `Gagal mengekspor Excel: ${err?.message || 'Error tidak diketahui'}`);
    }
  };

  const handleAddYearTab = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newYearInput.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!cleaned) return;
    ensureYearKeyListed(cleaned);
    setActiveYearKey(cleaned);
    setAddYearOpen(false);
  };

  const npwpColLabel =
    activeKind === 'keluaran' ? 'NPWP Pembeli / Identitas lainnya' : 'NPWP Penjual';
  const namaColLabel = activeKind === 'keluaran' ? 'Nama Pembeli' : 'Nama Penjual';
  const sheetTitle = getTaxRecapTitle(activeKind, activeYearKey, monthFilter);

  return (
    <div
      className="space-y-4 font-sans"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          processUploadedFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Hidden multi-file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            processUploadedFiles(e.target.files);
          }
        }}
      />

      {/* Top Header Card */}
      <div className="bg-white rounded-2xl border border-stone-200 p-4 sm:p-5 shadow-3xs space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {onBackToVoucher && (
                <button
                  type="button"
                  onClick={onBackToVoucher}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200 text-xs font-bold transition cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Kembali</span>
                </button>
              )}
              {onOpenPph23 && (
                <button
                  type="button"
                  onClick={onOpenPph23}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold transition cursor-pointer"
                >
                  <span>Rekap PPh 23</span>
                </button>
              )}
              {onOpenNpwp && (
                <button
                  type="button"
                  onClick={onOpenNpwp}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 text-xs font-bold transition cursor-pointer"
                >
                  <Building2 size={13} />
                  <span>Daftar NPWP</span>
                </button>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight font-display">
              Rekap Faktur Pajak Keluaran &amp; Masukan
            </h2>
            <p className="text-xs text-stone-500">
              Unggah file Excel Coretax (otomatis cocokkan nama tersamarkan dengan Daftar NPWP &amp; simpan NPWP baru), lalu unduh PDF atau Excel persis seperti format resmi.
            </p>
          </div>

          {/* Compact Action Dropdowns: Input/Import, Unduh, Sinkron */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Combined Dropdown: Import / Tambah Manual / Sinkron NPWP */}
            <div ref={actionMenuRef} className="relative">
              <button
                type="button"
                disabled={isParsingImport || isSyncingNpwp}
                onClick={() => {
                  setDownloadMenuOpen(false);
                  setActionMenuOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-xs shadow-xs transition cursor-pointer"
              >
                {isParsingImport || isSyncingNpwp ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Plus size={14} />
                )}
                <span>{isParsingImport ? 'Membaca...' : 'Input / Import'}</span>
                <ChevronDown size={13} className="opacity-85" />
              </button>

              {actionMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white border border-stone-200 shadow-xl py-1.5 z-40">
                  <button
                    type="button"
                    onClick={() => {
                      setActionMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-emerald-50 flex items-center gap-2.5 text-xs font-bold text-stone-800 cursor-pointer"
                  >
                    <Upload size={14} className="text-emerald-600 shrink-0" />
                    <div>
                      <div>Import Excel Coretax</div>
                      <div className="text-[10px] font-normal text-stone-500">Unggah .xlsx, .xls, atau .csv</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenAddModal}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-stone-50 flex items-center gap-2.5 text-xs font-bold text-stone-800 cursor-pointer"
                  >
                    <Plus size={14} className="text-stone-600 shrink-0" />
                    <div>
                      <div>Tambah Manual</div>
                      <div className="text-[10px] font-normal text-stone-500">Input 1 baris faktur baru</div>
                    </div>
                  </button>
                  <div className="my-1 border-t border-stone-100" />
                  <button
                    type="button"
                    onClick={handleSyncWithNpwpMaster}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-sky-50 flex items-center gap-2.5 text-xs font-bold text-sky-900 cursor-pointer"
                  >
                    <Sparkles size={14} className="text-sky-600 shrink-0" />
                    <div>
                      <div>Sinkronkan Daftar NPWP</div>
                      <div className="text-[10px] font-normal text-stone-500">Buka samaran */XXX &amp; simpan NPWP baru</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Single Download Dropdown: PDF or Excel */}
            <div ref={downloadMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setActionMenuOpen(false);
                  setDownloadMenuOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs shadow-xs transition cursor-pointer"
              >
                <Download size={14} className="text-amber-400" />
                <span>Unduh</span>
                <ChevronDown size={13} className="opacity-85" />
              </button>

              {downloadMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white border border-stone-200 shadow-xl py-1.5 z-40">
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-rose-50 flex items-center gap-2.5 text-xs font-bold text-stone-800 cursor-pointer"
                  >
                    <FileText size={14} className="text-rose-600 shrink-0" />
                    <div>
                      <div>File PDF</div>
                      <div className="text-[10px] font-normal text-stone-500">Format resmi landscape A4</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-emerald-50 flex items-center gap-2.5 text-xs font-bold text-stone-800 cursor-pointer"
                  >
                    <FileSpreadsheet size={14} className="text-emerald-600 shrink-0" />
                    <div>
                      <div>File Excel (.xlsx)</div>
                      <div className="text-[10px] font-normal text-stone-500">Rekap tabel siap olah</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={isSyncingCloud}
              onClick={handleRefreshFromCloud}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white hover:bg-stone-50 text-stone-700 border border-stone-200 font-bold text-xs transition cursor-pointer"
              title="Muat ulang data terbaru dari Cloud Firebase"
            >
              <RefreshCw size={13} className={isSyncingCloud ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Sinkron</span>
            </button>
          </div>
        </div>

        {/* Separated Kind Switch (FPK A-R vs FPM A-S) + Compact Year / Semua Waktu Dropdown */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-100">
          <div className="inline-flex p-1 rounded-xl bg-stone-100 border border-stone-200 gap-1">
            <button
              type="button"
              onClick={() => setActiveKind('keluaran')}
              className={`px-4 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                activeKind === 'keluaran'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
              title="Faktur Pajak Keluaran — Format Coretax kolom A s/d R"
            >
              FPK · Keluaran
            </button>
            <button
              type="button"
              onClick={() => setActiveKind('masukan')}
              className={`px-4 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                activeKind === 'masukan'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
              title="Faktur Pajak Masukan — Format Coretax kolom A s/d S"
            >
              FPM · Masukan
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`hidden md:inline-flex items-center px-2 py-1 rounded-lg text-[10px] font-mono font-bold border ${
                activeKind === 'keluaran'
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {activeKind === 'keluaran' ? 'Skema Coretax: A–R' : 'Skema Coretax: A–S'}
            </span>
            <label className="text-[11px] font-bold text-stone-500 hidden sm:inline ml-1">
              Periode:
            </label>
            <select
              value={activeYearKey}
              onChange={(e) => setActiveYearKey(e.target.value)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-black outline-none cursor-pointer ${
                activeKind === 'keluaran'
                  ? 'bg-rose-50 text-rose-900 border-rose-300'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-300'
              }`}
            >
              <option value={ALL_YEARS_KEY}>
                Semua Waktu ({allYearsTotalCount} faktur)
              </option>
              {availableYearKeys.map((yk) => {
                const count = bucketCounts[makeBucketMapKey(activeKind, yk)] ?? 0;
                const label = yk === 'draft' ? 'Draft' : `Tahun ${yk}`;
                return (
                  <option key={yk} value={yk}>
                    {label} ({count} faktur)
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              onClick={() => setAddYearOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-dashed border-stone-300 text-xs font-bold text-stone-600 hover:text-stone-900 hover:border-stone-400 transition cursor-pointer"
              title="Tambah Tahun Baru (contoh: 2028)"
            >
              <FolderPlus size={13} />
              <span className="hidden sm:inline">Tambah</span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex flex-wrap items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle
                size={15}
                className={feedback.type === 'error' ? 'text-rose-600 shrink-0' : 'text-amber-600 shrink-0'}
              />
            )}
            <span>{feedback.text}</span>
          </div>
          <div className="flex items-center gap-2">
            {feedback.showNpwpLink && onOpenNpwp && (
              <button
                type="button"
                onClick={onOpenNpwp}
                className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold cursor-pointer"
              >
                Buka Daftar NPWP
              </button>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="p-1 rounded hover:bg-black/5 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Subtle Helper Strip when masked names or unregistered NPWPs exist */}
      {activeRecords.length > 0 && (npwpHealth.maskedCount > 0 || npwpHealth.unregisteredCount > 0) && (
        <div className="px-4 py-2.5 rounded-xl border border-sky-200 bg-sky-50/80 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-950">
          <div className="flex items-center gap-2">
            <Sparkles size={14} className="text-sky-600 shrink-0" />
            <span>
              {npwpHealth.maskedCount > 0 && (
                <>
                  <strong>{npwpHealth.maskedCount}</strong> baris masih memiliki nama tersamarkan (<code>*</code> / <code>XXX</code>)
                </>
              )}
              {npwpHealth.maskedCount > 0 && npwpHealth.unregisteredCount > 0 && ' · '}
              {npwpHealth.unregisteredCount > 0 && (
                <>
                  <strong>{npwpHealth.unregisteredCount}</strong> NPWP belum tercatat di Daftar NPWP
                </>
              )}
              .
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSyncingNpwp}
              onClick={handleSyncWithNpwpMaster}
              className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-[11px] font-bold cursor-pointer"
            >
              {isSyncingNpwp ? 'Menyinkronkan...' : 'Sinkronkan ke Daftar NPWP'}
            </button>
            {onOpenNpwp && (
              <button
                type="button"
                onClick={onOpenNpwp}
                className="px-3 py-1 rounded-lg bg-white hover:bg-sky-100 border border-sky-300 text-sky-900 text-[11px] font-bold cursor-pointer"
              >
                Edit di Daftar NPWP
              </button>
            )}
          </div>
        </div>
      )}

      {/* Drag & drop overlay cue */}
      {isDragOver && (
        <div className="rounded-2xl border-2 border-dashed border-emerald-500 bg-emerald-50/90 p-8 text-center">
          <Upload size={28} className="mx-auto text-emerald-600 mb-2" />
          <p className="text-sm font-black text-emerald-900">
            Lepaskan file Excel Coretax di sini untuk diimpor otomatis
          </p>
          <p className="text-xs text-emerald-700">Mendukung .xlsx, .xls, dan .csv</p>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-stone-200 p-3.5 shadow-3xs">
          <p className="text-[10px] font-mono font-bold text-stone-500 uppercase">Jumlah Faktur</p>
          <p className="text-lg font-black text-stone-900 font-mono tabular-nums mt-0.5">
            {summary.total.count}
          </p>
          <p className="text-[11px] text-stone-400">
            {activeKind === 'keluaran' ? 'Faktur Keluaran' : 'Faktur Masukan'} ·{' '}
            {monthFilter === 'ALL' ? 'Semua Bulan' : monthFilter}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-stone-200 p-3.5 shadow-3xs">
          <p className="text-[10px] font-mono font-bold text-stone-500 uppercase">Total Harga Jual / DPP</p>
          <p className="text-base sm:text-lg font-black text-stone-900 font-mono tabular-nums mt-0.5 truncate">
            {formatIdCurrencyNumber(displayedTotal.totals.hargaJual)}
          </p>
          <p className="text-[11px] text-stone-400 truncate">
            {TAX_TOTAL_MODE_OPTIONS.find((o) => o.value === totalDisplayMode)?.label}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-stone-200 p-3.5 shadow-3xs">
          <p className="text-[10px] font-mono font-bold text-stone-500 uppercase">Total DPP Nilai Lain</p>
          <p className="text-base sm:text-lg font-black text-stone-900 font-mono tabular-nums mt-0.5 truncate">
            {formatIdCurrencyNumber(displayedTotal.totals.dppNilaiLain)}
          </p>
          <p className="text-[11px] text-stone-400">Dasar pengenaan 11/12</p>
        </div>
        <div className="bg-white rounded-2xl border border-stone-200 p-3.5 shadow-3xs">
          <p className="text-[10px] font-mono font-bold text-stone-500 uppercase">Total PPN</p>
          <p
            className={`text-base sm:text-lg font-black font-mono tabular-nums mt-0.5 truncate ${
              activeKind === 'keluaran' ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {formatIdCurrencyNumber(displayedTotal.totals.ppn)}
          </p>
          <p className="text-[11px] text-stone-400 truncate">
            {displayedTotal.totals.count} faktur dihitung
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-stone-200 p-3 shadow-3xs flex flex-col md:flex-row md:items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Cari NPWP, ${activeKind === 'keluaran' ? 'pembeli' : 'penjual'}, nomor faktur, referensi...`}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-amber-500 outline-none text-xs text-stone-900"
          />
        </div>

        <select
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-bold text-stone-800 outline-none cursor-pointer"
        >
          <option value="ALL">Semua Bulan</option>
          {INDONESIAN_MONTHS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-bold text-stone-800 outline-none cursor-pointer"
        >
          <option value="ALL">Semua Status</option>
          {STANDARD_TAX_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>

        {rawActiveRecords.length > 0 && activeYearKey !== ALL_YEARS_KEY && (
          <button
            type="button"
            onClick={() => setConfirmClearOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold transition cursor-pointer"
            title="Kosongkan semua data di tab tahun ini"
          >
            <Trash2 size={13} />
            <span className="hidden sm:inline">Kosongkan Tab</span>
          </button>
        )}
      </div>

      {/* Recap Sheet Card */}
      <div
        className={`bg-white rounded-2xl border shadow-xs overflow-hidden ${
          activeKind === 'keluaran' ? 'border-rose-300' : 'border-emerald-300'
        }`}
      >
        {/* Color-coded Banner Title (rose for FPK Keluaran, emerald for FPM Masukan; PDF stays neutral gray) */}
        <div
          className={`border-b px-4 py-2.5 text-center flex items-center justify-between gap-2 ${
            activeKind === 'keluaran'
              ? 'bg-rose-100/80 border-rose-700 text-rose-950'
              : 'bg-emerald-100/80 border-emerald-700 text-emerald-950'
          }`}
        >
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black shrink-0 ${
              activeKind === 'keluaran'
                ? 'bg-rose-600 text-white'
                : 'bg-emerald-600 text-white'
            }`}
          >
            {activeKind === 'keluaran' ? 'FPK' : 'FPM'}
          </span>
          <h3 className="text-base sm:text-lg font-black tracking-tight">
            {sheetTitle}
          </h3>
          <div className="w-10 shrink-0 flex justify-end">
            {isSaving && <Loader2 size={15} className="animate-spin text-stone-700" />}
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[10.5px]">
            <thead>
              <tr className="bg-black text-white">
                <th className="border border-stone-700 px-1.5 py-2 text-center font-bold w-8">
                  No
                </th>
                <th className="border border-stone-700 px-2 py-2 text-center font-bold whitespace-nowrap">
                  {npwpColLabel}
                </th>
                <th className="border border-stone-700 px-2 py-2 text-center font-bold max-w-[200px] w-[190px]">
                  {namaColLabel}
                </th>
                <th className="border border-stone-700 px-2 py-2 text-center font-bold whitespace-nowrap">
                  Nomor Faktur Pajak
                </th>
                <th className="border border-stone-700 px-1.5 py-2 text-center font-bold whitespace-nowrap">
                  Masa Pajak
                </th>
                <th className="border border-stone-700 px-1.5 py-2 text-center font-bold whitespace-nowrap">
                  Tahun
                </th>
                <th className="border border-stone-700 px-1.5 py-2 text-center font-bold whitespace-nowrap">
                  Status Faktur
                </th>
                <th className="border border-stone-700 px-2 py-2 text-center font-bold whitespace-nowrap">
                  Harga Jual/DPP
                </th>
                <th className="border border-stone-700 px-2 py-2 text-center font-bold whitespace-nowrap">
                  DPP Nilai Lain
                </th>
                <th className="border border-stone-700 px-2 py-2 text-center font-bold whitespace-nowrap">
                  PPN
                </th>
                <th className="border border-stone-700 px-2 py-2 text-center font-bold max-w-[170px] w-[155px]">
                  Referensi
                </th>
                <th className="border border-stone-700 px-1.5 py-2 text-center font-bold w-14">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoadingBucket ? (
                <tr>
                  <td colSpan={12} className="px-4 py-12 text-center text-stone-500">
                    <Loader2 size={20} className="animate-spin mx-auto mb-2 text-stone-400" />
                    Memuat data faktur pajak...
                  </td>
                </tr>
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-6 py-12 text-center">
                    <FileSpreadsheet size={32} className="mx-auto text-stone-300 mb-2.5" />
                    <p className="text-sm font-bold text-stone-700">
                      Belum ada data {activeKind === 'keluaran' ? 'Faktur Pajak Keluaran' : 'Faktur Pajak Masukan'}{' '}
                      {activeYearKey === 'draft' ? '(Draft)' : `Tahun ${activeYearKey}`}
                      {monthFilter !== 'ALL' ? ` Masa ${monthFilter}` : ''}.
                    </p>
                    <p className="text-xs text-stone-500 mt-1 mb-4">
                      Gunakan tombol <strong>Input / Import</strong> atau seret file Excel export dari Coretax ke halaman ini.
                    </p>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Upload size={13} />
                      <span>Import Excel Coretax</span>
                    </button>
                  </td>
                </tr>
              ) : (
                <>
                  {filteredRecords.map((rec, idx) => {
                    const st = normalizeStatusFaktur(rec.statusFaktur);
                    const badgeClass =
                      STATUS_BADGE_CLASSES[st] || 'bg-stone-50 text-stone-700 border-stone-200';
                    const isMasked = isMaskedCompanyName(rec.nama);
                    return (
                      <tr key={rec.id} className="hover:bg-amber-50/40 transition-colors">
                        <td className="border border-stone-300 px-1.5 py-1.5 text-center font-mono tabular-nums text-stone-700">
                          {idx + 1}
                        </td>
                        <td className="border border-stone-300 px-2 py-1.5 text-center font-mono text-stone-800 whitespace-nowrap">
                          {rec.npwp || (
                            <span className="text-stone-300 italic text-[10px]">—</span>
                          )}
                        </td>
                        <td
                          className={`border border-stone-300 px-2 py-1.5 text-center leading-snug max-w-[200px] ${
                            isMasked
                              ? 'text-amber-800 bg-amber-50/40 break-all font-medium'
                              : 'text-stone-900 font-medium break-words'
                          }`}
                          title={isMasked ? 'Nama tersamarkan dari Coretax — klik Sinkronkan Daftar NPWP atau edit di Daftar NPWP' : rec.nama}
                        >
                          {rec.nama}
                        </td>
                        <td className="border border-stone-300 px-2 py-1.5 text-center font-mono text-stone-900 whitespace-nowrap">
                          {rec.nomorFakturPajak}
                        </td>
                        <td className="border border-stone-300 px-1.5 py-1.5 text-center text-stone-800 whitespace-nowrap">
                          {rec.masaPajak}
                        </td>
                        <td className="border border-stone-300 px-1.5 py-1.5 text-center font-mono text-stone-800 whitespace-nowrap">
                          {rec.tahun}
                        </td>
                        <td className="border border-stone-300 px-1 py-1 text-center whitespace-nowrap">
                          <select
                            value={st}
                            onChange={(e) => handleInlineStatusChange(rec, e.target.value)}
                            className={`px-1.5 py-0.5 rounded-md border text-[9.5px] font-bold outline-none cursor-pointer ${badgeClass}`}
                          >
                            {STANDARD_TAX_STATUSES.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                            {!STANDARD_TAX_STATUSES.includes(st as any) && (
                              <option value={st}>{st}</option>
                            )}
                          </select>
                        </td>
                        <td className="border border-stone-300 px-2 py-1.5 text-right font-mono tabular-nums text-stone-900 whitespace-nowrap">
                          {formatIdCurrencyNumber(rec.hargaJual)}
                        </td>
                        <td className="border border-stone-300 px-2 py-1.5 text-right font-mono tabular-nums text-stone-900 whitespace-nowrap">
                          {formatIdCurrencyNumber(rec.dppNilaiLain)}
                        </td>
                        <td className="border border-stone-300 px-2 py-1.5 text-right font-mono tabular-nums text-stone-900 whitespace-nowrap">
                          {formatIdCurrencyNumber(rec.ppn)}
                        </td>
                        <td className="border border-stone-300 px-2 py-1.5 text-center text-stone-700 leading-snug max-w-[170px] break-words">
                          {rec.referensi || '-'}
                        </td>
                        <td className="border border-stone-300 px-1 py-1 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(rec)}
                              className="p-1 rounded hover:bg-amber-100 text-stone-500 hover:text-amber-800 cursor-pointer"
                              title="Edit baris ini"
                            >
                              <Edit3 size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(rec)}
                              className="p-1 rounded hover:bg-rose-100 text-stone-400 hover:text-rose-700 cursor-pointer"
                              title="Hapus baris ini"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {/* Total Row */}
                  <tr className="bg-stone-100 font-black text-stone-950 border-t-2 border-b-2 border-stone-900">
                    <td colSpan={7} className="border border-stone-900 px-3 py-2 text-left text-xs">
                      Total ({displayedTotal.label.replace(/^Total Pajak\s*/i, '').replace(/^\(|\)$/g, '')})
                    </td>
                    <td className="border border-stone-900 px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatIdCurrencyNumber(displayedTotal.totals.hargaJual, true)}
                    </td>
                    <td className="border border-stone-900 px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatIdCurrencyNumber(displayedTotal.totals.dppNilaiLain, true)}
                    </td>
                    <td className="border border-stone-900 px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatIdCurrencyNumber(displayedTotal.totals.ppn, true)}
                    </td>
                    <td colSpan={2} className="border border-stone-900 px-2 py-2" />
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom Status Breakdown + Dropdown Filter + Paraf Box */}
        {filteredRecords.length > 0 && (
          <div className="border-t border-stone-900 bg-white overflow-x-auto">
            <div className="min-w-[760px] grid grid-cols-12">
              <div className="col-span-9 border-r border-stone-900">
                {[
                  { key: 'CREDITED', label: 'Credited', totals: summary.credited },
                  { key: 'APPROVED', label: 'Approved', totals: summary.approved },
                  { key: 'CANCELED', label: 'Canceled', totals: summary.canceled },
                  { key: 'AMENDED', label: 'Amended', totals: summary.amended },
                  ...(summary.other.count > 0
                    ? [{ key: 'OTHER', label: 'Status Lainnya', totals: summary.other }]
                    : []),
                ].map((row) => {
                  const isHighlighted =
                    totalDisplayMode === row.key ||
                    (totalDisplayMode === 'CREDITED_APPROVED' &&
                      (row.key === 'CREDITED' || row.key === 'APPROVED'));
                  return (
                    <div
                      key={row.key}
                      className={`grid grid-cols-9 border-b border-stone-300 text-[11px] ${
                        isHighlighted ? 'bg-emerald-50/70 text-stone-950 font-bold' : 'text-stone-700'
                      }`}
                    >
                      <div className="col-span-3 px-3 py-1.5 text-right border-r border-stone-300">
                        {row.label}{' '}
                        <span className="text-[10px] font-mono text-stone-400">({row.totals.count})</span>
                      </div>
                      <div className="col-span-2 px-2 py-1.5 text-right font-mono tabular-nums border-r border-stone-300">
                        {formatIdCurrencyNumber(row.totals.hargaJual, true)}
                      </div>
                      <div className="col-span-2 px-2 py-1.5 text-right font-mono tabular-nums border-r border-stone-300">
                        {formatIdCurrencyNumber(row.totals.dppNilaiLain, true)}
                      </div>
                      <div className="col-span-2 px-2 py-1.5 text-right font-mono tabular-nums">
                        {formatIdCurrencyNumber(row.totals.ppn, true)}
                      </div>
                    </div>
                  );
                })}

                {/* Interactive Dropdown Row for Total Pajak */}
                <div className="grid grid-cols-9 text-[11px] font-black bg-stone-50 border-t border-t-stone-900 border-b border-b-stone-900 items-center">
                  <div className="col-span-3 px-2 py-1.5 border-r border-stone-300 flex items-center justify-end gap-1.5">
                    <span className="text-[10.5px] font-black text-stone-800 whitespace-nowrap">
                      Total Pajak:
                    </span>
                    <select
                      value={totalDisplayMode}
                      onChange={(e) => setTotalDisplayMode(e.target.value as TaxTotalDisplayMode)}
                      className="px-2 py-1 rounded-lg border border-stone-300 bg-white text-[10.5px] font-black text-stone-900 outline-none cursor-pointer focus:border-emerald-500"
                    >
                      {TAX_TOTAL_MODE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2 px-2 py-2 text-right font-mono tabular-nums border-r border-stone-300 text-stone-950">
                    {formatIdCurrencyNumber(displayedTotal.totals.hargaJual, true)}
                  </div>
                  <div className="col-span-2 px-2 py-2 text-right font-mono tabular-nums border-r border-stone-300 text-stone-950">
                    {formatIdCurrencyNumber(displayedTotal.totals.dppNilaiLain, true)}
                  </div>
                  <div className="col-span-2 px-2 py-2 text-right font-mono tabular-nums text-stone-950">
                    {formatIdCurrencyNumber(displayedTotal.totals.ppn, true)}
                  </div>
                </div>

                {/* Final verification sum row */}
                <div className="grid grid-cols-9 text-[10.5px] font-black bg-white text-stone-950">
                  <div className="col-span-3 px-3 py-1.5 text-right border-r border-stone-300 text-stone-400 font-medium text-[10px]">
                    Verifikasi Total ({displayedTotal.totals.count} faktur)
                  </div>
                  <div className="col-span-2 px-2 py-1.5 text-right font-mono tabular-nums border-r border-stone-300">
                    {formatIdCurrencyNumber(displayedTotal.totals.hargaJual, true)}
                  </div>
                  <div className="col-span-2 px-2 py-1.5 text-right font-mono tabular-nums border-r border-stone-300">
                    {formatIdCurrencyNumber(displayedTotal.totals.dppNilaiLain, true)}
                  </div>
                  <div className="col-span-2 px-2 py-1.5 text-right font-mono tabular-nums">
                    {formatIdCurrencyNumber(displayedTotal.totals.ppn, true)}
                  </div>
                </div>
              </div>

              {/* Right-side Paraf box */}
              <div className="col-span-3 flex flex-col justify-between p-3 text-center">
                <span className="text-xs font-black text-stone-900">Paraf</span>
                <span className="text-[10px] text-stone-300">
                  (Kolom paraf tampil kosong siap tanda tangan pada PDF)
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* MODAL: SMART IMPORT PREVIEW                                         */}
      {/* =================================================================== */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 bg-stone-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet size={18} className="text-emerald-400" />
                <div>
                  <h3 className="text-sm font-black">Pratinjau Import Excel Coretax</h3>
                  <p className="text-[11px] text-stone-300">
                    Periksa hasil pembacaan otomatis sebelum disimpan ke dalam daftar faktur pajak.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-300 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {/* Merge Mode */}
              <div className="bg-stone-50 rounded-xl border border-stone-200 p-3.5 space-y-3">
                <div>
                  <label className="text-[11px] font-bold text-stone-700 block mb-2">
                    Cara Penggabungan Data
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      {
                        id: 'merge_update' as ImportMergeMode,
                        title: 'Gabung & Perbarui',
                        desc: 'Tambah faktur baru & update status faktur yang sudah ada (Rekomendasi).',
                      },
                      {
                        id: 'only_new' as ImportMergeMode,
                        title: 'Hanya Tambah Baru',
                        desc: 'Lewati faktur yang Nomor Faktur Pajaknya sudah terdaftar.',
                      },
                      {
                        id: 'replace' as ImportMergeMode,
                        title: 'Ganti Seluruh Tab',
                        desc: 'Hapus isi tab tujuan lalu ganti dengan isi file Excel ini.',
                      },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setImportMergeMode(opt.id)}
                        className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                          importMergeMode === opt.id
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                            : 'bg-white border-stone-200 text-stone-600 hover:bg-stone-50'
                        }`}
                      >
                        <div className="text-xs font-black">{opt.title}</div>
                        <div className="text-[10px] leading-snug mt-0.5 opacity-80">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 pt-2 border-t border-stone-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSaveNewNpwp}
                    onChange={(e) => setAutoSaveNewNpwp(e.target.checked)}
                    className="mt-0.5 rounded accent-emerald-600"
                  />
                  <span className="text-xs text-stone-700 leading-snug">
                    <strong>Sinkronkan otomatis dengan Daftar NPWP:</strong> cocokkan nama bertanda <code>*</code> / <code>XXX</code> dengan Daftar NPWP, dan simpan NPWP baru yang belum terdaftar agar bisa diedit manual nanti.
                  </span>
                </label>
              </div>

              {/* Parsed Sheets */}
              <div className="space-y-3">
                {importPreviews.map((sheet, idx) => (
                  <div
                    key={`${sheet.fileName}_${sheet.sheetName}_${idx}`}
                    className={`rounded-xl border overflow-hidden ${
                      sheet.include ? 'border-stone-300' : 'border-stone-200 opacity-60'
                    }`}
                  >
                    <div className="px-3.5 py-2.5 bg-stone-100 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sheet.include}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setImportPreviews((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, include: checked } : item))
                            );
                          }}
                          className="rounded accent-emerald-600"
                        />
                        <span className="text-xs font-black text-stone-900">
                          {sheet.fileName} — {sheet.sheetName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-stone-200 text-[10px] font-mono font-bold text-stone-700">
                          {sheet.rows.length} baris
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            sheet.targetKind === 'masukan'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-rose-100 text-rose-900'
                          }`}
                        >
                          {sheet.detectedFormatLabel}
                        </span>
                        {sheet.matchedNpwpCount > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold">
                            <Sparkles size={10} />
                            {sheet.matchedNpwpCount} cocok Daftar NPWP
                          </span>
                        )}
                      </label>

                      <div className="flex items-center gap-2">
                        <select
                          value={sheet.targetKind}
                          onChange={(e) => {
                            const nextKind = e.target.value as TaxInvoiceKind;
                            setImportPreviews((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, targetKind: nextKind } : item))
                            );
                          }}
                          className="px-2 py-1 rounded-lg border border-stone-300 bg-white text-[11px] font-bold text-stone-800 cursor-pointer"
                        >
                          <option value="keluaran">FPK (Keluaran)</option>
                          <option value="masukan">FPM (Masukan)</option>
                        </select>
                        <input
                          type="text"
                          value={sheet.targetYearKey}
                          onChange={(e) => {
                            const val = e.target.value;
                            setImportPreviews((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, targetYearKey: val } : item))
                            );
                          }}
                          className="w-20 px-2 py-1 rounded-lg border border-stone-300 bg-white text-[11px] font-mono font-bold text-stone-800 text-center"
                          title="Tab Tahun Tujuan (contoh: 2026 atau draft)"
                        />
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-44">
                      <table className="w-full text-[10px] border-collapse">
                        <thead>
                          <tr className="bg-stone-50 text-stone-600">
                            <th className="border-b border-stone-200 px-2 py-1 text-left">NPWP</th>
                            <th className="border-b border-stone-200 px-2 py-1 text-left">Nama</th>
                            <th className="border-b border-stone-200 px-2 py-1 text-left">Nomor Faktur</th>
                            <th className="border-b border-stone-200 px-2 py-1 text-center">Masa</th>
                            <th className="border-b border-stone-200 px-2 py-1 text-center">Status</th>
                            <th className="border-b border-stone-200 px-2 py-1 text-right">Harga Jual</th>
                            <th className="border-b border-stone-200 px-2 py-1 text-right">PPN</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sheet.rows.slice(0, 6).map((r, ri) => (
                            <tr key={ri} className="border-b border-stone-100">
                              <td className="px-2 py-1 font-mono text-stone-600">{r.npwp || '—'}</td>
                              <td className={`px-2 py-1 font-medium truncate max-w-[180px] ${isMaskedCompanyName(r.nama) ? 'text-amber-700' : 'text-stone-900'}`}>
                                {r.nama}
                              </td>
                              <td className="px-2 py-1 font-mono text-stone-800">{r.nomorFakturPajak}</td>
                              <td className="px-2 py-1 text-center text-stone-700">{r.masaPajak}</td>
                              <td className="px-2 py-1 text-center font-bold text-stone-700">{r.statusFaktur}</td>
                              <td className="px-2 py-1 text-right font-mono tabular-nums">{formatIdCurrencyNumber(r.hargaJual)}</td>
                              <td className="px-2 py-1 text-right font-mono tabular-nums">{formatIdCurrencyNumber(r.ppn)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {sheet.rows.length > 6 && (
                        <div className="px-3 py-1.5 text-[10px] text-stone-500 bg-stone-50 text-center">
                          ...dan {sheet.rows.length - 6} baris faktur lainnya siap diimpor.
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-stone-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleConfirmImport}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black cursor-pointer"
              >
                {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                <span>Simpan &amp; Gabungkan Data</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: ADD / EDIT SINGLE ROW                                        */}
      {/* =================================================================== */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-xs">
          <form
            onSubmit={handleSaveEditor}
            className="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 bg-stone-900 text-white flex items-center justify-between">
              <h3 className="text-sm font-black">
                {editorDraft.id ? 'Edit Baris Faktur Pajak' : 'Tambah Faktur Pajak Manual'} (
                {activeKind === 'keluaran' ? 'Keluaran' : 'Masukan'})
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1 rounded-lg hover:bg-stone-800 text-stone-300 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="font-bold text-stone-700 block mb-1">{namaColLabel} *</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={editorDraft.nama}
                      onChange={(e) => setEditorDraft((p) => ({ ...p, nama: e.target.value }))}
                      placeholder={activeKind === 'keluaran' ? 'Contoh: ARTHA DAYA COALINDO' : 'Contoh: GEOSERVICES'}
                      className="flex-1 px-3 py-2 rounded-xl border border-stone-300 outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={handleLookupNpwpOrName}
                      className="px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold whitespace-nowrap cursor-pointer"
                    >
                      Cocokkan NPWP
                    </button>
                  </div>
                </div>

                <div>
                  <label className="font-bold text-stone-700 block mb-1">{npwpColLabel}</label>
                  <input
                    type="text"
                    value={editorDraft.npwp}
                    onChange={(e) => setEditorDraft((p) => ({ ...p, npwp: e.target.value }))}
                    placeholder="0018024737091000"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 font-mono outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="font-bold text-stone-700 block mb-1">Nomor Faktur Pajak *</label>
                  <input
                    type="text"
                    required
                    value={editorDraft.nomorFakturPajak}
                    onChange={(e) => setEditorDraft((p) => ({ ...p, nomorFakturPajak: e.target.value }))}
                    placeholder="04002600494424330"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 font-mono outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="font-bold text-stone-700 block mb-1">Masa Pajak</label>
                  <select
                    value={editorDraft.masaPajak}
                    onChange={(e) => setEditorDraft((p) => ({ ...p, masaPajak: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white outline-none"
                  >
                    {INDONESIAN_MONTHS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-stone-700 block mb-1">Tahun</label>
                    <input
                      type="number"
                      value={editorDraft.tahun}
                      onChange={(e) => setEditorDraft((p) => ({ ...p, tahun: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-stone-300 font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-stone-700 block mb-1">Status</label>
                    <select
                      value={editorDraft.statusFaktur}
                      onChange={(e) => setEditorDraft((p) => ({ ...p, statusFaktur: e.target.value }))}
                      className="w-full px-2 py-2 rounded-xl border border-stone-300 bg-white font-bold outline-none"
                    >
                      {STANDARD_TAX_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-stone-700">Harga Jual / Penggantian / DPP</label>
                    <button
                      type="button"
                      onClick={handleAutoComputePpn}
                      className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                    >
                      Hitung otomatis DPP 11/12 &amp; PPN 12%
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    value={editorDraft.hargaJual}
                    onChange={(e) => setEditorDraft((p) => ({ ...p, hargaJual: e.target.value }))}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 font-mono outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="font-bold text-stone-700 block mb-1">DPP Nilai Lain / DPP</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editorDraft.dppNilaiLain}
                    onChange={(e) => setEditorDraft((p) => ({ ...p, dppNilaiLain: e.target.value }))}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 font-mono outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="font-bold text-stone-700 block mb-1">PPN</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editorDraft.ppn}
                    onChange={(e) => setEditorDraft((p) => ({ ...p, ppn: e.target.value }))}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 font-mono outline-none focus:border-amber-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="font-bold text-stone-700 block mb-1">Referensi</label>
                  <textarea
                    rows={2}
                    value={editorDraft.referensi}
                    onChange={(e) => setEditorDraft((p) => ({ ...p, referensi: e.target.value }))}
                    placeholder="Contoh: Inv : 004/NMSA-ADC/XI/2026"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 rounded-xl bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-stone-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-black cursor-pointer"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: ADD YEAR TAB                                                 */}
      {/* =================================================================== */}
      {addYearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-xs">
          <form
            onSubmit={handleAddYearTab}
            className="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-xs p-5 space-y-3"
          >
            <h3 className="text-sm font-black text-stone-900">Tambah Tahun Baru</h3>
            <input
              type="text"
              value={newYearInput}
              onChange={(e) => setNewYearInput(e.target.value)}
              placeholder="Contoh: 2028"
              className="w-full px-3 py-2 rounded-xl border border-stone-300 font-mono text-sm outline-none focus:border-amber-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddYearOpen(false)}
                className="px-3 py-1.5 rounded-xl bg-stone-100 text-xs font-bold text-stone-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-xl bg-stone-900 text-white text-xs font-bold cursor-pointer"
              >
                Tambah
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: CONFIRM CLEAR TAB                                            */}
      {/* =================================================================== */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-black text-rose-700">Kosongkan Isi Tab Ini?</h3>
            <p className="text-xs text-stone-600 leading-relaxed">
              Seluruh <strong>{rawActiveRecords.length}</strong> baris pada{' '}
              <strong>
                {activeKind === 'keluaran' ? 'FP Keluaran' : 'FP Masukan'}{' '}
                {activeYearKey === 'draft' ? '(Draft)' : activeYearKey}
              </strong>{' '}
              akan dihapus. Pastikan Anda sudah mengunduh cadangan PDF/Excel bila diperlukan.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="px-4 py-2 rounded-xl bg-stone-100 text-xs font-bold text-stone-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleClearActiveTab}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Ya, Kosongkan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
