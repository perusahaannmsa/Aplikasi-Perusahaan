import React, { useState, useMemo, useEffect } from 'react';
import { AgendaItem, AgendaCategory, AgendaPriority, AgendaRecurrence, NpwpRecord, Submission, EmployeeLeaveLetter, AttendanceRecord, Worker } from '../types';
import { 
  Calendar as CalendarIcon, 
  CheckCircle2, 
  Circle, 
  Clock, 
  Plus, 
  Search, 
  Filter, 
  AlertTriangle, 
  Flame, 
  ChevronLeft, 
  ChevronRight, 
  ChevronDown,
  ChevronUp,
  Check, 
  Trash2, 
  Edit3, 
  Printer, 
  ArrowLeft,
  ArrowRight, 
  Sparkles, 
  Layers, 
  RefreshCw, 
  CalendarDays, 
  CalendarCheck,
  ListTodo, 
  Tag, 
  User, 
  Users,
  FileText, 
  X,
  Repeat,
  AlertCircle,
  Bell,
  Volume2,
  VolumeX,
  Play,
  Sliders,
  Receipt,
  CheckSquare,
  Square,
  Copy,
  MessageSquare,
  StickyNote,
  ExternalLink
} from 'lucide-react';
import { formatDateIndonesian, formatRupiah, isInvoiceSubmission, formatTransactionsSummaryNote, isAutoDjpBupotAgendaItem } from '../utils';
import { LiveClock } from './LiveClock';
import { agendaSound, SoundMelodyType, requestAgendaNotificationPermission } from '../utils/agendaAudioAlert';
import { CoretaxVoucherViewerModal } from './CoretaxVoucherViewerModal';
import { loadLeaveLettersFromFirestore } from '../firebase';
import { loadAttendanceFromFirestore } from '../lib/firebaseAbsen';
import {
  getHolidayDetails,
  subscribeHolidayUpdates,
  syncFutureHolidaysFromServer,
} from '../utils/holidayUtils';

const STORAGE_KEY_LEAVE_LETTERS = 'nmsa_leave_letters_v1';
const STORAGE_KEY_ATTENDANCE_RECORDS = 'absensi_uang_makan_records';

const normalizeDateYMD = (raw?: string | null): string | null => {
  if (!raw) return null;
  const s = String(raw).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
};

const getSubmissionTotalNominal = (sub: Submission): number => {
  if (Array.isArray(sub.items) && sub.items.length > 0) {
    return sub.items.reduce((acc, it) => acc + (Number(it.total) || 0), 0);
  }
  return Number((sub as any).total) || 0;
};

const expandLeaveLetterDates = (letter: EmployeeLeaveLetter): string[] => {
  const startStr = normalizeDateYMD(letter.tanggalMulai);
  const endStr = normalizeDateYMD(letter.tanggalSelesai) || startStr;
  if (!startStr || !endStr) return [];
  const start = new Date(`${startStr}T00:00:00`);
  const end = new Date(`${endStr}T00:00:00`);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return [startStr];
  const diffDays = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return [startStr];
  if (diffDays > 120) return [startStr];

  const dates: string[] = [];
  const cur = new Date(start);
  while (cur <= end) {
    const ymd = toLocalYMD(cur);
    const h = getHolidayDetails(ymd);
    if (!h.isSunday && !h.isNationalHoliday && !h.isCutiBersama) {
      dates.push(ymd);
    }
    cur.setDate(cur.getDate() + 1);
  }
  return dates.length > 0 ? dates : [startStr];
};

type DayAttendanceEntry = {
  workerId: string;
  workerName: string;
  status: string;
  kind: 'present' | 'leave' | 'sick' | 'permission' | 'meeting' | 'absent';
  reason?: string;
};

type InspectorTab = 'all' | 'attendance' | 'transactions' | 'agenda';
type CalendarFilterLayer = 'all' | 'agenda' | 'transactions' | 'leave' | 'attendance';

const toLocalYMD = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

interface AgendaManagerProps {
  agendaItems: AgendaItem[];
  onSaveAgendaItems: (items: AgendaItem[]) => void;
  submissions: Submission[];
  npwpRecords?: NpwpRecord[];
  onSaveNpwpRecords?: (records: NpwpRecord[]) => Promise<{ firestoreSynced: boolean; error?: string }> | void;
  userProfile: any;
  onOpenSubmissionForPrint?: (sub: Submission) => void;
  onUnmarkSpecialTransaction?: (submissionIdOrKode: string) => Promise<void> | void;
  onClose: () => void;
  onOpenAbsen?: () => void;
  onOpenCuti?: () => void;
  onBackToDashboard?: () => void;
  embedded?: boolean;
  hideKpiStrip?: boolean;
  defaultTab?: 'due_or_overdue' | 'all_active' | 'upcoming' | 'completed';
  coveredBupotPeriods?: string[];
  externalAddTrigger?: number;
}

const CATEGORY_COLORS: Record<AgendaCategory, { bg: string; text: string; border: string }> = {
  'Keuangan': { bg: 'bg-emerald-50', text: 'text-emerald-800', border: 'border-emerald-200' },
  'Pajak': { bg: 'bg-rose-50', text: 'text-rose-800', border: 'border-rose-200' },
  'Penggajian': { bg: 'bg-amber-50', text: 'text-amber-800', border: 'border-amber-200' },
  'SPPD & Lapangan': { bg: 'bg-sky-50', text: 'text-sky-800', border: 'border-sky-200' },
  'Vendor & Tagihan': { bg: 'bg-purple-50', text: 'text-purple-800', border: 'border-purple-200' },
  'Operasional': { bg: 'bg-teal-50', text: 'text-teal-800', border: 'border-teal-200' },
  'Administrasi': { bg: 'bg-stone-100', text: 'text-stone-800', border: 'border-stone-200' },
  'Lainnya': { bg: 'bg-stone-50', text: 'text-stone-700', border: 'border-stone-200' }
};

const PRIORITY_BADGES: Record<AgendaPriority, { label: string; bg: string; text: string }> = {
  'tinggi': { label: 'Tinggi', bg: 'bg-rose-600', text: 'text-white' },
  'sedang': { label: 'Sedang', bg: 'bg-amber-500', text: 'text-stone-950' },
  'normal': { label: 'Normal', bg: 'bg-stone-200', text: 'text-stone-800' }
};

