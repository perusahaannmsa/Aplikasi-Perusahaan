import { AgendaCategory, AgendaItem, AgendaPriority, Submission } from '../types';

function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID').format(amount || 0);
}

export const INDONESIAN_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

// Cutoff legacy constants (kept exported for backwards compatibility)
export const DJP_BUKTI_POTONG_CUTOFF_DATE = '2026-11-27';
export const DJP_BUKTI_POTONG_CUTOFF_ISO = '2026-11-27T04:15:00.000Z';
export const DJP_BUKTI_POTONG_DUE_DAY = 5;

/**
 * Menghitung batas akhir wajib pembuatan & pelaporan Bukti Potong DJP (Coretax),
 * yaitu SEBELUM tanggal 5 di bulan berikutnya berdasarkan tanggal transaksi pengajuan invoice.
 */
export function calculateTaxDueDate(dateStr?: string): {
  dueDate: string;
  taxPeriod: string;
  monthName: string;
  year: number;
  dueDateFormatted: string;
  nextMonthName: string;
  nextYear: number;
} {
  let txYear: number;
  let txMonth: number; // 0-11

  if (dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    const parts = dateStr.split('-');
    txYear = parseInt(parts[0], 10);
    txMonth = parseInt(parts[1], 10) - 1;
  } else {
    const now = new Date();
    txYear = now.getFullYear();
    txMonth = now.getMonth();
  }

  if (isNaN(txYear) || isNaN(txMonth) || txMonth < 0 || txMonth > 11) {
    const now = new Date();
    txYear = now.getFullYear();
    txMonth = now.getMonth();
  }

  const monthName = INDONESIAN_MONTHS[txMonth] || 'Bulan Pajak';
  const taxPeriod = `${txYear}-${String(txMonth + 1).padStart(2, '0')}`;

  // Bulan berikutnya sebelum tanggal 5
  let nextMonth = txMonth + 1;
  let nextYear = txYear;
  if (nextMonth > 11) {
    nextMonth = 0; // Januari tahun berikutnya
    nextYear = txYear + 1;
  }

  const nextMonthStr = String(nextMonth + 1).padStart(2, '0');
  const dueDate = `${nextYear}-${nextMonthStr}-05`;
  const nextMonthName = INDONESIAN_MONTHS[nextMonth];
  const dueDateFormatted = `Sebelum Tgl 5 ${nextMonthName} ${nextYear}`;

  return {
    dueDate,
    taxPeriod,
    monthName,
    year: txYear,
    dueDateFormatted,
    nextMonthName,
    nextYear
  };
}

/**
 * Mengecek apakah suatu item agenda adalah item otomatis "Wajib Lapor Bukti Potong DJP"
 * yang seharusnya berada di kolom/bagian Wajib Bupot DJP (< Tgl 5), bukan di Agenda & Pengingat Tugas.
 */
export function isAutoDjpBupotAgendaItem(item?: Partial<AgendaItem> | null): boolean {
  if (!item) return false;
  const id = String(item.id || '');
  const title = String(item.title || '').toLowerCase();
  if (id.startsWith('agenda_djp_bupot_')) return true;
  if (item.category === 'Pajak' && title.includes('wajib lapor bukti potong djp')) return true;
  return false;
}

/**
 * Menyaring keluar kartu otomatis Wajib Lapor Bukti Potong DJP dari daftar Agenda & Pengingat Tugas,
 * sehingga Agenda hanya berisi tugas manual dan transaksi khusus yang ditandai pengguna.
 */
export function filterOutAutoDjpBupotAgendaItems(items: AgendaItem[] = []): AgendaItem[] {
  return (items || []).filter((item) => !isAutoDjpBupotAgendaItem(item));
}

/**
 * Mengecek apakah transaksi Invoice sudah dilaporkan Bukti Potong-nya ke DJP.
 */
export function isInvoiceDjpReported(sub?: Partial<Submission> | null): boolean {
  if (!sub) return false;
  return Boolean(sub.djpReported || sub.bupotStatus === 'Sudah Bupot');
}

/**
 * Mengecek apakah suatu transaksi merupakan transaksi Invoice / Tagihan Vendor
 * (mengecualikan transaksi setoran pajak ke Kas Negara / DJP / SSP / e-billing).
 */
