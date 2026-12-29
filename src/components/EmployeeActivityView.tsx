import React, { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Search,
  Users,
  X,
  CheckCircle2,
  AlertCircle,
  Clock,
  Trash2,
  Database,
  Eye,
} from "lucide-react";
import { AttendanceRecord, EmployeeLeaveLetter, Worker } from "../types";
import {
  DEFAULT_ANNUAL_LEAVE_QUOTA,
  computeAnnualLeaveSummary,
  getJakartaTodayIso,
} from "../utils/leaveAttendanceSync";
import {
  getHolidayDetails,
  getHolidaysForMonth,
  getHolidaysForYear,
  getHolidaySyncStatus,
  getHolidayYearSourceInfo,
  subscribeHolidayUpdates,
  syncFutureHolidaysFromServer,
} from "../utils/holidayUtils";

export type EditableCellStatus =
  | "Hadir"
  | "Sakit"
  | "Izin"
  | "Cuti"
  | "Alpa"
  | "Alfa"
  | "Absen"
  | "Meeting"
  | "CLEAR";

interface EmployeeActivityViewProps {
  workers: Worker[];
  attendanceRecords: AttendanceRecord[];
  isSyncingCloud?: boolean;
  lastSyncedAt?: string | null;
  onManualSyncCloud: () => void;
  onUpdateCellStatus: (
    workerId: string,
    dateYmd: string,
    status: EditableCellStatus,
    reason?: string
  ) => void;
}

const MONTH_NAMES = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

type DayCode = "H" | "S" | "I" | "C" | "A" | "M" | "LN" | "CB" | "OFF" | "FUTURE" | "EMPTY";

interface CellClassification {
  code: DayCode;
  label: string;
  reason?: string;
  holidayName?: string | null;
}

const formatDdMmYyyy = (ymd: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
};

const formatLastSyncDisplay = (iso?: string | null): string => {
  if (!iso) return "Cache Lokal";
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return "Cache Lokal";
  try {
    return `Sinkron ${dt.toLocaleDateString("id-ID", {
      day: "2-digit",
      month: "short",
    })} ${dt.toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
    })}`;
  } catch {
    return "Cache Lokal";
  }
};

