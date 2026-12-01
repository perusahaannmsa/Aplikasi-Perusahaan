import React from 'react';
import { EmployeeLeaveLetter } from '../types';
import { NusantaraLogo } from './NusantaraLogo';

interface LeaveLetterDocumentProps {
  letter: EmployeeLeaveLetter;
  id?: string;
}

const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const formatDateDdMmYyyy = (isoDate?: string): string => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return '';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

export const formatDateIndonesianLong = (isoDate?: string): string => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return '';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  const monthIdx = Math.max(0, Math.min(11, parseInt(m, 10) - 1));
  return `${d} ${INDONESIAN_MONTHS[monthIdx]} ${y}`;
};

export const LeaveLetterDocument: React.FC<LeaveLetterDocumentProps> = ({
  letter,
  id = 'leave-letter-printable-document',
}) => {
  const isBlank = Boolean(letter.isBlankTemplate);
  const showKop = letter.showKopSurat !== false;
  const yearFallback = (letter.tanggalSurat || new Date().toISOString().slice(0, 10)).slice(0, 4) || '2026';

  const nomorDisplay = isBlank
    ? letter.nomorSurat?.trim() || `....... /SP-CUTI/HRD/......./${yearFallback}`
    : letter.nomorSurat?.trim() || `....... /SP-CUTI/HRD/......./${yearFallback}`;

  const namaKaryawanDisplay = isBlank ? letter.namaKaryawan || '' : letter.namaKaryawan || '';
  const divisiDisplay = isBlank
    ? letter.divisi || ''
    : letter.divisi || letter.jabatanPemohon || '';

  const periodeDisplay = (() => {
    if (isBlank) {
      return letter.periodeCutiCustom?.trim() || '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)';
    }
    if (letter.periodeCutiCustom && letter.periodeCutiCustom.trim()) {
      return letter.periodeCutiCustom.trim();
    }
    const start = formatDateDdMmYyyy(letter.tanggalMulai);
    const end = formatDateDdMmYyyy(letter.tanggalSelesai);
    if (start && end) {
      return start === end ? start : `${start} – ${end}`;
    }
    if (start) return start;
    return '... - ...... 2027 (dd/mm/yyyy) – dd/mm/yyyy)';
  })();

  const alasanDisplay = isBlank
    ? letter.alasanCuti?.trim() || '............'
    : letter.alasanCuti?.trim() || '............';

  const sisaCutiDisplay = (() => {
    const raw = String(letter.sisaCuti ?? '').trim();
    if (isBlank) {
      return raw && raw !== '.......' ? `${raw} Hari` : '....... Hari';
    }
    if (raw === '' || raw === '.......') return '....... Hari';
    return /hari$/i.test(raw) ? raw : `${raw} Hari`;
  })();

  const rekanDisplay = isBlank
    ? letter.namaRekanPengganti?.trim() || '......................................'
    : letter.namaRekanPengganti?.trim() || '......................................';

  const divisiPenggantiDisplay = isBlank
    ? letter.divisiPengganti?.trim() || '......................................'
    : letter.divisiPengganti?.trim() || '......................................';

  const kota = letter.kotaSurat?.trim() || 'Jakarta';
  const tanggalSuratText = isBlank
    ? `${kota}, ………… - ${yearFallback}`
    : letter.tanggalSurat
    ? `${kota}, ${formatDateIndonesianLong(letter.tanggalSurat)}`
    : `${kota}, ………… - ${yearFallback}`;

  const pemohonSignName =
    !isBlank && letter.tampilkanNamaPemohonDiTtd !== false && letter.namaKaryawan.trim()
      ? letter.namaKaryawan.trim()
      : '';
  const pemohonSignRole =
    !isBlank && letter.tampilkanNamaPemohonDiTtd !== false
      ? (letter.jabatanPemohon || letter.divisi || '').trim()
      : '';

  // 4 Kolom Tanda Tangan Gaya F1 Garis Terbuka (Nama di atas garis, Jabatan di bawah garis, tanpa kotak penutup)
  const signatureColumns = [
    {
      label: letter.labelPemohon || 'Pemohon',
      name: pemohonSignName,
      role: pemohonSignRole,
    },
    {
      label: letter.mengetahui1Label || 'Mengetahui',
      name: letter.mengetahui1Nama || 'Sri Ekowati',
      role: letter.mengetahui1Jabatan || 'Manager Keuangan',
    },
    {
      label: letter.mengetahui2Label || 'Mengetahui',
      name: letter.mengetahui2Nama || 'Harijon',
      role: letter.mengetahui2Jabatan || 'Dir. Keuangan',
    },
    {
      label: letter.menyetujuiLabel || 'Menyetujui',
      name: letter.menyetujuiNama || 'H. Andi Nursyam Halid',
      role: letter.menyetujuiJabatan || 'Direktur Utama',
    },
  ];

  return (
    <div
      id={id}
      className="bg-white text-black mx-auto shadow-md print:shadow-none"
      style={{
        width: '210mm',
        minHeight: '297mm',
        padding: '14mm 18mm 16mm 18mm',
        fontFamily: 'Arial, Helvetica, sans-serif',
        fontSize: '11pt',
        lineHeight: 1.4,
        boxSizing: 'border-box',
      }}
    >
      {/* 1. KOP SURAT RESMI PT. NUSANTARA MINERAL SUKSES ABADI (IDENTIK PDF) */}
      {showKop ? (
        <div className="flex items-center gap-4 pb-2.5 border-b-[2px] border-black mb-5">
          <div className="shrink-0">
            <NusantaraLogo size="md" companyName="PT. NUSANTARA MINERAL SUKSES ABADI" />
          </div>
          <div className="flex-1 text-center pr-2">
            <h1
              className="font-bold uppercase tracking-tight text-black leading-tight"
              style={{ fontSize: '17.5pt', letterSpacing: '-0.01em' }}
            >
              PT. NUSANTARA MINERAL SUKSES ABADI
            </h1>
            <div className="font-bold text-black leading-[1.35] mt-0.5" style={{ fontSize: '9.5pt' }}>
              <div>WISMA NH BUILDING No.. 2B – C LT. 1</div>
              <div>JL. RAYA PASAR MINGGU</div>
              <div>JAKARTA SELATAN, DKI Jakarta 12780</div>
              <div>
                Email :{' '}
                <span className="text-[#1155cc] underline">
                  nusantaramineralsuksesabadi@gmail.com
                </span>
              </div>
              <div>Phone : 021.27533169</div>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ height: '32mm' }} />
      )}

      {/* 2. JUDUL SURAT */}
      <div className="text-center mt-4 mb-4">
        <span
          className="font-bold uppercase text-black underline underline-offset-4"
          style={{ fontSize: '12.5pt', letterSpacing: '0.02em' }}
        >
          SURAT PERMOHONAN CUTI
        </span>
      </div>

      {/* 3. NOMOR SURAT */}
      <div className="mb-4 text-black" style={{ fontSize: '11pt' }}>
        <span className="font-bold">No:</span> <span>{nomorDisplay}</span>
      </div>

      {/* 4. TUJUAN SURAT */}
      <div className="mb-5 leading-[1.35]" style={{ fontSize: '11pt' }}>
        <div>Kepada Yth,</div>
        <div className="font-bold">{letter.kepadaYth?.trim() || 'Direktur Utama'}</div>
        <div>{letter.namaPerusahaan?.trim() || 'PT. Nusantara Mineral Sukses Abadi'}</div>
        <div>Di Tempat</div>
      </div>

      {/* 5. PEMBUKA & IDENTITAS PEMOHON */}
      <div className="mb-3 leading-[1.4]" style={{ fontSize: '11pt' }}>
        <div>Dengan hormat,</div>
        <div>Yang bertanda tangan di bawah ini:</div>
      </div>

      <table className="w-full border-collapse mb-3" style={{ fontSize: '11pt' }}>
        <tbody>
          <tr>
            <td className="align-top py-0.5" style={{ width: '165px' }}>
              Nama Karyawan
            </td>
            <td className="align-top py-0.5 text-center" style={{ width: '18px' }}>
              :
            </td>
            <td className="align-top py-0.5 font-normal text-black">{namaKaryawanDisplay}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5" style={{ width: '165px' }}>
              Divisi/Bagian
            </td>
            <td className="align-top py-0.5 text-center" style={{ width: '18px' }}>
              :
            </td>
            <td className="align-top py-0.5 font-normal text-black">{divisiDisplay}</td>
          </tr>
        </tbody>
      </table>

      {/* 6. DETAIL PERMOHONAN CUTI */}
      <div className="mb-3" style={{ fontSize: '11pt' }}>
        Dengan ini mengajukan permohonan cuti untuk :
      </div>

      <table className="w-full border-collapse mb-4" style={{ fontSize: '11pt' }}>
        <tbody>
          <tr>
            <td className="align-top py-0.5" style={{ width: '105px' }}>
              Periode Cuti
            </td>
            <td className="align-top py-0.5 text-center" style={{ width: '14px' }}>
              :
            </td>
            <td className="align-top py-0.5 text-black">{periodeDisplay}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5" style={{ width: '105px' }}>
              Alasan Cuti
            </td>
            <td className="align-top py-0.5 text-center" style={{ width: '14px' }}>
              :
            </td>
            <td className="align-top py-0.5 text-black whitespace-pre-wrap">{alasanDisplay}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5" style={{ width: '105px' }}>
              Sisa Cuti
            </td>
            <td className="align-top py-0.5 text-center" style={{ width: '14px' }}>
              :
            </td>
            <td className="align-top py-0.5 text-black">{sisaCutiDisplay}</td>
          </tr>
        </tbody>
      </table>

      {/* 7. PELIMPAHAN TANGGUNG JAWAB */}
      <div className="mb-3 leading-[1.4]" style={{ fontSize: '11pt' }}>
        Sebagai bahan pertimbangan, selama saya menjalani cuti, pekerjaan dan tanggung jawab saya
        akan dilimpahkan kepada:
      </div>

      <table className="w-full border-collapse mb-4" style={{ fontSize: '11pt' }}>
        <tbody>
          <tr>
            <td className="align-top py-0.5" style={{ width: '175px' }}>
              Nama Rekan Pengganti
            </td>
            <td className="align-top py-0.5 text-center" style={{ width: '16px' }}>
              :
            </td>
            <td className="align-top py-0.5 text-black">{rekanDisplay}</td>
          </tr>
          <tr>
            <td className="align-top py-0.5" style={{ width: '175px' }}>
              Divisi
            </td>
            <td className="align-top py-0.5 text-center" style={{ width: '16px' }}>
              :
            </td>
            <td className="align-top py-0.5 text-black">{divisiPenggantiDisplay}</td>
          </tr>
        </tbody>
      </table>

      {/* 8. PENUTUP */}
      <div className="mb-4 leading-[1.4]" style={{ fontSize: '11pt' }}>
        Demikian surat permohonan cuti ini saya buat dengan sebenar-benarnya. Besar harapan saya
        agar berkenan menyetujui permohonan ini. Atas perhatian dan kebijaksanaannya, saya ucapkan
        terima kasih.
      </div>

      {/* 9. TANGGAL & HORMAT SAYA */}
      <div className="mb-8 leading-[1.4]" style={{ fontSize: '11pt' }}>
        <div>Hormat saya,</div>
        <div>{tanggalSuratText}</div>
      </div>

      {/* 10. KOLOM TANDA TANGAN 4 PEJABAT GAYA F1 (HANYA GARIS PEMISAH NAMA & JABATAN, TANPA KOTAK TERTUTUP) */}
      <div className="grid grid-cols-4 gap-4 items-start mt-6 w-full">
        {signatureColumns.map((col, idx) => (
          <div
            key={idx}
            className="w-full min-w-0 flex flex-col items-center text-center"
          >
            {/* Status / Label di atas */}
            <div className="font-bold uppercase tracking-wider text-[10px] text-black leading-tight">
              {col.label}
            </div>

            {/* Ruang Tanda Tangan */}
            <div style={{ height: '68px' }} />

            {/* Nama di ATAS garis pemisah */}
            <div className="w-full border-b-[1.5px] border-black pb-0.5 px-1 min-h-[18px] flex items-end justify-center">
              {col.name ? (
                <span className="font-bold uppercase tracking-tight text-[10px] text-black leading-tight text-center break-words">
                  {col.name}
                </span>
              ) : (
                <span className="text-transparent select-none text-[10px]">.</span>
              )}
            </div>

            {/* Jabatan di BAWAH garis pemisah */}
            <div className="w-full pt-0.5 px-1 min-h-[16px]">
              {col.role ? (
                <span className="font-bold uppercase tracking-tight text-[8.5px] text-stone-900 leading-tight block text-center break-words">
                  {col.role}
                </span>
              ) : (
                <span className="text-transparent select-none text-[8.5px]">.</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
