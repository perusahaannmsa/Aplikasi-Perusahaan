import fs from "fs";
import path from "path";
import * as jsPDFNamespace from "jspdf";
import * as autoTableNamespace from "jspdf-autotable";

function resolveExportFunction(candidates: unknown[]): ((...args: any[]) => any) | null {
  for (const candidate of candidates) {
    if (typeof candidate === "function") {
      return candidate as (...args: any[]) => any;
    }
  }
  return null;
}

const jsPdfAny: any = jsPDFNamespace;
const JsPdfCtor: any = resolveExportFunction([
  jsPdfAny?.jsPDF,
  jsPdfAny?.default?.jsPDF,
  jsPdfAny?.default?.default,
  jsPdfAny?.default,
  jsPdfAny,
]);

const autoTableAny: any = autoTableNamespace;
const applyAutoTableFn = resolveExportFunction([
  autoTableAny?.autoTable,
  autoTableAny?.default?.autoTable,
  autoTableAny?.default?.default,
  autoTableAny?.default,
  autoTableAny,
]);
const applyAutoTablePlugin = resolveExportFunction([
  autoTableAny?.applyPlugin,
  autoTableAny?.default?.applyPlugin,
]);

function applyAutoTable(doc: any, options: Record<string, any>) {
  if (applyAutoTableFn) {
    return applyAutoTableFn(doc, options);
  }
  if (applyAutoTablePlugin && JsPdfCtor) {
    applyAutoTablePlugin(JsPdfCtor);
    if (typeof doc?.autoTable === "function") {
      return doc.autoTable(options);
    }
  }
  throw new Error("Modul jspdf-autotable gagal dimuat di server.");
}

const MONTH_NAMES_INDO = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

let isAttendanceDriveCronRunning = false;

export interface ServiceAccountCreds {
  clientEmail: string;
  privateKey: string;
  projectId?: string;
  source?: string;
}

export interface DriveCronBridge {
  readState: () => any;
  writeState: (state: any) => void;
  getJakartaDateStr: () => string;
  getServiceAccountCredentials: () => ServiceAccountCreds | null;
  authorizeServiceAccountJwt: (opts: {
    email: string;
    key: string;
    scopes: string[];
  }) => Promise<{ access_token: string; expiry_date: number }>;
  restoreAttendanceFromFirestore: (currentState?: any) => Promise<any>;
  hasConfiguredServerAuthCredentials: () => boolean;
  syncAttendanceToFirestore?: (currentState: any) => Promise<boolean>;
}

