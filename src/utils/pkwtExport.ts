import JSZip from 'jszip';
import jsPDF from 'jspdf';

export interface PkwtExportValues {
  nomorSurat: string;
  kotaPerjanjian: string;
  tglPerjanjian: string;
  namaPerusahaan: string;
  alamatPerusahaan: string;
  direkturNama: string;
  direkturJabatan: string;
  namaKaryawan: string;
  jenisKelamin: string;
  noKtp: string;
  tempatLahir: string;
  tanggalLahirText: string;
  alamatKtp: string;
  tempatPenerimaan: string;
  durasiKontrak: string;
  tglMulai: string;
  tglSelesai: string;
  posisi: string;
  atasanJabatan: string;
  gajiStr: string;
  gajiWords: string;
  tanggalCutoffMulai: string;
  tanggalCutoffSelesai: string;
  tanggalTtdPerusahaan: string;
  tanggalTtdKaryawan: string;
}

const getSafeFilename = (namaKaryawan: string, ext: string): string => {
  const clean = (namaKaryawan || 'Template_Kosong')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `Surat_Perjanjian_Kerja_NMSA_${clean || 'Template'}.${ext}`;
};

const triggerBlobDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
};

// =========================
// MICROSOFT WORD (.DOCX)
// =========================

const escXml = (s: string): string =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

interface DocxRunOpts {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  sizePt?: number; // e.g. 10.5
}

