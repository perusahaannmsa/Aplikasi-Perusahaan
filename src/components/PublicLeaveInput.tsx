import React, { useState, useEffect, useMemo } from 'react';
import { NusantaraLogo } from './NusantaraLogo';
import { EmployeeLeaveLetter } from '../types';
import {
  DEFAULT_ANNUAL_LEAVE_QUOTA,
  countWorkingDaysMonFri,
  getJakartaTodayIso,
} from '../utils/leaveAttendanceSync';
import { formatDateDdMmYyyy } from './LeaveLetterDocument';
import { getPublicLeaveFormLink } from '../utils/appLinks';
import { apiFetch } from '../utils/backendApi';
import {
  hasAuthenticatedFirebaseUser,
  loadLeaveLettersFromFirestore,
  saveLeaveLettersToFirestore,
  mergeLeaveLettersSafely,
} from '../firebase';
import {
  CalendarCheck,
  Calendar,
  User,
  Users,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Send,
  Copy,
  Check,
  ArrowLeft,
  Info,
  Plus,
} from 'lucide-react';

interface PublicWorkerOption {
  id: string;
  name: string;
  role: string;
  division: string;
}

interface PublicLeaveBalance {
  quota: number;
  usedLeaveDays: number;
  usedLettersCount: number;
  pendingLettersCount: number;
  absenTanpaKeteranganDays: number;
  absenTanpaKeteranganDates: string[];
  manualCutiAbsenDays: number;
  manualCutiAbsenDates: string[];
  unfilledDays?: number;
  remainingBeforeRequest: number;
}

interface PublicLeaveInputProps {
  onBackToHome?: () => void;
}

