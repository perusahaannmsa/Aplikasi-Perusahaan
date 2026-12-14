import * as XLSX from "@e965/xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { AttendanceRecord, Worker, WeeklyReport } from "../types";

function formatLocalYYYYMMDD(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getSafeDates(startDateStr: string): string[] {
  const dates: string[] = [];
  const parts = startDateStr.split("-");
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  
  const current = new Date(year, month, day);
  for (let i = 0; i < 5; i++) {
    dates.push(formatLocalYYYYMMDD(current));
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

export function isWorkerIncludedForWeek(
  worker: Worker,
  weekStartDate: string,
  weekDates: string[],
  records?: AttendanceRecord[]
): boolean {
  if (!worker || worker.workerCategory === "lapangan") return false;
  if (worker.isActive !== false) return true;

  const hasActivityInWeek = (records || []).some((r) => {
    if (r.workerId !== worker.id) return false;
    return weekDates.some((d) => {
      if (r.attendance?.[d] === true) return true;
      const custom = r.customStatus?.[d];
      if (typeof custom === "string" && custom.trim() !== "") return true;
      const reason = r.reasons?.[d];
      if (typeof reason === "string" && reason.trim() !== "") return true;
      return false;
    });
  });

  if (worker.deactivatedWeekStart) {
    // Jika dinonaktifkan minggu ini -> tetap tampil di laporan minggu ini
    if (weekStartDate === worker.deactivatedWeekStart) return true;
    // Jika minggu depan atau sesudah minggu penonaktifan -> otomatis hilang
    if (weekStartDate > worker.deactivatedWeekStart) return false;
    // Jika minggu sebelum penonaktifan -> tampil jika ada riwayat di minggu tersebut
    return hasActivityInWeek;
  }

  // Fallback untuk karyawan non-aktif lama tanpa deactivatedWeekStart:
  // tampil di minggu tersebut hanya jika sudah ada data absen di minggu tersebut
  return hasActivityInWeek;
}

export function generateWeeklyReportHTML(
  report: WeeklyReport, 
  workers: Worker[], 
  signatures?: { [workerId: string]: string },
  autoPrint: boolean = false
): string {
  const dates = getSafeDates(report.weekStartDate);
  const dayNames = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"];
  const activeHoWorkers = workers.filter((w) =>
    isWorkerIncludedForWeek(w, report.weekStartDate, dates, report.records)
  );
  const workerMap = new Map(activeHoWorkers.map((w) => [w.id, w]));

  // Fix duplicated validRecords by grabbing the first one for each workerId
  const uniqueRecordsMap = new Map();
  report.records.forEach((r) => {
    if (workerMap.has(r.workerId)) {
      if (!uniqueRecordsMap.has(r.workerId)) {
        uniqueRecordsMap.set(r.workerId, { ...r });
      } else {
        // Merge attendance and customStatus just in case they were split across multiple records
        const existing = uniqueRecordsMap.get(r.workerId);
        existing.attendance = { ...existing.attendance, ...r.attendance };
        existing.customStatus = { ...existing.customStatus, ...r.customStatus };
      }
    }
  });
  const validRecords = Array.from(uniqueRecordsMap.values());

  const totalCost = validRecords.reduce((sum, r) => {
    let presentDaysForThisWeek = 0;
    dates.forEach((d) => {
      if (r.attendance[d] === true && (!r.customStatus || (r.customStatus[d] !== "Meeting" && r.customStatus[d] !== "Izin" && r.customStatus[d] !== "Sakit"))) presentDaysForThisWeek++;
    });
    return sum + (presentDaysForThisWeek * r.dailyAllowance);
  }, 0);

  const tableRows = validRecords.map((record: any, index) => {
    const worker = workerMap.get(record.workerId);
    let totalAttendance = 0;
    
    const dayCells = dates.map((date) => {
      const customVal = record.customStatus?.[date];
      if (customVal) {
        if (customVal === "Sakit") {
          return `<td class="text-center font-bold" style="color: #ea580c; font-size: 8px; background-color: #fdf8f6;">Sakit</td>`;
        } else if (customVal === "Izin") {
          return `<td class="text-center font-bold" style="color: #0284c7; font-size: 8px; background-color: #f0f9ff;">Izin</td>`;
        } else if (customVal === "Meeting") {
          return `<td class="text-center font-bold" style="color: #0f172a; font-size: 8px; background-color: #f8fafc;">Meeting</td>`;
        }
      }

      const status = record.attendance[date] as any;
      if (status === true) {
        totalAttendance++;
        return `<td class="text-center font-bold" style="color: #16a34a; font-size: 8px;">Hadir</td>`;
      } else if (status === "Sakit") {
        return `<td class="text-center font-bold" style="color: #ea580c; font-size: 8px; background-color: #fdf8f6;">Sakit</td>`;
      } else if (status === "Izin") {
        return `<td class="text-center font-bold" style="color: #0284c7; font-size: 8px; background-color: #f0f9ff;">Izin</td>`;
      } else {
        return `<td class="text-center" style="color: #94a3b8; font-size: 8px;">-</td>`;
      }
    }).join("");

    const totalAllowance = totalAttendance * record.dailyAllowance;

    const workerSignatureUrl = signatures?.[record.workerId];
    let signatureContent = "";
    if (workerSignatureUrl) {
      signatureContent = `
        <div style="display: flex; flex-direction: column; align-items: ${index % 2 === 0 ? 'flex-start' : 'flex-end'}; padding: 1px 4px;">
          <span style="font-size: 6.5px; color: #64748b; font-weight: bold; margin-bottom: 1px;">${index + 1}. Paraf</span>
          <img src="${workerSignatureUrl}" style="max-height: 24px; max-width: 80px; object-fit: contain; background: transparent; mix-blend-mode: multiply;" />
        </div>
      `;
    } else {
      signatureContent = index % 2 === 0 
        ? `<div style="text-align: left; padding-left: 4px; font-size: 7.5px; font-weight: bold; color: #475569;">${index + 1}. .............</div>`
        : `<div style="text-align: right; padding-right: 4px; font-size: 7.5px; font-weight: bold; color: #475569;">${index + 1}. .............</div>`;
    }

    return `
      <tr>
        <td class="text-center font-mono" style="color: #64748b; font-size: 8px; padding: 4px 2px;">${index + 1}</td>
        <td style="padding: 4px 6px;">
          <div style="font-weight: bold; color: #0f172a; font-size: 8.5px; line-height: 1.1;">${worker?.name || "Karyawan Tidak Dikenal"}</div>
          <div style="font-size: 7.5px; color: #64748b; margin-top: 1px;">${worker?.role || "-"}</div>
        </td>
        ${dayCells}
        <td class="text-center font-bold" style="background-color: #f8fafc; font-size: 8.5px; padding: 4px 2px;">${totalAttendance} H</td>
        <td class="text-right font-mono" style="font-size: 8px; padding: 4px 4px;">${record.dailyAllowance.toLocaleString("id-ID")}</td>
        <td class="text-right font-mono font-bold" style="background-color: #f8fafc; font-size: 8.5px; padding: 4px 4px;">${totalAllowance.toLocaleString("id-ID")}</td>
        <td style="width: 100px; vertical-align: middle; padding: 2px; background-color: #fff;">
          ${signatureContent}
        </td>
      </tr>
    `;
  }).join("");

  return `
    <html>
      <head>
        <title>Rekap Uang Makan Mingguan - ${report.weekStartDate}</title>
        <style>
          @page {
            size: A4 portrait;
            margin: 8mm;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            color: #1e293b;
            padding: 0;
            margin: 0;
            font-size: 9px;
            line-height: 1.35;
            background-color: #fff;
          }
          .header {
            display: flex;
            align-items: center;
            justify-content: flex-start;
            gap: 15px;
            margin-bottom: 12px;
            border-bottom: 2px solid #0f172a;
            padding-bottom: 8px;
            text-align: left;
          }
          .logo {
            height: 52px;
            width: auto;
            object-fit: contain;
          }
          .header-text {
            display: flex;
            flex-direction: column;
            justify-content: center;
          }
          .header h1 {
            margin: 0 0 2px 0;
            font-size: 13px;
            color: #1e3a8a;
            font-weight: 800;
            letter-spacing: 0.3px;
            line-height: 1.2;
          }
          .header h2 {
            margin: 0;
            font-size: 10px;
            color: #0f172a;
            text-transform: uppercase;
            letter-spacing: 0.3px;
            line-height: 1.2;
          }
          .meta-container {
            display: flex;
            justify-content: space-between;
            margin-bottom: 12px;
            background-color: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 8px 12px;
          }
          .meta-table {
            border-collapse: collapse;
            width: 48%;
          }
          .meta-table td {
            padding: 2px 0;
            font-size: 9px;
            vertical-align: top;
          }
          .meta-label {
            font-weight: 600;
            width: 120px;
            color: #475569;
          }
          .meta-value {
            color: #0f172a;
          }
          .report-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 20px;
          }
          .report-table th {
            background-color: #f1f5f9;
            border: 1px solid #cbd5e1;
            padding: 5px 3px;
            font-weight: 700;
            font-size: 8px;
            text-transform: uppercase;
            color: #334155;
            text-align: center;
          }
          .report-table td {
            border: 1px solid #cbd5e1;
            padding: 4px 4px;
            font-size: 8px;
            vertical-align: middle;
          }
          .text-center { text-align: center; }
          .text-right { text-align: right; }
          .font-bold { font-weight: bold; }
          .font-mono { font-family: monospace; }
          
          .signature-container {
            display: flex;
            justify-content: space-between;
            margin-top: 30px;
            page-break-inside: avoid;
            padding: 0 20px;
          }
          .signature-box {
            width: 220px;
            text-align: center;
          }
          .signature-title {
            font-size: 9px;
            margin-bottom: 6px;
            color: #334155;
            font-weight: 600;
            line-height: 1.3;
          }
          .signature-name-wrapper {
            display: inline-block;
            min-width: 155px;
            text-align: center;
            margin: 0 auto;
          }
          .signature-name {
            font-weight: 800;
            font-size: 9.5px;
            color: #0f172a;
            line-height: 1.4;
            padding: 0 10px;
            margin-bottom: 3px;
          }
          .signature-line {
            height: 1.2px;
            background-color: #0f172a;
            width: 100%;
          }
          .signature-role {
            font-size: 8.5px;
            color: #64748b;
            margin-top: 4px;
          }
          
          @media print {
            body {
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <img src="https://i.postimg.cc/h4xHWqwV/Gemini-Generated-Image-2xaj9v2xaj9v2xaj.png" alt="Logo PT" class="logo" crossOrigin="anonymous" />
          <div class="header-text">
            <h1>PT. NUSANTARA MINERAL SUKSES ABADI</h1>
            <h2>Laporan Absensi & Uang Makan Mingguan Karyawan</h2>
          </div>
        </div>
        
        <div class="meta-container">
          <table class="meta-table">
            <tr>
              <td class="meta-label">Periode Mingguan</td>
              <td class="meta-value">: &nbsp; <strong>${report.weekStartDate} s/d ${report.weekEndDate}</strong></td>
            </tr>
            <tr>
              <td class="meta-label">Jumlah Karyawan Aktif</td>
              <td class="meta-value">: &nbsp; ${validRecords.length} Orang</td>
            </tr>
            <tr>
              <td class="meta-label">Hari Operasional</td>
              <td class="meta-value">: &nbsp; Senin - Jumat</td>
            </tr>
          </table>
          
          <table class="meta-table">
            <tr>
              <td class="meta-label">Total Uang Makan</td>
              <td class="meta-value" style="font-size: 10px;">: &nbsp; <strong style="color: #1e3a8a;">Rp ${totalCost.toLocaleString("id-ID")}</strong></td>
            </tr>
            <tr>
              <td class="meta-label">Tanggal Cetak</td>
              <td class="meta-value">: &nbsp; ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}</td>
            </tr>
          </table>
        </div>
        
        <table class="report-table">
          <thead>
            <tr>
              <th style="width: 20px;">No</th>
              <th style="width: 140px; text-align: left;">Nama Karyawan / Jabatan</th>
              <th style="width: 38px;">Senin</th>
              <th style="width: 38px;">Selasa</th>
              <th style="width: 38px;">Rabu</th>
              <th style="width: 38px;">Kamis</th>
              <th style="width: 38px;">Jumat</th>
              <th style="width: 38px;">Hadir</th>
              <th style="width: 60px; text-align: right;">Tarif (Rp)</th>
              <th style="width: 75px; text-align: right;">Total (Rp)</th>
              <th style="width: 100px;">Paraf Karyawan</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
        
        <div class="signature-container">
          <div class="signature-box">
            <div class="signature-title">Diterima &amp; Diperiksa Oleh,</div>
            <div style="height: 48px; display: flex; align-items: center; justify-content: center; margin-bottom: 2px;">
              ${signatures?.['finance_receiver'] 
                ? `<img src="${signatures['finance_receiver']}" style="max-height: 44px; max-width: 130px; object-fit: contain; background: transparent; mix-blend-mode: multiply;" />` 
                : `<div style="height: 44px;"></div>`}
            </div>
            <div class="signature-name-wrapper">
              <div class="signature-name">Andi Dhiya Salsabila</div>
              <div class="signature-line"></div>
            </div>
            <div class="signature-role">Keuangan</div>
          </div>
          <div class="signature-box">
            <div class="signature-title">Diserahkan &amp; Dilaporkan Oleh,</div>
            <div style="height: 48px; display: flex; align-items: center; justify-content: center; margin-bottom: 2px;">
              ${signatures?.['finance_reporter'] 
                ? `<img src="${signatures['finance_reporter']}" style="max-height: 44px; max-width: 130px; object-fit: contain; background: transparent; mix-blend-mode: multiply;" />` 
                : `<div style="height: 44px;"></div>`}
            </div>
            <div class="signature-name-wrapper">
              <div class="signature-name">Nur Wahyudi</div>
              <div class="signature-line"></div>
            </div>
            <div class="signature-role">Staff Keuangan</div>
          </div>
        </div>
        
        ${autoPrint ? `
        <script>
          window.addEventListener('DOMContentLoaded', () => {
            setTimeout(() => {
              window.print();
            }, 500);
          });
        </script>
        ` : ''}
      </body>
    </html>
  `;
}

export function printWeeklyReportPDF(report: WeeklyReport, workers: Worker[], signatures?: { [workerId: string]: string }) {
  const html = generateWeeklyReportHTML(report, workers, signatures, true);
  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    alert("Gagal membuka jendela cetak. Pastikan pop-up browser tidak diblokir.");
    return;
  }
  printWindow.document.write(html);
  printWindow.document.close();
}

let cachedNmsaLogoDataUrl: string | null | undefined = undefined;

async function fetchLogoDataUrlSafe(url: string, timeoutMs = 2500): Promise<string | null> {
  if (cachedNmsaLogoDataUrl !== undefined) return cachedNmsaLogoDataUrl;
  if (typeof window === "undefined" || typeof document === "undefined") return null;

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (!settled) {
        settled = true;
        cachedNmsaLogoDataUrl = val;
        resolve(val);
      }
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      const img = new window.Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth || img.width || 120;
          canvas.height = img.naturalHeight || img.height || 120;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            finish(null);
            return;
          }
          ctx.drawImage(img, 0, 0);
          finish(canvas.toDataURL("image/png"));
        } catch {
          finish(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        finish(null);
      };
      img.src = url;
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

/**
 * Generates an official vector A4 PDF Blob matching the exact "Cetak PDF Aktif" layout
 * without html2canvas or DOM cloning (prevents Tailwind v4 oklch hangs and browser freezes).
 */
export async function generateWeeklyReportPDFBlob(
  report: WeeklyReport,
  workers: Worker[],
  signatures?: { [workerId: string]: string }
): Promise<Blob> {
  const dates = getSafeDates(report.weekStartDate);
  const activeHoWorkers = (workers || []).filter((w) =>
    isWorkerIncludedForWeek(w, report.weekStartDate, dates, report.records)
  );
  const workerMap = new Map(activeHoWorkers.map((w) => [w.id, w]));

  const uniqueRecordsMap = new Map<string, any>();
  (report.records || []).forEach((r) => {
    if (workerMap.has(r.workerId)) {
      if (!uniqueRecordsMap.has(r.workerId)) {
        uniqueRecordsMap.set(r.workerId, { ...r });
      } else {
        const existing = uniqueRecordsMap.get(r.workerId);
        existing.attendance = { ...(existing.attendance || {}), ...(r.attendance || {}) };
        existing.customStatus = { ...(existing.customStatus || {}), ...(r.customStatus || {}) };
      }
    }
  });
  const validRecords = Array.from(uniqueRecordsMap.values());

  const totalCost = validRecords.reduce((sum, r) => {
    let presentDays = 0;
    dates.forEach((d) => {
      if (
        r.attendance?.[d] === true &&
        (!r.customStatus || (r.customStatus[d] !== "Meeting" && r.customStatus[d] !== "Izin" && r.customStatus[d] !== "Sakit"))
      ) {
        presentDays++;
      }
    });
    return sum + presentDays * (r.dailyAllowance || 25000);
  }, 0);

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const margin = 10;
  const contentWidth = pageWidth - margin * 2; // 190mm
  let y = 12;

  // 1. Header with optional logo
  const logoDataUrl = await fetchLogoDataUrlSafe(
    "https://i.postimg.cc/h4xHWqwV/Gemini-Generated-Image-2xaj9v2xaj9v2xaj.png"
  ).catch(() => null);

  let headerTextX = margin;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, "PNG", margin, y - 2, 13, 13);
      headerTextX = margin + 17;
    } catch {
      headerTextX = margin;
    }
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(30, 58, 138); // #1e3a8a
  doc.text("PT. NUSANTARA MINERAL SUKSES ABADI", headerTextX, y + 3);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42); // #0f172a
  doc.text("LAPORAN ABSENSI & UANG MAKAN MINGGUAN KARYAWAN", headerTextX, y + 8);

  y += 14;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(margin, y, pageWidth - margin, y);
  y += 4;

  // 2. Meta info box
  doc.setFillColor(248, 250, 252); // #f8fafc
  doc.setDrawColor(226, 232, 240); // #e2e8f0
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, contentWidth, 18, 2, 2, "FD");

  doc.setFontSize(8);
  const leftLabelX = margin + 4;
  const leftValX = margin + 38;
  const rightLabelX = margin + 104;
  const rightValX = margin + 134;

  doc.setFont("helvetica", "bold");
  doc.setTextColor(71, 85, 105);
  doc.text("Periode Mingguan", leftLabelX, y + 5);
  doc.text("Jumlah Karyawan Aktif", leftLabelX, y + 10);
  doc.text("Hari Operasional", leftLabelX, y + 15);
  doc.text("Total Uang Makan", rightLabelX, y + 5);
  doc.text("Tanggal Cetak", rightLabelX, y + 10);

  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.text(`:  ${report.weekStartDate} s/d ${report.weekEndDate}`, leftValX, y + 5);
  doc.setFont("helvetica", "normal");
  doc.text(`:  ${validRecords.length} Orang`, leftValX, y + 10);
  doc.text(":  Senin - Jumat", leftValX, y + 15);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(`:  Rp ${totalCost.toLocaleString("id-ID")}`, rightValX, y + 5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text(
    `:  ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}`,
    rightValX,
    y + 10
  );

  y += 22;

  // 3. Attendance & Uang Makan Table
  const rowSignatures: Array<string | undefined> = [];
  const tableBody = validRecords.map((record: any, index: number) => {
    const worker = workerMap.get(record.workerId);
    const dailyAllowance = record.dailyAllowance || 25000;
    let totalAttendance = 0;

    const dayValues = dates.map((date) => {
      const customVal = record.customStatus?.[date];
      if (customVal) {
        if (customVal === "Sakit" || customVal === "Izin" || customVal === "Meeting") {
          return customVal;
        }
      }
      const status = record.attendance?.[date] as any;
      if (status === true) {
        totalAttendance++;
        return "Hadir";
      }
      if (status === "Sakit") return "Sakit";
      if (status === "Izin") return "Izin";
      return "-";
    });

    const totalAllowance = totalAttendance * dailyAllowance;
    const sigUrl = signatures?.[record.workerId];
    rowSignatures.push(sigUrl);

    return [
      String(index + 1),
      `${worker?.name || "Karyawan Tidak Dikenal"}\n${worker?.role || "-"}`,
      ...dayValues,
      `${totalAttendance} H`,
      dailyAllowance.toLocaleString("id-ID"),
      totalAllowance.toLocaleString("id-ID"),
      sigUrl ? "" : `${index + 1}. .............`,
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [[
      "No",
      "Nama Karyawan / Jabatan",
      "Senin",
      "Selasa",
      "Rabu",
      "Kamis",
      "Jumat",
      "Hadir",
      "Tarif (Rp)",
      "Total (Rp)",
      "Paraf Karyawan",
    ]],
    body: tableBody,
    theme: "grid",
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [51, 65, 85],
      fontSize: 7,
      fontStyle: "bold",
      halign: "center",
      valign: "middle",
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
    },
    styles: {
      fontSize: 7,
      cellPadding: 1.6,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      valign: "middle",
      minCellHeight: 8.5,
    },
    columnStyles: {
      0: { cellWidth: 8, halign: "center" },
      1: { cellWidth: 44, halign: "left" },
      2: { cellWidth: 13, halign: "center", fontStyle: "bold" },
      3: { cellWidth: 13, halign: "center", fontStyle: "bold" },
      4: { cellWidth: 13, halign: "center", fontStyle: "bold" },
      5: { cellWidth: 13, halign: "center", fontStyle: "bold" },
      6: { cellWidth: 13, halign: "center", fontStyle: "bold" },
      7: { cellWidth: 12, halign: "center", fontStyle: "bold", fillColor: [248, 250, 252] },
      8: { cellWidth: 18, halign: "right" },
      9: { cellWidth: 21, halign: "right", fontStyle: "bold", fillColor: [248, 250, 252] },
      10: { cellWidth: 22, halign: "center" },
    },
    didParseCell: (data) => {
      if (data.section === "body" && data.column.index >= 2 && data.column.index <= 6) {
        const val = String(data.cell.raw || "");
        if (val === "Hadir") {
          data.cell.styles.textColor = [22, 163, 74];
        } else if (val === "Sakit") {
          data.cell.styles.textColor = [234, 88, 12];
          data.cell.styles.fillColor = [253, 248, 246];
        } else if (val === "Izin") {
          data.cell.styles.textColor = [2, 132, 199];
          data.cell.styles.fillColor = [240, 249, 255];
        } else if (val === "Meeting") {
          data.cell.styles.textColor = [15, 23, 42];
          data.cell.styles.fillColor = [248, 250, 252];
        } else {
          data.cell.styles.textColor = [148, 163, 184];
          data.cell.styles.fontStyle = "normal";
        }
      }
      if (data.section === "body" && data.column.index === 10) {
        const isEven = data.row.index % 2 === 0;
        data.cell.styles.halign = isEven ? "left" : "right";
        data.cell.styles.fontSize = 6.5;
        data.cell.styles.textColor = [71, 85, 105];
      }
    },
    didDrawCell: (data) => {
      if (data.section === "body" && data.column.index === 10) {
        const sigDataUrl = rowSignatures[data.row.index];
        if (sigDataUrl && typeof sigDataUrl === "string" && sigDataUrl.startsWith("data:image/")) {
          try {
            const imgFormat = sigDataUrl.includes("image/jpeg") || sigDataUrl.includes("image/jpg") ? "JPEG" : "PNG";
            const isEven = data.row.index % 2 === 0;
            const maxW = 14;
            const maxH = 6.5;
            const imgX = isEven ? data.cell.x + 1.5 : data.cell.x + data.cell.width - maxW - 1.5;
            const imgY = data.cell.y + (data.cell.height - maxH) / 2;
            doc.addImage(sigDataUrl, imgFormat, imgX, imgY, maxW, maxH);
          } catch {
            // Skip malformed signature image cleanly
          }
        }
      }
    },
  });

  // 4. Footer Signatures
  const lastAutoTableY = (doc as any).lastAutoTable?.finalY || y + 30;
  let sigY = lastAutoTableY + 10;
  if (sigY + 34 > pageHeight - 10) {
    doc.addPage();
    sigY = 20;
  }

  const leftCenterX = margin + 38;
  const rightCenterX = pageWidth - margin - 38;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text("Diterima & Diperiksa Oleh,", leftCenterX, sigY, { align: "center" });
  doc.text("Diserahkan & Dilaporkan Oleh,", rightCenterX, sigY, { align: "center" });

  const tryDrawFooterSignature = (dataUrl: string | undefined, centerX: number, topY: number) => {
    if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return;
    try {
      const imgFormat = dataUrl.includes("image/jpeg") || dataUrl.includes("image/jpg") ? "JPEG" : "PNG";
      doc.addImage(dataUrl, imgFormat, centerX - 18, topY + 2, 36, 13);
    } catch {}
  };

  tryDrawFooterSignature(signatures?.["finance_receiver"], leftCenterX, sigY);
  tryDrawFooterSignature(signatures?.["finance_reporter"], rightCenterX, sigY);

  const nameY = sigY + 19;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text("Andi Dhiya Salsabila", leftCenterX, nameY, { align: "center" });
  doc.text("Nur Wahyudi", rightCenterX, nameY, { align: "center" });

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.line(leftCenterX - 24, nameY + 1.5, leftCenterX + 24, nameY + 1.5);
  doc.line(rightCenterX - 24, nameY + 1.5, rightCenterX + 24, nameY + 1.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text("Keuangan", leftCenterX, nameY + 5.5, { align: "center" });
  doc.text("Staff Keuangan", rightCenterX, nameY + 5.5, { align: "center" });

  return doc.output("blob");
}

export function generateAttendanceExcelBlob(
  weekStartDate: string,
  weekEndDate: string,
  records: AttendanceRecord[],
  workers: Worker[]
): Blob {
  const dates = getSafeDates(weekStartDate);
  const dayNames = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"];

  // Helper mapping (Karyawan HO aktif atau yang tercatat pada periode minggu tersebut)
  const activeHoWorkers = workers.filter((w) =>
    isWorkerIncludedForWeek(w, weekStartDate, dates, records)
  );
  const workerMap = new Map(activeHoWorkers.map((w) => [w.id, w]));

  const validRecords = records.filter((r) => workerMap.has(r.workerId));

  // Fix duplicated validRecords by grabbing the first one for each workerId
  const uniqueRecordsMap = new Map();
  records.forEach((r) => {
    if (workerMap.has(r.workerId)) {
      if (!uniqueRecordsMap.has(r.workerId)) {
        uniqueRecordsMap.set(r.workerId, { ...r });
      } else {
        const existing = uniqueRecordsMap.get(r.workerId);
        existing.attendance = { ...existing.attendance, ...r.attendance };
        existing.customStatus = { ...existing.customStatus, ...r.customStatus };
      }
    }
  });
  const uniqueValidRecords = Array.from(uniqueRecordsMap.values());

  const rows = uniqueValidRecords.map((record: any, index) => {
    const worker = workerMap.get(record.workerId);
    const row: any = {
      "No.": index + 1,
      Karyawan: worker?.name || "Karyawan Tidak Dikenal",
      Jabatan: worker?.role || "-",
    };

    let totalAttendance = 0;
    dates.forEach((date, dIdx) => {
      const isPresent = record.attendance[date] || false;
      const customVal = record.customStatus?.[date];
      if (customVal) {
        if (customVal === "Sakit") row[dayNames[dIdx]] = "Sakit (S)";
        else if (customVal === "Izin") row[dayNames[dIdx]] = "Izin (I)";
        else if (customVal === "Meeting") {
          row[dayNames[dIdx]] = "Meeting";
        }
      } else {
        row[dayNames[dIdx]] = isPresent ? "Hadir" : "Absen";
        if (isPresent) totalAttendance++;
      }
    });

    row["Total Kehadiran"] = totalAttendance;
    row["Tarif Uang Makan (Harian)"] = record.dailyAllowance;
    row["Total Uang Makan (Mingguan)"] = totalAttendance * record.dailyAllowance;

    return row;
  });

  // Create sheet
  const ws = XLSX.utils.json_to_sheet(rows);

  ws["!cols"] = [
    { wch: 6 },   // No
    { wch: 25 },  // Karyawan
    { wch: 20 },  // Jabatan
    { wch: 12 },  // Senin
    { wch: 12 },  // Selasa
    { wch: 12 },  // Rabu
    { wch: 12 },  // Kamis
    { wch: 12 },  // Jumat
    { wch: 15 },  // Total Kehadiran
    { wch: 25 },  // Tarif
    { wch: 25 },  // Total
  ];

  // Create Workbook
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rekap Uang Makan");

  // Title sheet
  const titleData = [
    ["LAPORAN ABSENSI & UANG MAKAN HARIAN", ""],
    ["Periode Mingguan:", `${weekStartDate} s/d ${weekEndDate}`],
    ["Jumlah Karyawan:", uniqueValidRecords.length],
    ["Total Pengeluaran Uang Makan:", uniqueValidRecords.reduce((sum, r) => {
      const presentDays = Object.keys(r.attendance).filter(k => r.attendance[k] && (!r.customStatus || (r.customStatus[k] !== "Meeting" && r.customStatus[k] !== "Izin" && r.customStatus[k] !== "Sakit"))).length;
      return sum + (presentDays * r.dailyAllowance);
    }, 0)],
    ["Status Laporan:", "Dilaporkan hari Jumat"],
    ["Dibuat Pada:", new Date().toLocaleDateString("id-ID")],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(titleData);
  wsSummary["!cols"] = [{ wch: 28 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Ringkasan Absensi");

  const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return new Blob([wbout], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

export function triggerAttendanceExcelDownload(
  weekStartDate: string,
  weekEndDate: string,
  records: AttendanceRecord[],
  workers: Worker[],
  fileName: string = "Rekap_Uang_Makan_Mingguan.xlsx"
) {
  const blob = generateAttendanceExcelBlob(weekStartDate, weekEndDate, records, workers);
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}
