import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Lock,
  User,
  Briefcase,
  Wallet,
  Eye,
  EyeOff,
  Save,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import { EmployeePrivateProfile, Worker } from '../types';
import { apiFetch } from '../utils/backendApi';
import { getFirebaseAuthIdToken } from '../firebase';

interface EmployeePrivateProfileModalProps {
  worker: Worker | null;
  onClose: () => void;
  onSaved?: (workerId: string) => void;
}

type ProfileTab = 'personal' | 'employment' | 'salary';

const EMPTY_PROFILE = (workerId: string): EmployeePrivateProfile => ({
  workerId,
  nikKtp: '',
  npwpPribadi: '',
  noKk: '',
  tempatLahir: '',
  tanggalLahir: '',
  jenisKelamin: '',
  statusPernikahan: '',
  agama: '',
  pendidikanTerakhir: '',
  alamatKtp: '',
  alamatDomisili: '',
  emailPribadi: '',
  kontakDaruratNama: '',
  kontakDaruratHubungan: '',
  kontakDaruratTelepon: '',
  tanggalMasuk: '',
  statusKepegawaian: '',
  noBpjsKesehatan: '',
  noBpjsKetenagakerjaan: '',
  bankName: '',
  bankAccount: '',
  bankAccountHolder: '',
  gajiPokok: 0,
  tunjanganJabatan: 0,
  tunjanganTransport: 0,
  tunjanganMakan: 0,
  tunjanganLain: 0,
  potonganBpjs: 0,
  potonganPph21: 0,
  potonganLain: 0,
  catatanGaji: '',
  catatanInternal: '',
});

const formatRupiah = (n?: number): string => {
  const num = Number(n) || 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(num);
};

const parseCurrencyInput = (raw: string): number => {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return 0;
  const val = Number(digits);
  return Number.isFinite(val) && val >= 0 ? Math.min(val, 999999999999) : 0;
};

