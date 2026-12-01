import { executeDriveApiWithAutoRefresh, deleteGoogleDriveFile, ensureValidDriveToken, getStoredGoogleDriveToken } from '../firebase';
import { Submission } from '../types';
import { getStandardDriveFolderName, getLegacyDriveFolderName } from '../utils';

export interface DriveFolderInfo {
  id: string;
  name: string;
  parents?: string[];
  modifiedTime?: string;
  webViewLink?: string;
  extractedKode?: string;
  voucherNumber?: string;
  jenisPengajuan?: string;
  penerima?: string;
  transactionDate?: string;
  dateSource?: 'folder_path' | 'modified_time';
  folderPath?: string;
  isOrphaned?: boolean;
}

/**
 * Ekstrak ID file Google Drive dari URL (format /file/d/ID, /folders/ID, atau ?id=ID)
 */
const extractDriveIdFromUrl = (url?: string): string | null => {
  if (!url || typeof url !== 'string') return null;
  const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) return dMatch[1];
  const fMatch = url.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (fMatch && fMatch[1]) return fMatch[1];
  const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) return idMatch[1];
  return null;
};

/**
 * Hindari menghapus folder struktural seperti Voucher-APP, Tahun (2026), Bulan (7. Juli), atau Tanggal (3)
 */
const isStructuralFolderName = (name?: string): boolean => {
  const n = (name || '').trim();
  if (!n) return true;
  const lower = n.toLowerCase();
  if (lower === 'voucher-app' || lower === 'my drive' || lower === 'drive saya') return true;
  if (lower === 'nmsa' || lower === 'ipn' || lower === 'nh' || lower === 'petty cash' || lower === 'sppd' || lower === 'absensi' || lower === 'npwp' || lower === 'pinjaman') return true;
  if (/^20\d{2}$/.test(n)) return true;
  if (/^\d{1,2}$/.test(n)) return true;
  if (/^\d{1,2}\.\s*(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)$/i.test(n)) return true;
  return false;
};

/**
 * Subfolder lampiran di dalam folder transaksi (TIDAK BOLEH dianggap sebagai folder transaksi terpisah)
 */
const isSubAssetFolderName = (name?: string): boolean => {
  const n = (name || '').trim().toLowerCase();
  if (!n) return true;
  return (
    n === 'bukti pembayaran' ||
    n === 'bukti transfer' ||
    n === 'bukti bayar' ||
    n === 'lampiran' ||
    n === 'dokumen' ||
    n === 'attachments' ||
    n === 'f1' ||
    n === 'f2'
  );
};

/**
 * Memastikan folder benar-benar folder transaksi (mengandung pola kode voucher atau "Pembayaran-")
 */
const isTransactionFolderCandidate = (name?: string): boolean => {
  const n = (name || '').trim();
  if (!n || isStructuralFolderName(n) || isSubAssetFolderName(n)) return false;
  const lower = n.toLowerCase();
  return (
    lower.includes('pembayaran-') ||
    /^(bkk|bkm|inv|sppd|ho|pc)-/i.test(n) ||
    /^\d{3,6}\s*-\s*(bkk|bkm|inv|pembayaran)/i.test(n)
  );
};