function getJakartaClockParts(): {
  ymd: string;
  hour: number;
  minute: number;
  weekdayShort: string;
  timeDisplay: string;
} {
  const now = new Date();
  const ymdParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = ymdParts.find((p) => p.type === "year")?.value || "2026";
  const m = ymdParts.find((p) => p.type === "month")?.value || "01";
  const d = ymdParts.find((p) => p.type === "day")?.value || "01";

  const timeParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const weekdayShort =
    timeParts.find((p) => p.type === "weekday")?.value || "Mon";
  const hourRaw = Number(timeParts.find((p) => p.type === "hour")?.value || 0);
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(timeParts.find((p) => p.type === "minute")?.value || 0);
  const timeDisplay = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} WIB`;

  return {
    ymd: `${y}-${m}-${d}`,
    hour,
    minute,
    weekdayShort,
    timeDisplay,
  };
}

function parseYmdToUtcNoon(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map((v) => parseInt(v, 10));
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0));
}

function formatUtcYmd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getMondayToFridayDates(anchorYmd: string): {
  weekStartDate: string;
  weekEndDate: string;
  dates: string[];
} {
  const anchor = parseYmdToUtcNoon(anchorYmd);
  const dayOfWeek = anchor.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(anchor.getTime() + diffToMon * 86400000);
  const dates: string[] = [];
  for (let i = 0; i < 5; i++) {
    dates.push(formatUtcYmd(new Date(monday.getTime() + i * 86400000)));
  }
  return {
    weekStartDate: dates[0],
    weekEndDate: dates[4],
    dates,
  };
}

function isWorkerIncludedForWeekServer(
  worker: any,
  weekStartDate: string,
  weekDates: string[],
  records: any[]
): boolean {
  if (!worker || worker.workerCategory === "lapangan") return false;
  if (worker.isActive !== false) return true;

  const hasActivityInWeek = (records || []).some((r: any) => {
    if (r?.workerId !== worker.id) return false;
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
    if (weekStartDate === worker.deactivatedWeekStart) return true;
    if (weekStartDate > worker.deactivatedWeekStart) return false;
    return hasActivityInWeek;
  }

  return hasActivityInWeek;
}

export function getAttendanceDriveServerAuthInfo(state: any) {
  const refreshToken = String(
    process.env.GOOGLE_DRIVE_REFRESH_TOKEN ||
      state?.googleDriveServerOAuth?.refreshToken ||
      ""
  ).trim();
  const clientId = String(
    process.env.GOOGLE_OAUTH_CLIENT_ID ||
      process.env.VITE_GOOGLE_CLIENT_ID ||
      state?.googleDriveServerOAuth?.clientId ||
      ""
  ).trim();
  const clientSecret = String(
    process.env.GOOGLE_OAUTH_CLIENT_SECRET ||
      state?.googleDriveServerOAuth?.clientSecret ||
      ""
  ).trim();

  const hasOAuthRefresh = Boolean(refreshToken && clientId && clientSecret);

  const folderId = String(
    state?.autoDriveBackupFolderId ||
      process.env.GOOGLE_DRIVE_ATTENDANCE_FOLDER_ID ||
      ""
  ).trim();

  return {
    hasOAuthRefresh,
    folderId,
    refreshToken,
    clientId,
    clientSecret,
  };
}

async function resolveServerDriveAccessToken(
  bridge: DriveCronBridge,
  state: any
): Promise<{
  accessToken: string;
  authMode: "oauth_refresh" | "service_account";
  authLabel: string;
  folderId: string;
}> {
  const authInfo = getAttendanceDriveServerAuthInfo(state);

  if (authInfo.hasOAuthRefresh) {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: authInfo.clientId,
        client_secret: authInfo.clientSecret,
        refresh_token: authInfo.refreshToken,
        grant_type: "refresh_token",
      }).toString(),
    });
    const tokenData: any = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData?.access_token) {
      throw new Error(
        `Gagal menukar Google OAuth Refresh Token: ${
          tokenData?.error_description || tokenData?.error || `HTTP ${tokenRes.status}`
        }`
      );
    }
    return {
      accessToken: String(tokenData.access_token),
      authMode: "oauth_refresh",
      authLabel: "Google OAuth Refresh Token",
      folderId: authInfo.folderId,
    };
  }

  const saCreds = bridge.getServiceAccountCredentials();
  if (saCreds && saCreds.clientEmail && saCreds.privateKey) {
    const tokens = await bridge.authorizeServiceAccountJwt({
      email: saCreds.clientEmail,
      key: saCreds.privateKey,
      scopes: ["https://www.googleapis.com/auth/drive"],
    });
    if (!tokens?.access_token) {
      throw new Error("Gagal mengotorisasi token JWT Service Account.");
    }
    return {
      accessToken: tokens.access_token,
      authMode: "service_account",
      authLabel: `Service Account (${saCreds.clientEmail})`,
      folderId: authInfo.folderId,
    };
  }

  throw new Error(
    "Server belum memiliki kredensial Google Drive 24 jam. Tambahkan GOOGLE_DRIVE_REFRESH_TOKEN (+ Client ID & Secret) di Render Environment Variables atau konfigurasi Service Account + Folder Bersama."
  );
}

async function findOrCreateDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const escaped = folderName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const parentClause = parentId
    ? `'${parentId}' in parents`
    : `'root' in parents`;
  const q = `name='${escaped}' and mimeType='application/vnd.google-apps.folder' and ${parentClause} and trashed=false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=5`;

  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (searchRes.ok) {
    const searchData: any = await searchRes.json().catch(() => ({}));
    if (Array.isArray(searchData.files) && searchData.files.length > 0) {
      return String(searchData.files[0].id);
    }
  } else {
    const errText = await searchRes.text().catch(() => "");
    throw new Error(`Gagal mencari folder '${folderName}': ${errText || searchRes.status}`);
  }

  const body: any = {
    name: folderName,
    mimeType: "application/vnd.google-apps.folder",
  };
  if (parentId) {
    body.parents = [parentId];
  }

  const createRes = await fetch(
    "https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );
  const createData: any = await createRes.json().catch(() => ({}));
  if (!createRes.ok || !createData?.id) {
    const errMsg =
      createData?.error?.message || JSON.stringify(createData) || `HTTP ${createRes.status}`;
    throw new Error(`Gagal membuat folder '${folderName}': ${errMsg}`);
  }
  return String(createData.id);
}

async function ensureNestedFolderPath(
  accessToken: string,
  segments: string[],
  rootFolderId?: string
): Promise<string> {
  let currentParent = rootFolderId || undefined;
  for (const segment of segments) {
    const cleanSeg = segment.trim();
    if (!cleanSeg) continue;
    currentParent = await findOrCreateDriveFolder(
      accessToken,
      cleanSeg,
      currentParent
    );
  }
  if (!currentParent) {
    throw new Error("Folder tujuan Google Drive tidak valid.");
  }
  return currentParent;
}

async function uploadOrReplaceFileInDrive(opts: {
  accessToken: string;
  folderId: string;
  fileName: string;
  mimeType: string;
  contentBuffer: Buffer;
}): Promise<{ id: string; webViewLink: string }> {
  const escaped = opts.fileName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const q = `name='${escaped}' and '${opts.folderId}' in parents and trashed=false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=5`;

  let existingId: string | null = null;
  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${opts.accessToken}` },
  });
  if (searchRes.ok) {
    const searchData: any = await searchRes.json().catch(() => ({}));
    if (Array.isArray(searchData.files) && searchData.files.length > 0) {
      existingId = String(searchData.files[0].id);
    }
  }

  const boundary = `nmsa_cron_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;

  const metadata: any = {
    name: opts.fileName,
    mimeType: opts.mimeType,
  };
  if (!existingId) {
    metadata.parents = [opts.folderId];
  }

  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n--${boundary}\r\nContent-Type: ${opts.mimeType}\r\n\r\n`,
    "utf8"
  );
  const epilogue = Buffer.from(`\r\n--${boundary}--`, "utf8");
  const multipartBody = Buffer.concat([preamble, opts.contentBuffer, epilogue]);

  const endpoint = existingId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingId
      )}?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink";

  const uploadRes = await fetch(endpoint, {
    method: existingId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  const uploadJson: any = await uploadRes.json().catch(() => ({}));
  if (!uploadRes.ok || !uploadJson?.id) {
    const msg =
      uploadJson?.error?.message ||
      JSON.stringify(uploadJson) ||
      `HTTP ${uploadRes.status}`;
    throw new Error(`Gagal mengunggah '${opts.fileName}' ke Drive: ${msg}`);
  }

  return {
    id: String(uploadJson.id),
    webViewLink:
      uploadJson.webViewLink ||
      `https://drive.google.com/file/d/${uploadJson.id}/view`,
  };
}

function loadServerLogoBase64(): string | null {
  try {
    const candidates = [
      path.join(process.cwd(), "public", "pwa-192x192.png"),
      path.join(process.cwd(), "public", "apple-touch-icon.png"),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        const b64 = fs.readFileSync(p).toString("base64");
        return `data:image/png;base64,${b64}`;
      }
    }
  } catch {
    // ignore optional logo
  }
  return null;
}

