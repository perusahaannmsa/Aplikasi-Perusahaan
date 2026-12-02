import React, { useEffect, useMemo, useState } from 'react';
import {
  BupotExemptCompany,
  NpwpRecord,
  Pph23CacheMeta,
  Pph23CompanyRule,
  Submission,
} from '../types';
import {
  BUPOT_EXEMPT_REASON_PRESETS,
  PPH23_SERVICE_TYPE_PRESETS,
  addCompanyToBupotExemptList,
  addCompanyToPph23ObligatedList,
  findBupotExemptCompanyMatch,
  findPph23ObligatedCompanyMatch,
} from '../utils/bupotExemption';
import { isExplicitBuktiPotongInvoice } from '../utils/agendaTaxSync';
import { getSubmissionTotalAmount } from '../utils/monthlyTransactions';
import { isVendorOrCompanyMatch } from '../utils/entityMatch';
import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Cloud,
  Database,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X,
} from 'lucide-react';

interface BupotExemptCompaniesModalProps {
  isOpen: boolean;
  onClose: () => void;
  exemptCompanies: BupotExemptCompany[];
  pph23ObligatedCompanies?: Pph23CompanyRule[];
  submissions: Submission[];
  npwpRecords?: NpwpRecord[];
  activeCompanyId?: string;
  userFullName?: string;
  initialTab?: 'obligated' | 'exempt_list' | 'pick_vendors';
  cacheMeta?: Pph23CacheMeta | null;
  onSaveExemptCompanies: (updated: BupotExemptCompany[], deletedId?: string) => void;
  onSavePph23ObligatedCompanies?: (updated: Pph23CompanyRule[], deletedId?: string) => void;
  onSaveClassification?: (params: {
    obligated: Pph23CompanyRule[];
    exempt: BupotExemptCompany[];
    deletedObligatedId?: string;
    deletedExemptId?: string;
  }) => void;
  onRefreshFromFirebase?: () => Promise<void> | void;
}