export const EmployeePrivateProfileModal: React.FC<EmployeePrivateProfileModalProps> = ({
  worker,
  onClose,
  onSaved,
}) => {
  const [activeTab, setActiveTab] = useState<ProfileTab>('personal');
  const [form, setForm] = useState<EmployeePrivateProfile>(() =>
    EMPTY_PROFILE(worker?.id || '')
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showSalary, setShowSalary] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isUnauthorized, setIsUnauthorized] = useState(false);

  const buildAuthHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const idToken = await getFirebaseAuthIdToken();
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    } else if (typeof window !== 'undefined') {
      const adminToken = localStorage.getItem('adminToken');
      if (adminToken) {
        headers['X-Admin-Token'] = adminToken;
      }
    }
    return headers;
  };

  useEffect(() => {
    if (!worker) return;
    let active = true;
    setActiveTab('personal');
    setShowSalary(false);
    setErrorMsg('');
    setSuccessMsg('');
    setIsUnauthorized(false);
    setForm(EMPTY_PROFILE(worker.id));
    setIsLoading(true);

    (async () => {
      try {
        const headers = await buildAuthHeaders();
        if (!headers['Authorization'] && !headers['X-Admin-Token']) {
          if (active) {
            setIsUnauthorized(true);
            setErrorMsg(
              'Akses dikunci. Silakan login akun admin Firebase terlebih dahulu untuk membuka profil & gaji karyawan.'
            );
            setIsLoading(false);
          }
          return;
        }
        const res = await apiFetch(
          `/api/private/employee-profiles/${encodeURIComponent(worker.id)}`,
          { method: 'GET', headers }
        );
        if (res.status === 401 || res.status === 403) {
          if (active) {
            setIsUnauthorized(true);
            setErrorMsg(
              'Server menolak akses (401). Pastikan Anda login sebagai admin untuk melihat data privat ini.'
            );
          }
          return;
        }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) {
          if (active) {
            setErrorMsg(
              data?.error || 'Gagal memuat profil privat karyawan dari server.'
            );
          }
          return;
        }
        if (active && data.profile) {
          setForm({
            ...EMPTY_PROFILE(worker.id),
            ...data.profile,
            workerId: worker.id,
          });
        } else if (active) {
          setForm({
            ...EMPTY_PROFILE(worker.id),
            bankName: worker.bankName || '',
            bankAccount: worker.bankAccount || '',
            bankAccountHolder: worker.name || '',
          });
        }
      } catch {
        if (active) {
          setErrorMsg('Tidak dapat terhubung ke server untuk memuat data privat karyawan.');
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [worker?.id]);

  const salarySummary = useMemo(() => {
    const bruto =
      (Number(form.gajiPokok) || 0) +
      (Number(form.tunjanganJabatan) || 0) +
      (Number(form.tunjanganTransport) || 0) +
      (Number(form.tunjanganMakan) || 0) +
      (Number(form.tunjanganLain) || 0);
    const potongan =
      (Number(form.potonganBpjs) || 0) +
      (Number(form.potonganPph21) || 0) +
      (Number(form.potonganLain) || 0);
    const netto = bruto - potongan;
    return { bruto, potongan, netto };
  }, [
    form.gajiPokok,
    form.tunjanganJabatan,
    form.tunjanganTransport,
    form.tunjanganMakan,
    form.tunjanganLain,
    form.potonganBpjs,
    form.potonganPph21,
    form.potonganLain,
  ]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!worker || isSaving || isUnauthorized) return;
    setErrorMsg('');
    setSuccessMsg('');
    setIsSaving(true);
    try {
      const headers = await buildAuthHeaders();
      const res = await apiFetch(
        `/api/private/employee-profiles/${encodeURIComponent(worker.id)}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            ...form,
            workerId: worker.id,
          }),
        }
      );
      if (res.status === 401 || res.status === 403) {
        setIsUnauthorized(true);
        setErrorMsg('Sesi admin tidak valid atau sudah berakhir. Silakan login ulang.');
        return;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.error || 'Gagal menyimpan profil privat ke server.');
        return;
      }
      if (data.profile) {
        setForm({
          ...EMPTY_PROFILE(worker.id),
          ...data.profile,
          workerId: worker.id,
        });
      }
      setSuccessMsg('Profil & gaji berhasil disimpan privat di server.');
      onSaved?.(worker.id);
    } catch {
      setErrorMsg('Gagal menghubungi server. Periksa koneksi jaringan Anda.');
    } finally {
      setIsSaving(false);
    }
  };

  const updateField = <K extends keyof EmployeePrivateProfile>(
    key: K,
    val: EmployeePrivateProfile[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: val }));
    if (successMsg) setSuccessMsg('');
  };

  const renderSalaryInput = (
    label: string,
    key:
      | 'gajiPokok'
      | 'tunjanganJabatan'
      | 'tunjanganTransport'
      | 'tunjanganMakan'
      | 'tunjanganLain'
      | 'potonganBpjs'
      | 'potonganPph21'
      | 'potonganLain',
    isDeduction = false
  ) => {
    const val = Number(form[key]) || 0;
    return (
      <div>
        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
          {label}
        </label>
        <div className="relative">
          <span className="absolute left-3 top-2 text-xs font-bold text-slate-400">
            Rp
          </span>
          <input
            type={showSalary ? 'text' : 'password'}
            inputMode="numeric"
            value={showSalary ? (val > 0 ? val.toLocaleString('id-ID') : '') : val > 0 ? String(val) : ''}
            onChange={(e) => updateField(key, parseCurrencyInput(e.target.value))}
            placeholder="0"
            disabled={isUnauthorized}
            className={`w-full rounded-lg border pl-9 pr-3 py-2 text-xs font-mono font-bold focus:outline-none focus:ring-1 ${
              isDeduction
                ? 'bg-rose-50/40 border-rose-200 text-rose-900 focus:ring-rose-400'
                : 'bg-slate-50 border-slate-200 text-slate-900 focus:ring-emerald-500'
            }`}
          />
        </div>
      </div>
    );
  };

  if (!worker) return null;

  const empNo = (worker.employeeNumber || worker.nik || '').trim();

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {worker.photoUrl ? (
              <img
                src={worker.photoUrl}
                alt={worker.name}
                className="w-11 h-11 rounded-full object-cover border-2 border-emerald-400/60 shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center font-bold text-indigo-200 text-base shrink-0">
                {worker.name.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-bold truncate">{worker.name}</h3>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/40">
                  <Lock size={10} />
                  Privat Server
                </span>
              </div>
              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                {[
                  `ID: ${worker.id}`,
                  empNo ? `No: ${empNo}` : '',
                  worker.role || '',
                  worker.division || '',
                ]
                  .filter(Boolean)
                  .join(' • ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
            aria-label="Tutup profil karyawan"
          >
            <X size={18} />
          </button>
        </div>

        {/* Security Notice */}
        <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-900 flex items-center gap-2 shrink-0">
          <ShieldAlert size={14} className="text-amber-700 shrink-0" />
          <span>
            Data diri &amp; gaji hanya tersimpan di <strong>server privat</strong> (wajib login admin), tidak disimpan di browser lokal, dan <strong>tidak dipublikasikan</strong> ke link karyawan atau absensi.
          </span>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'personal', label: 'Data Diri', icon: User },
                { id: 'employment', label: 'Kepegawaian & Bank', icon: Briefcase },
                { id: 'salary', label: 'Gaji & Penghasilan', icon: Wallet },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-t-xl border-b-2 transition cursor-pointer ${
                    isActive
                      ? 'border-indigo-600 text-indigo-700 bg-white'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon size={13} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
          {activeTab === 'salary' && (
            <button
              type="button"
              onClick={() => setShowSalary((v) => !v)}
              className="mb-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {showSalary ? <EyeOff size={13} /> : <Eye size={13} />}
              <span>{showSalary ? 'Sembunyikan Nominal' : 'Tampilkan Nominal'}</span>
            </button>
          )}
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
              <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
              <Loader2 size={22} className="animate-spin text-indigo-600" />
              <span>Memuat data privat dari server...</span>
            </div>
          ) : (
            <>
              {activeTab === 'personal' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        NIK (KTP)
                      </label>
                      <input
                        type="text"
                        value={form.nikKtp || ''}
                        onChange={(e) => updateField('nikKtp', e.target.value)}
                        placeholder="16 digit NIK"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        NPWP Pribadi
                      </label>
                      <input
                        type="text"
                        value={form.npwpPribadi || ''}
                        onChange={(e) => updateField('npwpPribadi', e.target.value)}
                        placeholder="00.000.000.0-000.000"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Nomor KK
                      </label>
                      <input
                        type="text"
                        value={form.noKk || ''}
                        onChange={(e) => updateField('noKk', e.target.value)}
                        placeholder="16 digit No. KK"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tempat Lahir
                      </label>
                      <input
                        type="text"
                        value={form.tempatLahir || ''}
                        onChange={(e) => updateField('tempatLahir', e.target.value)}
                        placeholder="Kota lahir"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tanggal Lahir
                      </label>
                      <input
                        type="date"
                        value={form.tanggalLahir || ''}
                        onChange={(e) => updateField('tanggalLahir', e.target.value)}
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Jenis Kelamin
                      </label>
                      <select
                        value={form.jenisKelamin || ''}
                        onChange={(e) =>
                          updateField(
                            'jenisKelamin',
                            e.target.value as EmployeePrivateProfile['jenisKelamin']
                          )
                        }
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      >
                        <option value="">Pilih</option>
                        <option value="Laki-laki">Laki-laki</option>
                        <option value="Perempuan">Perempuan</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Status Pernikahan
                      </label>
                      <select
                        value={form.statusPernikahan || ''}
                        onChange={(e) =>
                          updateField(
                            'statusPernikahan',
                            e.target.value as EmployeePrivateProfile['statusPernikahan']
                          )
                        }
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      >
                        <option value="">Pilih</option>
                        <option value="Belum Menikah">Belum Menikah</option>
                        <option value="Menikah">Menikah</option>
                        <option value="Cerai">Cerai</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Agama
                      </label>
                      <input
                        type="text"
                        value={form.agama || ''}
                        onChange={(e) => updateField('agama', e.target.value)}
                        placeholder="Islam / Kristen / dll."
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Pendidikan Terakhir
                      </label>
                      <input
                        type="text"
                        value={form.pendidikanTerakhir || ''}
                        onChange={(e) => updateField('pendidikanTerakhir', e.target.value)}
                        placeholder="SMA / D3 / S1 / S2"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Email Pribadi
                      </label>
                      <input
                        type="email"
                        value={form.emailPribadi || ''}
                        onChange={(e) => updateField('emailPribadi', e.target.value)}
                        placeholder="nama@email.com"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div className="text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-600 flex items-center">
                      No. Telepon / WA aktif: <strong className="ml-1 font-mono text-slate-900">{worker.phoneNumber || '-'}</strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Alamat Sesuai KTP
                      </label>
                      <textarea
                        rows={2}
                        value={form.alamatKtp || ''}
                        onChange={(e) => updateField('alamatKtp', e.target.value)}
                        placeholder="Jalan, RT/RW, Kelurahan, Kecamatan, Kota"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Alamat Domisili Saat Ini
                      </label>
                      <textarea
                        rows={2}
                        value={form.alamatDomisili || ''}
                        onChange={(e) => updateField('alamatDomisili', e.target.value)}
                        placeholder="Kosongkan jika sama dengan alamat KTP"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[11px] font-bold text-slate-700 mb-2">
                      Kontak Darurat
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        value={form.kontakDaruratNama || ''}
                        onChange={(e) => updateField('kontakDaruratNama', e.target.value)}
                        placeholder="Nama kontak darurat"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                      <input
                        type="text"
                        value={form.kontakDaruratHubungan || ''}
                        onChange={(e) => updateField('kontakDaruratHubungan', e.target.value)}
                        placeholder="Hubungan (Suami/Istri/Ortu)"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                      <input
                        type="text"
                        value={form.kontakDaruratTelepon || ''}
                        onChange={(e) => updateField('kontakDaruratTelepon', e.target.value)}
                        placeholder="No. HP kontak darurat"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'employment' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tanggal Mulai Bekerja
                      </label>
                      <input
                        type="date"
                        value={form.tanggalMasuk || ''}
                        onChange={(e) => updateField('tanggalMasuk', e.target.value)}
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Status Kepegawaian
                      </label>
                      <select
                        value={form.statusKepegawaian || ''}
                        onChange={(e) =>
                          updateField(
                            'statusKepegawaian',
                            e.target.value as EmployeePrivateProfile['statusKepegawaian']
                          )
                        }
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      >
                        <option value="">Pilih</option>
                        <option value="Tetap">Karyawan Tetap</option>
                        <option value="Kontrak">PKWT / Kontrak</option>
                        <option value="Probation">Masa Percobaan (Probation)</option>
                        <option value="Magang">Magang / Intern</option>
                        <option value="Harian">Harian</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        No. BPJS Kesehatan
                      </label>
                      <input
                        type="text"
                        value={form.noBpjsKesehatan || ''}
                        onChange={(e) => updateField('noBpjsKesehatan', e.target.value)}
                        placeholder="Nomor peserta BPJS Kesehatan"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        No. BPJS Ketenagakerjaan
                      </label>
                      <input
                        type="text"
                        value={form.noBpjsKetenagakerjaan || ''}
                        onChange={(e) => updateField('noBpjsKetenagakerjaan', e.target.value)}
                        placeholder="Nomor peserta BPJS TK"
                        disabled={isUnauthorized}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[11px] font-bold text-slate-700 mb-2">
                      Rekening Payroll Karyawan (Privat Server)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Nama Bank
                        </label>
                        <input
                          type="text"
                          value={form.bankName || ''}
                          onChange={(e) => updateField('bankName', e.target.value)}
                          placeholder="BCA / Mandiri / BNI / BRI"
                          disabled={isUnauthorized}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          No. Rekening
                        </label>
                        <input
                          type="text"
                          value={form.bankAccount || ''}
                          onChange={(e) => updateField('bankAccount', e.target.value)}
                          placeholder="Nomor rekening"
                          disabled={isUnauthorized}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Atas Nama Rekening
                        </label>
                        <input
                          type="text"
                          value={form.bankAccountHolder || ''}
                          onChange={(e) => updateField('bankAccountHolder', e.target.value)}
                          placeholder="Sesuai buku tabungan"
                          disabled={isUnauthorized}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Catatan Internal HR / Direksi
                    </label>
                    <textarea
                      rows={3}
                      value={form.catatanInternal || ''}
                      onChange={(e) => updateField('catatanInternal', e.target.value)}
                      placeholder="Catatan khusus kepegawaian (hanya terlihat admin di server)"
                      disabled={isUnauthorized}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                    />
                  </div>
                </div>
              )}

              {activeTab === 'salary' && (
                <div className="space-y-4">
                  {/* Live Summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <div className="text-[10px] font-bold uppercase text-emerald-700">
                        Total Pendapatan (Bruto)
                      </div>
                      <div className="text-sm font-black text-emerald-900 font-mono mt-0.5">
                        {showSalary ? formatRupiah(salarySummary.bruto) : 'Rp ••••••••'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                      <div className="text-[10px] font-bold uppercase text-rose-700">
                        Total Potongan
                      </div>
                      <div className="text-sm font-black text-rose-900 font-mono mt-0.5">
                        {showSalary ? formatRupiah(salarySummary.potongan) : 'Rp ••••••••'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-800 bg-slate-900 text-white p-3">
                      <div className="text-[10px] font-bold uppercase text-amber-300">
                        Gaji Bersih (Take Home Pay)
                      </div>
                      <div className="text-sm font-black font-mono mt-0.5">
                        {showSalary ? formatRupiah(salarySummary.netto) : 'Rp ••••••••'}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-bold text-slate-700 mb-2">
                      Komponen Penghasilan Bulanan
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {renderSalaryInput('Gaji Pokok', 'gajiPokok')}
                      {renderSalaryInput('Tunjangan Jabatan', 'tunjanganJabatan')}
                      {renderSalaryInput('Tunjangan Transport', 'tunjanganTransport')}
                      {renderSalaryInput('Tunjangan Makan', 'tunjanganMakan')}
                      {renderSalaryInput('Tunjangan Lain-lain', 'tunjanganLain')}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[11px] font-bold text-rose-700 mb-2">
                      Komponen Potongan Bulanan
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {renderSalaryInput('Potongan BPJS', 'potonganBpjs', true)}
                      {renderSalaryInput('Potongan PPh 21', 'potonganPph21', true)}
                      {renderSalaryInput('Potongan Lain-lain', 'potonganLain', true)}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Catatan Gaji / Riwayat Kenaikan
                    </label>
                    <textarea
                      rows={2}
                      value={form.catatanGaji || ''}
                      onChange={(e) => updateField('catatanGaji', e.target.value)}
                      placeholder="Mis. Kenaikan gaji per Januari 2026, kesepakatan bonus, dll."
                      disabled={isUnauthorized}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                    />
                  </div>
                </div>
              )}

              {form.updatedAt ? (
                <div className="text-[10px] text-slate-400 pt-2 border-t border-slate-100">
                  Terakhir diperbarui di server:{' '}
                  {new Date(form.updatedAt).toLocaleString('id-ID')}
                  {form.updatedBy ? ` oleh ${form.updatedBy}` : ''}
                </div>
              ) : null}
            </>
          )}

          {/* Footer inside form for easy submit */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5 sticky bottom-0 bg-white pb-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="submit"
              disabled={isLoading || isSaving || isUnauthorized}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs font-bold transition cursor-pointer shadow-xs"
            >
              {isSaving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Save size={14} className="text-amber-400" />
                  <span>Simpan Privat ke Server</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
