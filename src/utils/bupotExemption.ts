import { BupotExemptCompany, Pph23CompanyRule, Submission } from '../types';
import { isVendorOrCompanyMatch, normalizeEntityString } from './entityMatch';

export const BUPOT_EXEMPT_REASON_PRESETS = [
  'Pembelian Barang / Material (Non-Jasa PPh 23)',
  'Vendor Retail / Toko / Marketplace',
  'Tidak Dipotong PPh 23 / Bukan Objek Bupot',
  'Memiliki SKB Pajak / Pembebasan Pemotongan',
  'Pajak Sudah Ditanggung / Final Lainnya',
];

export const PPH23_SERVICE_TYPE_PRESETS = [
  'Jasa Konsultan / Profesional (2%)',
  'Jasa Sewa Alat / Kendaraan / Mesin (2%)',
  'Jasa Perbaikan / Pemeliharaan / Konstruksi (2%)',
  'Jasa Ekspedisi / Pengangkutan / Logistik (2%)',
  'Jasa Pengelolaan / Management Fee (2%)',
  'Jasa Lainnya Objek PPh 23 PMK',
];

/**
 * Mencari kecocokan perusahaan/vendor pada daftar perusahaan bebas E-Bupot (Non-Potong PPh 23).
 */
export function findBupotExemptCompanyMatch(
  vendorOrRecipientName: string | null | undefined,
  exemptCompanies: BupotExemptCompany[] = []
): BupotExemptCompany | undefined {
  const target = (vendorOrRecipientName || '').trim();
  if (!target || !Array.isArray(exemptCompanies) || exemptCompanies.length === 0) {
    return undefined;
  }

  return exemptCompanies.find((entry) => {
    const entryName = (entry?.companyName || '').trim();
    if (!entryName) return false;
    return isVendorOrCompanyMatch(entryName, target);
  });
}

/**
 * Mencari kecocokan perusahaan/vendor pada daftar perusahaan Kena PPh 23 / Wajib E-Bupot.
 */
export function findPph23ObligatedCompanyMatch(
  vendorOrRecipientName: string | null | undefined,
  obligatedCompanies: Pph23CompanyRule[] = []
): Pph23CompanyRule | undefined {
  const target = (vendorOrRecipientName || '').trim();
  if (!target || !Array.isArray(obligatedCompanies) || obligatedCompanies.length === 0) {
    return undefined;
  }

  return obligatedCompanies.find((entry) => {
    const entryName = (entry?.companyName || '').trim();
    if (!entryName) return false;
    return isVendorOrCompanyMatch(entryName, target);
  });
}

/**
 * Mengecek apakah transaksi dikecualikan dari E-Bupot / Wajib Bupot DJP
 * karena nama vendor/perusahaannya terdaftar dalam Daftar Perusahaan Bebas E-Bupot.
 */
export function isSubmissionBupotExempt(
  sub: Partial<Submission> | null | undefined,
  exemptCompanies: BupotExemptCompany[] = []
): boolean {
  if (!sub) return false;
  return Boolean(findBupotExemptCompanyMatch(sub.dibayarkanKepada, exemptCompanies));
}

/**
 * Menghapus entri yang cocok dengan nama perusahaan dari sebuah list dan mengembalikan id yang terhapus.
 */
export function removeCompanyMatchFromList<T extends { id: string; companyName: string }>(
  currentList: T[],
  companyName: string
): { nextList: T[]; removedIds: string[] } {
  const target = (companyName || '').trim();
  if (!target || !Array.isArray(currentList) || currentList.length === 0) {
    return { nextList: currentList || [], removedIds: [] };
  }
  const cleanNorm = normalizeEntityString(target);
  const removedIds: string[] = [];
  const nextList = currentList.filter((item) => {
    const match =
      normalizeEntityString(item.companyName) === cleanNorm ||
      isVendorOrCompanyMatch(item.companyName, target);
    if (match && item.id) {
      removedIds.push(item.id);
      return false;
    }
    return true;
  });
  return { nextList, removedIds };
}

/**
 * Membuat objek BupotExemptCompany baru yang terstandarisasi dan menghindari duplikasi nama yang sama.
 */