const parseTransactionFolderMetadata = (folderName: string): {
  extractedKode?: string;
  voucherNumber?: string;
  jenisPengajuan?: string;
  penerima?: string;
} => {
  const name = (folderName || '').trim();
  const vNum = extractVoucherNumber(name) || undefined;
  const kodeMatch =
    name.match(/([A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+-\d+-\d+)/i) ||
    name.match(/([A-Z0-9]+-[A-Z0-9]+-\d+)/i);
  const extractedKode = kodeMatch ? kodeMatch[1].toUpperCase() : undefined;

  let jenisPengajuan: string | undefined;
  let penerima: string | undefined;

  const pembMatch = name.match(/pembayaran-(.+)$/i);
  if (pembMatch && pembMatch[1]) {
    const rest = pembMatch[1].trim();
    const plusIdx = rest.indexOf('+');
    if (plusIdx >= 0) {
      jenisPengajuan = rest.slice(0, plusIdx).trim() || undefined;
      penerima = rest.slice(plusIdx + 1).trim() || undefined;
    } else if (rest) {
      jenisPengajuan = rest;
    }
  } else if (extractedKode) {
    const afterKode = name
      .replace(new RegExp(`^.*?${extractedKode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*-?\\s*`, 'i'), '')
      .trim();
    if (afterKode) {
      const parts = afterKode.split(/\s*[+-]\s*/).filter(Boolean);
      if (parts.length >= 2) {
        jenisPengajuan = parts[0];
        penerima = parts.slice(1).join(' - ');
      } else {
        jenisPengajuan = afterKode;
      }
    }
  }

  return { extractedKode, voucherNumber: vNum, jenisPengajuan, penerima };
};

const formatDateIndonesianSimple = (iso?: string): string | undefined => {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
};

const resolveFoldersHierarchy = async (
  rawFolders: any[],
  token: string
): Promise<DriveFolderInfo[]> => {
  const metaCache = new Map<string, { id: string; name: string; parents?: string[] } | null>();

  const fetchMeta = async (id: string) => {
    if (metaCache.has(id)) return metaCache.get(id)!;
    try {
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${id}?supportsAllDrives=true&fields=id,name,parents`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        metaCache.set(id, null);
        return null;
      }
      const data = await res.json();
      const val = data?.id ? { id: data.id, name: data.name || '', parents: data.parents } : null;
      metaCache.set(id, val);
      return val;
    } catch {
      metaCache.set(id, null);
      return null;
    }
  };

  const results: DriveFolderInfo[] = [];

  for (const f of rawFolders) {
    const ancestors: string[] = [];
    let parentTxName: string | undefined;
    let curParents: string[] | undefined = f.parents;

    for (let depth = 0; depth < 5 && Array.isArray(curParents) && curParents.length > 0; depth++) {
      const pid = curParents[0];
      if (!pid) break;
      const pMeta = await fetchMeta(pid);
      if (!pMeta || !pMeta.name) break;
      const lowerName = pMeta.name.trim().toLowerCase();
      if (lowerName === 'voucher-app' || lowerName === 'my drive' || lowerName === 'drive saya') {
        break;
      }
      if (depth === 0 && isSubAssetFolderName(f.name) && isTransactionFolderCandidate(pMeta.name)) {
        parentTxName = pMeta.name;
      }
      ancestors.unshift(pMeta.name.trim());
      curParents = pMeta.parents;
    }

    let yearStr: string | undefined;
    let monthNameStr: string | undefined;
    let dayStr: string | undefined;

    for (const seg of ancestors) {
      if (/^20\d{2}$/.test(seg)) {
        yearStr = seg;
      } else {
        const mMatch = seg.match(/^\d{1,2}\.\s*(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)$/i);
        if (mMatch && mMatch[1]) {
          monthNameStr = mMatch[1].charAt(0).toUpperCase() + mMatch[1].slice(1).toLowerCase();
        } else if (/^\d{1,2}$/.test(seg) && Number(seg) >= 1 && Number(seg) <= 31) {
          dayStr = String(Number(seg));
        }
      }
    }

    let transactionDate: string | undefined;
    let dateSource: 'folder_path' | 'modified_time' | undefined;
    if (monthNameStr && yearStr) {
      transactionDate = dayStr ? `${dayStr} ${monthNameStr} ${yearStr}` : `${monthNameStr} ${yearStr}`;
      dateSource = 'folder_path';
    } else if (f.modifiedTime) {
      transactionDate = formatDateIndonesianSimple(f.modifiedTime);
      if (transactionDate) dateSource = 'modified_time';
    }

    const parsedSelf = parseTransactionFolderMetadata(f.name || '');
    const parsedParent = parentTxName ? parseTransactionFolderMetadata(parentTxName) : {};

    results.push({
      id: f.id,
      name: f.name,
      parents: f.parents,
      modifiedTime: f.modifiedTime,
      webViewLink: f.webViewLink,
      extractedKode: parsedSelf.extractedKode || parsedParent.extractedKode,
      voucherNumber: parsedSelf.voucherNumber || parsedParent.voucherNumber,
      jenisPengajuan: parsedSelf.jenisPengajuan || parsedParent.jenisPengajuan,
      penerima: parsedSelf.penerima || parsedParent.penerima,
      transactionDate,
      dateSource,
      folderPath: ancestors.length > 0 ? ancestors.join(' / ') : undefined,
    });
  }

  return results;
};

/**
 * Ekstrak nomor voucher atau sequence numerik dari kode / nama folder
 * Contoh: "BKK-NMSA/VII/26/1088" -> "1088"
 * Contoh: "BKK-NMSA-VII-26-1088 - Pembayaran-Biaya..." -> "1088"
 */
export const extractVoucherNumber = (str?: string): string | null => {
  if (!str) return null;
  const match = str.match(/(\d{3,6})(?:\s*[-+]|\s*$|\s*\))/);
  if (match && match[1]) return match[1];
  const allNums = str.match(/\d{3,6}/g);
  if (allNums && allNums.length > 0) return allNums[allNums.length - 1];
  return null;
};

const collectFileUrls = (sub: Partial<Submission>): string[] => {
  const urls: string[] = [];
  if (Array.isArray(sub.googleDriveFiles)) {
    sub.googleDriveFiles.forEach((f) => {
      if (f?.url) urls.push(f.url);
    });
  }
  if (sub.buktiPembayaran?.url) urls.push(sub.buktiPembayaran.url);
  if (sub.googleDriveFileUrl) urls.push(sub.googleDriveFileUrl);
  return Array.from(new Set(urls));
};

/**
 * Mencari seluruh kandidat folder Google Drive yang sesuai dengan data transaksi pengajuan (Submission)
 */
export const findAllDriveFoldersForSubmission = async (
  sub: Partial<Submission>
): Promise<{ id: string; name: string }[]> => {
  return executeDriveApiWithAutoRefresh(async (token) => {
    const matchedMap = new Map<string, { id: string; name: string }>();

    // 1. Cek langsung via sub.googleDriveFolderId jika sudah tersimpan
    if (sub.googleDriveFolderId) {
      try {
        const res = await fetch(
          `https://www.googleapis.com/drive/v3/files/${sub.googleDriveFolderId}?supportsAllDrives=true&fields=id,name,mimeType,trashed`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (res.status === 401) throw new Error('UNAUTHORIZED_401');
        if (res.ok) {
          const data = await res.json();
          if (data && data.mimeType === 'application/vnd.google-apps.folder' && !data.trashed && !isStructuralFolderName(data.name)) {
            matchedMap.set(data.id, { id: data.id, name: data.name });
          }
        }
      } catch (e: any) {
        if (String(e?.message).includes('UNAUTHORIZED_401')) throw e;
      }
    }

    // 2. Cek via parent dari file lampiran yang sudah terunggah ke Drive (F1, F2, Bukti Bayar)
    const fileUrls = collectFileUrls(sub);
    for (const url of fileUrls) {
      const driveFileId = extractDriveIdFromUrl(url);
      if (driveFileId) {
        try {
          const fileRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${driveFileId}?supportsAllDrives=true&fields=id,name,mimeType,parents,trashed`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (fileRes.status === 401) throw new Error('UNAUTHORIZED_401');
          if (fileRes.ok) {
            const fileData = await fileRes.json();
            if (fileData?.mimeType === 'application/vnd.google-apps.folder' && !fileData.trashed && !isStructuralFolderName(fileData.name)) {
              matchedMap.set(fileData.id, { id: fileData.id, name: fileData.name });
            } else if (Array.isArray(fileData.parents) && fileData.parents.length > 0) {
              for (const parentId of fileData.parents) {
                const parentRes = await fetch(
                  `https://www.googleapis.com/drive/v3/files/${parentId}?supportsAllDrives=true&fields=id,name,mimeType,trashed`,
                  { headers: { Authorization: `Bearer ${token}` } }
                );
                if (parentRes.ok) {
                  const parentData = await parentRes.json();
                  if (parentData && parentData.mimeType === 'application/vnd.google-apps.folder' && !parentData.trashed && !isStructuralFolderName(parentData.name)) {
                    matchedMap.set(parentData.id, { id: parentData.id, name: parentData.name });
                  }
                }
              }
            }
          }
        } catch (e: any) {
          if (String(e?.message).includes('UNAUTHORIZED_401')) throw e;
        }
      }
    }

    // 3. Cari berdasarkan nama folder standar dan kode voucher
    const standardName = getStandardDriveFolderName(sub as any);
    const legacyName = getLegacyDriveFolderName(sub as any);
    const cleanKode = (sub.kode || '').trim().replace(/[\/\\?%*:|"<>.]/g, '-');
    const vNum = extractVoucherNumber(sub.kode);
    const penerimaPrefix = (sub.dibayarkanKepada || '').trim().toLowerCase().slice(0, 5);

    // 3A. Cari exact standard name
    if (standardName && !isStructuralFolderName(standardName)) {
      const qStd = `name = '${standardName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const resStd = await fetch(
        `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(qStd)}&fields=files(id,name)&pageSize=20`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (resStd.status === 401) throw new Error('UNAUTHORIZED_401');
      if (resStd.ok) {
        const dStd = await resStd.json();
        (dStd.files || []).forEach((f: any) => {
          if (f?.id && !isStructuralFolderName(f.name)) matchedMap.set(f.id, { id: f.id, name: f.name });
        });
      }
    }

    // 3B. Cari berdasarkan clean kode voucher (contoh: BKK-NMSA-VII-26-1088)
    if (cleanKode && cleanKode.length >= 4 && cleanKode.toUpperCase() !== 'HO') {
      const qKode = `name contains '${cleanKode.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const resKode = await fetch(
        `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(qKode)}&fields=files(id,name)&pageSize=20`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (resKode.status === 401) throw new Error('UNAUTHORIZED_401');
      if (resKode.ok) {
        const dKode = await resKode.json();
        (dKode.files || []).forEach((f: any) => {
          if (f?.id && !isStructuralFolderName(f.name)) matchedMap.set(f.id, { id: f.id, name: f.name });
        });
      }
    }

    // 3C. Cari berdasarkan nomor voucher numerik (contoh: 1088)
    if (vNum && vNum.length >= 3) {
      const qNum = `name contains '${vNum}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const resNum = await fetch(
        `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(qNum)}&fields=files(id,name)&pageSize=30`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (resNum.status === 401) throw new Error('UNAUTHORIZED_401');
      if (resNum.ok) {
        const dNum = await resNum.json();
        const numBoundary = new RegExp(`(^|[^0-9])${vNum}([^0-9]|$)`);
        (dNum.files || []).forEach((f: any) => {
          if (!f?.id || isStructuralFolderName(f.name)) return;
          const fLower = (f.name || '').toLowerCase();
          if (!numBoundary.test(fLower)) return;
          const matchesKode = cleanKode && cleanKode.length >= 4 && fLower.includes(cleanKode.toLowerCase());
          const matchesRecipient = penerimaPrefix.length >= 3 && fLower.includes(penerimaPrefix);
          const matchesTxPattern = fLower.includes('pembayaran-') && (fLower.includes('bkk-') || fLower.includes('bkm-') || fLower.includes('inv-'));
          if (matchesKode || matchesRecipient || matchesTxPattern) {
            matchedMap.set(f.id, { id: f.id, name: f.name });
          }
        });
      }
    }

    // 3D. Fallback nama legacy
    if (legacyName && !isStructuralFolderName(legacyName)) {
      const qLeg = `name = '${legacyName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const resLeg = await fetch(
        `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(qLeg)}&fields=files(id,name)&pageSize=20`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (resLeg.status === 401) throw new Error('UNAUTHORIZED_401');
      if (resLeg.ok) {
        const dLeg = await resLeg.json();
        (dLeg.files || []).forEach((f: any) => {
          if (f?.id && !isStructuralFolderName(f.name)) matchedMap.set(f.id, { id: f.id, name: f.name });
        });
      }
    }

    return Array.from(matchedMap.values());
  }, {
    actionName: `findAllDriveFoldersForSubmission(${sub.kode || sub.id})`,
    interactiveIfRequired: false,
    maxRetries: 1,
  });
};