const wRun = (text: string, opts: DocxRunOpts = {}): string => {
  const rPrParts: string[] = [
    '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>',
    '<w:color w:val="000000"/>',
  ];
  if (opts.bold) rPrParts.push('<w:b/><w:bCs/>');
  if (opts.italic) rPrParts.push('<w:i/><w:iCs/>');
  if (opts.underline) rPrParts.push('<w:u w:val="single"/>');
  const halfPts = Math.round((opts.sizePt ?? 10.5) * 2);
  rPrParts.push(`<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`);

  // Handle explicit newlines safely inside a run
  const lines = String(text ?? '').split(/\r?\n/);
  const inner = lines
    .map((ln, idx) => `${idx > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escXml(ln)}</w:t>`)
    .join('');

  return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr>${inner}</w:r>`;
};

interface DocxParaOpts {
  align?: 'left' | 'center' | 'both' | 'right';
  spaceBefore?: number; // twips
  spaceAfter?: number; // twips
  line?: number; // 240 = single, 320 = 1.33x
}

const wPara = (runs: string | string[], opts: DocxParaOpts = {}): string => {
  const jc = opts.align ? `<w:jc w:val="${opts.align}"/>` : '';
  const before = opts.spaceBefore ?? 0;
  const after = opts.spaceAfter ?? 0;
  const line = opts.line ?? 310;
  const content = Array.isArray(runs) ? runs.join('') : runs;
  return `<w:p><w:pPr>${jc}<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/></w:pPr>${content}</w:p>`;
};

const wPageBreak = (): string => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

const wTableNoBorders = (colWidths: number[], rowsXml: string): string => {
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  const grid = colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
  return `<w:tbl>
  <w:tblPr>
    <w:tblW w:w="${totalW}" w:type="dxa"/>
    <w:tblLayout w:type="fixed"/>
    <w:tblBorders>
      <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="0" w:type="dxa"/>
      <w:left w:w="0" w:type="dxa"/>
      <w:bottom w:w="0" w:type="dxa"/>
      <w:right w:w="0" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>
  <w:tblGrid>${grid}</w:tblGrid>
  ${rowsXml}
</w:tbl>`;
};

const wCell = (widthTwips: number, contentXml: string, padBottom = 0): string =>
  `<w:tc>
    <w:tcPr>
      <w:tcW w:w="${widthTwips}" w:type="dxa"/>
      <w:tcMar><w:bottom w:w="${padBottom}" w:type="dxa"/></w:tcMar>
      <w:vAlign w:val="top"/>
    </w:tcPr>
    ${contentXml}
  </w:tc>`;

const wClauseTable = (
  items: Array<{ num: string; content: string | string[]; padBottom?: number }>
): string => {
  const numW = 540;
  const textW = 9098;
  const rows = items
    .map((it, idx) => {
      const pb = it.padBottom ?? (idx === items.length - 1 ? 0 : 180);
      return `<w:tr>${wCell(numW, wPara(wRun(it.num)), pb)}${wCell(
        textW,
        Array.isArray(it.content)
          ? it.content.join('')
          : wPara(it.content, { align: 'both' }),
        pb
      )}</w:tr>`;
    })
    .join('');
  return wTableNoBorders([numW, textW], rows);
};

export async function exportPkwtToDocx(v: PkwtExportValues): Promise<void> {
  const zip = new JSZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:color w:val="000000"/>
        <w:sz w:val="21"/>
        <w:szCs w:val="21"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:before="0" w:after="0" w:line="310" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
</w:styles>`;

  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:zoom w:percent="100"/>
  <w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
  </w:compat>
</w:settings>`;

  const durasiText = v.durasiKontrak || '........';
  const posisiDisplay = v.posisi ? ` ${v.posisi} ` : '                              ';
  const gajiDisplay = v.gajiStr ? ` ${v.gajiStr} ` : '                  ';
  const gajiWordsDisplay = v.gajiWords || '..........................................';

  // PAGE 1
  const p1Header = [
    wPara(wRun('PERJANJIAN KERJA WAKTU TERTENTU', { bold: true, sizePt: 12.5 }), {
      align: 'center',
      spaceAfter: 80,
    }),
    wPara(wRun(`No:${v.nomorSurat ? ` ${v.nomorSurat}` : ''}`, { bold: true, sizePt: 11 }), {
      align: 'center',
      spaceAfter: 260,
    }),
    wPara(
      [
        wRun(`Perjanjian Kerja Waktu Tertentu ini dibuat di ${v.kotaPerjanjian} pada hari ini `),
        wRun(v.tglPerjanjian, { bold: true }),
        wRun(' oleh dan antara:'),
      ],
      { spaceAfter: 280 }
    ),
  ].join('');

  const p1Party1 = wTableNoBorders(
    [420, 1780, 240, 7198],
    `<w:tr>${wCell(420, wPara(wRun('1.')), 140)}${wCell(1780, wPara(wRun('Nama')), 140)}${wCell(
      240,
      wPara(wRun(':')),
      140
    )}${wCell(7198, wPara(wRun(v.namaPerusahaan, { bold: true })), 140)}</w:tr>
     <w:tr>${wCell(420, wPara(''), 60)}${wCell(1780, wPara(wRun('Alamat')), 60)}${wCell(
      240,
      wPara(wRun(':')),
      60
    )}${wCell(7198, wPara(wRun(v.alamatPerusahaan)), 60)}</w:tr>`
  );

  const p1Rep = [
    wPara(
      [
        wRun('dalam hal ini diwakili oleh '),
        wRun(v.direkturNama, { bold: true }),
        wRun(' dalam kapasitasnya sebagai '),
        wRun(v.direkturJabatan, { bold: true }),
      ],
      { spaceBefore: 240, spaceAfter: 160 }
    ),
    wPara(wRun('Untuk selanjutnya disebut Pihak Pertama/Perusahaan.'), { spaceAfter: 280 }),
  ].join('');

  const p1Party2Row = (num: string, label: string, val: string) =>
    `<w:tr>${wCell(420, wPara(wRun(num)), 50)}${wCell(1780, wPara(wRun(label)), 50)}${wCell(
      240,
      wPara(wRun(':', { bold: true })),
      50
    )}${wCell(7198, wPara(wRun(val || ' ', { bold: true })), 50)}</w:tr>`;

  const p1Party2 = wTableNoBorders(
    [420, 1780, 240, 7198],
    [
      p1Party2Row('2.', 'Nama', v.namaKaryawan),
      p1Party2Row('', 'Jenis Kelamin', v.jenisKelamin),
      p1Party2Row('', 'No. KTP', v.noKtp),
      p1Party2Row('', 'Tempat /', v.tempatLahir),
      p1Party2Row('', 'Tanggal Lahir', v.tanggalLahirText),
      p1Party2Row('', 'Alamat', v.alamatKtp),
    ].join('')
  );

  const p1Recitals = [
    wPara(
      wRun(
        'Bertindak untuk dan atas nama sendiri, untuk selanjutnya disebut sebagai Pihak Kedua/Pekerja.'
      ),
      { spaceBefore: 280, spaceAfter: 120 }
    ),
    wPara(
      [
        wRun('Bahwa, Perusahaan adalah pemilik '),
        wRun('PT. Nusantara Mineral Sukses Abadi', { bold: true }),
        wRun(
          ', Perusahaan bermaksud untuk mempekerjakan Pekerja dan Pekerja setuju untuk dipekerjakan oleh Perusahaan.'
        ),
      ],
      { spaceAfter: 180 }
    ),
    wPara(
      wRun(
        'Oleh karenanya, kedua belah pihak telah sepakat untuk mengadakan perjanjian kerja dengan syarat dan ketentuan sebagaimana tercantum di bawah ini :'
      ),
      { spaceAfter: 260 }
    ),
    wPara(wRun('PASAL 1', { bold: true }), { align: 'center', spaceAfter: 30 }),
    wPara(wRun('Tempat Penerimaan', { bold: true }), { align: 'center', spaceAfter: 180 }),
    wPara(
      [wRun('Tempat penerimaan Pekerja adalah di '), wRun(v.tempatPenerimaan, { bold: true })],
      { spaceAfter: 280 }
    ),
    wPara(wRun('PASAL 2', { bold: true }), { align: 'center', spaceAfter: 30 }),
    wPara(wRun('Jangka Waktu', { bold: true }), { align: 'center', spaceAfter: 260 }),
    wClauseTable([
      {
        num: '2.1',
        content: wRun(
          `Perjanjian ini berlaku selama ${durasiText} sejak ${v.tglMulai} sampai ${v.tglSelesai}`
        ),
        padBottom: 200,
      },
      {
        num: '2.2',
        content: [
          wRun('Dalam keadaan mendesak, '),
          wRun('force majeure', { italic: true }),
          wRun(
            ' atau bersifat non teknis, perusahaan dapat memundurkan tanggal bergabung karyawan maksimal 1 (satu) bulan dari tanggal kontrak pada poin 2.1 diatas, jika terjadi perubahan pada tanggal bergabung, karyawan akan diinformasikan selambat-lambatnya 2 (dua) hari sebelum tanggal bergabung.'
          ),
        ].join(''),
      },
    ]),
  ].join('');

  // PAGE 2
  const p2 = [
    wPara(wRun('PASAL 3', { bold: true }), { align: 'center', spaceBefore: 160, spaceAfter: 30 }),
    wPara(wRun('Tugas, Penempatan dan Mutasi/Mobilisasi', { bold: true }), {
      align: 'center',
      spaceAfter: 280,
    }),
    wClauseTable([
      {
        num: '3.1',
        content: [
          wPara(wRun('Pekerja ditugaskan untuk bekerja di Perusahaan sebagai berikut:'), {
            spaceAfter: 160,
          }),
          wPara(
            [wRun('      Posisi: ', { bold: true }), wRun(posisiDisplay, { bold: true, underline: true })],
            { spaceAfter: 160 }
          ),
          wPara([
            wRun('di dalam tugas / jabatan tersebut bertanggung jawab kepada '),
            wRun(`${v.atasanJabatan}.`, { bold: true }),
          ]),
        ],
        padBottom: 200,
      },
      {
        num: '3.2',
        content: wRun(
          'Pekerja terikat dan berkewajiban untuk melaksanakan tugas Pekerjaan yang telah disepakati dengan sebaik-baiknya sesuai dengan kecakapan dan kemampuannya.'
        ),
        padBottom: 200,
      },
      {
        num: '3.3',
        content: wRun(
          'Untuk kepentingan pelaksanaan tugas Pekerjaan dan atau untuk kepentingan aktivitas Perusahaan (dalam hal ini termasuk usaha efisiensi Perusahaan) dan atau dalam rangka pembinaan Pekerja, atasan atau pimpinan Perusahaan berhak mengatur pembagian tugas kerja sesuai dengan kemampuannya dengan cara memindahkan Pekerja dari suatu jenis Pekerjaan / tempat / seksi / bagian / divisi ke jenis Pekerjaan / tempat / seksi / bagian / divisi lain, dalam jaringan perusahaan dan Pekerja bersedia sepenuhnya mematuhi penugasan tersebut di atas.'
        ),
        padBottom: 200,
      },
      {
        num: '3.4',
        content: wRun(
          'Anda akan diberikan rincian tugas dan tanggung jawab berkenaan dengan jabatan yang anda tempati. Adapun rincian tugas dan tanggungjawab tersebut dapat berubah dari waktu ke waktu dan sepenuhnya merupakan kewenangan dari perusahaan.'
        ),
      },
    ]),
    wPara(wRun('PASAL 4', { bold: true }), { align: 'center', spaceBefore: 360, spaceAfter: 30 }),
    wPara(wRun('Hari dan Waktu Kerja', { bold: true }), { align: 'center', spaceAfter: 280 }),
    wClauseTable([
      {
        num: '4.1',
        content: wRun(
          'Hari dan waktu kerja Pekerja mengikuti jadwal yang diatur dalam Peraturan Perusahaan yang berlaku di Perusahaan.'
        ),
        padBottom: 100,
      },
      {
        num: '4.2',
        content: wRun(
          'Dalam hal dan kondisi tertentu sesuai dengan kebutuhan kegiatan operasi Perusahaan, Perusahaan akan mengadakan penyesuaian dan atau pengaturan kembali waktu dan jadwal kerja tersebut di atas dan Pekerja bersedia dan dapat menerima pengaturan tersebut.'
        ),
        padBottom: 100,
      },
      {
        num: '4.3',
        content: wRun(
          'Untuk pelaksanaan dari penyesuaian dan pengaturan tersebut di atas, Perusahaan akan memberitahukan dengan tenggang waktu yang cukup memadai kepada Pekerja.'
        ),
        padBottom: 100,
      },
      {
        num: '4.4',
        content: wRun(
          'Bilamana Perusahaan menganggap perlu karena adanya tugas Pekerjaan yang sifatnya mendesak untuk diselesaikan, Pekerja diminta kesediaannya untuk menyelesaikan pekerjaannya hingga selesai.'
        ),
        padBottom: 100,
      },
      {
        num: '4.5',
        content: wRun(
          'Anda setuju untuk bekerja keras dengan penuh kesungguhan dan dengan kemampuan, pengalaman dan potensi yang anda miliki, untuk melakukan segala pekerjaan yang dibutuhkan dan dianggap baik serta bermanfaat bagi Perusahaan. Seluruh tugas dan kewajiban harus dilaksanakan baik di perusahaan ataupun di tempat lain yang disesuaikan dengan kebutuhan, peluang, serta bisnis dari perusahaan.'
        ),
      },
    ]),
  ].join('');

  // PAGE 3
  const p3 = [
    wPara(wRun('PASAL 5', { bold: true }), { align: 'center', spaceBefore: 160, spaceAfter: 30 }),
    wPara(wRun('Hubungan Kerja', { bold: true }), { align: 'center', spaceAfter: 280 }),
    wClauseTable([
      {
        num: '5.1.',
        content: wRun(
          'Selama hubungan kerja dengan Perusahaan, Pekerja wajib mematuhi dan melaksanakan segala peraturan yang berlaku di Perusahaan.'
        ),
        padBottom: 200,
      },
      {
        num: '5.2.',
        content: wRun(
          'Pekerja wajib menjunjung tinggi Visi, Misi dan Nilai-nilai perusahaan yang merupakan Visi, Misi dan nilai-nilai yang mengikat setiap Pekerja yang bekerja di jaringan perusahaan secara global, termasuk di Perusahaan dalam menghadapi tantangan etika dan hukum dalam pekerjaan sehari-hari.'
        ),
        padBottom: 200,
      },
      {
        num: '5.3.',
        content: wRun(
          'Pekerja akan merahasiakan segala sesuatu yang dapat dianggap sebagai rahasia Perusahaan dalam arti yang seluas-luasnya dalam pengertian hukum dan menjaga kerahasiaan pendapatan Pekerja.'
        ),
        padBottom: 200,
      },
      {
        num: '5.4.',
        content: wRun(
          'Untuk pelanggaran dalam Pasal 5.1, 5.2, 5.3 dan 5.4 tersebut di atas, Perusahaan berhak untuk menuntut secara hukum (pidana) dan atau pengganti kerugian tertentu yang telah diderita sebenarnya oleh Perusahaan (perdata), disamping sanksi-sanksi lainnya sesuai dengan ketentuan perundang- undangan yang berlaku.'
        ),
        padBottom: 200,
      },
      {
        num: '5.5.',
        content: wRun(
          'Setiap waktu Perusahaan boleh mengadakan beberapa program, yang mungkin memberikan manfaat yang tidak terikat dalam perjanjian kerja. Program semacam ini sewaktu-waktu dapat diubah, ditunda atau tidak dilanjutkan berdasarkan kebijaksanaan Perusahaan yang sifatnya mutlak.'
        ),
      },
    ]),
    wPara(wRun('PASAL 6', { bold: true }), { align: 'center', spaceBefore: 320, spaceAfter: 30 }),
    wPara(wRun('Upah, Tunjangan dan Fasilitas', { bold: true }), {
      align: 'center',
      spaceAfter: 260,
    }),
    wClauseTable([
      {
        num: '6.1.',
        content: [
          wRun('Upah bulanan anda adalah '),
          wRun('IDR', { bold: true }),
          wRun(' '),
          wRun(gajiDisplay, { bold: true, underline: true }),
          wRun(`,- net (${gajiWordsDisplay}) Upah tersebut terdiri dari gaji pokok.`),
        ].join(''),
        padBottom: 200,
      },
      {
        num: '6.2.',
        content: [
          wRun(
            'Waktu dan cara pembayaran upah bulanan dan tunjangan-tunjangan adalah selambat-lambatnya pada akhir bulan kalender setiap bulannya dengan cara transfer ke rekening atas nama Pekerja. Penghitungan upah setiap bulannya dihitung dari tanggal '
          ),
          wRun(v.tanggalCutoffMulai, { bold: true }),
          wRun(' sampai '),
          wRun(v.tanggalCutoffSelesai, { bold: true }),
          wRun(' setiap bulannya.'),
        ].join(''),
      },
    ]),
    wPara(wRun('PASAL 7', { bold: true }), { align: 'center', spaceBefore: 380, spaceAfter: 30 }),
    wPara(wRun('Penilaian Prestasi Kerja', { bold: true }), {
      align: 'center',
      spaceAfter: 260,
    }),
    wClauseTable([
      {
        num: '7.1',
        content: wRun(
          'Perusahaan akan melakukan Penilaian Prestasi Kerja sekurang-kurangnya satu kali dalam setahun. Peraturan dan Pedoman pelaksanaan Penilaian Prestasi Kerja diatur secara tersendiri.'
        ),
        padBottom: 200,
      },
      {
        num: '7.2',
        content: wRun(
          'Penilaian atas keberhasilan Perusahaan sangat tergantung pada mutu pekerjaan dari Pekerja. Apabila Pekerja menunjukkan prestasi kerja di bawah standard yang ditentukan, maka Perusahaan akan memberikan kesempatan kepada Pekerja untuk memperbaiki prestasi kerjanya.'
        ),
      },
    ]),
  ].join('');

  // PAGE 4
  const workerSigRuns = v.namaKaryawan
    ? [wRun(`${v.namaKaryawan} (pekerja)`)]
    : [wRun('                       ', { underline: true }), wRun(' (pekerja)')];

  const sigTable = wTableNoBorders(
    [5590, 4048],
    `<w:tr>
       ${wCell(5590, wPara(wRun('PIHAK PERUSAHAAN:', { bold: true })))}
       ${wCell(4048, wPara(wRun('PIHAK KARYAWAN:', { bold: true })))}
     </w:tr>
     <w:tr>
       ${wCell(5590, wPara(wRun(' '), { spaceAfter: 1080 }))}
       ${wCell(4048, wPara(wRun(' '), { spaceAfter: 1080 }))}
     </w:tr>
     <w:tr>
       ${wCell(
         5590,
         [
           wPara(wRun(v.direkturNama)),
           wPara(wRun(v.direkturJabatan)),
           wPara(
             wRun(
               `Tanggal: ${v.tanggalTtdPerusahaan ? v.tanggalTtdPerusahaan : ''}`
             )
           ),
         ].join('')
       )}
       ${wCell(
         4048,
         [
           wPara(workerSigRuns),
           wPara(
             wRun(`Tanggal: ${v.tanggalTtdKaryawan ? v.tanggalTtdKaryawan : ''}`)
           ),
         ].join('')
       )}
     </w:tr>`
  );

  const p4 = [
    wClauseTable([
      {
        num: '7.3',
        content: wRun(
          'Perusahaan berhak mengeluarkan Surat Peringatan I, II dan III yang masing-masing berlaku selama 6 (enam) bulan kepada Pekerja apabila Pekerja tidak menunjukkan adanya perbaikan dalam prestasi kerjanya.'
        ),
        padBottom: 200,
      },
      {
        num: '7.4',
        content: wRun(
          'Apabila Pekerja mendapat penilaian di bawah rata-rata dalam masa kontrak dan atau selama dua kali berturut-turut dan atau setelah mendapatkan Surat Peringatan selama tiga kali, maka Perusahaan berhak melakukan proses pemutusan hubungan kerja terhadap Pekerja.'
        ),
      },
    ]),
    wPara(wRun('PASAL 8', { bold: true }), { align: 'center', spaceBefore: 360, spaceAfter: 30 }),
    wPara(wRun('Penutup', { bold: true }), { align: 'center', spaceAfter: 260 }),
    wClauseTable([
      {
        num: '8.1',
        content: wRun(
          'Jika terjadi perselisihan yang timbul dalam hubungan kerja ini, kedua belah pihak sepakat akan mengusahakan penyelesaian secara musyawarah kekeluargaan.'
        ),
        padBottom: 200,
      },
      {
        num: '8.1',
        content: wRun(
          'Apabila penyelesaian secara musyawarah kekeluargaan tidak dapat diselesaikan, maka kedua belah pihak sepakat menyerahkan masalahnya ke instansi yang bertanggung jawab di bidang ketenagakerjaan sebagai langkah terakhir.'
        ),
        padBottom: 200,
      },
      {
        num: '8.3',
        content: wRun(
          'Perjanjian Kerja Waktu Tertentu ini dibuat dalam rangkap 2 (dua) dan masing-masing mempunyai kekuatan hukum yang sama.'
        ),
        padBottom: 200,
      },
      {
        num: '8.4',
        content: wRun(
          'Ketentuan-ketentuan dalam Perjanjian ini tidak dapat diubah atau diganti kecuali secara tertulis dan ditandatangani oleh Perusahaan dan Pekerja.'
        ),
        padBottom: 200,
      },
      {
        num: '8.5',
        content: wRun(
          'Hal-hal yang belum ditetapkan dalam Perjanjian ini akan mengacu kepada Peraturan Perusahaan dan Undang-undang Ketenagakerjaan yang berlaku.'
        ),
      },
    ]),
    wPara(
      wRun(
        'Bilamana semua hal yang tercantum dalam perjanjian kerja ini telah sepenuhnya anda pahami dari segi syarat dan kondisi berkenaan dengan pekerjaan anda, tolong tandatangani perjanjian ini secara rangkap dua, satu aslinya untuk anda dan satu salinan lagi untuk dikembalikan kepada kami dalam waktu 5 hari dari tanggal perjanjian kerja ini dan bilamana melampaui tanggal tersebut maka  ini tidak berlaku lagi'
      ),
      { align: 'both', spaceBefore: 260, spaceAfter: 340 }
    ),
    sigTable,
  ].join('');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${p1Header}
    ${p1Party1}
    ${p1Rep}
    ${p1Party2}
    ${p1Recitals}
    ${wPageBreak()}
    ${p2}
    ${wPageBreak()}
    ${p3}
    ${wPageBreak()}
    ${p4}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1588" w:right="1134" w:bottom="1020" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/settings.xml', settingsXml);
  zip.file('word/document.xml', documentXml);

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  triggerBlobDownload(blob, getSafeFilename(v.namaKaryawan, 'docx'));
}

// =========================
// PDF (.PDF) via jsPDF
// =========================

interface RichToken {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

const drawRichParagraph = (
  doc: jsPDF,
  tokens: RichToken[],
  x: number,
  y: number,
  maxW: number,
  lineH: number,
  fontSize = 10.5
): number => {
  // Flatten into word-level tokens preserving spaces & formatting
  const words: Array<RichToken & { width: number }> = [];
  doc.setFontSize(fontSize);

  tokens.forEach((tok) => {
    const style =
      tok.bold && tok.italic
        ? 'bolditalic'
        : tok.bold
        ? 'bold'
        : tok.italic
        ? 'italic'
        : 'normal';
    doc.setFont('helvetica', style);
    const parts = String(tok.text || '').split(/(\s+)/);
    parts.forEach((part) => {
      if (!part) return;
      words.push({
        text: part,
        bold: tok.bold,
        italic: tok.italic,
        underline: tok.underline,
        width: doc.getTextWidth(part),
      });
    });
  });

  // Pack into lines
  const lines: Array<Array<RichToken & { width: number }>> = [];
  let curLine: Array<RichToken & { width: number }> = [];
  let curW = 0;

  words.forEach((wd) => {
    const isSpace = /^\s+$/.test(wd.text);
    if (curLine.length === 0 && isSpace) return;
    if (curW + wd.width > maxW && curLine.length > 0 && !isSpace) {
      // Trim trailing whitespace on line
      while (curLine.length > 0 && /^\s+$/.test(curLine[curLine.length - 1].text)) {
        curLine.pop();
      }
      lines.push(curLine);
      curLine = [wd];
      curW = wd.width;
    } else {
      curLine.push(wd);
      curW += wd.width;
    }
  });
  if (curLine.length > 0) {
    lines.push(curLine);
  }

  let cy = y;
  lines.forEach((ln) => {
    let cx = x;
    ln.forEach((wd) => {
      const style =
        wd.bold && wd.italic
          ? 'bolditalic'
          : wd.bold
          ? 'bold'
          : wd.italic
          ? 'italic'
          : 'normal';
      doc.setFont('helvetica', style);
      doc.text(wd.text, cx, cy);
      if (wd.underline) {
        doc.setLineWidth(0.25);
        doc.line(cx, cy + 0.8, cx + wd.width, cy + 0.8);
      }
      cx += wd.width;
    });
    cy += lineH;
  });

  return cy;
};

export function exportPkwtToPdf(v: PkwtExportValues): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const marginX = 20;
  const contentW = pageW - marginX * 2;
  const lineH = 5.05;
  const fs = 10.2;
  const numColW = 9.5;
  const clauseTextX = marginX + numColW;
  const clauseTextW = contentW - numColW;

  const durasiText = v.durasiKontrak || '........';

  const drawClauseTitle = (y: number, pasal: string, title: string): number => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(fs);
    doc.text(pasal, pageW / 2, y, { align: 'center' });
    doc.text(title, pageW / 2, y + 5, { align: 'center' });
    return y + 12.5;
  };

  const drawClauseItem = (y: number, num: string, tokens: RichToken[], gapAfter = 4.5): number => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fs);
    doc.text(num, marginX, y);
    const endY = drawRichParagraph(doc, tokens, clauseTextX, y, clauseTextW, lineH, fs);
    return endY + gapAfter;
  };

  doc.setTextColor(0, 0, 0);

  // ========= PAGE 1 =========
  let y = 28;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('PERJANJIAN KERJA WAKTU TERTENTU', pageW / 2, y, { align: 'center' });
  y += 6.2;
  doc.setFontSize(11);
  doc.text(`No:${v.nomorSurat ? ` ${v.nomorSurat}` : ''}`, pageW / 2, y, { align: 'center' });
  y += 10;

  y = drawRichParagraph(
    doc,
    [
      { text: `Perjanjian Kerja Waktu Tertentu ini dibuat di ${v.kotaPerjanjian} pada hari ini ` },
      { text: v.tglPerjanjian, bold: true },
      { text: ' oleh dan antara:' },
    ],
    marginX,
    y,
    contentW,
    lineH,
    fs
  );
  y += 6;

  // Party 1
  const labelX = marginX + 8;
  const colonX = marginX + 38;
  const valX = marginX + 42;
  const valW = contentW - 42;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fs);
  doc.text('1.', marginX, y);
  doc.text('Nama', labelX, y);
  doc.text(':', colonX, y);
  doc.setFont('helvetica', 'bold');
  doc.text(v.namaPerusahaan, valX, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.text('Alamat', labelX, y);
  doc.text(':', colonX, y);
  const addr1Lines = doc.splitTextToSize(v.alamatPerusahaan, valW);
  doc.text(addr1Lines, valX, y);
  y += addr1Lines.length * lineH + 5;

  y = drawRichParagraph(
    doc,
    [
      { text: 'dalam hal ini diwakili oleh ' },
      { text: v.direkturNama, bold: true },
      { text: ' dalam kapasitasnya sebagai ' },
      { text: v.direkturJabatan, bold: true },
    ],
    marginX,
    y,
    contentW,
    lineH,
    fs
  );
  y += 2.5;
  doc.setFont('helvetica', 'normal');
  doc.text('Untuk selanjutnya disebut Pihak Pertama/Perusahaan.', marginX, y);
  y += 10;

  // Party 2
  const p2Rows: Array<[string, string, string]> = [
    ['2.', 'Nama', v.namaKaryawan],
    ['', 'Jenis Kelamin', v.jenisKelamin],
    ['', 'No. KTP', v.noKtp],
    ['', 'Tempat /', v.tempatLahir],
    ['', 'Tanggal Lahir', v.tanggalLahirText],
    ['', 'Alamat', v.alamatKtp],
  ];
  p2Rows.forEach(([no, lbl, val]) => {
    doc.setFont('helvetica', 'normal');
    if (no) doc.text(no, marginX, y);
    doc.text(lbl, labelX, y);
    doc.setFont('helvetica', 'bold');
    doc.text(':', colonX, y);
    const valLines = val ? doc.splitTextToSize(val, valW) : [''];
    doc.text(valLines, valX, y);
    y += Math.max(1, valLines.length) * 4.8 + 0.8;
  });

  y += 6;
  y = drawRichParagraph(
    doc,
    [
      {
        text: 'Bertindak untuk dan atas nama sendiri, untuk selanjutnya disebut sebagai Pihak Kedua/Pekerja.',
      },
    ],
    marginX,
    y,
    contentW,
    lineH,
    fs
  );
  y += 2;
  y = drawRichParagraph(
    doc,
    [
      { text: 'Bahwa, Perusahaan adalah pemilik ' },
      { text: 'PT. Nusantara Mineral Sukses Abadi', bold: true },
      {
        text: ', Perusahaan bermaksud untuk mempekerjakan Pekerja dan Pekerja setuju untuk dipekerjakan oleh Perusahaan.',
      },
    ],
    marginX,
    y,
    contentW,
    lineH,
    fs
  );
  y += 3;
  y = drawRichParagraph(
    doc,
    [
      {
        text: 'Oleh karenanya, kedua belah pihak telah sepakat untuk mengadakan perjanjian kerja dengan syarat dan ketentuan sebagaimana tercantum di bawah ini :',
      },
    ],
    marginX,
    y,
    contentW,
    lineH,
    fs
  );
  y += 7;

  // Pasal 1
  y = drawClauseTitle(y, 'PASAL 1', 'Tempat Penerimaan');
  y = drawRichParagraph(
    doc,
    [
      { text: 'Tempat penerimaan Pekerja adalah di ' },
      { text: v.tempatPenerimaan, bold: true },
    ],
    marginX,
    y,
    contentW,
    lineH,
    fs
  );
  y += 8;

  // Pasal 2
  y = drawClauseTitle(y, 'PASAL 2', 'Jangka Waktu');
  y += 2;
  y = drawClauseItem(
    y,
    '2.1',
    [
      {
        text: `Perjanjian ini berlaku selama ${durasiText} sejak ${v.tglMulai} sampai ${v.tglSelesai}`,
      },
    ],
    5
  );
  drawClauseItem(
    y,
    '2.2',
    [
      { text: 'Dalam keadaan mendesak, ' },
      { text: 'force majeure', italic: true },
      {
        text: ' atau bersifat non teknis, perusahaan dapat memundurkan tanggal bergabung karyawan maksimal 1 (satu) bulan dari tanggal kontrak pada poin 2.1 diatas, jika terjadi perubahan pada tanggal bergabung, karyawan akan diinformasikan selambat-lambatnya 2 (dua) hari sebelum tanggal bergabung.',
      },
    ],
    0
  );

  // ========= PAGE 2 =========
  doc.addPage();
  y = 32;
  y = drawClauseTitle(y, 'PASAL 3', 'Tugas, Penempatan dan Mutasi/Mobilisasi');
  y += 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fs);
  doc.text('3.1', marginX, y);
  doc.text('Pekerja ditugaskan untuk bekerja di Perusahaan sebagai berikut:', clauseTextX, y);
  y += 8;
  doc.setFont('helvetica', 'bold');
  const posLabel = 'Posisi: ';
  doc.text(posLabel, clauseTextX + 6, y);
  const posX = clauseTextX + 6 + doc.getTextWidth(posLabel);
  if (v.posisi) {
    doc.text(v.posisi, posX + 1.5, y);
    const pw = Math.max(40, doc.getTextWidth(v.posisi) + 3);
    doc.setLineWidth(0.25);
    doc.line(posX, y + 0.9, posX + pw, y + 0.9);
  } else {
    doc.setLineWidth(0.25);
    doc.line(posX, y + 0.9, posX + 52, y + 0.9);
  }
  y += 8;
  y = drawRichParagraph(
    doc,
    [
      { text: 'di dalam tugas / jabatan tersebut bertanggung jawab kepada ' },
      { text: `${v.atasanJabatan}.`, bold: true },
    ],
    clauseTextX,
    y,
    clauseTextW,
    lineH,
    fs
  );
  y += 5;

  y = drawClauseItem(
    y,
    '3.2',
    [
      {
        text: 'Pekerja terikat dan berkewajiban untuk melaksanakan tugas Pekerjaan yang telah disepakati dengan sebaik-baiknya sesuai dengan kecakapan dan kemampuannya.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '3.3',
    [
      {
        text: 'Untuk kepentingan pelaksanaan tugas Pekerjaan dan atau untuk kepentingan aktivitas Perusahaan (dalam hal ini termasuk usaha efisiensi Perusahaan) dan atau dalam rangka pembinaan Pekerja, atasan atau pimpinan Perusahaan berhak mengatur pembagian tugas kerja sesuai dengan kemampuannya dengan cara memindahkan Pekerja dari suatu jenis Pekerjaan / tempat / seksi / bagian / divisi ke jenis Pekerjaan / tempat / seksi / bagian / divisi lain, dalam jaringan perusahaan dan Pekerja bersedia sepenuhnya mematuhi penugasan tersebut di atas.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '3.4',
    [
      {
        text: 'Anda akan diberikan rincian tugas dan tanggung jawab berkenaan dengan jabatan yang anda tempati. Adapun rincian tugas dan tanggungjawab tersebut dapat berubah dari waktu ke waktu dan sepenuhnya merupakan kewenangan dari perusahaan.',
      },
    ],
    12
  );

  y = drawClauseTitle(y, 'PASAL 4', 'Hari dan Waktu Kerja');
  y += 2;
  y = drawClauseItem(
    y,
    '4.1',
    [
      {
        text: 'Hari dan waktu kerja Pekerja mengikuti jadwal yang diatur dalam Peraturan Perusahaan yang berlaku di Perusahaan.',
      },
    ],
    3.5
  );
  y = drawClauseItem(
    y,
    '4.2',
    [
      {
        text: 'Dalam hal dan kondisi tertentu sesuai dengan kebutuhan kegiatan operasi Perusahaan, Perusahaan akan mengadakan penyesuaian dan atau pengaturan kembali waktu dan jadwal kerja tersebut di atas dan Pekerja bersedia dan dapat menerima pengaturan tersebut.',
      },
    ],
    3.5
  );
  y = drawClauseItem(
    y,
    '4.3',
    [
      {
        text: 'Untuk pelaksanaan dari penyesuaian dan pengaturan tersebut di atas, Perusahaan akan memberitahukan dengan tenggang waktu yang cukup memadai kepada Pekerja.',
      },
    ],
    3.5
  );
  y = drawClauseItem(
    y,
    '4.4',
    [
      {
        text: 'Bilamana Perusahaan menganggap perlu karena adanya tugas Pekerjaan yang sifatnya mendesak untuk diselesaikan, Pekerja diminta kesediaannya untuk menyelesaikan pekerjaannya hingga selesai.',
      },
    ],
    3.5
  );
  drawClauseItem(
    y,
    '4.5',
    [
      {
        text: 'Anda setuju untuk bekerja keras dengan penuh kesungguhan dan dengan kemampuan, pengalaman dan potensi yang anda miliki, untuk melakukan segala pekerjaan yang dibutuhkan dan dianggap baik serta bermanfaat bagi Perusahaan. Seluruh tugas dan kewajiban harus dilaksanakan baik di perusahaan ataupun di tempat lain yang disesuaikan dengan kebutuhan, peluang, serta bisnis dari perusahaan.',
      },
    ],
    0
  );

  // ========= PAGE 3 =========
  doc.addPage();
  y = 32;
  y = drawClauseTitle(y, 'PASAL 5', 'Hubungan Kerja');
  y += 2;
  y = drawClauseItem(
    y,
    '5.1.',
    [
      {
        text: 'Selama hubungan kerja dengan Perusahaan, Pekerja wajib mematuhi dan melaksanakan segala peraturan yang berlaku di Perusahaan.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '5.2.',
    [
      {
        text: 'Pekerja wajib menjunjung tinggi Visi, Misi dan Nilai-nilai perusahaan yang merupakan Visi, Misi dan nilai-nilai yang mengikat setiap Pekerja yang bekerja di jaringan perusahaan secara global, termasuk di Perusahaan dalam menghadapi tantangan etika dan hukum dalam pekerjaan sehari-hari.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '5.3.',
    [
      {
        text: 'Pekerja akan merahasiakan segala sesuatu yang dapat dianggap sebagai rahasia Perusahaan dalam arti yang seluas-luasnya dalam pengertian hukum dan menjaga kerahasiaan pendapatan Pekerja.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '5.4.',
    [
      {
        text: 'Untuk pelanggaran dalam Pasal 5.1, 5.2, 5.3 dan 5.4 tersebut di atas, Perusahaan berhak untuk menuntut secara hukum (pidana) dan atau pengganti kerugian tertentu yang telah diderita sebenarnya oleh Perusahaan (perdata), disamping sanksi-sanksi lainnya sesuai dengan ketentuan perundang- undangan yang berlaku.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '5.5.',
    [
      {
        text: 'Setiap waktu Perusahaan boleh mengadakan beberapa program, yang mungkin memberikan manfaat yang tidak terikat dalam perjanjian kerja. Program semacam ini sewaktu-waktu dapat diubah, ditunda atau tidak dilanjutkan berdasarkan kebijaksanaan Perusahaan yang sifatnya mutlak.',
      },
    ],
    11
  );

  y = drawClauseTitle(y, 'PASAL 6', 'Upah, Tunjangan dan Fasilitas');
  y += 2;
  const gajiTokenText = v.gajiStr ? ` ${v.gajiStr} ` : '                    ';
  const gajiWordsText = v.gajiWords || '..........................................';
  y = drawClauseItem(
    y,
    '6.1.',
    [
      { text: 'Upah bulanan anda adalah ' },
      { text: 'IDR ', bold: true },
      { text: gajiTokenText, bold: true, underline: true },
      { text: `,- net (${gajiWordsText}) Upah tersebut terdiri dari gaji pokok.` },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '6.2.',
    [
      {
        text: 'Waktu dan cara pembayaran upah bulanan dan tunjangan-tunjangan adalah selambat-lambatnya pada akhir bulan kalender setiap bulannya dengan cara transfer ke rekening atas nama Pekerja. Penghitungan upah setiap bulannya dihitung dari tanggal ',
      },
      { text: v.tanggalCutoffMulai, bold: true },
      { text: ' sampai ' },
      { text: v.tanggalCutoffSelesai, bold: true },
      { text: ' setiap bulannya.' },
    ],
    12
  );

  y = drawClauseTitle(y, 'PASAL 7', 'Penilaian Prestasi Kerja');
  y += 2;
  y = drawClauseItem(
    y,
    '7.1',
    [
      {
        text: 'Perusahaan akan melakukan Penilaian Prestasi Kerja sekurang-kurangnya satu kali dalam setahun. Peraturan dan Pedoman pelaksanaan Penilaian Prestasi Kerja diatur secara tersendiri.',
      },
    ],
    5
  );
  drawClauseItem(
    y,
    '7.2',
    [
      {
        text: 'Penilaian atas keberhasilan Perusahaan sangat tergantung pada mutu pekerjaan dari Pekerja. Apabila Pekerja menunjukkan prestasi kerja di bawah standard yang ditentukan, maka Perusahaan akan memberikan kesempatan kepada Pekerja untuk memperbaiki prestasi kerjanya.',
      },
    ],
    0
  );

  // ========= PAGE 4 =========
  doc.addPage();
  y = 28;
  y = drawClauseItem(
    y,
    '7.3',
    [
      {
        text: 'Perusahaan berhak mengeluarkan Surat Peringatan I, II dan III yang masing-masing berlaku selama 6 (enam) bulan kepada Pekerja apabila Pekerja tidak menunjukkan adanya perbaikan dalam prestasi kerjanya.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '7.4',
    [
      {
        text: 'Apabila Pekerja mendapat penilaian di bawah rata-rata dalam masa kontrak dan atau selama dua kali berturut-turut dan atau setelah mendapatkan Surat Peringatan selama tiga kali, maka Perusahaan berhak melakukan proses pemutusan hubungan kerja terhadap Pekerja.',
      },
    ],
    12
  );

  y = drawClauseTitle(y, 'PASAL 8', 'Penutup');
  y += 2;
  y = drawClauseItem(
    y,
    '8.1',
    [
      {
        text: 'Jika terjadi perselisihan yang timbul dalam hubungan kerja ini, kedua belah pihak sepakat akan mengusahakan penyelesaian secara musyawarah kekeluargaan.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '8.1',
    [
      {
        text: 'Apabila penyelesaian secara musyawarah kekeluargaan tidak dapat diselesaikan, maka kedua belah pihak sepakat menyerahkan masalahnya ke instansi yang bertanggung jawab di bidang ketenagakerjaan sebagai langkah terakhir.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '8.3',
    [
      {
        text: 'Perjanjian Kerja Waktu Tertentu ini dibuat dalam rangkap 2 (dua) dan masing-masing mempunyai kekuatan hukum yang sama.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '8.4',
    [
      {
        text: 'Ketentuan-ketentuan dalam Perjanjian ini tidak dapat diubah atau diganti kecuali secara tertulis dan ditandatangani oleh Perusahaan dan Pekerja.',
      },
    ],
    5
  );
  y = drawClauseItem(
    y,
    '8.5',
    [
      {
        text: 'Hal-hal yang belum ditetapkan dalam Perjanjian ini akan mengacu kepada Peraturan Perusahaan dan Undang-undang Ketenagakerjaan yang berlaku.',
      },
    ],
    7
  );

  y = drawRichParagraph(
    doc,
    [
      {
        text: 'Bilamana semua hal yang tercantum dalam perjanjian kerja ini telah sepenuhnya anda pahami dari segi syarat dan kondisi berkenaan dengan pekerjaan anda, tolong tandatangani perjanjian ini secara rangkap dua, satu aslinya untuk anda dan satu salinan lagi untuk dikembalikan kepada kami dalam waktu 5 hari dari tanggal perjanjian kerja ini dan bilamana melampaui tanggal tersebut maka  ini tidak berlaku lagi',
      },
    ],
    marginX,
    y,
    contentW,
    lineH,
    fs
  );

  // Signatures
  y += 10;
  const sigRightX = marginX + contentW * 0.58;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(fs);
  doc.text('PIHAK PERUSAHAAN:', marginX, y);
  doc.text('PIHAK KARYAWAN:', sigRightX, y);

  y += 28;
  doc.setFont('helvetica', 'normal');
  doc.text(v.direkturNama, marginX, y);
  doc.text(v.direkturJabatan, marginX, y + 5);
  doc.text(
    `Tanggal: ${v.tanggalTtdPerusahaan ? v.tanggalTtdPerusahaan : ''}`,
    marginX,
    y + 10
  );

  if (v.namaKaryawan) {
    doc.text(`${v.namaKaryawan} (pekerja)`, sigRightX, y);
  } else {
    doc.setLineWidth(0.25);
    doc.line(sigRightX, y + 0.8, sigRightX + 38, y + 0.8);
    doc.text('(pekerja)', sigRightX + 40, y);
  }
  doc.text(
    `Tanggal: ${v.tanggalTtdKaryawan ? v.tanggalTtdKaryawan : ''}`,
    sigRightX,
    y + 5
  );

  doc.save(getSafeFilename(v.namaKaryawan, 'pdf'));
}
