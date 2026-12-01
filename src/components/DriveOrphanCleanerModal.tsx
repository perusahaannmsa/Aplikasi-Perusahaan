import React, { useState, useEffect, useMemo } from 'react';
import { 
  Trash2, 
  Search, 
  FolderSync, 
  AlertTriangle, 
  CheckCircle2, 
  Loader2, 
  X, 
  ExternalLink,
  Sparkles,
  RefreshCw,
  Calendar,
  Tag,
  User,
  FolderTree,
  FileText
} from 'lucide-react';
import { Submission } from '../types';
import { formatDateIndonesian } from '../utils';
import { 
  searchDriveFoldersByKeyword, 
  findOrphanedDriveFolders, 
  DriveFolderInfo,
  extractVoucherNumber 
} from '../utils/googleDriveCleaner';
import { deleteGoogleDriveFile } from '../firebase';

interface DriveOrphanCleanerModalProps {
  isOpen: boolean;
  onClose: () => void;
  submissions: Submission[];
}

export const DriveOrphanCleanerModal: React.FC<DriveOrphanCleanerModalProps> = ({
  isOpen,
  onClose,
  submissions
}) => {
  const [activeTab, setActiveTab] = useState<'quick_search' | 'auto_scan'>('quick_search');
  
  // Quick search state (default search for 1088 if user just asked about it)
  const [searchKeyword, setSearchKeyword] = useState('1088');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<DriveFolderInfo[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);

  // Auto scan state
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<string>('');
  const [orphanedFolders, setOrphanedFolders] = useState<DriveFolderInfo[]>([]);
  const [hasScanned, setHasScanned] = useState(false);
  const [orphanFilter, setOrphanFilter] = useState('');

  // Deletion state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Reset or run quick search on open
  useEffect(() => {
    if (isOpen) {
      setNotification(null);
      setConfirmDeleteId(null);
      setConfirmDeleteAll(false);
      if (searchKeyword && searchResults.length === 0) {
        handleQuickSearch();
      }
    }
  }, [isOpen]);

  const filteredOrphanedFolders = useMemo(() => {
    const q = orphanFilter.trim().toLowerCase();
    if (!q) return orphanedFolders;
    return orphanedFolders.filter((f) =>
      [
        f.name,
        f.transactionDate,
        f.jenisPengajuan,
        f.penerima,
        f.extractedKode,
        f.voucherNumber,
        f.folderPath,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q))
    );
  }, [orphanedFolders, orphanFilter]);

  if (!isOpen) return null;

  const findMatchedSubmission = (folder: DriveFolderInfo): Submission | undefined => {
    const vNum = folder.voucherNumber || extractVoucherNumber(folder.name);
    const normFolderKode = (folder.extractedKode || '').trim().toUpperCase();
    return submissions.find((s) => {
      const sClean = (s.kode || '').trim().toUpperCase().replace(/[\/\\?%*:|"<>.]/g, '-');
      if (normFolderKode && sClean === normFolderKode) return true;
      return Boolean(vNum && extractVoucherNumber(s.kode) === vNum);
    });
  };

  const handleQuickSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanKey = searchKeyword.trim();
    if (!cleanKey) return;

    setIsSearching(true);
    setSearchMessage(null);
    setNotification(null);
    setConfirmDeleteId(null);

    try {
      const results = await searchDriveFoldersByKeyword(cleanKey);
      setSearchResults(results);
      if (results.length === 0) {
        setSearchMessage(`Tidak ditemukan folder Google Drive yang mengandung kata kunci "${cleanKey}".`);
      } else {
        setSearchMessage(`Ditemukan ${results.length} folder yang cocok dengan "${cleanKey}".`);
      }
    } catch (err: any) {
      setNotification({
        type: 'error',
        text: `Gagal mencari folder di Google Drive: ${err?.message || 'Pastikan Google Drive sudah terhubung.'}`
      });
    } finally {
      setIsSearching(false);
    }
  };

  const handleStartAutoScan = async () => {
    setIsScanning(true);
    setNotification(null);
    setConfirmDeleteId(null);
    setConfirmDeleteAll(false);
    setOrphanFilter('');
    setScanProgress('Memulai pemindaian Google Drive...');

    try {
      const list = await findOrphanedDriveFolders(submissions, (msg) => {
        setScanProgress(msg);
      });
      setOrphanedFolders(list);
      setHasScanned(true);
      if (list.length === 0) {
        setNotification({
          type: 'success',
          text: 'Google Drive bersih! Tidak ditemukan folder transaksi terhapus yang tertinggal.'
        });
      }
    } catch (err: any) {
      setNotification({
        type: 'error',
        text: `Gagal memindai Google Drive: ${err?.message || 'Pastikan Google Drive terhubung.'}`
      });
    } finally {
      setIsScanning(false);
      setScanProgress('');
    }
  };

  const handleDeleteFolder = async (folder: DriveFolderInfo) => {
    setConfirmDeleteId(null);
    setDeletingId(folder.id);
    try {
      await deleteGoogleDriveFile(folder.id);
      
      // Update local states
      setSearchResults(prev => prev.filter(f => f.id !== folder.id));
      setOrphanedFolders(prev => prev.filter(f => f.id !== folder.id));

      setNotification({
        type: 'success',
        text: `Berhasil! Folder "${folder.name}" telah dipindahkan ke Sampah Google Drive.`
      });
    } catch (err: any) {
      setNotification({
        type: 'error',
        text: `Gagal menghapus folder "${folder.name}": ${err?.message || err}`
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteAllOrphaned = async () => {
    const targets = filteredOrphanedFolders.length > 0 ? filteredOrphanedFolders : orphanedFolders;
    if (targets.length === 0) return;

    setConfirmDeleteAll(false);
    setIsDeletingAll(true);
    let successCount = 0;
    let failCount = 0;
    const deletedIds = new Set<string>();

    for (const folder of targets) {
      try {
        await deleteGoogleDriveFile(folder.id);
        deletedIds.add(folder.id);
        successCount++;
      } catch (err) {
        console.warn(`Gagal menghapus folder ${folder.id}`, err);
        failCount++;
      }
    }

    setOrphanedFolders((prev) => prev.filter((f) => !deletedIds.has(f.id)));
    setIsDeletingAll(false);

    if (failCount === 0) {
      setNotification({
        type: 'success',
        text: `Selesai! ${successCount} folder transaksi terhapus berhasil dipindahkan ke Sampah Google Drive.`
      });
    } else {
      setNotification({
        type: 'info',
        text: `${successCount} folder berhasil dihapus, ${failCount} folder gagal.`
      });
    }
  };

  const renderFolderMetadata = (folder: DriveFolderInfo, matchedSub?: Submission) => {
    const tglDisplay = matchedSub?.tanggal
      ? formatDateIndonesian(matchedSub.tanggal)
      : folder.transactionDate;
    const jenisDisplay = matchedSub?.jenisPengajuan || folder.jenisPengajuan;
    const penerimaDisplay = matchedSub?.dibayarkanKepada || folder.penerima;
    const kodeDisplay = matchedSub?.kode || folder.extractedKode || (folder.voucherNumber ? `No. ${folder.voucherNumber}` : undefined);

    return (
      <div className="mt-1.5 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/80 font-medium">
            <Calendar size={11} className="text-amber-600 shrink-0" />
            <span>
              Tgl: {tglDisplay || 'Tidak diketahui'}
              {!matchedSub && folder.dateSource === 'modified_time' ? ' (Edit Drive)' : ''}
            </span>
          </span>

          {jenisDisplay ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-stone-100 text-stone-700 border border-stone-200 font-medium">
              <Tag size={11} className="text-stone-500 shrink-0" />
              <span>Jenis: {jenisDisplay}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-stone-50 text-stone-400 border border-stone-200/70">
              <Tag size={11} className="shrink-0" />
              <span>Jenis pengajuan tidak tercantum</span>
            </span>
          )}

          {penerimaDisplay && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 text-sky-800 border border-sky-200/80 font-medium">
              <User size={11} className="text-sky-600 shrink-0" />
              <span>Penerima: {penerimaDisplay}</span>
            </span>
          )}

          {kodeDisplay && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-stone-100 text-stone-700 border border-stone-200 font-mono">
              <FileText size={11} className="text-stone-500 shrink-0" />
              <span>{kodeDisplay}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-stone-400">
          {folder.folderPath && (
            <span className="inline-flex items-center gap-1 text-stone-500">
              <FolderTree size={10} className="text-stone-400 shrink-0" />
              <span>Lokasi: Voucher-APP / {folder.folderPath}</span>
            </span>
          )}
          <span className="font-mono truncate">ID: {folder.id}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-stone-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div 
        className="bg-white border border-stone-200 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden text-stone-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-stone-150 flex items-center justify-between bg-stone-50/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-100 border border-rose-200 text-rose-600 flex items-center justify-center shadow-3xs">
              <Trash2 size={18} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                Pembersih Folder Google Drive Transaksi Terhapus
              </h3>
              <p className="text-[11px] text-stone-500">
                Hapus folder di Google Drive yang transaksinya sudah dihapus dari aplikasi (contoh: No. 1088)
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab Selection */}
        <div className="px-5 pt-3 pb-2 border-b border-stone-150 flex items-center gap-2 bg-stone-50/40">
          <button
            type="button"
            onClick={() => {
              setActiveTab('quick_search');
              setConfirmDeleteId(null);
              setConfirmDeleteAll(false);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'quick_search'
                ? 'bg-amber-500 text-white shadow-3xs'
                : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <Search size={13} />
            <span>Cari Berdasarkan No. Voucher / Nama (Cepat)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('auto_scan');
              setConfirmDeleteId(null);
              setConfirmDeleteAll(false);
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'auto_scan'
                ? 'bg-amber-500 text-white shadow-3xs'
                : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            <FolderSync size={13} />
            <span>Pindai Otomatis Seluruh Folder Terhapus</span>
          </button>
        </div>

        {/* Notification Banner */}
        {notification && (
          <div className={`mx-5 mt-3 px-3.5 py-2.5 rounded-xl text-xs flex items-center gap-2 ${
            notification.type === 'success' ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' :
            notification.type === 'error' ? 'bg-rose-50 border border-rose-200 text-rose-800' :
            'bg-amber-50 border border-amber-200 text-amber-800'
          }`}>
            {notification.type === 'success' ? <CheckCircle2 size={15} className="text-emerald-600 shrink-0" /> :
             notification.type === 'error' ? <AlertTriangle size={15} className="text-rose-600 shrink-0" /> :
             <Sparkles size={15} className="text-amber-600 shrink-0" />}
            <span className="flex-1">{notification.text}</span>
            <button onClick={() => setNotification(null)} className="text-stone-400 hover:text-stone-600">
              <X size={13} />
            </button>
          </div>
        )}

        {/* Tab 1: Quick Search Content */}
        {activeTab === 'quick_search' && (
          <div className="p-5 flex-1 overflow-y-auto space-y-4">
            <form onSubmit={handleQuickSearch} className="space-y-2">
              <label className="text-xs font-semibold text-stone-700 block">
                Masukkan Nomor Voucher atau Nama yang ingin Dihapus dari Google Drive:
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={searchKeyword}
                    onChange={(e) => setSearchKeyword(e.target.value)}
                    placeholder="Contoh: 1088 atau BKK-NMSA-VII-26-1088 atau Rudiharto"
                    className="w-full pl-9 pr-3 py-2 text-xs border border-stone-250 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 outline-hidden font-mono"
                  />
                  <Search size={14} className="absolute left-3 top-2.5 text-stone-400" />
                </div>
                <button
                  type="submit"
                  disabled={isSearching || !searchKeyword.trim()}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 shadow-3xs transition cursor-pointer"
                >
                  {isSearching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                  <span>Cari di Drive</span>
                </button>
              </div>
              <p className="text-[11px] text-stone-400">
                Sistem akan mencari folder yang cocok langsung di Google Drive Anda beserta tanggal transaksi dan jenis pengajuannya.
              </p>
            </form>

            {searchMessage && (
              <p className="text-xs font-medium text-stone-600 bg-stone-50 border border-stone-200/80 px-3 py-2 rounded-lg">
                {searchMessage}
              </p>
            )}

            {/* Search Results List */}
            {searchResults.length > 0 && (
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-stone-500 uppercase tracking-wider block">
                  Folder Ditemukan di Google Drive ({searchResults.length})
                </span>

                <div className="divide-y divide-stone-150 border border-stone-200 rounded-xl overflow-hidden bg-white">
                  {searchResults.map((folder) => {
                    const isDeletingThis = deletingId === folder.id;
                    const isConfirmingThis = confirmDeleteId === folder.id;
                    const matchedSub = findMatchedSubmission(folder);
                    const isStillInApp = Boolean(matchedSub);

                    return (
                      <div key={folder.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-stone-50 transition">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-stone-800 break-all">
                              📁 {folder.name}
                            </span>
                            {isStillInApp ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                Ada di Aplikasi
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                                Sudah Dihapus di Aplikasi
                              </span>
                            )}
                          </div>
                          {renderFolderMetadata(folder, matchedSub)}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                          {folder.webViewLink && (
                            <a
                              href={folder.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-lg transition"
                              title="Buka di Google Drive"
                            >
                              <ExternalLink size={14} />
                            </a>
                          )}

                          {isConfirmingThis ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isDeletingThis}
                                onClick={() => handleDeleteFolder(folder)}
                                className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg transition cursor-pointer"
                              >
                                Ya, Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-semibold rounded-lg transition cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => setConfirmDeleteId(folder.id)}
                              className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-250 text-rose-700 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition cursor-pointer"
                            >
                              {isDeletingThis ? (
                                <Loader2 size={13} className="animate-spin text-rose-600" />
                              ) : (
                                <Trash2 size={13} className="text-rose-600" />
                              )}
                              <span>Hapus dari Drive</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Auto Scan Orphaned Folders */}
        {activeTab === 'auto_scan' && (
          <div className="p-5 flex-1 overflow-y-auto space-y-4">
            <div className="bg-amber-50/60 border border-amber-200/70 p-3.5 rounded-xl space-y-1">
              <h4 className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <Sparkles size={13} className="text-amber-600" />
                Pindai Otomatis Seluruh Folder Yatim (Orphaned Folders)
              </h4>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Fitur ini akan menyisir folder <strong>Voucher-APP</strong> di Google Drive Anda, lalu mendeteksi semua folder transaksi yang nomor vouchernya sudah <strong>tidak ada lagi di daftar aplikasi</strong> (subfolder lampiran seperti <em>Bukti Pembayaran</em> otomatis dikecualikan). Setiap item menampilkan <strong>tanggal transaksi, jenis pengajuan, penerima,</strong> serta <strong>lokasi folder Drive</strong> agar Anda yakin mana yang sudah terhapus.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={isScanning || isDeletingAll}
                onClick={handleStartAutoScan}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 shadow-3xs transition cursor-pointer"
              >
                {isScanning ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                <span>{hasScanned ? 'Pindai Ulang Google Drive' : 'Mulai Pindai Google Drive'}</span>
              </button>

              {orphanedFolders.length > 0 && !confirmDeleteAll && (
                <button
                  type="button"
                  disabled={isDeletingAll || isScanning}
                  onClick={() => setConfirmDeleteAll(true)}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 shadow-3xs transition cursor-pointer"
                >
                  {isDeletingAll ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  <span>
                    {orphanFilter.trim()
                      ? `Hapus Hasil Filter (${filteredOrphanedFolders.length} Folder)`
                      : `Hapus Semua (${orphanedFolders.length} Folder)`}
                  </span>
                </button>
              )}

              {orphanedFolders.length > 0 && confirmDeleteAll && (
                <div className="flex items-center gap-2 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-xl">
                  <span className="text-[11px] font-semibold text-rose-800">
                    Pindahkan {filteredOrphanedFolders.length} folder ke Sampah Drive?
                  </span>
                  <button
                    type="button"
                    disabled={isDeletingAll}
                    onClick={handleDeleteAllOrphaned}
                    className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Ya, Hapus
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAll(false)}
                    className="px-2.5 py-1 bg-white hover:bg-stone-100 border border-stone-200 text-stone-700 text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              )}
            </div>

            {isScanning && (
              <div className="p-4 bg-stone-50 border border-stone-200 rounded-xl space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
                  <Loader2 size={14} className="animate-spin text-amber-500" />
                  <span>Sedang memindai Google Drive...</span>
                </div>
                <p className="text-[11px] text-stone-500 font-mono">
                  {scanProgress}
                </p>
              </div>
            )}

            {hasScanned && !isScanning && orphanedFolders.length === 0 && (
              <div className="py-8 text-center space-y-1.5">
                <CheckCircle2 size={36} className="text-emerald-500 mx-auto" />
                <h4 className="text-xs font-bold text-stone-800">Semua Folder Google Drive Sinkron!</h4>
                <p className="text-[11px] text-stone-500 max-w-sm mx-auto">
                  Tidak ada folder transaksi di Google Drive yang datanya hilang atau sudah terhapus di aplikasi.
                </p>
              </div>
            )}

            {orphanedFolders.length > 0 && !isScanning && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-stone-500 uppercase tracking-wider">
                    Ditemukan {orphanedFolders.length} Folder Transaksi Terhapus
                  </span>
                  <span className="text-[10px] text-rose-600 font-semibold">
                    Tidak ditemukan di daftar voucher aktif
                  </span>
                </div>

                {orphanedFolders.length > 3 && (
                  <div className="relative">
                    <input
                      type="text"
                      value={orphanFilter}
                      onChange={(e) => setOrphanFilter(e.target.value)}
                      placeholder="Saring berdasarkan tanggal (misal: Juli 2026), jenis pengajuan, penerima, atau nomor voucher..."
                      className="w-full pl-8 pr-8 py-1.5 text-xs border border-stone-200 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 outline-hidden bg-stone-50/70"
                    />
                    <Search size={13} className="absolute left-2.5 top-2 text-stone-400" />
                    {orphanFilter && (
                      <button
                        type="button"
                        onClick={() => setOrphanFilter('')}
                        className="absolute right-2.5 top-2 text-stone-400 hover:text-stone-600"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                )}

                <div className="divide-y divide-stone-150 border border-stone-200 rounded-xl overflow-hidden bg-white max-h-80 overflow-y-auto">
                  {filteredOrphanedFolders.length === 0 ? (
                    <div className="p-6 text-center text-xs text-stone-500">
                      Tidak ada folder terhapus yang cocok dengan filter "{orphanFilter}".
                    </div>
                  ) : (
                    filteredOrphanedFolders.map((folder) => {
                      const isDeletingThis = deletingId === folder.id;
                      const isConfirmingThis = confirmDeleteId === folder.id;

                      return (
                        <div key={folder.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-stone-50 transition">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-stone-800 break-all">
                              📁 {folder.name}
                            </p>
                            {renderFolderMetadata(folder)}
                          </div>

                          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                            {folder.webViewLink && (
                              <a
                                href={folder.webViewLink}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-100 rounded-lg transition"
                                title="Buka di Google Drive"
                              >
                                <ExternalLink size={14} />
                              </a>
                            )}

                            {isConfirmingThis ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isDeletingThis || isDeletingAll}
                                  onClick={() => handleDeleteFolder(folder)}
                                  className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg transition cursor-pointer"
                                >
                                  Ya, Hapus
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2.5 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-semibold rounded-lg transition cursor-pointer"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isDeletingThis || isDeletingAll}
                                onClick={() => setConfirmDeleteId(folder.id)}
                                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-250 text-rose-700 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition cursor-pointer"
                              >
                                {isDeletingThis ? (
                                  <Loader2 size={13} className="animate-spin text-rose-600" />
                                ) : (
                                  <Trash2 size={13} className="text-rose-600" />
                                )}
                                <span>Hapus</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3 border-t border-stone-150 bg-stone-50/80 flex items-center justify-between">
          <p className="text-[11px] text-stone-500">
            Folder yang dihapus akan otomatis dipindahkan ke Sampah Google Drive.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-stone-600 hover:text-stone-800 hover:bg-stone-200/60 rounded-xl transition cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