const formatRupiah = (val: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(val || 0);

export const BupotExemptCompaniesModal: React.FC<BupotExemptCompaniesModalProps> = ({
  isOpen,
  onClose,
  exemptCompanies,
  pph23ObligatedCompanies = [],
  submissions,
  npwpRecords = [],
  activeCompanyId,
  userFullName,
  initialTab = 'obligated',
  cacheMeta,
  onSaveExemptCompanies,
  onSavePph23ObligatedCompanies,
  onSaveClassification,
  onRefreshFromFirebase,
}) => {
  const [activeTab, setActiveTab] = useState<'obligated' | 'exempt_list' | 'pick_vendors'>(initialTab);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newReason, setNewReason] = useState(BUPOT_EXEMPT_REASON_PRESETS[0]);
  const [newNpwp, setNewNpwp] = useState('');
  const [newTaxStatus, setNewTaxStatus] = useState<'PKP' | 'Non-PKP'>('PKP');
  const [newRate, setNewRate] = useState<number>(2);
  const [newServiceType, setNewServiceType] = useState(PPH23_SERVICE_TYPE_PRESETS[0]);
  const [newNotes, setNewNotes] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [errorText, setErrorText] = useState('');
  const [feedbackText, setFeedbackText] = useState('');
  const [isRefreshingFirebase, setIsRefreshingFirebase] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setErrorText('');
    }
  }, [isOpen, initialTab]);

  const cleanCompany = (activeCompanyId || '').toLowerCase().trim();

  const invoiceSubmissions = useMemo(() => {
    return (submissions || []).filter((sub) => {
      if (!sub) return false;
      if (cleanCompany && sub.companyId && sub.companyId.toLowerCase().trim() !== cleanCompany) {
        return false;
      }
      return isExplicitBuktiPotongInvoice(sub);
    });
  }, [submissions, cleanCompany]);

  const findNpwpForName = (name: string): NpwpRecord | undefined => {
    if (!name.trim()) return undefined;
    return (npwpRecords || []).find((r) => isVendorOrCompanyMatch(r.companyName, name));
  };

  // Aggregate unique vendors appearing in Invoice submissions
  const vendorAggregates = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        count: number;
        totalAmount: number;
        latestDate: string;
        exemptMatch?: BupotExemptCompany;
        obligatedMatch?: Pph23CompanyRule;
        npwpMatch?: NpwpRecord;
      }
    >();

    invoiceSubmissions.forEach((sub) => {
      const rawName = (sub.dibayarkanKepada || '').trim();
      if (!rawName) return;
      const key = rawName.toLowerCase();
      const amount =
        typeof sub.invoiceAmount === 'number' && sub.invoiceAmount > 0
          ? sub.invoiceAmount
          : getSubmissionTotalAmount(sub);
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        existing.totalAmount += amount;
        if ((sub.tanggal || '') > existing.latestDate) {
          existing.latestDate = sub.tanggal || existing.latestDate;
        }
      } else {
        map.set(key, {
          name: rawName,
          count: 1,
          totalAmount: amount,
          latestDate: sub.tanggal || '',
          exemptMatch: findBupotExemptCompanyMatch(rawName, exemptCompanies),
          obligatedMatch: findPph23ObligatedCompanyMatch(rawName, pph23ObligatedCompanies),
          npwpMatch: findNpwpForName(rawName),
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [invoiceSubmissions, exemptCompanies, pph23ObligatedCompanies, npwpRecords]);

  const unclassifiedVendors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vendorAggregates.filter((v) => {
      if (v.exemptMatch || v.obligatedMatch) return false;
      if (!q) return true;
      return v.name.toLowerCase().includes(q);
    });
  }, [vendorAggregates, searchQuery]);

  const filteredObligatedCompanies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (pph23ObligatedCompanies || [])
      .map((entry) => {
        const matchedSubs = invoiceSubmissions.filter((sub) =>
          Boolean(findPph23ObligatedCompanyMatch(sub.dibayarkanKepada, [entry]))
        );
        const totalNominal = matchedSubs.reduce(
          (sum, s) =>
            sum + (typeof s.invoiceAmount === 'number' && s.invoiceAmount > 0 ? s.invoiceAmount : getSubmissionTotalAmount(s)),
          0
        );
        const rate = typeof entry.defaultRate === 'number' ? entry.defaultRate : 2;
        return {
          entry,
          matchedCount: matchedSubs.length,
          totalNominal,
          estimatedPph23: Math.round(totalNominal * (rate / 100)),
        };
      })
      .filter(({ entry }) => {
        if (!q) return true;
        return (
          (entry.companyName || '').toLowerCase().includes(q) ||
          (entry.npwpNumber || '').toLowerCase().includes(q) ||
          (entry.serviceType || '').toLowerCase().includes(q) ||
          (entry.notes || '').toLowerCase().includes(q)
        );
      });
  }, [pph23ObligatedCompanies, invoiceSubmissions, searchQuery]);

  const totalExcludedInvoicesCount = useMemo(() => {
    return invoiceSubmissions.filter((sub) =>
      Boolean(findBupotExemptCompanyMatch(sub.dibayarkanKepada, exemptCompanies))
    ).length;
  }, [invoiceSubmissions, exemptCompanies]);

  const totalObligatedInvoicesCount = useMemo(() => {
    return invoiceSubmissions.filter((sub) =>
      Boolean(findPph23ObligatedCompanyMatch(sub.dibayarkanKepada, pph23ObligatedCompanies))
    ).length;
  }, [invoiceSubmissions, pph23ObligatedCompanies]);

  const filteredExemptCompanies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (exemptCompanies || [])
      .map((entry) => {
        const matchedCount = invoiceSubmissions.filter((sub) =>
          Boolean(findBupotExemptCompanyMatch(sub.dibayarkanKepada, [entry]))
        ).length;
        return { entry, matchedCount };
      })
      .filter(({ entry }) => {
        if (!q) return true;
        return (
          (entry.companyName || '').toLowerCase().includes(q) ||
          (entry.reason || '').toLowerCase().includes(q)
        );
      });
  }, [exemptCompanies, invoiceSubmissions, searchQuery]);

  if (!isOpen) return null;

  const persistBoth = (params: {
    obligated: Pph23CompanyRule[];
    exempt: BupotExemptCompany[];
    deletedObligatedId?: string;
    deletedExemptId?: string;
  }) => {
    if (onSaveClassification) {
      onSaveClassification(params);
      return;
    }
    onSaveExemptCompanies(params.exempt, params.deletedExemptId);
    onSavePph23ObligatedCompanies?.(params.obligated, params.deletedObligatedId);
  };

  const handleSaveAsObligated = (
    companyName: string,
    opts?: { npwpNumber?: string; taxStatus?: 'PKP' | 'Non-PKP'; defaultRate?: number; serviceType?: string; notes?: string }
  ) => {
    const cleanName = companyName.trim();
    if (!cleanName) {
      setErrorText('Nama perusahaan / vendor wajib diisi.');
      return;
    }
    const existingExempt = findBupotExemptCompanyMatch(cleanName, exemptCompanies);
    const nextExempt = existingExempt
      ? (exemptCompanies || []).filter((c) => c.id !== existingExempt.id)
      : exemptCompanies;

    const npwpRec = findNpwpForName(cleanName);
    const resolvedNpwp = opts?.npwpNumber?.trim() || npwpRec?.npwpNumber || '';
    const resolvedTaxStatus = opts?.taxStatus || npwpRec?.taxStatus || (resolvedNpwp ? 'PKP' : 'Non-PKP');
    const resolvedRate =
      typeof opts?.defaultRate === 'number' && Number.isFinite(opts.defaultRate)
        ? opts.defaultRate
        : resolvedNpwp
        ? 2
        : 4;

    const { nextList: nextObligated, wasUpdated } = addCompanyToPph23ObligatedList(
      pph23ObligatedCompanies,
      cleanName,
      {
        npwpNumber: resolvedNpwp,
        taxStatus: resolvedTaxStatus,
        defaultRate: resolvedRate,
        serviceType: opts?.serviceType || PPH23_SERVICE_TYPE_PRESETS[0],
        notes: opts?.notes,
        addedBy: userFullName,
      }
    );

    persistBoth({
      obligated: nextObligated,
      exempt: nextExempt,
      deletedExemptId: existingExempt?.id,
    });
    setFeedbackText(
      wasUpdated
        ? `Data Kena PPh 23 untuk "${cleanName}" diperbarui dan tersimpan ke Firebase & cache.`
        : `"${cleanName}" tersimpan ke daftar Perusahaan Kena PPh 23 Bupot (Tarif ${resolvedRate}%).`
    );
  };

  const handleSaveAsExempt = (companyName: string, reason?: string) => {
    const cleanName = companyName.trim();
    if (!cleanName) {
      setErrorText('Nama perusahaan / vendor wajib diisi.');
      return;
    }
    const existingObligated = findPph23ObligatedCompanyMatch(cleanName, pph23ObligatedCompanies);
    const nextObligated = existingObligated
      ? (pph23ObligatedCompanies || []).filter((c) => c.id !== existingObligated.id)
      : pph23ObligatedCompanies;

    const { nextList: nextExempt, wasUpdated } = addCompanyToBupotExemptList(
      exemptCompanies,
      cleanName,
      reason || BUPOT_EXEMPT_REASON_PRESETS[0],
      userFullName
    );

    persistBoth({
      obligated: nextObligated,
      exempt: nextExempt,
      deletedObligatedId: existingObligated?.id,
    });
    setFeedbackText(
      wasUpdated
        ? `Data Non-Bupot "${cleanName}" diperbarui di daftar Bebas E-Bupot.`
        : `"${cleanName}" tersimpan ke daftar Tidak Kena PPh 23 / Bebas E-Bupot.`
    );
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText('');
    setFeedbackText('');
    const trimmed = newCompanyName.trim();
    if (!trimmed) {
      setErrorText('Nama perusahaan / vendor wajib diisi.');
      return;
    }

    if (activeTab === 'obligated') {
      handleSaveAsObligated(trimmed, {
        npwpNumber: newNpwp,
        taxStatus: newTaxStatus,
        defaultRate: newRate,
        serviceType: newServiceType,
        notes: newNotes,
      });
      setNewCompanyName('');
      setNewNpwp('');
      setNewNotes('');
    } else {
      handleSaveAsExempt(trimmed, newReason);
      setNewCompanyName('');
    }
  };

  const handleRemoveObligated = (entry: Pph23CompanyRule) => {
    setErrorText('');
    const updated = (pph23ObligatedCompanies || []).filter((item) => item.id !== entry.id);
    persistBoth({
      obligated: updated,
      exempt: exemptCompanies,
      deletedObligatedId: entry.id,
    });
    setFeedbackText(`"${entry.companyName}" dihapus dari daftar tersimpan Kena PPh 23.`);
  };

  const handleRemoveExempt = (entry: BupotExemptCompany) => {
    setErrorText('');
    const updated = (exemptCompanies || []).filter((item) => item.id !== entry.id);
    persistBoth({
      obligated: pph23ObligatedCompanies,
      exempt: updated,
      deletedExemptId: entry.id,
    });
    setFeedbackText(`"${entry.companyName}" dihapus dari daftar Non-Bupot (kembali dihitung E-Bupot).`);
  };

  const handleManualFirebaseRefresh = async () => {
    if (!onRefreshFromFirebase || isRefreshingFirebase) return;
    setIsRefreshingFirebase(true);
    setErrorText('');
    try {
      await onRefreshFromFirebase();
      setFeedbackText('Berhasil memuat & menyegarkan data perusahaan Kena PPh 23 & Non-Bupot dari Firebase (1 read), lalu diperbarui ke cache.');
    } catch (err: any) {
      setErrorText(`Gagal memuat ulang dari Firebase: ${err?.message || err}`);
    } finally {
      setIsRefreshingFirebase(false);
    }
  };

  const handleCompanyNameChange = (val: string) => {
    setNewCompanyName(val);
    if (activeTab === 'obligated' && val.trim().length >= 3) {
      const matchedNpwp = findNpwpForName(val);
      if (matchedNpwp) {
        setNewNpwp(matchedNpwp.npwpNumber || '');
        setNewTaxStatus(matchedNpwp.taxStatus || 'PKP');
        setNewRate(2);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto print:hidden">
      <div className="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-4xl overflow-hidden my-auto flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-stone-900 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[10px] font-mono font-bold uppercase tracking-wider">
              <Cloud size={11} />
              Tersimpan Permanen di Firebase · Cache-First Hemat Kuota
            </div>
            <h3 className="text-base sm:text-lg font-black tracking-tight">
              Master Perusahaan Kena PPh 23 Bupot &amp; Non-Bupot
            </h3>
            <p className="text-xs text-stone-300">
              Daftar perusahaan <strong>Kena PPh 23 (Wajib Bupot)</strong> dan <strong>Tidak Kena PPh 23 (Non-Bupot)</strong> tersimpan di Firebase agar tetap aman saat aplikasi di-update atau redeploy.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-stone-800 text-stone-300 hover:text-white cursor-pointer shrink-0"
            title="Tutup"
          >
            <X size={18} />
          </button>
        </div>

        {/* Firebase Cache Status Strip */}
        <div className="px-4 sm:px-5 py-2.5 bg-emerald-50/70 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
          <div className="flex flex-wrap items-center gap-2 text-emerald-900">
            <Database size={13} className="text-emerald-700 shrink-0" />
            <span>
              <strong>Mode Hemat Kuota Aktif:</strong>{' '}
              {cacheMeta?.source === 'cache' && cacheMeta?.hydratedFromFirebase
                ? 'Data dibaca langsung dari Cache Lokal (0 Read Firebase).'
                : cacheMeta?.hydratedFromFirebase
                ? 'Sudah tersinkron dari Firebase dan disimpan ke Cache Lokal.'
                : 'Membaca Firebase hanya jika cache kosong.'}
            </span>
            {cacheMeta?.lastReadAt && (
              <span className="font-mono text-[10px] text-emerald-700 bg-white px-2 py-0.5 rounded-md border border-emerald-200">
                Sync Terakhir: {new Date(cacheMeta.lastReadAt).toLocaleString('id-ID')}
              </span>
            )}
          </div>
          {onRefreshFromFirebase && (
            <button
              type="button"
              onClick={handleManualFirebaseRefresh}
              disabled={isRefreshingFirebase}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-[11px] transition cursor-pointer disabled:opacity-60"
              title="Tarik ulang data terbaru dari Firebase Firestore (1x baca)"
            >
              <RefreshCw size={12} className={isRefreshingFirebase ? 'animate-spin' : ''} />
              <span>{isRefreshingFirebase ? 'Menyinkronkan...' : 'Muat Ulang dari Firebase'}</span>
            </button>
          )}
        </div>

        {/* Add Company Form */}
        {activeTab !== 'pick_vendors' && (
          <form
            onSubmit={handleFormSubmit}
            className="p-4 sm:p-5 bg-stone-50 border-b border-stone-200 space-y-3 shrink-0"
          >
            {activeTab === 'obligated' ? (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-bold text-stone-700 mb-1">
                    Nama Perusahaan Kena PPh 23 *
                  </label>
                  <input
                    type="text"
                    list="pph23-vendor-suggestions"
                    value={newCompanyName}
                    onChange={(e) => handleCompanyNameChange(e.target.value)}
                    placeholder="Misal: PT. Anindya Wiraputra Konsult"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs text-stone-900 focus:border-emerald-500 outline-none"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-bold text-stone-700 mb-1">
                    NPWP Vendor (Opsional)
                  </label>
                  <input
                    type="text"
                    value={newNpwp}
                    onChange={(e) => setNewNpwp(e.target.value)}
                    placeholder="00.000.000.0-000.000"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs font-mono text-stone-900 focus:border-emerald-500 outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-stone-700 mb-1">
                    Tarif PPh 23 (%)
                  </label>
                  <select
                    value={newRate}
                    onChange={(e) => setNewRate(Number(e.target.value) || 2)}
                    className="w-full px-2.5 py-2 rounded-xl border border-stone-300 bg-white text-xs font-bold text-stone-900 focus:border-emerald-500 outline-none cursor-pointer"
                  >
                    <option value={2}>2% (NPWP)</option>
                    <option value={4}>4% (Non-NPWP)</option>
                    <option value={1.5}>1.5%</option>
                    <option value={0.5}>0.5%</option>
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-3xs transition cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>Simpan Kena PPh 23</span>
                  </button>
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-[11px] font-bold text-stone-700 mb-1">
                    Jenis Jasa / Objek PPh 23
                  </label>
                  <input
                    type="text"
                    list="pph23-service-presets"
                    value={newServiceType}
                    onChange={(e) => setNewServiceType(e.target.value)}
                    placeholder="Misal: Jasa Konsultan / Sewa Alat"
                    className="w-full px-3 py-1.5 rounded-xl border border-stone-300 bg-white text-xs text-stone-900 focus:border-emerald-500 outline-none"
                  />
                  <datalist id="pph23-service-presets">
                    {PPH23_SERVICE_TYPE_PRESETS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-[11px] font-bold text-stone-700 mb-1">
                    Catatan Tambahan (Opsional)
                  </label>
                  <input
                    type="text"
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder="Keterangan Bupot Coretax / kontrak..."
                    className="w-full px-3 py-1.5 rounded-xl border border-stone-300 bg-white text-xs text-stone-900 focus:border-emerald-500 outline-none"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-bold text-stone-700 mb-1">
                    Nama Perusahaan / Vendor Non-Bupot *
                  </label>
                  <input
                    type="text"
                    list="pph23-vendor-suggestions"
                    value={newCompanyName}
                    onChange={(e) => setNewCompanyName(e.target.value)}
                    placeholder="Misal: PT. OOWL INDONESIA / Riyusron"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs text-stone-900 focus:border-amber-500 outline-none"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-bold text-stone-700 mb-1">
                    Alasan Tidak Dipotong PPh 23
                  </label>
                  <input
                    type="text"
                    list="bupot-reason-presets"
                    value={newReason}
                    onChange={(e) => setNewReason(e.target.value)}
                    placeholder="Pembelian Barang / Non-PPh 23"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs text-stone-900 focus:border-amber-500 outline-none"
                  />
                  <datalist id="bupot-reason-presets">
                    {BUPOT_EXEMPT_REASON_PRESETS.map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>
                </div>

                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs shadow-3xs transition cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>Simpan Non-Bupot</span>
                  </button>
                </div>
              </div>
            )}

            <datalist id="pph23-vendor-suggestions">
              {vendorAggregates.map((v) => (
                <option key={v.name} value={v.name} />
              ))}
            </datalist>
          </form>
        )}

        {(errorText || feedbackText) && (
          <div className="px-4 sm:px-5 pt-3 space-y-2 shrink-0 bg-white">
            {errorText && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                {errorText}
              </div>
            )}
            {feedbackText && (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                  {feedbackText}
                </span>
                <button
                  type="button"
                  onClick={() => setFeedbackText('')}
                  className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Sub-Tabs & Search */}
        <div className="px-4 sm:px-5 pt-3 pb-3 border-b border-stone-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 shrink-0 bg-white">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('obligated')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                activeTab === 'obligated'
                  ? 'bg-emerald-600 text-white border-emerald-700 font-black'
                  : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200'
              }`}
            >
              <ShieldCheck size={13} />
              <span>Kena PPh 23 Bupot ({pph23ObligatedCompanies.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('exempt_list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                activeTab === 'exempt_list'
                  ? 'bg-stone-900 text-white border-stone-900 font-black'
                  : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200'
              }`}
            >
              <ShieldOff size={13} />
              <span>Tidak Kena PPh 23 ({exemptCompanies.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('pick_vendors')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                activeTab === 'pick_vendors'
                  ? 'bg-amber-500 text-stone-950 border-amber-600 font-black'
                  : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200'
              }`}
            >
              <Building2 size={13} />
              <span>Vendor Invoice Lainnya ({unclassifiedVendors.length})</span>
            </button>
          </div>

          <div className="relative w-full lg:w-64">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama perusahaan / NPWP..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-amber-500 outline-none text-xs text-stone-900"
            />
          </div>
        </div>

        {/* Body List */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-2.5 flex-1 bg-white">
          {activeTab === 'obligated' ? (
            filteredObligatedCompanies.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <ShieldCheck size={30} className="mx-auto text-emerald-400" />
                <h4 className="text-sm font-black text-stone-800">
                  {pph23ObligatedCompanies.length === 0
                    ? 'Belum Ada Perusahaan Kena PPh 23 Bupot yang Disimpan Khusus'
                    : 'Tidak Ada Perusahaan Kena PPh 23 yang Cocok'}
                </h4>
                <p className="text-xs text-stone-500 max-w-md mx-auto">
                  Simpan perusahaan yang rutin wajib dipotong PPh 23 di form atas atau pilih dari{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('pick_vendors')}
                    className="font-bold text-emerald-700 underline cursor-pointer"
                  >
                    Vendor Invoice Lainnya
                  </button>{' '}
                  agar datanya tersimpan di Firebase &amp; tidak hilang saat redeploy.
                </p>
              </div>
            ) : (
              filteredObligatedCompanies.map(({ entry, matchedCount, totalNominal, estimatedPph23 }) => (
                <div
                  key={entry.id}
                  className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/35 hover:bg-emerald-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-stone-900 truncate">
                        {entry.companyName}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-mono font-bold">
                        Tarif {entry.defaultRate ?? 2}%
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-white text-emerald-900 border border-emerald-200 text-[10px] font-mono font-bold">
                        {matchedCount} Invoice · {formatRupiah(totalNominal)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-stone-600">
                      <span>
                        Objek: <strong>{entry.serviceType || 'Jasa Kena PPh 23'}</strong>
                      </span>
                      {entry.npwpNumber && (
                        <span className="font-mono text-[11px] text-indigo-800">
                          NPWP: <strong>{entry.npwpNumber}</strong>
                        </span>
                      )}
                      {matchedCount > 0 && (
                        <span className="font-mono text-[11px] text-amber-800">
                          Est. PPh 23: <strong>- {formatRupiah(estimatedPph23)}</strong>
                        </span>
                      )}
                    </div>
                    {entry.notes && (
                      <div className="text-[11px] text-stone-500 italic">Catatan: {entry.notes}</div>
                    )}
                    <div className="text-[10px] font-mono text-stone-400">
                      Tersimpan: {new Date(entry.createdAt).toLocaleDateString('id-ID')}
                      {entry.addedBy ? ` · Oleh ${entry.addedBy}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSaveAsExempt(entry.companyName, BUPOT_EXEMPT_REASON_PRESETS[0])}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-amber-50 text-stone-700 hover:text-amber-900 border border-stone-300 hover:border-amber-300 text-xs font-bold transition cursor-pointer"
                      title="Pindahkan ke daftar Tidak Kena PPh 23 / Non-Bupot"
                    >
                      <ArrowLeftRight size={12} />
                      <span>Pindah ke Non-Bupot</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveObligated(entry)}
                      className="p-1.5 rounded-xl bg-white hover:bg-rose-50 text-stone-400 hover:text-rose-700 border border-stone-200 hover:border-rose-200 transition cursor-pointer"
                      title="Hapus dari daftar tersimpan"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))
            )
          ) : activeTab === 'exempt_list' ? (
            filteredExemptCompanies.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <ShieldOff size={30} className="mx-auto text-stone-300" />
                <h4 className="text-sm font-black text-stone-800">
                  {exemptCompanies.length === 0
                    ? 'Belum Ada Perusahaan di Daftar Non-Bupot'
                    : 'Tidak Ada Perusahaan yang Cocok dengan Pencarian'}
                </h4>
                <p className="text-xs text-stone-500 max-w-md mx-auto">
                  Tambahkan nama vendor/perusahaan di atas atau klik tab{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('pick_vendors')}
                    className="font-bold text-amber-700 underline cursor-pointer"
                  >
                    Vendor Invoice Lainnya
                  </button>{' '}
                  untuk memilih langsung dari daftar tagihan Anda.
                </p>
              </div>
            ) : (
              filteredExemptCompanies.map(({ entry, matchedCount }) => (
                <div
                  key={entry.id}
                  className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60 hover:bg-stone-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-stone-900 truncate">
                        {entry.companyName}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-mono font-bold">
                        {matchedCount} Invoice Dikecualikan
                      </span>
                    </div>
                    <div className="text-xs text-stone-600">
                      Alasan: <strong>{entry.reason || 'Tidak dipotong PPh 23'}</strong>
                    </div>
                    <div className="text-[10px] font-mono text-stone-400">
                      Ditambahkan: {new Date(entry.createdAt).toLocaleDateString('id-ID')}
                      {entry.addedBy ? ` · Oleh ${entry.addedBy}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSaveAsObligated(entry.companyName)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-stone-700 hover:text-emerald-800 border border-stone-300 hover:border-emerald-300 text-xs font-bold transition cursor-pointer"
                      title="Pindahkan perusahaan ini ke daftar Kena PPh 23 Bupot"
                    >
                      <ArrowLeftRight size={12} />
                      <span>Pindah ke Kena PPh 23</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveExempt(entry)}
                      className="p-1.5 rounded-xl bg-white hover:bg-rose-50 text-stone-400 hover:text-rose-700 border border-stone-200 hover:border-rose-200 transition cursor-pointer"
                      title="Hapus pengecualian"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))
            )
          ) : unclassifiedVendors.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <CheckCircle2 size={30} className="mx-auto text-emerald-400" />
              <h4 className="text-sm font-black text-stone-800">
                Seluruh Vendor Invoice Sudah Dikelompokkan
              </h4>
              <p className="text-xs text-stone-500">
                Semua vendor dari transaksi Invoice sudah tersimpan di daftar Kena PPh 23 atau Tidak Kena PPh 23, atau belum ada transaksi Invoice baru.
              </p>
            </div>
          ) : (
            unclassifiedVendors.map((vendor) => (
              <div
                key={vendor.name}
                className="p-3.5 rounded-xl border border-stone-200 hover:border-amber-300 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black text-stone-900 truncate">
                      {vendor.name}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-stone-100 border border-stone-200 font-mono text-[10px] font-bold text-stone-700">
                      {vendor.count} Invoice
                    </span>
                    {vendor.npwpMatch && (
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 font-mono text-[10px] font-bold text-indigo-800">
                        NPWP: {vendor.npwpMatch.npwpNumber}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-stone-500 font-mono">
                    Total Akumulasi: <strong className="text-stone-800">{formatRupiah(vendor.totalAmount)}</strong>
                    {vendor.latestDate ? ` · Terakhir ${vendor.latestDate}` : ''}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSaveAsObligated(vendor.name)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black transition cursor-pointer"
                  >
                    <ShieldCheck size={13} />
                    <span>Kena PPh 23</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveAsExempt(vendor.name, newReason)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-500 text-amber-950 border border-amber-300 hover:border-amber-500 text-xs font-black transition cursor-pointer"
                  >
                    <ShieldOff size={13} />
                    <span>Non-Bupot</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-stone-50 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600 shrink-0">
          <span>
            <strong className="text-emerald-800">{pph23ObligatedCompanies.length}</strong> PT Kena PPh 23 ({totalObligatedInvoicesCount} invoice) ·{' '}
            <strong className="text-amber-800">{exemptCompanies.length}</strong> PT Non-Bupot ({totalExcludedInvoicesCount} invoice dikecualikan)
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs cursor-pointer"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
};