const loadCachedLeaveLetters = (): EmployeeLeaveLetter[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem("nmsa_leave_letters_v1");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const classifyWorkerDay = (
  rec: AttendanceRecord | undefined,
  ymd: string,
  todayIso: string,
  deactivatedDate?: string | null
): CellClassification => {
  const hInfo = getHolidayDetails(ymd);
  const holidayName = hInfo.holidayName;

  const isPresent = rec?.attendance?.[ymd] === true;
  const customRaw = String(rec?.customStatus?.[ymd] || "").trim();
  const customLower = customRaw.toLowerCase();
  const reason = String(rec?.reasons?.[ymd] || "").trim();

  if (isPresent) {
    if (customLower === "meeting" || customLower.includes("dinas")) {
      return { code: "M", label: "Meeting / Dinas", reason, holidayName };
    }
    return { code: "H", label: "Hadir", reason, holidayName };
  }

  if (customLower) {
    if (customLower.includes("sakit")) return { code: "S", label: "Sakit", reason, holidayName };
    if (customLower.includes("izin") || customLower.includes("ijin"))
      return { code: "I", label: "Izin", reason, holidayName };
    if (customLower === "cuti" || customLower.includes("cuti"))
      return { code: "C", label: "Cuti", reason, holidayName };
    if (customLower.includes("meeting") || customLower.includes("dinas"))
      return { code: "M", label: "Meeting / Dinas", reason, holidayName };
    if (
      customLower === "alfa" ||
      customLower === "alpa" ||
      customLower === "alpha" ||
      customLower === "mangkir"
    ) {
      return { code: "A", label: "Alfa / Alpa", reason, holidayName };
    }
    if (
      customLower === "-" ||
      customLower === "–" ||
      customLower === "—" ||
      customLower === "n/a" ||
      customLower === "absen"
    ) {
      return { code: "EMPTY", label: "Tanda - (Tidak Potong Cuti)", reason, holidayName };
    }
  }

  if (hInfo.isNationalHoliday) {
    return {
      code: "LN",
      label: hInfo.reason || `Libur Nasional: ${holidayName}`,
      holidayName,
    };
  }

  if (hInfo.isCutiBersama) {
    return {
      code: "CB",
      label: hInfo.reason || holidayName || "Cuti Bersama",
      holidayName,
    };
  }

  if (hInfo.isWeekend) {
    return {
      code: "OFF",
      label: hInfo.reason || "Akhir Pekan",
      holidayName,
    };
  }

  if (deactivatedDate && ymd >= deactivatedDate) {
    return { code: "OFF", label: "Non-aktif", holidayName };
  }

  if (ymd > todayIso) {
    return { code: "FUTURE", label: "Mendatang", holidayName };
  }

  return { code: "EMPTY", label: "Belum Diisi", holidayName };
};

const getCodeStyles = (code: DayCode): string => {
  switch (code) {
    case "H":
      return "bg-emerald-500 text-white hover:bg-emerald-600";
    case "S":
      return "bg-amber-400 text-slate-900 hover:bg-amber-500";
    case "I":
      return "bg-sky-500 text-white hover:bg-sky-600";
    case "C":
      return "bg-purple-500 text-white hover:bg-purple-600";
    case "A":
      return "bg-rose-500 text-white hover:bg-rose-600";
    case "M":
      return "bg-slate-800 text-white hover:bg-slate-900";
    case "LN":
      return "bg-rose-100 text-rose-700 border border-rose-300 hover:bg-rose-200";
    case "CB":
      return "bg-orange-100 text-orange-800 border border-orange-300 hover:bg-orange-200";
    case "OFF":
      return "bg-red-50/70 text-red-400";
    case "FUTURE":
      return "bg-white text-slate-200 border border-dashed border-slate-100 hover:border-slate-300";
    default:
      return "bg-white text-slate-300 border border-dashed border-slate-200 hover:border-slate-400 hover:text-slate-600";
  }
};

const getDaysInMonth = (year: number, monthIndex0: number): string[] => {
  const total = new Date(year, monthIndex0 + 1, 0).getDate();
  const out: string[] = [];
  for (let d = 1; d <= total; d++) {
    out.push(
      `${year}-${String(monthIndex0 + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    );
  }
  return out;
};

interface WorkerPeriodCounts {
  hadir: number;
  sakit: number;
  izin: number;
  cuti: number;
  alpha: number;
  meeting: number;
  empty: number;
  tracked: number;
  pct: number;
}

const emptyCounts = (): WorkerPeriodCounts => ({
  hadir: 0,
  sakit: 0,
  izin: 0,
  cuti: 0,
  alpha: 0,
  meeting: 0,
  empty: 0,
  tracked: 0,
  pct: 0,
});

const finalizeCounts = (c: WorkerPeriodCounts): WorkerPeriodCounts => {
  const activeCount = c.hadir + c.meeting;
  const tracked = activeCount + c.sakit + c.izin + c.cuti + c.alpha;
  const pct = tracked > 0 ? Math.round((activeCount / tracked) * 100) : 0;
  return { ...c, tracked, pct };
};

export const EmployeeActivityView: React.FC<EmployeeActivityViewProps> = ({
  workers,
  attendanceRecords,
  isSyncingCloud = false,
  lastSyncedAt,
  onManualSyncCloud,
  onUpdateCellStatus,
}) => {
  const todayIso = useMemo(() => getJakartaTodayIso(), []);
  const todayYear = Number(todayIso.slice(0, 4)) || new Date().getFullYear();
  const todayMonth0 = Math.max(0, (Number(todayIso.slice(5, 7)) || 1) - 1);

  const [viewMode, setViewMode] = useState<"month" | "year">("month");
  const [selectedYear, setSelectedYear] = useState<number>(todayYear);
  const [selectedMonth0, setSelectedMonth0] = useState<number>(todayMonth0);
  const [searchQuery, setSearchQuery] = useState("");
  const [editingCell, setEditingCell] = useState<{
    worker: Worker;
    dateYmd: string;
    current: CellClassification;
    reasonDraft: string;
  } | null>(null);
  const [detailWorker, setDetailWorker] = useState<Worker | null>(null);
  const [holidayVersion, setHolidayVersion] = useState(0);
  const [isRefreshingHolidays, setIsRefreshingHolidays] = useState(false);
  const [holidaySyncNotice, setHolidaySyncNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeHolidayUpdates(() => {
      setHolidayVersion((v) => v + 1);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    syncFutureHolidaysFromServer({ targetYear: selectedYear })
      .then(() => {
        if (active) setHolidayVersion((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedYear]);

  const handleManualHolidayRefresh = async () => {
    setIsRefreshingHolidays(true);
    setHolidaySyncNotice(null);
    try {
      const status = await syncFutureHolidaysFromServer({
        force: true,
        targetYear: selectedYear,
      });
      setHolidayVersion((v) => v + 1);
      setHolidaySyncNotice(status.message || "Pemeriksaan kalender libur selesai.");
    } finally {
      setIsRefreshingHolidays(false);
    }
  };

  const leaveLetters = useMemo(() => loadCachedLeaveLetters(), [attendanceRecords, viewMode, selectedYear]);

  // Index records quickly by workerId (O(1) lookup)
  const recordByWorkerId = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    (attendanceRecords || []).forEach((r) => {
      if (r?.workerId) map.set(String(r.workerId).trim(), r);
    });
    return map;
  }, [attendanceRecords]);

  // Filter active HO employees cleanly
  const hoWorkers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (workers || [])
      .filter((w) => w && w.name && w.isActive !== false && w.workerCategory !== "lapangan")
      .filter((w) => {
        if (!q) return true;
        return (
          String(w.name || "").toLowerCase().includes(q) ||
          String(w.role || "").toLowerCase().includes(q) ||
          String(w.division || "").toLowerCase().includes(q) ||
          String(w.id || "").toLowerCase().includes(q)
        );
      })
      .slice()
      .sort((a, b) => String(a.id || "").localeCompare(String(b.id || ""), undefined, { numeric: true }));
  }, [workers, searchQuery]);

  // Company-tracked active dates per year (for meaningful "Belum Diisi" counting — excludes weekends, Libur Nasional & Cuti Bersama)
  const companyActiveDatesInYear = useMemo(() => {
    const set = new Set<string>();
    const prefix = `${selectedYear}-`;
    (attendanceRecords || []).forEach((r) => {
      Object.entries(r?.attendance || {}).forEach(([d, v]) => {
        if (v === true && d.startsWith(prefix) && d <= todayIso && !getHolidayDetails(d).isRedDate) {
          set.add(d);
        }
      });
      Object.entries(r?.customStatus || {}).forEach(([d, v]) => {
        if (v && d.startsWith(prefix) && d <= todayIso && !getHolidayDetails(d).isRedDate) {
          set.add(d);
        }
      });
    });
    return set;
  }, [attendanceRecords, selectedYear, todayIso, holidayVersion]);

  const monthHolidays = useMemo(
    () => getHolidaysForMonth(selectedYear, selectedMonth0),
    [selectedYear, selectedMonth0, holidayVersion]
  );

  const yearHolidays = useMemo(
    () => getHolidaysForYear(selectedYear),
    [selectedYear, holidayVersion]
  );

  const holidayYearInfo = useMemo(
    () => getHolidayYearSourceInfo(selectedYear),
    [selectedYear, holidayVersion]
  );

  const holidaySyncStatus = useMemo(
    () => getHolidaySyncStatus(),
    [holidayVersion]
  );

  const monthDates = useMemo(
    () => getDaysInMonth(selectedYear, selectedMonth0),
    [selectedYear, selectedMonth0]
  );

  // Available years selector (otomatis tampilkan hingga 3 tahun ke depan)
  const yearOptions = useMemo(() => {
    const years = new Set<number>([
      todayYear - 1,
      todayYear,
      todayYear + 1,
      todayYear + 2,
      todayYear + 3,
    ]);
    (attendanceRecords || []).forEach((r) => {
      Object.keys(r?.attendance || {}).forEach((d) => {
        const y = Number(d.slice(0, 4));
        if (y >= 2020 && y <= 2045) years.add(y);
      });
      Object.keys(r?.customStatus || {}).forEach((d) => {
        const y = Number(d.slice(0, 4));
        if (y >= 2020 && y <= 2045) years.add(y);
      });
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [attendanceRecords, todayYear]);

  // Monthly rows computation (purely in-memory from cached attendanceRecords — 0 Firestore reads)
  const monthlyRows = useMemo(() => {
    return hoWorkers.map((worker) => {
      const rec = recordByWorkerId.get(String(worker.id).trim());
      const counts = emptyCounts();
      const cells = monthDates.map((ymd) => {
        const cls = classifyWorkerDay(rec, ymd, todayIso, worker.deactivatedDate);
        if (cls.code === "H") counts.hadir++;
        else if (cls.code === "S") counts.sakit++;
        else if (cls.code === "I") counts.izin++;
        else if (cls.code === "C") counts.cuti++;
        else if (cls.code === "A") counts.alpha++;
        else if (cls.code === "M") counts.meeting++;
        else if (cls.code === "EMPTY" && companyActiveDatesInYear.has(ymd)) counts.empty++;
        return { ymd, cls };
      });
      return { worker, cells, counts: finalizeCounts(counts) };
    });
  }, [hoWorkers, recordByWorkerId, monthDates, todayIso, companyActiveDatesInYear, holidayVersion]);

  // Yearly rows computation (Jan–Des matrix + annual leave balance)
  const yearlyRows = useMemo(() => {
    const yearStr = String(selectedYear);
    return hoWorkers.map((worker) => {
      const rec = recordByWorkerId.get(String(worker.id).trim());
      const total = emptyCounts();
      const datesByStatus: Record<"A" | "C" | "I" | "S" | "EMPTY", string[]> = {
        A: [],
        C: [],
        I: [],
        S: [],
        EMPTY: [],
      };

      const months = Array.from({ length: 12 }, (_, mIdx) => {
        const mDates = getDaysInMonth(selectedYear, mIdx);
        const mc = emptyCounts();
        mDates.forEach((ymd) => {
          const cls = classifyWorkerDay(rec, ymd, todayIso, worker.deactivatedDate);
          if (cls.code === "H") {
            mc.hadir++;
            total.hadir++;
          } else if (cls.code === "S") {
            mc.sakit++;
            total.sakit++;
            datesByStatus.S.push(ymd);
          } else if (cls.code === "I") {
            mc.izin++;
            total.izin++;
            datesByStatus.I.push(ymd);
          } else if (cls.code === "C") {
            mc.cuti++;
            total.cuti++;
            datesByStatus.C.push(ymd);
          } else if (cls.code === "A") {
            mc.alpha++;
            total.alpha++;
            datesByStatus.A.push(ymd);
          } else if (cls.code === "M") {
            mc.meeting++;
            total.meeting++;
          } else if (cls.code === "EMPTY" && companyActiveDatesInYear.has(ymd)) {
            mc.empty++;
            total.empty++;
            datesByStatus.EMPTY.push(ymd);
          }
        });
        return finalizeCounts(mc);
      });

      const leaveSummary = computeAnnualLeaveSummary({
        worker,
        workerName: worker.name,
        year: yearStr,
        quota: DEFAULT_ANNUAL_LEAVE_QUOTA,
        requestDays: 0,
        leaveLetters,
        attendanceRecords,
        todayIso,
      });

      return {
        worker,
        months,
        total: finalizeCounts(total),
        leaveSummary,
        datesByStatus,
      };
    });
  }, [hoWorkers, recordByWorkerId, selectedYear, todayIso, companyActiveDatesInYear, leaveLetters, attendanceRecords, holidayVersion]);

  // Global KPI summary for active view
  const kpi = useMemo(() => {
    const source = viewMode === "month" ? monthlyRows.map((r) => r.counts) : yearlyRows.map((r) => r.total);
    let totalAlpha = 0;
    let totalEmpty = 0;
    let trackedSum = 0;
    let pctWeightedSum = 0;
    source.forEach((c) => {
      totalAlpha += c.alpha;
      totalEmpty += c.empty;
      if (c.tracked > 0) {
        trackedSum += c.tracked;
        pctWeightedSum += c.pct * c.tracked;
      }
    });
    return {
      totalWorkers: hoWorkers.length,
      avgPct: trackedSum > 0 ? Math.round(pctWeightedSum / trackedSum) : 0,
      totalAlpha,
      totalEmpty,
    };
  }, [viewMode, monthlyRows, yearlyRows, hoWorkers.length]);

  const handleStepMonth = (delta: number) => {
    const dt = new Date(selectedYear, selectedMonth0 + delta, 1);
    setSelectedYear(dt.getFullYear());
    setSelectedMonth0(dt.getMonth());
  };

  const handleExportCsv = () => {
    const esc = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows: string[] = [];
    if (viewMode === "month") {
      const header = [
        "ID",
        "Nama Karyawan",
        "Jabatan",
        ...monthDates.map((d) => Number(d.slice(8, 10))),
        "Hadir",
        "Meeting",
        "Sakit",
        "Izin",
        "Cuti",
        "Alpha/Absen",
        "Belum Diisi",
        "Keaktifan (%)",
      ];
      rows.push(header.map(esc).join(","));
      monthlyRows.forEach(({ worker, cells, counts }) => {
        const line = [
          worker.id,
          worker.name,
          worker.role || "",
          ...cells.map(({ cls }) => {
            if (cls.code === "OFF") return "L";
            if (cls.code === "FUTURE") return "";
            if (cls.code === "EMPTY") return "-";
            return cls.code;
          }),
          counts.hadir,
          counts.meeting,
          counts.sakit,
          counts.izin,
          counts.cuti,
          counts.alpha,
          counts.empty,
          `${counts.pct}%`,
        ];
        rows.push(line.map(esc).join(","));
      });
    } else {
      const header = [
        "ID",
        "Nama Karyawan",
        "Jabatan",
        ...MONTH_SHORT.map((m) => `${m} (H/T)`),
        "Total Hadir",
        "Meeting",
        "Sakit",
        "Izin",
        "Cuti",
        "Alpha/Absen",
        "Belum Diisi",
        "Sisa Cuti",
        "Keaktifan (%)",
      ];
      rows.push(header.map(esc).join(","));
      yearlyRows.forEach(({ worker, months, total, leaveSummary }) => {
        const line = [
          worker.id,
          worker.name,
          worker.role || "",
          ...months.map((m) => (m.tracked > 0 ? `${m.hadir + m.meeting}/${m.tracked}` : "-")),
          total.hadir,
          total.meeting,
          total.sakit,
          total.izin,
          total.cuti,
          total.alpha,
          total.empty,
          leaveSummary.rawRemaining,
          `${total.pct}%`,
        ];
        rows.push(line.map(esc).join(","));
      });
    }

    const csv = "\uFEFF" + rows.join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download =
      viewMode === "month"
        ? `Keaktifan_Karyawan_${MONTH_NAMES[selectedMonth0]}_${selectedYear}.csv`
        : `Keaktifan_Karyawan_Tahunan_${selectedYear}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const activeDetailRow = useMemo(() => {
    if (!detailWorker) return null;
    return yearlyRows.find((r) => r.worker.id === detailWorker.id) || null;
  }, [detailWorker, yearlyRows]);

  const pctBadgeClass = (pct: number, tracked: number) => {
    if (tracked === 0) return "bg-slate-100 text-slate-400";
    if (pct >= 90) return "bg-emerald-50 text-emerald-700 border border-emerald-200";
    if (pct >= 75) return "bg-amber-50 text-amber-800 border border-amber-200";
    return "bg-rose-50 text-rose-700 border border-rose-200";
  };

  return (
    <div className="space-y-5" id="keaktifan_tab_view">
      {/* Header Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 font-display flex items-center gap-2">
              <Users className="w-5 h-5 text-emerald-600" />
              Keaktifan &amp; Rekap Absensi Karyawan
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Menampilkan rekap 1 bulan &amp; 1 tahun langsung dari cache lokal aplikasi (hemat kuota Firestore).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-medium text-slate-600">
              <Database className="w-3.5 h-3.5 text-emerald-600" />
              {formatLastSyncDisplay(lastSyncedAt)}
            </span>

            <button
              type="button"
              onClick={onManualSyncCloud}
              disabled={isSyncingCloud}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white text-xs font-semibold transition cursor-pointer shadow-xs"
              title="Tarik pembaruan absensi terbaru dari Firestore"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCloud ? "animate-spin" : ""}`} />
              <span>{isSyncingCloud ? "Menyinkronkan..." : "Sinkron Cloud"}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition cursor-pointer shadow-xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh CSV</span>
            </button>
          </div>
        </div>

        {/* Mode Switch + Date Filters + Search */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode("month")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  viewMode === "month"
                    ? "bg-white text-slate-900 shadow-xs font-bold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                Rekap 1 Bulan
              </button>
              <button
                type="button"
                onClick={() => setViewMode("year")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  viewMode === "year"
                    ? "bg-white text-slate-900 shadow-xs font-bold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5 text-indigo-600" />
                Rekap 1 Tahun
              </button>
            </div>

            {viewMode === "month" ? (
              <div className="inline-flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => handleStepMonth(-1)}
                  className="p-1.5 rounded-lg hover:bg-white text-slate-600 cursor-pointer"
                  title="Bulan sebelumnya"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  value={selectedMonth0}
                  onChange={(e) => setSelectedMonth0(Number(e.target.value))}
                  className="bg-transparent text-xs font-bold text-slate-800 px-1 py-1 focus:outline-none cursor-pointer"
                >
                  {MONTH_NAMES.map((m, idx) => (
                    <option key={m} value={idx}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="bg-transparent text-xs font-bold text-slate-800 px-1 py-1 focus:outline-none cursor-pointer"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleStepMonth(1)}
                  className="p-1.5 rounded-lg hover:bg-white text-slate-600 cursor-pointer"
                  title="Bulan berikutnya"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                <span className="text-[11px] font-semibold text-slate-500">Tahun:</span>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="bg-transparent text-xs font-bold text-slate-900 focus:outline-none cursor-pointer"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama atau jabatan..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-slate-400" />
            Karyawan HO Aktif
          </div>
          <div className="text-xl font-bold text-slate-900 mt-1 font-display">
            {kpi.totalWorkers}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            {viewMode === "month"
              ? `${MONTH_NAMES[selectedMonth0]} ${selectedYear}`
              : `Tahun ${selectedYear}`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Rata-rata Keaktifan
          </div>
          <div className="text-xl font-bold text-emerald-700 mt-1 font-display">
            {kpi.avgPct}%
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Hadir &amp; Meeting dari hari tercatat
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-semibold text-rose-700 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-rose-500" />
            Alpha / Absen Eksplisit
          </div>
          <div className="text-xl font-bold text-rose-700 mt-1 font-display">
            {kpi.totalAlpha} Hari
          </div>
          <div className="text-[10px] text-rose-500/80 mt-0.5">
            Memotong jatah cuti tahunan
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-600 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-500" />
            Belum Diisi
          </div>
          <div className="text-xl font-bold text-slate-800 mt-1 font-display">
            {kpi.totalEmpty} Hari
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Tidak otomatis memotong cuti
          </div>
        </div>
      </div>

      {/* Color Legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1">
          <span className="w-4 h-4 rounded bg-emerald-500 text-white text-[9px] font-bold flex items-center justify-center">H</span>
          Hadir
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-4 h-4 rounded bg-slate-800 text-white text-[9px] font-bold flex items-center justify-center">M</span>
          Meeting
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-4 h-4 rounded bg-amber-400 text-slate-900 text-[9px] font-bold flex items-center justify-center">S</span>
          Sakit
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-4 h-4 rounded bg-sky-500 text-white text-[9px] font-bold flex items-center justify-center">I</span>
          Izin
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-4 h-4 rounded bg-purple-500 text-white text-[9px] font-bold flex items-center justify-center">C</span>
          Cuti
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-4 h-4 rounded bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">A</span>
          Alpha/Absen
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-5 h-4 rounded bg-rose-100 border border-rose-300 text-rose-700 text-[9px] font-bold flex items-center justify-center">LN</span>
          Libur Nasional
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-5 h-4 rounded bg-orange-100 border border-orange-300 text-orange-800 text-[9px] font-bold flex items-center justify-center">CB</span>
          Cuti Bersama
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-4 h-4 rounded bg-white border border-dashed border-slate-300 text-slate-400 text-[9px] font-bold flex items-center justify-center">·</span>
          Belum Diisi
        </span>
        <span className="text-[10px] text-slate-400 ml-auto hidden sm:inline">
          {viewMode === "month"
            ? "Klik kotak tanggal untuk mengubah atau menghapus status absen."
            : "Klik angka bulan atau Rincian untuk melihat tanggal detail."}
        </span>
      </div>

      {/* Peringatan Hari Libur Nasional & Cuti Bersama Bulan Ini */}
      {viewMode === "month" && monthHolidays.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-rose-800 shrink-0">
            <Calendar className="w-4 h-4 text-rose-600" />
            <span>
              Tanggal Merah {MONTH_NAMES[selectedMonth0]} {selectedYear}:
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {monthHolidays.map((h) => (
              <span
                key={h.dateYMD}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                  h.category === "cuti_bersama"
                    ? "bg-orange-50 border-orange-200 text-orange-800"
                    : "bg-white border-rose-300 text-rose-700"
                }`}
              >
                <span className="font-bold">
                  {h.dayName.slice(0, 3)}, {Number(h.dateYMD.slice(8, 10))} {MONTH_SHORT[selectedMonth0]}
                </span>
                <span className="opacity-60">•</span>
                <span>{h.name}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* MODE 1: REKAP 1 BULAN */}
      {viewMode === "month" && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          {monthlyRows.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Tidak ada karyawan yang sesuai pencarian.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="sticky left-0 z-20 bg-slate-50 px-3 py-2.5 font-bold text-slate-700 min-w-[180px] border-r border-slate-200">
                      Karyawan
                    </th>
                    {monthDates.map((ymd) => {
                      const dayNum = Number(ymd.slice(8, 10));
                      const hInfo = getHolidayDetails(ymd);
                      const isToday = ymd === todayIso;
                      return (
                        <th
                          key={ymd}
                          title={hInfo.reason || hInfo.formattedDateIndonesian}
                          className={`px-0.5 py-2 text-center min-w-[29px] ${
                            hInfo.isNationalHoliday
                              ? "bg-rose-600 text-white font-bold"
                              : hInfo.isCutiBersama
                              ? "bg-orange-200 text-orange-900 font-bold"
                              : isToday
                              ? "bg-emerald-100 text-emerald-900 font-bold"
                              : hInfo.isWeekend
                              ? "bg-red-50 text-red-500 font-bold"
                              : "text-slate-600 font-semibold"
                          }`}
                        >
                          <div className="text-[10px] leading-tight">{dayNum}</div>
                          <div className="text-[8px] opacity-80 leading-none mt-0.5">
                            {hInfo.dayName.slice(0, 1)}
                          </div>
                        </th>
                      );
                    })}
                    <th className="px-2 py-2 text-center font-bold text-emerald-700 border-l border-slate-200 min-w-[34px]" title="Hadir + Meeting">
                      H
                    </th>
                    <th className="px-1.5 py-2 text-center font-bold text-amber-700 min-w-[30px]" title="Sakit">
                      S
                    </th>
                    <th className="px-1.5 py-2 text-center font-bold text-sky-700 min-w-[30px]" title="Izin">
                      I
                    </th>
                    <th className="px-1.5 py-2 text-center font-bold text-purple-700 min-w-[30px]" title="Cuti">
                      C
                    </th>
                    <th className="px-1.5 py-2 text-center font-bold text-rose-700 min-w-[30px]" title="Alpha / Absen">
                      A
                    </th>
                    <th className="px-1.5 py-2 text-center font-semibold text-slate-500 min-w-[40px]" title="Hari kerja belum diisi">
                      Ksg
                    </th>
                    <th className="px-2.5 py-2 text-center font-bold text-slate-800 min-w-[56px]">
                      %
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyRows.map(({ worker, cells, counts }) => (
                    <tr key={worker.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 border-r border-slate-100">
                        <div className="font-bold text-slate-900 truncate max-w-[175px]">
                          {worker.name}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[175px]">
                          {worker.id}
                          {worker.role ? ` • ${worker.role}` : ""}
                        </div>
                      </td>

                      {cells.map(({ ymd, cls }) => {
                        const isTrackedEmpty =
                          cls.code === "EMPTY" && companyActiveDatesInYear.has(ymd);
                        const labelText =
                          cls.code === "OFF" || cls.code === "FUTURE"
                            ? ""
                            : cls.code === "LN"
                            ? "L"
                            : cls.code === "CB"
                            ? "CB"
                            : cls.code === "EMPTY"
                            ? isTrackedEmpty
                              ? "·"
                              : ""
                            : cls.code;
                        return (
                          <td key={ymd} className="p-0.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCell({
                                  worker,
                                  dateYmd: ymd,
                                  current: cls,
                                  reasonDraft: cls.reason || "",
                                })
                              }
                              title={`${worker.name} • ${formatDdMmYyyy(ymd)} • ${cls.label}${
                                cls.reason ? ` (${cls.reason})` : ""
                              }`}
                              className={`w-6 h-6 mx-auto rounded-md text-[9px] font-bold flex items-center justify-center transition cursor-pointer ${getCodeStyles(
                                cls.code
                              )}`}
                            >
                              {labelText}
                            </button>
                          </td>
                        );
                      })}

                      <td className="px-2 py-2 text-center font-bold text-emerald-700 border-l border-slate-100">
                        {counts.hadir + counts.meeting}
                      </td>
                      <td className="px-1.5 py-2 text-center font-semibold text-amber-700">
                        {counts.sakit || "-"}
                      </td>
                      <td className="px-1.5 py-2 text-center font-semibold text-sky-700">
                        {counts.izin || "-"}
                      </td>
                      <td className="px-1.5 py-2 text-center font-semibold text-purple-700">
                        {counts.cuti || "-"}
                      </td>
                      <td className="px-1.5 py-2 text-center font-bold text-rose-600">
                        {counts.alpha || "-"}
                      </td>
                      <td className="px-1.5 py-2 text-center text-slate-400">
                        {counts.empty || "-"}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded-md text-[10px] font-bold ${pctBadgeClass(
                            counts.pct,
                            counts.tracked
                          )}`}
                        >
                          {counts.tracked > 0 ? `${counts.pct}%` : "-"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODE 2: REKAP 1 TAHUN */}
      {viewMode === "year" && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            {yearlyRows.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Tidak ada karyawan yang sesuai pencarian.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="sticky left-0 z-20 bg-slate-50 px-3 py-2.5 font-bold text-slate-700 min-w-[180px] border-r border-slate-200">
                        Karyawan
                      </th>
                      {MONTH_SHORT.map((m, idx) => (
                        <th
                          key={m}
                          className={`px-1.5 py-2.5 text-center font-semibold min-w-[46px] ${
                            selectedYear === todayYear && idx === todayMonth0
                              ? "bg-emerald-50 text-emerald-800"
                              : "text-slate-600"
                          }`}
                        >
                          {m}
                        </th>
                      ))}
                      <th className="px-2 py-2.5 text-center font-bold text-emerald-700 border-l border-slate-200 min-w-[40px]" title="Total Hadir + Meeting">
                        H
                      </th>
                      <th className="px-1.5 py-2.5 text-center font-bold text-amber-700 min-w-[34px]" title="Sakit">
                        S
                      </th>
                      <th className="px-1.5 py-2.5 text-center font-bold text-sky-700 min-w-[34px]" title="Izin">
                        I
                      </th>
                      <th className="px-1.5 py-2.5 text-center font-bold text-purple-700 min-w-[34px]" title="Cuti">
                        C
                      </th>
                      <th className="px-1.5 py-2.5 text-center font-bold text-rose-700 min-w-[34px]" title="Alpha / Absen">
                        A
                      </th>
                      <th className="px-1.5 py-2.5 text-center font-semibold text-slate-500 min-w-[42px]" title="Hari kerja kosong">
                        Ksg
                      </th>
                      <th className="px-2 py-2.5 text-center font-bold text-indigo-700 min-w-[56px]" title="Sisa cuti tahunan (12 − cuti sah − alpha − cuti manual)">
                        Sisa Cuti
                      </th>
                      <th className="px-2 py-2.5 text-center font-bold text-slate-800 min-w-[54px]">
                        %
                      </th>
                      <th className="px-2 py-2.5 text-center font-bold text-slate-600 min-w-[66px]">
                        Aksi
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {yearlyRows.map(({ worker, months, total, leaveSummary }) => (
                      <tr key={worker.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="sticky left-0 z-10 bg-white px-3 py-2.5 border-r border-slate-100">
                          <button
                            type="button"
                            onClick={() => setDetailWorker(worker)}
                            className="text-left cursor-pointer group"
                          >
                            <div className="font-bold text-slate-900 group-hover:text-emerald-700 truncate max-w-[175px]">
                              {worker.name}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate max-w-[175px]">
                              {worker.id}
                              {worker.role ? ` • ${worker.role}` : ""}
                            </div>
                          </button>
                        </td>

                        {months.map((mc, mIdx) => {
                          const activeDays = mc.hadir + mc.meeting;
                          return (
                            <td key={mIdx} className="px-1 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedMonth0(mIdx);
                                  setViewMode("month");
                                }}
                                title={`Buka ${MONTH_NAMES[mIdx]} ${selectedYear} — Hadir: ${activeDays}, Sakit: ${mc.sakit}, Izin: ${mc.izin}, Cuti: ${mc.cuti}, Alpha: ${mc.alpha}`}
                                className={`w-full px-1 py-1 rounded-md text-[10px] font-bold transition cursor-pointer ${
                                  mc.tracked === 0
                                    ? "text-slate-300 hover:bg-slate-100"
                                    : mc.pct >= 90
                                    ? "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                    : mc.pct >= 75
                                    ? "bg-amber-50 text-amber-800 hover:bg-amber-100"
                                    : "bg-rose-50 text-rose-700 hover:bg-rose-100"
                                }`}
                              >
                                {mc.tracked > 0 ? `${activeDays}/${mc.tracked}` : "-"}
                              </button>
                            </td>
                          );
                        })}

                        <td className="px-2 py-2.5 text-center font-bold text-emerald-700 border-l border-slate-100">
                          {total.hadir + total.meeting}
                        </td>
                        <td className="px-1.5 py-2.5 text-center font-semibold text-amber-700">
                          {total.sakit || "-"}
                        </td>
                        <td className="px-1.5 py-2.5 text-center font-semibold text-sky-700">
                          {total.izin || "-"}
                        </td>
                        <td className="px-1.5 py-2.5 text-center font-semibold text-purple-700">
                          {total.cuti || "-"}
                        </td>
                        <td className="px-1.5 py-2.5 text-center font-bold text-rose-600">
                          {total.alpha || "-"}
                        </td>
                        <td className="px-1.5 py-2.5 text-center text-slate-400">
                          {total.empty || "-"}
                        </td>
                        <td className="px-2 py-2.5 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              leaveSummary.rawRemaining < 0
                                ? "bg-rose-50 text-rose-700 border border-rose-200"
                                : leaveSummary.rawRemaining <= 3
                                ? "bg-amber-50 text-amber-800 border border-amber-200"
                                : "bg-indigo-50 text-indigo-800 border border-indigo-200"
                            }`}
                          >
                            {leaveSummary.rawRemaining} hr
                          </span>
                        </td>
                        <td className="px-2 py-2.5 text-center">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded-md text-[10px] font-bold ${pctBadgeClass(
                              total.pct,
                              total.tracked
                            )}`}
                          >
                            {total.tracked > 0 ? `${total.pct}%` : "-"}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => setDetailWorker(worker)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            Rincian
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {yearHolidays.length > 0 && (
            <div className="bg-white border border-rose-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 border-b border-rose-100 pb-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-rose-900 flex items-center gap-2">
                      <CalendarDays className="w-4 h-4 text-rose-600" />
                      Kalender Libur Nasional &amp; Cuti Bersama Indonesia {selectedYear}
                    </h3>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        holidayYearInfo.status === "official_builtin"
                          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                          : holidayYearInfo.status === "auto_online"
                          ? "bg-sky-50 text-sky-800 border-sky-200"
                          : "bg-amber-50 text-amber-800 border-amber-200"
                      }`}
                    >
                      {holidayYearInfo.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {holidayYearInfo.description} Cakupan deteksi otomatis bergulir 2 tahun ke depan ({holidaySyncStatus.rollingStartYear}–{holidaySyncStatus.rollingEndYear}).
                  </p>
                  {holidaySyncNotice && (
                    <p className="text-[11px] font-semibold text-emerald-700">
                      {holidaySyncNotice}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold shrink-0">
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">
                    Libur Nasional: {yearHolidays.filter((h) => h.category !== "cuti_bersama").length}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-orange-50 text-orange-800 border border-orange-200">
                    Cuti Bersama: {yearHolidays.filter((h) => h.category === "cuti_bersama").length}
                  </span>
                  <button
                    type="button"
                    onClick={handleManualHolidayRefresh}
                    disabled={isRefreshingHolidays}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-[11px] font-semibold transition cursor-pointer"
                    title="Periksa pembaruan jadwal hari libur nasional & cuti bersama terbaru secara online"
                  >
                    <RefreshCw className={`w-3 h-3 ${isRefreshingHolidays ? "animate-spin" : ""}`} />
                    <span>{isRefreshingHolidays ? "Memeriksa..." : "Cek Libur Terbaru"}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {yearHolidays.map((h) => {
                  const mIdx = Math.max(0, (Number(h.dateYMD.slice(5, 7)) || 1) - 1);
                  const dayNum = Number(h.dateYMD.slice(8, 10));
                  const isCutiBersama = h.category === "cuti_bersama";
                  return (
                    <button
                      key={h.dateYMD}
                      type="button"
                      onClick={() => {
                        setSelectedMonth0(mIdx);
                        setViewMode("month");
                      }}
                      className={`text-left px-3 py-2 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                        isCutiBersama
                          ? "bg-orange-50/70 border-orange-200 hover:bg-orange-100/70"
                          : "bg-rose-50/70 border-rose-200 hover:bg-rose-100/70"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-900 truncate">
                          {h.dayName}, {dayNum} {MONTH_SHORT[mIdx]} {selectedYear}
                        </div>
                        <div
                          className={`text-[11px] truncate ${
                            isCutiBersama ? "text-orange-800" : "text-rose-700"
                          }`}
                        >
                          {h.name}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          isCutiBersama
                            ? "bg-orange-200/80 text-orange-900"
                            : "bg-rose-600 text-white"
                        }`}
                      >
                        {isCutiBersama ? "Cuti Bersama" : "Libur"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal Edit Status 1 Sel */}
      {editingCell && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setEditingCell(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Ubah Status Absensi
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  <strong>{editingCell.worker.name}</strong> &bull;{" "}
                  {formatDdMmYyyy(editingCell.dateYmd)}
                </p>
                <span className="inline-block mt-1.5 text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                  Saat ini: {editingCell.current.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Keterangan / Alasan (opsional)
              </label>
              <input
                type="text"
                value={editingCell.reasonDraft}
                onChange={(e) =>
                  setEditingCell({ ...editingCell, reasonDraft: e.target.value })
                }
                placeholder="Contoh: Sakit demam, Izin keluarga, dll."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: "Hadir", label: "Hadir (H)", cls: "bg-emerald-600 hover:bg-emerald-700 text-white" },
                  { id: "Meeting", label: "Meeting (M)", cls: "bg-slate-900 hover:bg-slate-800 text-white" },
                  { id: "Sakit", label: "Sakit (S)", cls: "bg-amber-400 hover:bg-amber-500 text-slate-900" },
                  { id: "Izin", label: "Izin (I)", cls: "bg-sky-500 hover:bg-sky-600 text-white" },
                  { id: "Cuti", label: "Cuti (C)", cls: "bg-purple-500 hover:bg-purple-600 text-white" },
                  { id: "Alpa", label: "Alfa / Alpa (A)", cls: "bg-rose-500 hover:bg-rose-600 text-white" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onUpdateCellStatus(
                      editingCell.worker.id,
                      editingCell.dateYmd,
                      opt.id,
                      editingCell.reasonDraft.trim()
                    );
                    setEditingCell(null);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition cursor-pointer shadow-xs ${opt.cls}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                onUpdateCellStatus(
                  editingCell.worker.id,
                  editingCell.dateYmd,
                  "CLEAR",
                  ""
                );
                setEditingCell(null);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Tanda - / Kosongkan (Tidak Potong Cuti)
            </button>
          </div>
        </div>
      )}

      {/* Modal Detail 1 Tahun per Karyawan */}
      {activeDetailRow && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDetailWorker(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto p-5 shadow-xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {activeDetailRow.worker.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Ringkasan Keaktifan Tahun {selectedYear} &bull;{" "}
                  {[activeDetailRow.worker.id, activeDetailRow.worker.role, activeDetailRow.worker.division]
                    .filter(Boolean)
                    .join(" • ")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailWorker(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Leave Balance Card */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2">
                <div className="text-[10px] text-slate-500 font-semibold">Jatah/Thn</div>
                <div className="font-bold text-slate-900 mt-0.5">{activeDetailRow.leaveSummary.quota} hr</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2">
                <div className="text-[10px] text-slate-500 font-semibold">Cuti Sah</div>
                <div className="font-bold text-slate-900 mt-0.5">{activeDetailRow.leaveSummary.usedLeaveDays} hr</div>
              </div>
              <div className="bg-rose-50 border border-rose-200 rounded-xl p-2">
                <div className="text-[10px] text-rose-700 font-semibold">Alpha</div>
                <div className="font-bold text-rose-700 mt-0.5">{activeDetailRow.leaveSummary.absenTanpaKeteranganDays} hr</div>
              </div>
              <div className="bg-purple-50 border border-purple-200 rounded-xl p-2">
                <div className="text-[10px] text-purple-700 font-semibold">Cuti Absen</div>
                <div className="font-bold text-purple-700 mt-0.5">{activeDetailRow.leaveSummary.manualCutiAbsenDays} hr</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2">
                <div className="text-[10px] text-slate-500 font-semibold">Kosong</div>
                <div className="font-bold text-slate-700 mt-0.5">{activeDetailRow.total.empty} hr</div>
              </div>
              <div
                className={`border rounded-xl p-2 ${
                  activeDetailRow.leaveSummary.rawRemaining < 0
                    ? "bg-rose-50 border-rose-300"
                    : "bg-emerald-50 border-emerald-200"
                }`}
              >
                <div
                  className={`text-[10px] font-semibold ${
                    activeDetailRow.leaveSummary.rawRemaining < 0 ? "text-rose-700" : "text-emerald-700"
                  }`}
                >
                  Sisa Cuti
                </div>
                <div
                  className={`font-extrabold mt-0.5 ${
                    activeDetailRow.leaveSummary.rawRemaining < 0 ? "text-rose-800" : "text-emerald-800"
                  }`}
                >
                  {activeDetailRow.leaveSummary.rawRemaining} hr
                </div>
              </div>
            </div>

            {/* 12 Month Mini Bars */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-700">Grafik Keaktifan per Bulan ({selectedYear})</h4>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {activeDetailRow.months.map((mc, mIdx) => (
                  <button
                    key={mIdx}
                    type="button"
                    onClick={() => {
                      setSelectedMonth0(mIdx);
                      setViewMode("month");
                      setDetailWorker(null);
                    }}
                    className="bg-slate-50 hover:bg-emerald-50/60 border border-slate-200 rounded-xl p-2.5 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-800">
                      <span>{MONTH_SHORT[mIdx]}</span>
                      <span className="text-[10px] text-slate-500">
                        {mc.tracked > 0 ? `${mc.pct}%` : "-"}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full mt-1.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          mc.pct >= 90
                            ? "bg-emerald-500"
                            : mc.pct >= 75
                            ? "bg-amber-400"
                            : mc.tracked > 0
                            ? "bg-rose-500"
                            : "bg-slate-300"
                        }`}
                        style={{ width: `${mc.tracked > 0 ? mc.pct : 0}%` }}
                      />
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1">
                      H:{mc.hadir + mc.meeting} • A:{mc.alpha}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Date Lists by Status */}
            <div className="space-y-3">
              {(
                [
                  { key: "A", title: "Alpha / Absen (Memotong Cuti)", cls: "bg-rose-50 text-rose-800 border-rose-200" },
                  { key: "C", title: "Cuti", cls: "bg-purple-50 text-purple-800 border-purple-200" },
                  { key: "I", title: "Izin", cls: "bg-sky-50 text-sky-800 border-sky-200" },
                  { key: "S", title: "Sakit", cls: "bg-amber-50 text-amber-800 border-amber-200" },
                  { key: "EMPTY", title: "Belum Diisi (Tidak Memotong Cuti)", cls: "bg-slate-50 text-slate-700 border-slate-200" },
                ] as const
              ).map(({ key, title, cls }) => {
                const list = activeDetailRow.datesByStatus[key];
                if (!list || list.length === 0) return null;
                return (
                  <div key={key} className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-700">
                      {title} ({list.length} hari)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {list.slice(0, 45).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => {
                            const mIdx = Math.max(0, (Number(d.slice(5, 7)) || 1) - 1);
                            setSelectedMonth0(mIdx);
                            setViewMode("month");
                            setDetailWorker(null);
                          }}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer hover:opacity-80 ${cls}`}
                        >
                          {formatDdMmYyyy(d)}
                        </button>
                      ))}
                      {list.length > 45 && (
                        <span className="text-[10px] text-slate-400 self-center">
                          +{list.length - 45} tanggal lainnya
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
