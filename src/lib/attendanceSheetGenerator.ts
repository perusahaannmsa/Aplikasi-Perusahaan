import * as XLSX from "@e965/xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { AttendanceRecord, Worker, WeeklyReport } from "../types";
import { getHolidayDetails, HolidayDetailInfo } from "../utils/holidayUtils";

function formatDayMonthSlash(dateStr: string): string {
  const parts = String(dateStr || "").split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}`;
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function truncateLabel(text: string, maxLen: number): string {
  const clean = String(text || "").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3)).trim()}...`;
}

function getHolidayShortBadge(info: HolidayDetailInfo): string {
  if (info.isCutiBersama) return "Cuti Bersama";
  return info.holidayName || info.shortLabel || "Libur Nasional";
}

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
  const dayHolidayInfos = dates.map((d) => getHolidayDetails(d));
  const weekHolidays = dayHolidayInfos.filter(
    (info) => info.isNationalHoliday || info.isCutiBersama
  );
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

  const holidayBannerHtml = weekHolidays.length > 0
    ? `
        <div class="holiday-banner">
          <div class="holiday-banner-title">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#e11d48" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
              <line x1="16" y1="2" x2="16" y2="6"></line>
              <line x1="8" y1="2" x2="8" y2="6"></line>
              <line x1="3" y1="10" x2="21" y2="10"></line>
            </svg>
            <span>Tanggal Merah Minggu Ini:</span>
          </div>
          <div class="holiday-banner-list">
            ${weekHolidays.map((info) => {
              const dateDM = formatDayMonthSlash(info.dateYMD);
              const nameEsc = escapeHtml(info.holidayName || info.shortLabel || (info.isCutiBersama ? "Cuti Bersama" : "Libur Nasional"));
              if (info.isCutiBersama) {
                return `
                  <span class="holiday-pill holiday-pill-cuti">
                    <strong>${escapeHtml(info.dayName)}, ${dateDM}</strong>
                    <span class="holiday-dot">&bull;</span>
                    <span>${nameEsc}</span>
                    <span class="holiday-pill-tag">CUTI BERSAMA</span>
                  </span>
                `;
              }
              return `
                <span class="holiday-pill holiday-pill-national">
                  <strong>${escapeHtml(info.dayName)}, ${dateDM}</strong>
                  <span class="holiday-dot">&bull;</span>
                  <span>${nameEsc}</span>
                </span>
              `;
            }).join("")}
          </div>
        </div>
      `
    : "";

  const dayHeaderCells = dates.map((dateStr, idx) => {
    const hInfo = dayHolidayInfos[idx];
    const dayLabel = hInfo.dayName || dayNames[idx] || dateStr;
    const dateDM = formatDayMonthSlash(dateStr);
    const isRed = hInfo.isRedDate;

    let thStyle = "width: 52px;";
    if (hInfo.isNationalHoliday) {
      thStyle += " background-color: #ffe4e6; color: #9f1239; border-left: 1px solid #fecdd3; border-right: 1px solid #fecdd3;";
    } else if (hInfo.isCutiBersama) {
      thStyle += " background-color: #fff1f2; color: #be123c; border-left: 1px solid #fecdd3; border-right: 1px solid #fecdd3;";
    }

    const badgeText = hInfo.isNationalHoliday || hInfo.isCutiBersama
      ? escapeHtml(truncateLabel(getHolidayShortBadge(hInfo), hInfo.isCutiBersama ? 16 : 18))
      : "";
    const badgeHtml = badgeText
      ? hInfo.isNationalHoliday
        ? `<div class="th-holiday-badge th-holiday-badge-national">${badgeText}</div>`
        : `<div class="th-holiday-badge th-holiday-badge-cuti">${badgeText}</div>`
      : "";

    return `
      <th style="${thStyle}">
        <div style="${isRed ? "font-weight: 800; color: #be123c;" : ""}">${escapeHtml(dayLabel)}</div>
        <div style="font-size: 7px; margin-top: 1px; font-weight: ${isRed ? "700" : "500"}; color: ${isRed ? "#e11d48" : "#64748b"};">${dateDM}</div>
        ${badgeHtml}
      </th>
    `;
  }).join("");

  const tableRows = validRecords.map((record: any, index) => {
    const worker = workerMap.get(record.workerId);
    let totalAttendance = 0;
    
    const dayCells = dates.map((date, idx) => {
      const hInfo = dayHolidayInfos[idx];
      const baseBg = hInfo.isNationalHoliday
        ? "background-color: #fff1f2; border-left: 1px solid #fecdd3; border-right: 1px solid #fecdd3;"
        : hInfo.isCutiBersama
        ? "background-color: #fff7ed; border-left: 1px solid #fed7aa; border-right: 1px solid #fed7aa;"
        : "";

      const customVal = record.customStatus?.[date];
      if (customVal) {
        if (customVal === "Sakit") {
          return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-sakit">Sakit</span></td>`;
        } else if (customVal === "Izin") {
          return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-izin">Izin</span></td>`;
        } else if (customVal === "Cuti") {
          return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-cuti">Cuti</span></td>`;
        } else if (customVal === "Alpa" || customVal === "Alfa" || customVal === "Alpha") {
          return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-absen">${escapeHtml(customVal)}</span></td>`;
        } else if (customVal === "Absen") {
          return `<td class="text-center" style="${baseBg} color: #64748b; font-size: 7px;">-</td>`;
        } else if (customVal === "Meeting") {
          return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-meeting">Meeting</span></td>`;
        }
      }

      const status = record.attendance[date] as any;
      if (status === true) {
        totalAttendance++;
        return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-hadir">Hadir</span></td>`;
      } else if (status === "Sakit") {
        return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-sakit">Sakit</span></td>`;
      } else if (status === "Izin") {
        return `<td class="text-center" style="${baseBg} padding: 3px 2px;"><span class="status-badge status-izin">Izin</span></td>`;
      } else if (hInfo.isNationalHoliday) {
        return `<td class="text-center" style="${baseBg} color: #e11d48; font-size: 6.5px; font-weight: 700;">Libur</td>`;
      } else if (hInfo.isCutiBersama) {
        return `<td class="text-center" style="${baseBg} color: #c2410c; font-size: 6.2px; font-weight: 700; line-height: 1.15;">Cuti<br/>Bersama</td>`;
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
          <div style="font-weight: bold; color: #0f172a; font-size: 8.5px; line-height: 1.15;">${escapeHtml(worker?.name || "Karyawan Tidak Dikenal")}</div>
          <div style="font-size: 7.3px; color: #64748b; margin-top: 1px;">${escapeHtml(worker?.role || "-")}</div>
        </td>
        ${dayCells}
        <td class="text-center font-bold" style="background-color: #f8fafc; font-size: 8.5px; padding: 4px 2px;">${totalAttendance} H</td>
        <td class="text-right font-mono" style="font-size: 8px; padding: 4px 4px;">${record.dailyAllowance.toLocaleString("id-ID")}</td>
        <td class="text-right font-mono font-bold" style="background-color: #f8fafc; font-size: 8.5px; padding: 4px 4px;">${totalAllowance.toLocaleString("id-ID")}</td>
        <td style="width: 96px; vertical-align: middle; padding: 2px; background-color: #fff;">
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
          *, *::before, *::after {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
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
            margin-bottom: 10px;
            background-color: #f8fafc;
            border: 1px solid #cbd5e1;
            border-left: 3px solid #1e3a8a;
            border-radius: 6px;
            padding: 7px 12px;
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
          .holiday-banner {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 6px;
            margin-bottom: 8px;
            padding: 6px 10px;
            background-color: #fff1f2;
            border: 1px solid #fecdd3;
            border-radius: 6px;
            font-size: 7.5px;
          }
          .holiday-banner-title {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            font-weight: 800;
            color: #9f1239;
            margin-right: 2px;
          }
          .holiday-banner-list {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 5px;
          }
          .holiday-pill {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 2px 7px;
            border-radius: 5px;
            font-size: 7.2px;
            font-weight: 600;
          }
          .holiday-pill-cuti {
            background-color: #fff7ed;
            border: 1px solid #fed7aa;
            color: #9a3412;
          }
          .holiday-pill-national {
            background-color: #ffffff;
            border: 1px solid #fda4af;
            color: #be123c;
          }
          .holiday-dot {
            opacity: 0.6;
          }
          .holiday-pill-tag {
            font-size: 6px;
            font-weight: 800;
            padding: 1px 3.5px;
            border-radius: 3px;
            background-color: #fed7aa;
            color: #7c2d12;
            letter-spacing: 0.2px;
          }
          .report-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 18px;
          }
          .report-table th {
            background-color: #f1f5f9;
            border: 1px solid #cbd5e1;
            padding: 5px 3px;
            font-weight: 700;
            font-size: 7.5px;
            text-transform: uppercase;
            color: #334155;
            text-align: center;
            vertical-align: middle;
          }
          .th-holiday-badge {
            margin-top: 2px;
            padding: 1px 3px;
            border-radius: 3px;
            font-size: 5.8px;
            font-weight: 700;
            text-transform: none;
            letter-spacing: 0;
            line-height: 1.15;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            max-width: 58px;
            margin-left: auto;
            margin-right: auto;
          }
          .th-holiday-badge-national {
            background-color: #e11d48;
            color: #ffffff;
          }
          .th-holiday-badge-cuti {
            background-color: #ffedd5;
            color: #9a3412;
            border: 1px solid #fdba74;
          }
          .report-table td {
            border: 1px solid #cbd5e1;
            padding: 4px 4px;
            font-size: 8px;
            vertical-align: middle;
          }
          .status-badge {
            display: inline-block;
            padding: 1.5px 5px;
            border-radius: 4px;
            font-size: 7px;
            font-weight: 700;
            line-height: 1.2;
          }
          .status-hadir {
            background-color: #dcfce7;
            color: #15803d;
            border: 1px solid #86efac;
          }
          .status-sakit {
            background-color: #fef3c7;
            color: #b45309;
            border: 1px solid #fcd34d;
          }
          .status-izin {
            background-color: #e0f2fe;
            color: #0369a1;
            border: 1px solid #7dd3fc;
          }
          .status-cuti {
            background-color: #f3e8ff;
            color: #7e22ce;
            border: 1px solid #d8b4fe;
          }
          .status-absen {
            background-color: #ffe4e6;
            color: #be123c;
            border: 1px solid #fda4af;
          }
          .status-meeting {
            background-color: #0f172a;
            color: #ffffff;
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
            *, *::before, *::after {
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
              color-adjust: exact !important;
            }
            html, body {
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
              background-color: #fff !important;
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
        
        ${holidayBannerHtml}

        <table class="report-table">
          <thead>
            <tr>
              <th style="width: 22px;">No</th>
              <th style="width: 132px; text-align: left;">Nama Karyawan / Jabatan</th>
              ${dayHeaderCells}
              <th style="width: 36px;">Hadir</th>
              <th style="width: 56px; text-align: right;">Tarif (Rp)</th>
              <th style="width: 68px; text-align: right;">Total (Rp)</th>
              <th style="width: 96px;">Paraf Karyawan</th>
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
  const dayNames = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"];
  const dayHolidayInfos = dates.map((d) => getHolidayDetails(d));
  const weekHolidays = dayHolidayInfos.filter(
    (info) => info.isNationalHoliday || info.isCutiBersama
  );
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

  // 2b. Holiday Notice Banner ("Tanggal Merah Minggu Ini")
  if (weekHolidays.length > 0) {
    const bannerLines = weekHolidays.map((info) => {
      const dateDM = formatDayMonthSlash(info.dateYMD);
      const name = info.holidayName || info.shortLabel || (info.isCutiBersama ? "Cuti Bersama" : "Libur Nasional");
      const suffix = info.isCutiBersama ? " [CUTI BERSAMA]" : "";
      return `${info.dayName}, ${dateDM} - ${name}${suffix}`;
    });
    const bannerHeight = 6 + bannerLines.length * 4.2;
    doc.setFillColor(255, 241, 242); // #fff1f2 (rose-50)
    doc.setDrawColor(254, 205, 211); // #fecdd3 (rose-200)
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, y, contentWidth, bannerHeight, 1.5, 1.5, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(159, 18, 57); // #9f1239 (rose-800)
    doc.text("Tanggal Merah Minggu Ini:", margin + 3.5, y + 4);

    let lineY = y + 8;
    weekHolidays.forEach((info, idx) => {
      const text = bannerLines[idx];
      if (info.isCutiBersama) {
        doc.setFillColor(255, 247, 237); // #fff7ed (orange-50)
        doc.setDrawColor(254, 215, 170); // #fed7aa (orange-200)
        doc.setTextColor(154, 52, 18); // #9a3412 (orange-800)
      } else {
        doc.setFillColor(255, 255, 255); // #ffffff
        doc.setDrawColor(253, 164, 175); // #fda4af (rose-300)
        doc.setTextColor(190, 18, 60); // #be123c (rose-700)
      }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.6);
      const pillW = Math.min(contentWidth - 7, doc.getTextWidth(text) + 5);
      doc.roundedRect(margin + 3.5, lineY - 2.6, pillW, 3.6, 0.8, 0.8, "FD");
      doc.text(text, margin + 5.8, lineY);
      lineY += 4.2;
    });

    y += bannerHeight + 3.5;
  }

  // 3. Attendance & Uang Makan Table
  const rowSignatures: Array<string | undefined> = [];
  const tableBody = validRecords.map((record: any, index: number) => {
    const worker = workerMap.get(record.workerId);
    const dailyAllowance = record.dailyAllowance || 25000;
    let totalAttendance = 0;

    const dayValues = dates.map((date, idx) => {
      const hInfo = dayHolidayInfos[idx];
      const customVal = record.customStatus?.[date];
      if (customVal) {
        if (
          customVal === "Sakit" ||
          customVal === "Izin" ||
          customVal === "Cuti" ||
          customVal === "Alpa" ||
          customVal === "Alfa" ||
          customVal === "Alpha" ||
          customVal === "Meeting"
        ) {
          return customVal;
        }
        if (customVal === "Absen" || customVal === "-") {
          return "-";
        }
      }
      const status = record.attendance?.[date] as any;
      if (status === true) {
        totalAttendance++;
        return "Hadir";
      }
      if (status === "Sakit") return "Sakit";
      if (status === "Izin") return "Izin";
      if (hInfo.isNationalHoliday) return "Libur";
      if (hInfo.isCutiBersama) return "Cuti\nBersama";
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

  const headDayLabels = dates.map((dateStr, idx) => {
    const hInfo = dayHolidayInfos[idx];
    const dayLabel = hInfo.dayName || dayNames[idx] || dateStr;
    const dateDM = formatDayMonthSlash(dateStr);
    if (hInfo.isCutiBersama) {
      return `${dayLabel}\n${dateDM}\nCuti Bersama`;
    }
    if (hInfo.isNationalHoliday) {
      return `${dayLabel}\n${dateDM}\n${truncateLabel(getHolidayShortBadge(hInfo), 14)}`;
    }
    return `${dayLabel}\n${dateDM}`;
  });

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [[
      "No",
      "Nama Karyawan / Jabatan",
      ...headDayLabels,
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
      fontSize: 6.4,
      fontStyle: "bold",
      halign: "center",
      valign: "middle",
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
    },
    styles: {
      fontSize: 7,
      cellPadding: 1.5,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      valign: "middle",
      minCellHeight: 8.5,
    },
    columnStyles: {
      0: { cellWidth: 8, halign: "center" },
      1: { cellWidth: 42, halign: "left" },
      2: { cellWidth: 14.5, halign: "center", fontStyle: "bold" },
      3: { cellWidth: 14.5, halign: "center", fontStyle: "bold" },
      4: { cellWidth: 14.5, halign: "center", fontStyle: "bold" },
      5: { cellWidth: 14.5, halign: "center", fontStyle: "bold" },
      6: { cellWidth: 14.5, halign: "center", fontStyle: "bold" },
      7: { cellWidth: 11, halign: "center", fontStyle: "bold", fillColor: [248, 250, 252] },
      8: { cellWidth: 17, halign: "right" },
      9: { cellWidth: 19.5, halign: "right", fontStyle: "bold", fillColor: [248, 250, 252] },
      10: { cellWidth: 20, halign: "center" },
    },
    didParseCell: (data) => {
      if (data.section === "head" && data.column.index >= 2 && data.column.index <= 6) {
        const hInfo = dayHolidayInfos[data.column.index - 2];
        if (hInfo?.isNationalHoliday) {
          data.cell.styles.fillColor = [255, 228, 230]; // #ffe4e6 (rose-100)
          data.cell.styles.textColor = [159, 18, 57]; // #9f1239 (rose-800)
          data.cell.styles.lineColor = [254, 205, 211]; // #fecdd3 (rose-200)
          data.cell.styles.fontSize = 5.6;
        } else if (hInfo?.isCutiBersama) {
          data.cell.styles.fillColor = [255, 241, 242]; // #fff1f2 (rose-50)
          data.cell.styles.textColor = [190, 18, 60]; // #be123c (rose-700)
          data.cell.styles.lineColor = [254, 205, 211]; // #fecdd3 (rose-200)
          data.cell.styles.fontSize = 5.6;
        }
      }
      if (data.section === "body" && data.column.index >= 2 && data.column.index <= 6) {
        const hInfo = dayHolidayInfos[data.column.index - 2];
        if (hInfo?.isNationalHoliday) {
          data.cell.styles.fillColor = [255, 241, 242]; // #fff1f2
          data.cell.styles.lineColor = [254, 205, 211]; // #fecdd3
        } else if (hInfo?.isCutiBersama) {
          data.cell.styles.fillColor = [255, 247, 237]; // #fff7ed
          data.cell.styles.lineColor = [254, 215, 170]; // #fed7aa
        }

        const val = String(data.cell.raw || "");
        if (val === "Hadir") {
          data.cell.styles.textColor = [21, 128, 61];
          if (!hInfo?.isNationalHoliday && !hInfo?.isCutiBersama) {
            data.cell.styles.fillColor = [220, 252, 231]; // #dcfce7
          }
        } else if (val === "Sakit") {
          data.cell.styles.textColor = [180, 83, 9];
          data.cell.styles.fillColor = [254, 243, 199]; // #fef3c7
        } else if (val === "Izin") {
          data.cell.styles.textColor = [3, 105, 161];
          data.cell.styles.fillColor = [224, 242, 254]; // #e0f2fe
        } else if (val === "Cuti") {
          data.cell.styles.textColor = [126, 34, 206];
          data.cell.styles.fillColor = [243, 232, 255]; // #f3e8ff
        } else if (val === "Absen" || val === "Alpa" || val === "Alfa" || val === "Alpha") {
          data.cell.styles.textColor = [190, 18, 60];
          data.cell.styles.fillColor = [255, 228, 230]; // #ffe4e6
        } else if (val === "Meeting") {
          data.cell.styles.textColor = [255, 255, 255];
          data.cell.styles.fillColor = [15, 23, 42]; // #0f172a
        } else if (val === "Libur") {
          data.cell.styles.textColor = [225, 29, 72];
          data.cell.styles.fontSize = 6;
        } else if (val.startsWith("Cuti\n")) {
          data.cell.styles.textColor = [194, 65, 12];
          data.cell.styles.fontSize = 5.8;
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
