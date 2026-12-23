import React, { useEffect, useMemo, useState } from 'react';
import {
  AgendaItem,
  BupotExemptCompany,
  MonthlyRecurringTransaction,
  NpwpRecord,
  Pph23CacheMeta,
  Pph23CompanyRule,
  Submission,
} from '../types';
import { isVendorOrCompanyMatch } from '../utils';
import {
  BUPOT_EXEMPT_REASON_PRESETS,
  addCompanyToBupotExemptList,
  addCompanyToPph23ObligatedList,
  findBupotExemptCompanyMatch,
  findPph23ObligatedCompanyMatch,
  removeCompanyMatchFromList,
} from '../utils/bupotExemption';
import {
  MONTHLY_TRANSACTION_PRESETS,
  MonthlyDetectionResult,
  buildAutoKeywords,
  detectMonthlyExecutionForMonth,
  formatMonthKeyIndonesian,
  getJakartaTodayParts,
  getSubmissionTotalAmount,
  isSubmissionSettledForMonthly,
  shiftMonthKey,
} from '../utils/monthlyTransactions';
import {
  calculateTaxDueDate,
  filterOutAutoDjpBupotAgendaItems,
  isAutoDjpBupotAgendaItem,
  isExplicitBuktiPotongInvoice,
  isInvoiceDjpReported,
} from '../utils/agendaTaxSync';
import { AgendaManager } from './AgendaManager';
import { CoretaxVoucherViewerModal } from './CoretaxVoucherViewerModal';
import { BupotExemptCompaniesModal } from './BupotExemptCompaniesModal';
import { calculateInvoiceDpp } from './Pph23BupotRecap';
import {
  ArrowLeft,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  ExternalLink,
  FileCheck2,
  FileText,
  Link2,
  PauseCircle,
  PlayCircle,
  Plus,
  Receipt,
  Repeat,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  X,
  AlertTriangle,
} from 'lucide-react';

interface MonthlyTransactionsManagerProps {
  items: MonthlyRecurringTransaction[];
  submissions: Submission[];
  activeCompanyId?: string;
  userProfile?: any;
  onSaveItems: (updated: MonthlyRecurringTransaction[], deletedId?: string) => void;
  onCreateVoucher: (item: MonthlyRecurringTransaction, targetMonth: string) => void;
  onViewVoucher: (submission: Submission) => void;
  onUploadPaymentProof?: (submission: Submission) => void;
  onUpdateSubmission?: (submission: Submission) => Promise<void> | void;
  onOpenPph23View?: () => void;
  onBackToList: () => void;
  agendaItems?: AgendaItem[];
  onSaveAgendaItems?: (items: AgendaItem[]) => void;
  npwpRecords?: NpwpRecord[];
  onSaveNpwpRecords?: (records: NpwpRecord[]) => Promise<{ firestoreSynced: boolean; error?: string }> | void;
  bupotExemptCompanies?: BupotExemptCompany[];
  pph23ObligatedCompanies?: Pph23CompanyRule[];
  onSaveBupotExemptCompanies?: (updated: BupotExemptCompany[], deletedId?: string) => void;
  onSavePph23ObligatedCompanies?: (updated: Pph23CompanyRule[], deletedId?: string) => void;
  onSavePph23Classification?: (params: {
    obligated: Pph23CompanyRule[];
    exempt: BupotExemptCompany[];
    deletedObligatedId?: string;
    deletedExemptId?: string;
  }) => void;
  pph23CacheMeta?: Pph23CacheMeta | null;
  onRefreshPph23FromFirebase?: () => Promise<void> | void;
  initialSubTab?: 'all' | 'recurring' | 'bupot_djp' | 'agenda';
  onSubTabChange?: (tab: 'all' | 'recurring' | 'bupot_djp' | 'agenda') => void;
}

const DEFAULT_CATEGORIES = [
  'Biaya Gaji',
  'Biaya Operasional',
  'Perlengkapan Kantor',
  'Pemeliharaan AC',
  'Transportasi',
  'Petty Cash Kantor Pusat',
  'Petty Cash Lapangan',
  'Biaya Perjalanan Dinas (SPPD)',
  'Pinjaman Perusahaan',
  'Hutang Pihak Ketiga',
];