export function isInvoiceSubmission(sub?: Partial<Submission> | null): boolean {
  if (!sub) return false;
  if (typeof sub.isInvoice === 'boolean') return sub.isInvoice;

  const jenis = (sub.jenisPengajuan || '').toLowerCase();
  const kode = (sub.kode || '').toLowerCase();
  const notes = (sub.notes || '').toLowerCase();
  const recipient = (sub.dibayarkanKepada || '').toLowerCase();

  const isTagihanJenis = jenis.includes('invoice') || jenis.includes('tagihan') || jenis.includes('faktur') || jenis.includes('inv');
  const hasInvoiceFile = !!sub.googleDriveFiles?.some(
    (f) => f.docType === 'invoice_vendor' ||
      (f.name || '').toLowerCase().includes('invoice') ||
      (f.name || '').toLowerCase().includes('tagihan')
  );
  const isInvoiceNote = notes.includes('invoice') || notes.includes('tagihan') || notes.includes('inv/');
  const isInvoiceItem = sub.items?.some((i) =>
    (i.item || '').toLowerCase().includes('invoice') ||
    (i.item || '').toLowerCase().includes('tagihan') ||
    (i.keterangan || '').toLowerCase().includes('invoice') ||
    (i.keterangan || '').toLowerCase().includes('tagihan')
  );
  const hasInvoiceNo = Boolean(sub.invoiceNumber && sub.invoiceNumber.trim() !== '');
  const hasVendorNpwp = Boolean(sub.vendorNpwp && sub.vendorNpwp.trim() !== '');
  const hasBupot = Boolean(sub.bupotNumber && sub.bupotNumber.trim() !== '');

  const match = Boolean(
    isTagihanJenis ||
    hasInvoiceFile ||
    isInvoiceNote ||
    isInvoiceItem ||
    kode.includes('inv') ||
    hasInvoiceNo ||
    hasVendorNpwp ||
    hasBupot
  );

  if (match) {
    const isTaxPayment =
      jenis.includes('pembayaran pajak') ||
      jenis.includes('ssp ') ||
      recipient.includes('kas negara') ||
      recipient.includes('djp') ||
      notes.includes('setor pajak') ||
      notes.includes('ebilling');
    if (isTaxPayment) return false;
  }

  return match;
}

/**
 * Seluruh transaksi berjenis Invoice wajib dibuatkan & dilaporkan Bukti Potong pajaknya ke DJP (< Tgl 5 bulan berikutnya),
 * sehingga semuanya otomatis terbaca di kolom Wajib Bupot DJP.
 */
export function isExplicitBuktiPotongInvoice(sub?: Partial<Submission> | null): boolean {
  if (!sub) return false;
  return isInvoiceSubmission(sub);
}

/**
 * Sinkronisasi transaksi KHUSUS yang ditandai eksplisit oleh pengguna ke Agenda & Pengingat Tugas.
 */
export function syncSpecialTransactionToAgenda(
  savedSub: Submission,
  currentAgenda: AgendaItem[] = [],
  options?: {
    userFullName?: string;
    title?: string;
    category?: AgendaCategory;
    priority?: AgendaPriority;
    dueDate?: string;
    note?: string;
  }
): {
  updatedAgendaItems: AgendaItem[];
  affectedAgendaId: string;
  isNew: boolean;
} {
  const cleanAgenda = filterOutAutoDjpBupotAgendaItems(currentAgenda);
  const subKode = (savedSub.kode || 'HO').trim();
  const specialId = savedSub.agendaItemId && !savedSub.agendaItemId.startsWith('agenda_djp_bupot_')
    ? savedSub.agendaItemId
    : `agenda_special_${savedSub.id}`;

  const existingIdx = cleanAgenda.findIndex(
    (item) =>
      item.id === specialId ||
      item.id === `agenda_special_${savedSub.id}` ||
      (item.id.startsWith('agenda_special_') &&
        (item.linkedVoucherCodes?.includes(subKode) || item.voucherCode === subKode))
  );

  let totalAmount = 0;
  if (typeof savedSub.invoiceAmount === 'number' && savedSub.invoiceAmount > 0) {
    totalAmount = savedSub.invoiceAmount;
  } else if (savedSub.items && savedSub.items.length > 0) {
    totalAmount = savedSub.items.reduce((acc, it) => acc + (Number(it.total) || 0), 0);
  }

  const todayStr = new Date().toISOString().split('T')[0];
  const dueDate = options?.dueDate || savedSub.specialAgendaDueDate || savedSub.tanggal || todayStr;
  const noteText = (options?.note !== undefined ? options.note : savedSub.specialAgendaNote) || savedSub.notes || '';
  const defaultTitle = `Transaksi Khusus: ${subKode} — ${savedSub.dibayarkanKepada || 'Transaksi'}`;
  const title = (options?.title || '').trim() || (existingIdx >= 0 ? cleanAgenda[existingIdx].title : defaultTitle);
  const category: AgendaCategory =
    options?.category ||
    (existingIdx >= 0 ? cleanAgenda[existingIdx].category : (isInvoiceSubmission(savedSub) ? 'Vendor & Tagihan' : 'Keuangan'));
  const priority: AgendaPriority =
    options?.priority ||
    (existingIdx >= 0 ? cleanAgenda[existingIdx].priority : 'tinggi');

  const descLines = [
    `📌 TRANSAKSI KHUSUS DITANDAI KE AGENDA`,
    `Kode Voucher: ${subKode} | Penerima: ${savedSub.dibayarkanKepada || '-'} | Nominal: Rp ${formatRupiah(totalAmount)}`,
    savedSub.invoiceNumber ? `Nomor Invoice: ${savedSub.invoiceNumber}` : '',
    noteText.trim() ? `\nCatatan Pengingat:\n${noteText.trim()}` : ''
  ].filter(Boolean);

  const nowIso = new Date().toISOString();

  if (existingIdx >= 0) {
    const existing = cleanAgenda[existingIdx];
    const updatedItem: AgendaItem = {
      ...existing,
      title,
      description: descLines.join('\n'),
      dueDate,
      category,
      priority,
      voucherCode: subKode,
      linkedVoucherCodes: Array.from(new Set([...(existing.linkedVoucherCodes || []), subKode])),
      updatedAt: nowIso,
    };
    const nextList = [...cleanAgenda];
    nextList[existingIdx] = updatedItem;
    return {
      updatedAgendaItems: nextList,
      affectedAgendaId: updatedItem.id,
      isNew: false,
    };
  }

  const newItem: AgendaItem = {
    id: specialId,
    title,
    description: descLines.join('\n'),
    dueDate,
    dueTime: '09:00',
    category,
    priority,
    status: 'pending',
    recurrence: 'none',
    voucherCode: subKode,
    linkedVoucherCodes: [subKode],
    assignedTo: savedSub.dibuatOleh || options?.userFullName || 'Nur Wahyudi',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    updatedAgendaItems: [newItem, ...cleanAgenda],
    affectedAgendaId: newItem.id,
    isNew: true,
  };
}

