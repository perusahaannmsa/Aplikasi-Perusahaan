import React from 'react';
import { InternalMemo } from '../types';
import { OFFICIAL_KOP_SURAT_IMAGE_URL, parseDari } from '../utils/memoUtils';
import { handleCorporateImageError, normalizeCorporateImageUrl } from '../utils';

interface InternalMemoDocumentProps {
  memo: InternalMemo;
  customLogoUrl?: string;
  customHeaderUrl?: string;
  showKopSurat?: boolean;
  className?: string;
  id?: string;
}

// Cleanly format and sanitize rich text HTML from Word editor or plain text legacy memos
function formatMemoBodyHtml(raw: string | undefined): string {
  if (!raw) return '';

  // If content contains HTML tags (bold, italic, underline, mark, etc.)
  if (/<[a-z][\s\S]*>/i.test(raw)) {
    // Sanitize any dangerous scripts
    return raw
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/on\w+="[^"]*"/gi, '')
      .replace(/on\w+='[^']*'/gi, '');
  }

  // Legacy plain text fallback: convert newlines to <br /> and escape basic symbols
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br />');
}

export const InternalMemoDocument: React.FC<InternalMemoDocumentProps> = ({
  memo,
  customLogoUrl,
  customHeaderUrl,
  showKopSurat,
  className = '',
  id = 'internal-memo-printable-document',
}) => {
  // Pilihan apakah memo menggunakan kop surat atau tanpa kop surat (default: true)
  const isKopSuratEnabled = showKopSurat !== undefined ? showKopSurat : (memo.showKopSurat !== false);

  // Kop Surat Banner Gambar Resmi PT. NMSA (Full Width)
  const isImageHeader = true;
  const rawHeaderUrl = customHeaderUrl || memo.companyHeaderUrl || OFFICIAL_KOP_SURAT_IMAGE_URL;
  const normalizedHeaderUrl = normalizeCorporateImageUrl(rawHeaderUrl);
  const headerImageUrl =
    !normalizedHeaderUrl ||
    normalizedHeaderUrl === '/kop-surat-nmsa-full.png' ||
    normalizedHeaderUrl.includes('kommodo.ai')
      ? OFFICIAL_KOP_SURAT_IMAGE_URL
      : normalizedHeaderUrl;

  // Determine signer mode (default to 3 signers if useThirdSigner or signerCount is 3 or not explicitly 1/2)
  const isThreeSigners =
    memo.signerCount === 3 ||
    memo.useThirdSigner === true ||
    (memo.signerCount === undefined && memo.useSecondSigner !== false && !!memo.penandatanganNama3);

  const isTwoSigners = !isThreeSigners && (memo.signerCount === 2 || memo.useSecondSigner === true);

  // Automatically sync Penandatangan 1 from "Dari" (Pejabat ke-1 otomatis sama dengan Dari)
  const parsedDari = parseDari(memo.dari || '');
  const signer1Nama = memo.penandatanganNama || parsedDari.nama || 'Andi Muhammad Rifki';
  const signer1Jabatan = memo.penandatanganJabatan || parsedDari.jabatan || 'Direktur';

  return (
    <div
      id={id}
      className={`bg-white text-black shadow-md border border-[#e2e8f0] mx-auto p-8 sm:p-12 md:p-14 max-w-[850px] w-full min-h-[1050px] flex flex-col justify-between select-text internal-memo-page memo-word-document ${className}`}
      style={{
        boxSizing: 'border-box',
        fontFamily: "Calibri, 'Calibri (Body)', Aptos, 'Segoe UI', Arial, sans-serif",
        fontSize: '11pt',
        lineHeight: 1.15,
      }}
    >
      <div>
        {/* KOP SURAT RESMI PT. NMSA ATAU MODE TANPA KOP SURAT */}
        {isKopSuratEnabled ? (
          <div className="w-full pb-1 -mt-2 print:mt-0 print:pb-1">
            <img
              src={headerImageUrl}
              alt={memo.companyName || memo.companyHeaderName || "Kop Surat Perusahaan"}
              className="w-full h-auto block"
              style={{
                width: '100%',
                maxWidth: '100%',
                height: 'auto',
                display: 'block',
                imageRendering: '-webkit-optimize-contrast',
              }}
              referrerPolicy="no-referrer"
              onError={(e) => handleCorporateImageError(e.currentTarget, OFFICIAL_KOP_SURAT_IMAGE_URL)}
            />
          </div>
        ) : (
          <div className="w-full">
            {/* Indikator Mode Tanpa Kop Surat (Hanya Tampil di Layar, Tersembunyi Saat Dicetak) */}
            <div className="print:hidden mb-2 p-2 bg-amber-50 border border-amber-300 rounded-xl text-center text-xs font-mono text-amber-900 flex items-center justify-center gap-2 select-none shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
              <strong>Mode Memo Tanpa Kop Surat</strong> &bull; Ruang atas disesuaikan rapi untuk dicetak langsung pada kertas blanko / berkop fisik perusahaan.
            </div>
            {/* Spasi proporsional hemat ruang tanpa kop surat agar memo tidak terlalu jauh dari header fisik */}
            <div className="w-full h-8 sm:h-10 print:h-12 print:block" />
          </div>
        )}

        {/* TITLE & NUMBER - Spasi Rapi Sesuai Word */}
        <div className="text-center my-3 sm:my-3.5 print:my-2.5">
          <h2 className="text-[13pt] print:text-[13pt] font-bold uppercase tracking-wider underline underline-offset-4 text-black">
            INTERNAL MEMO
          </h2>
          <p className="text-[11pt] print:text-[11pt] font-bold text-black mt-1">
            No. : {memo.nomorMemo}
          </p>
        </div>

        {/* RECIPIENT & SUBJECT TABLE (100% Full Width, Sharp 1.5px Black Borders, Spaced Sesuai Word) */}
        <div className="my-5 print:my-4 w-full">
          <table className="w-full border-collapse border-[1.5px] border-black text-[11pt] print:text-[11pt] text-black">
            <tbody>
              <tr className="border-b border-black">
                <td className="w-40 px-3 py-1.5 font-semibold border-r border-black whitespace-nowrap">
                  Hari / Tanggal
                </td>
                <td className="w-6 px-1 text-center font-bold border-r border-black">
                  :
                </td>
                <td className="px-3 py-1.5 font-normal whitespace-nowrap">
                  {memo.hariTanggalDisplay}
                </td>
              </tr>
              <tr className="border-b border-black">
                <td className="px-3 py-1.5 font-semibold border-r border-black">
                  Dari
                </td>
                <td className="px-1 text-center font-bold border-r border-black">
                  :
                </td>
                <td className="px-3 py-1.5 font-normal">
                  {memo.dari}
                </td>
              </tr>
              <tr className="border-b border-black">
                <td className="px-3 py-1.5 font-semibold border-r border-black">
                  Kepada
                </td>
                <td className="px-1 text-center font-bold border-r border-black">
                  :
                </td>
                <td className="px-3 py-1.5 font-normal">
                  {memo.kepada}
                </td>
              </tr>
              <tr>
                <td className="px-3 py-1.5 font-semibold border-r border-black">
                  Perihal
                </td>
                <td className="px-1 text-center font-bold border-r border-black">
                  :
                </td>
                <td className="px-3 py-1.5 font-bold">
                  {memo.perihal}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* SALUTATION & BODY - PERSIS WORD (Calibri 11pt, Justified, Multiple 1.08 Line Spacing) */}
        <div className="mt-6 mb-4 print:mt-5 print:mb-3 text-[11pt] print:text-[11pt] text-black">
          <p className="font-normal mb-3 print:mb-2">Dengan Hormat</p>
          <div
            className="memo-rich-content text-justify leading-[1.15] font-normal text-black"
            style={{
              textAlign: 'justify',
              textJustify: 'inter-word',
              lineHeight: 1.15,
            }}
            dangerouslySetInnerHTML={{ __html: formatMemoBodyHtml(memo.isiSurat) }}
          />
        </div>

        {/* BANK DETAILS (Indented Persis Sesuai Posisi Word Image 3) - Dapat disembunyikan jika memo berupa surat biasa */}
        {memo.includeBankDetails !== false && (
          <div className="my-5 print:my-4 ml-10 sm:ml-20 print:ml-16 text-[11pt] print:text-[11pt] text-black space-y-1.5 print:space-y-1">
            <div className="flex items-baseline">
              <span className="w-36 font-normal text-black">Nama Bank</span>
              <span className="w-6 font-bold">:</span>
              <span className="font-bold text-black">{memo.bankName}</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-36 font-normal text-black">No Rekeing</span>
              <span className="w-6 font-bold">:</span>
              <span className="font-bold font-mono tracking-wider text-black">{memo.accountNumber}</span>
            </div>
            <div className="flex items-baseline">
              <span className="w-36 font-normal text-black">Nama Rekening</span>
              <span className="w-6 font-bold">:</span>
              <span className="font-bold text-black">{memo.accountHolder}</span>
            </div>
          </div>
        )}

        {/* CLOSING PARAGRAPH - Spasi Renggang Sesuai Word */}
        <div className="my-5 print:my-4 text-[11pt] print:text-[11pt] text-black leading-[1.15]">
          <p>{memo.penutup}</p>
        </div>
      </div>

      {/* SIGNATURE BLOCK - Renggang ke Bawah Sesuai Dokumen Word */}
      <div className="mt-14 sm:mt-20 print:mt-14 pt-4 print:pt-2 text-[11pt] print:text-[11pt] text-black print:break-inside-avoid">
        {isThreeSigners ? (
          /* TAMPILAN 3 PENANDATANGAN SESUAI MICROSOFT WORD RESMI */
          <div className="grid grid-cols-12 gap-4 print:gap-4 items-start">
            {/* KOLOM KIRI: Hormat Saya (Andi Muhammad Rifki - Direktur) */}
            <div className="col-span-4 text-center flex flex-col justify-between">
              <p className="font-normal">{memo.salamPenutup || 'Hormat Saya'}</p>
              <div className="h-20 sm:h-24 print:h-20"></div>
              <div>
                <p className="font-bold underline tracking-wide text-black">
                  {signer1Nama}
                </p>
                <p className="text-black font-normal mt-0.5 text-[10.5pt] print:text-[10.5pt]">
                  {signer1Jabatan}
                </p>
              </div>
            </div>

            {/* KOLOM KANAN: Mengetahui dan Menyetujui (Harijon & Abdul Aziz Halid) */}
            <div className="col-span-8 flex flex-col">
              <p className="text-center font-normal mb-0">
                {memo.approvalHeaderTitle || 'Mengetahui dan Menyetujui'}
              </p>
              <div className="grid grid-cols-2 gap-4 print:gap-4 flex-1">
                {/* Penandatangan 2: Harijon - Direktur Keuangan */}
                <div className="text-center flex flex-col justify-between">
                  <div className="h-20 sm:h-24 print:h-20"></div>
                  <div>
                    <p className="font-bold underline tracking-wide text-black">
                      {memo.penandatanganNama2 || 'Harijon'}
                    </p>
                    <p className="text-black font-normal mt-0.5 text-[10.5pt] print:text-[10.5pt]">
                      {memo.penandatanganJabatan2 || 'Direktur Keuangan'}
                    </p>
                  </div>
                </div>

                {/* Penandatangan 3: Abdul Aziz Halid - Direktur Utama ANH */}
                <div className="text-center flex flex-col justify-between">
                  <div className="h-20 sm:h-24 print:h-20"></div>
                  <div>
                    <p className="font-bold underline tracking-wide text-black">
                      {memo.penandatanganNama3 || 'Abdul Aziz Halid'}
                    </p>
                    <p className="text-black font-normal mt-0.5 text-[10.5pt] print:text-[10.5pt]">
                      {memo.penandatanganJabatan3 || 'Direktur Utama ANH'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : isTwoSigners ? (
          /* TAMPILAN 2 PENANDATANGAN */
          <div className="grid grid-cols-2 gap-8 print:gap-4">
            <div>
              <p className="font-normal">{memo.salamPenutup || 'Hormat Saya'}</p>
              <div className="h-20 sm:h-24 print:h-20"></div>
              <p className="font-bold underline tracking-wide text-black">
                {signer1Nama}
              </p>
              <p className="text-[10.5pt] text-black font-normal mt-0.5">
                {signer1Jabatan}
              </p>
            </div>
            <div>
              <p className="font-normal">{memo.salamPenutup2 || 'Menyetujui,'}</p>
              <div className="h-20 sm:h-24 print:h-20"></div>
              <p className="font-bold underline tracking-wide text-black">
                {memo.penandatanganNama2 || 'Harijon'}
              </p>
              <p className="text-[10.5pt] text-black font-normal mt-0.5">
                {memo.penandatanganJabatan2 || 'Direktur Keuangan'}
              </p>
            </div>
          </div>
        ) : (
          /* TAMPILAN 1 PENANDATANGAN */
          <div>
            <p className="font-normal">{memo.salamPenutup || 'Hormat Saya'}</p>
            <div className="h-20 sm:h-24 print:h-20"></div>
            <p className="font-bold underline tracking-wide text-black">
              {signer1Nama}
            </p>
            <p className="text-[10.5pt] text-black font-normal mt-0.5">
              {signer1Jabatan}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
