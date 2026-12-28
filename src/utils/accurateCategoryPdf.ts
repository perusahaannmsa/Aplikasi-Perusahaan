import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AccurateMappedTransaction, Submission } from '../types';

export interface AccurateCategoryGroup {
  accountCode: string;
  accountName: string;
  totalAmount: number;
  items: AccurateMappedTransaction[];
}

export interface AccurateCategoryPdfParams {
  companyName?: string;
  reportTitle: string;
  period?: string;
  kasAccountCode?: string;
  kasAccountName?: string;
  custodianName?: string | null;
  printedDateStr?: string;
  transactions: AccurateMappedTransaction[];
}

/**
 * Cek apakah sebuah transaksi voucher Petty Cash sudah memiliki hasil pemetaan akun Accurate.
 */
export function hasSubmissionAccurateMapping(sub?: Partial<Submission> | null): boolean {
  if (!sub) return false;
  if (Array.isArray(sub.accurateMappedTransactions) && sub.accurateMappedTransactions.length > 0) {
    return true;
  }
  if (sub.isAccurateMapped === true || Boolean(sub.accurateMappingPdfUrl)) {
    return true;
  }
  try {
    if (sub.id) {
      const raw = localStorage.getItem(`accurate_mapping_sub_${sub.id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.transactions) && parsed.transactions.length > 0) return true;
      }
    }
    if (sub.kode) {
      const raw = localStorage.getItem(`accurate_mapping_code_${sub.kode}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.transactions) && parsed.transactions.length > 0) return true;
      }
    }
  } catch (_) {}
  return false;
}

/**
 * Kelompokkan transaksi pemetaan Accurate per Kode Akun dan urutkan kronologis (lama -> baru).
 */
export function groupAccurateTransactionsByCategory(
  transactions: AccurateMappedTransaction[]
): AccurateCategoryGroup[] {
  const map = new Map<string, AccurateCategoryGroup>();

  (transactions || []).forEach((t) => {
    const code = (t.accurateAccountCode || '5-1900').trim();
    const name = (t.accurateAccountName || 'Biaya Operasional Lain-lain').trim();
    if (!map.has(code)) {
      map.set(code, {
        accountCode: code,
        accountName: name,
        totalAmount: 0,
        items: [],
      });
    }
    const entry = map.get(code)!;
    entry.totalAmount += Number(t.amount) || 0;
    entry.items.push(t);
  });

  return Array.from(map.values())
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode))
    .map((group) => ({
      ...group,
      items: [...group.items].sort((a, b) => {
        const dateA = a.date || '';
        const dateB = b.date || '';
        const diff = dateA.localeCompare(dateB);
        if (diff !== 0) return diff;
        return (a.id || '').localeCompare(b.id || '');
      }),
    }));
}

/**
 * Bangun nama file PDF Opsi 2 standar untuk disimpan/diunduh per transaksi.
 */
