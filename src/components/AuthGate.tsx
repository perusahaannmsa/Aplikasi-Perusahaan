import React, { useState, useEffect } from 'react';
import { 
  getStoredFirebaseConfig, 
  saveAndInitializeFirebaseConfig, 
  isFirebaseConfigured,
  loginToFirebase,
  resetPasswordViaEmail,
  isNonDeliverableAuthEmail,
  loadSubmissionsFromFirestore,
  getUserProfileFromFirestore,
  switchToProductionDatabase,
  switchToAppletDatabase,
  getActiveFirebaseProjectId,
  consumePortalSessionExpiredNotice
} from '../firebase';
import { Submission } from '../types';
import { NusantaraLogo } from './NusantaraLogo';
import { Key, Lock, Mail, ShieldCheck, Database, Info, Loader2, RefreshCw, Eye, EyeOff, AlertTriangle, ExternalLink, CheckCircle2, ArrowLeft } from 'lucide-react';

interface AuthGateProps {
  onLoginSuccess: (user: any, initialData: Submission[]) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onLoginSuccess }) => {
  const [mode, setMode] = useState<'login' | 'reset' | 'config'>('login');
  const [isConfigured, setIsConfigured] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => getActiveFirebaseProjectId());
  const [isOperationNotAllowed, setIsOperationNotAllowed] = useState(false);

  // Form Fields - Login (kosong secara default agar tidak menampilkan alamat email secara terbuka)
  const [loginEmail, setLoginEmail] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState<string>('');

  // Form Fields - Firebase Config
  const [apiKey, setApiKey] = useState('');
  const [projectId, setProjectId] = useState('');
  const [authDomain, setAuthDomain] = useState('');
  const [storageBucket, setStorageBucket] = useState('');
  const [messagingSenderId, setMessagingSenderId] = useState('');
  const [appId, setAppId] = useState('');

  // Initial Check
  useEffect(() => {
    const ready = isFirebaseConfigured();
    setIsConfigured(ready);
    
    const config = getStoredFirebaseConfig();
    if (config) {
      setApiKey(config.apiKey || '');
      setProjectId(config.projectId || '');
      setAuthDomain(config.authDomain || '');
      setStorageBucket(config.storageBucket || '');
      setMessagingSenderId(config.messagingSenderId || '');
      setAppId(config.appId || '');
    }

    setMode('login');
    setActiveProjectId(getActiveFirebaseProjectId());

    const expiredNotice = consumePortalSessionExpiredNotice();
    if (expiredNotice) {
      setStatusMsg({ type: 'info', text: expiredNotice });
    }
  }, []);

  const handleSwitchToNmsaProd = () => {
    setIsLoading(true);
    setStatusMsg({ type: 'info', text: 'Mengalihkan ke database asli NMSA (pencatatan-voucher-perusahaan)...' });
    try {
      switchToProductionDatabase();
      const pid = getActiveFirebaseProjectId();
      setActiveProjectId(pid);
      setIsOperationNotAllowed(false);
      setIsConfigured(true);
      setStatusMsg({
        type: 'success',
        text: 'Berhasil beralih ke database pencatatan-voucher-perusahaan! Silakan masukkan email & sandi terdaftar Anda.'
      });
    } catch (e: any) {
      setStatusMsg({
        type: 'error',
        text: 'Gagal beralih database: ' + (e?.message || e)
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSwitchToApplet = () => {
    setIsLoading(true);
    setStatusMsg({ type: 'info', text: 'Mengalihkan ke database AI Studio...' });
    try {
      switchToAppletDatabase();
      const pid = getActiveFirebaseProjectId();
      setActiveProjectId(pid);
      setIsOperationNotAllowed(false);
      setIsConfigured(true);
      setStatusMsg({
        type: 'info',
        text: `Berhasil beralih ke database AI Studio (${pid}).`
      });
    } catch (e: any) {
      setStatusMsg({
        type: 'error',
        text: 'Gagal beralih database: ' + (e?.message || e)
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);

    if (!apiKey.trim() || !projectId.trim() || !appId.trim()) {
      setStatusMsg({
        type: 'error',
        text: 'Kolom API Key, Project ID, dan App ID wajib diisi.'
      });
      return;
    }

    const val = saveAndInitializeFirebaseConfig({
      apiKey: apiKey.trim(),
      projectId: projectId.trim(),
      authDomain: authDomain.trim(),
      storageBucket: storageBucket.trim(),
      messagingSenderId: messagingSenderId.trim(),
      appId: appId.trim()
    });

    if (val) {
      setIsConfigured(true);
      setStatusMsg({
        type: 'success',
        text: 'Parameter Firebase berhasil ditautkan! Silakan login menggunakan akun terdaftar Anda.'
      });
      setMode('login');
    } else {
      setIsConfigured(false);
      setStatusMsg({
        type: 'error',
        text: 'Inisialisasi Firebase gagal. Silakan verifikasi kembali kredensial Anda.'
      });
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);

    if (!loginEmail.trim() || !loginPassword.trim()) {
      setStatusMsg({
        type: 'error',
        text: 'Alamat E-Mail dan Kata Sandi wajib diisi.'
      });
      return;
    }

    if (!isFirebaseConfigured() && !isConfigured) {
      setStatusMsg({
        type: 'error',
        text: 'Koneksi database Cloud belum aktif. Silakan klik tombol Database di pojok kanan bawah terlebih dahulu.'
      });
      return;
    }

    setIsLoading(true);
    setStatusMsg({
      type: 'info',
      text: 'Memverifikasi kredensial terhadap akun terdaftar...'
    });

    try {
      const user = await loginToFirebase(loginEmail.trim(), loginPassword.trim());
      
      setStatusMsg({
        type: 'info',
        text: 'Autentikasi sukses! Mengimpor data transaksi aman dari cloud...'
      });

      const profile = await getUserProfileFromFirestore(user.uid);
      const companyId = profile?.companyId || 'nmsa';

      let cloudSubmissions: Submission[] = [];
      try {
        cloudSubmissions = await loadSubmissionsFromFirestore(companyId);
      } catch (err: any) {
        console.warn('Silent read rejection - possible permissions list', err);
      }
      
      setStatusMsg({
        type: 'success',
        text: `Sukses! Selamat datang kembali, ${profile?.fullName || 'Administrator HO'}.`
      });
      
      setTimeout(() => {
        onLoginSuccess(user, cloudSubmissions);
      }, 400);
    } catch (err: any) {
      const isInvalidCred = err?.code === 'auth/invalid-credential' || String(err?.message).includes('invalid-credential') || String(err?.message).includes('user-not-found') || String(err?.message).includes('wrong-password');
      const isOpNotAllowed = err?.code === 'auth/operation-not-allowed' || String(err?.message).includes('operation-not-allowed');

      if (isOpNotAllowed) {
        setIsOperationNotAllowed(true);
        setStatusMsg({
          type: 'error',
          text: `Metode Login Email & Sandi belum diaktifkan di Firebase Console untuk project "${activeProjectId}". Silakan aktifkan provider Email/Password atau beralih ke database asli.`
        });
      } else {
        setIsOperationNotAllowed(false);
        setStatusMsg({
          type: 'error',
          text: isInvalidCred
            ? 'Email atau Kata Sandi salah, atau akun tersebut belum didaftarkan di Firebase Authentication.'
            : (err.message || 'Gagal memverifikasi sesi akun Anda.')
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenResetMode = () => {
    setStatusMsg(null);
    setResetEmail(loginEmail.trim());
    setMode('reset');
  };

  const handleResetPassword = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const targetEmail = (mode === 'reset' ? resetEmail : loginEmail).trim();

    if (!targetEmail) {
      setStatusMsg({
        type: 'error',
        text: 'Masukkan alamat e-mail aktif yang terdaftar di Firebase Authentication.'
      });
      return;
    }

    if (isNonDeliverableAuthEmail(targetEmail)) {
      setStatusMsg({
        type: 'error',
        text: `Alamat "${targetEmail}" adalah email buatan tanpa kotak masuk (inbox), sehingga tautan reset tidak dapat terkirim via email. Gunakan alamat Gmail aktif yang terdaftar atau atur ulang kata sandi langsung di Firebase Console.`
      });
      return;
    }

    setIsLoading(true);
    setStatusMsg({
      type: 'info',
      text: `Mengirimkan tautan pemulihan kata sandi ke ${targetEmail}...`
    });

    try {
      await resetPasswordViaEmail(targetEmail);
      setStatusMsg({
        type: 'success',
        text: `Tautan pemulihan telah dikirim ke ${targetEmail}. Jika akun tersebut terdaftar dengan email aktif di Firebase Console, periksa Inbox atau folder Spam Anda.`
      });
    } catch (err: any) {
      const code = err?.code || '';
      const msg =
        code === 'auth/user-not-found'
          ? `Email "${targetEmail}" belum terdaftar di Firebase Authentication.`
          : code === 'auth/invalid-email'
          ? 'Format alamat e-mail tidak valid.'
          : err?.message || 'Gagal mengirim email reset kata sandi.';
      setStatusMsg({
        type: 'error',
        text: msg
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-900 flex flex-col justify-center items-center p-4 relative antialiased overflow-hidden">
      {/* Background Animated Gradient & Subtle Geometry Ornaments */}
      <div className="absolute inset-0 z-0 opacity-20 pointer-events-none bg-[radial-gradient(#d4af37_1px,transparent_1px)] [background-size:28px_28px]" />
      <div className="absolute -top-40 -right-40 w-96 h-96 bg-amber-500/10 rounded-full blur-3xl pointer-events-none animate-pulse" />
      <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-amber-600/10 rounded-full blur-3xl pointer-events-none" />
      
      <div className="relative z-10 w-full max-w-md bg-stone-950/90 backdrop-blur-xl border border-stone-800 shadow-2xl rounded-3xl overflow-hidden transition-all duration-300">
        
        {/* Top Gold Shimmer Border Header */}
        <div className="h-1.5 bg-gradient-to-r from-amber-600 via-[#D4AF37] to-amber-500 w-full" />

        {/* Banner header containing the brand */}
        <div className="bg-gradient-to-b from-stone-900 to-stone-950 px-6 pt-7 pb-6 text-center border-b border-stone-800/80 flex flex-col items-center justify-center space-y-3.5">
          
          {/* Logo container with enlarged image display */}
          <div className="w-full max-w-[320px] bg-stone-900/80 rounded-2xl p-4 flex items-center justify-center border border-stone-800 shadow-inner">
            <NusantaraLogo size="xl" className="w-full justify-center" />
          </div>

          <div className="space-y-1">
            <h2 className="text-amber-400 text-lg sm:text-xl font-black uppercase tracking-wider font-display">
              Aplikasi Voucher &amp; Keuangan HO
            </h2>
            <p className="text-stone-300 text-xs sm:text-sm font-semibold tracking-tight">
              PT. Nusantara Mineral Sukses Abadi
            </p>
          </div>
        </div>

        {/* Form area */}
        <div className="p-6 space-y-4">
          
          {/* Status Message Display */}
          {statusMsg && (
            <div className={`p-3.5 border rounded-2xl text-xs leading-relaxed space-y-2 font-medium ${
              statusMsg.type === 'success' ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200' :
              statusMsg.type === 'error' ? 'bg-rose-950/60 border-rose-700/60 text-rose-200' :
              'bg-amber-950/60 border-amber-700/60 text-amber-200'
            }`}>
              <div className="flex items-start gap-2.5">
                {isLoading && statusMsg.type === 'info' ? (
                  <Loader2 size={15} className="animate-spin text-amber-400 shrink-0 mt-0.5" />
                ) : statusMsg.type === 'success' ? (
                  <CheckCircle2 size={15} className="text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Info size={15} className="text-amber-400 shrink-0 mt-0.5" />
                )}
                <span className="flex-1">{statusMsg.text}</span>
              </div>

              {/* Special resolution panel for operation-not-allowed */}
              {statusMsg.type === 'error' && isOperationNotAllowed && (
                <div className="mt-2.5 p-3 bg-stone-900/90 border border-amber-500/40 rounded-xl space-y-2 text-stone-300">
                  <div className="flex items-start gap-2">
                    <AlertTriangle size={15} className="text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-[11px] leading-relaxed">
                      <strong className="text-amber-300 block font-bold">Catatan Konfigurasi:</strong>
                      Metode <strong>Email/Password</strong> belum diaktifkan di Firebase Console untuk project <code className="bg-stone-800 px-1 py-0.5 rounded text-[10px] font-mono text-amber-300">{activeProjectId}</code>.
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    {/* Switch to NMSA Production DB */}
                    {activeProjectId !== 'pencatatan-voucher-perusahaan' && (
                      <button
                        type="button"
                        onClick={handleSwitchToNmsaProd}
                        disabled={isLoading}
                        className="w-full py-2 px-3 bg-stone-800 hover:bg-stone-750 text-[#D4AF37] border border-amber-500/30 rounded-lg text-xs font-mono font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Database size={13} />
                        <span>Beralih ke Database Asli (pencatatan-voucher-perusahaan)</span>
                      </button>
                    )}

                    {/* Direct link to enable Email/Password in Console */}
                    <a
                      href={`https://console.firebase.google.com/project/${activeProjectId}/authentication/providers`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-1.5 px-3 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition text-center"
                    >
                      <ExternalLink size={12} />
                      <span>Buka Firebase Console untuk Aktifkan Provider ↗</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MODE 1: LOGIN FORM */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-[10px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                  ALAMAT E-MAIL
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-stone-500 pointer-events-none">
                    <Mail size={15} />
                  </span>
                  <input
                    type="email"
                    name="login-email-ho"
                    autoComplete="off"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="nama@gmail.com"
                    disabled={isLoading}
                    className="w-full pl-10 pr-4 py-2.5 bg-stone-900/90 border border-stone-800 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 text-stone-100 placeholder:text-stone-600 transition"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="block text-[10px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                    KATA SANDI
                  </label>
                  <button
                    type="button"
                    onClick={handleOpenResetMode}
                    className="text-[11px] text-amber-400 hover:text-amber-300 font-semibold transition hover:underline cursor-pointer"
                    title="Bantuan pemulihan kata sandi akun Firebase"
                  >
                    Lupa Sandi?
                  </button>
                </div>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-stone-500 pointer-events-none">
                    <Lock size={15} />
                  </span>
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    disabled={isLoading}
                    className="w-full pl-10 pr-10 py-2.5 bg-stone-900/90 border border-stone-800 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 text-stone-100 placeholder:text-stone-600 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-stone-500 hover:text-stone-300 transition cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-450 hover:to-amber-550 text-stone-950 font-black py-3 px-4 rounded-xl text-xs uppercase tracking-wider font-mono flex items-center justify-center gap-2 shadow-lg shadow-amber-500/10 transition-all active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 size={15} className="animate-spin text-stone-950" />
                    Memverifikasi Akun...
                  </>
                ) : (
                  <>
                    <ShieldCheck size={16} />
                    Masuk ke Sistem HO
                  </>
                )}
              </button>
            </form>
          )}

          {/* MODE 1B: PASSWORD RECOVERY HELPER */}
          {mode === 'reset' && (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setStatusMsg(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-stone-400 hover:text-amber-300 transition cursor-pointer"
                >
                  <ArrowLeft size={14} />
                  <span>Kembali ke Login</span>
                </button>
                <span className="text-[10px] font-mono font-bold text-amber-400 uppercase tracking-wider">
                  Pemulihan Sandi
                </span>
              </div>

              <div className="p-3 bg-stone-900/90 border border-stone-800 rounded-xl text-[11px] text-stone-300 leading-relaxed space-y-1.5">
                <p>
                  Email reset dari Firebase hanya masuk ke <strong className="text-amber-300">alamat email asli yang aktif</strong> (seperti Gmail) dan terdaftar di menu <strong>Authentication &rarr; Users</strong>.
                </p>
                <p className="text-stone-400">
                  Jika Anda menggunakan email buatan seperti <code className="text-amber-300 font-mono">@nmsa.com</code> tanpa kotak masuk, email tidak akan terkirim — silakan ubah sandi langsung lewat Firebase Console.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                  E-MAIL PEMULIHAN AKTIF (GMAIL / RESMI)
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center text-stone-500 pointer-events-none">
                    <Mail size={15} />
                  </span>
                  <input
                    type="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="Masukkan alamat Gmail aktif Anda..."
                    disabled={isLoading}
                    className="w-full pl-10 pr-4 py-2.5 bg-stone-900/90 border border-stone-800 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 text-stone-100 placeholder:text-stone-600 transition"
                  />
                </div>
              </div>

              {isNonDeliverableAuthEmail(resetEmail) && (
                <div className="p-3 bg-amber-950/50 border border-amber-500/40 rounded-xl text-[11px] text-amber-200 flex items-start gap-2">
                  <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Domain <strong className="font-mono">@nmsa.com</strong> tidak memiliki layanan surat masuk. Ganti dengan alamat Gmail aktif yang terdaftar atau gunakan tombol Firebase Console di bawah.
                  </span>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-amber-500 hover:bg-amber-450 text-stone-950 font-black py-2.5 px-4 rounded-xl text-xs uppercase tracking-wider font-mono flex items-center justify-center gap-2 transition disabled:opacity-60 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Mengirim Tautan Reset...</span>
                  </>
                ) : (
                  <>
                    <Mail size={14} />
                    <span>Kirim Link Reset ke Email</span>
                  </>
                )}
              </button>

              <a
                href={`https://console.firebase.google.com/project/${activeProjectId}/authentication/users`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-4 bg-stone-900 hover:bg-stone-850 text-stone-200 border border-stone-700 rounded-xl text-[11px] font-bold flex items-center justify-center gap-2 transition"
              >
                <ExternalLink size={13} className="text-amber-400" />
                <span>Reset Sandi Langsung di Firebase Console</span>
              </a>
            </form>
          )}

          {/* MODE 2: CONFIGURATION SETUP (ADMINISTRATOR) */}
          {mode === 'config' && (
            <form onSubmit={handleSaveConfig} className="space-y-3">
              <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl">
                <p className="text-[11px] leading-relaxed text-amber-200">
                  ⚠️ <strong>Konfigurasi Firebase Firestore:</strong> Atur parameter Web App SDK Firebase di bawah ini untuk menghubungkan aplikasi ke database perusahaan.
                </p>
              </div>

              <div className="space-y-1">
                <label className="block text-[9px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                  API Key (apiKey) *
                </label>
                <input
                  type="text"
                  required
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  className="w-full px-3 py-1.5 bg-stone-900 border border-stone-800 rounded-xl text-[11px] font-mono text-stone-200 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[9px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                  Project ID (projectId) *
                </label>
                <input
                  type="text"
                  required
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  placeholder="pencatatan-voucher-perusahaan"
                  className="w-full px-3 py-1.5 bg-stone-900 border border-stone-800 rounded-xl text-[11px] font-mono text-stone-200 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[9px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                  App ID (appId) *
                </label>
                <input
                  type="text"
                  required
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder="1:84739572917:web:2c846d847..."
                  className="w-full px-3 py-1.5 bg-stone-900 border border-stone-800 rounded-xl text-[11px] font-mono text-stone-200 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="block text-[9px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                    Auth Domain
                  </label>
                  <input
                    type="text"
                    value={authDomain}
                    onChange={(e) => setAuthDomain(e.target.value)}
                    placeholder="id.firebaseapp.com"
                    className="w-full px-3 py-1.5 bg-stone-900 border border-stone-800 rounded-xl text-[11px] font-mono text-stone-200 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[9px] font-mono font-bold text-stone-400 uppercase tracking-widest">
                    Storage Bucket
                  </label>
                  <input
                    type="text"
                    value={storageBucket}
                    onChange={(e) => setStorageBucket(e.target.value)}
                    placeholder="id.appspot.com"
                    className="w-full px-3 py-1.5 bg-stone-900 border border-stone-800 rounded-xl text-[11px] font-mono text-stone-200 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full bg-amber-500 hover:bg-amber-450 text-stone-950 font-bold py-2.5 px-4 rounded-xl text-xs uppercase tracking-wider font-mono flex items-center justify-center gap-1.5 shadow-md transition cursor-pointer"
              >
                <RefreshCw size={13} />
                Hubungkan &amp; Simpan Konfigurasi
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setStatusMsg(null);
                  const config = getStoredFirebaseConfig();
                  if (config) {
                    setApiKey(config.apiKey || '');
                    setProjectId(config.projectId || '');
                    setAuthDomain(config.authDomain || '');
                    setStorageBucket(config.storageBucket || '');
                    setMessagingSenderId(config.messagingSenderId || '');
                    setAppId(config.appId || '');
                  }
                }}
                className="w-full bg-stone-900 hover:bg-stone-850 text-stone-400 border border-stone-800 font-bold py-2 px-4 rounded-xl text-xs uppercase tracking-wider font-mono text-center transition block cursor-pointer"
              >
                Kembali ke Login
              </button>
            </form>
          )}

        </div>

        {/* Footer brand details */}
        <div className="bg-stone-900/80 px-6 py-3.5 border-t border-stone-800/80 text-center flex items-center justify-between gap-2 text-[10px] font-mono text-stone-500">
          <div className="flex items-center gap-1.5 select-none text-left">
            <Key size={12} className="text-amber-400 shrink-0" />
            <span>Otorisasi Keamanan HO</span>
          </div>

          <button
            type="button"
            onClick={() => {
              if (mode === 'config') {
                setMode('login');
                const config = getStoredFirebaseConfig();
                if (config) {
                  setApiKey(config.apiKey || '');
                  setProjectId(config.projectId || '');
                  setAuthDomain(config.authDomain || '');
                  setStorageBucket(config.storageBucket || '');
                  setMessagingSenderId(config.messagingSenderId || '');
                  setAppId(config.appId || '');
                }
              } else {
                setMode('config');
              }
              setStatusMsg(null);
            }}
            className="flex items-center gap-1 px-2.5 py-1 text-[9px] font-bold font-mono uppercase tracking-wider text-stone-400 hover:text-amber-300 bg-stone-900 border border-stone-800 rounded-lg hover:border-stone-700 transition cursor-pointer"
            title="Kelola Parameter Koneksi Database Firebase"
          >
            <Database size={11} />
            <span>{mode === 'config' ? 'Batal' : 'Database'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
