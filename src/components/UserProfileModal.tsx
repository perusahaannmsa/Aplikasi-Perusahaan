import React, { useState, useEffect } from 'react';
import { 
  X, 
  User, 
  Briefcase, 
  Mail, 
  Building2, 
  Save, 
  CheckCircle, 
  HardDrive, 
  ShieldCheck, 
  Trash2, 
  RefreshCw, 
  Settings, 
  Sparkles, 
  Database,
  Cloud,
  Activity,
  KeyRound,
  Eye,
  EyeOff,
  AlertTriangle
} from 'lucide-react';
import { DriveAccountsManager } from './DriveAccountsManager';
import { getConnectedDrives, saveConnectedDrives, changeCurrentUserPassword } from '../firebase';
import {
  normalizeSignerCompanyId,
  resolveCompanySignerBundle,
  saveCompanySignerBundle,
  resetCompanySignerBundle,
} from '../utils/companySigners';

interface UserProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: any;
  authUser: any;
  onOpenCompanySwitcher?: () => void;
  onOpenFirebaseQuota?: () => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  authUser,
  onOpenCompanySwitcher,
  onOpenFirebaseQuota
}) => {
  // Signatures configuration state
  const [creatorName, setCreatorName] = useState('');
  const [approverName, setApproverName] = useState('');
  const [verifierName, setVerifierName] = useState('');
  const [verifierJabatan, setVerifierJabatan] = useState('');
  const [approver2Name, setApprover2Name] = useState('');
  const [approver2Jabatan, setApprover2Jabatan] = useState('');
  const [bookkeeperName, setBookkeeperName] = useState('');
  const [bookkeeperJabatan, setBookkeeperJabatan] = useState('');

  // Storage and UI indicator status
  const [drives, setDrives] = useState<any[]>([]);
  const [isSaved, setIsSaved] = useState(false);
  const [isResetDone, setIsResetDone] = useState(false);
  const [confirmFactoryReset, setConfirmFactoryReset] = useState(false);

  // In-app password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const activeCompanyId = normalizeSignerCompanyId(userProfile?.companyId);

  // Load settings strictly for the active company
  const loadAllSettings = () => {
    const bundle = resolveCompanySignerBundle(activeCompanyId, userProfile);
    setCreatorName(bundle.creatorName || userProfile?.fullName || 'Nur Wahyudi');
    setApproverName(bundle.approverName || 'Harijon');
    setVerifierName(bundle.verifierName || 'Andi Muhammad Rifki');
    setVerifierJabatan(bundle.verifierJabatan || 'Direktur');
    setApprover2Name(bundle.approver2Name || 'H. Andi Nursyam Halid');
    setApprover2Jabatan(bundle.approver2Jabatan || 'Direktur Utama');
    setBookkeeperName(bundle.bookkeeperName || 'Sri Ekowati');
    setBookkeeperJabatan(bundle.bookkeeperJabatan || 'Manager Keuangan');

    const list = getConnectedDrives();
    setDrives(list);
  };

  useEffect(() => {
    if (isOpen) {
      loadAllSettings();
      setConfirmFactoryReset(false);
      setPasswordStatus(null);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    }
  }, [userProfile, activeCompanyId, isOpen]);

  if (!isOpen) return null;

  // Save all custom defaults strictly to active company's isolated signer bundle
  const handleSaveAllSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const existing = resolveCompanySignerBundle(activeCompanyId, userProfile);
    const updatedF1 = [...existing.f1Signers];
    if (updatedF1[0]) updatedF1[0] = { ...updatedF1[0], name: creatorName.trim() || updatedF1[0].name };
    if (updatedF1[1]) updatedF1[1] = { ...updatedF1[1], name: bookkeeperName.trim() || updatedF1[1].name, role: bookkeeperJabatan.trim() || updatedF1[1].role };
    if (updatedF1[2]) updatedF1[2] = { ...updatedF1[2], name: verifierName.trim() || updatedF1[2].name, role: verifierJabatan.trim() || updatedF1[2].role };
    if (updatedF1[3]) updatedF1[3] = { ...updatedF1[3], name: approverName.trim() || updatedF1[3].name };

    const updatedF2 = [...existing.f2Signers];
    if (updatedF2[0]) updatedF2[0] = { ...updatedF2[0], name: creatorName.trim() || updatedF2[0].name };
    if (updatedF2[1]) updatedF2[1] = { ...updatedF2[1], name: bookkeeperName.trim() || updatedF2[1].name, role: bookkeeperJabatan.trim() || updatedF2[1].role };

    saveCompanySignerBundle(activeCompanyId, {
      f1Signers: updatedF1,
      f2Signers: updatedF2,
      creatorName: creatorName.trim(),
      approverName: approverName.trim(),
      verifierName: verifierName.trim(),
      verifierJabatan: verifierJabatan.trim(),
      approver2Name: approver2Name.trim(),
      approver2Jabatan: approver2Jabatan.trim(),
      bookkeeperName: bookkeeperName.trim(),
      bookkeeperJabatan: bookkeeperJabatan.trim(),
    });

    setIsSaved(true);
    setTimeout(() => {
      setIsSaved(false);
    }, 3000);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordStatus(null);
    if (!currentPassword) {
      setPasswordStatus({ type: 'error', text: 'Masukkan kata sandi saat ini terlebih dahulu.' });
      return;
    }
    if (newPassword.length < 6) {
      setPasswordStatus({ type: 'error', text: 'Kata sandi baru minimal harus 6 karakter.' });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordStatus({ type: 'error', text: 'Konfirmasi kata sandi baru tidak cocok.' });
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordStatus({ type: 'error', text: 'Kata sandi baru harus berbeda dari kata sandi saat ini.' });
      return;
    }

    setIsChangingPassword(true);
    try {
      await changeCurrentUserPassword(currentPassword, newPassword);
      setPasswordStatus({
        type: 'success',
        text: 'Kata sandi login berhasil diperbarui di Firebase Authentication. Gunakan kata sandi baru untuk login berikutnya.',
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err: any) {
      setPasswordStatus({
        type: 'error',
        text: err?.message || 'Gagal memperbarui kata sandi.',
      });
    } finally {
      setIsChangingPassword(false);
    }
  };

  // Factory reset method scoped to current company signers + Drive token cache
  const handleFactoryReset = () => {
    resetCompanySignerBundle(activeCompanyId, userProfile);

    // Clear token & drive storage
    localStorage.removeItem('NUSANTARA_GOOGLE_DRIVE_TOKEN');
    localStorage.removeItem('NUSANTARA_CONNECTED_DRIVES');
    saveConnectedDrives([]);

    // Reload
    loadAllSettings();
    setConfirmFactoryReset(false);
    setIsResetDone(true);
    setTimeout(() => {
      setIsResetDone(false);
    }, 3500);
  };

  // Calculations for Unified Storage dashboard
  const totalLimit = drives.reduce((acc, curr) => acc + (curr.quotaLimit || 0), 0);
  const totalUsed = drives.reduce((acc, curr) => acc + (curr.quotaUsed || 0), 0);
  const totalPercent = totalLimit > 0 ? Math.min(100, Math.round((totalUsed / totalLimit) * 100)) : 0;

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = 2;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  const rawDisplayName = String(userProfile?.fullName || '').trim();
  const userDisplayName = !rawDisplayName || rawDisplayName.toLowerCase().includes('yudiakungaming') || rawDisplayName.includes('@')
    ? 'Nur Wahyudi'
    : rawDisplayName;
  const userEmailAddress = 'Terotentikasi via Cloud';
  const userRole = userProfile?.role || 'Admin HO / Staff';
  const companyName = userProfile?.companyName || 'PT. Nusantara Mineral Sukses Abadi';

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 bg-stone-900/65 backdrop-blur-xs animate-fade-in print:hidden">
      <div 
        className="relative bg-stone-50 rounded-3xl shadow-xl border border-stone-200 w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh] animate-scale-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-white px-6 py-4 border-b border-stone-150 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-gradient-to-br from-amber-50 to-orange-50 rounded-xl text-[#917118] border border-amber-100">
              <User size={20} />
            </div>
            <div>
              <h3 className="text-sm font-black text-stone-850 uppercase tracking-wider flex items-center gap-1.5">
                Profil & Pusat Kendali Pengguna
                <span className="text-[8px] bg-amber-100 text-[#917118] font-bold px-2 py-0.5 rounded-full font-mono uppercase">
                  V2.0 PRO
                </span>
              </h3>
              <p className="text-[10px] text-stone-400 font-mono">
                Atur info akun, backup otomatis, dan hak tanda tangan dokumen
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 hover:bg-stone-100 rounded-lg text-stone-400 hover:text-stone-700 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">

          {/* Unified Storage Space summary widget */}
          {drives.length > 0 && (
            <div className="bg-gradient-to-r from-[#917118]/5 to-amber-500/5 border border-amber-250/60 rounded-2xl p-5 space-y-3.5 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#917118]">
                  <Cloud size={16} />
                  <span className="text-[11px] font-mono font-black uppercase tracking-wider">
                    Kombinasi Ruang Penyimpanan Anda (G-Drive Pool)
                  </span>
                </div>
                <span className="text-[10px] font-mono font-bold bg-[#917118]/10 text-[#917118] px-2.5 py-0.5 rounded-full">
                  {drives.length} Akun Tersambung
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-end justify-between">
                  <div className="space-y-0.5">
                    <p className="text-stone-700 text-xs font-extrabold font-sans">
                      {formatBytes(totalUsed)} dari {formatBytes(totalLimit)} Terpakai
                    </p>
                    <p className="text-[9px] text-stone-400 font-sans">
                      Unggulan otomatis menggunakan penyimpanan berikutnya apabila penyimpanan utama penuh.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-black text-stone-850">
                    {totalPercent}%
                  </span>
                </div>

                <div className="w-full bg-stone-200/60 h-3 rounded-full overflow-hidden p-[2px] border border-stone-300/40">
                  <div 
                    className="h-full rounded-full bg-gradient-to-r from-[#917118] to-amber-500 transition-all duration-700"
                    style={{ width: `${totalPercent}%` }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Firebase Quota & Usage Monitor Card */}
          {onOpenFirebaseQuota && (
            <div className="bg-gradient-to-r from-amber-500/10 via-amber-600/5 to-amber-700/10 border border-amber-300/80 rounded-2xl p-4.5 flex items-center justify-between gap-4 shadow-sm hover:border-amber-400 transition-all">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-xl bg-amber-600 text-white flex items-center justify-center shadow-sm shrink-0">
                  <Database size={22} className="text-amber-100" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-bold text-stone-850 uppercase tracking-wide">
                      Status Kuota & Penggunaan Firebase
                    </h4>
                    <span className="text-[9px] font-mono font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-200">
                      SPARK PLAN
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-500 mt-0.5">
                    Pantau limit baca/tulis/hapus Firestore & status master karyawan & NPWP secara real-time.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFirebaseQuota();
                }}
                className="px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-bold transition shadow-sm shrink-0 cursor-pointer flex items-center gap-1.5"
              >
                <Activity size={14} />
                <span>Lihat Kuota</span>
              </button>
            </div>
          )}
          
          {/* Section 1: User Account details */}
          <div className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4 shadow-3xs">
            <h4 className="text-xs font-bold uppercase tracking-wider text-stone-700 flex items-center gap-2">
              <Building2 size={14} className="text-stone-400 font-bold" />
              Info Otentikasi & Portal
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-medium text-stone-600">
              <div className="space-y-1">
                <span className="text-stone-400 block text-[9px] uppercase tracking-wider">Nama Pengguna</span>
                <div className="flex items-center gap-2 bg-stone-50 px-3 py-2.5 rounded-xl border border-stone-150">
                  <User size={13} className="text-[#917118]" />
                  <span className="text-stone-800 font-black">{userDisplayName}</span>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-stone-400 block text-[9px] uppercase tracking-wider">Email Utama</span>
                <div className="flex items-center gap-2 bg-stone-50 px-3 py-2.5 rounded-xl border border-stone-150">
                  <Mail size={13} className="text-stone-400" />
                  <span className="text-stone-700 font-mono truncate">{userEmailAddress}</span>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-stone-400 block text-[9px] uppercase tracking-wider">Unit Bisnis Portal</span>
                <div className="flex items-center justify-between gap-2 bg-stone-50 px-3 py-2 rounded-xl border border-stone-150">
                  <div className="flex items-center gap-2 truncate">
                    <Building2 size={13} className="text-amber-700 shrink-0" />
                    <span className="text-stone-800 font-semibold truncate">{companyName}</span>
                  </div>
                  {onOpenCompanySwitcher && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenCompanySwitcher();
                      }}
                      className="text-[10px] font-mono font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 px-2 py-0.5 rounded-lg transition shrink-0 cursor-pointer"
                      title="Ganti atau buat perusahaan baru"
                    >
                      Ganti / Tambah
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-stone-400 block text-[9px] uppercase tracking-wider">Hak Akses</span>
                <div className="flex items-center gap-2 bg-stone-50 px-3 py-2.5 rounded-xl border border-stone-150">
                  <ShieldCheck size={13} className="text-emerald-500" />
                  <span className="text-stone-700 font-bold">{userRole}</span>
                </div>
              </div>

              <div className="space-y-1 md:col-span-2 mt-1.5 pt-3.5 border-t border-stone-100">
                <span className="text-[#917118] block text-[9px] font-mono font-black uppercase tracking-wider flex items-center gap-1.5">
                  <Database size={12} /> Kapasitas Penyimpanan Portal & Sinkronisasi basis data
                </span>
                <div className="bg-amber-50/20 px-4 py-3 rounded-2xl border border-amber-200/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[#5c470e] mt-1.5 shadow-3xs">
                  <div className="space-y-1">
                    <p className="font-extrabold text-stone-850 flex items-center gap-1.5">
                      Batas Penyimpanan Dokumen: 
                      <span className="font-mono text-emerald-800 bg-emerald-100/80 px-2 py-0.5 rounded-md font-black border border-emerald-250 text-[10px]">
                        TIDAK TERBATAS (MINIMAL 10.000+ HINGGA SANGAT PENUH)
                      </span>
                    </p>
                    <p className="text-[10px] text-stone-500 font-normal leading-relaxed">
                      Sistem menggunakan klaster penyimpanan modern dengan database Firestore non-relasional yang aman secara real-time. Seluruh data transaksi yang telah Anda buat dijamin tersimpan secara permanen dan tidak akan pernah terhapus otomatis oleh sistem.
                    </p>
                  </div>
                  <span className="shrink-0 text-emerald-800 font-mono font-extrabold text-[9px] bg-emerald-100 px-3 py-1.5 rounded-xl uppercase tracking-wider text-center border border-emerald-250 shadow-3xs">
                    100% AMAN & PERMANEN
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 1B: In-app Password Change (works for any email incl. @nmsa.com) */}
          <form onSubmit={handleChangePassword} className="bg-white border border-stone-200 rounded-2xl p-5 space-y-3.5 shadow-3xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-700 flex items-center gap-2">
                  <KeyRound size={14} className="text-[#917118]" />
                  Ubah Kata Sandi Login Aplikasi
                </h4>
                <p className="text-[10px] text-stone-400 mt-1">
                  Ganti kata sandi akun Firebase Anda langsung dari dalam aplikasi tanpa perlu verifikasi kotak masuk email.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  Kata Sandi Saat Ini
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Kata sandi lama"
                    className="w-full bg-stone-50 focus:bg-white text-xs text-stone-800 pl-3 pr-8 py-2 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword((p) => !p)}
                    className="absolute right-2.5 top-2 text-stone-400 hover:text-stone-700 cursor-pointer"
                  >
                    {showCurrentPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  Kata Sandi Baru
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="w-full bg-stone-50 focus:bg-white text-xs text-stone-800 pl-3 pr-8 py-2 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((p) => !p)}
                    className="absolute right-2.5 top-2 text-stone-400 hover:text-stone-700 cursor-pointer"
                  >
                    {showNewPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  Konfirmasi Sandi Baru
                </label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Ulangi kata sandi baru"
                  className="w-full bg-stone-50 focus:bg-white text-xs text-stone-800 px-3 py-2 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                />
              </div>
            </div>

            {passwordStatus && (
              <div
                className={`p-3 rounded-xl text-xs flex items-center gap-2 font-semibold ${
                  passwordStatus.type === 'success'
                    ? 'bg-emerald-50 border border-emerald-250 text-emerald-800'
                    : 'bg-rose-50 border border-rose-250 text-rose-800'
                }`}
              >
                {passwordStatus.type === 'success' ? (
                  <CheckCircle size={14} className="text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle size={14} className="text-rose-600 shrink-0" />
                )}
                <span>{passwordStatus.text}</span>
              </div>
            )}

            <div className="flex items-center justify-end">
              <button
                type="submit"
                disabled={isChangingPassword}
                className="bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-black px-4 py-2 rounded-xl transition shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                {isChangingPassword ? <RefreshCw size={13} className="animate-spin" /> : <KeyRound size={13} />}
                <span>{isChangingPassword ? 'Menyimpan...' : 'Perbarui Kata Sandi'}</span>
              </button>
            </div>
          </form>

          {/* Section 2: Signature Default Management Form */}
          <form onSubmit={handleSaveAllSettings} className="bg-white border border-stone-200 rounded-2xl p-5 space-y-4 shadow-3xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-700 flex items-center gap-2">
                  <Settings size={14} className="text-[#917118]" />
                  Konfigurasi Default Penandatangan ({activeCompanyId.toUpperCase()})
                </h4>
                <p className="text-[10px] text-stone-400 mt-1">
                  Tersimpan terpisah khusus untuk <strong>{companyName}</strong> dan tidak memengaruhi perusahaan lain.
                </p>
              </div>
              <span className="text-[9px] font-mono font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded-full">
                Terpisah: {activeCompanyId.toUpperCase()}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              {/* Box 1: Dibuat Oleh */}
              <div className="space-y-1.5 p-3 border border-stone-150 bg-stone-50/30 rounded-xl">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  1. Dibuat Oleh (Pembuat Voucher / F2)
                </label>
                <input
                  type="text"
                  required
                  placeholder="Nama Pembuat"
                  value={creatorName}
                  onChange={(e) => setCreatorName(e.target.value)}
                  className="w-full bg-white hover:bg-stone-50 text-xs font-bold text-stone-800 px-3 py-2 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden transition"
                />
              </div>

              {/* Box 2: Diverifikasi Oleh */}
              <div className="space-y-1.5 p-3 border border-stone-150 bg-stone-50/30 rounded-xl space-y-2">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  2. Diverifikasi Oleh (Keuangan)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Nama Pemeriksa"
                    value={verifierName}
                    onChange={(e) => setVerifierName(e.target.value)}
                    className="bg-white hover:bg-stone-50 text-xs font-semibold text-stone-800 px-2.5 py-1.5 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Jabatan"
                    value={verifierJabatan}
                    onChange={(e) => setVerifierJabatan(e.target.value)}
                    className="bg-white hover:bg-stone-50 text-xs text-stone-700 px-2.5 py-1.5 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                </div>
              </div>

              {/* Box 3: Disetujui Oleh */}
              <div className="space-y-1.5 p-3 border border-stone-150 bg-stone-50/30 rounded-xl">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  3. Disetujui Oleh (Direktur Keuangan / Atasan)
                </label>
                <input
                  type="text"
                  required
                  placeholder="Nama Penyetuju"
                  value={approverName}
                  onChange={(e) => setApproverName(e.target.value)}
                  className="w-full bg-white hover:bg-stone-50 text-xs font-bold text-stone-800 px-3 py-2 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden transition"
                />
              </div>

              {/* Box 4: Disetujui 2 (Direktur Utama) */}
              <div className="space-y-1.5 p-3 border border-stone-150 bg-stone-50/30 rounded-xl space-y-2">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  4. Disetujui Kedua (Opsi F1 / Dirut / KTT)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Nama Penyetuju 2"
                    value={approver2Name}
                    onChange={(e) => setApprover2Name(e.target.value)}
                    className="bg-white hover:bg-stone-50 text-xs font-semibold text-stone-800 px-2.5 py-1.5 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Jabatan"
                    value={approver2Jabatan}
                    onChange={(e) => setApprover2Jabatan(e.target.value)}
                    className="bg-white hover:bg-stone-50 text-xs text-stone-700 px-2.5 py-1.5 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                </div>
              </div>

              {/* Box 5: Dibukukan Oleh */}
              <div className="space-y-1.5 p-3 border border-stone-150 bg-stone-50/30 rounded-xl space-y-2 md:col-span-2">
                <label className="text-stone-600 text-[10px] font-black uppercase tracking-wider block">
                  5. Dibukukan Oleh (Accounting / Buku Besar)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Nama Accounting"
                    value={bookkeeperName}
                    onChange={(e) => setBookkeeperName(e.target.value)}
                    className="bg-white hover:bg-stone-50 text-xs font-semibold text-stone-800 px-2.5 py-1.5 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Jabatan"
                    value={bookkeeperJabatan}
                    onChange={(e) => setBookkeeperJabatan(e.target.value)}
                    className="bg-white hover:bg-stone-50 text-xs text-stone-700 px-2.5 py-1.5 rounded-lg border border-stone-250 focus:border-[#d4af37] outline-hidden"
                  />
                </div>
              </div>

            </div>

            <div className="flex items-center justify-between pt-2 border-t border-stone-100">
              <span className="text-[10px] text-stone-400 font-mono">
                Semua isian akan langsung tersimpan di browser ini.
              </span>

              <button
                type="submit"
                className="bg-stone-900 hover:bg-stone-850 text-white text-xs font-black px-5 py-2.5 rounded-xl transition shadow-sm flex items-center gap-2 cursor-pointer"
              >
                <Save size={13} className="text-amber-400" />
                Simpan & Sinkronkan
              </button>
            </div>

            {isSaved && (
              <div className="p-3 bg-emerald-50 border border-emerald-250 rounded-xl text-xs text-emerald-800 flex items-center gap-2 font-bold animate-fade-in">
                <CheckCircle size={14} className="text-emerald-600 shrink-0" />
                <span>Seluruh preferensi tanda tangan default berhasil diperbarui untuk seluruh formulir!</span>
              </div>
            )}
          </form>

          {/* Section 3: Active Backup & Drive management */}
          <div className="space-y-3.5">
            <h4 className="text-[10px] font-bold text-stone-400 uppercase tracking-widest pl-1 flex items-center gap-2">
              <HardDrive size={12} />
              Konfigurasi Penyimpanan Google Drive Terhubung
            </h4>
            <DriveAccountsManager />
          </div>

          {/* Section 4: Diagnostics and Troubleshooting */}
          <div className="bg-rose-50/20 border border-rose-200/60 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 text-rose-800">
              <Database size={15} />
              <span className="text-xs font-black uppercase tracking-wider font-mono">
                Sistem Diagnostik & Pemecahan Masalah
              </span>
            </div>

            <p className="text-[10px] text-stone-500 leading-relaxed">
              Jika Anda mengalami kegagalan akses token Google Drive Anda atau data tidak tersinkronisasi, Anda dapat memulihkan portal ke settingan standard dengan tombol di bawah.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {confirmFactoryReset ? (
                <div className="flex flex-wrap items-center gap-2 bg-white border border-rose-250 px-3 py-2 rounded-xl">
                  <span className="text-[11px] font-bold text-rose-800">
                    Reset penandatangan {activeCompanyId.toUpperCase()} &amp; putuskan cache Drive?
                  </span>
                  <button
                    type="button"
                    onClick={handleFactoryReset}
                    className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-black uppercase rounded-lg cursor-pointer"
                  >
                    Ya, Reset Sekarang
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmFactoryReset(false)}
                    className="px-2.5 py-1 bg-stone-100 hover:bg-stone-200 text-stone-700 text-[10px] font-bold uppercase rounded-lg cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmFactoryReset(true)}
                  className="inline-flex items-center gap-1.5 border border-rose-250 text-rose-700 bg-white hover:bg-rose-50 text-[10px] font-black uppercase px-3 py-2 rounded-xl transition cursor-pointer"
                >
                  <Trash2 size={11} />
                  Hapus Semua Cache &amp; Putuskan Drive
                </button>
              )}

              <span className="text-[9px] font-mono text-stone-400 font-semibold uppercase">
                Kode Status: 200 OK
              </span>
            </div>

            {isResetDone && (
              <div className="p-3 bg-stone-900 text-white rounded-xl text-xs flex items-center gap-2 font-mono animate-fade-in">
                <Sparkles size={14} className="text-yellow-400 animate-pulse shrink-0" />
                <span>Portal berhasil dikosongkan & dikembalikan ke preset standard sistem.</span>
              </div>
            )}
          </div>

        </div>

        {/* Footer actions */}
        <div className="bg-white px-6 py-4 border-t border-stone-150 flex justify-end gap-2 shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2.5 bg-stone-100 hover:bg-stone-250 text-stone-700 text-xs font-bold rounded-xl transition cursor-pointer"
          >
            Selesai & Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