function buildWeeklyAttendancePdfBuffer(opts: {
  weekStartDate: string;
  weekEndDate: string;
  dates: string[];
  workers: any[];
  records: any[];
  signatures?: Record<string, string>;
}): { buffer: Buffer; totalCost: number; activeWorkerCount: number; validRecords: any[] } {
  const { weekStartDate, weekEndDate, dates, workers, records, signatures } = opts;

  const activeHoWorkers = (workers || []).filter((w) =>
    isWorkerIncludedForWeekServer(w, weekStartDate, dates, records)
  );
  const workerMap = new Map<string, any>(
    activeHoWorkers.map((w: any) => [String(w.id), w])
  );

  const uniqueRecordsMap = new Map<string, any>();
  for (const r of records || []) {
    if (!r?.workerId || !workerMap.has(String(r.workerId))) continue;
    const wId = String(r.workerId);
    if (!uniqueRecordsMap.has(wId)) {
      uniqueRecordsMap.set(wId, {
        ...r,
        attendance: { ...(r.attendance || {}) },
        customStatus: { ...(r.customStatus || {}) },
      });
    } else {
      const existing = uniqueRecordsMap.get(wId);
      existing.attendance = { ...existing.attendance, ...(r.attendance || {}) };
      existing.customStatus = {
        ...existing.customStatus,
        ...(r.customStatus || {}),
      };
    }
  }

  // Ensure every active HO worker appears cleanly in the report table
  for (const w of activeHoWorkers) {
    const wId = String(w.id);
    if (!uniqueRecordsMap.has(wId)) {
      uniqueRecordsMap.set(wId, {
        workerId: wId,
        workerName: w.name,
        dailyAllowance: Number(w.dailyAllowance) || 25000,
        attendance: {},
        customStatus: {},
      });
    }
  }

  const validRecords = Array.from(uniqueRecordsMap.values()).sort((a, b) =>
    String(a.workerId || "").localeCompare(String(b.workerId || ""), undefined, {
      numeric: true,
    })
  );

  const totalCost = validRecords.reduce((sum, r) => {
    let presentDays = 0;
    for (const d of dates) {
      const cStatus = r.customStatus?.[d];
      if (
        r.attendance?.[d] === true &&
        cStatus !== "Meeting" &&
        cStatus !== "Izin" &&
        cStatus !== "Sakit"
      ) {
        presentDays++;
      }
    }
    return sum + presentDays * (Number(r.dailyAllowance) || 25000);
  }, 0);

  const doc = new JsPdfCtor({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 10;
  const contentWidth = pageWidth - margin * 2;
  let y = 12;

  const logoDataUrl = loadServerLogoBase64();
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
  doc.setTextColor(30, 58, 138);
  doc.text("PT. NUSANTARA MINERAL SUKSES ABADI", headerTextX, y + 3);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    "LAPORAN ABSENSI & UANG MAKAN MINGGUAN KARYAWAN",
    headerTextX,
    y + 8
  );

  y += 14;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(margin, y, pageWidth - margin, y);
  y += 4;

  // Meta box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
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
  doc.text("Tanggal Backup", rightLabelX, y + 10);

  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.text(`:  ${weekStartDate} s/d ${weekEndDate}`, leftValX, y + 5);
  doc.setFont("helvetica", "normal");
  doc.text(`:  ${validRecords.length} Orang`, leftValX, y + 10);
  doc.text(":  Senin - Jumat", leftValX, y + 15);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 58, 138);
  doc.text(`:  Rp ${totalCost.toLocaleString("id-ID")}`, rightValX, y + 5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(15, 23, 42);
  doc.text(
    `:  ${new Date().toLocaleDateString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "long",
      year: "numeric",
    })}`,
    rightValX,
    y + 10
  );

  y += 22;

  const rowSignatures: Array<string | undefined> = [];
  const tableBody = validRecords.map((record: any, index: number) => {
    const worker = workerMap.get(String(record.workerId));
    const dailyAllowance = Number(record.dailyAllowance) || 25000;
    let totalAttendance = 0;

    const dayValues = dates.map((date) => {
      const customVal = record.customStatus?.[date];
      if (
        customVal === "Sakit" ||
        customVal === "Izin" ||
        customVal === "Meeting"
      ) {
        return customVal;
      }
      const status = record.attendance?.[date];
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
      `${worker?.name || record.workerName || "Karyawan"}\n${worker?.role || "-"}`,
      ...dayValues,
      `${totalAttendance} H`,
      dailyAllowance.toLocaleString("id-ID"),
      totalAllowance.toLocaleString("id-ID"),
      sigUrl ? "" : `${index + 1}. .............`,
    ];
  });

  applyAutoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [
      [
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
      ],
    ],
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
      7: {
        cellWidth: 12,
        halign: "center",
        fontStyle: "bold",
        fillColor: [248, 250, 252],
      },
      8: { cellWidth: 18, halign: "right" },
      9: {
        cellWidth: 21,
        halign: "right",
        fontStyle: "bold",
        fillColor: [248, 250, 252],
      },
      10: { cellWidth: 22, halign: "center" },
    },
    didParseCell: (data: any) => {
      if (
        data.section === "body" &&
        data.column.index >= 2 &&
        data.column.index <= 6
      ) {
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
    didDrawCell: (data: any) => {
      if (data.section === "body" && data.column.index === 10) {
        const sigDataUrl = rowSignatures[data.row.index];
        if (
          sigDataUrl &&
          typeof sigDataUrl === "string" &&
          sigDataUrl.startsWith("data:image/")
        ) {
          try {
            const imgFormat =
              sigDataUrl.includes("image/jpeg") ||
              sigDataUrl.includes("image/jpg")
                ? "JPEG"
                : "PNG";
            const isEven = data.row.index % 2 === 0;
            const maxW = 14;
            const maxH = 6.5;
            const xPos = isEven
              ? data.cell.x + 1.5
              : data.cell.x + data.cell.width - maxW - 1.5;
            const yPos = data.cell.y + (data.cell.height - maxH) / 2;
            doc.addImage(sigDataUrl, imgFormat, xPos, yPos, maxW, maxH);
          } catch {
            // ignore bad signature image
          }
        }
      }
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || y + 40;
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Dicadangkan otomatis oleh server Portal NMSA pada ${new Date().toLocaleString(
      "id-ID",
      { timeZone: "Asia/Jakarta" }
    )} WIB`,
    margin,
    Math.min(finalY + 8, 285)
  );

  const arrayBuffer = doc.output("arraybuffer");
  return {
    buffer: Buffer.from(arrayBuffer),
    totalCost,
    activeWorkerCount: validRecords.length,
    validRecords,
  };
}

export async function runAttendanceDriveCron(
  bridge: DriveCronBridge,
  options: { force?: boolean; markSent?: boolean } = {}
): Promise<{
  success: boolean;
  executed: boolean;
  skipped?: boolean;
  reason?: string;
  message: string;
  todayYMD: string;
  scheduledHour: string;
  currentTimeWib: string;
  pdfUrl?: string;
  jsonUrl?: string;
  folderPath?: string;
}> {
  const { ymd: todayYMD, hour: curH, minute: curM, weekdayShort, timeDisplay } =
    getJakartaClockParts();

  const force = options.force === true;
  const markSent = options.markSent !== false;

  let state = bridge.readState();
  const scheduledHour = String(state.autoDriveBackupHour || "17:00").trim();
  const [targetHRaw, targetMRaw] = scheduledHour.split(":");
  const targetH = Math.max(0, Math.min(23, parseInt(targetHRaw || "17", 10) || 17));
  const targetM = Math.max(0, Math.min(59, parseInt(targetMRaw || "0", 10) || 0));
  const normalizedHour = `${String(targetH).padStart(2, "0")}:${String(targetM).padStart(2, "0")}`;

  // Record ping timestamp immediately
  state.lastDriveBackupPing = `${todayYMD} ${timeDisplay}`;
  bridge.writeState(state);

  if (isAttendanceDriveCronRunning) {
    return {
      success: true,
      executed: false,
      skipped: true,
      reason: "in_progress",
      message: "Proses pencadangan Google Drive sedang berjalan, permintaan ganda dilewati.",
      todayYMD,
      scheduledHour: normalizedHour,
      currentTimeWib: timeDisplay,
    };
  }

  if (!force && state.autoDriveBackupEnabled === false) {
    state.lastDriveBackupStatus = `Nonaktif (pengaturan pencadangan otomatis dimatikan, ping ${timeDisplay})`;
    bridge.writeState(state);
    return {
      success: true,
      executed: false,
      skipped: true,
      reason: "disabled",
      message: "Pencadangan otomatis ke Google Drive sedang dinonaktifkan di pengaturan.",
      todayYMD,
      scheduledHour: normalizedHour,
      currentTimeWib: timeDisplay,
    };
  }

  if (!force && state.lastDriveBackupSentDate === todayYMD) {
    return {
      success: true,
      executed: false,
      skipped: true,
      reason: "already_sent_today",
      message: `Cadangan absensi hari ini (${todayYMD}) sudah tersimpan ke Google Drive (1x sehari).`,
      todayYMD,
      scheduledHour: normalizedHour,
      currentTimeWib: timeDisplay,
      pdfUrl: state.lastDriveBackupUrl || undefined,
    };
  }

  const currentMinutes = curH * 60 + curM;
  const targetMinutes = targetH * 60 + targetM;
  if (!force && currentMinutes < targetMinutes) {
    state.lastDriveBackupStatus = `Standby menunggu pukul ${normalizedHour} WIB (ping ${timeDisplay})`;
    bridge.writeState(state);
    return {
      success: true,
      executed: false,
      skipped: true,
      reason: "before_scheduled_hour",
      message: `Standby: sekarang pukul ${timeDisplay}, menunggu jam jadwal ${normalizedHour} WIB.`,
      todayYMD,
      scheduledHour: normalizedHour,
      currentTimeWib: timeDisplay,
    };
  }

  // Weekend check (skip Sat/Sun unless forced OR today actually has attendance records)
  const isWeekend = weekdayShort === "Sat" || weekdayShort === "Sun";
  const skipWeekends = state.autoDriveSkipWeekends !== false;
  const hasTodayAttendance = (state.attendanceRecords || []).some(
    (r: any) =>
      r?.attendance?.[todayYMD] === true || Boolean(r?.customStatus?.[todayYMD])
  );
  if (!force && isWeekend && skipWeekends && !hasTodayAttendance) {
    state.lastDriveBackupStatus = `Akhir pekan (${todayYMD}), dilewati otomatis`;
    bridge.writeState(state);
    return {
      success: true,
      executed: false,
      skipped: true,
      reason: "weekend",
      message: `Hari ${weekdayShort} (${todayYMD}) adalah akhir pekan tanpa data absen, dilewati otomatis.`,
      todayYMD,
      scheduledHour: normalizedHour,
      currentTimeWib: timeDisplay,
    };
  }

  isAttendanceDriveCronRunning = true;
  try {
    // Pull latest attendance from Firestore if server Firebase auth is configured
    if (bridge.hasConfiguredServerAuthCredentials()) {
      try {
        const restored = await bridge.restoreAttendanceFromFirestore(state);
        if (restored) {
          state = {
            ...state,
            workers:
              restored.workers && restored.workers.length > 0
                ? restored.workers
                : state.workers,
            attendanceRecords:
              restored.attendanceRecords && restored.attendanceRecords.length > 0
                ? restored.attendanceRecords
                : state.attendanceRecords,
            weeklyReports:
              restored.weeklyReports && restored.weeklyReports.length > 0
                ? restored.weeklyReports
                : state.weeklyReports,
          };
          bridge.writeState(state);
        }
      } catch (fbErr: any) {
        console.warn("[AttendanceDriveCron] Notice restore Firestore:", fbErr?.message || fbErr);
      }
    }

    const { accessToken, authMode, authLabel, folderId: targetRootFolderId } =
      await resolveServerDriveAccessToken(bridge, state);

    const { weekStartDate, weekEndDate, dates } = getMondayToFridayDates(todayYMD);
    const [yStr, mStr, dStr] = weekStartDate.split("-");
    const yearFolder = yStr || "2026";
    const mIdx = Math.max(0, Math.min(11, (parseInt(mStr, 10) || 1) - 1));
    const monthFolder = `${String(mIdx + 1).padStart(2, "0")} - ${MONTH_NAMES_INDO[mIdx]}`;
    const dayNum = parseInt(dStr || "1", 10);
    const weekOrder = Math.min(5, Math.max(1, Math.ceil(dayNum / 7)));
    const periodFolder = `${String(weekOrder).padStart(
      2,
      "0"
    )} - Periode ${weekStartDate} s.d. ${weekEndDate}`;

    const folderSegments = [
      "ABSENSI-NMSA-APP",
      "Laporan-Absensi-Uang-Makan",
      yearFolder,
      monthFolder,
      periodFolder,
    ];
    const folderPathDisplay = folderSegments.join("/");

    if (authMode === "service_account" && !targetRootFolderId) {
      throw new Error(
        "Menggunakan Service Account tanpa ID Folder Target Google Drive. Bagikan folder Google Drive Anda ke email Service Account lalu masukkan ID Folder di pengaturan, ATAU gunakan GOOGLE_DRIVE_REFRESH_TOKEN di Render."
      );
    }

    const periodFolderId = await ensureNestedFolderPath(
      accessToken,
      folderSegments,
      targetRootFolderId || undefined
    );

    const { buffer: pdfBuffer, totalCost, activeWorkerCount, validRecords } =
      buildWeeklyAttendancePdfBuffer({
        weekStartDate,
        weekEndDate,
        dates,
        workers: state.workers || [],
        records: state.attendanceRecords || [],
        signatures: state.signatures || {},
      });

    const pdfFileName = `Rekap_Uang_Makan_${weekStartDate}_s.d._${weekEndDate}.pdf`;
    const pdfUpload = await uploadOrReplaceFileInDrive({
      accessToken,
      folderId: periodFolderId,
      fileName: pdfFileName,
      mimeType: "application/pdf",
      contentBuffer: pdfBuffer,
    });

    const jsonPayload = {
      backupType: "absensi_bulanan",
      generatedBy: "NMSA UptimeRobot Server Auto-Backup",
      generatedAt: new Date().toISOString(),
      backupDateWib: todayYMD,
      weekStartDate,
      weekEndDate,
      totalCost,
      activeWorkerCount,
      workers: state.workers || [],
      records: validRecords,
      attendanceRecords: state.attendanceRecords || [],
      weeklyReports: state.weeklyReports || [],
    };
    const jsonFileName = `Backup_Absensi_${weekStartDate}_s.d._${weekEndDate}.json`;
    const jsonUpload = await uploadOrReplaceFileInDrive({
      accessToken,
      folderId: periodFolderId,
      fileName: jsonFileName,
      mimeType: "application/json",
      contentBuffer: Buffer.from(JSON.stringify(jsonPayload, null, 2), "utf8"),
    });

    // Update weeklyReports cleanly on server
    const existingReports: any[] = Array.isArray(state.weeklyReports)
      ? [...state.weeklyReports]
      : [];
    const repIdx = existingReports.findIndex(
      (r) =>
        r &&
        r.weekStartDate === weekStartDate &&
        (r.weekEndDate === weekEndDate || !r.weekEndDate)
    );
    const reportEntry = {
      id: repIdx >= 0 && existingReports[repIdx]?.id ? existingReports[repIdx].id : `REP-AUTO-${weekStartDate}`,
      weekStartDate,
      weekEndDate,
      submittedAt: new Date().toISOString(),
      records: validRecords,
      totalCost,
      pdfDriveUrl: pdfUpload.webViewLink,
      driveFileId: pdfUpload.id,
      driveUrl: pdfUpload.webViewLink,
      autoBackedUpAt: new Date().toISOString(),
    };
    if (repIdx >= 0) {
      existingReports[repIdx] = { ...existingReports[repIdx], ...reportEntry };
    } else {
      existingReports.unshift(reportEntry);
    }

    state.weeklyReports = existingReports;
    if (markSent) {
      state.lastDriveBackupSentDate = todayYMD;
    }
    state.lastDriveBackupAt = new Date().toISOString();
    state.lastDriveBackupUrl = pdfUpload.webViewLink;
    state.lastDriveBackupStatus = `Sukses (${todayYMD} ${timeDisplay}) via ${authLabel}`;
    bridge.writeState(state);

    if (bridge.syncAttendanceToFirestore && bridge.hasConfiguredServerAuthCredentials()) {
      bridge.syncAttendanceToFirestore(state).catch(() => {});
    }

    return {
      success: true,
      executed: true,
      message: `Cadangan absensi (${activeWorkerCount} karyawan, Rp ${totalCost.toLocaleString(
        "id-ID"
      )}) berhasil disimpan otomatis ke Google Drive.`,
      todayYMD,
      scheduledHour: normalizedHour,
      currentTimeWib: timeDisplay,
      pdfUrl: pdfUpload.webViewLink,
      jsonUrl: jsonUpload.webViewLink,
      folderPath: folderPathDisplay,
    };
  } catch (err: any) {
    const rawMsg = String(err?.message || err || "Gagal mengunggah cadangan ke Drive");
    const friendlyMsg =
      rawMsg.includes("storageQuotaExceeded") ||
      rawMsg.includes("Service Accounts do not have storage quota")
        ? "Service Account tidak memiliki kuota My Drive pribadi. Gunakan GOOGLE_DRIVE_REFRESH_TOKEN (+ Client ID & Secret) di Render Environment Variables, atau targetkan folder Shared Drive Workspace."
        : rawMsg;

    state = bridge.readState();
    state.lastDriveBackupStatus = `Gagal (${todayYMD} ${timeDisplay}): ${friendlyMsg}`;
    bridge.writeState(state);

    return {
      success: false,
      executed: false,
      message: friendlyMsg,
      todayYMD,
      scheduledHour: normalizedHour,
      currentTimeWib: timeDisplay,
    };
  } finally {
    isAttendanceDriveCronRunning = false;
  }
}