export const PublicLeaveInput: React.FC<PublicLeaveInputProps> = ({ onBackToHome }) => {
  const todayStr = getJakartaTodayIso();
  const [workers, setWorkers] = useState<PublicWorkerOption[]>([]);
  const [isLoadingWorkers, setIsLoadingWorkers] = useState(true);
  const [defaultQuota, setDefaultQuota] = useState(DEFAULT_ANNUAL_LEAVE_QUOTA);

  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [namaKaryawan, setNamaKaryawan] = useState('');
  const [jabatanPemohon, setJabatanPemohon] = useState('');
  const [divisi, setDivisi] = useState('');
  const [tanggalMulai, setTanggalMulai] = useState(todayStr);
  const [tanggalSelesai, setTanggalSelesai] = useState(todayStr);
  const [alasanCuti, setAlasanCuti] = useState('');
  const [namaRekanPengganti, setNamaRekanPengganti] = useState('');
  const [divisiPengganti, setDivisiPengganti] = useState('');

  const [leaveBalance, setLeaveBalance] = useState<PublicLeaveBalance | null>(null);
  const [isLoadingBalance, setIsLoadingBalance] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedLetter, setSubmittedLetter] = useState<EmployeeLeaveLetter | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [isCopiedLink, setIsCopiedLink] = useState(false);

  const targetYear = useMemo(() => {
    const ref = tanggalMulai || todayStr;
    return ref.slice(0, 4) || todayStr.slice(0, 4);
  }, [tanggalMulai, todayStr]);

  const workingDays = useMemo(
    () => countWorkingDaysMonFri(tanggalMulai, tanggalSelesai),
    [tanggalMulai, tanggalSelesai]
  );

  // Load non-sensitive employee list (id, name, role, division only) from backend
  useEffect(() => {
    let active = true;
    setIsLoadingWorkers(true);
    apiFetch('/api/public/leave-bootstrap')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.workers)) {
          setWorkers(data.workers);
        }
        if (typeof data.defaultQuota === 'number' && data.defaultQuota > 0) {
          setDefaultQuota(data.defaultQuota);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsLoadingWorkers(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Load selected employee's own annual leave balance (including unexcused absences from daily attendance)
  useEffect(() => {
    if (!namaKaryawan.trim()) {
      setLeaveBalance(null);
      return;
    }
    let active = true;
    setIsLoadingBalance(true);
    const params = new URLSearchParams({
      year: targetYear,
      name: namaKaryawan.trim(),
    });
    if (selectedWorkerId) params.set('workerId', selectedWorkerId);

    apiFetch(`/api/public/leave-balance?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.success) return;
        setLeaveBalance({
          quota: Number(data.quota) || defaultQuota,
          usedLeaveDays: Number(data.usedLeaveDays) || 0,
          usedLettersCount: Number(data.usedLettersCount) || 0,
          pendingLettersCount: Number(data.pendingLettersCount) || 0,
          absenTanpaKeteranganDays: Number(data.absenTanpaKeteranganDays) || 0,
          absenTanpaKeteranganDates: Array.isArray(data.absenTanpaKeteranganDates)
            ? data.absenTanpaKeteranganDates
            : [],
          manualCutiAbsenDays: Number(data.manualCutiAbsenDays) || 0,
          manualCutiAbsenDates: Array.isArray(data.manualCutiAbsenDates)
            ? data.manualCutiAbsenDates
            : [],
          unfilledDays: Number(data.unfilledDays) || 0,
          remainingBeforeRequest:
            typeof data.remainingBeforeRequest === 'number'
              ? data.remainingBeforeRequest
              : defaultQuota,
        });
      })
      .catch(() => {
        if (active) setLeaveBalance(null);
      })
      .finally(() => {
        if (active) setIsLoadingBalance(false);
      });
    return () => {
      active = false;
    };
  }, [selectedWorkerId, namaKaryawan, targetYear, defaultQuota]);

  const handleSelectEmployee = (val: string) => {
    const matched = workers.find(
      (w) => w.id === val || w.name.toLowerCase().trim() === val.toLowerCase().trim()
    );
    if (matched) {
      setSelectedWorkerId(matched.id);
      setNamaKaryawan(matched.name);
      const cleanRole = matched.role && matched.role !== 'Karyawan' ? matched.role : '';
      setJabatanPemohon(cleanRole);
      setDivisi(matched.division || cleanRole);
    } else {
      setSelectedWorkerId('');
      setNamaKaryawan(val);
    }
  };

  const handleSelectReplacement = (val: string) => {
    const matched = workers.find(
      (w) => w.name.toLowerCase().trim() === val.toLowerCase().trim()
    );
    if (matched) {
      setNamaRekanPengganti(matched.name);
      const cleanRole = matched.role && matched.role !== 'Karyawan' ? matched.role : '';
      setDivisiPengganti(matched.division || cleanRole);
    } else {
      setNamaRekanPengganti(val);
    }
  };

  const handleDateChange = (field: 'mulai' | 'selesai', val: string) => {
    if (field === 'mulai') {
      setTanggalMulai(val);
      if (tanggalSelesai && val && tanggalSelesai < val) {
        setTanggalSelesai(val);
      }
    } else {
      setTanggalSelesai(val);
    }
  };

  const estimatedRemainingAfter = useMemo(() => {
    const base = leaveBalance ? leaveBalance.remainingBeforeRequest : defaultQuota;
    return base - workingDays;
  }, [leaveBalance, defaultQuota, workingDays]);

  const handleCopyLink = () => {
    navigator.clipboard.writeText(getPublicLeaveFormLink()).catch(() => {});
    setIsCopiedLink(true);
    setTimeout(() => setIsCopiedLink(false), 2500);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!namaKaryawan.trim()) {
      setErrorMessage('Mohon pilih atau isi Nama Karyawan.');
      return;
    }
    if (!tanggalMulai || !tanggalSelesai || tanggalSelesai < tanggalMulai) {
      setErrorMessage('Pastikan tanggal mulai dan tanggal selesai cuti sudah benar.');
      return;
    }
    if (!alasanCuti.trim()) {
      setErrorMessage('Mohon isi alasan pengajuan cuti.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiFetch('/api/public/leave-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workerId: selectedWorkerId || undefined,
          namaKaryawan: namaKaryawan.trim(),
          jabatanPemohon: jabatanPemohon.trim(),
          divisi: divisi.trim(),
          tanggalMulai,
          tanggalSelesai,
          jumlahHariCuti: workingDays,
          alasanCuti: alasanCuti.trim(),
          namaRekanPengganti: namaRekanPengganti.trim(),
          divisiPengganti: divisiPengganti.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.letter) {
        throw new Error(data?.error || 'Server tidak dapat menyimpan pengajuan saat ini.');
      }
      // If submitting from a browser/device with an active Firebase session, mirror immediately to Firestore
      if (hasAuthenticatedFirebaseUser()) {
        try {
          const existing = (await loadLeaveLettersFromFirestore().catch(() => [])) || [];
          const merged = mergeLeaveLettersSafely([existing, [data.letter]], []);
          await saveLeaveLettersToFirestore(merged);
        } catch (_) {}
      }
      setSubmittedLetter(data.letter);
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'Gagal mengirim pengajuan cuti. Silakan periksa koneksi internet dan coba lagi.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetForNew = () => {
    setSubmittedLetter(null);
    setAlasanCuti('');
    setTanggalMulai(todayStr);
    setTanggalSelesai(todayStr);
    setNamaRekanPengganti('');
    setDivisiPengganti('');
    setErrorMessage('');
  };

  if (submittedLetter) {
    return (
      <div className="min-h-screen bg-stone-50 text-stone-900 flex flex-col items-center justify-center p-4 sm:p-6">
        <div className="max-w-lg w-full bg-white border border-stone-200 rounded-3xl p-6 sm:p-8 shadow-lg text-center space-y-5">
          <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 size={34} />
          </div>

          <div className="space-y-1.5">
            <span className="inline-block text-[11px] font-bold uppercase tracking-wider text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">
              Menunggu Persetujuan Admin
            </span>
            <h1 className="text-xl font-bold text-stone-900 mt-2">
              Pengajuan Cuti Berhasil Terkirim
            </h1>
            <p className="text-xs sm:text-sm text-stone-500">
              Nomor Referensi: <strong className="text-stone-900">{submittedLetter.nomorSurat}</strong>
            </p>
          </div>

          <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 text-left text-xs space-y-2.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="text-stone-400 text-[10px] font-bold uppercase block">Nama Karyawan</span>
                <span className="font-bold text-stone-900">{submittedLetter.namaKaryawan}</span>
              </div>
              <div>
                <span className="text-stone-400 text-[10px] font-bold uppercase block">Divisi / Jabatan</span>
                <span className="font-semibold text-stone-800">
                  {[submittedLetter.jabatanPemohon, submittedLetter.divisi].filter(Boolean).join(' • ') || '-'}
                </span>
              </div>
              <div>
                <span className="text-stone-400 text-[10px] font-bold uppercase block">Periode Cuti</span>
                <span className="font-semibold text-stone-800">
                  {formatDateDdMmYyyy(submittedLetter.tanggalMulai)} – {formatDateDdMmYyyy(submittedLetter.tanggalSelesai)}
                </span>
              </div>
              <div>
                <span className="text-stone-400 text-[10px] font-bold uppercase block">Lama Cuti</span>
                <span className="font-bold text-amber-800">{submittedLetter.jumlahHariCuti || 0} Hari Kerja</span>
              </div>
            </div>
            <div className="pt-2 border-t border-stone-200">
              <span className="text-stone-400 text-[10px] font-bold uppercase block">Alasan Cuti</span>
              <p className="text-stone-800 mt-0.5">{submittedLetter.alasanCuti}</p>
            </div>
            {submittedLetter.namaRekanPengganti && (
              <div className="pt-2 border-t border-stone-200">
                <span className="text-stone-400 text-[10px] font-bold uppercase block">Rekan Pengganti</span>
                <p className="text-stone-800 mt-0.5">
                  {submittedLetter.namaRekanPengganti}
                  {submittedLetter.divisiPengganti ? ` (${submittedLetter.divisiPengganti})` : ''}
                </p>
              </div>
            )}
          </div>

          <p className="text-xs text-stone-500 leading-relaxed bg-blue-50/70 border border-blue-200/70 rounded-xl p-3 text-left flex items-start gap-2">
            <Info size={15} className="text-blue-600 shrink-0 mt-0.5" />
            <span>
              Pengajuan Anda telah masuk ke antrean <strong>Menunggu Persetujuan</strong> Admin. Sisa cuti tahunan Anda baru akan dipotong setelah pengajuan disetujui.
            </span>
          </p>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleResetForNew}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors"
            >
              <Plus size={15} />
              Ajukan Cuti Lainnya
            </button>
            {onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold transition-colors"
              >
                <ArrowLeft size={14} />
                Kembali
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-100 text-stone-900 flex flex-col">
      {/* Header */}
      <header className="bg-stone-900 text-white border-b border-stone-800 sticky top-0 z-20 shadow-sm">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <NusantaraLogo size="sm" className="h-9 w-auto object-contain shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                Formulir Pengajuan Cuti Mandiri
              </div>
              <div className="text-xs sm:text-sm font-bold truncate">
                PT. Nusantara Mineral Sukses Abadi
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-800 hover:bg-stone-700 border border-stone-700 text-stone-100 text-xs font-semibold shrink-0 transition-colors"
          >
            {isCopiedLink ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
            <span className="hidden sm:inline">{isCopiedLink ? 'Tersalin' : 'Salin Link'}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-6 space-y-4">
        <div className="bg-white border border-stone-200 rounded-2xl p-5 shadow-sm">
          <div className="flex items-center gap-2.5 mb-2">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-amber-100 text-amber-800 shrink-0">
              <CalendarCheck size={19} />
            </span>
            <div>
              <h1 className="text-base sm:text-lg font-bold text-stone-900">
                Surat Permohonan Cuti Karyawan
              </h1>
              <p className="text-xs text-stone-500">
                Silakan isi formulir di bawah ini. Pengajuan akan masuk ke daftar persetujuan admin terlebih dahulu.
              </p>
            </div>
          </div>
        </div>

        {errorMessage && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-xs font-semibold text-rose-800 flex items-start gap-2">
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
          {/* Identitas Karyawan */}
          <div className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
              <User size={14} />
              Identitas Pemohon
            </h2>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Pilih Nama Karyawan <span className="text-rose-500">*</span>
              </label>
              {workers.length > 0 ? (
                <select
                  value={selectedWorkerId}
                  onChange={(e) => handleSelectEmployee(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white text-sm font-semibold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                >
                  <option value="">-- Pilih Nama Anda --</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                      {w.role ? ` — ${w.role}` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={namaKaryawan}
                  onChange={(e) => setNamaKaryawan(e.target.value)}
                  placeholder={isLoadingWorkers ? 'Memuat daftar karyawan...' : 'Ketik nama lengkap Anda'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  required
                />
              )}
            </div>

            {workers.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Nama Lengkap
                  </label>
                  <input
                    type="text"
                    value={namaKaryawan}
                    onChange={(e) => handleSelectEmployee(e.target.value)}
                    placeholder="Otomatis dari pilihan di atas"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white text-xs text-stone-900 focus:outline-none focus:border-amber-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Divisi / Bagian
                  </label>
                  <input
                    type="text"
                    value={divisi}
                    onChange={(e) => setDivisi(e.target.value)}
                    placeholder="Contoh: Keuangan / Operasional"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white text-xs text-stone-900 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Info Sisa Cuti Real-Time */}
          {namaKaryawan.trim() && (
            <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-800">
                  Estimasi Sisa Cuti Tahun {targetYear}
                </span>
                {isLoadingBalance && <Loader2 size={14} className="animate-spin text-amber-700" />}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                <div className="bg-white border border-stone-200 rounded-lg p-2">
                  <div className="text-[10px] text-stone-500 font-semibold">Jatah/Thn</div>
                  <div className="font-bold text-stone-900">{leaveBalance?.quota ?? defaultQuota} Hari</div>
                </div>
                <div className="bg-white border border-stone-200 rounded-lg p-2">
                  <div className="text-[10px] text-stone-500 font-semibold">Cuti Terpakai</div>
                  <div className="font-bold text-stone-900">{leaveBalance?.usedLeaveDays ?? 0} Hari</div>
                </div>
                <div className="bg-white border border-stone-200 rounded-lg p-2">
                  <div className="text-[10px] text-rose-600 font-semibold">Cuti &amp; Alfa Absen</div>
                  <div className="font-bold text-rose-700">
                    {(leaveBalance?.absenTanpaKeteranganDays ?? 0) + (leaveBalance?.manualCutiAbsenDays ?? 0)} Hari
                  </div>
                </div>
                <div
                  className={`border rounded-lg p-2 ${
                    estimatedRemainingAfter < 0
                      ? 'bg-rose-50 border-rose-300'
                      : 'bg-emerald-50 border-emerald-200'
                  }`}
                >
                  <div
                    className={`text-[10px] font-semibold ${
                      estimatedRemainingAfter < 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    Sisa Setelah Ini
                  </div>
                  <div
                    className={`font-extrabold ${
                      estimatedRemainingAfter < 0 ? 'text-rose-800' : 'text-emerald-800'
                    }`}
                  >
                    {estimatedRemainingAfter} Hari
                  </div>
                </div>
              </div>
              {estimatedRemainingAfter < 0 && (
                <p className="text-[11px] text-rose-700 font-medium">
                  Catatan: Lama pengajuan melebihi sisa cuti tahun {targetYear} sebanyak {Math.abs(estimatedRemainingAfter)} hari. Admin akan meninjau pengajuan Anda.
                </p>
              )}
            </div>
          )}

          {/* Periode & Alasan Cuti */}
          <div className="space-y-3 pt-2 border-t border-stone-100">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                <Calendar size={14} />
                Periode &amp; Alasan Cuti
              </h2>
              <span className="text-[11px] font-bold text-amber-900 bg-amber-100 px-2.5 py-0.5 rounded-md">
                {workingDays} Hari Kerja
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Tanggal Mulai Cuti <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  value={tanggalMulai}
                  onChange={(e) => handleDateChange('mulai', e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Tanggal Selesai Cuti <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  value={tanggalSelesai}
                  min={tanggalMulai}
                  onChange={(e) => handleDateChange('selesai', e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Alasan Cuti <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                value={alasanCuti}
                onChange={(e) => setAlasanCuti(e.target.value)}
                maxLength={600}
                placeholder="Tuliskan alasan cuti secara singkat dan jelas (contoh: Keperluan keluarga, cuti tahunan, dll.)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 resize-none"
                required
              />
            </div>
          </div>

          {/* Pelimpahan Tugas */}
          <div className="space-y-3 pt-2 border-t border-stone-100">
            <h2 className="text-xs font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
              <Users size={14} />
              Pelimpahan Pekerjaan (Opsional)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Nama Rekan Pengganti
                </label>
                <input
                  type="text"
                  list="public-leave-workers-list"
                  value={namaRekanPengganti}
                  onChange={(e) => handleSelectReplacement(e.target.value)}
                  placeholder="Pilih atau ketik nama rekan..."
                  maxLength={120}
                  className="w-full px-3 py-2.5 rounded-xl border border-stone-300 text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Divisi Rekan Pengganti
                </label>
                <input
                  type="text"
                  value={divisiPengganti}
                  onChange={(e) => setDivisiPengganti(e.target.value)}
                  placeholder="Otomatis dari daftar karyawan"
                  maxLength={120}
                  className="w-full px-3 py-2.5 rounded-xl border border-stone-200 bg-stone-50 focus:bg-white text-xs text-stone-900 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          <datalist id="public-leave-workers-list">
            {workers.map((w) => (
              <option key={w.id} value={w.name}>
                {w.role ? `${w.name} (${w.role})` : w.name}
              </option>
            ))}
          </datalist>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-stone-900 hover:bg-stone-800 disabled:bg-stone-400 text-white text-sm font-bold shadow-sm transition-colors"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={17} className="animate-spin" />
                Mengirim Pengajuan...
              </>
            ) : (
              <>
                <Send size={16} />
                Kirim Pengajuan Cuti
              </>
            )}
          </button>
        </form>
      </main>

      <footer className="py-4 text-center text-[11px] text-stone-400 px-4">
        PT. Nusantara Mineral Sukses Abadi &bull; Formulir Cuti Karyawan HO
      </footer>
    </div>
  );
};