const formatRupiah = (val: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(val || 0);

const PPH23_PAYMENT_EXCLUDE_REASON_PRESETS = [
  'PPh 23 sudah dipotong / disetor terpisah',
  'Gross-up / ditanggung vendor',
  'Pembelian barang (bukan objek potong PPh 23)',
  'Tidak ikut dibayar bulan ini (ditunda)',
  'Transaksi dibatalkan / koreksi faktur',
];

interface FormState {
  id?: string;
  title: string;
  category: string;
  recipient: string;
  defaultAmount: string;
  paymentMethod: 'Cek/Transfer' | 'Tunai';
  dueDay: number;
  keywordsText: string;
  notes: string;
  isActive: boolean;
}

export const MonthlyTransactionsManager: React.FC<MonthlyTransactionsManagerProps> = ({
  items,
  submissions,
  activeCompanyId = 'nmsa',
  userProfile,
  onSaveItems,
  onCreateVoucher,
  onViewVoucher,
  onUploadPaymentProof,
  onUpdateSubmission,
  onOpenPph23View,
  onBackToList,
  agendaItems = [],
  onSaveAgendaItems,
  npwpRecords = [],
  onSaveNpwpRecords,
  bupotExemptCompanies = [],
  pph23ObligatedCompanies = [],
  onSaveBupotExemptCompanies,
  onSavePph23ObligatedCompanies,
  onSavePph23Classification,
  pph23CacheMeta,
  onRefreshPph23FromFirebase,
  initialSubTab = 'all',
  onSubTabChange,
}) => {
  const today = useMemo(() => getJakartaTodayParts(), []);
  const [activeSubTab, setActiveSubTab] = useState<'all' | 'recurring' | 'bupot_djp' | 'agenda'>(initialSubTab || 'all');
  const [selectedMonth, setSelectedMonth] = useState<string>(today.monthKey);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'executed' | 'overdue' | 'paused'>('all');
  const [agendaAddTrigger, setAgendaAddTrigger] = useState(0);
  const [coretaxPreviewSub, setCoretaxPreviewSub] = useState<Submission | null>(null);

  // States for DJP Bukti Potong (< Tgl 5)
  const defaultBupotPeriod = useMemo(() => shiftMonthKey(today.monthKey, -1), [today.monthKey]);
  const [bupotSearchQuery, setBupotSearchQuery] = useState('');
  const [bupotStatusFilter, setBupotStatusFilter] = useState<'all' | 'pending' | 'reported' | 'pph_excluded' | 'exempted'>('all');
  const [bupotPeriodFilter, setBupotPeriodFilter] = useState<string>(() => shiftMonthKey(today.monthKey, -1));
  const [editingBupotId, setEditingBupotId] = useState<string | null>(null);
  const [bupotNumberDraft, setBupotNumberDraft] = useState<string>('');
  const [bupotNoteDraft, setBupotNoteDraft] = useState<string>('');
  const [savingBupotId, setSavingBupotId] = useState<string | null>(null);
  const [isExemptModalOpen, setIsExemptModalOpen] = useState(false);
  const [exemptDraftSubId, setExemptDraftSubId] = useState<string | null>(null);
  const [exemptReasonDraft, setExemptReasonDraft] = useState<string>(BUPOT_EXEMPT_REASON_PRESETS[0]);
  const [excludePphDraftSubId, setExcludePphDraftSubId] = useState<string | null>(null);
  const [excludePphReasonDraft, setExcludePphReasonDraft] = useState<string>(PPH23_PAYMENT_EXCLUDE_REASON_PRESETS[0]);

  useEffect(() => {
    setActiveSubTab(initialSubTab || 'all');
  }, [initialSubTab]);

  const handleSwitchSubTab = (tab: 'all' | 'recurring' | 'bupot_djp' | 'agenda') => {
    setActiveSubTab(tab);
    onSubTabChange?.(tab);
  };

  const scrollToSection = (sectionId: string, fallbackTab: 'recurring' | 'bupot_djp' | 'agenda') => {
    if (activeSubTab !== 'all') {
      handleSwitchSubTab(fallbackTab);
      return;
    }
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Add / Edit Modal State
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formState, setFormState] = useState<FormState>({
    title: '',
    category: 'Biaya Operasional',
    recipient: '',
    defaultAmount: '',
    paymentMethod: 'Cek/Transfer',
    dueDay: 15,
    keywordsText: '',
    notes: '',
    isActive: true,
  });
  const [formError, setFormError] = useState('');

  // Link existing voucher modal state
  const [linkTargetItem, setLinkTargetItem] = useState<MonthlyRecurringTransaction | null>(null);
  const [linkSearch, setLinkSearch] = useState('');

  // Inline delete confirm ID
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const cleanCompany = (activeCompanyId || userProfile?.companyId || 'nmsa').toLowerCase().trim();

  // Seluruh transaksi Invoice otomatis terbaca di kolom Wajib Bupot DJP (< Tgl 5 bulan berikutnya)
  const legacyDjpLinkedCodes = useMemo(() => {
    const codeSet = new Set<string>();
    (agendaItems || []).forEach((item) => {
      if (!isAutoDjpBupotAgendaItem(item)) return;
      if (item.voucherCode) {
        item.voucherCode.split(',').forEach((c) => {
          const clean = c.trim().toLowerCase();
          if (clean) codeSet.add(clean);
        });
      }
      if (Array.isArray(item.linkedVoucherCodes)) {
        item.linkedVoucherCodes.forEach((c) => {
          const clean = String(c || '').trim().toLowerCase();
          if (clean) codeSet.add(clean);
        });
      }
    });
    return codeSet;
  }, [agendaItems]);

  const allTaggedDjpInvoices = useMemo(() => {
    return (submissions || [])
      .filter((sub) => {
        const sc = (sub.companyId || cleanCompany).toLowerCase().trim();
        if (sub.companyId && sc !== cleanCompany) return false;
        const kodeLow = String(sub.kode || '').trim().toLowerCase();
        const idLow = String(sub.id || '').trim().toLowerCase();
        const invLow = String(sub.invoiceNumber || '').trim().toLowerCase();
        const inLegacyDjpAgenda =
          (kodeLow && legacyDjpLinkedCodes.has(kodeLow)) ||
          (idLow && legacyDjpLinkedCodes.has(idLow)) ||
          (invLow && legacyDjpLinkedCodes.has(invLow));
        return isExplicitBuktiPotongInvoice(sub) || inLegacyDjpAgenda;
      })
      .map((sub) => {
        const taxDue = calculateTaxDueDate(sub.tanggal);
        const isReported = isInvoiceDjpReported(sub);
        const exemptMatch = findBupotExemptCompanyMatch(sub.dibayarkanKepada, bupotExemptCompanies);
        const obligatedMatch = exemptMatch
          ? undefined
          : findPph23ObligatedCompanyMatch(sub.dibayarkanKepada, pph23ObligatedCompanies);
        const matchedNpwp = npwpRecords.find((r) =>
          isVendorOrCompanyMatch(r.companyName, sub.dibayarkanKepada)
        );
        const npwpText = matchedNpwp?.npwpNumber || sub.vendorNpwp || obligatedMatch?.npwpNumber;
        const amount =
          typeof sub.invoiceAmount === 'number' && sub.invoiceAmount > 0
            ? sub.invoiceAmount
            : getSubmissionTotalAmount(sub);
        const dpp = calculateInvoiceDpp(sub);
        const defaultPphRate =
          typeof obligatedMatch?.defaultRate === 'number'
            ? obligatedMatch.defaultRate
            : npwpText
            ? 2
            : 4;
        const pph23Rate = sub.pph23Rate !== undefined ? sub.pph23Rate : defaultPphRate;
        const rawPph23Amount =
          sub.pph23Amount !== undefined ? sub.pph23Amount : Math.round(dpp * (pph23Rate / 100));
        const isPph23Excluded = Boolean(sub.pph23PaymentExcluded);
        const payablePph23Amount = isPph23Excluded ? 0 : rawPph23Amount;
        const todayMs = Date.parse(`${today.dateStr}T00:00:00Z`) || Date.now();
        const dueMs = Date.parse(`${taxDue.dueDate}T00:00:00Z`) || todayMs;
        const daysLeft = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24));
        const isOverdue = !isReported && !exemptMatch && today.dateStr >= taxDue.dueDate;
        const isDueSoon = !isReported && !exemptMatch && !isOverdue && daysLeft <= 7;
        return {
          sub,
          taxDue,
          isReported,
          exemptMatch,
          obligatedMatch,
          npwpText,
          daysLeft,
          isOverdue,
          isDueSoon,
          amount,
          dpp,
          pph23Rate,
          rawPph23Amount,
          isPph23Excluded,
          payablePph23Amount,
        };
      })
      .sort((a, b) => {
        if (a.isReported !== b.isReported) return a.isReported ? 1 : -1;
        return a.taxDue.dueDate.localeCompare(b.taxDue.dueDate) || String(b.sub.tanggal || '').localeCompare(String(a.sub.tanggal || ''));
      });
  }, [submissions, cleanCompany, today.dateStr, legacyDjpLinkedCodes, bupotExemptCompanies, pph23ObligatedCompanies, npwpRecords]);

  const explicitDjpInvoices = useMemo(
    () => allTaggedDjpInvoices.filter((entry) => !entry.exemptMatch),
    [allTaggedDjpInvoices]
  );

  const exemptedDjpInvoices = useMemo(
    () => allTaggedDjpInvoices.filter((entry) => Boolean(entry.exemptMatch)),
    [allTaggedDjpInvoices]
  );

  const periodFilteredExplicitInvoices = useMemo(() => {
    if (bupotPeriodFilter === 'ALL') return explicitDjpInvoices;
    return explicitDjpInvoices.filter((x) => x.taxDue.taxPeriod === bupotPeriodFilter);
  }, [explicitDjpInvoices, bupotPeriodFilter]);

  const periodFilteredExemptedInvoices = useMemo(() => {
    if (bupotPeriodFilter === 'ALL') return exemptedDjpInvoices;
    return exemptedDjpInvoices.filter((x) => x.taxDue.taxPeriod === bupotPeriodFilter);
  }, [exemptedDjpInvoices, bupotPeriodFilter]);

  const bupotStats = useMemo(() => {
    const total = periodFilteredExplicitInvoices.length;
    const reported = periodFilteredExplicitInvoices.filter((x) => x.isReported).length;
    const pending = total - reported;
    const overdue = periodFilteredExplicitInvoices.filter((x) => x.isOverdue).length;
    const exemptedCount = periodFilteredExemptedInvoices.length;
    const totalNominal = periodFilteredExplicitInvoices.reduce((acc, x) => acc + (x.amount || 0), 0);
    const totalDpp = periodFilteredExplicitInvoices.reduce((acc, x) => acc + (x.dpp || 0), 0);
    const totalPph23Payable = periodFilteredExplicitInvoices.reduce(
      (acc, x) => acc + (x.payablePph23Amount || 0),
      0
    );
    const totalPph23PendingPayable = periodFilteredExplicitInvoices
      .filter((x) => !x.isReported)
      .reduce((acc, x) => acc + (x.payablePph23Amount || 0), 0);
    const totalPph23ReportedPayable = periodFilteredExplicitInvoices
      .filter((x) => x.isReported)
      .reduce((acc, x) => acc + (x.payablePph23Amount || 0), 0);
    const pph23ExcludedCount = periodFilteredExplicitInvoices.filter((x) => x.isPph23Excluded).length;
    const totalPph23Excluded = periodFilteredExplicitInvoices
      .filter((x) => x.isPph23Excluded)
      .reduce((acc, x) => acc + (x.rawPph23Amount || 0), 0);
    return {
      total,
      reported,
      pending,
      overdue,
      exemptedCount,
      totalNominal,
      totalDpp,
      totalPph23Payable,
      totalPph23PendingPayable,
      totalPph23ReportedPayable,
      pph23ExcludedCount,
      totalPph23Excluded,
    };
  }, [periodFilteredExplicitInvoices, periodFilteredExemptedInvoices]);

  const bupotAvailablePeriods = useMemo(() => {
    const periods = new Set<string>([defaultBupotPeriod]);
    allTaggedDjpInvoices.forEach((x) => periods.add(x.taxDue.taxPeriod));
    return Array.from(periods).sort().reverse();
  }, [allTaggedDjpInvoices, defaultBupotPeriod]);

  const effectiveAgendaItems = useMemo(() => {
    return filterOutAutoDjpBupotAgendaItems(agendaItems || []);
  }, [agendaItems]);

  const agendaStats = useMemo(() => {
    const activeCount = effectiveAgendaItems.filter((it) => it.status === 'pending').length;
    const overdueCount = effectiveAgendaItems.filter((it) => it.status === 'pending' && it.dueDate < today.dateStr).length;
    const dueOrOverdueCount = effectiveAgendaItems.filter((it) => it.status === 'pending' && it.dueDate <= today.dateStr).length;
    const completedCount = effectiveAgendaItems.filter((it) => it.status === 'completed').length;
    return { activeCount, overdueCount, dueOrOverdueCount, completedCount };
  }, [effectiveAgendaItems, today.dateStr]);

  const filteredDjpInvoices = useMemo(() => {
    const q = bupotSearchQuery.trim().toLowerCase();
    const baseList = bupotStatusFilter === 'exempted' ? exemptedDjpInvoices : explicitDjpInvoices;
    return baseList.filter((entry) => {
      if (bupotPeriodFilter !== 'ALL' && entry.taxDue.taxPeriod !== bupotPeriodFilter) return false;
      if (bupotStatusFilter === 'pending' && entry.isReported) return false;
      if (bupotStatusFilter === 'reported' && !entry.isReported) return false;
      if (bupotStatusFilter === 'pph_excluded' && !entry.isPph23Excluded) return false;
      if (!q) return true;
      const hay = `${entry.sub.kode || ''} ${entry.sub.invoiceNumber || ''} ${entry.sub.dibayarkanKepada || ''} ${entry.sub.bupotNumber || ''} ${entry.sub.notes || ''} ${entry.sub.pph23PaymentExcludedReason || ''} ${entry.exemptMatch?.reason || ''} ${entry.taxDue.monthName} ${entry.taxDue.nextMonthName}`.toLowerCase();
      return hay.includes(q);
    });
  }, [explicitDjpInvoices, exemptedDjpInvoices, bupotPeriodFilter, bupotStatusFilter, bupotSearchQuery]);

  const handleConfirmExcludeCompany = (companyName: string, reason?: string) => {
    if ((!onSaveBupotExemptCompanies && !onSavePph23Classification) || !companyName.trim()) return;
    const npwpRec = npwpRecords.find((r) => isVendorOrCompanyMatch(r.companyName, companyName));
    const { nextList: nextExempt } = addCompanyToBupotExemptList(
      bupotExemptCompanies,
      companyName,
      reason,
      userProfile?.fullName,
      npwpRec?.npwpNumber
    );
    if (onSavePph23Classification) {
      const { nextList: nextObligated, removedIds } = removeCompanyMatchFromList(
        pph23ObligatedCompanies,
        companyName
      );
      onSavePph23Classification({
        obligated: nextObligated,
        exempt: nextExempt,
        deletedObligatedId: removedIds[0],
      });
    } else {
      onSaveBupotExemptCompanies?.(nextExempt);
    }
    setExemptDraftSubId(null);
  };

  const handleRestoreExemptedCompany = (exemptId: string, companyName?: string) => {
    if (!onSaveBupotExemptCompanies && !onSavePph23Classification) return;
    const nextExempt = (bupotExemptCompanies || []).filter((c) => c.id !== exemptId);
    if (onSavePph23Classification && companyName?.trim()) {
      const npwpRec = npwpRecords.find((r) => isVendorOrCompanyMatch(r.companyName, companyName));
      const { nextList: nextObligated } = addCompanyToPph23ObligatedList(
        pph23ObligatedCompanies,
        companyName,
        {
          npwpNumber: npwpRec?.npwpNumber,
          taxStatus: npwpRec?.taxStatus,
          defaultRate: npwpRec?.npwpNumber ? 2 : 4,
          addedBy: userProfile?.fullName,
        }
      );
      onSavePph23Classification({
        obligated: nextObligated,
        exempt: nextExempt,
        deletedExemptId: exemptId,
      });
    } else {
      onSaveBupotExemptCompanies?.(nextExempt, exemptId);
    }
  };

  const handleSaveVendorAsObligated = (sub: Submission) => {
    const companyName = (sub.dibayarkanKepada || '').trim();
    if (!companyName) return;
    const npwpRec = npwpRecords.find((r) => isVendorOrCompanyMatch(r.companyName, companyName));
    const npwpNumber = npwpRec?.npwpNumber || sub.vendorNpwp;
    const { nextList: nextObligated } = addCompanyToPph23ObligatedList(
      pph23ObligatedCompanies,
      companyName,
      {
        npwpNumber,
        taxStatus: npwpRec?.taxStatus || (npwpNumber ? 'PKP' : 'Non-PKP'),
        defaultRate: sub.pph23Rate ?? (npwpNumber ? 2 : 4),
        addedBy: userProfile?.fullName,
      }
    );
    if (onSavePph23Classification) {
      const { nextList: nextExempt, removedIds } = removeCompanyMatchFromList(
        bupotExemptCompanies,
        companyName
      );
      onSavePph23Classification({
        obligated: nextObligated,
        exempt: nextExempt,
        deletedExemptId: removedIds[0],
      });
    } else {
      onSavePph23ObligatedCompanies?.(nextObligated);
    }
  };

  const handleToggleDjpReported = async (
    entry: (typeof explicitDjpInvoices)[number],
    customBupotNumber?: string,
    customNote?: string
  ) => {
    if (!onUpdateSubmission) return;
    const { sub, taxDue } = entry;
    setSavingBupotId(sub.id);
    try {
      const nextReported = customBupotNumber !== undefined ? true : !sub.djpReported;
      const nowIso = new Date().toISOString();
      const updatedSub: Submission = {
        ...sub,
        djpReported: nextReported,
        djpReportedAt: nextReported ? nowIso : undefined,
        djpReportedBy: nextReported ? (userProfile?.fullName || 'Nur Wahyudi') : undefined,
        ...(customBupotNumber !== undefined ? { bupotNumber: customBupotNumber.trim() || sub.bupotNumber } : {}),
        ...(customNote !== undefined ? { djpReportNote: customNote.trim() || undefined } : {}),
        bupotStatus: nextReported ? 'Sudah Bupot' : (sub.bupotNumber ? 'Siap Lapor Coretax' : 'Belum Bupot'),
        updatedAt: nowIso,
      };
      await onUpdateSubmission(updatedSub);

      // Sync corresponding tax period agenda item status if all explicit invoices in that period are reported
      if (onSaveAgendaItems && agendaItems.length > 0) {
        const samePeriodInvoices = explicitDjpInvoices.filter((x) => x.taxDue.taxPeriod === taxDue.taxPeriod);
        const allPeriodDone = samePeriodInvoices.every((x) =>
          x.sub.id === sub.id ? nextReported : x.isReported
        );
        let changed = false;
        const nextAgenda = agendaItems.map((ag) => {
          if (ag.category === 'Pajak' && ag.taxPeriod === taxDue.taxPeriod) {
            const desiredStatus = allPeriodDone ? 'completed' : 'pending';
            if (ag.status !== desiredStatus) {
              changed = true;
              return {
                ...ag,
                status: desiredStatus as 'pending' | 'completed',
                completedAt: desiredStatus === 'completed' ? nowIso : undefined,
                completedBy: desiredStatus === 'completed' ? (userProfile?.fullName || 'Nur Wahyudi') : undefined,
                updatedAt: nowIso,
              };
            }
          }
          return ag;
        });
        if (changed) {
          onSaveAgendaItems(nextAgenda);
        }
      }
      setEditingBupotId(null);
    } finally {
      setSavingBupotId(null);
    }
  };

  const handleTogglePph23PaymentExcluded = async (
    sub: Submission,
    excluded: boolean,
    reason?: string
  ) => {
    if (!onUpdateSubmission) return;
    setSavingBupotId(sub.id);
    try {
      const nowIso = new Date().toISOString();
      const updatedSub: Submission = {
        ...sub,
        pph23PaymentExcluded: excluded,
        pph23PaymentExcludedReason: excluded
          ? (reason || '').trim() || 'Tidak ikut dibayar pada periode ini'
          : undefined,
        pph23PaymentExcludedAt: excluded ? nowIso : undefined,
        pph23PaymentExcludedBy: excluded ? (userProfile?.fullName || 'Nur Wahyudi') : undefined,
        updatedAt: nowIso,
      };
      await onUpdateSubmission(updatedSub);
      setExcludePphDraftSubId(null);
    } finally {
      setSavingBupotId(null);
    }
  };

  const companyItems = useMemo(() => {
    return (items || []).filter((item) => {
      if (!item) return false;
      if (item.companyId && item.companyId.toLowerCase().trim() !== cleanCompany) return false;
      return true;
    });
  }, [items, cleanCompany]);

  const enrichedItems = useMemo(() => {
    return companyItems
      .map((item) => {
        const detection = detectMonthlyExecutionForMonth(
          item,
          selectedMonth,
          submissions,
          cleanCompany,
          today
        );
        return { item, detection };
      })
      .sort((a, b) => {
        const rank = (d: MonthlyDetectionResult) => {
          if (d.state === 'overdue') return 0;
          if (d.state === 'due_soon') return 1;
          if (d.state === 'upcoming') return 2;
          if (d.state === 'executed') return 3;
          return 4;
        };
        const diff = rank(a.detection) - rank(b.detection);
        if (diff !== 0) return diff;
        return a.detection.dueDay - b.detection.dueDay;
      });
  }, [companyItems, selectedMonth, submissions, cleanCompany, today]);

  const stats = useMemo(() => {
    let totalActive = 0;
    let executedCount = 0;
    let pendingCount = 0;
    let overdueCount = 0;
    let estimatedTotal = 0;
    let realizedTotal = 0;

    for (const { item, detection } of enrichedItems) {
      if (item.isActive === false) continue;
      totalActive++;
      estimatedTotal += Number(item.defaultAmount) || 0;
      if (detection.isExecuted) {
        executedCount++;
        realizedTotal += detection.actualAmount || 0;
      } else {
        pendingCount++;
        if (detection.state === 'overdue') {
          overdueCount++;
        }
      }
    }

    return {
      totalActive,
      executedCount,
      pendingCount,
      overdueCount,
      estimatedTotal,
      realizedTotal,
    };
  }, [enrichedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedItems.filter(({ item, detection }) => {
      if (statusFilter === 'pending' && (detection.isExecuted || item.isActive === false)) return false;
      if (statusFilter === 'executed' && !detection.isExecuted) return false;
      if (statusFilter === 'overdue' && detection.state !== 'overdue') return false;
      if (statusFilter === 'paused' && item.isActive !== false) return false;

      if (!q) return true;
      const hay = `${item.title} ${item.category} ${item.recipient} ${(item.matchKeywords || []).join(' ')} ${detection.matchedSubmission?.kode || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [enrichedItems, statusFilter, searchQuery]);

  // Candidate vouchers for linking to selected item
  const candidateVouchers = useMemo(() => {
    if (!linkTargetItem) return [];
    const q = linkSearch.trim().toLowerCase();
    return (submissions || [])
      .filter((s) => {
        if (!s) return false;
        const sc = (s.companyId || cleanCompany).toLowerCase().trim();
        if (s.companyId && sc !== cleanCompany) return false;
        if (!q) return String(s.tanggal || '').startsWith(selectedMonth);
        const hay = `${s.kode || ''} ${s.jenisPengajuan || ''} ${s.dibayarkanKepada || ''} ${s.tanggal || ''} ${s.notes || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => String(b.tanggal || '').localeCompare(String(a.tanggal || '')))
      .slice(0, 30);
  }, [linkTargetItem, linkSearch, submissions, cleanCompany, selectedMonth]);

  const openAddModal = (preset?: (typeof MONTHLY_TRANSACTION_PRESETS)[number]) => {
    setFormError('');
    if (preset) {
      setFormState({
        title: preset.title,
        category: preset.category,
        recipient: preset.recipient,
        defaultAmount: preset.defaultAmount > 0 ? String(preset.defaultAmount) : '',
        paymentMethod: preset.paymentMethod || 'Cek/Transfer',
        dueDay: preset.dueDay || 15,
        keywordsText: (preset.matchKeywords || []).join(', '),
        notes: preset.notes || '',
        isActive: true,
      });
    } else {
      setFormState({
        title: '',
        category: 'Biaya Operasional',
        recipient: '',
        defaultAmount: '',
        paymentMethod: 'Cek/Transfer',
        dueDay: 15,
        keywordsText: '',
        notes: '',
        isActive: true,
      });
    }
    setIsFormOpen(true);
  };

  const openEditModal = (item: MonthlyRecurringTransaction) => {
    setFormError('');
    setFormState({
      id: item.id,
      title: item.title,
      category: item.category || 'Biaya Operasional',
      recipient: item.recipient || '',
      defaultAmount: item.defaultAmount ? String(item.defaultAmount) : '',
      paymentMethod: item.paymentMethod || 'Cek/Transfer',
      dueDay: Math.min(28, Math.max(1, Number(item.dueDay) || 15)),
      keywordsText: (item.matchKeywords || []).join(', '),
      notes: item.notes || '',
      isActive: item.isActive !== false,
    });
    setIsFormOpen(true);
  };

  const handleQuickAddPreset = (preset: (typeof MONTHLY_TRANSACTION_PRESETS)[number]) => {
    const nowIso = new Date().toISOString();
    const newItem: MonthlyRecurringTransaction = {
      id: `mrec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      companyId: cleanCompany,
      title: preset.title,
      category: preset.category,
      recipient: preset.recipient,
      defaultAmount: preset.defaultAmount || 0,
      paymentMethod: preset.paymentMethod || 'Cek/Transfer',
      dueDay: preset.dueDay || 15,
      isActive: true,
      startMonth: selectedMonth,
      matchKeywords: preset.matchKeywords,
      notes: preset.notes,
      paidMonths: {},
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onSaveItems([newItem, ...items]);
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const title = formState.title.trim();
    if (!title) {
      setFormError('Nama transaksi bulanan wajib diisi.');
      return;
    }
    const dueDay = Math.min(28, Math.max(1, Number(formState.dueDay) || 15));
    const parsedAmount = Number(String(formState.defaultAmount).replace(/[^0-9.-]/g, '')) || 0;
    const rawKeywords = formState.keywordsText
      .split(',')
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean);
    const matchKeywords =
      rawKeywords.length > 0
        ? Array.from(new Set(rawKeywords))
        : buildAutoKeywords(title, formState.recipient, formState.category);

    const nowIso = new Date().toISOString();

    if (formState.id) {
      const updated = items.map((it) =>
        it.id === formState.id
          ? {
              ...it,
              title,
              category: formState.category.trim() || 'Biaya Operasional',
              recipient: formState.recipient.trim() || '-',
              defaultAmount: parsedAmount,
              paymentMethod: formState.paymentMethod,
              dueDay,
              matchKeywords,
              notes: formState.notes.trim(),
              isActive: formState.isActive,
              updatedAt: nowIso,
            }
          : it
      );
      onSaveItems(updated);
    } else {
      const newItem: MonthlyRecurringTransaction = {
        id: `mrec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        companyId: cleanCompany,
        title,
        category: formState.category.trim() || 'Biaya Operasional',
        recipient: formState.recipient.trim() || '-',
        defaultAmount: parsedAmount,
        paymentMethod: formState.paymentMethod,
        dueDay,
        isActive: formState.isActive,
        startMonth: selectedMonth <= today.monthKey ? selectedMonth : today.monthKey,
        matchKeywords,
        notes: formState.notes.trim(),
        paidMonths: {},
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      onSaveItems([newItem, ...items]);
    }
    setIsFormOpen(false);
  };

  const handleToggleActive = (item: MonthlyRecurringTransaction) => {
    const updated = items.map((it) =>
      it.id === item.id
        ? { ...it, isActive: it.isActive === false, updatedAt: new Date().toISOString() }
        : it
    );
    onSaveItems(updated);
  };

  const handleDeleteItem = (id: string) => {
    const updated = items.filter((it) => it.id !== id);
    setConfirmDeleteId(null);
    onSaveItems(updated, id);
  };

  const handleToggleManualComplete = (
    item: MonthlyRecurringTransaction,
    detection: MonthlyDetectionResult
  ) => {
    const nextPaidMonths = { ...(item.paidMonths || {}) };
    if (detection.isManuallyMarked || detection.manualRecord?.submissionId) {
      delete nextPaidMonths[selectedMonth];
    } else {
      nextPaidMonths[selectedMonth] = {
        monthKey: selectedMonth,
        status: 'paid',
        paidAt: detection.matchedSubmission?.tanggal || today.dateStr,
        submissionId: detection.matchedSubmission?.id,
        submissionCode: detection.matchedSubmission?.kode,
        amount: detection.actualAmount || item.defaultAmount || 0,
        markedManually: !detection.matchedSubmission,
      };
    }
    const updated = items.map((it) =>
      it.id === item.id
        ? { ...it, paidMonths: nextPaidMonths, updatedAt: new Date().toISOString() }
        : it
    );
    onSaveItems(updated);
  };

  const handleBindVoucherToMonth = (sub: Submission) => {
    if (!linkTargetItem) return;
    const nextPaidMonths = { ...(linkTargetItem.paidMonths || {}) };
    const settled = isSubmissionSettledForMonthly(sub);
    nextPaidMonths[selectedMonth] = {
      monthKey: selectedMonth,
      status: settled ? 'paid' : 'pending',
      paidAt: sub.tanggal || today.dateStr,
      submissionId: sub.id,
      submissionCode: sub.kode,
      amount: getSubmissionTotalAmount(sub),
      markedManually: false,
    };
    const updated = items.map((it) =>
      it.id === linkTargetItem.id
        ? { ...it, paidMonths: nextPaidMonths, updatedAt: new Date().toISOString() }
        : it
    );
    onSaveItems(updated);
    setLinkTargetItem(null);
    setLinkSearch('');
  };

  const handleUnbindMonth = (item: MonthlyRecurringTransaction) => {
    const nextPaidMonths = { ...(item.paidMonths || {}) };
    delete nextPaidMonths[selectedMonth];
    const updated = items.map((it) =>
      it.id === item.id
        ? { ...it, paidMonths: nextPaidMonths, updatedAt: new Date().toISOString() }
        : it
    );
    onSaveItems(updated);
  };

  const getStatusBadge = (detection: MonthlyDetectionResult) => {
    switch (detection.state) {
      case 'executed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
            <CheckCircle2 size={13} />
            {detection.hasPaymentProof ? 'Sudah Dibayar (Ada Bukti)' : 'Sudah Dijalankan'}
          </span>
        );
      case 'overdue':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-bold">
            <AlertTriangle size={13} />
            {detection.hasUnpaidVoucher
              ? `Lewat Tgl ${detection.dueDay} · Belum Lunas`
              : `Lewat Tgl ${detection.dueDay}`}
          </span>
        );
      case 'paused':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-100 text-stone-600 border border-stone-200 text-[11px] font-bold">
            <PauseCircle size={13} />
            Dijeda
          </span>
        );
      case 'upcoming':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 text-sky-800 border border-sky-200 text-[11px] font-bold">
            <CalendarClock size={13} />
            {detection.hasUnpaidVoucher ? 'Voucher Dibuat (Belum Lunas)' : 'Bulan Mendatang'}
          </span>
        );
      case 'due_soon':
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
            <Clock size={13} />
            {detection.hasUnpaidVoucher ? 'Menunggu Bukti Transfer / Lunas' : 'Belum Dibayar'}
          </span>
        );
    }
  };

  const totalActionNeeded = stats.pendingCount + bupotStats.pending + agendaStats.dueOrOverdueCount;
  const totalOverdueCombined = stats.overdueCount + bupotStats.overdue + agendaStats.overdueCount;
  const showRecurring = activeSubTab === 'all' || activeSubTab === 'recurring';
  const showBupotDjp = activeSubTab === 'all' || activeSubTab === 'bupot_djp';
  const showAgenda = (activeSubTab === 'all' || activeSubTab === 'agenda') && Boolean(onSaveAgendaItems);

  return (
    <div className="space-y-6 font-sans">
      {/* Unified Header Bar */}
      <div className="bg-white rounded-2xl border border-stone-200 p-5 sm:p-6 shadow-3xs space-y-4 print:hidden">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onBackToList}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200 text-xs font-bold transition cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Kembali ke Dashboard</span>
              </button>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-xl">
                <Repeat size={12} />
                Pusat Pantau Terpadu · Bulanan, Pajak DJP &amp; Agenda
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight font-display">
              Jadwal Bulanan, Pajak DJP &amp; Pengingat Agenda
            </h2>
            <p className="text-xs sm:text-sm text-stone-500 max-w-3xl">
              Seluruh kewajiban transaksi rutin (<strong className="text-stone-800">&lt; Tgl 15</strong>), wajib buat &amp; lapor Bukti Potong DJP (<strong className="text-rose-700">&lt; Tgl 5 bulan berikutnya</strong>), dan agenda kerja terpantau langsung dalam satu layar.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* Month Switcher */}
            <div className="inline-flex items-center bg-stone-100 border border-stone-200 rounded-xl p-1 gap-1">
              <button
                type="button"
                onClick={() => setSelectedMonth(shiftMonthKey(selectedMonth, -1))}
                className="p-1.5 rounded-lg hover:bg-white text-stone-700 transition cursor-pointer"
                title="Bulan Sebelumnya"
              >
                <ChevronLeft size={16} />
              </button>
              <div className="px-2.5 text-xs font-bold text-stone-900 min-w-[126px] text-center">
                {formatMonthKeyIndonesian(selectedMonth)}
              </div>
              <button
                type="button"
                onClick={() => setSelectedMonth(shiftMonthKey(selectedMonth, 1))}
                className="p-1.5 rounded-lg hover:bg-white text-stone-700 transition cursor-pointer"
                title="Bulan Berikutnya"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {selectedMonth !== today.monthKey && (
              <button
                type="button"
                onClick={() => setSelectedMonth(today.monthKey)}
                className="px-3 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 border border-stone-200 text-xs font-bold text-stone-800 transition cursor-pointer"
              >
                Bulan Ini
              </button>
            )}

            <button
              type="button"
              onClick={() => openAddModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs shadow-3xs transition cursor-pointer"
            >
              <Plus size={15} />
              <span>Tambah Bulanan</span>
            </button>

            {onSaveAgendaItems && (
              <button
                type="button"
                onClick={() => {
                  if (activeSubTab !== 'all' && activeSubTab !== 'agenda') {
                    handleSwitchSubTab('all');
                  }
                  setTimeout(() => setAgendaAddTrigger((c) => c + 1), 0);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-black text-xs shadow-3xs transition cursor-pointer"
              >
                <Plus size={15} />
                <span>Tambah Agenda</span>
              </button>
            )}
          </div>
        </div>

        {/* Unified View Filter Chips */}
        <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSwitchSubTab('all')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer border ${
              activeSubTab === 'all'
                ? 'bg-stone-900 text-white border-stone-900 shadow-3xs'
                : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200'
            }`}
          >
            <Sparkles size={14} className={activeSubTab === 'all' ? 'text-amber-400' : 'text-amber-600'} />
            <span>Semua Terpantau</span>
            {totalActionNeeded > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums ${
                activeSubTab === 'all'
                  ? 'bg-amber-400 text-stone-950'
                  : 'bg-rose-600 text-white'
              }`}>
                {totalActionNeeded}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleSwitchSubTab('recurring')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer border ${
              activeSubTab === 'recurring'
                ? 'bg-amber-500 text-stone-950 border-amber-600 shadow-3xs font-black'
                : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200'
            }`}
          >
            <CalendarClock size={14} />
            <span>Transaksi Bulanan (&lt; Tgl 15)</span>
            {stats.pendingCount > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums ${
                activeSubTab === 'recurring'
                  ? 'bg-stone-950 text-amber-300'
                  : stats.overdueCount > 0
                  ? 'bg-rose-600 text-white'
                  : 'bg-amber-200 text-amber-950'
              }`}>
                {stats.pendingCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleSwitchSubTab('bupot_djp')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer border ${
              activeSubTab === 'bupot_djp'
                ? 'bg-rose-600 text-white border-rose-700 shadow-3xs font-black'
                : bupotStats.pending > 0
                ? 'bg-rose-50 hover:bg-rose-100 text-rose-900 border-rose-300'
                : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200'
            }`}
          >
            <FileCheck2 size={14} />
            <span>Wajib Bupot DJP (&lt; Tgl 5)</span>
            {bupotStats.pending > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums ${
                activeSubTab === 'bupot_djp'
                  ? 'bg-white text-rose-700'
                  : 'bg-rose-600 text-white'
              }`}>
                {bupotStats.pending}
              </span>
            )}
          </button>

          {onSaveAgendaItems && (
            <button
              type="button"
              onClick={() => handleSwitchSubTab('agenda')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer border ${
                activeSubTab === 'agenda'
                  ? 'bg-amber-500 text-stone-950 border-amber-600 shadow-3xs font-black'
                  : 'bg-stone-50 hover:bg-stone-100 text-stone-700 border-stone-200'
              }`}
            >
              <CalendarDays size={14} />
              <span>Agenda &amp; Tugas Kerja</span>
              {agendaStats.activeCount > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums ${
                  activeSubTab === 'agenda'
                    ? 'bg-stone-950 text-amber-300'
                    : agendaStats.dueOrOverdueCount > 0
                    ? 'bg-rose-600 text-white'
                    : 'bg-stone-200 text-stone-800'
                }`}>
                  {agendaStats.activeCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Unified Top KPI Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 print:hidden">
        <div className={`rounded-2xl border p-4 shadow-3xs ${totalActionNeeded > 0 ? 'bg-rose-50/70 border-rose-200' : 'bg-white border-emerald-200'}`}>
          <div className={`text-[11px] font-mono font-bold uppercase tracking-wider ${totalActionNeeded > 0 ? 'text-rose-800' : 'text-emerald-700'}`}>
            Perlu Dipantau Sekarang
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className={`text-2xl sm:text-3xl font-black tabular-nums ${totalActionNeeded > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {totalActionNeeded}
            </span>
            <span className="text-[11px] font-mono text-stone-600">
              {totalOverdueCombined > 0 ? `${totalOverdueCombined} Terlewat` : 'Terkendali'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-stone-500 truncate">
            Gabungan Bulanan, Bupot DJP &amp; Agenda
          </div>
        </div>

        <button
          type="button"
          onClick={() => scrollToSection('section-recurring', 'recurring')}
          className="text-left bg-white hover:border-amber-400 rounded-2xl border border-stone-200 p-4 shadow-3xs transition cursor-pointer"
        >
          <div className="text-[11px] font-mono font-bold text-amber-800 uppercase tracking-wider">
            Transaksi Bulanan (&lt; Tgl 15)
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl sm:text-3xl font-black text-stone-900 tabular-nums">
              {stats.executedCount}/{stats.totalActive}
            </span>
            <span className={`text-[11px] font-mono font-bold ${stats.pendingCount > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
              {stats.pendingCount > 0 ? `${stats.pendingCount} Belum Bayar` : 'Semua Tuntas'}
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono text-stone-500 truncate tabular-nums">
            Realisasi {formatRupiah(stats.realizedTotal)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection('section-bupot-djp', 'bupot_djp')}
          className="text-left bg-white hover:border-rose-400 rounded-2xl border border-stone-200 p-4 shadow-3xs transition cursor-pointer"
        >
          <div className="text-[11px] font-mono font-bold text-rose-700 uppercase tracking-wider">
            Wajib Bupot DJP (&lt; Tgl 5)
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className={`text-2xl sm:text-3xl font-black tabular-nums ${bupotStats.pending > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {bupotStats.pending}
            </span>
            <span className="text-[11px] font-mono text-emerald-700">
              {bupotStats.reported} Sudah Lapor
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono font-bold text-amber-800 truncate tabular-nums">
            PPh 23: {formatRupiah(bupotStats.totalPph23Payable)}
          </div>
          <div className="mt-0.5 text-[10px] text-stone-500 truncate">
            {bupotPeriodFilter === 'ALL'
              ? 'Semua Bulan · Seluruh Invoice wajib lapor Coretax'
              : `Masa Pajak ${formatMonthKeyIndonesian(bupotPeriodFilter)} · Wajib lapor Coretax`}
          </div>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection('section-agenda', 'agenda')}
          className="text-left bg-white hover:border-amber-400 rounded-2xl border border-stone-200 p-4 shadow-3xs transition cursor-pointer"
        >
          <div className="text-[11px] font-mono font-bold text-stone-700 uppercase tracking-wider">
            Agenda &amp; Pengingat Tugas
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl sm:text-3xl font-black text-stone-900 tabular-nums">
              {agendaStats.activeCount}
            </span>
            <span className={`text-[11px] font-mono font-bold ${agendaStats.dueOrOverdueCount > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
              {agendaStats.dueOrOverdueCount > 0 ? `${agendaStats.dueOrOverdueCount} Jatuh Tempo` : `${agendaStats.completedCount} Selesai`}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-stone-500 truncate">
            Tugas manual &amp; transaksi khusus ditandai
          </div>
        </button>
      </div>

      {/* SECTION 1: TRANSAKSI BULANAN (< TGL 15) */}
      {showRecurring && (
        <section id="section-recurring" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-2xl border border-stone-200 p-4 sm:p-5 shadow-3xs">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800 shrink-0">
                <CalendarClock size={18} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base sm:text-lg font-black text-stone-900">
                    1. Transaksi Rutin Bulanan (&lt; Tgl 15)
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-mono font-bold">
                    {stats.executedCount} Selesai
                  </span>
                  {stats.pendingCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold">
                      {stats.pendingCount} Belum Bayar
                    </span>
                  )}
                </div>
                <p className="text-xs text-stone-500">
                  Periode {formatMonthKeyIndonesian(selectedMonth)} · Otomatis mencocokkan Voucher HO yang sudah lunas / berbukti transfer.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openAddModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs transition cursor-pointer shrink-0"
            >
              <Plus size={14} />
              <span>Tambah Transaksi Bulanan</span>
            </button>
          </div>

          {/* Filter & Search Toolbar */}
          <div className="bg-white rounded-2xl border border-stone-200 p-4 shadow-3xs flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: `Semua (${enrichedItems.length})` },
                { id: 'pending', label: `Belum Dijalankan (${stats.pendingCount})` },
                { id: 'executed', label: `Sudah Dijalankan (${stats.executedCount})` },
                { id: 'overdue', label: `Lewat Jatuh Tempo (${stats.overdueCount})` },
                { id: 'paused', label: `Dijeda` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id as any)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-stone-900 text-white shadow-3xs'
                      : 'bg-stone-100 hover:bg-stone-200 text-stone-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari tagihan, penerima, kategori..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-amber-500 outline-none text-xs text-stone-900"
              />
            </div>
          </div>

      {/* Quick Presets Strip (when user has few items or wants quick templates) */}
      {companyItems.length === 0 ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-6 sm:p-8 text-center space-y-5 shadow-3xs">
          <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
            <CalendarClock size={24} />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <h3 className="text-base sm:text-lg font-black text-stone-900">
              Belum Ada Daftar Transaksi Bulanan
            </h3>
            <p className="text-xs sm:text-sm text-stone-500">
              Tambahkan transaksi rutin seperti Gaji, Listrik PLN, Internet, BPJS, atau Sewa Kantor.
              Sistem akan otomatis mengecek Voucher HO setiap bulan dan mengingatkan sebelum tanggal 15.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 max-w-2xl mx-auto">
            {MONTHLY_TRANSACTION_PRESETS.map((preset) => (
              <button
                key={preset.title}
                type="button"
                onClick={() => handleQuickAddPreset(preset)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-stone-100 hover:bg-amber-100 border border-stone-200 hover:border-amber-300 text-xs font-bold text-stone-800 transition cursor-pointer"
              >
                <Plus size={13} className="text-amber-700" />
                <span>{preset.title}</span>
              </button>
            ))}
          </div>
          <div>
            <button
              type="button"
              onClick={() => openAddModal()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs shadow-3xs transition cursor-pointer"
            >
              <Plus size={15} />
              <span>Buat Transaksi Bulanan Kustom</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.length === 0 ? (
            <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-xs sm:text-sm text-stone-500">
              Tidak ada transaksi bulanan yang cocok dengan filter saat ini.
            </div>
          ) : (
            filteredItems.map(({ item, detection }) => {
              const dueText =
                detection.state === 'executed'
                  ? `Tuntas periode ${formatMonthKeyIndonesian(selectedMonth)}`
                  : selectedMonth === today.monthKey
                  ? detection.daysRemaining >= 0
                    ? detection.daysRemaining === 0
                      ? `Batas hari ini (Tgl ${detection.dueDay})`
                      : `H-${detection.daysRemaining} sebelum Tgl ${detection.dueDay}`
                    : `Terlewat ${Math.abs(detection.daysRemaining)} hari dari Tgl ${detection.dueDay}`
                  : `Jatuh tempo Tgl ${detection.dueDay}`;

              return (
                <div
                  key={item.id}
                  className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-3xs transition ${
                    detection.state === 'overdue'
                      ? 'border-rose-300'
                      : detection.state === 'executed'
                      ? 'border-emerald-200'
                      : 'border-stone-200'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    {/* Left Info */}
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {getStatusBadge(detection)}
                        <span className="text-[11px] font-mono font-bold text-stone-500">
                          {item.category} · {item.paymentMethod || 'Cek/Transfer'}
                        </span>
                        <span className="text-[11px] font-mono text-stone-500">
                          · {dueText}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h3 className="text-base font-black text-stone-900">
                          {item.title}
                        </h3>
                        <span className="text-xs font-semibold text-stone-600">
                          Penerima: <strong className="text-stone-800">{item.recipient}</strong>
                        </span>
                      </div>

                      {item.notes && (
                        <p className="text-xs text-stone-500">{item.notes}</p>
                      )}

                      {/* Matched Voucher Detail / Manual Note */}
                      {detection.matchedSubmission ? (
                        <div
                          className={`pt-1 flex flex-wrap items-center gap-2 text-xs ${
                            detection.isExecuted ? 'text-emerald-800' : 'text-amber-800'
                          }`}
                        >
                          <Receipt
                            size={14}
                            className={`shrink-0 ${
                              detection.isExecuted ? 'text-emerald-600' : 'text-amber-600'
                            }`}
                          />
                          <span className="font-bold">
                            Voucher {detection.matchedSubmission.kode}
                          </span>
                          <span className="text-stone-500">
                            ({detection.matchedSubmission.tanggal} · Status:{' '}
                            {detection.matchedSubmission.status || 'Belum Lunas'}
                            {detection.hasPaymentProof ? ' · Bukti Transfer Terlampir' : ''})
                          </span>
                          <span
                            className={`text-[11px] font-mono ${
                              detection.isExecuted ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            — {detection.isExecuted ? detection.matchReason : 'Belum ada bukti transfer / status belum Lunas'}
                          </span>
                          <button
                            type="button"
                            onClick={() => onViewVoucher(detection.matchedSubmission!)}
                            className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 hover:text-amber-800 underline cursor-pointer"
                          >
                            <span>Lihat Voucher</span>
                            <ExternalLink size={12} />
                          </button>
                        </div>
                      ) : detection.isManuallyMarked ? (
                        <div className="pt-1 text-xs text-emerald-700 font-semibold">
                          ✓ Ditandai sudah dijalankan manual pada {detection.manualRecord?.paidAt || selectedMonth}
                        </div>
                      ) : (
                        <div className="pt-1 text-[11px] font-mono text-stone-400">
                          Kata kunci deteksi: {(item.matchKeywords || []).join(', ') || '-'}
                        </div>
                      )}
                    </div>

                    {/* Right Amount & Action Buttons */}
                    <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 shrink-0">
                      <div className="text-left lg:text-right">
                        <div className="text-[10px] font-mono font-bold text-stone-400 uppercase">
                          {detection.matchedSubmission ? 'Nominal Voucher' : 'Estimasi / Bulan'}
                        </div>
                        <div className="text-base sm:text-lg font-black text-stone-900 tabular-nums">
                          {detection.actualAmount > 0
                            ? formatRupiah(detection.actualAmount)
                            : 'Sesuai Tagihan'}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {detection.hasUnpaidVoucher && detection.matchedSubmission && onUploadPaymentProof && (
                          <button
                            type="button"
                            onClick={() => onUploadPaymentProof(detection.matchedSubmission!)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition cursor-pointer"
                          >
                            <Upload size={13} />
                            <span>Upload Bukti Transfer</span>
                          </button>
                        )}

                        {!detection.matchedSubmission && (
                          <button
                            type="button"
                            onClick={() => onCreateVoucher(item, selectedMonth)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 font-black text-xs transition cursor-pointer"
                          >
                            <Plus size={13} />
                            <span>Buat Voucher</span>
                          </button>
                        )}

                        {detection.manualRecord?.submissionId ? (
                          <button
                            type="button"
                            onClick={() => handleUnbindMonth(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-200 text-xs font-bold transition cursor-pointer"
                            title="Lepaskan tautan voucher pada bulan ini"
                          >
                            <Unlink size={13} />
                            <span>Lepas Tautan</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setLinkTargetItem(item);
                              setLinkSearch('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200 text-xs font-bold transition cursor-pointer"
                            title="Tautkan dengan Voucher HO yang sudah ada"
                          >
                            <Link2 size={13} />
                            <span>Tautkan Voucher</span>
                          </button>
                        )}

                        {!detection.matchedSubmission && (
                          <button
                            type="button"
                            onClick={() => handleToggleManualComplete(item, detection)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                              detection.isManuallyMarked
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
                            }`}
                          >
                            <CheckCircle2 size={13} />
                            <span>{detection.isManuallyMarked ? 'Batalkan Selesai' : 'Tandai Selesai'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="p-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-200 transition cursor-pointer"
                          title="Edit Jadwal Transaksi"
                        >
                          <Edit3 size={14} />
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleActive(item)}
                          className="p-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-200 transition cursor-pointer"
                          title={item.isActive === false ? 'Aktifkan Otomatis Setiap Bulan' : 'Jeda Sementara'}
                        >
                          {item.isActive === false ? <PlayCircle size={14} className="text-emerald-600" /> : <PauseCircle size={14} />}
                        </button>

                        {confirmDeleteId === item.id ? (
                          <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-xl px-2 py-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteItem(item.id)}
                              className="text-[11px] font-black text-rose-700 hover:text-rose-900 cursor-pointer"
                            >
                              Ya, Hapus
                            </button>
                            <span className="text-stone-300">|</span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[11px] font-bold text-stone-600 hover:text-stone-900 cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer"
                            title="Hapus Transaksi Bulanan"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {/* Subtle Preset Helper Row */}
          <div className="bg-stone-50 rounded-2xl border border-stone-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-stone-600">
              <Sparkles size={14} className="text-amber-600 shrink-0" />
              <span>Tambah cepat template bulanan umum:</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {MONTHLY_TRANSACTION_PRESETS.map((preset) => (
                <button
                  key={preset.title}
                  type="button"
                  onClick={() => openAddModal(preset)}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-amber-50 border border-stone-200 hover:border-amber-300 text-[11px] font-bold text-stone-700 transition cursor-pointer"
                >
                  + {preset.title}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
        </section>
      )}

      {/* SECTION 2: WAJIB BUKTI POTONG DJP (< TGL 5 BULAN BERIKUTNYA) */}
      {showBupotDjp && (
        <section id="section-bupot-djp" className="space-y-4">
          <div className="bg-gradient-to-r from-rose-950 via-stone-900 to-amber-950 text-white rounded-2xl p-4 sm:p-5 border border-rose-800/60 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/40 text-rose-200 text-[10px] font-mono font-bold uppercase tracking-wider">
                <ShieldAlert size={12} />
                2. Wajib Lapor Coretax · Batas Sebelum Tgl 5 Bulan Berikutnya
              </div>
              <h3 className="text-base sm:text-lg font-black tracking-tight">
                Wajib Buat &amp; Lapor Bukti Potong Pajak ke DJP
              </h3>
              <p className="text-xs text-stone-300 max-w-2xl">
                Seluruh transaksi berjenis <strong>Invoice</strong> otomatis masuk ke daftar ini untuk dibuatkan &amp; dilaporkan Bukti Potong pajaknya ke DJP (batas pelaporan sebelum tanggal 5 bulan berikutnya).{' '}
                <span className="text-amber-300 font-semibold">
                  Filter aktif:{' '}
                  {bupotPeriodFilter === 'ALL'
                    ? 'Semua Bulan'
                    : `Masa Pajak ${formatMonthKeyIndonesian(bupotPeriodFilter)}`}
                  .
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-center min-w-[86px]">
                <div className="text-[10px] font-mono text-rose-200 uppercase">Wajib Lapor</div>
                <div className="text-lg font-black text-rose-300 tabular-nums">{bupotStats.pending}</div>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/15 text-center min-w-[86px]">
                <div className="text-[10px] font-mono text-emerald-200 uppercase">Sudah Lapor</div>
                <div className="text-lg font-black text-emerald-300 tabular-nums">{bupotStats.reported}</div>
              </div>
              {(onSaveBupotExemptCompanies || onSavePph23Classification) && (
                <button
                  type="button"
                  onClick={() => setIsExemptModalOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/20 font-bold text-xs transition cursor-pointer flex items-center gap-1.5"
                  title="Kelola daftar perusahaan Kena PPh 23 Bupot dan Tidak Kena PPh 23 (Cache-First Firebase)"
                >
                  <ShieldCheck size={14} className="text-emerald-300" />
                  <span>
                    Kena PPh 23 ({pph23ObligatedCompanies.length}) · Non-Bupot ({bupotExemptCompanies.length})
                  </span>
                </button>
              )}
              {onOpenPph23View && (
                <button
                  type="button"
                  onClick={onOpenPph23View}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs transition cursor-pointer flex items-center gap-1.5"
                >
                  <Receipt size={14} />
                  <span>Buka Modul PPh 23</span>
                </button>
              )}
            </div>
          </div>

          {/* RINGKASAN TOTAL NOMINAL & TOTAL PPH 23 BULAN TERPILIH */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-stone-200 p-3.5 shadow-3xs">
              <div className="text-[10px] font-mono font-bold text-stone-500 uppercase tracking-wider">
                Total Nominal ({bupotPeriodFilter === 'ALL' ? 'Semua Bulan' : formatMonthKeyIndonesian(bupotPeriodFilter)})
              </div>
              <div className="mt-1 text-base sm:text-lg font-black font-mono text-stone-900 tabular-nums">
                {formatRupiah(bupotStats.totalNominal)}
              </div>
              <div className="mt-0.5 text-[11px] text-stone-500">
                {bupotStats.total} transaksi wajib bupot
                {Math.abs(bupotStats.totalDpp - bupotStats.totalNominal) > 1 && (
                  <span className="ml-1 font-mono text-stone-600">
                    · DPP {formatRupiah(bupotStats.totalDpp)}
                  </span>
                )}
              </div>
            </div>

            <div className="bg-gradient-to-br from-amber-50 to-orange-50/70 rounded-2xl border border-amber-300 p-3.5 shadow-3xs">
              <div className="text-[10px] font-mono font-bold text-amber-800 uppercase tracking-wider">
                Total PPh 23 Harus Dibayar
              </div>
              <div className="mt-1 text-base sm:text-lg font-black font-mono text-amber-950 tabular-nums">
                {formatRupiah(bupotStats.totalPph23Payable)}
              </div>
              <div className="mt-0.5 text-[11px] text-amber-800/90">
                {bupotStats.total - bupotStats.pph23ExcludedCount} transaksi ikut dibayar bulan ini
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-rose-200 p-3.5 shadow-3xs">
              <div className="text-[10px] font-mono font-bold text-rose-700 uppercase tracking-wider">
                Sisa PPh 23 Belum Lapor
              </div>
              <div className="mt-1 text-base sm:text-lg font-black font-mono text-rose-700 tabular-nums">
                {formatRupiah(bupotStats.totalPph23PendingPayable)}
              </div>
              <div className="mt-0.5 text-[11px] text-stone-500">
                {bupotStats.pending} belum lapor · Sudah lapor {formatRupiah(bupotStats.totalPph23ReportedPayable)}
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                setBupotStatusFilter((prev) => (prev === 'pph_excluded' ? 'all' : 'pph_excluded'))
              }
              className={`text-left rounded-2xl border p-3.5 shadow-3xs transition cursor-pointer ${
                bupotStatusFilter === 'pph_excluded'
                  ? 'bg-stone-900 text-white border-stone-900'
                  : 'bg-white hover:border-stone-400 border-stone-200'
              }`}
              title="Klik untuk melihat transaksi yang PPh 23-nya dikecualikan dari pembayaran"
            >
              <div
                className={`text-[10px] font-mono font-bold uppercase tracking-wider ${
                  bupotStatusFilter === 'pph_excluded' ? 'text-stone-300' : 'text-stone-500'
                }`}
              >
                PPh 23 Tidak Ikut Dibayar
              </div>
              <div
                className={`mt-1 text-base sm:text-lg font-black font-mono tabular-nums ${
                  bupotStatusFilter === 'pph_excluded' ? 'text-amber-300' : 'text-stone-700'
                }`}
              >
                {formatRupiah(bupotStats.totalPph23Excluded)}
              </div>
              <div
                className={`mt-0.5 text-[11px] ${
                  bupotStatusFilter === 'pph_excluded' ? 'text-stone-300' : 'text-stone-500'
                }`}
              >
                {bupotStats.pph23ExcludedCount} transaksi dikecualikan
                {bupotStats.pph23ExcludedCount > 0 && ' · klik filter'}
              </div>
            </button>
          </div>

          {(allTaggedDjpInvoices.length > 0 || bupotExemptCompanies.length > 0 || pph23ObligatedCompanies.length > 0) && (
            <div className="bg-white rounded-2xl border border-stone-200 p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 shadow-3xs">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={bupotSearchQuery}
                  onChange={(e) => setBupotSearchQuery(e.target.value)}
                  placeholder="Cari kode voucher, nomor invoice vendor, nama perusahaan, atau no. bukti potong..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-rose-400 outline-none text-xs text-stone-900"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={bupotPeriodFilter}
                  onChange={(e) => setBupotPeriodFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-bold text-stone-800 outline-none cursor-pointer"
                >
                  <option value="ALL">Semua Bulan (Semua Masa Pajak)</option>
                  {bupotAvailablePeriods.map((p) => (
                    <option key={p} value={p}>
                      Masa Pajak: {formatMonthKeyIndonesian(p)}
                    </option>
                  ))}
                </select>

                <select
                  value={bupotStatusFilter}
                  onChange={(e) => setBupotStatusFilter(e.target.value as any)}
                  className="px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs font-bold text-stone-800 outline-none cursor-pointer"
                >
                  <option value="all">Semua Wajib Bupot ({bupotStats.total})</option>
                  <option value="pending">Wajib Lapor / Belum ({bupotStats.pending})</option>
                  <option value="reported">Sudah Lapor DJP ({bupotStats.reported})</option>
                  <option value="pph_excluded">PPh 23 Tidak Ikut Dibayar ({bupotStats.pph23ExcludedCount})</option>
                  <option value="exempted">Dikecualikan Non-Bupot ({bupotStats.exemptedCount})</option>
                </select>
              </div>
            </div>
          )}

          {filteredDjpInvoices.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-stone-300 px-5 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
              <div className="flex items-center gap-3">
                <FileCheck2 size={22} className="text-stone-400 shrink-0" />
                <div>
                  <h4 className="text-xs sm:text-sm font-black text-stone-800">
                    {bupotStatusFilter === 'exempted'
                      ? 'Belum Ada Transaksi Invoice yang Dikecualikan'
                      : bupotStatusFilter === 'pph_excluded'
                      ? 'Belum Ada Transaksi yang PPh 23-nya Tidak Ikut Dibayar'
                      : bupotPeriodFilter !== 'ALL'
                      ? `Belum Ada Invoice Wajib Bupot di Masa Pajak ${formatMonthKeyIndonesian(bupotPeriodFilter)}`
                      : 'Belum Ada Invoice Wajib Bukti Potong DJP'}
                  </h4>
                  <p className="text-[11px] text-stone-500">
                    {bupotStatusFilter === 'exempted'
                      ? 'Anda dapat menambahkan perusahaan yang tidak dipotong PPh 23 melalui tombol "PT Bebas E-Bupot".'
                      : bupotStatusFilter === 'pph_excluded'
                      ? 'Gunakan tombol "Kecualikan PPh 23" pada transaksi tertentu bila PPh 23-nya tidak ikut dibayar bulan ini.'
                      : 'Setiap transaksi berjenis Invoice (di luar daftar perusahaan bebas E-Bupot) otomatis muncul di sini.'}
                  </p>
                </div>
              </div>
              {bupotPeriodFilter !== 'ALL' && explicitDjpInvoices.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBupotPeriodFilter('ALL')}
                  className="px-3 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  Lihat Semua Bulan ({explicitDjpInvoices.length})
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredDjpInvoices.map((entry) => {
                const {
                  sub,
                  taxDue,
                  isReported,
                  isOverdue,
                  isDueSoon,
                  daysLeft,
                  amount,
                  dpp,
                  pph23Rate,
                  rawPph23Amount,
                  isPph23Excluded,
                  payablePph23Amount,
                  npwpText,
                } = entry;
                const isEditingThis = editingBupotId === sub.id;
                const isSavingThis = savingBupotId === sub.id;

                return (
                  <div
                    key={sub.id}
                    className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-3xs transition space-y-3 ${
                      isPph23Excluded && !entry.exemptMatch
                        ? 'border-stone-300 bg-stone-50/70'
                        : isReported
                        ? 'border-emerald-200 bg-emerald-50/20'
                        : isOverdue
                        ? 'border-rose-300 bg-rose-50/30'
                        : isDueSoon
                        ? 'border-amber-300 bg-amber-50/30'
                        : 'border-stone-200'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {entry.exemptMatch ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-stone-200 text-stone-800 border border-stone-300 text-[10px] font-black uppercase">
                              <ShieldOff size={12} />
                              Dikecualikan dari E-Bupot
                            </span>
                          ) : isReported ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-black uppercase">
                              <CheckCircle2 size={12} />
                              Sudah Lapor DJP
                            </span>
                          ) : isOverdue ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black uppercase">
                              <AlertTriangle size={12} />
                              Wajib Segera Lapor! Batas {taxDue.dueDateFormatted}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500 text-stone-950 text-[10px] font-black uppercase">
                              <Clock size={12} />
                              Wajib Buat &amp; Lapor DJP · {taxDue.dueDateFormatted} ({daysLeft >= 0 ? `H-${daysLeft}` : 'Lewat Batas'})
                            </span>
                          )}

                          {!entry.exemptMatch && isPph23Excluded && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-stone-800 text-amber-300 text-[10px] font-black uppercase">
                              <ShieldOff size={11} />
                              PPh 23 Tidak Ikut Dibayar
                            </span>
                          )}

                          <span className="px-2 py-0.5 rounded-md bg-stone-100 border border-stone-200 font-mono text-[11px] font-bold text-stone-800">
                            {sub.kode || 'HO'}
                          </span>

                          {sub.invoiceNumber && (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 font-mono text-[11px] font-bold text-indigo-800">
                              No. Inv: {sub.invoiceNumber}
                            </span>
                          )}

                          {entry.obligatedMatch && !entry.exemptMatch && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 border border-emerald-200 text-[10px] font-bold text-emerald-900">
                              <ShieldCheck size={11} />
                              <span>Tersimpan: Kena PPh 23 ({entry.obligatedMatch.defaultRate ?? 2}%)</span>
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                          <h4 className="text-sm sm:text-base font-black text-stone-900">
                            {sub.dibayarkanKepada || 'Vendor'}
                          </h4>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-stone-100 border border-stone-200 text-xs font-mono font-black text-stone-900 tabular-nums">
                            <span className="text-[10px] font-sans font-semibold text-stone-500">Total Nominal:</span>
                            {formatRupiah(amount)}
                          </span>
                          {!entry.exemptMatch && (
                            isPph23Excluded ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-stone-200/90 border border-stone-300 text-xs font-mono font-bold text-stone-600 tabular-nums">
                                <span className="text-[10px] font-sans font-semibold">PPh 23 ({pph23Rate}%):</span>
                                <span className="line-through">{formatRupiah(rawPph23Amount)}</span>
                                <span className="text-[10px] font-sans font-black text-rose-700">→ Rp 0</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-100 border border-amber-300 text-xs font-mono font-black text-amber-950 tabular-nums">
                                <span className="text-[10px] font-sans font-semibold text-amber-800">
                                  PPh 23 ({pph23Rate}%):
                                </span>
                                {formatRupiah(payablePph23Amount)}
                              </span>
                            )
                          )}
                          {!entry.exemptMatch && Math.abs(dpp - amount) > 1 && (
                            <span className="text-[10px] font-mono text-stone-500 tabular-nums">
                              DPP: {formatRupiah(dpp)}
                            </span>
                          )}
                        </div>

                        {entry.exemptMatch && (
                          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 inline-block">
                            Alasan Non-Potong: <strong>{entry.exemptMatch.reason || 'Tidak dipotong PPh 23'}</strong>
                          </div>
                        )}

                        {!entry.exemptMatch && isPph23Excluded && sub.pph23PaymentExcludedReason && (
                          <div className="text-[11px] text-stone-700 bg-stone-100 border border-stone-300 rounded-lg px-2.5 py-1 inline-block">
                            PPh 23 Tidak Ikut Dibayar: <strong>{sub.pph23PaymentExcludedReason}</strong>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-stone-600">
                          <span>Tanggal Transaksi: <strong>{sub.tanggal}</strong></span>
                          <span>Masa Pajak: <strong>{taxDue.monthName} {taxDue.year}</strong></span>
                          {npwpText ? (
                            <span className="text-emerald-800 font-mono font-bold bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                              NPWP: {npwpText}
                            </span>
                          ) : (
                            <span className="text-rose-700 font-medium">
                              NPWP belum di Daftar NPWP
                            </span>
                          )}
                          {sub.bupotNumber && (
                            <span className="text-emerald-700 font-mono font-bold">
                              No. Bukti Potong: {sub.bupotNumber}
                            </span>
                          )}
                          {isReported && sub.djpReportedAt && (
                            <span className="text-emerald-700">
                              Dilaporkan: {new Date(sub.djpReportedAt).toLocaleDateString('id-ID')} ({sub.djpReportedBy || 'Keuangan'})
                            </span>
                          )}
                        </div>
                        {sub.djpReportNote && (
                          <div className="text-[11px] text-stone-500 italic">
                            Catatan DJP: {sub.djpReportNote}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setCoretaxPreviewSub(sub)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-200 text-xs font-bold cursor-pointer transition"
                          title="Tampilkan F1, Invoice & NPWP Perusahaan untuk input ke Coretax"
                        >
                          <Receipt size={13} className="text-amber-600" />
                          <span>F1 &amp; Invoice (Coretax)</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onViewVoucher(sub)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 text-xs font-bold cursor-pointer transition"
                        >
                          <FileText size={13} />
                          <span>Buka Voucher</span>
                        </button>

                        {(onSaveBupotExemptCompanies || onSavePph23Classification) && (
                          entry.exemptMatch ? (
                            <button
                              type="button"
                              onClick={() => handleRestoreExemptedCompany(entry.exemptMatch!.id, sub.dibayarkanKepada)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer transition"
                              title="Pindahkan perusahaan ini ke daftar Kena PPh 23 Bupot"
                            >
                              <RotateCcw size={13} />
                              <span>Pindah ke Kena PPh 23</span>
                            </button>
                          ) : (
                            <>
                              {!entry.obligatedMatch && (onSavePph23Classification || onSavePph23ObligatedCompanies) && (
                                <button
                                  type="button"
                                  onClick={() => handleSaveVendorAsObligated(sub)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer transition"
                                  title="Simpan perusahaan ini ke Daftar Kena PPh 23 Bupot di Firebase"
                                >
                                  <ShieldCheck size={13} />
                                  <span>Simpan Kena PPh 23</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  if (exemptDraftSubId === sub.id) {
                                    setExemptDraftSubId(null);
                                  } else {
                                    setExemptDraftSubId(sub.id);
                                    setExemptReasonDraft(BUPOT_EXEMPT_REASON_PRESETS[0]);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-amber-100 text-stone-700 hover:text-amber-950 border border-stone-200 hover:border-amber-300 text-xs font-bold cursor-pointer transition"
                                title="Masukkan perusahaan ini ke daftar Tidak Kena PPh 23 / Non-Bupot"
                              >
                                <ShieldOff size={13} />
                                <span>Kecualikan PT</span>
                              </button>
                            </>
                          )
                        )}

                        {!entry.exemptMatch && onUpdateSubmission && (
                          isPph23Excluded ? (
                            <button
                              type="button"
                              disabled={isSavingThis}
                              onClick={() => handleTogglePph23PaymentExcluded(sub, false)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-xs font-bold cursor-pointer transition disabled:opacity-50"
                              title="Masukkan kembali PPh 23 transaksi ini ke total PPh 23 yang harus dibayar"
                            >
                              <RotateCcw size={13} />
                              <span>Ikutkan Bayar PPh 23</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isSavingThis}
                              onClick={() => {
                                if (excludePphDraftSubId === sub.id) {
                                  setExcludePphDraftSubId(null);
                                } else {
                                  setExemptDraftSubId(null);
                                  setEditingBupotId(null);
                                  setExcludePphDraftSubId(sub.id);
                                  setExcludePphReasonDraft(
                                    sub.pph23PaymentExcludedReason || PPH23_PAYMENT_EXCLUDE_REASON_PRESETS[0]
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold cursor-pointer transition disabled:opacity-50"
                              title="Kecualikan PPh 23 transaksi ini saja agar tidak ikut dihitung pada total bayar PPh 23 bulan ini"
                            >
                              <ShieldOff size={13} />
                              <span>Kecualikan PPh 23</span>
                            </button>
                          )
                        )}

                        {!entry.exemptMatch && !isReported && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingThis) {
                                setEditingBupotId(null);
                              } else {
                                setEditingBupotId(sub.id);
                                setBupotNumberDraft(sub.bupotNumber || '');
                                setBupotNoteDraft(sub.djpReportNote || '');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold cursor-pointer transition"
                          >
                            <Edit3 size={13} />
                            <span>Input No. Bupot</span>
                          </button>
                        )}

                        {!entry.exemptMatch && (
                          <button
                            type="button"
                            disabled={isSavingThis}
                            onClick={() => handleToggleDjpReported(entry)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-black cursor-pointer transition shadow-3xs disabled:opacity-50 ${
                              isReported
                                ? 'bg-white hover:bg-stone-100 text-stone-700 border border-stone-300'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            <CheckCircle2 size={14} />
                            <span>
                              {isSavingThis
                                ? 'Menyimpan...'
                                : isReported
                                ? 'Batalkan Status Lapor'
                                : 'Tandai Sudah Lapor DJP'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {excludePphDraftSubId === sub.id && (
                      <div className="pt-3 border-t border-rose-200 bg-rose-50/70 -mx-4 sm:-mx-5 px-4 sm:px-5 pb-3 rounded-b-2xl flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
                        <div className="flex-1 space-y-1">
                          <label className="block text-[11px] font-bold text-rose-950">
                            Kecualikan PPh 23 transaksi ini saja ({formatRupiah(rawPph23Amount)}) agar tidak ikut dibayar pada bulan {taxDue.monthName} {taxDue.year}:
                          </label>
                          <input
                            type="text"
                            list="inline-exclude-pph-reasons"
                            value={excludePphReasonDraft}
                            onChange={(e) => setExcludePphReasonDraft(e.target.value)}
                            placeholder="Pilih atau tulis alasan PPh 23 tidak ikut dibayar..."
                            className="w-full px-3 py-1.5 rounded-xl border border-rose-300 bg-white text-xs text-stone-900"
                          />
                          <datalist id="inline-exclude-pph-reasons">
                            {PPH23_PAYMENT_EXCLUDE_REASON_PRESETS.map((r) => (
                              <option key={r} value={r} />
                            ))}
                          </datalist>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isSavingThis}
                            onClick={() =>
                              handleTogglePph23PaymentExcluded(sub, true, excludePphReasonDraft)
                            }
                            className="px-3.5 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                          >
                            {isSavingThis ? 'Menyimpan...' : 'Ya, Tidak Ikut Dibayar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setExcludePphDraftSubId(null)}
                            className="px-3 py-1.5 rounded-xl bg-white hover:bg-stone-100 text-stone-700 border border-stone-300 text-xs font-bold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      </div>
                    )}

                    {exemptDraftSubId === sub.id && (
                      <div className="pt-3 border-t border-amber-200 bg-amber-50/60 -mx-4 sm:-mx-5 px-4 sm:px-5 pb-3 rounded-b-2xl flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
                        <div className="flex-1 space-y-1">
                          <label className="block text-[11px] font-bold text-amber-950">
                            Kecualikan seluruh transaksi Invoice &ldquo;{sub.dibayarkanKepada}&rdquo; dari E-Bupot DJP &amp; PPh 23:
                          </label>
                          <input
                            type="text"
                            list="inline-exempt-reasons"
                            value={exemptReasonDraft}
                            onChange={(e) => setExemptReasonDraft(e.target.value)}
                            placeholder="Alasan tidak dipotong PPh 23..."
                            className="w-full px-3 py-1.5 rounded-xl border border-amber-300 bg-white text-xs text-stone-900"
                          />
                          <datalist id="inline-exempt-reasons">
                            {BUPOT_EXEMPT_REASON_PRESETS.map((r) => (
                              <option key={r} value={r} />
                            ))}
                          </datalist>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleConfirmExcludeCompany(sub.dibayarkanKepada || '', exemptReasonDraft)
                            }
                            className="px-3.5 py-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-black cursor-pointer"
                          >
                            Ya, Kecualikan PT Ini
                          </button>
                          <button
                            type="button"
                            onClick={() => setExemptDraftSubId(null)}
                            className="px-3 py-1.5 rounded-xl bg-white hover:bg-stone-100 text-stone-700 border border-stone-300 text-xs font-bold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      </div>
                    )}

                    {isEditingThis && (
                      <div className="pt-3 border-t border-stone-200 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                        <div>
                          <label className="block text-[11px] font-bold text-stone-700 mb-1">
                            Nomor Bukti Potong (Coretax DJP)
                          </label>
                          <input
                            type="text"
                            value={bupotNumberDraft}
                            onChange={(e) => setBupotNumberDraft(e.target.value)}
                            placeholder="Contoh: BUPOT-2026-000123"
                            className="w-full px-3 py-1.5 rounded-xl border border-stone-300 bg-white text-xs font-mono text-stone-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-stone-700 mb-1">
                            Catatan Pelaporan (Opsional)
                          </label>
                          <input
                            type="text"
                            value={bupotNoteDraft}
                            onChange={(e) => setBupotNoteDraft(e.target.value)}
                            placeholder="Contoh: Sudah lapor SPT Masa Coretax"
                            className="w-full px-3 py-1.5 rounded-xl border border-stone-300 bg-white text-xs text-stone-900"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isSavingThis}
                            onClick={() => handleToggleDjpReported(entry, bupotNumberDraft, bupotNoteDraft)}
                            className="flex-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                          >
                            Simpan &amp; Tandai Lapor DJP
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingBupotId(null)}
                            className="px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION 3: AGENDA & PENGINGAT TUGAS KERJA */}
      {showAgenda && onSaveAgendaItems && (
        <section id="section-agenda">
          <AgendaManager
            embedded
            hideKpiStrip
            defaultTab="all_active"
            coveredBupotPeriods={bupotAvailablePeriods}
            externalAddTrigger={agendaAddTrigger}
            agendaItems={agendaItems}
            onSaveAgendaItems={onSaveAgendaItems}
            submissions={submissions}
            npwpRecords={npwpRecords}
            onSaveNpwpRecords={onSaveNpwpRecords}
            userProfile={userProfile}
            onOpenSubmissionForPrint={onViewVoucher}
            onUnmarkSpecialTransaction={async (subIdOrKode) => {
              if (!onUpdateSubmission) return;
              const target = submissions.find((s) => s.id === subIdOrKode || s.kode === subIdOrKode);
              if (!target || !target.specialAgendaReminder) return;
              await onUpdateSubmission({
                ...target,
                specialAgendaReminder: false,
                agendaItemId: undefined,
                updatedAt: new Date().toISOString(),
              });
            }}
            onClose={onBackToList}
          />
        </section>
      )}

      {/* Modal: Add / Edit Recurring Monthly Transaction */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto print:hidden">
          <div className="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-xl overflow-hidden my-auto">
            <div className="px-5 py-4 bg-stone-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black">
                  {formState.id ? 'Edit Transaksi Bulanan' : 'Tambah Transaksi Bulanan Baru'}
                </h3>
                <p className="text-[11px] text-stone-300 font-mono">
                  Berjalan otomatis berulang 1 bulan sekali
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-1.5 rounded-full hover:bg-stone-800 text-stone-300 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  Nama Transaksi / Tagihan Rutin *
                </label>
                <input
                  type="text"
                  value={formState.title}
                  onChange={(e) => setFormState((p) => ({ ...p, title: e.target.value }))}
                  placeholder="Contoh: Tagihan Listrik PLN, Gaji Karyawan, Internet Biznet"
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:border-amber-500 outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">
                    Kategori Pengajuan Voucher HO
                  </label>
                  <input
                    type="text"
                    list="monthly-category-options"
                    value={formState.category}
                    onChange={(e) => setFormState((p) => ({ ...p, category: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:border-amber-500 outline-none"
                  />
                  <datalist id="monthly-category-options">
                    {DEFAULT_CATEGORIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">
                    Penerima Kas / Vendor
                  </label>
                  <input
                    type="text"
                    value={formState.recipient}
                    onChange={(e) => setFormState((p) => ({ ...p, recipient: e.target.value }))}
                    placeholder="Contoh: PT PLN, Telkom, Karyawan"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:border-amber-500 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-stone-700 mb-1">
                    Estimasi Nominal (Rp)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={formState.defaultAmount}
                    onChange={(e) => setFormState((p) => ({ ...p, defaultAmount: e.target.value }))}
                    placeholder="0 (atau sesuai tagihan)"
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:border-amber-500 outline-none tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">
                    Metode Pembayaran
                  </label>
                  <select
                    value={formState.paymentMethod}
                    onChange={(e) =>
                      setFormState((p) => ({
                        ...p,
                        paymentMethod: e.target.value as 'Cek/Transfer' | 'Tunai',
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:border-amber-500 outline-none"
                  >
                    <option value="Cek/Transfer">Cek/Transfer</option>
                    <option value="Tunai">Tunai</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-stone-700">
                    Batas Tanggal Pembayaran Tiap Bulan (Default Sebelum Tgl 15)
                  </label>
                  <div className="flex items-center gap-1">
                    {[5, 10, 15, 25].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setFormState((p) => ({ ...p, dueDay: d }))}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer border ${
                          formState.dueDay === d
                            ? 'bg-amber-500 text-stone-950 border-amber-500'
                            : 'bg-stone-100 text-stone-700 border-stone-200'
                        }`}
                      >
                        Tgl {d}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={formState.dueDay}
                  onChange={(e) =>
                    setFormState((p) => ({
                      ...p,
                      dueDay: Math.min(28, Math.max(1, Number(e.target.value) || 15)),
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:border-amber-500 outline-none tabular-nums"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-stone-700">
                    Kata Kunci Deteksi Otomatis dari Voucher HO
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const auto = buildAutoKeywords(
                        formState.title,
                        formState.recipient,
                        formState.category
                      );
                      setFormState((p) => ({ ...p, keywordsText: auto.join(', ') }));
                    }}
                    className="text-[11px] font-bold text-amber-700 hover:text-amber-800 cursor-pointer"
                  >
                    Isi Otomatis
                  </button>
                </div>
                <input
                  type="text"
                  value={formState.keywordsText}
                  onChange={(e) => setFormState((p) => ({ ...p, keywordsText: e.target.value }))}
                  placeholder="Pisahkan dengan koma, misal: pln, listrik, token"
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs text-stone-900 focus:border-amber-500 outline-none"
                />
                <p className="text-[11px] text-stone-400 mt-1">
                  Jika Anda membuat Voucher HO pada bulan tersebut yang mengandung kata kunci ini, sistem otomatis menandai transaksi sudah dijalankan.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  Catatan Tambahan (Opsional)
                </label>
                <input
                  type="text"
                  value={formState.notes}
                  onChange={(e) => setFormState((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Keterangan ID pelanggan, rekening tujuan, atau catatan rutin"
                  className="w-full px-3 py-2 rounded-xl border border-stone-300 bg-white text-xs text-stone-900 focus:border-amber-500 outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-stone-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formState.isActive}
                  onChange={(e) => setFormState((p) => ({ ...p, isActive: e.target.checked }))}
                  className="rounded border-stone-300 text-amber-600 focus:ring-amber-500"
                />
                <span>Aktifkan otomatis berkelanjutan setiap bulan</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-200">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 text-xs font-black cursor-pointer"
                >
                  {formState.id ? 'Simpan Perubahan' : 'Simpan Jadwal Bulanan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Link Existing Voucher to This Month */}
      {linkTargetItem && (
        <div className="fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 bg-stone-900 text-white flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-black">Tautkan Voucher HO</h3>
                <p className="text-[11px] text-stone-300">
                  {linkTargetItem.title} · {formatMonthKeyIndonesian(selectedMonth)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkTargetItem(null)}
                className="p-1.5 rounded-full hover:bg-stone-800 text-stone-300 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 border-b border-stone-200 shrink-0">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={linkSearch}
                  onChange={(e) => setLinkSearch(e.target.value)}
                  placeholder="Cari kode voucher, penerima, atau keterangan (kosongkan = bulan dipilih)..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white focus:border-amber-500 outline-none text-xs text-stone-900"
                />
              </div>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 flex-1">
              {candidateVouchers.length === 0 ? (
                <div className="text-center py-8 text-xs text-stone-500">
                  Tidak ada voucher ditemukan pada {formatMonthKeyIndonesian(selectedMonth)}. Coba ketik di kolom pencarian atau buat voucher baru.
                </div>
              ) : (
                candidateVouchers.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => handleBindVoucherToMonth(sub)}
                    className="w-full text-left p-3 rounded-xl border border-stone-200 hover:border-amber-400 hover:bg-amber-50/50 transition cursor-pointer flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-bold text-stone-900">
                        <span>{sub.kode}</span>
                        <span className="text-stone-400 font-normal">· {sub.tanggal}</span>
                      </div>
                      <div className="text-xs text-stone-700 truncate">
                        {sub.jenisPengajuan} — {sub.dibayarkanKepada}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-black text-stone-900 tabular-nums">
                        {formatRupiah(getSubmissionTotalAmount(sub))}
                      </div>
                      <div className="text-[10px] font-mono text-stone-500">{sub.status}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      <CoretaxVoucherViewerModal
        isOpen={Boolean(coretaxPreviewSub)}
        onClose={() => setCoretaxPreviewSub(null)}
        title={coretaxPreviewSub ? `F1, Invoice & NPWP — ${coretaxPreviewSub.dibayarkanKepada}` : undefined}
        submissions={coretaxPreviewSub ? [coretaxPreviewSub] : []}
        npwpRecords={npwpRecords}
        userProfile={userProfile}
        onOpenFullPrint={onViewVoucher}
        onSaveNpwpRecords={onSaveNpwpRecords}
      />

      {(onSaveBupotExemptCompanies || onSavePph23Classification) && (
        <BupotExemptCompaniesModal
          isOpen={isExemptModalOpen}
          onClose={() => setIsExemptModalOpen(false)}
          exemptCompanies={bupotExemptCompanies}
          pph23ObligatedCompanies={pph23ObligatedCompanies}
          submissions={submissions}
          npwpRecords={npwpRecords}
          activeCompanyId={cleanCompany}
          userFullName={userProfile?.fullName}
          cacheMeta={pph23CacheMeta}
          onSaveExemptCompanies={onSaveBupotExemptCompanies || (() => {})}
          onSavePph23ObligatedCompanies={onSavePph23ObligatedCompanies}
          onSaveClassification={onSavePph23Classification}
          onRefreshFromFirebase={onRefreshPph23FromFirebase}
        />
      )}
    </div>
  );
};