/**
 * Mencari folder Google Drive utama yang sesuai dengan data pengajuan transaksi (Submission)
 */
export const findDriveFolderForSubmission = async (
  sub: Partial<Submission>
): Promise<{ id: string; name: string } | null> => {
  const list = await findAllDriveFoldersForSubmission(sub);
  return list.length > 0 ? list[0] : null;
};

/**
 * Menghapus folder Google Drive untuk transaksi pengajuan tertentu (otomatis saat transaksi dihapus)
 * Menggunakan token browser aktif terlebih dahulu (non-blocking), lalu fallback ke endpoint server (OAuth + Service Account).
 */
export const deleteSubmissionDriveFolder = async (
  sub: Partial<Submission>
): Promise<{ success: boolean; folderName?: string; needsAuth?: boolean; message: string }> => {
  const deletedNames: string[] = [];
  let clientNeedsAuth = false;

  // 1. Coba langsung dari client dengan token yang sudah aktif (tanpa memblokir UI dengan pop-up)
  try {
    const folders = await findAllDriveFoldersForSubmission(sub);
    for (const folder of folders) {
      try {
        console.log(`[Google Drive Cleaner] Menghapus folder Drive: "${folder.name}" (${folder.id})`);
        await deleteGoogleDriveFile(folder.id);
        deletedNames.push(folder.name);
      } catch (delErr: any) {
        console.warn(`[Google Drive Cleaner] Gagal hapus via client untuk "${folder.name}":`, delErr?.message || delErr);
      }
    }
  } catch (err: any) {
    const msg = String(err?.message || err);
    if (msg.includes('belum terhubung') || msg.includes('UNAUTHORIZED') || msg.includes('401')) {
      clientNeedsAuth = true;
    }
    console.warn('[Google Drive Cleaner] Client lookup fallback ke server:', msg);
  }

  if (deletedNames.length > 0) {
    const label = deletedNames.join(', ');
    return {
      success: true,
      folderName: label,
      message: `Folder Google Drive "${deletedNames[0]}"${deletedNames.length > 1 ? ` (+${deletedNames.length - 1} folder duplikat)` : ''} berhasil dihapus.`
    };
  }

  // 2. Fallback ke server endpoint (mencoba token user + kredensial Service Account server)
  try {
    const token = (await ensureValidDriveToken(false).catch(() => null)) || getStoredGoogleDriveToken() || '';
    const standardName = getStandardDriveFolderName(sub as any);
    const legacyName = getLegacyDriveFolderName(sub as any);
    const res = await fetch('/api/drive/delete-submission-folder', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        accessToken: token || undefined,
        submission: {
          ...sub,
          voucherNumber: extractVoucherNumber(sub.kode) || undefined,
          fileUrls: collectFileUrls(sub),
          folderNameCandidates: [standardName, legacyName].filter(Boolean),
        },
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        return {
          success: true,
          folderName: data.folderName,
          message: data.message || `Folder Google Drive "${data.folderName || ''}" berhasil dihapus.`
        };
      }
      return {
        success: false,
        needsAuth: Boolean(data?.needsAuth || clientNeedsAuth),
        message: data?.message || 'Folder Google Drive tidak ditemukan atau belum pernah diarsipkan.'
      };
    }
  } catch (serverErr: any) {
    console.warn('[Google Drive Cleaner] Server fallback error:', serverErr?.message || serverErr);
  }

  return {
    success: false,
    needsAuth: clientNeedsAuth,
    message: clientNeedsAuth
      ? 'Sesi Google Drive belum terhubung atau izin penuh Drive belum aktif. Gunakan Pembersih Folder Drive bila folder masih tertinggal.'
      : 'Folder Google Drive tidak ditemukan atau belum pernah diarsipkan.'
  };
};