export function getAccurateCategoryPdfFileName(reportTitle: string, submissionCode?: string): string {
  const cleanCode = (submissionCode || '').replace(/[^a-zA-Z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (cleanCode) {
    return `Pemetaan_Accurate_Opsi2_${cleanCode}.pdf`;
  }
  const cleanTitle = (reportTitle || 'Petty_Cash').replace(/[^a-zA-Z0-9]/g, '_');
  return `Laporan_Pemetaan_Kategori_Accurate_${cleanTitle}.pdf`;
}

/**
 * Format dokumen jsPDF Opsi 2: REKAP & PEMETAAN AKUN ACCURATE - PER KATEGORI (Urut Waktu).
 */
export function buildAccurateCategoryPdfDoc(params: AccurateCategoryPdfParams): jsPDF {
  const transactions = params.transactions || [];
  const groups = groupAccurateTransactionsByCategory(transactions);
  const totalExpense = transactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const companyName = (params.companyName || 'PT NUSANTARA MINERAL SUKSES ABADI').toUpperCase();
  const reportTitle = params.reportTitle || 'Laporan Penggunaan Dana Petty Cash';
  const period = params.period || new Date().toISOString().slice(0, 7);
  const kasCode = params.kasAccountCode || '110102';
  const kasName = params.kasAccountName || 'Petty Cash Lapangan';
  const printedDate = params.printedDateStr || new Date().toLocaleDateString('id-ID');

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Header
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  doc.text(companyName, 14, 15);

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('REKAP & PEMETAAN AKUN ACCURATE - PER KATEGORI', 14, 22);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Judul / Sumber: ${reportTitle}`, 14, 28);
  doc.text(`Tanggal Cetak: ${printedDate} | Periode: ${period}`, 14, 33);
  doc.text(`Akun Kas (Kredit): [${kasCode}] ${kasName} | Total Beban: Rp ${totalExpense.toLocaleString('id-ID')}`, 14, 38);

  // 1. Global Summary Table
  const summaryRows: Array<Array<string | number>> = groups.map((g, i) => [
    i + 1,
    g.accountCode,
    g.accountName,
    g.items.length,
    `Rp ${g.totalAmount.toLocaleString('id-ID')}`,
  ]);

  summaryRows.push([
    '',
    'TOTAL',
    'KESELURUHAN BEBAN',
    transactions.length,
    `Rp ${totalExpense.toLocaleString('id-ID')}`,
  ]);

  autoTable(doc, {
    startY: 42,
    head: [['No', 'Kode Akun', 'Nama Akun Accurate', 'Jumlah Item', 'Total Nominal (Rp)']],
    body: summaryRows,
    theme: 'grid',
    headStyles: { fillColor: [16, 185, 129], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [243, 244, 246], fontStyle: 'bold' },
    styles: { fontSize: 8, cellPadding: 2 },
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === summaryRows.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [243, 244, 246];
      }
    },
  });

  let currentY = (doc as any).lastAutoTable ? (doc as any).lastAutoTable.finalY + 8 : 95;

  // 2. Category Breakdown Tables (chronologically sorted)
  groups.forEach((group, groupIdx) => {
    if (currentY > 250) {
      doc.addPage();
      currentY = 15;
    }

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text(
      `${groupIdx + 1}. [${group.accountCode}] ${group.accountName}  —  Subtotal: Rp ${group.totalAmount.toLocaleString('id-ID')} (${group.items.length} Transaksi)`,
      14,
      currentY
    );
    doc.setTextColor(0, 0, 0);

    const catRows: Array<Array<string | number>> = group.items.map((t, idx) => [
      idx + 1,
      t.date || '-',
      t.description || '-',
      t.recipient || '-',
      `Rp ${(Number(t.amount) || 0).toLocaleString('id-ID')}`,
    ]);

    catRows.push([
      '',
      '',
      `Subtotal [${group.accountCode}]`,
      `${group.items.length} Item`,
      `Rp ${group.totalAmount.toLocaleString('id-ID')}`,
    ]);

    autoTable(doc, {
      startY: currentY + 3,
      head: [['No', 'Tanggal Transaksi', 'Keterangan / Uraian Belanja', 'Penerima / Toko', 'Nominal (Rp)']],
      body: catRows,
      theme: 'striped',
      headStyles: { fillColor: [44, 62, 80], textColor: 255, fontStyle: 'bold' },
      styles: { fontSize: 7.5, cellPadding: 1.8 },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 26 },
        2: { cellWidth: 'auto' },
        3: { cellWidth: 38 },
        4: { cellWidth: 32, halign: 'right' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === catRows.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [240, 245, 245];
        }
      },
    });

    currentY = (doc as any).lastAutoTable.finalY + 8;
  });

  // 3. Signature Block
  if (currentY > 235) {
    doc.addPage();
    currentY = 20;
  } else {
    currentY += 4;
  }

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  const col1X = 14;
  const col2X = 80;
  const col3X = 146;

  doc.text('Dibuat Oleh:', col1X, currentY);
  doc.text('Diverifikasi Oleh:', col2X, currentY);
  doc.text('Disetujui Oleh:', col3X, currentY);

  doc.setFont('helvetica', 'normal');
  doc.text('Kasir / Pemegang Petty Cash', col1X, currentY + 4);
  doc.text('Accounting / Verifikator', col2X, currentY + 4);
  doc.text('Direktur Keuangan / PM', col3X, currentY + 4);

  doc.line(col1X, currentY + 22, col1X + 45, currentY + 22);
  doc.line(col2X, currentY + 22, col2X + 45, currentY + 22);
  doc.line(col3X, currentY + 22, col3X + 45, currentY + 22);

  doc.text(`( ${params.custodianName || '.....................'} )`, col1X, currentY + 26);
  doc.text('( ..................... )', col2X, currentY + 26);
  doc.text('( ..................... )', col3X, currentY + 26);

  return doc;
}

export function downloadAccurateCategoryPdf(
  params: AccurateCategoryPdfParams,
  fileName?: string
): void {
  if (!params.transactions || params.transactions.length === 0) return;
  const doc = buildAccurateCategoryPdfDoc(params);
  const finalName = fileName || `Laporan_Pemetaan_Kategori_Accurate_${params.reportTitle.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
  doc.save(finalName);
}

export function buildAccurateCategoryPdfBlob(params: AccurateCategoryPdfParams): Blob {
  const doc = buildAccurateCategoryPdfDoc(params);
  return doc.output('blob');
}

export function buildAccurateClipboardText(params: AccurateCategoryPdfParams): string {
  const groups = groupAccurateTransactionsByCategory(params.transactions || []);
  const totalExpense = (params.transactions || []).reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const kasCode = params.kasAccountCode || '110102';
  const kasName = params.kasAccountName || 'Petty Cash Lapangan';

  let text = `=== REKAP PEMETAAN AKUN ACCURATE (OPSI 2 - PER KATEGORI) ===\n`;
  text += `Judul: ${params.reportTitle}\n`;
  if (params.period) text += `Periode: ${params.period}\n`;
  text += `Akun Kas (Kredit): [${kasCode}] ${kasName}\n`;
  text += `Total Beban: Rp ${totalExpense.toLocaleString('id-ID')}\n\n`;
  text += `--- RINGKASAN PER AKUN ---\n`;
  groups.forEach((g, idx) => {
    text += `${idx + 1}. [${g.accountCode}] ${g.accountName}: Rp ${g.totalAmount.toLocaleString('id-ID')} (${g.items.length} transaksi)\n`;
  });
  text += `\n--- RINCIAN PER KATEGORI (URUT WAKTU) ---\n`;
  groups.forEach((g, idx) => {
    text += `\n${idx + 1}. [${g.accountCode}] ${g.accountName} — Subtotal: Rp ${g.totalAmount.toLocaleString('id-ID')}\n`;
    g.items.forEach((t, i) => {
      text += `   ${i + 1}. ${t.date || '-'} | ${t.description} | ${t.recipient || '-'} | Rp ${(Number(t.amount) || 0).toLocaleString('id-ID')}\n`;
    });
  });
  return text;
}
