import React, { useState } from 'react';
import { Download, Copy, Check, ExternalLink, FileSpreadsheet } from 'lucide-react';
import { AccurateMappedTransaction } from '../types';
import {
  groupAccurateTransactionsByCategory,
  downloadAccurateCategoryPdf,
  buildAccurateClipboardText,
} from '../utils/accurateCategoryPdf';

export interface AccurateCategoryReportPagesProps {
  companyName: string;
  reportTitle: string;
  period: string;
  kasAccountCode: string;
  kasAccountName: string;
  custodianName?: string | null;
  mappedAt?: string;
  submissionCode?: string;
  transactions: AccurateMappedTransaction[];
  drivePdfUrl?: string;
  drivePdfName?: string;
  onEditMapping?: () => void;
  isLastPage?: boolean;
  isSharedView?: boolean;
}

/**
 * Tampilan halaman A4 resmi untuk hasil Pemetaan Akun Accurate (Opsi 2: Berdasarkan Kategori & Urut Waktu).
 * Desain selaras dengan PDF Opsi 2 sehingga bisa langsung dilihat, disalin ke Accurate, diunduh, dan dicetak dari menu Cetak/Voucher.
 */
export const AccurateCategoryReportPages: React.FC<AccurateCategoryReportPagesProps> = ({
  companyName,
  reportTitle,
  period,
  kasAccountCode,
  kasAccountName,
  custodianName,
  mappedAt,
  submissionCode,
  transactions,
  drivePdfUrl,
  drivePdfName,
  onEditMapping,
  isLastPage = true,
  isSharedView = false,
}) => {
  const [copied, setCopied] = useState(false);

  const groups = groupAccurateTransactionsByCategory(transactions);
  const totalExpense = transactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const printedDate = (() => {
    if (mappedAt) {
      const d = new Date(mappedAt);
      if (!isNaN(d.getTime())) return d.toLocaleDateString('id-ID');
    }
    return new Date().toLocaleDateString('id-ID');
  })();

  const pdfParams = {
    companyName,
    reportTitle,
    period,
    kasAccountCode,
    kasAccountName,
    custodianName,
    printedDateStr: printedDate,
    transactions,
  };

  const handleDownloadPdf = () => {
    const cleanCode = (submissionCode || '').replace(/[^a-zA-Z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const fileName = drivePdfName || (cleanCode ? `Pemetaan_Accurate_Opsi2_${cleanCode}.pdf` : undefined);
    downloadAccurateCategoryPdf(pdfParams, fileName);
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(buildAccurateClipboardText(pdfParams));
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch (_) {}
  };

  return (
    <div className="w-full flex flex-col items-center space-y-3">
      {/* Screen-only action bar for effortless Accurate entry */}
      {!isSharedView && (
        <div className="w-full max-w-[210mm] bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 print:hidden shadow-3xs">
          <div className="flex items-center gap-2 min-w-0">
            <FileSpreadsheet size={16} className="text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-black text-emerald-950 truncate">
                Pemetaan Akun Accurate — Format Opsi 2 (Per Kategori, Urut Waktu)
              </div>
              <div className="text-[11px] text-emerald-800 truncate">
                {groups.length} Akun COA &bull; {transactions.length} Transaksi &bull; Total Rp {totalExpense.toLocaleString('id-ID')}
                {drivePdfUrl ? ' • PDF tersimpan di Drive transaksi' : ' • Tersimpan di transaksi'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={handleCopyText}
              className="px-2.5 py-1.5 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded-lg text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
              title="Salin rekap & rincian per akun untuk input ke Accurate"
            >
              {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
              <span>{copied ? 'Tersalin!' : 'Salin ke Accurate'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 transition cursor-pointer shadow-3xs"
              title="Unduh file PDF Opsi 2 (Per Kategori)"
            >
              <Download size={12} />
              <span>Unduh PDF Opsi 2</span>
            </button>

            {drivePdfUrl && (
              <a
                href={drivePdfUrl}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1.5 bg-white hover:bg-stone-100 text-stone-800 border border-stone-300 rounded-lg text-[11px] font-bold flex items-center gap-1 transition"
                title="Buka file PDF Opsi 2 tersimpan di Google Drive"
              >
                <ExternalLink size={12} />
                <span>PDF Drive</span>
              </a>
            )}

            {onEditMapping && (
              <button
                type="button"
                onClick={onEditMapping}
                className="px-2.5 py-1.5 bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 rounded-lg text-[11px] font-bold transition cursor-pointer"
              >
                Ubah Pemetaan
              </button>
            )}
          </div>
        </div>
      )}

      {/* Printable A4 Sheet matching Opsi 2 PDF layout */}
      <div
        className={`w-full max-w-[210mm] min-h-[297mm] print:min-h-0 bg-white text-black shadow-md border border-stone-250 print:border-none print:shadow-none print:max-w-none print:w-full px-[14mm] py-[14mm] print:px-[10mm] print:py-[10mm] ${
          !isLastPage ? 'print:break-after-page' : ''
        }`}
        style={{
          boxSizing: 'border-box',
          fontFamily: "Helvetica, Arial, 'Segoe UI', sans-serif",
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        {/* Document Header */}
        <div className="mb-4">
          <h1 className="text-[15pt] font-bold text-black uppercase tracking-tight leading-tight">
            {companyName}
          </h1>
          <h2 className="text-[11pt] font-bold text-black uppercase mt-1 leading-tight">
            REKAP &amp; PEMETAAN AKUN ACCURATE - PER KATEGORI
          </h2>
          <div className="mt-2 space-y-0.5 text-[8.5pt] text-stone-800 leading-snug">
            <div>
              Judul / Sumber: <span className="font-medium text-black">{reportTitle}</span>
            </div>
            <div>
              Tanggal Cetak: {printedDate} | Periode: {period}
            </div>
            <div>
              Akun Kas (Kredit): <span className="font-semibold">[{kasAccountCode}] {kasAccountName}</span> | Total Beban:{' '}
              <span className="font-bold text-black">Rp {totalExpense.toLocaleString('id-ID')}</span>
            </div>
          </div>
        </div>

        {/* 1. Global Summary Table (Emerald Header) */}
        <table className="w-full border-collapse text-[8pt] mb-6">
          <thead>
            <tr
              style={{
                backgroundColor: '#10b981',
                color: '#ffffff',
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
              }}
            >
              <th className="border border-emerald-600 px-2 py-1.5 text-left font-bold w-10">No</th>
              <th className="border border-emerald-600 px-2 py-1.5 text-left font-bold w-24">Kode Akun</th>
              <th className="border border-emerald-600 px-2 py-1.5 text-left font-bold">Nama Akun Accurate</th>
              <th className="border border-emerald-600 px-2 py-1.5 text-left font-bold w-24">Jumlah Item</th>
              <th className="border border-emerald-600 px-2 py-1.5 text-left font-bold w-32">Total Nominal (Rp)</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g, idx) => (
              <tr key={g.accountCode} className="bg-white">
                <td className="border border-stone-300 px-2 py-1.5">{idx + 1}</td>
                <td className="border border-stone-300 px-2 py-1.5 font-mono">{g.accountCode}</td>
                <td className="border border-stone-300 px-2 py-1.5">{g.accountName}</td>
                <td className="border border-stone-300 px-2 py-1.5">{g.items.length}</td>
                <td className="border border-stone-300 px-2 py-1.5 font-mono">
                  Rp {g.totalAmount.toLocaleString('id-ID')}
                </td>
              </tr>
            ))}
            <tr
              className="font-bold"
              style={{
                backgroundColor: '#f3f4f6',
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
              }}
            >
              <td className="border border-stone-300 px-2 py-1.5"></td>
              <td className="border border-stone-300 px-2 py-1.5">TOTAL</td>
              <td className="border border-stone-300 px-2 py-1.5">KESELURUHAN BEBAN</td>
              <td className="border border-stone-300 px-2 py-1.5">{transactions.length}</td>
              <td className="border border-stone-300 px-2 py-1.5 font-mono">
                Rp {totalExpense.toLocaleString('id-ID')}
              </td>
            </tr>
          </tbody>
        </table>

        {/* 2. Per-Category Chronological Tables */}
        <div className="space-y-5">
          {groups.map((group, gIdx) => (
            <div key={group.accountCode} className="break-inside-avoid-page">
              <div className="text-[9.5pt] font-bold text-[#1e293b] mb-1.5">
                {gIdx + 1}. [{group.accountCode}] {group.accountName} &mdash; Subtotal: Rp{' '}
                {group.totalAmount.toLocaleString('id-ID')} ({group.items.length} Transaksi)
              </div>

              <table className="w-full border-collapse text-[7.5pt]">
                <thead>
                  <tr
                    style={{
                      backgroundColor: '#2c3e50',
                      color: '#ffffff',
                      WebkitPrintColorAdjust: 'exact',
                      printColorAdjust: 'exact',
                    }}
                  >
                    <th className="px-2 py-1.5 text-center font-bold w-9">No</th>
                    <th className="px-2 py-1.5 text-left font-bold w-24">Tanggal Transaksi</th>
                    <th className="px-2 py-1.5 text-left font-bold">Keterangan / Uraian Belanja</th>
                    <th className="px-2 py-1.5 text-left font-bold w-36">Penerima / Toko</th>
                    <th className="px-2 py-1.5 text-right font-bold w-28">Nominal (Rp)</th>
                  </tr>
                </thead>
                <tbody>
                  {group.items.map((item, idx) => (
                    <tr
                      key={item.id || idx}
                      style={{
                        backgroundColor: idx % 2 === 0 ? '#f8fafc' : '#ffffff',
                        WebkitPrintColorAdjust: 'exact',
                        printColorAdjust: 'exact',
                      }}
                    >
                      <td className="px-2 py-1.5 text-center border-b border-stone-200">{idx + 1}</td>
                      <td className="px-2 py-1.5 border-b border-stone-200 whitespace-nowrap font-mono">
                        {item.date || '-'}
                      </td>
                      <td className="px-2 py-1.5 border-b border-stone-200">{item.description || '-'}</td>
                      <td className="px-2 py-1.5 border-b border-stone-200">{item.recipient || '-'}</td>
                      <td className="px-2 py-1.5 text-right border-b border-stone-200 whitespace-nowrap font-mono">
                        Rp {(Number(item.amount) || 0).toLocaleString('id-ID')}
                      </td>
                    </tr>
                  ))}
                  <tr
                    className="font-bold"
                    style={{
                      backgroundColor: '#f0f5f5',
                      WebkitPrintColorAdjust: 'exact',
                      printColorAdjust: 'exact',
                    }}
                  >
                    <td className="px-2 py-1.5"></td>
                    <td className="px-2 py-1.5"></td>
                    <td className="px-2 py-1.5">Subtotal [{group.accountCode}]</td>
                    <td className="px-2 py-1.5">{group.items.length} Item</td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap font-mono">
                      Rp {group.totalAmount.toLocaleString('id-ID')}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
        </div>

        {/* 3. Signature Block */}
        <div className="mt-10 grid grid-cols-3 gap-6 text-[8.5pt] break-inside-avoid">
          <div>
            <div className="font-bold text-black">Dibuat Oleh:</div>
            <div className="text-stone-800">Kasir / Pemegang Petty Cash</div>
            <div className="mt-14 pt-1 border-t border-black w-40">
              ( {custodianName || '.....................'} )
            </div>
          </div>

          <div>
            <div className="font-bold text-black">Diverifikasi Oleh:</div>
            <div className="text-stone-800">Accounting / Verifikator</div>
            <div className="mt-14 pt-1 border-t border-black w-40">
              ( ..................... )
            </div>
          </div>

          <div>
            <div className="font-bold text-black">Disetujui Oleh:</div>
            <div className="text-stone-800">Direktur Keuangan / PM</div>
            <div className="mt-14 pt-1 border-t border-black w-40">
              ( ..................... )
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