/**
 * Mencari folder Google Drive secara interaktif berdasarkan kata kunci (contoh: "1088", "Rudiharto")
 */
export const searchDriveFoldersByKeyword = async (
  keyword: string
): Promise<DriveFolderInfo[]> => {
  const cleanKey = keyword.trim().replace(/['\\]/g, '');
  if (!cleanKey) return [];

  return executeDriveApiWithAutoRefresh(async (token) => {
    const query = `name contains '${cleanKey}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(query)}&fields=files(id,name,parents,modifiedTime,webViewLink)&pageSize=30`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (res.status === 401) throw new Error('UNAUTHORIZED_401');
    if (!res.ok) return [];

    const data = await res.json();
    const filteredFiles = (data.files || []).filter((f: any) => !isStructuralFolderName(f.name));
    return resolveFoldersHierarchy(filteredFiles, token);
  }, { actionName: `searchDriveFoldersByKeyword(${cleanKey})` });
};

/**
 * Memindai seluruh folder Voucher-APP di Google Drive dan mendeteksi folder-folder
 * yang transaksinya SUDAH DIHAPUS dari aplikasi (seperti folder nomor 1088).
 */
export const findOrphanedDriveFolders = async (
  activeSubmissions: Submission[],
  onProgress?: (msg: string) => void
): Promise<DriveFolderInfo[]> => {
  return executeDriveApiWithAutoRefresh(async (token) => {
    onProgress?.('Mencari folder utama Voucher-APP di Google Drive...');

    // 1. Dapatkan folder Voucher-APP
    const rootQuery = `name = 'Voucher-APP' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const rootRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(rootQuery)}&fields=files(id)`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!rootRes.ok) return [];
    const rootData = await rootRes.json();
    if (!rootData.files || rootData.files.length === 0) return [];

    // Himpun seluruh nomor voucher dan kode transaksi aktif di aplikasi
    const activeKodes = new Set<string>();
    const activeNumbers = new Set<string>();
    activeSubmissions.forEach(sub => {
      if (sub.kode) {
        const clean = sub.kode.trim().toUpperCase().replace(/[\/\\?%*:|"<>.]/g, '-');
        activeKodes.add(clean);
        const vNum = extractVoucherNumber(sub.kode);
        if (vNum) activeNumbers.add(vNum);
      }
    });

    onProgress?.(`Memindai folder transaksi di Google Drive... (${activeSubmissions.length} voucher aktif terdaftar di aplikasi)`);

    // 2. Cari semua folder transaksi di Google Drive (BKK, BKM, INV, atau Pembayaran-)
    // Catatan: Google Drive API mengabaikan tanda '-' saat search, sehingga "Bukti Pembayaran" dapat ikut terjaring
    // dan wajib disaring ketat dengan isTransactionFolderCandidate().
    const folderQueries = [
      `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains 'Pembayaran-'`,
      `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains 'BKK-'`,
      `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains 'BKM-'`,
      `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains 'INV-'`
    ];

    const collectedFoldersMap = new Map<string, any>();

    for (const q of folderQueries) {
      try {
        let pageToken = '';
        do {
          const url: string = `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,parents,modifiedTime,webViewLink)&pageSize=100${pageToken ? `&pageToken=${pageToken}` : ''}`;
          const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
          if (!res.ok) break;
          const data = await res.json();
          (data.files || []).forEach((f: any) => {
            if (isTransactionFolderCandidate(f.name)) {
              collectedFoldersMap.set(f.id, f);
            }
          });
          pageToken = data.nextPageToken || '';
        } while (pageToken);
      } catch (_) {}
    }

    const allDriveFolders = Array.from(collectedFoldersMap.values());
    onProgress?.(`Ditemukan ${allDriveFolders.length} folder transaksi di Google Drive. Memeriksa status keberadaan voucher...`);

    const orphanedRaw: any[] = [];

    for (const f of allDriveFolders) {
      const parsed = parseTransactionFolderMetadata(f.name || '');
      let isFoundInActive = false;

      if (parsed.extractedKode && activeKodes.has(parsed.extractedKode)) {
        isFoundInActive = true;
      }

      if (parsed.voucherNumber && activeNumbers.has(parsed.voucherNumber)) {
        isFoundInActive = true;
      }

      if (!isFoundInActive) {
        orphanedRaw.push(f);
      }
    }

    onProgress?.(`Mengambil tanggal transaksi & rincian untuk ${orphanedRaw.length} folder terhapus...`);
    const enrichedOrphaned = await resolveFoldersHierarchy(orphanedRaw, token);
    const finalOrphaned = enrichedOrphaned
      .map((item) => ({ ...item, isOrphaned: true }))
      .sort((a, b) => String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')));

    onProgress?.(`Selesai! Ditemukan ${finalOrphaned.length} folder transaksi terhapus yang masih tertinggal di Google Drive.`);
    return finalOrphaned;
  }, { actionName: 'findOrphanedDriveFolders' });
};
