import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { TaxInvoiceKind, TaxInvoiceRecord } from '../types';
import {
  TaxTotalDisplayMode,
  computeDisplayedTotal,
  computeTaxInvoiceSummary,
  formatIdCurrencyNumber,
  getTaxRecapTitle,
  sortTaxInvoices,
} from './coretaxFakturParser';

/**
 * Generates a crisp Landscape A4 PDF matching the exact visual layout of
 * Rekap Faktur Pajak Keluaran / Masukan (gray title banner, solid black header bar,
 * thin black borders, Total row, Credited/Approved/Canceled/Amended summary table,
 * and Paraf signature box on the right).
 */
export function generateCoretaxFakturPdf(params: {
  kind: TaxInvoiceKind;
  yearKey: string;
  monthFilter: string;
  records: TaxInvoiceRecord[];
  companyName?: string;
  totalDisplayMode?: TaxTotalDisplayMode;
}): void {
  const { kind, yearKey, monthFilter, records, totalDisplayMode = 'ALL' } = params;
  const sorted = sortTaxInvoices(records);
  const summary = computeTaxInvoiceSummary(sorted);
  const displayedTotal = computeDisplayedTotal(summary, totalDisplayMode);
  const title = getTaxRecapTitle(kind, yearKey, monthFilter);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 297
  const pageHeight = doc.internal.pageSize.getHeight(); // 210
  const marginX = 7;
  const tableWidth = pageWidth - marginX * 2; // 283

  // Exact column widths summing to 283mm
  const colWidths = [
    8,  // 0: No
    27, // 1: NPWP
    54, // 2: Nama Pembeli / Penjual
    28, // 3: Nomor Faktur Pajak
    18, // 4: Masa Pajak
    11, // 5: Tahun
    18, // 6: Status Faktur
    27, // 7: Harga Jual/Penggantian/DPP
    26, // 8: DPP Nilai Lain/DPP
    22, // 9: PPN
    44, // 10: Referensi
  ]; // total = 283

  // 1. Gray title banner matching Excel & attached PDFs
  const titleY = 18;
  const titleH = 9.5;
  doc.setFillColor(208, 208, 208);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.3);
  doc.rect(marginX, titleY, tableWidth, titleH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(0, 0, 0);
  doc.text(title, marginX + tableWidth / 2, titleY + 6.7, { align: 'center' });

  const npwpHeader =
    kind === 'keluaran' ? 'NPWP Pembeli / Identitas lainnya' : 'NPWP Penjual';
  const nameHeader = kind === 'keluaran' ? 'Nama Pembeli' : 'Nama Penjual';

  const bodyRows = sorted.map((rec, idx) => [
    String(idx + 1),
    rec.npwp || '',
    rec.nama || '',
    rec.nomorFakturPajak || '',
    rec.masaPajak || '',
    rec.tahun ? String(rec.tahun) : '',
    (rec.statusFaktur || '').toUpperCase(),
    formatIdCurrencyNumber(rec.hargaJual),
    formatIdCurrencyNumber(rec.dppNilaiLain),
    formatIdCurrencyNumber(rec.ppn),
    rec.referensi || '',
  ]);

  // Append Total row inside autoTable so borders align perfectly
  bodyRows.push([
    'Total',
    '',
    '',
    '',
    '',
    '',
    '',
    formatIdCurrencyNumber(summary.total.hargaJual, true),
    formatIdCurrencyNumber(summary.total.dppNilaiLain, true),
    formatIdCurrencyNumber(summary.total.ppn, true),
    '',
  ]);

  const totalRowIndex = bodyRows.length - 1;
  const isDense = sorted.length > 28;
  const bodyFontSize = isDense ? 5.6 : 6.4;
  const headerFontSize = isDense ? 5.4 : 5.9;

  autoTable(doc, {
    startY: titleY + titleH,
    margin: { left: marginX, right: marginX, top: 10, bottom: 10 },
    tableWidth,
    head: [
      [
        'No',
        npwpHeader,
        nameHeader,
        'Nomor Faktur Pajak',
        'Masa Pajak',
        'Tahun',
        'Status Faktur',
        'Harga Jual/Penggantian/DPP',
        'DPP Nilai Lain/DPP',
        'PPN',
        'Referensi',
      ],
    ],
    body: bodyRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: bodyFontSize,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.2,
      cellPadding: isDense ? { top: 0.85, right: 1.1, bottom: 0.85, left: 1.1 } : { top: 1.2, right: 1.3, bottom: 1.2, left: 1.3 },
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [0, 0, 0],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: headerFontSize,
      halign: 'center',
      valign: 'middle',
      lineColor: [0, 0, 0],
      lineWidth: 0.2,
      cellPadding: { top: 1.6, right: 0.8, bottom: 1.6, left: 0.8 },
    },
    columnStyles: {
      0: { cellWidth: colWidths[0], halign: 'center' },
      1: { cellWidth: colWidths[1], halign: 'center' },
      2: { cellWidth: colWidths[2], halign: 'center' },
      3: { cellWidth: colWidths[3], halign: 'center' },
      4: { cellWidth: colWidths[4], halign: 'center' },
      5: { cellWidth: colWidths[5], halign: 'center' },
      6: { cellWidth: colWidths[6], halign: 'center' },
      7: { cellWidth: colWidths[7], halign: 'right' },
      8: { cellWidth: colWidths[8], halign: 'right' },
      9: { cellWidth: colWidths[9], halign: 'right' },
      10: { cellWidth: colWidths[10], halign: 'center' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === totalRowIndex) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fontSize = isDense ? 6.0 : 6.7;
        data.cell.styles.fillColor = [255, 255, 255];
        data.cell.styles.cellPadding = { top: 1.3, right: 1.2, bottom: 1.3, left: 1.2 };
        if (data.column.index === 0) {
          data.cell.colSpan = 7;
          data.cell.styles.halign = 'left';
        }
      }
    },
    didDrawCell: (data) => {
      // Slightly heavier bottom border on Total row to match attached PDFs
      if (data.section === 'body' && data.row.index === totalRowIndex) {
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.45);
        doc.line(
          data.cell.x,
          data.cell.y,
          data.cell.x + data.cell.width,
          data.cell.y
        );
        doc.line(
          data.cell.x,
          data.cell.y + data.cell.height,
          data.cell.x + data.cell.width,
          data.cell.y + data.cell.height
        );
      }
    },
  });

  // 2. Summary breakdown block + Paraf box directly below the table
  const lastTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? titleY + titleH + 20;

  const statusRows: Array<{ label: string; hj: number; dpp: number; ppn: number; bold?: boolean }> = [
    {
      label: 'Credited',
      hj: summary.credited.hargaJual,
      dpp: summary.credited.dppNilaiLain,
      ppn: summary.credited.ppn,
    },
    {
      label: 'Approved',
      hj: summary.approved.hargaJual,
      dpp: summary.approved.dppNilaiLain,
      ppn: summary.approved.ppn,
    },
    {
      label: 'Canceled',
      hj: summary.canceled.hargaJual,
      dpp: summary.canceled.dppNilaiLain,
      ppn: summary.canceled.ppn,
    },
    {
      label: 'Amended',
      hj: summary.amended.hargaJual,
      dpp: summary.amended.dppNilaiLain,
      ppn: summary.amended.ppn,
    },
  ];

  if (summary.other.count > 0) {
    statusRows.push({
      label: 'Status Lainnya',
      hj: summary.other.hargaJual,
      dpp: summary.other.dppNilaiLain,
      ppn: summary.other.ppn,
    });
  }

  statusRows.push({
    label: displayedTotal.label,
    hj: displayedTotal.totals.hargaJual,
    dpp: displayedTotal.totals.dppNilaiLain,
    ppn: displayedTotal.totals.ppn,
    bold: true,
  });

  const rowH = 4.3;
  const blankTopGap = 3.8;
  const totalCheckRowH = 4.5;
  const summaryBlockH = blankTopGap + statusRows.length * rowH + totalCheckRowH;

  let blockStartY = lastTableY;
  if (blockStartY + summaryBlockH > pageHeight - 10) {
    doc.addPage('a4', 'landscape');
    blockStartY = 14;
  }

  const labelEndX =
    marginX +
    colWidths[0] +
    colWidths[1] +
    colWidths[2] +
    colWidths[3] +
    colWidths[4] +
    colWidths[5] +
    colWidths[6];
  const hjStartX = labelEndX;
  const hjEndX = hjStartX + colWidths[7];
  const dppEndX = hjEndX + colWidths[8];
  const ppnEndX = dppEndX + colWidths[9];
  const parafStartX = ppnEndX;
  const parafWidth = colWidths[10];

  // Outer thick border around the summary block
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(marginX, blockStartY, tableWidth, summaryBlockH);

  // Horizontal line separating top blank spacer row
  const rowsTopY = blockStartY + blankTopGap;
  doc.setLineWidth(0.25);
  doc.line(marginX, rowsTopY, marginX + tableWidth, rowsTopY);

  // Vertical divider before Paraf box (full height below spacer)
  doc.setLineWidth(0.35);
  doc.line(parafStartX, rowsTopY, parafStartX, blockStartY + summaryBlockH);

  // Vertical dividers for numeric columns inside status rows
  doc.setLineWidth(0.2);
  doc.line(hjStartX, rowsTopY, hjStartX, blockStartY + summaryBlockH);
  doc.line(hjEndX, rowsTopY, hjEndX, blockStartY + summaryBlockH);
  doc.line(dppEndX, rowsTopY, dppEndX, blockStartY + summaryBlockH);

  // Render Paraf title in right box
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(0, 0, 0);
  doc.text('Paraf', parafStartX + parafWidth / 2, rowsTopY + 3.4, { align: 'center' });

  // Render each status row
  let curY = rowsTopY;
  statusRows.forEach((st) => {
    const isTotalRow = Boolean(st.bold);
    doc.setFont('helvetica', isTotalRow ? 'bold' : 'normal');
    doc.setFontSize(isTotalRow ? 6.5 : 6.4);

    if (isTotalRow) {
      doc.setLineWidth(0.3);
      doc.line(marginX, curY, parafStartX, curY);
    }

    const textY = curY + 3.0;
    doc.text(st.label, labelEndX - 1.5, textY, { align: 'right' });

    doc.setFont('helvetica', isTotalRow ? 'bold' : 'normal');
    doc.text(formatIdCurrencyNumber(st.hj, true), hjEndX - 1.2, textY, { align: 'right' });
    doc.text(formatIdCurrencyNumber(st.dpp, true), dppEndX - 1.2, textY, { align: 'right' });
    doc.text(formatIdCurrencyNumber(st.ppn, true), ppnEndX - 1.2, textY, { align: 'right' });

    // Light row separator
    curY += rowH;
    doc.setLineWidth(isTotalRow ? 0.35 : 0.15);
    doc.line(marginX, curY, parafStartX, curY);
  });

  // Final grand total verification line at the very bottom (matches selected total display mode)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  const finalTextY = curY + 3.2;
  doc.text(formatIdCurrencyNumber(displayedTotal.totals.hargaJual, true), hjEndX - 1.2, finalTextY, { align: 'right' });
  doc.text(formatIdCurrencyNumber(displayedTotal.totals.dppNilaiLain, true), dppEndX - 1.2, finalTextY, { align: 'right' });
  doc.text(formatIdCurrencyNumber(displayedTotal.totals.ppn, true), ppnEndX - 1.2, finalTextY, { align: 'right' });

  const yearSlug = yearKey === 'all' ? 'Semua_Tahun' : yearKey;
  const monthSlug = !monthFilter || monthFilter === 'ALL' ? 'Semua_Bulan' : monthFilter;
  const fileName = `Rekap_Faktur_Pajak_${kind === 'keluaran' ? 'Keluaran' : 'Masukan'}_${yearSlug}_${monthSlug}.pdf`;
  doc.save(fileName);
}