/**
 * Menghapus kartu Agenda Khusus ketika tanda Transaksi Khusus dicabut dari transaksi.
 */
export function removeSpecialTransactionFromAgenda(
  submissionId: string,
  submissionKode: string | undefined,
  currentAgenda: AgendaItem[] = []
): AgendaItem[] {
  const specialId = `agenda_special_${submissionId}`;
  const normKode = (submissionKode || '').trim();
  return filterOutAutoDjpBupotAgendaItems(currentAgenda).filter((item) => {
    if (item.id === specialId) return false;
    if (
      item.id.startsWith('agenda_special_') &&
      normKode &&
      (item.voucherCode === normKode || item.linkedVoucherCodes?.includes(normKode))
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Legacy export kept for compatibility; no longer auto-populates DJP Bupot items into Agenda.
 */
export function syncInvoiceSubmissionToAgenda(
  savedSub: Submission,
  currentAgenda: AgendaItem[] = [],
  _userFullName?: string
): {
  updatedAgendaItems: AgendaItem[];
  affectedAgendaId: string;
  isNew: boolean;
  dueDateFormatted: string;
} {
  const { dueDateFormatted } = calculateTaxDueDate(savedSub.tanggal);
  return {
    updatedAgendaItems: filterOutAutoDjpBupotAgendaItems(currentAgenda),
    affectedAgendaId: '',
    isNew: false,
    dueDateFormatted,
  };
}

/**
 * Format ringkasan daftar transaksi dan invoice terpilih untuk disematkan pada catatan/note agenda
 */
export function formatTransactionsSummaryNote(selectedSubs: Submission[]): string {
  if (!selectedSubs || selectedSubs.length === 0) return '';

  const lines = selectedSubs.map((sub, idx) => {
    let totalVal = 0;
    if (typeof sub.invoiceAmount === 'number' && sub.invoiceAmount > 0) {
      totalVal = sub.invoiceAmount;
    } else if (sub.items && sub.items.length > 0) {
      totalVal = sub.items.reduce((s, it) => s + (Number(it.total) || 0), 0);
    }
    const kode = sub.kode || 'HO';
    const penerima = sub.dibayarkanKepada || '-';
    const inv = sub.invoiceNumber ? ` [No Inv: ${sub.invoiceNumber}]` : '';
    const note = sub.notes ? ` (Note: ${sub.notes})` : '';
    return `${idx + 1}. ${kode}${inv} - ${penerima} (${formatRupiah(totalVal)})${note}`;
  });

  return `\n\n📌 Rincian Transaksi Terhubung:\n${lines.join('\n')}`;
}