export function AgendaManager({
  agendaItems,
  onSaveAgendaItems,
  submissions,
  npwpRecords = [],
  onSaveNpwpRecords,
  userProfile,
  onOpenSubmissionForPrint,
  onUnmarkSpecialTransaction,
  onClose,
  onOpenAbsen,
  onOpenCuti,
  onBackToDashboard,
  embedded = false,
  hideKpiStrip = false,
  defaultTab: _defaultTab,
  coveredBupotPeriods = [],
  externalAddTrigger = 0
}: AgendaManagerProps) {
  // Calendar State (standalone Kalender & Rekap Aktivitas Terpadu — synced with Indonesian Holidays)
  const [calendarDate, setCalendarDate] = useState(() => new Date());
  const [selectedDateFilter, setSelectedDateFilter] = useState<string | null>(() => toLocalYMD(new Date()));
  const [holidaySyncTick, setHolidaySyncTick] = useState(0);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('all');
  const [layerFilter, setLayerFilter] = useState<CalendarFilterLayer>('all');
  const [showPresentList, setShowPresentList] = useState(false);

  // Live read-only Leave Letters & Attendance Records for Calendar Activity Recap
  const [leaveLetters, setLeaveLetters] = useState<EmployeeLeaveLetter[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_LEAVE_LETTERS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_ATTENDANCE_RECORDS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [workersList, setWorkersList] = useState<Worker[]>(() => {
    try {
      const raw = localStorage.getItem('karyawan_uang_makan') || localStorage.getItem('workers_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  useEffect(() => {
    let active = true;
    loadLeaveLettersFromFirestore()
      .then((loaded) => {
        if (!active || !Array.isArray(loaded) || loaded.length === 0) return;
        setLeaveLetters(loaded);
      })
      .catch(() => {});

    loadAttendanceFromFirestore()
      .then((res) => {
        if (!active || !res) return;
        if (Array.isArray(res.attendanceRecords) && res.attendanceRecords.length > 0) {
          setAttendanceRecords(res.attendanceRecords);
        }
        if (Array.isArray(res.workers) && res.workers.length > 0) {
          setWorkersList(res.workers);
        }
      })
      .catch(() => {});

    const onAttendanceUpdated = (ev: Event) => {
      const customEv = ev as CustomEvent;
      if (Array.isArray(customEv?.detail?.attendanceRecords)) {
        setAttendanceRecords(customEv.detail.attendanceRecords);
      } else {
        try {
          const raw = localStorage.getItem(STORAGE_KEY_ATTENDANCE_RECORDS);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) setAttendanceRecords(parsed);
          }
        } catch {}
      }
      try {
        const wRaw = localStorage.getItem('karyawan_uang_makan') || localStorage.getItem('workers_v1');
        if (wRaw) {
          const parsedW = JSON.parse(wRaw);
          if (Array.isArray(parsedW)) setWorkersList(parsedW);
        }
      } catch {}
    };

    window.addEventListener('nmsa-attendance-updated', onAttendanceUpdated);
    return () => {
      active = false;
      window.removeEventListener('nmsa-attendance-updated', onAttendanceUpdated);
    };
  }, []);

  useEffect(() => {
    setShowPresentList(false);
  }, [selectedDateFilter]);

  // Sound & Notification Alert States
  const [showSoundSettingsModal, setShowSoundSettingsModal] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => agendaSound.isEnabled());
  const [soundVolume, setSoundVolume] = useState(() => agendaSound.getVolume());
  const [soundMelody, setSoundMelody] = useState<SoundMelodyType>(() => agendaSound.getMelody());
  const [isPlayingTest, setIsPlayingTest] = useState(false);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<AgendaItem | null>(null);

  // Form State
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCategory, setFormCategory] = useState<AgendaCategory>('Keuangan');
  const [formPriority, setFormPriority] = useState<AgendaPriority>('sedang');
  const [formDueDate, setFormDueDate] = useState(() => toLocalYMD(new Date()));
  const [formDueTime, setFormDueTime] = useState('09:00');
  const [formRecurrence, setFormRecurrence] = useState<AgendaRecurrence>('none');
  const [formVoucherCode, setFormVoucherCode] = useState('');
  const [formLinkedVoucherCodes, setFormLinkedVoucherCodes] = useState<string[]>([]);
  const [voucherFilterMode, setVoucherFilterMode] = useState<'invoice_only' | 'all'>('invoice_only');
  const [voucherSearchQuery, setVoucherSearchQuery] = useState('');
  const [selectedSubmissionNoteView, setSelectedSubmissionNoteView] = useState<Submission | null>(null);
  const [coretaxViewerState, setCoretaxViewerState] = useState<{
    title: string;
    submissions: Submission[];
    focusedId?: string | null;
  } | null>(null);
  const [formAssignedTo, setFormAssignedTo] = useState(userProfile?.fullName || 'Nur Wahyudi');

  const todayStr = toLocalYMD(new Date());

  // Daftar transaksi invoice vs semua
  const invoiceSubmissions = useMemo(() => {
    return submissions.filter(s => isInvoiceSubmission(s));
  }, [submissions]);

  const filteredModalSubmissions = useMemo(() => {
    const baseList = voucherFilterMode === 'invoice_only' ? invoiceSubmissions : submissions;
    if (!voucherSearchQuery.trim()) return baseList.slice(0, 50);
    const q = voucherSearchQuery.toLowerCase();
    return baseList.filter(s => 
      (s.kode || '').toLowerCase().includes(q) ||
      (s.dibayarkanKepada || '').toLowerCase().includes(q) ||
      (s.jenisPengajuan || '').toLowerCase().includes(q) ||
      (s.invoiceNumber || '').toLowerCase().includes(q) ||
      (s.notes || '').toLowerCase().includes(q)
    ).slice(0, 50);
  }, [submissions, invoiceSubmissions, voucherFilterMode, voucherSearchQuery]);

  const handleToggleLinkVoucher = (kode: string) => {
    if (!kode) return;
    setFormLinkedVoucherCodes(prev => {
      if (prev.includes(kode)) {
        return prev.filter(k => k !== kode);
      } else {
        return [...prev, kode];
      }
    });
  };

  const handleAppendSelectedVouchersToNote = () => {
    const selectedSubs = submissions.filter(s => formLinkedVoucherCodes.includes(s.kode) || formLinkedVoucherCodes.includes(s.id));
    if (selectedSubs.length === 0) return;
    const summary = formatTransactionsSummaryNote(selectedSubs);
    setFormDescription(prev => {
      if (prev.includes('📌 Rincian Transaksi Terhubung:')) {
        const before = prev.split('📌 Rincian Transaksi Terhubung:')[0].trim();
        return `${before}${summary}`;
      }
      return `${prev.trim()}${summary}`;
    });
  };

  const handleOpenAddModal = (presetDate?: string) => {
    setEditingItem(null);
    setFormTitle('');
    setFormDescription('');
    setFormCategory('Keuangan');
    setFormPriority('sedang');
    setFormDueDate(presetDate || todayStr);
    setFormDueTime('09:00');
    setFormRecurrence('none');
    setFormVoucherCode('');
    setFormLinkedVoucherCodes([]);
    setVoucherFilterMode('invoice_only');
    setVoucherSearchQuery('');
    setFormAssignedTo(userProfile?.fullName || 'Nur Wahyudi');
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (item: AgendaItem) => {
    setEditingItem(item);
    setFormTitle(item.title);
    setFormDescription(item.description || '');
    setFormCategory(item.category);
    setFormPriority(item.priority);
    setFormDueDate(item.dueDate);
    setFormDueTime(item.dueTime || '');
    setFormRecurrence(item.recurrence || 'none');
    const initialLinked = item.linkedVoucherCodes && item.linkedVoucherCodes.length > 0
      ? item.linkedVoucherCodes
      : (item.voucherCode ? item.voucherCode.split(',').map(s => s.trim()).filter(Boolean) : []);
    setFormLinkedVoucherCodes(initialLinked);
    setFormVoucherCode(item.voucherCode || (initialLinked[0] || ''));
    setVoucherFilterMode(item.category === 'Pajak' || item.title.toLowerCase().includes('invoice') ? 'invoice_only' : 'all');
    setVoucherSearchQuery('');
    setFormAssignedTo(item.assignedTo || userProfile?.fullName || 'Nur Wahyudi');
    setIsModalOpen(true);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formDueDate) return;

    const finalCodes = Array.from(new Set(formLinkedVoucherCodes.filter(Boolean)));
    if (formVoucherCode.trim() && !finalCodes.includes(formVoucherCode.trim())) {
      finalCodes.unshift(formVoucherCode.trim());
    }
    const finalVoucherString = finalCodes.join(', ');

    if (editingItem) {
      // Update existing
      const updated: AgendaItem = {
        ...editingItem,
        title: formTitle.trim(),
        description: formDescription.trim() || undefined,
        category: formCategory,
        priority: formPriority,
        dueDate: formDueDate,
        dueTime: formDueTime.trim() || undefined,
        recurrence: formRecurrence,
        voucherCode: finalVoucherString || undefined,
        linkedVoucherCodes: finalCodes.length > 0 ? finalCodes : undefined,
        assignedTo: formAssignedTo.trim() || undefined,
        updatedAt: new Date().toISOString()
      };
      const newList = agendaItems.map(item => item.id === editingItem.id ? updated : item);
      onSaveAgendaItems(newList);
    } else {
      // Create new
      const newItem: AgendaItem = {
        id: 'agenda_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        title: formTitle.trim(),
        description: formDescription.trim() || undefined,
        category: formCategory,
        priority: formPriority,
        dueDate: formDueDate,
        dueTime: formDueTime.trim() || undefined,
        status: 'pending',
        recurrence: formRecurrence,
        voucherCode: finalVoucherString || undefined,
        linkedVoucherCodes: finalCodes.length > 0 ? finalCodes : undefined,
        assignedTo: formAssignedTo.trim() || undefined,
        createdAt: new Date().toISOString()
      };
      onSaveAgendaItems([newItem, ...agendaItems]);
    }

    setIsModalOpen(false);
  };

  const handleToggleComplete = (id: string) => {
    const newList = agendaItems.map(item => {
      if (item.id === id) {
        const isNowCompleted = item.status === 'pending';
        return {
          ...item,
          status: (isNowCompleted ? 'completed' : 'pending') as 'pending' | 'completed',
          completedAt: isNowCompleted ? new Date().toISOString() : undefined,
          completedBy: isNowCompleted ? (userProfile?.fullName || 'Nur Wahyudi') : undefined
        };
      }
      return item;
    });
    onSaveAgendaItems(newList);
  };

  const handleDeleteItem = (id: string) => {
    const target = agendaItems.find((it) => it.id === id);
    if (window.confirm('Apakah Anda yakin ingin menghapus agenda kegiatan ini?')) {
      const newList = agendaItems.filter(item => item.id !== id);
      onSaveAgendaItems(newList);
      if (target && onUnmarkSpecialTransaction && target.id.startsWith('agenda_special_')) {
        const subId = target.id.replace(/^agenda_special_/, '');
        onUnmarkSpecialTransaction(subId);
      }
    }
  };

  // Selalu keluarkan kartu otomatis Wajib Lapor Bukti Potong DJP (kini dipindah penuh ke kolom Wajib Bupot DJP)
  // sehingga kolom Agenda & Pengingat Tugas hanya berisi tugas manual & transaksi khusus yang ditandai.
  const visibleAgendaItems = useMemo(() => {
    return (agendaItems || []).filter((item) => !isAutoDjpBupotAgendaItem(item));
  }, [agendaItems]);

  useEffect(() => {
    if (externalAddTrigger > 0) {
      handleOpenAddModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalAddTrigger]);

  // Stats calculation
  const totalPending = visibleAgendaItems.filter(i => i.status === 'pending').length;
  const overdueItems = visibleAgendaItems.filter(i => i.status === 'pending' && i.dueDate < todayStr);
  const todayItems = visibleAgendaItems.filter(i => i.status === 'pending' && i.dueDate === todayStr);
  const completedCount = visibleAgendaItems.filter(i => i.status === 'completed').length;

  // Calendar Helpers
  const year = calendarDate.getFullYear();
  const month = calendarDate.getMonth();

  // Sinkronisasi hari libur nasional & cuti bersama Indonesia (sama seperti menu Absen)
  useEffect(() => {
    const unsubscribe = subscribeHolidayUpdates(() => {
      setHolidaySyncTick((t) => t + 1);
    });
    syncFutureHolidaysFromServer({ targetYear: year }).catch(() => {});
    return unsubscribe;
  }, [year]);

  const firstDayOfMonth = new Date(year, month, 1);
  const lastDayOfMonth = new Date(year, month + 1, 0);

  const daysInMonth = lastDayOfMonth.getDate();
  const startingDayOfWeek = firstDayOfMonth.getDay(); // 0 = Sunday, 1 = Monday...

  const monthNamesIndonesian = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const calendarDays = useMemo(() => {
    const days: { dateStr: string; dayNum: number; isCurrentMonth: boolean }[] = [];

    // Previous month filler
    const prevMonthLastDay = new Date(year, month, 0).getDate();
    for (let i = startingDayOfWeek - 1; i >= 0; i--) {
      const d = prevMonthLastDay - i;
      const prevDate = new Date(year, month - 1, d);
      days.push({ dateStr: toLocalYMD(prevDate), dayNum: d, isCurrentMonth: false });
    }

    // Current month days
    for (let d = 1; d <= daysInMonth; d++) {
      const currDate = new Date(year, month, d);
      days.push({ dateStr: toLocalYMD(currDate), dayNum: d, isCurrentMonth: true });
    }

    // Next month filler to reach grid multiple of 7
    const remaining = (7 - (days.length % 7)) % 7;
    for (let i = 1; i <= remaining; i++) {
      const nextDate = new Date(year, month + 1, i);
      days.push({ dateStr: toLocalYMD(nextDate), dayNum: i, isCurrentMonth: false });
    }

    return days;
  }, [year, month, daysInMonth, startingDayOfWeek]);

  // Hari libur nasional & cuti bersama pada bulan yang sedang tampil
  const monthHolidays = useMemo(() => {
    void holidaySyncTick;
    return calendarDays
      .filter((c) => c.isCurrentMonth)
      .map((c) => getHolidayDetails(c.dateStr))
      .filter((info) => info.isNationalHoliday || info.isCutiBersama);
  }, [calendarDays, holidaySyncTick]);

  const selectedDateHolidayInfo = useMemo(() => {
    void holidaySyncTick;
    return selectedDateFilter ? getHolidayDetails(selectedDateFilter) : null;
  }, [selectedDateFilter, holidaySyncTick]);

  // Map of dateStr -> AgendaItem[]
  const dateToItemsMap = useMemo(() => {
    const map = new Map<string, AgendaItem[]>();
    visibleAgendaItems.forEach(item => {
      const list = map.get(item.dueDate) || [];
      list.push(item);
      map.set(item.dueDate, list);
    });
    return map;
  }, [visibleAgendaItems]);

  // Map of dateStr -> Submission[] (Transaksi / Voucher harian)
  const dateToSubmissionsMap = useMemo(() => {
    const map = new Map<string, Submission[]>();
    submissions.forEach((sub) => {
      const ymd = normalizeDateYMD(sub.tanggal);
      if (!ymd) return;
      const list = map.get(ymd) || [];
      list.push(sub);
      map.set(ymd, list);
    });
    return map;
  }, [submissions]);

  // Map of workerId -> Worker name
  const workerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    workersList.forEach((w) => {
      if (w?.id && w?.name) map.set(w.id, w.name);
    });
    return map;
  }, [workersList]);

  // Map of dateStr -> EmployeeLeaveLetter[] (Jadwal cuti karyawan)
  const dateToLeaveLettersMap = useMemo(() => {
    void holidaySyncTick;
    const map = new Map<string, EmployeeLeaveLetter[]>();
    leaveLetters.forEach((letter) => {
      if (!letter || letter.isBlankTemplate) return;
      const st = String(letter.status || '').trim();
      if (st === 'Ditolak' || st === 'Draft') return;
      const dates = expandLeaveLetterDates(letter);
      dates.forEach((ymd) => {
        const list = map.get(ymd) || [];
        if (!list.some((x) => x.id === letter.id)) {
          list.push(letter);
          map.set(ymd, list);
        }
      });
    });
    return map;
  }, [leaveLetters, holidaySyncTick]);

  // Map of dateStr -> DayAttendanceEntry[] (Keterangan absen karyawan per hari)
  const dateToAttendanceMap = useMemo(() => {
    const map = new Map<string, DayAttendanceEntry[]>();
    attendanceRecords.forEach((rec) => {
      if (!rec?.workerId) return;
      const workerName = workerNameMap.get(rec.workerId) || rec.workerName || rec.workerId;
      const dates = new Set<string>([
        ...Object.keys(rec.attendance || {}),
        ...Object.keys(rec.customStatus || {}),
      ]);

      dates.forEach((rawDate) => {
        const ymd = normalizeDateYMD(rawDate);
        if (!ymd) return;
        const customRaw = String(rec.customStatus?.[rawDate] || '').trim();
        const customLower = customRaw.toLowerCase();
        const isPresentFlag = Boolean(rec.attendance?.[rawDate]);
        const reason = String(rec.reasons?.[rawDate] || rec.notes?.[rawDate] || '').trim() || undefined;

        let kind: DayAttendanceEntry['kind'] | null = null;
        let statusLabel = customRaw;

        if (customLower.includes('cuti')) {
          kind = 'leave';
          statusLabel = customRaw || 'Cuti';
        } else if (customLower.includes('sakit')) {
          kind = 'sick';
          statusLabel = customRaw || 'Sakit';
        } else if (customLower.includes('izin')) {
          kind = 'permission';
          statusLabel = customRaw || 'Izin';
        } else if (customLower.includes('meeting') || customLower.includes('dinas')) {
          kind = 'meeting';
          statusLabel = customRaw || 'Meeting';
        } else if (customLower === '-' || customLower === '–' || customLower === '—') {
          return;
        } else if (
          customLower.includes('alfa') ||
          customLower.includes('alpha') ||
          customLower.includes('alpa') ||
          customLower.includes('absen')
        ) {
          kind = 'absent';
          statusLabel = customRaw || 'Alfa / Alpa';
        } else if (isPresentFlag) {
          kind = 'present';
          statusLabel = 'Hadir';
        } else if (rec.attendance?.[rawDate] === false && reason) {
          kind = 'absent';
          statusLabel = 'Absen';
        }

        if (!kind) return;
        const list = map.get(ymd) || [];
        list.push({
          workerId: rec.workerId,
          workerName,
          status: statusLabel,
          kind,
          reason,
        });
        map.set(ymd, list);
      });
    });

    // Sort so non-present statuses appear first for visibility
    const orderRank: Record<DayAttendanceEntry['kind'], number> = {
      leave: 1,
      absent: 2,
      sick: 3,
      permission: 4,
      meeting: 5,
      present: 6,
    };
    map.forEach((entries) => {
      entries.sort((a, b) => {
        if (orderRank[a.kind] !== orderRank[b.kind]) return orderRank[a.kind] - orderRank[b.kind];
        return a.workerName.localeCompare(b.workerName, 'id');
      });
    });

    return map;
  }, [attendanceRecords, workerNameMap]);

  const selectedDateItems = selectedDateFilter ? (dateToItemsMap.get(selectedDateFilter) || []) : [];
  const selectedDateSubmissions = selectedDateFilter ? (dateToSubmissionsMap.get(selectedDateFilter) || []) : [];
  const selectedDateSubmissionsTotal = useMemo(
    () => selectedDateSubmissions.reduce((sum, s) => sum + getSubmissionTotalNominal(s), 0),
    [selectedDateSubmissions]
  );
  const selectedDateLeaves = selectedDateFilter ? (dateToLeaveLettersMap.get(selectedDateFilter) || []) : [];
  const selectedDateAttendance = selectedDateFilter ? (dateToAttendanceMap.get(selectedDateFilter) || []) : [];
  const selectedDateNonPresentAttendance = useMemo(
    () => selectedDateAttendance.filter((e) => e.kind !== 'present'),
    [selectedDateAttendance]
  );
  const selectedDatePresentAttendance = useMemo(
    () => selectedDateAttendance.filter((e) => e.kind === 'present'),
    [selectedDateAttendance]
  );
  const selectedDateLeaveAndAttCount = selectedDateLeaves.length + selectedDateNonPresentAttendance.length + (selectedDatePresentAttendance.length > 0 ? 1 : 0);
  const selectedDateTotalActivities = selectedDateItems.length + selectedDateSubmissions.length + selectedDateLeaves.length + selectedDateAttendance.length;

  return (
    <div className={embedded ? "w-full font-sans space-y-6 print:space-y-4" : "w-full flex-1 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 font-sans space-y-6 print:p-0 print:max-w-full print:space-y-4"}>

      {/* Formal Print Header / Kop (Only visible when printing/PDF) */}
      <div className="hidden print:block border-b-2 border-stone-900 pb-2.5">
        <div className="flex justify-between items-end gap-4">
          <div>
            <h1 className="text-base font-black uppercase tracking-wider text-stone-900 leading-tight">
              {(userProfile?.companyName || 'PT. NUSANTARA MINERAL SUKSES ABADI').toUpperCase()}
            </h1>
            <p className="text-[9px] text-stone-600 font-mono">
              DIVISI FINANCE &amp; ADMINISTRASI OPERASIONAL HO
            </p>
            <h2 className="text-xs font-bold text-stone-900 mt-0.5">
              Kalender Jadwal &amp; Agenda Kerja ({monthNamesIndonesian[month]} {year})
            </h2>
          </div>
          <div className="text-right font-mono text-[8.5px] text-stone-600 leading-tight">
            <p>
              Dicetak pada:{' '}
              {new Date().toLocaleDateString('id-ID', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
            <p>
              Periode: {monthNamesIndonesian[month]} {year}
            </p>
          </div>
        </div>
      </div>

      {/* Top Banner / Breadcrumb & Header */}
      {embedded ? (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-stone-200 shadow-3xs print:hidden">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-amber-500 text-stone-950 rounded-xl shadow-3xs shrink-0">
              <CalendarDays size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base sm:text-lg font-black text-stone-900 tracking-tight">
                  Agenda Kerja &amp; Pengingat Tugas
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-mono font-bold">
                  {totalPending} Aktif
                </span>
                {overdueItems.length + todayItems.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold">
                    {overdueItems.length + todayItems.length} Jatuh Tempo
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500">
                Khusus pengingat agenda kerja manual dan transaksi khusus yang Anda tandai (seluruh Invoice Bupot tampil di kolom Wajib Bupot DJP).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">

            <button
              type="button"
              onClick={() => setShowSoundSettingsModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold transition cursor-pointer"
              title="Pengaturan Notifikasi Bunyi & Musik Pengingat"
            >
              {soundEnabled ? <Volume2 size={13} className="text-amber-600" /> : <VolumeX size={13} className="text-stone-400" />}
              <span className="hidden sm:inline">Musik</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-stone-50 border border-stone-200 text-stone-700 text-xs font-bold transition cursor-pointer"
              title="Cetak Jadwal Agenda Kegiatan"
            >
              <Printer size={13} />
              <span className="hidden sm:inline">Cetak</span>
            </button>

            <button
              type="button"
              onClick={() => handleOpenAddModal()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 text-xs font-black transition cursor-pointer shadow-3xs"
            >
              <Plus size={14} />
              <span>Tambah Agenda</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-stone-200 shadow-xs print:hidden">
          <div className="flex items-center gap-3.5 min-w-0">
            {onBackToDashboard && (
              <button
                type="button"
                onClick={onBackToDashboard}
                className="p-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 transition cursor-pointer shrink-0"
                title="Kembali ke Dashboard"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <div className="p-3 bg-amber-500 text-white rounded-2xl shadow-xs shrink-0">
              <CalendarDays size={24} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-xs uppercase tracking-wider text-amber-700 font-bold bg-amber-100 px-2 py-0.5 rounded shrink-0">
                  Menu Mandiri · Kalender Terpadu
                </span>
                <span className="text-xs text-stone-400 font-mono">Libur Nasional · Absen · Cuti · Transaksi · Agenda</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight mt-0.5 truncate">
                Kalender &amp; Rekap Aktivitas Harian
              </h1>
              <p className="text-xs text-stone-500 mt-0.5 line-clamp-2 sm:line-clamp-none">
                Klik tanggal untuk melihat seluruh aktivitas hari itu: absen &amp; jadwal cuti karyawan, transaksi voucher, serta pengingat agenda.
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <LiveClock variant="compact" className="hidden lg:inline-flex" />

            <button
              onClick={() => setShowSoundSettingsModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold transition cursor-pointer shadow-3xs"
              title="Pengaturan Notifikasi Bunyi & Musik Pengingat"
            >
              {soundEnabled ? <Volume2 size={14} className="text-amber-600 animate-pulse" /> : <VolumeX size={14} className="text-stone-400" />}
              <span className="hidden md:inline">Pengaturan Notifikasi &amp; Musik</span>
              <span className="md:hidden">Musik</span>
            </button>

            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-stone-50 border border-stone-250 text-stone-700 text-xs font-bold transition cursor-pointer shadow-3xs"
              title="Cetak Jadwal Agenda Kegiatan"
            >
              <Printer size={14} />
              <span className="hidden sm:inline">Cetak Checklist</span>
            </button>

            <button
              onClick={() => handleOpenAddModal()}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 text-xs font-black transition cursor-pointer shadow-xs active:scale-95"
            >
              <Plus size={16} />
              <span>Tambah Agenda</span>
            </button>
          </div>
        </div>
      )}

      {/* KPI / Status Summary Cards */}
      {!hideKpiStrip && (
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 print:hidden">
        <div 
          onClick={() => {
            const firstDue = [...overdueItems, ...todayItems]
              .map(i => i.dueDate)
              .sort()[0] || todayStr;
            const [fy, fm] = firstDue.split('-').map(Number);
            if (fy && fm) setCalendarDate(new Date(fy, fm - 1, 1));
            setSelectedDateFilter(firstDue);
          }}
          className="p-4 rounded-2xl border transition cursor-pointer flex flex-col justify-between bg-white border-stone-200 hover:border-rose-300"
          title="Lompat ke tanggal agenda jatuh tempo / hari ini di kalender"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-rose-800 uppercase tracking-wide flex items-center gap-1.5">
              <Flame size={14} className="text-rose-600 fill-rose-500" />
              Jatuh Tempo &amp; Hari Ini
            </span>
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse"></span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-black text-rose-900 font-mono">
              {overdueItems.length + todayItems.length}
            </span>
            <span className="text-[11px] text-rose-600 font-mono">
              ({overdueItems.length} Terlewat, {todayItems.length} Hari Ini)
            </span>
          </div>
        </div>

        <div 
          onClick={() => {
            const now = new Date();
            setCalendarDate(now);
            setSelectedDateFilter(toLocalYMD(now));
          }}
          className="p-4 rounded-2xl border transition cursor-pointer flex flex-col justify-between bg-white border-stone-200 hover:border-amber-300"
          title="Fokus ke tanggal hari ini di kalender"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-800 uppercase tracking-wide flex items-center gap-1.5">
              <ListTodo size={14} className="text-amber-600" />
              Semua Tugas Aktif
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-black text-amber-950 font-mono">
              {totalPending}
            </span>
            <span className="text-[11px] text-stone-500">Pekerjaan Berjalan</span>
          </div>
        </div>

        <div 
          onClick={() => {
            const firstUpcoming = visibleAgendaItems
              .filter(i => i.status === 'pending' && i.dueDate > todayStr)
              .map(i => i.dueDate)
              .sort()[0];
            if (firstUpcoming) {
              const [fy, fm] = firstUpcoming.split('-').map(Number);
              if (fy && fm) setCalendarDate(new Date(fy, fm - 1, 1));
              setSelectedDateFilter(firstUpcoming);
            }
          }}
          className="p-4 rounded-2xl border transition cursor-pointer flex flex-col justify-between bg-white border-stone-200 hover:border-sky-300"
          title="Lompat ke jadwal agenda mendatang terdekat di kalender"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-sky-800 uppercase tracking-wide flex items-center gap-1.5">
              <Clock size={14} className="text-sky-600" />
              Jadwal Mendatang
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-black text-sky-950 font-mono">
              {totalPending - (overdueItems.length + todayItems.length)}
            </span>
            <span className="text-[11px] text-stone-500">Mendatang</span>
          </div>
        </div>

        <div 
          className="p-4 rounded-2xl border flex flex-col justify-between bg-white border-stone-200"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 uppercase tracking-wide flex items-center gap-1.5">
              <CheckCircle2 size={14} className="text-emerald-600" />
              Sudah Selesai
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-black text-emerald-950 font-mono">
              {completedCount}
            </span>
            <span className="text-[11px] text-emerald-600 font-mono">Tuntas</span>
          </div>
        </div>
      </div>
      )}

      {/* VISUAL MONTHLY CALENDAR GRID (Default & Single View — synced with Indonesian Holidays) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          
          {/* Main Calendar View (2 Cols) */}
          <div className="lg:col-span-2 bg-white p-5 rounded-2xl border border-stone-200 shadow-xs space-y-4">
            
            {/* Calendar Month Header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-stone-900">
                  {monthNamesIndonesian[month]} {year}
                </h2>
                <button
                  onClick={() => {
                    const now = new Date();
                    setCalendarDate(now);
                    setSelectedDateFilter(toLocalYMD(now));
                  }}
                  className="print:hidden px-2.5 py-1 bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold rounded-lg transition cursor-pointer font-mono"
                >
                  Hari Ini
                </button>
              </div>

              <div className="flex items-center gap-1 print:hidden">
                <button
                  onClick={() => setCalendarDate(new Date(year, month - 1, 1))}
                  className="p-2 hover:bg-stone-100 rounded-xl text-stone-600 transition cursor-pointer"
                  title="Bulan Sebelumnya"
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  onClick={() => setCalendarDate(new Date(year, month + 1, 1))}
                  className="p-2 hover:bg-stone-100 rounded-xl text-stone-600 transition cursor-pointer"
                  title="Bulan Berikutnya"
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            </div>

            {/* Banner Hari Libur Nasional & Cuti Bersama Bulan Ini (sinkron dengan menu Absen) */}
            {monthHolidays.length > 0 && (
              <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-xl flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-rose-800 shrink-0">
                  <CalendarIcon className="w-4 h-4 text-rose-600" />
                  <span>Tanggal Merah Bulan Ini:</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {monthHolidays.map((info) => (
                    <button
                      type="button"
                      key={info.dateYMD}
                      onClick={() => setSelectedDateFilter(info.dateYMD)}
                      title={`Pilih tanggal ${info.formattedDateIndonesian}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold transition cursor-pointer hover:opacity-85 ${
                        info.isCutiBersama
                          ? 'bg-orange-50 border-orange-200 text-orange-800'
                          : 'bg-white border-rose-300 text-rose-700'
                      }`}
                    >
                      <span className="font-bold">
                        {info.dayName}, {info.dateYMD.slice(8, 10)}/{info.dateYMD.slice(5, 7)}
                      </span>
                      <span className="opacity-60">•</span>
                      <span>{info.holidayName}</span>
                      {info.isCutiBersama && (
                        <span className="ml-0.5 text-[9px] uppercase font-bold px-1 py-0.5 rounded bg-orange-200/70 text-orange-900">
                          Cuti Bersama
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Compact Color Indicator Legend (clickable layer filter) */}
            <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-stone-50/80 border border-stone-200/80 rounded-xl print:hidden">
              <span className="text-[10px] font-mono font-bold text-stone-500 uppercase tracking-wider mr-1">
                Tanda Warna:
              </span>
              {[
                { key: 'all' as CalendarFilterLayer, label: 'Semua', dot: 'bg-stone-700' },
                { key: 'agenda' as CalendarFilterLayer, label: 'Agenda', dot: 'bg-amber-500' },
                { key: 'transactions' as CalendarFilterLayer, label: 'Transaksi', dot: 'bg-emerald-500' },
                { key: 'leave' as CalendarFilterLayer, label: 'Jadwal Cuti', dot: 'bg-violet-500' },
                { key: 'attendance' as CalendarFilterLayer, label: 'Absen / Hadir', dot: 'bg-sky-500' },
              ].map((chip) => {
                const isActive = layerFilter === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setLayerFilter(chip.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold transition cursor-pointer border ${
                      isActive
                        ? 'bg-stone-900 text-white border-stone-900 shadow-3xs'
                        : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-100'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${chip.dot} shrink-0`} />
                    <span>{chip.label}</span>
                  </button>
                );
              })}
              <span className="inline-flex items-center gap-1 text-[10px] text-rose-700 font-semibold ml-auto">
                <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                <span>Alpa / Terlambat</span>
              </span>
            </div>

            {/* Day of Week Headers */}
            <div className="grid grid-cols-7 gap-1 text-center font-mono font-bold text-xs text-stone-400 py-1 border-b border-stone-100">
              <span className="text-rose-600 font-extrabold">Min</span>
              <span>Sen</span>
              <span>Sel</span>
              <span>Rab</span>
              <span>Kam</span>
              <span>Jum</span>
              <span className="text-amber-600 font-extrabold">Sab</span>
            </div>

            {/* Days Grid — Clean Color-Only Markers (unobstructed date number & holiday labels) */}
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {calendarDays.map((cell, idx) => {
                const dayItems = dateToItemsMap.get(cell.dateStr) || [];
                const daySubs = dateToSubmissionsMap.get(cell.dateStr) || [];
                const dayLeaves = dateToLeaveLettersMap.get(cell.dateStr) || [];
                const dayAtt = dateToAttendanceMap.get(cell.dateStr) || [];
                const dayLeaveAtt = dayAtt.filter((a) => a.kind === 'leave');
                const dayAbsentAtt = dayAtt.filter((a) => a.kind === 'absent');
                const daySickPermAtt = dayAtt.filter((a) => a.kind === 'sick' || a.kind === 'permission' || a.kind === 'meeting');
                const dayPresentAtt = dayAtt.filter((a) => a.kind === 'present');

                const showAgendaDot = dayItems.length > 0 && (layerFilter === 'all' || layerFilter === 'agenda');
                const showTransDot = daySubs.length > 0 && (layerFilter === 'all' || layerFilter === 'transactions');
                const showLeaveDot = (dayLeaves.length > 0 || dayLeaveAtt.length > 0) && (layerFilter === 'all' || layerFilter === 'leave');
                const showAttDot = (daySickPermAtt.length > 0 || dayPresentAtt.length > 0) && (layerFilter === 'all' || layerFilter === 'attendance');
                const showAbsentDot = dayAbsentAtt.length > 0 && (layerFilter === 'all' || layerFilter === 'attendance');

                const isToday = cell.dateStr === todayStr;
                const isSelected = selectedDateFilter === cell.dateStr;
                const hasOverdue = dayItems.some(i => i.status === 'pending' && i.dueDate < todayStr);
                const hInfo = getHolidayDetails(cell.dateStr);
                const isRedText = hInfo.isNationalHoliday || hInfo.isCutiBersama || hInfo.isSunday;

                const hasAnyMatchForFilter =
                  layerFilter === 'all'
                    ? true
                    : showAgendaDot || showTransDot || showLeaveDot || showAttDot || showAbsentDot;

                const tooltipParts = [hInfo.reason || hInfo.formattedDateIndonesian];
                if (dayItems.length > 0) tooltipParts.push(`Agenda: ${dayItems.length}`);
                if (daySubs.length > 0) tooltipParts.push(`Transaksi: ${daySubs.length}`);
                if (dayLeaves.length > 0 || dayLeaveAtt.length > 0) {
                  tooltipParts.push(`Cuti: ${Math.max(dayLeaves.length, dayLeaveAtt.length)}`);
                }
                if (dayAbsentAtt.length > 0) tooltipParts.push(`Alpa/Absen: ${dayAbsentAtt.length}`);
                if (daySickPermAtt.length > 0) tooltipParts.push(`Sakit/Izin/Meeting: ${daySickPermAtt.length}`);
                if (dayPresentAtt.length > 0) tooltipParts.push(`Hadir: ${dayPresentAtt.length}`);

                const cellSurfaceCls = isSelected
                  ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-400'
                  : isToday
                  ? 'border-amber-400 bg-amber-50/35'
                  : !cell.isCurrentMonth
                  ? 'border-stone-100 bg-stone-50/50 text-stone-300 opacity-55'
                  : hInfo.isNationalHoliday
                  ? 'border-rose-200 bg-rose-50/90 hover:border-rose-300'
                  : hInfo.isCutiBersama
                  ? 'border-orange-200 bg-orange-50/75 hover:border-orange-300'
                  : hInfo.isSunday
                  ? 'border-rose-100 bg-rose-50/40 hover:border-rose-200'
                  : hInfo.isSaturday
                  ? 'border-stone-200 bg-stone-50/75 hover:border-stone-300'
                  : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/50';

                const dayNumCls = isToday
                  ? 'bg-amber-500 text-stone-950 font-black'
                  : isSelected
                  ? isRedText
                    ? 'bg-rose-600 text-white font-black'
                    : 'bg-stone-900 text-white font-black'
                  : !cell.isCurrentMonth
                  ? isRedText
                    ? 'text-rose-300'
                    : ''
                  : hInfo.isNationalHoliday || hInfo.isCutiBersama || hInfo.isSunday
                  ? 'text-rose-600 font-black'
                  : hInfo.isSaturday
                  ? 'text-amber-700 font-bold'
                  : '';

                return (
                  <button
                    type="button"
                    key={idx}
                    onClick={() => {
                      setSelectedDateFilter(cell.dateStr);
                      if (layerFilter === 'transactions' && daySubs.length > 0) setInspectorTab('transactions');
                      else if ((layerFilter === 'leave' || layerFilter === 'attendance') && (dayLeaves.length > 0 || dayAtt.length > 0)) setInspectorTab('attendance');
                      else if (layerFilter === 'agenda' && dayItems.length > 0) setInspectorTab('agenda');
                    }}
                    title={tooltipParts.join(' • ')}
                    className={`min-h-[78px] sm:min-h-[90px] p-1.5 rounded-xl border flex flex-col justify-between text-left transition cursor-pointer ${cellSurfaceCls} ${
                      cell.isCurrentMonth && !hasAnyMatchForFilter ? 'opacity-35' : ''
                    }`}
                  >
                    <div className="space-y-1 w-full">
                      <div className="flex items-center justify-between gap-1">
                        <span className={`text-xs font-mono font-bold w-6 h-6 flex items-center justify-center rounded-full shrink-0 ${dayNumCls}`}>
                          {cell.dayNum}
                        </span>

                        {hasOverdue && (layerFilter === 'all' || layerFilter === 'agenda') && (
                          <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" title="Ada agenda terlambat" />
                        )}
                      </div>

                      {cell.isCurrentMonth && (hInfo.isNationalHoliday || hInfo.isCutiBersama) && (
                        <div
                          className={`truncate rounded px-1 py-0.5 text-[9px] font-bold leading-tight ${
                            hInfo.isNationalHoliday
                              ? 'bg-rose-600 text-white'
                              : 'bg-orange-100 text-orange-900 border border-orange-300'
                          }`}
                          title={hInfo.holidayName || hInfo.shortLabel || ''}
                        >
                          {hInfo.isCutiBersama ? 'Cuti Bersama' : (hInfo.holidayName || 'Libur Nasional')}
                        </div>
                      )}
                    </div>

                    {/* Clean Color-Only Dots & Slim Color Strips (never covers date number or holiday text) */}
                    {(showAgendaDot || showTransDot || showLeaveDot || showAttDot || showAbsentDot) && (
                      <div className="flex items-center flex-wrap gap-1 pt-1.5 w-full">
                        {showAgendaDot && (
                          <span
                            className={`h-2 rounded-full ${hasOverdue ? 'bg-rose-500' : 'bg-amber-500'} ${dayItems.length > 1 ? 'w-4' : 'w-2'}`}
                            title={`${dayItems.length} Agenda`}
                          />
                        )}
                        {showTransDot && (
                          <span
                            className={`h-2 rounded-full bg-emerald-500 ${daySubs.length > 1 ? 'w-4' : 'w-2'}`}
                            title={`${daySubs.length} Transaksi / Voucher`}
                          />
                        )}
                        {showLeaveDot && (
                          <span
                            className={`h-2 rounded-full bg-violet-500 ${(dayLeaves.length + dayLeaveAtt.length) > 1 ? 'w-4' : 'w-2'}`}
                            title={`Jadwal Cuti: ${Math.max(dayLeaves.length, dayLeaveAtt.length)} karyawan`}
                          />
                        )}
                        {showAttDot && (
                          <span
                            className={`h-2 rounded-full bg-sky-500 ${daySickPermAtt.length > 0 ? 'w-4' : 'w-2'}`}
                            title={`Absen: ${dayPresentAtt.length} hadir${daySickPermAtt.length > 0 ? `, ${daySickPermAtt.length} sakit/izin/meeting` : ''}`}
                          />
                        )}
                        {showAbsentDot && (
                          <span
                            className="h-2 w-2 rounded-full bg-rose-500 ring-1 ring-rose-200"
                            title={`${dayAbsentAtt.length} karyawan Absen/Alpa`}
                          />
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

          </div>

          {/* Inspector Pane for Selected Date (1 Col) */}
          <div className="bg-white p-5 rounded-2xl border border-stone-200 shadow-xs flex flex-col justify-between space-y-4">
            <div className="space-y-3 min-w-0">
              <div className="flex items-center justify-between border-b border-stone-100 pb-3 gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-mono font-bold text-stone-400 uppercase tracking-wider block">
                    Aktivitas Tanggal Terpilih:
                  </span>
                  <h3 className={`text-sm font-black mt-0.5 ${selectedDateHolidayInfo?.isRedDate ? 'text-rose-700' : 'text-stone-900'}`}>
                    {selectedDateHolidayInfo?.dayName ? `${selectedDateHolidayInfo.dayName}, ` : ''}
                    {selectedDateFilter ? formatDateIndonesian(selectedDateFilter) : 'Pilih Tanggal'}
                  </h3>
                </div>
                <button
                  onClick={() => handleOpenAddModal(selectedDateFilter || todayStr)}
                  className="print:hidden p-2 bg-amber-500 hover:bg-amber-600 text-stone-950 rounded-xl text-xs font-bold transition cursor-pointer shadow-3xs flex items-center gap-1 shrink-0"
                  title="Tambah Agenda Pada Tanggal Ini"
                >
                  <Plus size={14} />
                  <span className="text-[11px]">Agenda</span>
                </button>
              </div>

              {/* Info Hari Libur / Cuti Bersama / Akhir Pekan pada tanggal terpilih */}
              {selectedDateHolidayInfo && (selectedDateHolidayInfo.isNationalHoliday || selectedDateHolidayInfo.isCutiBersama || selectedDateHolidayInfo.isWeekend) && (
                <div
                  className={`px-3 py-2 rounded-xl border text-xs flex items-start gap-2 ${
                    selectedDateHolidayInfo.isNationalHoliday
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : selectedDateHolidayInfo.isCutiBersama
                      ? 'bg-orange-50 border-orange-200 text-orange-900'
                      : 'bg-stone-50 border-stone-200 text-stone-700'
                  }`}
                >
                  <CalendarIcon
                    size={14}
                    className={`mt-0.5 shrink-0 ${
                      selectedDateHolidayInfo.isNationalHoliday
                        ? 'text-rose-600'
                        : selectedDateHolidayInfo.isCutiBersama
                        ? 'text-orange-600'
                        : 'text-stone-500'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="font-bold text-[11px] uppercase tracking-wide">
                      {selectedDateHolidayInfo.isNationalHoliday
                        ? 'Libur Nasional'
                        : selectedDateHolidayInfo.isCutiBersama
                        ? 'Cuti Bersama'
                        : 'Akhir Pekan'}
                    </div>
                    <div className="text-xs leading-snug">
                      {selectedDateHolidayInfo.holidayName || selectedDateHolidayInfo.reason || `Hari ${selectedDateHolidayInfo.dayName}`}
                    </div>
                  </div>
                </div>
              )}

              {/* Activity Category Tabs for Selected Date */}
              <div className="grid grid-cols-4 gap-1 p-1 bg-stone-100 rounded-xl border border-stone-200/80 print:hidden">
                {[
                  { key: 'all' as InspectorTab, label: 'Semua', count: selectedDateTotalActivities > 0 ? (selectedDateItems.length + selectedDateSubmissions.length + selectedDateLeaves.length + selectedDateNonPresentAttendance.length + (selectedDatePresentAttendance.length > 0 ? 1 : 0)) : 0 },
                  { key: 'attendance' as InspectorTab, label: 'Absen', count: selectedDateLeaveAndAttCount },
                  { key: 'transactions' as InspectorTab, label: 'Transaksi', count: selectedDateSubmissions.length },
                  { key: 'agenda' as InspectorTab, label: 'Agenda', count: selectedDateItems.length },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setInspectorTab(tab.key)}
                    className={`px-1.5 py-1.5 rounded-lg text-[10px] font-bold transition cursor-pointer flex flex-col items-center leading-tight ${
                      inspectorTab === tab.key
                        ? 'bg-white text-stone-900 shadow-3xs'
                        : 'text-stone-500 hover:text-stone-800'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.count > 0 && (
                      <span className={`mt-0.5 text-[9px] font-mono px-1 rounded-full ${
                        inspectorTab === tab.key ? 'bg-stone-900 text-white' : 'bg-stone-200 text-stone-700'
                      }`}>
                        {tab.count}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Tab Content */}
              <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
                {/* 1. JADWAL CUTI & KETERANGAN ABSEN KARYAWAN */}
                {(inspectorTab === 'all' || inspectorTab === 'attendance') && (
                  <div className="space-y-2">
                    {inspectorTab === 'all' && (selectedDateLeaves.length > 0 || selectedDateAttendance.length > 0) && (
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-violet-800 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-violet-500" />
                          Absen &amp; Cuti Karyawan
                        </span>
                        <div className="flex items-center gap-1 print:hidden">
                          {onOpenAbsen && (
                            <button type="button" onClick={onOpenAbsen} className="text-[9px] font-bold text-sky-700 hover:underline cursor-pointer">
                              Absen ↗
                            </button>
                          )}
                          {onOpenCuti && (
                            <button type="button" onClick={onOpenCuti} className="text-[9px] font-bold text-violet-700 hover:underline cursor-pointer">
                              Cuti ↗
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Surat Cuti Karyawan */}
                    {selectedDateLeaves.map((leave) => (
                      <div
                        key={`leave_${leave.id}`}
                        className="p-2.5 rounded-xl border border-violet-200 bg-violet-50/70 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-900">
                            <CalendarCheck size={12} className="text-violet-600 shrink-0" />
                            <span>Jadwal Cuti</span>
                          </span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                            leave.status === 'Disetujui' || leave.status === 'Selesai'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}>
                            {leave.status || 'Diajukan'}
                          </span>
                        </div>
                        <div className="text-xs font-black text-stone-900">{leave.namaKaryawan}</div>
                        <div className="text-[10px] text-stone-600 font-mono">
                          {leave.divisi || 'Karyawan'} • {formatDateIndonesian(leave.tanggalMulai)}
                          {leave.tanggalSelesai && leave.tanggalSelesai !== leave.tanggalMulai ? ` s/d ${formatDateIndonesian(leave.tanggalSelesai)}` : ''}
                        </div>
                        {leave.alasanCuti && (
                          <p className="text-[11px] text-violet-950 leading-snug">{leave.alasanCuti}</p>
                        )}
                        {leave.namaRekanPengganti && (
                          <div className="text-[10px] text-stone-500">
                            Pengganti: <span className="font-semibold text-stone-700">{leave.namaRekanPengganti}</span>
                          </div>
                        )}
                      </div>
                    ))}

                    {/* Non-present Attendance Records (Cuti / Alpa / Sakit / Izin / Meeting) */}
                    {selectedDateNonPresentAttendance.map((entry, i) => {
                      const badgeCls =
                        entry.kind === 'leave'
                          ? 'bg-violet-100 text-violet-800 border-violet-200'
                          : entry.kind === 'absent'
                          ? 'bg-rose-100 text-rose-800 border-rose-200'
                          : entry.kind === 'sick'
                          ? 'bg-amber-100 text-amber-800 border-amber-200'
                          : 'bg-sky-100 text-sky-800 border-sky-200';
                      const dotCls =
                        entry.kind === 'leave'
                          ? 'bg-violet-500'
                          : entry.kind === 'absent'
                          ? 'bg-rose-500'
                          : entry.kind === 'sick'
                          ? 'bg-amber-500'
                          : 'bg-sky-500';
                      return (
                        <div
                          key={`att_${entry.workerId}_${i}`}
                          className="p-2.5 rounded-xl border border-stone-200 bg-stone-50/70 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className={`w-2 h-2 rounded-full ${dotCls} shrink-0`} />
                              <span className="text-xs font-bold text-stone-900 truncate">{entry.workerName}</span>
                            </div>
                            {entry.reason && (
                              <p className="text-[10px] text-stone-600 mt-0.5 pl-3.5 leading-snug">
                                {entry.reason}
                              </p>
                            )}
                          </div>
                          <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${badgeCls}`}>
                            {entry.status}
                          </span>
                        </div>
                      );
                    })}

                    {/* Present Employees Summary */}
                    {selectedDatePresentAttendance.length > 0 && (
                      <div className="rounded-xl border border-sky-200 bg-sky-50/60 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowPresentList((p) => !p)}
                          className="w-full px-3 py-2 flex items-center justify-between text-xs font-bold text-sky-900 hover:bg-sky-100/60 transition cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Users size={13} className="text-sky-600" />
                            <span>{selectedDatePresentAttendance.length} Karyawan Hadir</span>
                          </span>
                          {showPresentList ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                        {showPresentList && (
                          <div className="px-3 pb-2.5 pt-1 border-t border-sky-200/70 flex flex-wrap gap-1">
                            {selectedDatePresentAttendance.map((p, idx) => (
                              <span key={`${p.workerId}_${idx}`} className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-sky-200 text-sky-900 font-medium">
                                {p.workerName}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {inspectorTab === 'attendance' && selectedDateLeaves.length === 0 && selectedDateAttendance.length === 0 && (
                      <div className="py-10 text-center text-stone-400 space-y-2">
                        <Users size={28} className="mx-auto text-stone-300" />
                        <p className="text-xs">Belum ada catatan absen atau cuti karyawan pada tanggal ini.</p>
                      </div>
                    )}

                    {inspectorTab === 'attendance' && (onOpenAbsen || onOpenCuti) && (
                      <div className="flex gap-2 pt-1 print:hidden">
                        {onOpenAbsen && (
                          <button
                            type="button"
                            onClick={onOpenAbsen}
                            className="flex-1 py-1.5 px-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-900 text-[11px] font-bold transition cursor-pointer"
                          >
                            Buka Absen Harian
                          </button>
                        )}
                        {onOpenCuti && (
                          <button
                            type="button"
                            onClick={onOpenCuti}
                            className="flex-1 py-1.5 px-2.5 rounded-xl bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-900 text-[11px] font-bold transition cursor-pointer"
                          >
                            Buka Surat Cuti
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 2. AKTIVITAS TRANSAKSI / VOUCHER */}
                {(inspectorTab === 'all' || inspectorTab === 'transactions') && (
                  <div className="space-y-2">
                    {(inspectorTab === 'transactions' || selectedDateSubmissions.length > 0) && (
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          Aktivitas Transaksi ({selectedDateSubmissions.length})
                        </span>
                        {selectedDateSubmissions.length > 0 && (
                          <span className="text-[10px] font-mono font-black text-emerald-800">
                            {formatRupiah(selectedDateSubmissionsTotal)}
                          </span>
                        )}
                      </div>
                    )}

                    {selectedDateSubmissions.map((sub) => {
                      const nominal = getSubmissionTotalNominal(sub);
                      const isLunas = (sub.status || '').toLowerCase() === 'lunas' || sub.dibayarkanDengan === 'Cek/Transfer';
                      return (
                        <div
                          key={sub.id}
                          className="p-2.5 rounded-xl border border-emerald-200/90 bg-emerald-50/40 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[10px] font-mono font-bold text-stone-500 truncate">{sub.kode}</div>
                              <div className="text-xs font-bold text-stone-900 leading-snug">{sub.jenisPengajuan || 'Transaksi'}</div>
                              <div className="text-[10px] text-stone-600 truncate">{sub.dibayarkanKepada}</div>
                            </div>
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                              isLunas ? 'bg-teal-100 text-teal-800' : 'bg-amber-100 text-amber-800'
                            }`}>
                              {sub.status || 'Draft'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-emerald-100">
                            <span className="text-xs font-mono font-black text-emerald-900">
                              {formatRupiah(nominal)}
                            </span>
                            {onOpenSubmissionForPrint && (
                              <button
                                type="button"
                                onClick={() => onOpenSubmissionForPrint(sub)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-[10px] font-bold transition cursor-pointer print:hidden"
                              >
                                <FileText size={10} />
                                <span>Lihat Voucher</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {inspectorTab === 'transactions' && selectedDateSubmissions.length === 0 && (
                      <div className="py-10 text-center text-stone-400 space-y-2">
                        <Receipt size={28} className="mx-auto text-stone-300" />
                        <p className="text-xs">Tidak ada transaksi voucher pada tanggal ini.</p>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. AGENDA & PENGINGAT TUGAS */}
                {(inspectorTab === 'all' || inspectorTab === 'agenda') && (
                  <div className="space-y-2">
                    {inspectorTab === 'all' && selectedDateItems.length > 0 && (
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-amber-500" />
                          Agenda &amp; Pengingat ({selectedDateItems.length})
                        </span>
                      </div>
                    )}

                    {selectedDateItems.map(item => {
                      const isDone = item.status === 'completed';
                      const catStyle = CATEGORY_COLORS[item.category] || CATEGORY_COLORS['Lainnya'];
                      const priorityBadge = PRIORITY_BADGES[item.priority] || PRIORITY_BADGES['normal'];
                      const linkedCodes = item.linkedVoucherCodes && item.linkedVoucherCodes.length > 0
                        ? item.linkedVoucherCodes
                        : (item.voucherCode ? item.voucherCode.split(',').map(s => s.trim()).filter(Boolean) : []);
                      const linkedSubs = linkedCodes
                        .map(code => {
                          const norm = code.trim().toLowerCase();
                          return submissions.find(
                            s =>
                              s.id === code ||
                              (s.kode || '').trim().toLowerCase() === norm ||
                              (s.invoiceNumber || '').trim().toLowerCase() === norm
                          );
                        })
                        .filter((s): s is Submission => Boolean(s));

                      return (
                        <div
                          key={item.id}
                          className={`p-3 rounded-xl border transition ${
                            isDone 
                              ? 'bg-stone-50 border-stone-200 opacity-75' 
                              : item.priority === 'tinggi' 
                              ? 'bg-rose-50/40 border-rose-200' 
                              : 'bg-stone-50/50 border-stone-200'
                          }`}
                        >
                          <div className="flex items-start gap-2 justify-between">
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              <button
                                onClick={() => handleToggleComplete(item.id)}
                                className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center transition cursor-pointer shrink-0 ${
                                  isDone ? 'bg-emerald-500 border-emerald-600 text-white' : 'border-stone-300 hover:border-emerald-500'
                                }`}
                                title={isDone ? 'Tandai Belum Selesai' : 'Tandai Selesai'}
                              >
                                <Check size={10} className={isDone ? 'opacity-100' : 'opacity-0'} />
                              </button>
                              <div className="min-w-0 flex-1">
                                <h4 className={`text-xs font-bold text-stone-900 leading-snug ${isDone ? 'line-through text-stone-400' : ''}`}>
                                  {item.title}
                                </h4>
                                {item.description && (
                                  <p className={`text-[11px] text-stone-600 leading-snug mt-0.5 line-clamp-2 ${isDone ? 'text-stone-400' : ''}`}>
                                    {item.description}
                                  </p>
                                )}
                                <div className="flex items-center gap-1.5 mt-1.5 text-[10px] font-mono text-stone-500 flex-wrap">
                                  <span className={`px-1.5 py-0.5 rounded border font-bold ${catStyle.bg} ${catStyle.text} ${catStyle.border}`}>
                                    {item.category}
                                  </span>
                                  <span className={`px-1.5 py-0.5 rounded font-bold ${priorityBadge.bg} ${priorityBadge.text}`}>
                                    {priorityBadge.label}
                                  </span>
                                  {item.dueTime && <span>{item.dueTime}</span>}
                                  {linkedSubs.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCoretaxViewerState({
                                          title: item.title,
                                          submissions: linkedSubs,
                                          focusedId: linkedSubs[0].id,
                                        })
                                      }
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 font-bold hover:bg-amber-100 transition cursor-pointer"
                                      title="Lihat Voucher terkait"
                                    >
                                      <FileText size={9} />
                                      <span>{linkedSubs.length > 1 ? `${linkedSubs.length} Voucher` : linkedSubs[0].kode}</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-0.5 shrink-0 print:hidden">
                              <button
                                onClick={() => handleOpenEditModal(item)}
                                className="p-1 text-stone-400 hover:text-stone-700 rounded transition cursor-pointer"
                                title="Edit Agenda"
                              >
                                <Edit3 size={12} />
                              </button>
                              <button
                                onClick={() => handleDeleteItem(item.id)}
                                className="p-1 text-stone-400 hover:text-rose-600 rounded transition cursor-pointer"
                                title="Hapus Agenda"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {inspectorTab === 'agenda' && selectedDateItems.length === 0 && (
                      <div className="py-10 text-center text-stone-400 space-y-2">
                        <CalendarIcon size={28} className="mx-auto text-stone-300" />
                        <p className="text-xs">Tidak ada agenda yang dijadwalkan pada tanggal ini.</p>
                      </div>
                    )}
                  </div>
                )}

                {inspectorTab === 'all' && selectedDateTotalActivities === 0 && (
                  <div className="py-12 text-center text-stone-400 space-y-2">
                    <CalendarIcon size={32} className="mx-auto text-stone-300" />
                    <p className="text-xs">Tidak ada aktivitas, absen, cuti, transaksi, atau agenda pada tanggal ini.</p>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-stone-100 print:hidden">
              <button
                onClick={() => handleOpenAddModal(selectedDateFilter || todayStr)}
                className="w-full py-2 bg-stone-100 hover:bg-amber-100 hover:text-amber-900 border border-stone-200 text-stone-700 rounded-xl text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Plus size={14} />
                <span>Tambah Agenda di {selectedDateFilter ? formatDateIndonesian(selectedDateFilter) : 'Hari Ini'}</span>
              </button>
            </div>

          </div>

        </div>

      {/* MODAL PENGATURAN SUARA & MUSIK PENGINGAT */}
      {showSoundSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/70 backdrop-blur-xs animate-in fade-in duration-150 print:hidden">
          <div className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col font-sans">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-amber-600 to-amber-700 text-white">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-white/20 rounded-xl text-white">
                  <Bell size={18} className="animate-bounce" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold font-display">
                    Pengaturan Notifikasi &amp; Musik Agenda
                  </h3>
                  <p className="text-xs text-amber-100">
                    Kustomisasi nada, melodi, dan volume pengingat
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setShowSoundSettingsModal(false);
                  agendaSound.stopAlert();
                }}
                className="p-1.5 rounded-xl hover:bg-white/20 text-white transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 text-sm">
              {/* Toggle Switch */}
              <div className="flex items-center justify-between p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80">
                <div className="space-y-0.5">
                  <p className="font-bold text-stone-900 flex items-center gap-1.5">
                    {soundEnabled ? <Volume2 size={16} className="text-amber-600" /> : <VolumeX size={16} className="text-stone-400" />}
                    Aktifkan Musik Pengingat
                  </p>
                  <p className="text-xs text-stone-500">
                    Mainkan melodi saat agenda tiba waktunya atau dimulai
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !soundEnabled;
                    setSoundEnabled(next);
                    agendaSound.setEnabled(next);
                  }}
                  className={`w-12 h-6 flex items-center rounded-full p-1 transition-colors cursor-pointer ${
                    soundEnabled ? 'bg-amber-600 justify-end' : 'bg-stone-300 justify-start'
                  }`}
                >
                  <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
                </button>
              </div>

              {/* Melody Selection */}
              <div className="space-y-2">
                <label className="font-bold text-stone-800 text-xs uppercase tracking-wider block">
                  Pilihan Melodi / Musik
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'melodi_lembut', label: 'Melodi Lembut', desc: 'Harmonik lembut & tenang' },
                    { id: 'lonceng_agenda', label: 'Lonceng Kristal', desc: 'Dual bell bergema hangat' },
                    { id: 'alarm_ringkas', label: 'Alarm Dinamis', desc: 'Alert tegas & berirama' },
                    { id: 'marimba', label: 'Marimba Arpeggio', desc: 'Petikan kayu alami' }
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setSoundMelody(m.id as SoundMelodyType);
                        agendaSound.setMelody(m.id as SoundMelodyType);
                        agendaSound.playMelody(m.id as SoundMelodyType);
                      }}
                      className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                        soundMelody === m.id
                          ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-400/40'
                          : 'bg-white border-stone-200 hover:border-amber-300 hover:bg-stone-50'
                      }`}
                    >
                      <p className={`font-bold text-xs ${soundMelody === m.id ? 'text-amber-900' : 'text-stone-800'}`}>
                        {m.label}
                      </p>
                      <p className="text-[10px] text-stone-500 mt-0.5">{m.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Volume Slider */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-stone-700">Tingkat Volume:</span>
                  <span className="font-mono font-bold text-amber-700">{Math.round(soundVolume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="0.1"
                  max="1.0"
                  step="0.05"
                  value={soundVolume}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setSoundVolume(v);
                    agendaSound.setVolume(v);
                  }}
                  className="w-full accent-amber-600 cursor-pointer"
                />
              </div>

              {/* Browser Desktop Notification Request */}
              <div className="p-3 bg-stone-50 rounded-xl border border-stone-200 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-stone-800">Notifikasi Pop-up Desktop</span>
                  <button
                    type="button"
                    onClick={async () => {
                      const perm = await requestAgendaNotificationPermission();
                      if (perm === 'granted') {
                        alert('Izin notifikasi desktop berhasil diaktifkan!');
                      } else {
                        alert('Izin notifikasi belum diizinkan oleh peramban browser.');
                      }
                    }}
                    className="text-[11px] font-bold text-amber-700 hover:underline cursor-pointer"
                  >
                    Izinkan Browser &rarr;
                  </button>
                </div>
                <p className="text-[11px] text-stone-500 leading-relaxed">
                  Memberikan notifikasi visual di layar komputer Anda meskipun tab aplikasi sedang diminimalkan.
                </p>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 bg-stone-50 border-t border-stone-200 flex items-center justify-between">
              <button
                type="button"
                onClick={() => agendaSound.playMelody(soundMelody)}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-stone-100 border border-stone-300 text-stone-700 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shadow-xs"
              >
                <Play size={13} className="text-amber-600 fill-amber-600" />
                <span>Uji Suara Sekarang</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSoundSettingsModal(false);
                  agendaSound.stopAlert();
                }}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs transition cursor-pointer shadow-xs"
              >
                Simpan &amp; Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL FORM TAMBAH / EDIT AGENDA */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-xs animate-in fade-in duration-150 print:hidden">
          <div className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col font-sans">
            
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-stone-900 text-white border-b border-stone-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-500 rounded-xl text-stone-950">
                  <CalendarDays size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-black tracking-tight text-white">
                    {editingItem ? 'Edit Agenda Kegiatan' : 'Tambah Agenda Pekerjaan Baru'}
                  </h3>
                  <p className="text-[10px] text-stone-300 font-mono">
                    Pengingat otomatis pada dashboard &amp; banner
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-full hover:bg-stone-800 text-stone-400 hover:text-white transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Form Body */}
            <form onSubmit={handleSaveItem} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              
              {/* Judul Kegiatan */}
              <div>
                <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                  Judul Pekerjaan / Kegiatan <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="Judul kegiatan atau pekerjaan..."
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-sans font-medium"
                />
              </div>

              {/* Rincian / Catatan */}
              <div>
                <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                  Rincian / Catatan Tambahan (Opsional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Catatan dokumen pendukung, nomor rekening, atau instruksi..."
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full px-3.5 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-sans"
                />
              </div>

              {/* Grid 2 Cols: Kategori & Prioritas */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                    Kategori <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as AgendaCategory)}
                    className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-sans"
                  >
                    <option value="Keuangan">Keuangan</option>
                    <option value="Pajak">Pajak</option>
                    <option value="Penggajian">Penggajian</option>
                    <option value="SPPD & Lapangan">SPPD &amp; Lapangan</option>
                    <option value="Vendor & Tagihan">Vendor &amp; Tagihan</option>
                    <option value="Operasional">Operasional</option>
                    <option value="Administrasi">Administrasi</option>
                    <option value="Lainnya">Lainnya</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                    Tingkat Prioritas <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formPriority}
                    onChange={(e) => setFormPriority(e.target.value as AgendaPriority)}
                    className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-sans"
                  >
                    <option value="tinggi">Tinggi (Penting &amp; Mendesak)</option>
                    <option value="sedang">Sedang (Standar)</option>
                    <option value="normal">Normal (Rutin)</option>
                  </select>
                </div>
              </div>

              {/* Grid 2 Cols: Tanggal Jatuh Tempo & Jam */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                    Tanggal Jatuh Tempo <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                    Jam Pengingat (Opsional)
                  </label>
                  <input
                    type="time"
                    value={formDueTime}
                    onChange={(e) => setFormDueTime(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-mono"
                  />
                </div>
              </div>

              {/* Grid 2 Cols: Pengulangan & PIC */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                    Pengulangan Rutin
                  </label>
                  <select
                    value={formRecurrence}
                    onChange={(e) => setFormRecurrence(e.target.value as AgendaRecurrence)}
                    className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-sans"
                  >
                    <option value="none">Sekali Saja</option>
                    <option value="daily">Harian</option>
                    <option value="weekly">Mingguan</option>
                    <option value="monthly">Bulanan</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-1.5">
                    Penanggung Jawab (PIC)
                  </label>
                  <input
                    type="text"
                    placeholder="Nama staf PIC"
                    value={formAssignedTo}
                    onChange={(e) => setFormAssignedTo(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-sans"
                  />
                </div>
              </div>

              {/* Hubungkan ke Transaksi / Invoice & Sinkronisasi Catatan */}
              <div className="space-y-3 pt-3 border-t border-stone-200">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-bold text-stone-900 uppercase tracking-wider">
                      Hubungkan Transaksi / Invoice ke Agenda
                    </label>
                    <p className="text-[11px] text-stone-500 font-sans">
                      Pilih invoice pemotongan PPh atau voucher pengeluaran terkait
                    </p>
                  </div>

                  {/* Filter Mode Toggle */}
                  <div className="flex items-center gap-1 bg-stone-100 p-0.5 rounded-xl border border-stone-200 text-xs self-start sm:self-auto">
                    <button
                      type="button"
                      onClick={() => setVoucherFilterMode('invoice_only')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition flex items-center gap-1.5 cursor-pointer text-[11px] ${
                        voucherFilterMode === 'invoice_only'
                          ? 'bg-amber-500 text-stone-950 shadow-3xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <Receipt size={12} />
                      <span>Tagihan / Invoice ({invoiceSubmissions.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoucherFilterMode('all')}
                      className={`px-2.5 py-1 rounded-lg font-bold transition flex items-center gap-1.5 cursor-pointer text-[11px] ${
                        voucherFilterMode === 'all'
                          ? 'bg-white text-stone-900 shadow-3xs border border-stone-200'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <FileText size={12} />
                      <span>Semua Voucher ({submissions.length})</span>
                    </button>
                  </div>
                </div>

                {/* Selected Vouchers Badges & Sync Note Button */}
                {formLinkedVoucherCodes.length > 0 && (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-950 flex items-center gap-1">
                        <CheckSquare size={13} className="text-amber-700" />
                        {formLinkedVoucherCodes.length} Transaksi Terhubung:
                      </span>
                      <button
                        type="button"
                        onClick={handleAppendSelectedVouchersToNote}
                        className="px-2.5 py-1 text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-stone-950 rounded-lg transition cursor-pointer flex items-center gap-1 shadow-3xs active:scale-95"
                        title="Salin rincian nomor voucher, invoice, dan catatan transaksi ke deskripsi agenda"
                      >
                        <Copy size={11} />
                        <span>📋 Salin ke Note Agenda</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {formLinkedVoucherCodes.map(kode => {
                        const sMatch = submissions.find(s => s.kode === kode || s.id === kode);
                        return (
                          <span
                            key={kode}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-amber-300 text-stone-900 text-xs font-mono font-bold shadow-3xs"
                          >
                            <span>{kode}</span>
                            {sMatch?.dibayarkanKepada && (
                              <span className="text-[10px] text-stone-500 font-sans font-normal truncate max-w-[120px]">
                                {sMatch.dibayarkanKepada}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleToggleLinkVoucher(kode)}
                              className="text-stone-400 hover:text-rose-600 transition p-0.5"
                            >
                              <X size={12} />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Search input for transactions */}
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-2.5 text-stone-400" />
                  <input
                    type="text"
                    placeholder="Cari nomor voucher, nama penerima, nomor invoice, atau isi note..."
                    value={voucherSearchQuery}
                    onChange={(e) => setVoucherSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-xs bg-stone-50 border border-stone-250 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 font-sans"
                  />
                  {voucherSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setVoucherSearchQuery('')}
                      className="absolute right-2.5 top-2 text-stone-400 hover:text-stone-600 p-1"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                {/* List of transactions to pick from */}
                <div className="border border-stone-200 rounded-xl max-h-44 overflow-y-auto divide-y divide-stone-100 bg-white shadow-inner">
                  {filteredModalSubmissions.length === 0 ? (
                    <div className="p-4 text-center text-xs text-stone-400">
                      Tidak ada transaksi {voucherFilterMode === 'invoice_only' ? 'tagihan/invoice' : ''} yang cocok.
                    </div>
                  ) : (
                    filteredModalSubmissions.map(sub => {
                      const isSelected = formLinkedVoucherCodes.includes(sub.kode) || formLinkedVoucherCodes.includes(sub.id);
                      const isInv = isInvoiceSubmission(sub);
                      let totalVal = 0;
                      if (typeof sub.invoiceAmount === 'number' && sub.invoiceAmount > 0) {
                        totalVal = sub.invoiceAmount;
                      } else if (sub.items && sub.items.length > 0) {
                        totalVal = sub.items.reduce((s, it) => s + (Number(it.total) || 0), 0);
                      }

                      return (
                        <div
                          key={sub.id}
                          onClick={() => handleToggleLinkVoucher(sub.kode || sub.id)}
                          className={`p-2.5 flex items-start justify-between gap-2.5 cursor-pointer transition text-xs ${
                            isSelected ? 'bg-amber-50/80 text-stone-950 font-medium' : 'hover:bg-stone-50 text-stone-700'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {}}
                              className="mt-0.5 rounded text-amber-500 focus:ring-amber-400 pointer-events-none"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono font-bold text-stone-900">{sub.kode}</span>
                                {isInv && (
                                  <span className="text-[9px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.2 rounded border border-amber-200">
                                    Invoice/Tagihan
                                  </span>
                                )}
                                {sub.invoiceNumber && (
                                  <span className="text-[10px] font-mono text-stone-500">
                                    Inv #{sub.invoiceNumber}
                                  </span>
                                )}
                              </div>
                              <div className="text-stone-800 font-semibold truncate mt-0.5">
                                {sub.dibayarkanKepada} &bull; <span className="text-stone-500 font-normal">{sub.jenisPengajuan}</span>
                              </div>
                              {sub.notes && (
                                <div className="text-[10.5px] text-stone-500 italic mt-0.5 truncate flex items-center gap-1">
                                  <StickyNote size={10} className="text-amber-600 shrink-0" />
                                  <span>"{sub.notes}"</span>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono font-bold text-stone-900">
                              Rp {formatRupiah(totalVal)}
                            </div>
                            <div className="text-[10px] font-mono text-stone-400">
                              {formatDateIndonesian(sub.tanggal)}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-stone-100">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-stone-600 hover:bg-stone-100 rounded-xl transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-black bg-amber-500 hover:bg-amber-600 text-stone-950 rounded-xl transition cursor-pointer shadow-xs active:scale-95"
                >
                  {editingItem ? 'Simpan Perubahan' : 'Tambahkan ke Agenda'}
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* Modal Detail Catatan Transaksi (Note Viewer Modal) */}
      {selectedSubmissionNoteView && (
        <div className="fixed inset-0 z-50 bg-stone-950/60 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-stone-250 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-stone-200">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-amber-100 text-amber-900 rounded-xl">
                  <StickyNote size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-stone-900">
                    Catatan Transaksi {selectedSubmissionNoteView.kode}
                  </h3>
                  <p className="text-[11px] text-stone-500 font-mono">
                    {formatDateIndonesian(selectedSubmissionNoteView.tanggal)} &bull; {selectedSubmissionNoteView.jenisPengajuan}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSubmissionNoteView(null)}
                className="p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-xl transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="py-4 space-y-3">
              <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-stone-500">Penerima / Vendor:</span>
                  <span className="font-bold text-stone-900">{selectedSubmissionNoteView.dibayarkanKepada}</span>
                </div>
                {selectedSubmissionNoteView.invoiceNumber && (
                  <div className="flex justify-between">
                    <span className="text-stone-500">Nomor Tagihan/Inv:</span>
                    <span className="font-mono font-bold text-amber-900">#{selectedSubmissionNoteView.invoiceNumber}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-stone-500">Nominal:</span>
                  <span className="font-mono font-bold text-stone-900">
                    Rp {formatRupiah(
                      selectedSubmissionNoteView.invoiceAmount ||
                      selectedSubmissionNoteView.items?.reduce((s, it) => s + (Number(it.total) || 0), 0) || 0
                    )}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wider mb-1.5">
                  Isi Catatan Transaksi:
                </label>
                <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl text-xs font-sans text-stone-900 leading-relaxed whitespace-pre-wrap">
                  {selectedSubmissionNoteView.notes || '(Tidak ada catatan)'}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-stone-200">
              {onOpenSubmissionForPrint ? (
                <button
                  type="button"
                  onClick={() => {
                    const sub = selectedSubmissionNoteView;
                    setSelectedSubmissionNoteView(null);
                    onOpenSubmissionForPrint(sub);
                  }}
                  className="px-3.5 py-2 text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-3xs"
                >
                  <FileText size={13} className="text-amber-700" />
                  <span>Buka Voucher</span>
                </button>
              ) : <div />}

              <button
                type="button"
                onClick={() => setSelectedSubmissionNoteView(null)}
                className="px-4 py-2 text-xs font-bold bg-stone-900 hover:bg-stone-800 text-white rounded-xl transition cursor-pointer shadow-3xs"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      <CoretaxVoucherViewerModal
        isOpen={Boolean(coretaxViewerState)}
        onClose={() => setCoretaxViewerState(null)}
        title={coretaxViewerState?.title}
        submissions={coretaxViewerState?.submissions || []}
        npwpRecords={npwpRecords}
        userProfile={userProfile}
        focusedSubmissionId={coretaxViewerState?.focusedId}
        onOpenFullPrint={onOpenSubmissionForPrint}
        onSaveNpwpRecords={onSaveNpwpRecords}
      />

    </div>
  );
}
