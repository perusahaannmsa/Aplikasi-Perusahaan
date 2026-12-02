import React, { useState } from 'react';
import { AppTheme } from './ThemeSelectorModal';
import {
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Database,
  FileSpreadsheet,
  FolderSync,
  HardDrive,
  LogOut,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  Type,
  SlidersHorizontal,
  LayoutList,
  Zap,
  LayoutDashboard,
  Square,
} from 'lucide-react';
import { maskLockedAccountLabel, getStoredGoogleDriveToken, getActiveGoogleDriveAccount } from '../firebase';
import {
  DisplaySettings,
  DEFAULT_DISPLAY_SETTINGS,
  DisplayTextScale,
  DisplayDensity,
  VoucherListViewStyle,
  VoucherPageSize,
  CornerBorderStyle,
} from '../utils/displaySettings';

interface PengaturanViewProps {
  userProfile: any;
  authUser: any;
  theme: AppTheme;
  displaySettings: DisplaySettings;
  onUpdateDisplaySettings: (patch: Partial<DisplaySettings>) => void;
  onResetDisplaySettings: () => void;
  masterDriveEmail: string;
  onSelectTheme: (t: AppTheme) => void;
  onBackToDashboard: () => void;
  onOpenProfile: () => void;
  onOpenCompanyModal: () => void;
  onOpenThemeGallery: () => void;
  onOpenGoogleDrive: () => void;
  onOpenDriveStorage: () => void;
  onOpenDriveDeduplicate: () => void;
  onOpenDriveCleaner: () => void;
  onOpenFirebaseQuota: () => void;
  onOpenCloudModal: () => void;
  onOpenFirebaseMigration: () => void;
  onOpenExportImport: () => void;
  onOpenCleanFirestore: () => void;
  onLogout: () => void;
  onForceCloudSync?: () => void;
  isCloudSyncing?: boolean;
  submissionCount?: number;
}

const THEMES: Array<{
  id: AppTheme;
  label: string;
  desc: string;
  grad: string;
}> = [
  { id: 'classic', label: 'Classic', desc: 'Putih Emas Korporat', grad: 'linear-gradient(135deg, #ffffff 50%, #D4AF37 50%)' },
  { id: 'gold-dark', label: 'Gold Dark', desc: 'Hitam Elegan Emas', grad: 'linear-gradient(135deg, #07070a 50%, #fbbf24 50%)' },
  { id: 'emerald', label: 'Emerald', desc: 'Hijau Zamrud Segar', grad: 'linear-gradient(135deg, #f1f9f4 50%, #059669 50%)' },
  { id: 'slate', label: 'Slate', desc: 'Biru Gelap Modern', grad: 'linear-gradient(135deg, #03060f 50%, #06b6d4 50%)' },
  { id: 'sunset', label: 'Sunset', desc: 'Hangat Oranye Senja', grad: 'linear-gradient(135deg, #fff7ed 50%, #f97316 50%)' },
  { id: 'nordic', label: 'Nordic', desc: 'Minimalis Biru Es', grad: 'linear-gradient(135deg, #f8fafc 50%, #0284c7 50%)' },
  { id: 'cyberpunk', label: 'Synthwave', desc: 'Ungu Neon Modern', grad: 'linear-gradient(135deg, #110c1f 50%, #ec4899 50%)' },
  { id: 'cozy', label: 'Cozy', desc: 'Krem Hangat Kertas', grad: 'linear-gradient(135deg, #faf6f0 50%, #b45309 50%)' },
];