export function addCompanyToBupotExemptList(
  currentList: BupotExemptCompany[],
  companyName: string,
  reason?: string,
  addedBy?: string,
  npwpNumber?: string
): { nextList: BupotExemptCompany[]; addedEntry: BupotExemptCompany; wasUpdated: boolean } {
  const cleanName = companyName.trim();
  const nowIso = new Date().toISOString();
  const cleanNorm = normalizeEntityString(cleanName);

  const existingIdx = (currentList || []).findIndex(
    (c) => normalizeEntityString(c.companyName) === cleanNorm || isVendorOrCompanyMatch(c.companyName, cleanName)
  );

  if (existingIdx >= 0) {
    const existing = currentList[existingIdx];
    const updated: BupotExemptCompany = {
      ...existing,
      companyName: cleanName || existing.companyName,
      reason: reason !== undefined ? reason.trim() : existing.reason,
      npwpNumber: npwpNumber !== undefined ? npwpNumber.trim() : existing.npwpNumber,
      addedBy: addedBy || existing.addedBy,
      updatedAt: nowIso,
    };
    const nextList = [...currentList];
    nextList[existingIdx] = updated;
    return { nextList, addedEntry: updated, wasUpdated: true };
  }

  const addedEntry: BupotExemptCompany = {
    id: `bupot-ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    companyName: cleanName,
    npwpNumber: npwpNumber ? npwpNumber.trim() : undefined,
    reason: (reason || '').trim() || 'Transaksi Invoice tidak dipotong PPh 23 / tidak masuk E-Bupot',
    addedBy: addedBy || 'Nur Wahyudi',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    nextList: [addedEntry, ...(currentList || [])],
    addedEntry,
    wasUpdated: false,
  };
}

/**
 * Membuat / memperbarui objek Pph23CompanyRule (Perusahaan Kena PPh 23 / Wajib E-Bupot).
 */
export function addCompanyToPph23ObligatedList(
  currentList: Pph23CompanyRule[],
  companyName: string,
  options?: {
    npwpNumber?: string;
    taxStatus?: 'PKP' | 'Non-PKP';
    defaultRate?: number;
    serviceType?: string;
    notes?: string;
    addedBy?: string;
  }
): { nextList: Pph23CompanyRule[]; addedEntry: Pph23CompanyRule; wasUpdated: boolean } {
  const cleanName = companyName.trim();
  const nowIso = new Date().toISOString();
  const cleanNorm = normalizeEntityString(cleanName);

  const existingIdx = (currentList || []).findIndex(
    (c) => normalizeEntityString(c.companyName) === cleanNorm || isVendorOrCompanyMatch(c.companyName, cleanName)
  );

  const resolvedRate =
    typeof options?.defaultRate === 'number' && Number.isFinite(options.defaultRate)
      ? options.defaultRate
      : options?.npwpNumber?.trim()
      ? 2
      : undefined;

  if (existingIdx >= 0) {
    const existing = currentList[existingIdx];
    const updated: Pph23CompanyRule = {
      ...existing,
      companyName: cleanName || existing.companyName,
      npwpNumber: options?.npwpNumber !== undefined ? options.npwpNumber.trim() : existing.npwpNumber,
      taxStatus: options?.taxStatus || existing.taxStatus || 'PKP',
      defaultRate: resolvedRate !== undefined ? resolvedRate : (existing.defaultRate ?? 2),
      serviceType: options?.serviceType !== undefined ? options.serviceType.trim() : existing.serviceType,
      notes: options?.notes !== undefined ? options.notes.trim() : existing.notes,
      addedBy: options?.addedBy || existing.addedBy,
      updatedAt: nowIso,
    };
    const nextList = [...currentList];
    nextList[existingIdx] = updated;
    return { nextList, addedEntry: updated, wasUpdated: true };
  }

  const addedEntry: Pph23CompanyRule = {
    id: `pph23-ob-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    companyName: cleanName,
    npwpNumber: options?.npwpNumber?.trim() || undefined,
    taxStatus: options?.taxStatus || (options?.npwpNumber?.trim() ? 'PKP' : 'Non-PKP'),
    defaultRate: resolvedRate ?? 2,
    serviceType: options?.serviceType?.trim() || PPH23_SERVICE_TYPE_PRESETS[0],
    notes: options?.notes?.trim() || undefined,
    addedBy: options?.addedBy || 'Nur Wahyudi',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    nextList: [addedEntry, ...(currentList || [])],
    addedEntry,
    wasUpdated: false,
  };
}