export const PengaturanView: React.FC<PengaturanViewProps> = ({
  userProfile,
  authUser,
  theme,
  displaySettings,
  onUpdateDisplaySettings,
  onResetDisplaySettings,
  masterDriveEmail,
  onSelectTheme,
  onBackToDashboard,
  onOpenProfile,
  onOpenCompanyModal,
  onOpenThemeGallery,
  onOpenGoogleDrive,
  onOpenDriveStorage,
  onOpenDriveDeduplicate,
  onOpenDriveCleaner,
  onOpenFirebaseQuota,
  onOpenCloudModal,
  onOpenFirebaseMigration,
  onOpenExportImport,
  onOpenCleanFirestore,
  onLogout,
  onForceCloudSync,
  isCloudSyncing = false,
  submissionCount,
}) => {
  const [openDisplayMenu, setOpenDisplayMenu] = useState<
    'tema' | 'scale' | 'density' | 'layout' | 'motion' | 'widgets' | 'corners' | null
  >(null);
  const activeThemeObj = THEMES.find((t) => t.id === theme) || THEMES[0];

  const toggleDisplayMenu = (
    key: 'tema' | 'scale' | 'density' | 'layout' | 'motion' | 'widgets' | 'corners'
  ) => {
    setOpenDisplayMenu((prev) => (prev === key ? null : key));
  };

  const hasCustomDisplaySettings =
    displaySettings.textScale !== DEFAULT_DISPLAY_SETTINGS.textScale ||
    displaySettings.density !== DEFAULT_DISPLAY_SETTINGS.density ||
    displaySettings.voucherViewStyle !== DEFAULT_DISPLAY_SETTINGS.voucherViewStyle ||
    displaySettings.voucherPageSize !== DEFAULT_DISPLAY_SETTINGS.voucherPageSize ||
    displaySettings.reduceMotion !== DEFAULT_DISPLAY_SETTINGS.reduceMotion ||
    displaySettings.showHeaderClock !== DEFAULT_DISPLAY_SETTINGS.showHeaderClock ||
    displaySettings.showHomeBanners !== DEFAULT_DISPLAY_SETTINGS.showHomeBanners ||
    displaySettings.showKpiSummary !== DEFAULT_DISPLAY_SETTINGS.showKpiSummary ||
    displaySettings.cornerStyle !== DEFAULT_DISPLAY_SETTINGS.cornerStyle;

  const textScaleLabel =
    displaySettings.textScale === 'small'
      ? 'Kecil (90%)'
      : displaySettings.textScale === 'large'
      ? 'Besar (110%)'
      : 'Normal (100%)';

  const densityLabel =
    displaySettings.density === 'compact'
      ? 'Ringkas (Compact)'
      : displaySettings.density === 'comfortable'
      ? 'Lega (Nyaman)'
      : 'Standar';

  const voucherViewStyleLabel =
    displaySettings.voucherViewStyle === 'cards'
      ? 'Selalu Kartu'
      : displaySettings.voucherViewStyle === 'table'
      ? 'Selalu Tabel'
      : 'Otomatis';

  const pageSizeLabel =
    displaySettings.voucherPageSize > 0 ? `${displaySettings.voucherPageSize} Baris` : 'Semua Data';

  const cornerStyleLabel =
    displaySettings.cornerStyle === 'sharp'
      ? 'Klasik Korporat (Tegas)'
      : displaySettings.cornerStyle === 'rounded'
      ? 'Modern Halus (Membulat)'
      : 'Ikuti Tema Aktif';

  const activeWidgetCount = [
    displaySettings.showHeaderClock,
    displaySettings.showHomeBanners,
    displaySettings.showKpiSummary,
  ].filter(Boolean).length;

  const rawFullName = String(userProfile?.fullName || '').trim();
  const fullName = !rawFullName || rawFullName.toLowerCase().includes('yudiakungaming') || rawFullName.includes('@')
    ? 'Nur Wahyudi'
    : rawFullName;
  const roleLabel = userProfile?.role || 'Divisi Keuangan HO';
  const email = 'Terotentikasi via Cloud';
  const companyCode =
    userProfile?.companyDetails?.code || userProfile?.companyId?.toUpperCase() || 'NMSA';
  const companyName =
    userProfile?.companyName || 'PT Nusantara Mineral Sukses Abadi';

  return (
    <div className="space-y-6 font-sans">
      {/* Top Bar */}
      <div className="bg-white rounded-2xl border border-stone-200 p-5 sm:p-6 shadow-3xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-200 text-xs font-bold transition cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span>Kembali ke Dashboard</span>
          </button>
          <h2 className="text-xl sm:text-2xl font-black text-stone-900 tracking-tight font-display">
            Pengaturan Akun &amp; Sistem
          </h2>
          <p className="text-xs sm:text-sm text-stone-500">
            Kelola profil pengguna, perusahaan aktif, tema tampilan, Google Drive, cadangan data, dan database Firebase.
          </p>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-black transition cursor-pointer shrink-0"
        >
          <LogOut size={15} />
          <span>Keluar dari Sesi (Logout)</span>
        </button>
      </div>

      {/* Account & Active Company Identity Card */}
      <div className="bg-white rounded-2xl border border-stone-200 p-5 sm:p-6 shadow-3xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-600 text-white font-black text-lg flex items-center justify-center shadow-3xs shrink-0">
              {fullName.substring(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-black text-stone-900 truncate">
                  {fullName}
                </h3>
                <span className="text-[11px] font-mono font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md">
                  {roleLabel}
                </span>
              </div>
              <p className="text-xs font-mono text-stone-500 truncate">{email}</p>
              <p className="text-xs text-stone-600">
                Perusahaan Aktif: <strong className="text-stone-900">{companyName}</strong> ({companyCode})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 border border-stone-200 text-xs font-bold text-stone-800 transition cursor-pointer"
            >
              <Settings size={14} />
              <span>Profil &amp; Storage</span>
            </button>
            <button
              type="button"
              onClick={onOpenCompanyModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-stone-950 text-xs font-black transition cursor-pointer"
            >
              <Building2 size={14} />
              <span>Ganti / Tambah Perusahaan ({companyCode})</span>
            </button>
          </div>
        </div>

        {/* Clear Separation: Portal/Firestore Account vs Google Drive Storage Account */}
        {(() => {
          const activeDriveTok = getStoredGoogleDriveToken(true);
          const activeDriveAcc = getActiveGoogleDriveAccount();
          const activeDriveEmail = activeDriveAcc?.email || masterDriveEmail;
          return (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-stone-100">
              <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200/80 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5">
                    <Database size={12} className="text-emerald-600" />
                    <span>Akun Login &amp; Database (Firestore)</span>
                  </div>
                  <p className="text-xs font-mono font-bold text-stone-900 truncate mt-1">
                    {email}
                  </p>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 shrink-0">
                  Aktif
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <Cloud size={12} className="text-amber-600" />
                    <span>Akun Penyimpanan Google Drive</span>
                  </div>
                  <p className="text-xs font-mono font-bold text-stone-900 truncate mt-1">
                    {activeDriveEmail || 'Belum Terhubung'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenGoogleDrive}
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-lg border transition cursor-pointer shrink-0 ${
                    activeDriveTok
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200'
                      : 'bg-amber-500 text-stone-950 border-amber-600 hover:bg-amber-600'
                  }`}
                >
                  {activeDriveTok ? 'Terhubung · Kelola' : 'Hubungkan Drive'}
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Section 1: Tampilan Aplikasi */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-xs font-mono font-bold text-stone-500 uppercase tracking-wider">
            Tampilan Aplikasi
          </h3>
          {hasCustomDisplaySettings && (
            <button
              type="button"
              onClick={onResetDisplaySettings}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-600 hover:text-stone-900 bg-stone-100 hover:bg-stone-200 px-2.5 py-1 rounded-lg border border-stone-200 transition cursor-pointer"
              title="Kembalikan seluruh pengaturan tampilan (kecuali tema) ke nilai standar"
            >
              <RotateCcw size={12} />
              <span>Reset Standar</span>
            </button>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-stone-200 shadow-3xs overflow-hidden divide-y divide-stone-150">
          {/* 1. Tema */}
          <div>
            <button
              type="button"
              onClick={() => toggleDisplayMenu('tema')}
              className="w-full p-4 hover:bg-stone-50 text-left transition cursor-pointer flex items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800 shrink-0">
                  <Palette size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-stone-900">Tema</h4>
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                      <span
                        className="w-3 h-3 rounded-full border border-stone-300 shrink-0"
                        style={{ background: activeThemeObj.grad }}
                      />
                      {activeThemeObj.label}
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Pilih palet warna tampilan aplikasi ({activeThemeObj.label} — {activeThemeObj.desc}).
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 shrink-0">
                <span className="hidden sm:inline text-[11px] font-mono">
                  {openDisplayMenu === 'tema' ? 'Tutup' : 'Pilih Tema'}
                </span>
                {openDisplayMenu === 'tema' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </button>

            {openDisplayMenu === 'tema' && (
              <div className="p-4 sm:p-5 border-t border-stone-150 bg-stone-50/40 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <p className="text-xs text-stone-500">
                    Klik salah satu tema di bawah ini untuk langsung menerapkannya, atau buka Galeri Tema untuk detail lengkap.
                  </p>
                  <button
                    type="button"
                    onClick={onOpenThemeGallery}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold transition cursor-pointer self-start sm:self-auto shrink-0"
                  >
                    <Sparkles size={14} className="text-amber-600" />
                    <span>Buka Galeri &amp; Detail Tema</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {THEMES.map((t) => {
                    const active = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onSelectTheme(t.id)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer flex items-center gap-2.5 ${
                          active
                            ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                            : 'bg-white hover:bg-stone-50 border-stone-200'
                        }`}
                      >
                        <span
                          className="w-6 h-6 rounded-full border border-stone-300 shrink-0"
                          style={{ background: t.grad }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-black text-stone-900 truncate">
                              {t.label}
                            </span>
                            {active && <Check size={13} className="text-amber-700 shrink-0" />}
                          </div>
                          <div className="text-[10px] text-stone-500 truncate">{t.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 2. Ukuran Huruf & Skala Tampilan */}
          <div>
            <button
              type="button"
              onClick={() => toggleDisplayMenu('scale')}
              className="w-full p-4 hover:bg-stone-50 text-left transition cursor-pointer flex items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-xl bg-sky-100 text-sky-800 shrink-0">
                  <Type size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-stone-900">Ukuran Huruf &amp; Skala Tampilan</h4>
                    <span className="text-[10px] font-mono font-bold text-stone-600">
                      · {textScaleLabel}
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Sesuaikan besar kecil teks dan proporsi antarmuka di layar (tidak memengaruhi ukuran cetak PDF/A4).
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 shrink-0">
                <span className="hidden sm:inline text-[11px] font-mono">
                  {openDisplayMenu === 'scale' ? 'Tutup' : 'Atur'}
                </span>
                {openDisplayMenu === 'scale' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </button>

            {openDisplayMenu === 'scale' && (
              <div className="p-4 sm:p-5 border-t border-stone-150 bg-stone-50/40 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'small', title: 'Kecil (90%)', desc: 'Muat lebih banyak kolom & data di layar laptop kecil.' },
                      { id: 'normal', title: 'Normal (100%)', desc: 'Ukuran huruf standar bawaan aplikasi.' },
                      { id: 'large', title: 'Besar (110%)', desc: 'Teks lebih besar & mudah dibaca di monitor lebar.' },
                    ] as Array<{ id: DisplayTextScale; title: string; desc: string }>
                  ).map((opt) => {
                    const active = displaySettings.textScale === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateDisplaySettings({ textScale: opt.id })}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                            : 'bg-white hover:bg-stone-50 border-stone-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-stone-900">{opt.title}</span>
                          {active && <Check size={14} className="text-amber-700 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-stone-500 mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 3. Kepadatan Tampilan */}
          <div>
            <button
              type="button"
              onClick={() => toggleDisplayMenu('density')}
              className="w-full p-4 hover:bg-stone-50 text-left transition cursor-pointer flex items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-xl bg-emerald-100 text-emerald-800 shrink-0">
                  <SlidersHorizontal size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-stone-900">Kepadatan Tampilan</h4>
                    <span className="text-[10px] font-mono font-bold text-stone-600">
                      · {densityLabel}
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Atur kerapatan jarak baris tabel Voucher, Buku Besar, dan rekap data agar lebih ringkas atau lebih lega.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 shrink-0">
                <span className="hidden sm:inline text-[11px] font-mono">
                  {openDisplayMenu === 'density' ? 'Tutup' : 'Atur'}
                </span>
                {openDisplayMenu === 'density' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </button>

            {openDisplayMenu === 'density' && (
              <div className="p-4 sm:p-5 border-t border-stone-150 bg-stone-50/40 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'compact', title: 'Ringkas (Compact)', desc: 'Baris tabel lebih rapat agar lebih banyak transaksi tampil sekaligus.' },
                      { id: 'normal', title: 'Standar', desc: 'Keseimbangan jarak baris dan kenyamanan baca bawaan.' },
                      { id: 'comfortable', title: 'Lega (Nyaman)', desc: 'Ruang antar baris lebih luas untuk pembacaan santai.' },
                    ] as Array<{ id: DisplayDensity; title: string; desc: string }>
                  ).map((opt) => {
                    const active = displaySettings.density === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateDisplaySettings({ density: opt.id })}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                            : 'bg-white hover:bg-stone-50 border-stone-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-stone-900">{opt.title}</span>
                          {active && <Check size={14} className="text-amber-700 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-stone-500 mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 4. Tata Letak Daftar Voucher */}
          <div>
            <button
              type="button"
              onClick={() => toggleDisplayMenu('layout')}
              className="w-full p-4 hover:bg-stone-50 text-left transition cursor-pointer flex items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-xl bg-indigo-100 text-indigo-800 shrink-0">
                  <LayoutList size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-stone-900">Tata Letak Daftar Voucher</h4>
                    <span className="text-[10px] font-mono font-bold text-stone-600 tabular-nums">
                      · {voucherViewStyleLabel} · {pageSizeLabel}
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Pilih tampilan daftar Voucher HO (Tabel vs Kartu) serta batas jumlah baris per halaman.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 shrink-0">
                <span className="hidden sm:inline text-[11px] font-mono">
                  {openDisplayMenu === 'layout' ? 'Tutup' : 'Atur'}
                </span>
                {openDisplayMenu === 'layout' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </button>

            {openDisplayMenu === 'layout' && (
              <div className="p-4 sm:p-5 border-t border-stone-150 bg-stone-50/40 space-y-4">
                <div className="space-y-2">
                  <label className="text-[11px] font-mono font-bold text-stone-600 uppercase tracking-wider block">
                    Mode Tampilan Daftar Voucher HO
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: 'auto', title: 'Otomatis (Responsif)', desc: 'Tabel di Komputer & Kartu di layar HP.' },
                        { id: 'cards', title: 'Selalu Kartu', desc: 'Tampilan kartu ringkas di semua ukuran layar.' },
                        { id: 'table', title: 'Selalu Tabel', desc: 'Tampilan tabel penuh termasuk di layar kecil.' },
                      ] as Array<{ id: VoucherListViewStyle; title: string; desc: string }>
                    ).map((opt) => {
                      const active = displaySettings.voucherViewStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateDisplaySettings({ voucherViewStyle: opt.id })}
                          className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                            active
                              ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                              : 'bg-white hover:bg-stone-50 border-stone-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-black text-stone-900">{opt.title}</span>
                            {active && <Check size={14} className="text-amber-700 shrink-0" />}
                          </div>
                          <p className="text-[11px] text-stone-500 mt-1">{opt.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-stone-200/70">
                  <label className="text-[11px] font-mono font-bold text-stone-600 uppercase tracking-wider block">
                    Jumlah Baris per Halaman (Paginasi)
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(
                      [
                        { id: 0, label: 'Semua Data', desc: 'Tampilkan seluruh hasil filter' },
                        { id: 20, label: '20 Baris', desc: 'Cepat & ringan' },
                        { id: 50, label: '50 Baris', desc: 'Seimbang' },
                        { id: 100, label: '100 Baris', desc: 'Daftar panjang' },
                      ] as Array<{ id: VoucherPageSize; label: string; desc: string }>
                    ).map((opt) => {
                      const active = displaySettings.voucherPageSize === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onUpdateDisplaySettings({ voucherPageSize: opt.id })}
                          className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                            active
                              ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                              : 'bg-white hover:bg-stone-50 border-stone-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-black text-stone-900 tabular-nums">{opt.label}</span>
                            {active && <Check size={13} className="text-amber-700 shrink-0" />}
                          </div>
                          <p className="text-[10px] text-stone-500 mt-0.5">{opt.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 5. Efek Animasi & Performa Ringan */}
          <div>
            <button
              type="button"
              onClick={() => toggleDisplayMenu('motion')}
              className="w-full p-4 hover:bg-stone-50 text-left transition cursor-pointer flex items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800 shrink-0">
                  <Zap size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-stone-900">Efek Animasi &amp; Performa Ringan</h4>
                    <span className="text-[10px] font-mono font-bold text-stone-600">
                      · {displaySettings.reduceMotion ? 'Mode Hemat / Ringan' : 'Animasi Penuh'}
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Kurangi efek animasi kilau, denyut, dan blur kaca agar lebih ringan dan hemat baterai.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 shrink-0">
                <span className="hidden sm:inline text-[11px] font-mono">
                  {openDisplayMenu === 'motion' ? 'Tutup' : 'Atur'}
                </span>
                {openDisplayMenu === 'motion' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </button>

            {openDisplayMenu === 'motion' && (
              <div className="p-4 sm:p-5 border-t border-stone-150 bg-stone-50/40">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onUpdateDisplaySettings({ reduceMotion: false })}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      !displaySettings.reduceMotion
                        ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                        : 'bg-white hover:bg-stone-50 border-stone-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-stone-900">Standar (Animasi Penuh)</span>
                      {!displaySettings.reduceMotion && <Check size={14} className="text-amber-700 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-stone-500 mt-1">
                      Menampilkan efek transisi halus, kilau tema, dan latar kaca secara penuh.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onUpdateDisplaySettings({ reduceMotion: true })}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      displaySettings.reduceMotion
                        ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                        : 'bg-white hover:bg-stone-50 border-stone-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-stone-900">Mode Hemat / Ringan</span>
                      {displaySettings.reduceMotion && <Check size={14} className="text-amber-700 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-stone-500 mt-1">
                      Menonaktifkan animasi dekoratif &amp; efek blur berat agar responsif di perangkat ringan.
                    </p>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 6. Tampilan Header & Widget Beranda */}
          <div>
            <button
              type="button"
              onClick={() => toggleDisplayMenu('widgets')}
              className="w-full p-4 hover:bg-stone-50 text-left transition cursor-pointer flex items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-xl bg-rose-100 text-rose-800 shrink-0">
                  <LayoutDashboard size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-stone-900">Tampilan Header &amp; Widget Beranda</h4>
                    <span className="text-[10px] font-mono font-bold text-stone-600 tabular-nums">
                      · {activeWidgetCount}/3 Widget Aktif
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Tampilkan atau sembunyikan jam realtime, banner pengingat bulanan, dan kartu ringkasan KPI beranda.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 shrink-0">
                <span className="hidden sm:inline text-[11px] font-mono">
                  {openDisplayMenu === 'widgets' ? 'Tutup' : 'Atur'}
                </span>
                {openDisplayMenu === 'widgets' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </button>

            {openDisplayMenu === 'widgets' && (
              <div className="p-4 sm:p-5 border-t border-stone-150 bg-stone-50/40 space-y-2.5">
                {[
                  {
                    key: 'showHeaderClock' as const,
                    title: 'Jam & Tanggal Realtime di Header',
                    desc: 'Menampilkan penunjuk waktu WIB pada bilah navigasi atas (layar tablet & desktop).',
                    enabled: displaySettings.showHeaderClock,
                  },
                  {
                    key: 'showHomeBanners' as const,
                    title: 'Banner Pengingat Bulanan & Agenda Kerja',
                    desc: 'Menampilkan strip pengingat tagihan rutin, DJP < Tgl 5, dan agenda jatuh tempo di atas beranda.',
                    enabled: displaySettings.showHomeBanners,
                  },
                  {
                    key: 'showKpiSummary' as const,
                    title: 'Kartu Statistik Ringkas (KPI) di Beranda',
                    desc: 'Menampilkan 3 kartu ringkasan total pengajuan, kas keluar, dan status bayar di atas tabel voucher.',
                    enabled: displaySettings.showKpiSummary,
                  },
                ].map((widget) => (
                  <div
                    key={widget.key}
                    className="p-3 rounded-xl bg-white border border-stone-200 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-black text-stone-900">{widget.title}</div>
                      <p className="text-[11px] text-stone-500 mt-0.5">{widget.desc}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={widget.enabled}
                      onClick={() => onUpdateDisplaySettings({ [widget.key]: !widget.enabled })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer shrink-0 border ${
                        widget.enabled
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
                          : 'bg-stone-100 hover:bg-stone-200 text-stone-700 border-stone-300'
                      }`}
                    >
                      {widget.enabled ? 'Tampil' : 'Tersembunyi'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 7. Gaya Sudut & Bingkai Kartu */}
          <div>
            <button
              type="button"
              onClick={() => toggleDisplayMenu('corners')}
              className="w-full p-4 hover:bg-stone-50 text-left transition cursor-pointer flex items-center justify-between gap-3.5"
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-xl bg-stone-100 text-stone-800 shrink-0">
                  <Square size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-black text-stone-900">Gaya Sudut &amp; Bingkai Kartu</h4>
                    <span className="text-[10px] font-mono font-bold text-stone-600">
                      · {cornerStyleLabel}
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Ubah bentuk kelengkungan sudut kartu &amp; panel aplikasi antara bawaan tema, tegas, atau membulat halus.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-xs font-bold text-stone-500 shrink-0">
                <span className="hidden sm:inline text-[11px] font-mono">
                  {openDisplayMenu === 'corners' ? 'Tutup' : 'Atur'}
                </span>
                {openDisplayMenu === 'corners' ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </div>
            </button>

            {openDisplayMenu === 'corners' && (
              <div className="p-4 sm:p-5 border-t border-stone-150 bg-stone-50/40">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'theme', title: 'Ikuti Tema Aktif', desc: 'Mengikuti gaya sudut & garis bawaan tema yang dipilih.' },
                      { id: 'sharp', title: 'Klasik Korporat (Tegas)', desc: 'Sudut lebih siku (8px) dengan garis bingkai tipis rapi.' },
                      { id: 'rounded', title: 'Modern Halus (Membulat)', desc: 'Sudut kartu ekstra membulat (26px) terasa lembut.' },
                    ] as Array<{ id: CornerBorderStyle; title: string; desc: string }>
                  ).map((opt) => {
                    const active = displaySettings.cornerStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateDisplaySettings({ cornerStyle: opt.id })}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                            : 'bg-white hover:bg-stone-50 border-stone-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-stone-900">{opt.title}</span>
                          {active && <Check size={14} className="text-amber-700 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-stone-500 mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Section 2: Google Drive & Backup */}
      <section className="space-y-3">
        <h3 className="text-xs font-mono font-bold text-stone-500 uppercase tracking-wider px-1">
          Penyimpanan Google Drive &amp; Backup Data
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <button
            type="button"
            onClick={onOpenDriveStorage}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-amber-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800 shrink-0">
              <HardDrive size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Buka Penyimpanan Google Drive</h4>
                <span className="text-[10px] font-mono text-emerald-700 font-bold">5 Folder Utama</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Lihat folder Absen, Voucher, Internal Memo, Pinjaman &amp; PPh 23 dari akun Google Drive terdaftar.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenGoogleDrive}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-amber-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-stone-100 text-stone-800 shrink-0">
              <Cloud size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Pengaturan Master Google Drive</h4>
                <span className="text-[10px] font-mono text-stone-400">24/7</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5 truncate">
                Status koneksi: {maskLockedAccountLabel(masterDriveEmail, 'Master Drive 24/7 Terkunci')}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenExportImport}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-amber-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-stone-100 text-stone-800 shrink-0">
              <FileSpreadsheet size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Ekspor / Impor Data (Backup)</h4>
                <span className="text-[10px] font-mono text-stone-400">JSON / ZIP</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Unduh arsip cadangan seluruh data atau pulihkan dari file JSON / ZIP.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenDriveDeduplicate}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-sky-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-sky-100 text-sky-800 shrink-0">
              <FolderSync size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Refresh &amp; Bersihkan Duplikat Drive</h4>
                <span className="text-[10px] font-mono text-stone-400">Sinkron</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Segarkan tautan folder Google Drive dan rapikan entri ganda secara otomatis.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenDriveCleaner}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-rose-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-rose-100 text-rose-800 shrink-0">
              <Trash2 size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Pembersih Folder Drive Terhapus</h4>
                <span className="text-[10px] font-mono text-stone-400">Pembersihan</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Hapus folder lampiran transaksi lama di Google Drive yang sudah dihapus di portal.
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* Section 3: Firebase & Cloud Sync */}
      <section className="space-y-3">
        <h3 className="text-xs font-mono font-bold text-stone-500 uppercase tracking-wider px-1">
          Database Firebase &amp; Layanan Awan
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {onForceCloudSync && (
            <button
              type="button"
              onClick={onForceCloudSync}
              disabled={isCloudSyncing}
              className="bg-white hover:bg-sky-50/70 rounded-2xl border border-sky-200 hover:border-sky-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5 disabled:opacity-60"
            >
              <div className="p-2.5 rounded-xl bg-sky-100 text-sky-800 shrink-0">
                <RefreshCw size={18} className={isCloudSyncing ? 'animate-spin' : ''} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-black text-stone-900">
                    {isCloudSyncing ? 'Menyinkronkan Voucher...' : 'Sinkronkan Voucher Semua Perangkat'}
                  </h4>
                  <span className="text-[10px] font-mono text-sky-700 font-bold">
                    {typeof submissionCount === 'number' ? `${submissionCount} Voucher` : 'Real-Time'}
                  </span>
                </div>
                <p className="text-xs text-stone-500 mt-0.5">
                  Unggah voucher lokal yang tertahan dan samakan data HP &amp; Komputer lewat Cloud Firestore.
                </p>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenFirebaseQuota}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-indigo-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-indigo-100 text-indigo-800 shrink-0">
              <Database size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Monitoring Kuota Firebase</h4>
                <span className="text-[10px] font-mono text-stone-400">Read / Write</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Pantau pemakaian baca-tulis Firestore harian dan paksa sinkronisasi cloud.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenCloudModal}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-amber-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-stone-100 text-stone-800 shrink-0">
              <Cloud size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Pusat Layanan Awan &amp; Integrasi</h4>
                <span className="text-[10px] font-mono text-stone-400">Cloud</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Sinkronisasi Firebase, ekspor-impor Google Sheets, dan integrasi SPPD.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenFirebaseMigration}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-amber-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-amber-100 text-amber-800 shrink-0">
              <ArrowLeftRight size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Salin / Migrasi Data Firebase</h4>
                <span className="text-[10px] font-mono text-stone-400">Multi-Akun</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Pindahkan atau duplikasi seluruh data transaksi &amp; master ke proyek Firebase lain.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenCleanFirestore}
            className="bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 hover:border-rose-400 p-4 text-left shadow-3xs transition cursor-pointer flex items-start gap-3.5"
          >
            <div className="p-2.5 rounded-xl bg-rose-100 text-rose-800 shrink-0">
              <Trash2 size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-black text-stone-900">Bersihkan Koleksi Tak Terpakai</h4>
                <span className="text-[10px] font-mono text-stone-400">Firestore</span>
              </div>
              <p className="text-xs text-stone-500 mt-0.5">
                Hapus dokumen sementara atau koleksi lama yang tidak lagi digunakan di Firestore.
              </p>
            </div>
          </button>
        </div>
      </section>
    </div>
  );
};
