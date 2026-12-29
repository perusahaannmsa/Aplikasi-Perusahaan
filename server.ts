import { 
  initFirebaseFirestore, 
  syncAttendanceToFirestore, 
  restoreAttendanceFromFirestore,
  syncNpwpToFirestore,
  restoreNpwpFromFirestore,
  ensureServerAuth,
  checkServerQuotaExceeded,
  checkServerPermissionDenied,
  markServerQuotaExceeded,
  markServerPermissionDenied,
  hasConfiguredServerAuthCredentials
} from "./server/firebase-attendance";
import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import { PDFParse } from "pdf-parse";
import { createWhatsAppBaileysModule } from "./server/whatsappBaileys";
import { getDynamicReminderMessage } from "./src/utils/reminderMessageGenerator";
import {
  runAttendanceDriveCron,
  getAttendanceDriveServerAuthInfo,
} from "./server/attendanceDriveCron";

dotenv.config();

const app = express();
// Port configuration: AI Studio dev server MUST run on port 3000 (nginx listens on 8080 and proxies to 3000).
// In external platforms (e.g. Render, Railway), use process.env.PORT.
let PORT = 3000;
let HOST = "0.0.0.0";

for (let i = 0; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === "--port" && process.argv[i + 1]) {
    PORT = parseInt(process.argv[i + 1], 10) || 3000;
  } else if (arg.startsWith("--port=")) {
    PORT = parseInt(arg.split("=")[1], 10) || 3000;
  } else if (arg === "--host" && process.argv[i + 1]) {
    HOST = process.argv[i + 1];
  } else if (arg.startsWith("--host=")) {
    HOST = arg.split("=")[1];
  }
}

if (!process.argv.includes("--port") && !process.argv.some(a => a.startsWith("--port="))) {
  if (process.env.RENDER || process.env.RAILWAY_ENVIRONMENT) {
    PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  } else if (process.env.NODE_ENV === "production" && process.env.PORT && process.env.PORT !== "8080") {
    PORT = parseInt(process.env.PORT, 10) || 3000;
  } else {
    PORT = 3000;
  }
}

process.on("SIGTERM", () => {
  console.log("Received SIGTERM, gracefully shutting down server...");
  process.exit(0);
});
process.on("SIGINT", () => {
  console.log("Received SIGINT, shutting down server...");
  process.exit(0);
});

// Prevent unhandled promise rejections and exceptions from crashing the server process
process.on("uncaughtException", (err) => {
  console.error("[Server Process] Handled Uncaught Exception:", err);
});
process.on("unhandledRejection", (reason, promise) => {
  console.error("[Server Process] Handled Unhandled Promise Rejection:", reason);
});

// Global reference to Vite dev server instance for HTML transforms
let viteInstance: any = null;

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
app.use(express.static(path.join(process.cwd(), "public")));

// Universal CORS handler for cross-domain API calls (e.g. Vercel frontend to Render/Railway backend)
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Admin-Token, x-api-key, x-backend-url, Cache-Control, Pragma");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

const baileys = createWhatsAppBaileysModule({
  readState,
  writeState,
  getJakartaDateStr,
  checkIsHolidayOrWeekend: async (dateStr: string) => {
    const res = await checkIsHolidayOrWeekend(dateStr);
    return { isBlocked: res.isBlocked, reason: res.reason || undefined };
  },
  getReminderMessage: (name: string, url: string, workerId?: string, dateStr?: string) =>
    getRandomReminderMessage(name, url, workerId, dateStr),
  validateAdminToken,
});

app.use("/api/baileys", baileys.router);

function sanitizeGeminiApiKey(raw: string): string {
  let clean = String(raw || "").trim();
  clean = clean.replace(/^(?:GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*/i, "").trim();
  while (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith("'") && clean.endsWith("'"))
  ) {
    clean = clean.slice(1, -1).trim();
  }
  return clean.replace(/[\r\n]/g, "").trim();
}

function getGeminiApiKeys(): string[] {
  const keys: string[] = [];
  const pushKeys = (rawVal?: string) => {
    if (!rawVal) return;
    for (const part of String(rawVal).split(/[,\n]+/)) {
      const sanitized = sanitizeGeminiApiKey(part);
      if (sanitized && !keys.includes(sanitized)) {
        keys.push(sanitized);
      }
    }
  };

  pushKeys(process.env.GEMINI_API_KEY);
  pushKeys(process.env.GOOGLE_API_KEY);

  try {
    const envPath = path.join(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, "utf-8");
      const match = envContent.match(/(?:GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*([^\r\n]+)/g);
      if (match) {
        match.forEach((line) => pushKeys(line));
      }
    }
  } catch (_) {}
  return keys;
}

function getGeminiClient(specificKey?: string, vertexai = false) {
  const apiKey = specificKey || getGeminiApiKeys()[0];
  return new GoogleGenAI({
    apiKey: apiKey,
    ...(vertexai ? { vertexai: true } : {}),
    httpOptions: {
      headers: { "User-Agent": "aistudio-build" }
    }
  });
}

const PRIMARY_GEMINI_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-3.1-flash-lite",
];

function extractShortUpstreamErrorReason(raw: string): string {
  const cleaned = String(raw || "").replace(/\s+/g, " ").trim();
  try {
    const jsonStart = cleaned.indexOf("{");
    if (jsonStart !== -1) {
      const parsed = JSON.parse(cleaned.slice(jsonStart));
      const msg = parsed?.error?.message || parsed?.message;
      const status = parsed?.error?.status || parsed?.status;
      if (msg) return status ? `${status}: ${msg}` : String(msg);
    }
  } catch (_) {}
  return cleaned.slice(0, 220);
}

function formatGeminiErrorMessage(err: any): { status: number; message: string; details: string } {
  const raw = String(err?.message || err || "Unknown Gemini API error");
  const lower = raw.toLowerCase();
  const shortReason = extractShortUpstreamErrorReason(raw);

  if (lower.includes("leaked")) {
    return {
      status: 403,
      message: `API Key Gemini terdeteksi diblokir/leaked oleh Google (${shortReason}). Buat API Key baru di Google AI Studio lalu perbarui GEMINI_API_KEY di Environment Variables Render.`,
      details: raw,
    };
  }
  if (lower.includes("service_disabled") || lower.includes("has not been used in project")) {
    return {
      status: 403,
      message: `Generative Language API belum diaktifkan pada project Google Cloud API Key ini (${shortReason}). Aktifkan Generative Language API atau buat API Key langsung dari aistudio.google.com.`,
      details: raw,
    };
  }
  if (lower.includes("location") && (lower.includes("not supported") || lower.includes("400"))) {
    return {
      status: 400,
      message: `Wilayah server / project API Key Gemini memerlukan billing atau belum didukung (${shortReason}).`,
      details: raw,
    };
  }
  if (lower.includes("api_key_invalid") || lower.includes("api key not valid") || lower.includes("403") || lower.includes("permission_denied") || lower.includes("401")) {
    return {
      status: 403,
      message: `API Key Gemini (GEMINI_API_KEY) tidak valid atau ditolak oleh Google (${shortReason}). Periksa GEMINI_API_KEY di Environment Variables Render atau buat kunci baru di Google AI Studio.`,
      details: raw,
    };
  }
  if (lower.includes("429") || lower.includes("resource_exhausted") || lower.includes("quota")) {
    return {
      status: 429,
      message: `Kuota Gemini API telah habis atau terkena batas rate limit (${shortReason}).`,
      details: raw,
    };
  }
  return {
    status: 502,
    message: `Layanan Gemini AI gagal memproses dokumen (${shortReason}).`,
    details: raw,
  };
}

// Robust JSON extractor for LLM responses
export function extractJsonFromText(rawText: string): any {
  if (!rawText) return null;
  let text = rawText.trim();

  // 1. Markdown codeblock ```json ... ```
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch && codeBlockMatch[1]) {
    try {
      return JSON.parse(codeBlockMatch[1].trim());
    } catch (_) {}
  }

  // 2. Direct JSON parse
  try {
    return JSON.parse(text);
  } catch (_) {}

  // 3. Outermost { ... }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.substring(firstBrace, lastBrace + 1));
    } catch (_) {}
  }

  // 4. Outermost [ ... ]
  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
    try {
      return JSON.parse(text.substring(firstBracket, lastBracket + 1));
    } catch (_) {}
  }

  return null;
}

// Normalize MIME types from base64 signature for robust document reading
export function normalizeDocumentMimeType(cleanBase64: string, fallbackMime?: string): string {
  if (!cleanBase64) return fallbackMime || "application/pdf";
  const trimmed = cleanBase64.trim();
  if (trimmed.startsWith("JVBERi")) return "application/pdf";
  if (trimmed.startsWith("/9j/")) return "image/jpeg";
  if (trimmed.startsWith("iVBORw")) return "image/png";
  if (trimmed.startsWith("UklGR")) return "image/webp";
  if (trimmed.startsWith("R0lGOD")) return "image/gif";
  if (fallbackMime && fallbackMime !== "application/octet-stream" && fallbackMime.includes("/")) {
    return fallbackMime.split(";")[0].trim();
  }
  return "application/pdf";
}

async function generateWithModelFallback(
  _ai: ReturnType<typeof getGeminiClient>,
  models: string[],
  generateOptions: {
    contents: any;
    config?: any;
  }
) {
  let lastError: any = null;
  const payloadContents = Array.isArray(generateOptions.contents)
    ? { parts: generateOptions.contents }
    : generateOptions.contents;

  const allKeys = getGeminiApiKeys();
  if (allKeys.length === 0) {
    throw new Error("GEMINI_API_KEY belum dikonfigurasi di environment server.");
  }

  for (const currentKey of allKeys) {
    // Try standard Gemini Developer API first; for AQ.* auth keys also allow Vertex Express fallback
    const endpointModes = currentKey.startsWith("AQ.") ? [false, true] : [false];

    for (const useVertexExpress of endpointModes) {
      const currentAi = getGeminiClient(currentKey, useVertexExpress);

      for (const modelName of models) {
        try {
          const cleanConfig = generateOptions.config ? { ...generateOptions.config } : undefined;
          if (cleanConfig && modelName.includes("gemini-4-hydrogen")) {
            delete cleanConfig.temperature;
          }
          const response = await currentAi.models.generateContent({
            model: modelName,
            contents: payloadContents,
            config: cleanConfig,
          });
          if (response && response.text) {
            return {
              response,
              modelUsed: useVertexExpress ? `${modelName} (vertex-express)` : modelName,
            };
          }
        } catch (err: any) {
          console.warn(
            `[Gemini Fallback] Mode=${useVertexExpress ? "vertex" : "gemini"} Model=${modelName} notice: ${err?.message || err}`
          );
          lastError = err;
          const msg = String(err?.message || "").toLowerCase();
          // If leaked or rate limited for entire key, stop trying this key
          if (msg.includes("leaked")) {
            break;
          }
        }
      }
    }
  }
  throw lastError || new Error("Semua model Gemini gagal merespons.");
}

app.get("/api/gemini/status", async (req, res) => {
  const keys = getGeminiApiKeys();
  if (keys.length === 0) {
    return res.json({
      configured: false,
      message: "GEMINI_API_KEY belum dikonfigurasi di environment server (Render Environment / Settings > Secrets).",
    });
  }
  const primaryKey = keys[0];
  const keyFormat = primaryKey.startsWith("AQ.")
    ? "AQ_auth_key"
    : primaryKey.startsWith("AIza")
    ? "AIza_standard_key"
    : "custom_key";
  const keyHint = primaryKey.length > 8 ? `${primaryKey.slice(0, 6)}...${primaryKey.slice(-4)}` : "***";

  try {
    const ai = getGeminiClient();
    const { modelUsed } = await generateWithModelFallback(ai, PRIMARY_GEMINI_MODELS, {
      contents: [{ text: "ping" }],
    });
    return res.json({
      configured: true,
      status: "active",
      keyFormat,
      keyHint,
      modelUsed,
      message: "Layanan Gemini AI aktif dan siap digunakan.",
    });
  } catch (err: any) {
    const formatted = formatGeminiErrorMessage(err);
    return res.status(formatted.status).json({
      configured: true,
      status: "error",
      keyFormat,
      keyHint,
      error: formatted.message,
      details: formatted.details,
    });
  }
});

app.post("/api/gemini/parse-receipt", async (req, res) => {
  try {
    const { fileBase64, mimeType } = req.body;
    if (!fileBase64) {
      return res.status(400).json({ error: "Missing fileBase64 or mimeType representation." });
    }
    if (getGeminiApiKeys().length === 0) {
      return res.status(500).json({ error: "GEMINI_API_KEY belum dikonfigurasi di environment server (Render Environment / Settings > Secrets)." });
    }
    const ai = getGeminiClient();
    const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, "").trim();
    const resolvedMime = normalizeDocumentMimeType(cleanBase64, mimeType);
    const documentPart = { inlineData: { mimeType: resolvedMime, data: cleanBase64 } };
    const promptText = `Anda adalah sistem AI ekstraksi dokumen keuangan profesional PT. Nusantara Mineral Sukses Abadi.
Ekstrak informasi kwitansi/faktur/nota belanja ini ke dalam JSON valid:
{
  "tanggal": "YYYY-MM-DD",
  "deskripsi": "Nama Toko / Merchant / Penerima Pembayaran",
  "nominal": 1250000,
  "keterangan": "Rincian singkat pembelian / keperluan barang / jasa",
  "items": [
    {
      "item": "Nama barang/jasa",
      "jumlahVolume": "1 Ls",
      "total": 1250000,
      "keterangan": "Rincian"
    }
  ]
}`;

    const { response } = await generateWithModelFallback(ai, PRIMARY_GEMINI_MODELS, {
      contents: [documentPart, { text: promptText }],
      config: {
        responseMimeType: "application/json",
      },
    });

    let textClean = (response.text || "").trim();
    if (textClean.startsWith("```json")) {
      textClean = textClean.replace(/^```json\s*/, "").replace(/\s*```$/, "");
    } else if (textClean.startsWith("```")) {
      textClean = textClean.replace(/^```\s*/, "").replace(/\s*```$/, "");
    }
    const parsedData = JSON.parse(textClean || "{}");
    return res.json({ success: true, result: parsedData });
  } catch (error: any) {
    console.error("Error in parse-receipt:", error);
    const formatted = formatGeminiErrorMessage(error);
    return res.status(formatted.status).json({ error: formatted.message, details: formatted.details });
  }
});

app.post("/api/gemini/refine-memo", async (req, res) => {
  try {
    const { draftText, perihal, kepada, nominal, dari, voucherKode } = req.body;
    if (getGeminiApiKeys().length === 0) {
      return res.status(500).json({ error: "GEMINI_API_KEY belum dikonfigurasi di environment server (Render Environment / Settings > Secrets)." });
    }
    const ai = getGeminiClient();
    const promptText = `Anda adalah asisten eksekutif senior dan sekretaris direksi di PT. Nusantara Mineral Sukses Abadi.
Tugas Anda adalah menyusun atau menyempurnakan paragraf isi surat "Internal Memo" permohonan pembayaran agar terdengar SANGAT FORMAL, LUGAS, BERWIBAWA, SANTUN, dan ELEGAN sesuai standar korespondensi resmi direksi korporat Indonesia.

Informasi Konteks:
- Pengirim (Dari): ${dari || 'H. A. Nursyam Halid – Direktur Utama'}
- Ditujukan Kepada: ${kepada || 'Harijon – Direktur Keuangan'}
- Perihal: ${perihal || 'Pembayaran Operasional Batubara'}
${voucherKode ? `- Referensi Voucher: ${voucherKode}` : ''}
${nominal ? `- Nominal Pengajuan: ${nominal}` : ''}
- Draf awal isi surat dari pengguna:
"${draftText || 'Mohon dilakukan pembayaran dana operasional secepatnya.'}"

Ketentuan Penulisan:
1. Mulai langsung dengan kalimat "Sehubungan dengan..."
2. Jelaskan pokok permohonan pencairan/pembayaran dana dengan bahasa lugas, berwibawa, dan sangat jelas.
3. Sebutkan nomor referensi faktur/invoice/voucher atau keterangan kegiatan jika disebutkan pada draf.
4. Akhiri paragraf dengan kalimat persis: "dapat di transfer ke :"
5. JANGAN menyertakan kop surat, nomor memo, kata "Dengan Hormat,", rincian nomor rekening, kata "Demikian,", atau tanda tangan (karena elemen-elemen tersebut sudah memiliki tempat tersendiri di template formulir).
6. Kembalikan HANYA teks isi paragraf tersebut tanpa tanda kutip pembungkus dan tanpa penjelasan tambahan apa pun.`;

    const { response } = await generateWithModelFallback(ai, PRIMARY_GEMINI_MODELS, {
      contents: [{ text: promptText }],
    });

    let refined = response.text.trim();
    // Clean potential quote wrapping
    refined = refined.replace(/^["']|["']$/g, '').trim();

    return res.json({ success: true, text: refined });
  } catch (error: any) {
    console.error("Error in /api/gemini/refine-memo:", error);
    const formatted = formatGeminiErrorMessage(error);
    return res.status(formatted.status).json({ error: formatted.message, details: formatted.details });
  }
});

async function extractTextFromPdfBuffer(buffer: Buffer): Promise<string> {
  let parser: any = null;
  try {
    parser = new PDFParse({ data: buffer });
    await parser.load();
    const res = await parser.getText();
    if (res?.text && res.text.trim().length > 10) {
      return res.text;
    }
  } catch (err: any) {
    console.warn("PDF extraction error:", err?.message || err);
  } finally {
    if (parser) {
      try { await parser.destroy(); } catch (_) {}
    }
  }

  // Secondary text extraction fallback for stream-based PDF buffers
  try {
    const rawStr = buffer.toString("latin1");
    const extractedParts: string[] = [];
    const btRegex = /BT[\s\S]*?ET/g;
    let match;
    while ((match = btRegex.exec(rawStr)) !== null) {
      const block = match[0];
      const tjRegex = /\(([^)]+)\)\s*(?:Tj|'|")/g;
      let tjMatch;
      let line = "";
      while ((tjMatch = tjRegex.exec(block)) !== null) {
        line += tjMatch[1] + " ";
      }
      if (line.trim().length > 2) {
        extractedParts.push(line.trim());
      }
    }
    if (extractedParts.length > 0) {
      return extractedParts.join("\n");
    }
  } catch (rawErr) {
    console.warn("Raw PDF stream extract error:", rawErr);
  }

  return '';
}

function heuristicParsePettyCashText(text: string, accounts: any[] = []) {
  const MONTHS: Record<string, string> = {
    jan: "01", januari: "01",
    feb: "02", februari: "02",
    mar: "03", maret: "03",
    apr: "04", april: "04",
    mei: "05", may: "05",
    jun: "06", juni: "06",
    jul: "07", juli: "07",
    agu: "08", agt: "08", agustus: "08",
    sep: "09", september: "09",
    okt: "10", oktober: "10",
    nov: "11", november: "11",
    des: "12", desember: "12"
  };

  const lines = text.split(/\r?\n/);
  const transactions: any[] = [];
  let detectedPeriod = "";
  let detectedCustodian = "";
  let explicitTotal = 0;

  for (let rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.length < 3) continue;

    // Detect custodian if mentioned in header
    const custMatch = line.match(/(?:pemegang|custodian|nama|petugas|penanggung\s*jawab)\s*[:=]\s*([A-Za-z\s]+)/i);
    if (custMatch && !detectedCustodian && custMatch[1].trim().length > 2 && !/laporan|petty|kas/i.test(custMatch[1])) {
      detectedCustodian = custMatch[1].trim();
    }

    // Detect period if mentioned in header
    const periodMatch = line.match(/(?:periode|bulan)\s*[:=]?\s*([0-9]{4}[-\/][0-9]{1,2}|[A-Za-z]+\s+[0-9]{4})/i);
    if (periodMatch && !detectedPeriod) {
      detectedPeriod = periodMatch[1].trim();
    }

    // Skip table headers and separator lines
    if (/^\s*(no|nomor)\s*[\.\:\t\|]?\s*(tanggal|tgl|date|keterangan|uraian|item|deskripsi|debet|jumlah|nominal|amount)/i.test(line)) continue;
    if (/^[\s\-\=\_\*\#\|]+$/.test(line)) continue;

    // Detect explicit grand total
    const totalMatch = line.match(/(?:grand\s*total|total\s*pengeluaran|total\s*biaya|total\s*keseluruhan)\s*[:=]?\s*(?:rp\.?\s*)?([0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]+)?|[0-9]{4,})/i);
    if (totalMatch) {
      explicitTotal = parseFloat(totalMatch[1].replace(/\./g, '').replace(/,/g, '.')) || 0;
      continue;
    }

    // Remove leading numbering like "1.", "1 |", "No. 1 ", "No. 1 |"
    line = line.replace(/^\s*(?:no\.?\s*)?\d+\s*[\.\)\|\:\-]\s*/i, "");

    // Extract Date
    let dateStr = "";
    const textDateMatch = line.match(/(\d{1,2})\s+(jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|may|jun(?:i)?|jul(?:i)?|agu(?:stus)?|agt|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)\s+(\d{4})/i);
    if (textDateMatch) {
      const d = textDateMatch[1].padStart(2, "0");
      const m = MONTHS[textDateMatch[2].toLowerCase().slice(0, 3)] || "01";
      const y = textDateMatch[3];
      dateStr = `${y}-${m}-${d}`;
      line = line.replace(textDateMatch[0], " ");
    } else {
      const numDateMatch = line.match(/(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})/);
      if (numDateMatch) {
        let y = numDateMatch[3].length === 2 ? "20" + numDateMatch[3] : numDateMatch[3];
        dateStr = `${y}-${numDateMatch[2].padStart(2, "0")}-${numDateMatch[1].padStart(2, "0")}`;
        line = line.replace(numDateMatch[0], " ");
      } else {
        const isoMatch = line.match(/(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
        if (isoMatch) {
          dateStr = `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
          line = line.replace(isoMatch[0], " ");
        }
      }
    }

    // Extract Amount (prefer explicit Rp prefix, or thousand-formatted number)
    let amount = 0;
    const rpMatch = line.match(/Rp\.?\s*([0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]+)?|[0-9]{4,})/i);
    if (rpMatch) {
      amount = parseFloat(rpMatch[1].replace(/\./g, "").replace(/,/g, "."));
      line = line.replace(rpMatch[0], " ");
    } else {
      const numMatches = line.match(/(?:^|[\s\|\t])([0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]+)?|[0-9]{4,})(?:$|[\s\|\t])/g);
      if (numMatches && numMatches.length > 0) {
        const last = numMatches[numMatches.length - 1].trim();
        amount = parseFloat(last.replace(/\./g, "").replace(/,/g, "."));
        line = line.replace(last, " ");
      }
    }

    if (isNaN(amount) || amount <= 0) continue;

    // Clean description
    let desc = line.replace(/[\t\|\;]+/g, " ").replace(/\s+/g, " ").trim();
    desc = desc.replace(/^[\s\-\:\.\;\,\/0-9]+|[\s\-\:\.\;\,\/]+$/g, "").trim();
    if (!desc || desc.length < 2) desc = "Pengeluaran Petty Cash";

    // Match with Accurate master accounts
    let matchedAcc: any = null;
    const descLower = desc.toLowerCase();
    if (Array.isArray(accounts) && accounts.length > 0) {
      for (const acc of accounts) {
        if (acc.keywords && Array.isArray(acc.keywords)) {
          for (const kw of acc.keywords) {
            if (kw && descLower.includes(String(kw).toLowerCase())) {
              matchedAcc = acc;
              break;
            }
          }
        }
        if (matchedAcc) break;
      }
      if (!matchedAcc) {
        matchedAcc = accounts.find((a: any) => a.code === '600099' || a.code === '5-1900' || (a.category && a.category.includes('Beban'))) || accounts[0];
      }
    }

    transactions.push({
      date: dateStr || (detectedPeriod ? `${detectedPeriod}-01` : new Date().toISOString().split('T')[0]),
      description: desc,
      amount: amount,
      recipient: detectedCustodian || '',
      accurateAccountCode: matchedAcc?.code || '5-1900',
      accurateAccountName: matchedAcc?.name || 'Biaya Operasional Lapangan',
      confidence: matchedAcc ? 'high' : 'medium'
    });
  }

  const calculatedTotal = transactions.reduce((sum, t) => sum + (t.amount || 0), 0);
  const finalTotal = explicitTotal > 0 ? explicitTotal : calculatedTotal;

  return {
    reportTitle: detectedCustodian ? `Laporan Petty Cash - ${detectedCustodian}` : 'Rekap Pemetaan Dokumen Petty Cash',
    period: detectedPeriod || new Date().toISOString().substring(0, 7),
    totalExpense: finalTotal,
    custodianName: detectedCustodian || '',
    transactions
  };
}

app.post("/api/gemini/parse-petty-cash", async (req, res) => {
  const { fileBase64, mimeType, rawText, accounts } = req.body;
  let aiError: any = null;
  const availableKeys = getGeminiApiKeys();
  const cleanBase64 = fileBase64 ? String(fileBase64).replace(/^data:[^;]+;base64,/, "").trim() : "";
  const isExcelFile =
    cleanBase64.startsWith("UEsDB") ||
    Boolean(mimeType && (mimeType.includes("spreadsheet") || mimeType.includes("excel") || mimeType.includes("csv")));
  const resolvedMime = cleanBase64 && !isExcelFile ? normalizeDocumentMimeType(cleanBase64, mimeType) : "";
  const isImageOrPdf = resolvedMime.startsWith("image/") || resolvedMime === "application/pdf";

  // Extract Excel text upfront if the uploaded file is Excel/CSV so Gemini or local parser can read it cleanly
  let excelExtractedText = "";
  if (cleanBase64 && isExcelFile) {
    try {
      const XLSX = await import("@e965/xlsx");
      const buf = Buffer.from(cleanBase64, "base64");
      const wb = XLSX.read(buf, { type: "buffer" });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const csvText = XLSX.utils.sheet_to_csv(firstSheet);
      if (csvText && csvText.trim().length > 0) {
        excelExtractedText = csvText;
      }
    } catch (xlsxErr) {
      console.warn("Excel extraction error:", xlsxErr);
    }
  }

  // Try AI if API key is present
  if (availableKeys.length > 0) {
    try {
      const ai = getGeminiClient();
      const contents: any[] = [];

      if (cleanBase64 && isImageOrPdf) {
        contents.push({ inlineData: { mimeType: resolvedMime, data: cleanBase64 } });
      }

      const coaPromptList = accounts && Array.isArray(accounts)
        ? accounts.map((a: any) => `- Kode ${a.code}: ${a.name} (Kategori: ${a.category || 'Biaya'}${a.keywords ? `, Kata kunci: ${a.keywords.join(', ')}` : ''})`).join('\n')
        : `
- Kode 5-1100: Biaya Bahan Bakar Minyak (BBM, Solar, Pertamax, Pertalite, Dex)
- Kode 5-1200: Biaya Perjalanan Dinas & SPPD (Hotel, Tiket, Makan Dinas, Transport)
- Kode 5-1300: Biaya Konsumsi, Dapur & Entertainment (Makan pekerja, air minum galon, snack, konsumsi rapat, sembako)
- Kode 5-1400: Biaya Alat Tulis Kantor (ATK) & Fotocopy (Kertas, pulpen, cetak spanduk, fotokopi nota, materai)
- Kode 5-1500: Biaya Pemeliharaan & Service Kendaraan / Peralatan (Oli, sparepart, tambal ban, cuci mobil, perbaikan genset/alat)
- Kode 5-1600: Biaya Parkir, Tol, Retribusi & Kurir (Tiket parkir, tol jalan, pos/ongkir JNE, biaya admin pelabuhan)
- Kode 5-1700: Biaya Listrik, Air, Telepon & Internet (Pulsa, token PLN, paket data site, iuran PDAM)
- Kode 5-1800: Biaya Keamanan & Kebersihan Site (Iuran lingkungan, ronda, alat kebersihan, sabun/karbol)
- Kode 5-1900: Biaya Operasional Lain-lain (Pembelian material kecil, perlengkapan darurat lapangan)
- Kode 1-1102: Kas Kecil / Petty Cash`;

      const combinedRawText = rawText || excelExtractedText;
      const promptText = `Anda adalah seorang Senior Auditor Keuangan & Akuntan Ahli Sistem Accurate ERP PT Nusantara Mineral Sukses Abadi.
Tugas Anda adalah membaca, melakukan OCR, menganalisis, dan mengekstrak SELURUH data rincian transaksi pengeluaran dari berkas Laporan Pertanggungjawaban (LPJ) Petty Cash Lapangan / Kwitansi / Nota Bon / Bukti Belanja ini dengan TINGKAT AKURASI TERTINGGI (100% presisi tanpa ada yang terlewat atau tertukar).
${combinedRawText ? `\nBerikut teks mentah dokumen:\n${combinedRawText}\n` : ''}

Daftar Kode Akun Accurate Resmi yang tersedia:
${coaPromptList}

KEMBALIKAN HANYA FORMAT JSON VALID DENGAN SKEMA:
{
  "reportTitle": "Judul Laporan / Pemegang Petty Cash / Lokasi",
  "period": "YYYY-MM",
  "totalExpense": 12345000,
  "custodianName": "Nama Pemegang Kas / Penanggung Jawab",
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "description": "Rincian pengeluaran lengkap (termasuk qty/satuan)",
      "amount": 350000,
      "recipient": "Nama Toko / Penerima",
      "accurateAccountCode": "5-1100",
      "accurateAccountName": "Biaya Bahan Bakar Minyak",
      "confidence": "high"
    }
  ]
}`;

      contents.push({ text: promptText });

      let response: any = null;
      try {
        const fallbackRes = await generateWithModelFallback(ai, PRIMARY_GEMINI_MODELS, {
          contents,
          config: {
            responseMimeType: "application/json",
          },
        });
        response = fallbackRes.response;
      } catch (err: any) {
        aiError = err;
      }

      if (response && response.text) {
        const parsedData = extractJsonFromText(response.text);
        if (parsedData) {
          let rawTxs: any[] = [];
          if (Array.isArray(parsedData)) {
            rawTxs = parsedData;
          } else if (Array.isArray(parsedData.transactions)) {
            rawTxs = parsedData.transactions;
          } else if (Array.isArray(parsedData.transaksi)) {
            rawTxs = parsedData.transaksi;
          } else if (Array.isArray(parsedData.items)) {
            rawTxs = parsedData.items;
          } else if (Array.isArray(parsedData.rincian)) {
            rawTxs = parsedData.rincian;
          } else if (Array.isArray(parsedData.daftarPengeluaran)) {
            rawTxs = parsedData.daftarPengeluaran;
          } else if (parsedData.result && (Array.isArray(parsedData.result.transactions) || Array.isArray(parsedData.result))) {
            rawTxs = Array.isArray(parsedData.result) ? parsedData.result : parsedData.result.transactions;
          } else if (parsedData.data && (Array.isArray(parsedData.data.transactions) || Array.isArray(parsedData.data))) {
            rawTxs = Array.isArray(parsedData.data) ? parsedData.data : parsedData.data.transactions;
          }

          if (rawTxs.length === 0 && (parsedData.amount || parsedData.totalExpense || parsedData.nominal || parsedData.description || parsedData.uraian)) {
            rawTxs = [parsedData];
          }

          if (rawTxs.length > 0) {
            const formattedResult = {
              reportTitle: parsedData.reportTitle || parsedData.judul || "Laporan Petty Cash Lapangan",
              period: parsedData.period || parsedData.periode || new Date().toISOString().substring(0, 7),
              totalExpense: parsedData.totalExpense || parsedData.total || rawTxs.reduce((sum: number, t: any) => sum + (Number(t.amount || t.nominal || t.total) || 0), 0),
              custodianName: parsedData.custodianName || parsedData.penanggungJawab || parsedData.nama || "",
              transactions: rawTxs.map((t: any, idx: number) => {
                let amt = Number(t.amount ?? t.nominal ?? t.total ?? t.biaya ?? 0);
                if (isNaN(amt) || amt <= 0) {
                  const m = String(t.amount || t.nominal || "").match(/[\d\.]+/);
                  if (m) amt = parseFloat(m[0].replace(/\./g, '')) || 0;
                }
                return {
                  date: t.date || t.tanggal || new Date().toISOString().substring(0, 10),
                  description: t.description || t.uraian || t.keterangan || t.nama || `Pengeluaran ${idx + 1}`,
                  amount: amt,
                  recipient: t.recipient || t.penerima || t.toko || "",
                  accurateAccountCode: t.accurateAccountCode || t.kodeAkun || "5-1900",
                  accurateAccountName: t.accurateAccountName || t.namaAkun || "Biaya Operasional Lapangan",
                  confidence: t.confidence || "high"
                };
              })
            };
            return res.json({ success: true, result: formattedResult, source: 'gemini' });
          }
        }
      }
    } catch (err: any) {
      aiError = err;
      console.warn("AI extraction encountered error, attempting fallback parser:", err?.message);
    }
  }

  // FALLBACK: Local file / Excel / PDF text extraction or raw text parsing
  try {
    let extractedText = rawText || excelExtractedText || '';

    if (!extractedText && cleanBase64 && resolvedMime === "application/pdf") {
      const pdfBuffer = Buffer.from(cleanBase64, 'base64');
      extractedText = await extractTextFromPdfBuffer(pdfBuffer);
    }

    if (extractedText && extractedText.trim().length > 0) {
      const parsed = heuristicParsePettyCashText(extractedText, accounts);
      if (parsed.transactions.length > 0) {
        console.log(`Fallback parser succeeded: extracted ${parsed.transactions.length} items from document text.`);
        return res.json({
          success: true,
          result: parsed,
          fallback: true,
          source: 'local_text_parser'
        });
      }
    }

    // Return transparent root cause instead of masking missing/failing Gemini API key
    if (availableKeys.length === 0) {
      return res.status(503).json({
        success: false,
        error: "GEMINI_API_KEY belum didaftarkan di environment server (Render Environment / Settings > Secrets). File gambar atau PDF hasil scan memerlukan GEMINI_API_KEY agar dapat dibaca oleh AI.",
        details: "GEMINI_API_KEY missing in server environment."
      });
    }

    if (aiError) {
      const formatted = formatGeminiErrorMessage(aiError);
      return res.status(formatted.status).json({
        success: false,
        error: formatted.message,
        details: formatted.details
      });
    }

    return res.status(422).json({
      success: false,
      error: "AI tidak menemukan rincian transaksi pada dokumen ini. Pastikan gambar atau halaman PDF terlihat jelas, tidak terpotong, dan berisi daftar nominal pengeluaran.",
      details: "No transactions returned by Gemini or text extraction."
    });
  } catch (fallbackErr: any) {
    console.error("Error in fallback petty cash parser:", fallbackErr);
    return res.status(500).json({
      success: false,
      error: "Gagal membaca & memetakan petty cash.",
      details: fallbackErr.message
    });
  }
});

app.post("/api/gemini/parse-sppd", async (req, res) => {
  try {
    const { fileBase64, mimeType, rawText, accounts, employeeName, position } = req.body;
    if (getGeminiApiKeys().length === 0) {
      return res.status(500).json({ error: "GEMINI_API_KEY belum dikonfigurasi di environment server (Render Environment / Settings > Secrets)." });
    }

    const ai = getGeminiClient();
    const contents: any[] = [];

    if (fileBase64) {
      const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, "").trim();
      const resolvedMime = normalizeDocumentMimeType(cleanBase64, mimeType);
      contents.push({ inlineData: { mimeType: resolvedMime, data: cleanBase64 } });
    }

    const coaPromptList = accounts && Array.isArray(accounts)
      ? accounts.map((a: any) => `- Kode ${a.defaultCoaCode || a.code}: ${a.item || a.name} (Kata kunci: ${(a.keywords || []).join(', ')})`).join('\n')
      : `
- Kode 610101: Uang Makan / Hari (Makan, konsumsi dinas, sarapan/siang/malam dinas)
- Kode 610102: Uang Saku (Uang saku harian, lumpsum saku dinas)
- Kode 610103: Transport Jkt - Bandara/Stasiun (1x) (Taksi ke bandara, travel Soetta/Halim, tol bandara)
- Kode 610104: Transport Bandara - Hotel (Antar jemput bandara lokal ke hotel/site dinas)
- Kode 610105: Tiket Pesawat (E-ticket Garuda, Batik, Lion, Citilink, Super Air Jet, AirAsia)
- Kode 610106: Tiket Kereta Api (KAI, Argo, Whoosh Kereta Cepat)
- Kode 610107: Hotel / Hari (Kamar penginapan, hotel folio, billing statement)
- Kode 610108: Sewa Mobil/Hari (Standar Avanza/Innova) + Sopir + BBM
- Kode 610109: Sewa Mobil/Hari (Double Cabin / Hilux / Triton) + Sopir + BBM`;

    const promptText = `Anda adalah Auditor Keuangan Senior & Verifikator Akuntansi SPPD (Surat Perintah Perjalanan Dinas) PT Nusantara Mineral Sukses Abadi.
Tugas Anda adalah membaca, memindai, dan mengekstrak SETIAP dan SELURUH bukti pengeluaran SPPD (Tiket Pesawat/Kereta, Hotel/Penginapan, Bukti Taksi/Grab/Gojek, Tol, Sewa Kendaraan, Uang Makan Harian, Klaim Uang Saku, BBM, Parkir, Airport Tax) dari SEMUA halaman dokumen ini tanpa ada satu baris pun yang terlewatkan.

PENTING - AKURASI PERHITUNGAN & KELENGKAPAN DATA:
- Pastikan tidak ada transaksi yang terlewat atau tertinggal, baik di halaman awal, tengah, maupun akhir.
- Jika ada perkalian volume x tarif (misal: "Uang Saku @ Rp 250.000 x 22 Hari = Rp 5.500.000" atau "Hotel 3 Malam @ Rp 750.000 = Rp 2.250.000"), masukkan total nominal baris tersebut ke 'amount' (contoh: 5500000 atau 2250000) dan tuliskan rincian volume di 'description'.
- Jangan masukkan baris "Sub Total" atau "Total Keseluruhan" sebagai baris transaksi terpisah, tetapi pastikan 'totalExpense' sama persis dengan total penjumlahan dari seluruh 'transactions[].amount'.
- Pastikan angka 'amount' bersih tanpa desimal/koma/titik desimal yang keliru, dan sesuai dengan mata uang Rupiah penuh.

${employeeName ? `Nama Karyawan / Penerima yang bertugas: ${employeeName}\n` : ''}
${position ? `Jabatan Karyawan: ${position}\n` : ''}
${rawText ? `\nBerikut teks mentah dokumen SPPD:\n${rawText}\n` : ''}

Daftar 9 Akun COA SPPD Resmi berdasarkan Pedoman Harga Acuan:
${coaPromptList}

PANDUAN PEMETAAN AKUN SPPD:
1. DETEKSI INFORMASI KUNCI:
   - Nama Pegawai / Penumpang (Passenger Name)
   - Rute Perjalanan (Kota Asal - Kota Tujuan, misal Jakarta - Makassar / Pomalaa / Kendari)
   - Tanggal Perjalanan / Keberangkatan (Format YYYY-MM-DD)
   - Volume / Durasi (misal: "2 Malam", "3 Hari", "1 Tiket PP")
2. DETEKSI VOLUME VS HARGA SATUAN:
   - 'description': Sertakan rincian lengkap seperti nama maskapai, rute, nama hotel, jumlah hari/malam, harga satuan jika ada.
   - 'amount': Harus selalu berupa angka integer Rupiah total pengeluaran pos tersebut.
3. KATEGORISASI KE 9 AKUN RESMI:
   - Petakan secara tepat ke salah satu dari 9 Kode Akun SPPD (610101 s/d 610109) berdasarkan jenis pengeluarannya.

KEMBALIKAN HANYA FORMAT JSON VALID:
{
  "reportTitle": "Laporan SPPD: ${employeeName || 'Karyawan'} - Perjalanan Dinas",
  "employeeName": "${employeeName || ''}",
  "destination": "Kota Tujuan / Lokasi Dinas",
  "period": "YYYY-MM",
  "totalExpense": 28403800,
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "description": "Rincian pos biaya SPPD (misal Tiket Pesawat CGK-UPG PP)",
      "amount": 2500000,
      "recipient": "${employeeName || 'Nama Karyawan'}",
      "sppdAccountCode": "610105",
      "sppdAccountName": "Biaya Perjalanan Dinas - Tiket Pesawat",
      "category": "Tiket Pesawat",
      "confidence": "high"
    }
  ]
}`;

    contents.push({ text: promptText });

    const { response, modelUsed } = await generateWithModelFallback(ai, PRIMARY_GEMINI_MODELS, {
      contents,
      config: {
        responseMimeType: "application/json",
      },
    });
    console.log(`Successfully parsed SPPD with model: ${modelUsed}`);

    let textClean = response.text.trim();
    if (textClean.startsWith("```json")) {
      textClean = textClean.replace(/^```json\s*/, "").replace(/\s*```$/, "");
    } else if (textClean.startsWith("```")) {
      textClean = textClean.replace(/^```\s*/, "").replace(/\s*```$/, "");
    }

    const parsedData = JSON.parse(textClean || "{}");
    return res.json({ success: true, result: parsedData });
  } catch (error: any) {
    console.error("Error in parse-sppd:", error);
    const formatted = formatGeminiErrorMessage(error);
    return res.status(formatted.status).json({ error: formatted.message, details: formatted.details });
  }
});

// Helper to thoroughly sanitize and normalize Google RSA PEM private keys
export function sanitizePrivateKey(rawKey: string | undefined | null): string {
  if (!rawKey || typeof rawKey !== "string") return "";
  let clean = rawKey.trim();

  // Strip single or double quotes repeatedly from outer bounds
  while (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith("'") && clean.endsWith("'"))
  ) {
    clean = clean.slice(1, -1).trim();
  }

  // Unescape standard escaped control characters
  clean = clean
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  // In case of double-escaped newlines
  if (clean.includes("\\n")) {
    clean = clean.replace(/\\n/g, "\n");
  }

  // Ensure standard trailing newline for OpenSSL decoder
  if (!clean.endsWith("\n")) {
    clean += "\n";
  }

  return clean;
}

// Helper to extract clean Google Drive file ID from raw id or sharing URL
export function cleanDriveFileId(rawId: string): string {
  if (!rawId) return "";
  const clean = rawId.trim();
  const match1 = clean.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (match1) return match1[1];
  const match2 = clean.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (match2) return match2[1];
  const match3 = clean.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (match3) return match3[1];
  return clean;
}

// Helper to safely obtain Google Service Account credentials from env, service-account.json, or data-store.json
function getServiceAccountCredentials(): { clientEmail: string; privateKey: string; projectId?: string; source?: string } | null {
  // 1. Check direct environment variables
  if (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) {
    const pk = sanitizePrivateKey(process.env.GOOGLE_PRIVATE_KEY);
    if (pk) {
      return {
        clientEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL.trim(),
        privateKey: pk,
        projectId: process.env.GOOGLE_PROJECT_ID || process.env.GCP_PROJECT_ID || "Google Cloud",
        source: "env_direct"
      };
    }
  }

  // 2. Check GOOGLE_CREDENTIALS environment variable (JSON string)
  if (process.env.GOOGLE_CREDENTIALS) {
    try {
      let rawJson = process.env.GOOGLE_CREDENTIALS.trim();
      if (rawJson.startsWith("GOOGLE_CREDENTIALS=")) {
        rawJson = rawJson.slice("GOOGLE_CREDENTIALS=".length).trim();
      }
      while (
        (rawJson.startsWith('"') && rawJson.endsWith('"')) ||
        (rawJson.startsWith("'") && rawJson.endsWith("'"))
      ) {
        rawJson = rawJson.slice(1, -1).trim();
      }
      const creds = JSON.parse(rawJson);
      if (creds.client_email && creds.private_key) {
        const pk = sanitizePrivateKey(creds.private_key);
        if (pk) {
          return {
            clientEmail: creds.client_email.trim(),
            privateKey: pk,
            projectId: creds.project_id || "Google Cloud",
            source: "env_json"
          };
        }
      }
    } catch (e) {
      // Ignored non-JSON GOOGLE_CREDENTIALS
    }
  }

  // 3. Check local service-account.json file in root
  const saFilePath = path.join(process.cwd(), "service-account.json");
  if (fs.existsSync(saFilePath)) {
    try {
      const content = fs.readFileSync(saFilePath, "utf8");
      const creds = JSON.parse(content);
      if (creds.client_email && creds.private_key) {
        const pk = sanitizePrivateKey(creds.private_key);
        if (pk) {
          return {
            clientEmail: creds.client_email.trim(),
            privateKey: pk,
            projectId: creds.project_id || "Google Cloud",
            source: "file"
          };
        }
      }
    } catch (e) {
      console.warn("Failed to read service-account.json file:", e);
    }
  }

  // 4. Check data-store.json (persisted in dataStore)
  try {
    const dataStorePath = path.join(process.cwd(), "data-store.json");
    if (fs.existsSync(dataStorePath)) {
      const ds = JSON.parse(fs.readFileSync(dataStorePath, "utf8"));
      if (ds.serviceAccount && ds.serviceAccount.client_email && ds.serviceAccount.private_key) {
        const pk = sanitizePrivateKey(ds.serviceAccount.private_key);
        if (pk) {
          return {
            clientEmail: ds.serviceAccount.client_email.trim(),
            privateKey: pk,
            projectId: ds.serviceAccount.project_id || "Google Cloud",
            source: "data_store"
          };
        }
      }
    }
  } catch (e) {}

  return null;
}

async function authorizeServiceAccountJwt(opts: {
  email: string;
  key: string;
  scopes: string[];
}): Promise<{ access_token: string; expiry_date: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + 3600;
  const headerB64 = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const claimB64 = Buffer.from(
    JSON.stringify({
      iss: opts.email,
      scope: opts.scopes.join(" "),
      aud: "https://oauth2.googleapis.com/token",
      exp: expSec,
      iat: nowSec,
    })
  ).toString("base64url");
  const signingInput = `${headerB64}.${claimB64}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signatureB64 = signer.sign(opts.key, "base64url");
  const assertion = `${signingInput}.${signatureB64}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  const tokenData: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData?.access_token) {
    throw new Error(
      tokenData?.error_description || tokenData?.error || `HTTP ${tokenRes.status} saat otorisasi JWT Google`
    );
  }
  return {
    access_token: tokenData.access_token,
    expiry_date: Date.now() + (Number(tokenData.expires_in) || 3600) * 1000,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// GOOGLE SERVICE ACCOUNT & DRIVE ENDPOINTS
// ═════════════════════════════════════════════════════════════════════════════

// 1. Check Service Account status
app.get("/api/service-account/status", (req, res) => {
  try {
    const creds = getServiceAccountCredentials();
    if (creds && creds.clientEmail) {
      return res.json({
        configured: true,
        clientEmail: creds.clientEmail,
        projectId: creds.projectId || "Google Cloud",
        source: creds.source || "system",
        hasPrivateKey: !!creds.privateKey
      });
    }
    return res.json({
      configured: false,
      clientEmail: null,
      projectId: null,
      source: null
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal memeriksa status Service Account", details: err.message });
  }
});

// 2. Save / Plant Service Account (JSON Key or raw fields)
app.post("/api/service-account/save", async (req, res) => {
  try {
    let { jsonKey, clientEmail, privateKey, projectId } = req.body;

    // If jsonKey string or object is provided, parse it
    if (jsonKey) {
      let parsed = typeof jsonKey === "string" ? JSON.parse(jsonKey.trim()) : jsonKey;
      clientEmail = parsed.client_email || clientEmail;
      privateKey = parsed.private_key || privateKey;
      projectId = parsed.project_id || projectId;
    }

    if (!clientEmail || !privateKey) {
      return res.status(400).json({ 
        error: "Kunci Service Account tidak lengkap. Pastikan JSON memiliki 'client_email' dan 'private_key'." 
      });
    }

    let cleanPrivateKey = sanitizePrivateKey(privateKey);
    if (!cleanPrivateKey) {
      return res.status(400).json({ error: "Private key tidak valid atau kosong." });
    }

    // Verify validity by requesting a real JWT authorization test
    const tokens = await authorizeServiceAccountJwt({
      email: clientEmail.trim(),
      key: cleanPrivateKey,
      scopes: ["https://www.googleapis.com/auth/drive"]
    });
    if (!tokens.access_token) {
      throw new Error("Gagal mengotorisasi Service Account dengan Google API.");
    }

    // Write to service-account.json
    const saData = {
      type: "service_account",
      project_id: projectId || "Google Cloud",
      client_email: clientEmail.trim(),
      private_key: cleanPrivateKey
    };

    const saFilePath = path.join(process.cwd(), "service-account.json");
    fs.writeFileSync(saFilePath, JSON.stringify(saData, null, 2), "utf8");

    // Also persist in data-store.json as resilient backup
    try {
      const dataStorePath = path.join(process.cwd(), "data-store.json");
      let ds: any = {};
      if (fs.existsSync(dataStorePath)) {
        ds = JSON.parse(fs.readFileSync(dataStorePath, "utf8"));
      }
      ds.serviceAccount = saData;
      fs.writeFileSync(dataStorePath, JSON.stringify(ds, null, 2), "utf8");
    } catch (dsErr) {
      console.warn("Failed to write serviceAccount to data-store.json:", dsErr);
    }

    console.log(`✅ Google Service Account berhasil ditanamkan: ${clientEmail}`);
    return res.json({
      success: true,
      message: "Google Service Account berhasil ditanamkan dan diuji secara langsung!",
      clientEmail: clientEmail.trim(),
      projectId: projectId || "Google Cloud",
      accessToken: tokens.access_token
    });
  } catch (error: any) {
    console.error("Error saving service account:", error);
    return res.status(400).json({ 
      error: "Kredensial Service Account tidak valid atau gagal diautentikasi dengan Google.", 
      details: error.message 
    });
  }
});

// In-memory flags to prevent repeated error logs when Google Drive API is disabled in GCP Console
let isServiceAccountDriveApiDisabled = false;
let hasLoggedDriveApiDisabledNotice = false;

// 3. Test Service Account connection against Google Drive API
app.post("/api/service-account/test", async (req, res) => {
  try {
    const creds = getServiceAccountCredentials();
    if (!creds || !creds.clientEmail || !creds.privateKey) {
      return res.status(400).json({ error: "Service Account belum dikonfigurasi di server." });
    }

    const tokens = await authorizeServiceAccountJwt({
      email: creds.clientEmail,
      key: creds.privateKey,
      scopes: ["https://www.googleapis.com/auth/drive"]
    });
    if (!tokens.access_token) {
      throw new Error("Gagal mengotorisasi token JWT.");
    }

    // Call Google Drive API About to check storage/status
    let isApiDisabled = false;
    let activationUrl: string | null = null;
    let aboutData: any = null;

    try {
      const aboutHttpRes = await fetch("https://www.googleapis.com/drive/v3/about?fields=user%2CstorageQuota", {
        headers: { Authorization: `Bearer ${tokens.access_token}` }
      });
      if (aboutHttpRes.ok) {
        aboutData = await aboutHttpRes.json();
      } else {
        const errPayload: any = await aboutHttpRes.json().catch(() => ({}));
        const errMsg = String(errPayload?.error?.message || "");
        const errStr = JSON.stringify(errPayload || "");
        if (errMsg.includes("has not been used in project") || errMsg.includes("it is disabled") || errStr.includes("SERVICE_DISABLED") || errStr.includes("accessNotConfigured")) {
          isApiDisabled = true;
          isServiceAccountDriveApiDisabled = true;
          const match = errMsg.match(/https:\/\/console\.developers\.google\.com[^\s]+/);
          if (match) activationUrl = match[0];
        }
      }
    } catch {
      aboutData = null;
    }

    if (isApiDisabled) {
      return res.json({
        success: false,
        apiDisabled: true,
        message: "Kredensial Service Account valid, namun Google Drive API belum diaktifkan di Google Cloud Console untuk project ini. Aktifkan API di GCP Console agar Service Account dapat mengakses Google Drive.",
        activationUrl: activationUrl || `https://console.developers.google.com/apis/api/drive.googleapis.com/overview?project=${creds.projectId}`,
        clientEmail: creds.clientEmail,
        projectId: creds.projectId
      });
    }

    isServiceAccountDriveApiDisabled = false;
    return res.json({
      success: true,
      message: "Koneksi Google Drive Service Account 100% Aktif & Berfungsi Normal!",
      clientEmail: creds.clientEmail,
      projectId: creds.projectId,
      storageQuota: aboutData?.storageQuota || null,
      user: aboutData?.user || null
    });
  } catch (error: any) {
    console.error("Service Account test error:", error);
    return res.status(500).json({ 
      error: "Uji coba koneksi Google Drive gagal.", 
      details: error.message 
    });
  }
});

// 4. Remove / Delete Service Account
app.delete("/api/service-account/remove", (req, res) => {
  try {
    const saFilePath = path.join(process.cwd(), "service-account.json");
    if (fs.existsSync(saFilePath)) {
      fs.unlinkSync(saFilePath);
    }

    try {
      const dataStorePath = path.join(process.cwd(), "data-store.json");
      if (fs.existsSync(dataStorePath)) {
        const ds = JSON.parse(fs.readFileSync(dataStorePath, "utf8"));
        delete ds.serviceAccount;
        fs.writeFileSync(dataStorePath, JSON.stringify(ds, null, 2), "utf8");
      }
    } catch (e) {}

    return res.json({ success: true, message: "Google Service Account berhasil dihapus dari server." });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal menghapus Service Account", details: err.message });
  }
});

// 5. Get fresh Drive token on demand (never expires for the application)
app.get("/api/drive-token", async (req, res) => {
  try {
    const creds = getServiceAccountCredentials();
    if (!creds || !creds.clientEmail || !creds.privateKey) {
      return res.status(404).json({ error: "Kredensial Service Account belum ditanamkan di server." });
    }

    const tokens = await authorizeServiceAccountJwt({
      email: creds.clientEmail,
      key: creds.privateKey,
      scopes: ["https://www.googleapis.com/auth/drive"]
    });
    if (tokens.access_token) {
      return res.json({ 
        success: true, 
        accessToken: tokens.access_token,
        clientEmail: creds.clientEmail,
        projectId: creds.projectId,
        expiresAt: tokens.expiry_date,
        type: "service_account"
      });
    } else {
      throw new Error("Gagal mendapatkan akses token dari Google");
    }
  } catch (error: any) {
    return res.status(500).json({ error: "Gagal membuat akses token Drive", details: error.message });
  }
});

// SSRF-safe image proxy for external company logos/kop surat (ImgBB, etc.) so PDF generators avoid browser CORS errors
app.get("/api/image-proxy", async (req, res) => {
  try {
    const rawUrl = String(req.query.url || "").trim();
    if (!rawUrl) {
      return res.status(400).json({ error: "Missing url parameter" });
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return res.status(400).json({ error: "Unsupported URL protocol" });
    }

    const hostname = parsed.hostname.toLowerCase();
    const isPrivateOrLocal =
      hostname === "localhost" ||
      hostname === "0.0.0.0" ||
      hostname === "::1" ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      /^127\./.test(hostname) ||
      /^10\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^169\.254\./.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname) ||
      /^fc00:/i.test(hostname) ||
      /^fe80:/i.test(hostname);

    if (isPrivateOrLocal) {
      return res.status(403).json({ error: "Blocked internal or private host" });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "image/*,*/*;q=0.8",
        },
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `Upstream returned ${upstream.status}` });
      }
      const contentType = upstream.headers.get("content-type") || "image/png";
      if (!contentType.toLowerCase().startsWith("image/") && !contentType.toLowerCase().includes("octet-stream")) {
        return res.status(415).json({ error: "Upstream did not return an image" });
      }
      const ab = await upstream.arrayBuffer();
      if (!ab || ab.byteLength === 0) {
        return res.status(404).json({ error: "Empty image response" });
      }
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=3600");
      return res.send(Buffer.from(ab));
    } finally {
      clearTimeout(timer);
    }
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || "Image proxy fetch failed" });
  }
});

app.get("/api/drive-proxy", async (req, res) => {
  const rawId = req.query.id as string;
  if (!rawId) return res.status(400).json({ error: "Missing id parameter." });
  const fileId = cleanDriveFileId(rawId);

  // 1. Check if token(s) are provided via Authorization header or query param (supports multi-account tokens)
  const authHeader = req.headers.authorization;
  const queryToken = req.query.token as string;
  const queryTokens = req.query.tokens as string;
  
  const tokenList: string[] = [];
  if (authHeader && authHeader.startsWith("Bearer ")) {
    authHeader.substring(7).split(',').forEach(t => {
      const clean = t.trim();
      if (clean && !tokenList.includes(clean)) tokenList.push(clean);
    });
  }
  if (queryToken) {
    queryToken.split(',').forEach(t => {
      const clean = t.trim();
      if (clean && !tokenList.includes(clean)) tokenList.push(clean);
    });
  }
  if (queryTokens) {
    queryTokens.split(',').forEach(t => {
      const clean = t.trim();
      if (clean && !tokenList.includes(clean)) tokenList.push(clean);
    });
  }

  for (const userToken of tokenList) {
    try {
      const driveRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
        headers: {
          Authorization: `Bearer ${userToken}`,
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        }
      });
      if (driveRes.ok) {
        const contentType = driveRes.headers.get("content-type") || "application/pdf";
        const arrayBuffer = await driveRes.arrayBuffer();
        if (arrayBuffer.byteLength > 0) {
          res.setHeader("Content-Type", contentType);
          res.setHeader("Cache-Control", "public, max-age=86400");
          return res.send(Buffer.from(arrayBuffer));
        }
      }
    } catch (errUserToken: any) {
      // Proceed to next token
    }
  }

  // 2. Check if Service Account credentials exist and Drive API is enabled in GCP
  if (!isServiceAccountDriveApiDisabled) {
    try {
      const creds = getServiceAccountCredentials();
      if (creds && creds.clientEmail && creds.privateKey) {
        const saTokens = await authorizeServiceAccountJwt({
          email: creds.clientEmail,
          key: creds.privateKey,
          scopes: [
            "https://www.googleapis.com/auth/drive.readonly",
            "https://www.googleapis.com/auth/drive"
          ]
        });
        try {
          const mediaRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true&acknowledgeAbuse=true`,
            { headers: { Authorization: `Bearer ${saTokens.access_token}` } }
          );
          if (mediaRes.ok) {
            const metaRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=mimeType%2Cname&supportsAllDrives=true`,
              { headers: { Authorization: `Bearer ${saTokens.access_token}` } }
            ).catch(() => null);
            const metaJson: any = metaRes && metaRes.ok ? await metaRes.json().catch(() => null) : null;
            const ab = await mediaRes.arrayBuffer();
            const mimeType = metaJson?.mimeType || mediaRes.headers.get("content-type") || "application/pdf";
            res.setHeader("Content-Type", mimeType);
            res.setHeader("Cache-Control", "public, max-age=86400");
            return res.send(Buffer.from(ab));
          } else {
            const errBody = await mediaRes.text().catch(() => "");
            const isGcpDisabled = errBody.includes("has not been used in project") ||
                                  errBody.includes("it is disabled") ||
                                  errBody.includes("SERVICE_DISABLED") ||
                                  errBody.includes("accessNotConfigured");
            if (isGcpDisabled) {
              isServiceAccountDriveApiDisabled = true;
              if (!hasLoggedDriveApiDisabledNotice) {
                hasLoggedDriveApiDisabledNotice = true;
                console.info("[Google Drive] Info: Google Drive API belum diaktifkan di GCP Console untuk Service Account. Menggunakan jalur unduhan publik & token pengguna secara otomatis.");
              }
            }
          }
        } catch {
          // Do not log warning on 403/404 to avoid false error alarms, cleanly fall back to public URLs
        }
      }
    } catch (saErr: any) {
      // Proceed to public URLs
    }
  }

  // 3. Fallback to resilient public Google Drive URLs
  const candidateUrls = [
    `https://drive.usercontent.google.com/download?id=${fileId}&export=download&authuser=0&confirm=t`,
    `https://lh3.googleusercontent.com/d/${fileId}`,
    `https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`,
    `https://docs.google.com/uc?export=download&id=${fileId}&confirm=t`
  ];

  for (const candidateUrl of candidateUrls) {
    try {
      const response = await fetch(candidateUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8"
        }
      });
      if (response.ok) {
        const contentType = response.headers.get("content-type") || "application/octet-stream";
        // Check if returned content is an HTML error page rather than actual file content
        if (contentType.includes("text/html")) {
          continue;
        }
        const arrayBuffer = await response.arrayBuffer();
        if (arrayBuffer.byteLength > 0) {
          const sliceStr = Buffer.from(arrayBuffer.slice(0, 50)).toString("utf8").toLowerCase();
          if (sliceStr.includes("<!doctype") || sliceStr.includes("<html")) {
            continue;
          }
          res.setHeader("Content-Type", contentType);
          res.setHeader("Cache-Control", "public, max-age=86400");
          return res.send(Buffer.from(arrayBuffer));
        }
      }
    } catch (urlErr) {
      // Try next candidate URL
    }
  }

  return res.status(404).json({ 
    error: "Dokumen Google Drive tidak dapat diunduh langsung tanpa izin akses. Silakan pastikan file dibagikan ke publik atau hubungkan akun Google Drive.", 
    fileId 
  });
});

const DATA_FILE = process.env.VERCEL 
  ? path.join("/tmp", "data-store.json") 
  : path.join(process.cwd(), "data-store.json");

const PRIVATE_EMPLOYEE_PROFILES_FILE = process.env.VERCEL
  ? path.join("/tmp", "private-employee-profiles.json")
  : path.join(process.cwd(), "private-employee-profiles.json");

// Ensure data-store.json is initialized in /tmp when running on Vercel
if (process.env.VERCEL && !fs.existsSync(DATA_FILE)) {
  const origDataPath = path.join(process.cwd(), "data-store.json");
  if (fs.existsSync(origDataPath)) {
    try {
      fs.copyFileSync(origDataPath, DATA_FILE);
    } catch (e) {}
  }
}

// Helper to get date string in Jakarta timezone
function getJakartaDateStr(): string {
  const d = new Date();
  const formatter = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(d);
  const day = parts.find(p => p.type === "day")?.value || "01";
  const month = parts.find(p => p.type === "month")?.value || "01";
  const year = parts.find(p => p.type === "year")?.value || "2026";
  return `${year}-${month}-${day}`;
}

// Helper to get current time details in Jakarta timezone
function getJakartaTimeDetails() {
  const d = new Date();
  const formatterEn = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    weekday: "short", // "Mon", "Tue", etc.
    hour: "numeric",
    hour12: false
  });
  
  const partsEn = formatterEn.formatToParts(d);
  const weekdayShort = partsEn.find(p => p.type === "weekday")?.value || ""; 
  const hourVal = parseInt(partsEn.find(p => p.type === "hour")?.value || "0", 10);
  
  const isWorkingDay = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekdayShort);
  
  return {
    isWorkingDay,
    hour: hourVal,
    weekdayShort
  };
}

// Helper to get current week's Monday date string from YYYY-MM-DD
function getMondayDateStr(dateStr: string): string {
  const parts = dateStr.split("-").map(Number);
  // Create Date in UTC to avoid timezone shifts
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  const day = d.getUTCDay(); // 0 is Sunday, 1 is Monday, etc.
  const diffToMonday = d.getUTCDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(Date.UTC(parts[0], parts[1] - 1, diffToMonday, 12, 0, 0));
  
  const year = monday.getUTCFullYear();
  const month = String(monday.getUTCMonth() + 1).padStart(2, "0");
  const dayStr = String(monday.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${dayStr}`;
}

// Helper to generate deterministic daily pin using Asia/Jakarta date
function getAutomaticDailyPin(): string {
  const dateStr = getJakartaDateStr();
  
  let hash = 0;
  for (let i = 0; i < dateStr.length; i++) {
    hash = dateStr.charCodeAt(i) + ((hash << 5) - hash);
  }
  const pin = Math.abs(hash % 9000) + 1000; // 4-digit PIN between 1000 and 9999
  return String(pin);
}

const defaultWorkers = [
  { id: "W01", name: "Bpk Faisal Zainuddin", phoneNumber: "081342993880", role: "Staff Operasional Lapangan", division: "Operasional Lapangan", workerCategory: "ho", isActive: true },
  { id: "W02", name: "Ibu Sri Ekowati", phoneNumber: "085121315059", role: "Manager Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W03", name: "Deasy Annisa Syahdane", phoneNumber: "08997419199", role: "Sekertaris Admin Direktur", division: "Operasional Direktur", workerCategory: "ho", isActive: true },
  { id: "W04", name: "Andi Dhiya Salsabila", phoneNumber: "085121311713", role: "Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W05", name: "Addrian Firmansyah Zain", phoneNumber: "085711655612", role: "Staff Operasional HO", division: "Operasional HO", workerCategory: "ho", isActive: true },
  { id: "W06", name: "Nur Wahyudi", phoneNumber: "+62 881-0240-40191", role: "Staff Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W08", name: "Andi Respati Syarif", phoneNumber: "+62 857-5125-0015", role: "Staff Operasional HO", division: "Operasional IPN", workerCategory: "ho", isActive: true },
  { id: "W09", name: "Junaedi", phoneNumber: "+62 895-3914-41239", role: "Office Boy HO", division: "Cleaning Head Office", workerCategory: "ho", isActive: true },
  { id: "W10", name: "Andi Moh. Taqdir Al-Hasby", role: "Karyawan", division: "Operasional Lapangan", workerCategory: "ho", isActive: true }
];

const defaultProjects = [
  {
    id: "PRJ-2026-001",
    code: "PRJ-2026-001",
    name: "Pembangunan Jetty & Conveyor Dermaga Morowali",
    clientName: "PT Bintang Delapan Mineral",
    location: "Kawasan Industri Morowali, Sulawesi Tengah",
    contractNumber: "042/SPK-NMSA/BDM/V/2026",
    contractValue: 5250000000,
    startDate: "2026-05-01",
    targetEndDate: "2026-11-30",
    projectManager: "Harijon",
    status: "Berjalan",
    progressPercent: 45,
    description: "Konstruksi sipil pemancangan pipa baja laut, perakitan trestle, dan conveyor belt ore dermaga.",
    createdAt: "2026-05-01T08:00:00.000Z",
    updatedAt: "2026-09-10T14:30:00.000Z"
  },
  {
    id: "PRJ-2026-002",
    code: "PRJ-2026-002",
    name: "Pekerjaan Land Clearing & Hauling Road Site Pomalaa",
    clientName: "PT Aneka Tambang Tbk (Antam)",
    location: "Site Pomalaa, Kolaka, Sulawesi Tenggara",
    contractNumber: "SPK-119/NMSA-ANTAM/VII/2026",
    contractValue: 3100000000,
    startDate: "2026-07-15",
    targetEndDate: "2026-12-20",
    projectManager: "Suryo Pranoto",
    status: "Berjalan",
    progressPercent: 65,
    description: "Pembersihan lahan pit penambangan nikel, stripping overburden, dan perkerasan jalan hauling 12 KM.",
    createdAt: "2026-07-15T09:00:00.000Z",
    updatedAt: "2026-09-12T10:15:00.000Z"
  },
  {
    id: "PRJ-2026-003",
    code: "PRJ-2026-003",
    name: "Pengadaan & Fabrikasi Storage Hopper Tambang Kolaka",
    clientName: "PT Ceria Nugraha Indotama",
    location: "Kolaka, Sulawesi Tenggara",
    contractNumber: "PO-CNI-2026-088",
    contractValue: 1450000000,
    startDate: "2026-08-20",
    targetEndDate: "2027-01-31",
    projectManager: "Harijon",
    status: "Perencanaan",
    progressPercent: 15,
    description: "Fabrikasi baja struktur plat hardox anti aus, vibrator hopper ore crusher.",
    createdAt: "2026-08-20T08:00:00.000Z",
    updatedAt: "2026-09-05T11:00:00.000Z"
  }
];

const defaultProjectRab = [
  {
    id: "rab-001-01",
    projectId: "PRJ-2026-001",
    category: "Material & Bahan",
    accurateAccountCode: "5-1100",
    accurateAccountName: "Beban Material Proyek",
    itemCode: "MAT-01",
    name: "Tiang Pancang Pipa Baja Dia. 600mm x 12mm",
    volume: 120,
    unit: "titik",
    unitPrice: 12500000,
    totalBudget: 1500000000,
    actualSpent: 1250000000,
    notes: "Pengadaan dari pabrikan Cilegon",
    createdAt: "2026-05-02T08:00:00.000Z"
  },
  {
    id: "rab-001-02",
    projectId: "PRJ-2026-001",
    category: "Material & Bahan",
    accurateAccountCode: "5-1100",
    accurateAccountName: "Beban Material Proyek",
    itemCode: "MAT-02",
    name: "Beton Ready Mix K-350 Tahan Salinitas Laut",
    volume: 450,
    unit: "m3",
    unitPrice: 1350000,
    totalBudget: 607500000,
    actualSpent: 270000000,
    notes: "Pengecoran pile cap & slab dermaga",
    createdAt: "2026-05-02T08:00:00.000Z"
  },
  {
    id: "rab-001-03",
    projectId: "PRJ-2026-001",
    category: "Upah & Tenaga Kerja",
    accurateAccountCode: "5-1200",
    accurateAccountName: "Beban Upah Langsung Proyek",
    itemCode: "LAB-01",
    name: "Upah Mandor & Tim Pemancangan Dermaga (25 org)",
    volume: 180,
    unit: "hari",
    unitPrice: 3500000,
    totalBudget: 630000000,
    actualSpent: 315000000,
    notes: "Sistem absensi & uang makan harian",
    createdAt: "2026-05-02T08:00:00.000Z"
  },
  {
    id: "rab-001-04",
    projectId: "PRJ-2026-001",
    category: "Sewa Alat & Mesin",
    accurateAccountCode: "5-1300",
    accurateAccountName: "Beban Sewa Alat Berat",
    itemCode: "EQP-01",
    name: "Sewa Ponton Crane Hammer Pemancang 150 Ton",
    volume: 4,
    unit: "bulan",
    unitPrice: 175000000,
    totalBudget: 700000000,
    actualSpent: 525000000,
    notes: "Termasuk kru operator ponton",
    createdAt: "2026-05-02T08:00:00.000Z"
  },
  {
    id: "rab-001-05",
    projectId: "PRJ-2026-001",
    category: "Transportasi & Logistik",
    accurateAccountCode: "5-1500",
    accurateAccountName: "Beban Logistik & Angkutan",
    itemCode: "TRN-01",
    name: "Mobilisasi & Demobilisasi Tongkang Material Laut",
    volume: 3,
    unit: "rit",
    unitPrice: 85000000,
    totalBudget: 255000000,
    actualSpent: 170000000,
    notes: "Rute Surabaya - Morowali",
    createdAt: "2026-05-02T08:00:00.000Z"
  },
  {
    id: "rab-001-06",
    projectId: "PRJ-2026-001",
    category: "Overhead & Perizinan",
    accurateAccountCode: "5-1700",
    accurateAccountName: "Beban Overhead & Izin Proyek",
    itemCode: "OVH-01",
    name: "Izin Syahbandar, K3 & Pengujian Tarik Tiang (PDA Test)",
    volume: 1,
    unit: "ls",
    unitPrice: 150000000,
    totalBudget: 150000000,
    actualSpent: 110000000,
    notes: "Legalitas kelautan dan lab sertifikasi",
    createdAt: "2026-05-02T08:00:00.000Z"
  },
  {
    id: "rab-002-01",
    projectId: "PRJ-2026-002",
    category: "Sewa Alat & Mesin",
    accurateAccountCode: "5-1300",
    accurateAccountName: "Beban Sewa Alat Berat",
    itemCode: "EQP-02",
    name: "Sewa Excavator Komatsu PC300 & Dozer D85 (4 unit)",
    volume: 5,
    unit: "bulan",
    unitPrice: 195000000,
    totalBudget: 975000000,
    actualSpent: 585000000,
    notes: "Operasional perataan dan penggalian",
    createdAt: "2026-07-16T08:00:00.000Z"
  },
  {
    id: "rab-002-02",
    projectId: "PRJ-2026-002",
    category: "Material & Bahan",
    accurateAccountCode: "5-1100",
    accurateAccountName: "Beban Material Proyek",
    itemCode: "MAT-03",
    name: "Batu Split & Base Course Jalan Hauling (Agregat A/B)",
    volume: 2400,
    unit: "m3",
    unitPrice: 225000,
    totalBudget: 540000000,
    actualSpent: 420000000,
    notes: "Pengerasan lapisan jalan truk 40 ton",
    createdAt: "2026-07-16T08:00:00.000Z"
  },
  {
    id: "rab-002-03",
    projectId: "PRJ-2026-002",
    category: "Biaya Operasional Lapangan",
    accurateAccountCode: "5-1600",
    accurateAccountName: "Beban Operasional Lapangan",
    itemCode: "OPS-01",
    name: "BBM Solar Industri (HSD) Alat Berat & Truk",
    volume: 45000,
    unit: "liter",
    unitPrice: 15500,
    totalBudget: 697500000,
    actualSpent: 465000000,
    notes: "Pengisian tangki site Pomalaa",
    createdAt: "2026-07-16T08:00:00.000Z"
  }
];

const defaultProjectExpenses = [
  {
    id: "exp-001",
    projectId: "PRJ-2026-001",
    rabItemId: "rab-001-01",
    voucherNumber: "VOUCHER-HO/2026/05/012",
    date: "2026-05-18",
    category: "Material & Bahan",
    description: "Pembayaran Uang Muka Tiang Pancang Baja PT Krakatau Steel",
    recipient: "PT Krakatau Steel Tbk",
    amount: 500000000,
    paymentMethod: "Bank Transfer Mandiri",
    invoiceNumber: "INV-KS-0992",
    recordedBy: "Sri Ekowati",
    createdAt: "2026-05-18T10:00:00.000Z"
  },
  {
    id: "exp-002",
    projectId: "PRJ-2026-001",
    rabItemId: "rab-001-04",
    voucherNumber: "VOUCHER-HO/2026/06/005",
    date: "2026-06-05",
    category: "Sewa Alat & Mesin",
    description: "Sewa Ponton Crane Hammer Bulan ke-1 Site Morowali",
    recipient: "PT Pelayaran Bahtera Samudra",
    amount: 175000000,
    paymentMethod: "Bank Transfer Mandiri",
    invoiceNumber: "INV-PBS-441",
    recordedBy: "Sri Ekowati",
    createdAt: "2026-06-05T14:20:00.000Z"
  },
  {
    id: "exp-003",
    projectId: "PRJ-2026-002",
    rabItemId: "rab-002-03",
    voucherNumber: "VOUCHER-HO/2026/07/028",
    date: "2026-07-28",
    category: "Biaya Operasional Lapangan",
    description: "Pembelian Solar Industri HSD 15.000 Liter Pomalaa",
    recipient: "PT Pertamina Patra Niaga",
    amount: 232500000,
    paymentMethod: "Bank Transfer BCA",
    invoiceNumber: "INV-PPN-9821",
    recordedBy: "Sri Ekowati",
    createdAt: "2026-07-28T09:15:00.000Z"
  }
];

// Helper to read state safely
function readState() {
  const autoPin = getAutomaticDailyPin();
  const todayDate = getJakartaDateStr();
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      
      let stateChanged = false;
      if (!parsed.attendancePin || parsed.lastPinDate !== todayDate) {
        parsed.attendancePin = autoPin;
        parsed.lastPinDate = todayDate;
        stateChanged = true;
      }
      if (!parsed.workers || parsed.workers.length === 0) {
        parsed.workers = defaultWorkers;
        stateChanged = true;
      } else if (!parsed.migratedRemoveW07V1) {
        parsed.workers = parsed.workers.filter((w: any) => {
          const isLegacyFaranabila = String(w?.name || "").toLowerCase().includes("faranabila") && String(w?.id || "").trim() === "W07";
          return !isLegacyFaranabila;
        });
        parsed.migratedRemoveW07V1 = true;
        stateChanged = true;
      }
      if (!parsed.migratedUnblockW07ReuseV1) {
        const hasLegacyFaranabila = Array.isArray(parsed.workers) && parsed.workers.some(
          (w: any) => String(w?.id || "").trim() === "W07" && String(w?.name || "").toLowerCase().includes("faranabila")
        );
        if (!hasLegacyFaranabila && Array.isArray(parsed.deletedWorkerIds) && parsed.deletedWorkerIds.includes("W07")) {
          parsed.deletedWorkerIds = parsed.deletedWorkerIds.filter((id: any) => String(id) !== "W07");
        }
        parsed.migratedUnblockW07ReuseV1 = true;
        stateChanged = true;
      }
      if (!parsed.deletedWorkerTimestamps || typeof parsed.deletedWorkerTimestamps !== "object") {
        parsed.deletedWorkerTimestamps = {};
      }
      if (!parsed.attendanceRecords) {
        parsed.attendanceRecords = [];
      }
      if (!parsed.pettyCashReports) {
        parsed.pettyCashReports = [];
      }
      if (!parsed.bankStatements) {
        parsed.bankStatements = [];
      }
      if (!parsed.signatures) {
        parsed.signatures = {};
      }
      if (!parsed.workers) {
        parsed.workers = defaultWorkers;
      }
      if (!parsed.attendanceRecords) {
        parsed.attendanceRecords = [];
      }
      if (!parsed.weeklyReports) {
        parsed.weeklyReports = [];
      }
      if (!parsed.pettyCashReports) {
        parsed.pettyCashReports = [];
      }
      if (!parsed.pettyCashHolders) {
        parsed.pettyCashHolders = ["Suryo Pranoto", "Hasnawi", "Usmar", "Deasy"];
      }
      if (!parsed.attendanceLogs) {
        parsed.attendanceLogs = [];
      }
      if (!parsed.npwpRecords) {
        parsed.npwpRecords = [];
      }

      if (!parsed.sppdRecords) {
        parsed.sppdRecords = [];
      }
      if (!parsed.agendaItems) {
        parsed.agendaItems = [];
      }
      if (!parsed.submissions) {
        parsed.submissions = [];
      }
      if (!parsed.internalMemos) {
        parsed.internalMemos = [];
      }
      if (!parsed.accurateAccounts) {
        parsed.accurateAccounts = [];
      }
      if (!parsed.accurateMappedReports) {
        parsed.accurateMappedReports = [];
      }
      if (!parsed.auditLogs) {
        parsed.auditLogs = [];
      }
      if (!parsed.companySettings) {
        parsed.companySettings = {};
      }
      if (!parsed.projects || parsed.projects.length === 0) {
        parsed.projects = defaultProjects;
        stateChanged = true;
      }
      if (!parsed.projectRab || parsed.projectRab.length === 0) {
        parsed.projectRab = defaultProjectRab;
        stateChanged = true;
      }
      if (!parsed.projectExpenses) {
        parsed.projectExpenses = defaultProjectExpenses;
        stateChanged = true;
      }
      if (parsed.waMethod === undefined) {
        parsed.waMethod = "desktop";
      }
      if (parsed.masterAutoSendEnabled === undefined) {
        parsed.masterAutoSendEnabled = true;
      }
      if (parsed.autoReminderHour === undefined) {
        parsed.autoReminderHour = "09:00";
      }
      if (parsed.autoReminderEnabled === undefined) {
        parsed.autoReminderEnabled = true;
      }
      if (parsed.enableAiAutoReply === undefined) {
        parsed.enableAiAutoReply = true;
      }
      if (!parsed.reminderActiveDays) {
        parsed.reminderActiveDays = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"];
      }
      if (parsed.skipHolidays === undefined) {
        parsed.skipHolidays = true;
      }
      if (parsed.skipWeekends === undefined) {
        parsed.skipWeekends = true;
      }
      if (parsed.requireFridaySignature === undefined) {
        parsed.requireFridaySignature = true;
      }
      if (parsed.allowLocationCheckin === undefined) {
        parsed.allowLocationCheckin = true;
      }
      if (!parsed.autoReplyScope) {
        parsed.autoReplyScope = "all";
      }
      if (!parsed.reminderTone) {
        parsed.reminderTone = "standard";
      }
      if (!parsed.fridayVerifications) {
        parsed.fridayVerifications = {};
      }
      if (parsed.lastCronPing === undefined) {
        parsed.lastCronPing = "";
      }
      if (parsed.lastCronStatus === undefined) {
        parsed.lastCronStatus = "";
      }
      if (parsed.lastCronSentDate === undefined) {
        parsed.lastCronSentDate = "";
      }
      if (!parsed.adminUsername) {
        parsed.adminUsername = "admin";
      }
      if (!parsed.adminPassword) {
        parsed.adminPassword = "admin123";
      }
      if (!parsed.adminToken) {
        parsed.adminToken = crypto.randomUUID();
      }
      
      if (stateChanged) {
        try {
          fs.writeFileSync(DATA_FILE, JSON.stringify(parsed, null, 2), "utf-8");
        } catch (err) {
          console.error("Gagal memperbarui PIN otomatis harian:", err);
        }
      }
      
      return parsed;
    }
  } catch (error) {
    console.error("Error reading data-store.json:", error);
  }
  
  const defaultState = {
    workers: defaultWorkers,
    attendanceRecords: [],
    weeklyReports: [],
    pettyCashReports: [],
    bankStatements: [],
    attendancePin: autoPin,
    lastPinDate: todayDate,
    signatures: {},
    pettyCashHolders: ["Suryo Pranoto", "Hasnawi", "Usmar", "Deasy"],
    attendanceLogs: [],
    npwpRecords: [],
    sppdRecords: [],
    agendaItems: [],
    monthlyTransactions: [],
    deletedMonthlyIds: [],
    submissions: [],
    deletedSubmissionIds: [],
    internalMemos: [],
    accurateAccounts: [],
    accurateMappedReports: [],
    auditLogs: [],
    companySettings: {},
    deletedWorkerIds: [],
    deletedWorkerTimestamps: {},
    projects: defaultProjects,
    projectRab: defaultProjectRab,
    projectExpenses: defaultProjectExpenses,
    waMethod: "desktop",
    masterAutoSendEnabled: true,
    autoReminderHour: "09:00",
    autoReminderEnabled: true,
    enableAiAutoReply: true,
    reminderActiveDays: ["Senin", "Selasa", "Rabu", "Kamis", "Jumat"],
    skipHolidays: true,
    skipWeekends: true,
    requireFridaySignature: true,
    allowLocationCheckin: true,
    autoReplyScope: "all",
    reminderTone: "standard",
    fridayVerifications: {},
    lastCronPing: "",
    lastCronStatus: "",
    lastCronSentDate: "",
    autoDriveBackupEnabled: true,
    autoDriveBackupHour: "17:00",
    autoDriveBackupFolderId: "",
    autoDriveSkipWeekends: true,
    lastDriveBackupSentDate: "",
    lastDriveBackupPing: "",
    lastDriveBackupStatus: "",
    lastDriveBackupUrl: "",
    lastDriveBackupAt: "",
    adminUsername: "admin",
    adminPassword: "admin123",
    adminToken: crypto.randomUUID()
  };
  
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(defaultState, null, 2), "utf-8");
  } catch (err) {
    console.error("Error creating initial defaultState:", err);
  }
  
  return defaultState;
}

// Helper to write state safely

// =========================================================================
// 🔒 PERMANENT ARCHITECTURAL LOCK: SUBMISSION ID FORMAT (DO NOT REMOVE OR ALTER)
// INVARIANT: Every submission ID MUST strictly follow `sub-${timestamp}`.
// DO NOT use auto-generated random Firestore IDs.
// Documented in /ARCHITECTURE_LOCK_SUBMISSION_ID.md
// =========================================================================
export function enforceSubmissionIdFormat(item: any): any {
  if (!item) return item;
  if (!item.id || String(item.id).trim().length === 0) {
    let ts = Date.now();
    if (item.createdAt) {
      if (typeof item.createdAt.seconds === "number") {
        ts = item.createdAt.seconds * 1000;
      } else {
        const p = Date.parse(item.createdAt);
        if (!isNaN(p)) ts = p;
      }
    } else if (item.tanggal) {
      const p = Date.parse(item.tanggal);
      if (!isNaN(p)) ts = p;
    }
    item.id = `sub-${ts}`;
  } else {
    item.id = String(item.id).trim();
  }
  return item;
}

function writeState(data: any) {
    if (Array.isArray(data.submissions)) { data.submissions.forEach(enforceSubmissionIdFormat); }
  try {
    if (!data.attendancePin) {
      data.attendancePin = getAutomaticDailyPin();
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf-8");
    // Auto-sync ke Firestore dari server hanya jika kredensial Firebase Auth server dikonfigurasi
    if (hasConfiguredServerAuthCredentials() && !checkServerPermissionDenied() && !checkServerQuotaExceeded()) {
      if (data.attendanceRecords && data.attendanceRecords.length > 0) {
        setTimeout(() => {
          syncAttendanceToFirestore(data).catch(() => {});
        }, 500);
      }
      if (data.npwpRecords && data.npwpRecords.length > 0) {
        setTimeout(() => {
          syncNpwpToFirestore(data.npwpRecords).catch(() => {});
        }, 500);
      }
    }
  } catch (error) {
    console.error("Error writing data-store.json:", error);
  }

}

// Helper to validate Admin Token
function validateAdminToken(req: express.Request): boolean {
  // Allow all requests since the frontend is designed as a single open dashboard
  // and does not implement a separate admin login interface.
  return true;
}

// Server API Routes
// Admin Login endpoint
app.post("/api/admin/login", (req, res) => {
  const { username, password } = req.body;
  const state = readState();
  if (username === state.adminUsername && password === state.adminPassword) {
    res.json({ success: true, token: state.adminToken });
  } else {
    res.status(401).json({ success: false, error: "Username atau Password salah!" });
  }
});

// GET Shared State (Workers, attendance records, reports) - Protected/Filtered
app.get("/api/shared-state", (req, res) => {
  const state = readState();
  const hostOrigin = req.protocol + "://" + req.get("host");
  if (hostOrigin && hostOrigin !== state.lastHostOrigin) {
    state.lastHostOrigin = hostOrigin;
    writeState(state);
  }
  const scopeParam = String(req.query.scope || "").toLowerCase().trim();
  const isAdmin = validateAdminToken(req);
  if (isAdmin) {
    const driveAuthInfo = getAttendanceDriveServerAuthInfo(state);
    const saCreds = getServiceAccountCredentials();
    const hasServerDriveAuth = driveAuthInfo.hasOAuthRefresh || Boolean(saCreds?.clientEmail && saCreds?.privateKey);
    const serverDriveAuthMode = driveAuthInfo.hasOAuthRefresh
      ? "oauth_refresh"
      : saCreds?.clientEmail
      ? "service_account"
      : "none";

    if (scopeParam === "attendance") {
      return res.json({
        workers: state.workers || [],
        deletedWorkerIds: state.deletedWorkerIds || [],
        deletedWorkerTimestamps: state.deletedWorkerTimestamps || {},
        attendanceRecords: state.attendanceRecords || [],
        weeklyReports: state.weeklyReports || [],
        pettyCashReports: state.pettyCashReports || [],
        attendancePin: state.attendancePin || "1234",
        signatures: state.signatures || {},
        pettyCashHolders: state.pettyCashHolders || [],
        attendanceLogs: state.attendanceLogs || [],
        waMethod: state.waMethod,
        autoReminderHour: state.autoReminderHour,
        lastCronPing: state.lastCronPing,
        lastCronStatus: state.lastCronStatus,
        lastCronSentDate: state.lastCronSentDate,
        autoDriveBackupEnabled: state.autoDriveBackupEnabled !== false,
        autoDriveBackupHour: state.autoDriveBackupHour || "17:00",
        autoDriveBackupFolderId: state.autoDriveBackupFolderId || "",
        autoDriveSkipWeekends: state.autoDriveSkipWeekends !== false,
        lastDriveBackupSentDate: state.lastDriveBackupSentDate || "",
        lastDriveBackupPing: state.lastDriveBackupPing || "",
        lastDriveBackupStatus: state.lastDriveBackupStatus || "",
        lastDriveBackupUrl: state.lastDriveBackupUrl || "",
        lastDriveBackupAt: state.lastDriveBackupAt || "",
        hasServerDriveAuth,
        serverDriveAuthMode,
        serviceAccountEmail: saCreds?.clientEmail || null,
        connectedDriveEmail: state.googleDriveServerOAuth?.connectedEmail || null,
      });
    }
    const {
      googleDriveServerOAuth: _omitDriveSecret,
      employeePrivateProfiles: _omitPrivateProfiles,
      ...safeState
    } = state;
    res.json({
      ...safeState,
      hasServerDriveAuth,
      serverDriveAuthMode,
      serviceAccountEmail: saCreds?.clientEmail || null,
      connectedDriveEmail: state.googleDriveServerOAuth?.connectedEmail || null,
    });
  } else {
    // Non-admin / worker view. Mask sensitive information to protect privacy.
    const filteredWorkers = (state.workers || []).map((w: any) => ({
      id: w.id,
      name: w.name,
      role: w.role,
      photoUrl: w.photoUrl,
      isActive: w.isActive,
      updatedAt: w.updatedAt
    }));
    
    const filteredAttendance = (state.attendanceRecords || []).map((r: any) => ({
      workerId: r.workerId,
      workerName: r.workerName,
      attendance: r.attendance || {},
      customStatus: r.customStatus || {},
      reasons: r.reasons || {},
      dailyAllowance: r.dailyAllowance || 25000,
      allowanceRate: r.allowanceRate,
      signatures: r.signatures || {},
      notes: r.notes || {}
    }));

    res.json({
      workers: filteredWorkers,
      attendanceRecords: filteredAttendance,
      attendancePin: state.attendancePin, // Workers need this to check-in
      signatures: {},
      pettyCashReports: [],
      weeklyReports: [],
      attendanceLogs: []
    });
  }
});

// POST Shared State (Save data from Admin dashboard)
app.post("/api/shared-state", (req, res) => {
  try {
    if (!validateAdminToken(req)) {
      return res.status(401).json({ success: false, error: "Unauthorized: Admin login required" });
    }

    const { 
      workers, 
      attendanceRecords, 
      weeklyReports, 
      pettyCashReports, 
      attendancePin, 
      signatures, 
      pettyCashHolders, 
      attendanceLogs,
      npwpRecords,
      sppdRecords,
      agendaItems,
      monthlyTransactions,
      deletedMonthlyIds,
      submissions,
      projects,
      projectRab,
      projectExpenses,
      accurateAccounts,
      accurateMappedReports,
      auditLogs,
      companySettings,
      waSecuritySettings,
      waMethod,
      masterAutoSendEnabled,
      autoReminderHour,
      autoReminderEnabled,
      enableAiAutoReply,
      reminderActiveDays,
      skipHolidays,
      skipWeekends,
      requireFridaySignature,
      allowLocationCheckin,
      autoReplyScope,
      reminderTone,
      fridayVerifications,
      lastCronPing,
      lastCronStatus,
      lastCronSentDate,
      autoDriveBackupEnabled,
      autoDriveBackupHour,
      autoDriveBackupFolderId,
      autoDriveSkipWeekends
    } = req.body;
    const currentState = readState();

    // Merge workers list safely: preserve existing server workers not explicitly deleted,
    // while keeping newer updatedAt changes and allowing intentional reuse of old IDs (e.g., W07).
    const incomingDeletedIds: string[] = Array.isArray(req.body.deletedWorkerIds)
      ? req.body.deletedWorkerIds.map(String).filter(Boolean)
      : [];
    const incomingUnblockIds: string[] = Array.isArray(req.body.unblockWorkerIds)
      ? req.body.unblockWorkerIds.map(String).filter(Boolean)
      : [];
    const prevDeletedSet = new Set((currentState.deletedWorkerIds || []).map(String).filter(Boolean));
    const mergedDeletedSet = new Set([...prevDeletedSet, ...incomingDeletedIds]);
    const deletedTs: Record<string, number> = { ...(currentState.deletedWorkerTimestamps || {}) };
    const nowTs = Date.now();
    incomingDeletedIds.forEach((dId) => {
      if (!prevDeletedSet.has(dId)) {
        deletedTs[dId] = nowTs;
      }
    });
    incomingUnblockIds.forEach((uId) => {
      mergedDeletedSet.delete(uId);
      delete deletedTs[uId];
    });

    let mergedWorkers = currentState.workers || [];
    if (workers !== undefined && Array.isArray(workers)) {
      const workerMap = new Map<string, any>();
      // Collect incoming workers first to detect intentional un-deletion/reuse by timestamp
      for (const incomingWorker of workers) {
        if (!incomingWorker || !incomingWorker.id) continue;
        const wId = String(incomingWorker.id).trim();
        const isLegacyFaranabilaW07 =
          wId === "W07" && String(incomingWorker.name || "").toLowerCase().includes("faranabila");
        if (isLegacyFaranabilaW07) continue;
        if (mergedDeletedSet.has(wId) && !incomingDeletedIds.includes(wId)) {
          const incomingTime = Number(incomingWorker.updatedAt || 0);
          const delTime = Number(deletedTs[wId] || 0);
          if ((wId === "W07" && !isLegacyFaranabilaW07) || incomingTime > delTime) {
            mergedDeletedSet.delete(wId);
            delete deletedTs[wId];
          }
        }
      }

      // Put current server workers (except deleted IDs)
      for (const sw of mergedWorkers) {
        if (sw && sw.id && !mergedDeletedSet.has(String(sw.id))) {
          workerMap.set(String(sw.id), sw);
        }
      }
      // Merge incoming workers by updatedAt timestamp
      for (const incomingWorker of workers) {
        if (!incomingWorker || !incomingWorker.id) continue;
        const wId = String(incomingWorker.id).trim();
        if (mergedDeletedSet.has(wId)) {
          continue;
        }
        const serverWorker = workerMap.get(wId);
        if (serverWorker) {
          const serverTime = Number(serverWorker.updatedAt || 0);
          const incomingTime = Number(incomingWorker.updatedAt || 0);
          if (incomingTime >= serverTime) {
            workerMap.set(wId, { ...serverWorker, ...incomingWorker });
          }
        } else {
          workerMap.set(wId, incomingWorker);
        }
      }
      mergedWorkers = Array.from(workerMap.values()).sort((a: any, b: any) =>
        String(a.id || "").localeCompare(String(b.id || ""), undefined, { numeric: true })
      );
    }
    const mergedDeletedWorkerIds = Array.from(mergedDeletedSet);

    // Merge attendance records worker-by-worker authoritatively (honoring deletions/unchecks via dateUpdatedAt & authoritativeDates)
    let mergedAttendance = currentState.attendanceRecords || [];
    const authoritativeDates: string[] = Array.isArray(req.body.authoritativeDates)
      ? req.body.authoritativeDates.map(String)
      : [];
    if (attendanceRecords !== undefined && Array.isArray(attendanceRecords)) {
      if (req.body.replaceAttendance) {
        mergedAttendance = attendanceRecords;
      } else {
        const attMap = new Map();
        for (const r of mergedAttendance) {
          if (r && r.workerId) {
            attMap.set(r.workerId, {
              ...r,
              attendance: { ...(r.attendance || {}) },
              customStatus: { ...(r.customStatus || {}) },
              reasons: { ...(r.reasons || {}) },
              dateUpdatedAt: { ...(r.dateUpdatedAt || {}) }
            });
          }
        }
        for (const r of attendanceRecords) {
          if (r && r.workerId) {
            const existing = attMap.get(r.workerId);
            if (!existing) {
              attMap.set(r.workerId, {
                ...r,
                attendance: { ...(r.attendance || {}) },
                customStatus: { ...(r.customStatus || {}) },
                reasons: { ...(r.reasons || {}) },
                dateUpdatedAt: { ...(r.dateUpdatedAt || {}) }
              });
            } else {
              // Update scalar properties
              existing.workerName = r.workerName || existing.workerName;
              existing.dailyAllowance = r.dailyAllowance || existing.dailyAllowance || 25000;
              existing.allowanceRate = r.allowanceRate || existing.allowanceRate;
              if (r.signatures) {
                existing.signatures = { ...(existing.signatures || {}), ...(r.signatures || {}) };
              }
              if (r.notes) {
                existing.notes = { ...(existing.notes || {}), ...(r.notes || {}) };
              }

              if (!existing.attendance) existing.attendance = {};
              if (!existing.customStatus) existing.customStatus = {};
              if (!existing.reasons) existing.reasons = {};
              if (!existing.dateUpdatedAt) existing.dateUpdatedAt = {};

              // Evaluate all dates mentioned in incoming record OR authoritativeDates so deleted/unchecked keys are processed too!
              const datesToEvaluate = new Set<string>([
                ...Object.keys(r.attendance || {}),
                ...Object.keys(r.customStatus || {}),
                ...Object.keys(r.dateUpdatedAt || {}),
                ...authoritativeDates
              ]);

              datesToEvaluate.forEach((d) => {
                const incomingTs = Number(r.dateUpdatedAt?.[d] || 0);
                const existingTs = Number(existing.dateUpdatedAt?.[d] || 0);
                const isExplicitDate = authoritativeDates.includes(d) || (r.attendance && Object.prototype.hasOwnProperty.call(r.attendance, d)) || incomingTs > 0;
                if (!isExplicitDate) return;

                // Never let an older snapshot overwrite a newer edit on the server
                if (existingTs > 0 && incomingTs < existingTs) {
                  return;
                }

                const isPresent = r.attendance?.[d] === true;
                // Guard: never delete existing server attendance unless incoming explicitly carries a newer timestamp (incomingTs > 0)
                if (!isPresent && incomingTs === 0 && existing.attendance?.[d] === true && !(r.customStatus && r.customStatus[d])) {
                  return;
                }
                if (isPresent) {
                  existing.attendance[d] = true;
                  // When marked Hadir (present), definitively CLEAR any custom status & reason
                  delete existing.customStatus[d];
                  delete existing.reasons[d];
                } else {
                  // Unchecked / Absen: remove true flag cleanly
                  delete existing.attendance[d];
                  if (r.customStatus && r.customStatus[d]) {
                    existing.customStatus[d] = r.customStatus[d];
                  } else {
                    delete existing.customStatus[d];
                  }
                  if (r.reasons && r.reasons[d]) {
                    existing.reasons[d] = r.reasons[d];
                  } else {
                    delete existing.reasons[d];
                  }
                }
                if (incomingTs > 0) {
                  existing.dateUpdatedAt[d] = incomingTs;
                }
              });
            }
          }
        }
        mergedAttendance = Array.from(attMap.values());
      }
    }

    let mergedWeeklyReports = currentState.weeklyReports || [];
    if (weeklyReports !== undefined && Array.isArray(weeklyReports)) {
      if (req.body.replaceWeeklyReports) {
        mergedWeeklyReports = weeklyReports;
      } else {
        const repMap = new Map<string, any>();
        // Group by weekStartDate so a single period never has duplicate entries
        (currentState.weeklyReports || []).forEach((r: any) => {
          if (r) {
            const key = r.weekStartDate ? `${r.weekStartDate}_${r.weekEndDate || ''}` : (r.id || '');
            if (key) repMap.set(key, r);
          }
        });
        weeklyReports.forEach((r: any) => {
          if (r) {
            const key = r.weekStartDate ? `${r.weekStartDate}_${r.weekEndDate || ''}` : (r.id || '');
            if (!key) return;
            const existing = repMap.get(key);
            if (!existing) {
              repMap.set(key, r);
            } else {
              const timeExisting = new Date(existing.submittedAt || 0).getTime();
              const timeCurrent = new Date(r.submittedAt || 0).getTime();
              const [newer, older] = timeCurrent >= timeExisting ? [r, existing] : [existing, r];
              repMap.set(key, {
                ...newer,
                id: newer.id || older.id,
                records: (newer.records && newer.records.length > 0) ? newer.records : older.records,
                sheetsUrl: newer.sheetsUrl || older.sheetsUrl,
                pdfDriveUrl: newer.pdfDriveUrl || older.pdfDriveUrl,
                driveFileId: newer.driveFileId || older.driveFileId,
                driveUrl: newer.driveUrl || older.driveUrl
              });
            }
          }
        });
        // Sort from newest to oldest (Terbaru -> Terlama)
        mergedWeeklyReports = Array.from(repMap.values()).sort((a: any, b: any) => {
          const timeA = new Date(a.weekStartDate || a.submittedAt || 0).getTime();
          const timeB = new Date(b.weekStartDate || b.submittedAt || 0).getTime();
          return timeB - timeA; // Terbaru -> Terlama
        });
      }
    }

    const updatedState = {
      workers: mergedWorkers,
      deletedWorkerIds: mergedDeletedWorkerIds,
      deletedWorkerTimestamps: deletedTs,
      attendanceRecords: mergedAttendance,
      weeklyReports: mergedWeeklyReports,
      pettyCashReports: pettyCashReports !== undefined ? pettyCashReports : currentState.pettyCashReports,
      attendancePin: attendancePin !== undefined ? attendancePin : currentState.attendancePin,
      signatures: signatures !== undefined ? signatures : currentState.signatures,
      pettyCashHolders: pettyCashHolders !== undefined ? pettyCashHolders : currentState.pettyCashHolders,
      attendanceLogs: attendanceLogs !== undefined ? attendanceLogs : currentState.attendanceLogs,
      npwpRecords: npwpRecords !== undefined ? npwpRecords : currentState.npwpRecords,
      sppdRecords: sppdRecords !== undefined ? sppdRecords : currentState.sppdRecords,
      agendaItems: agendaItems !== undefined ? agendaItems : currentState.agendaItems,
      monthlyTransactions: monthlyTransactions !== undefined ? monthlyTransactions : (currentState.monthlyTransactions || []),
      deletedMonthlyIds: deletedMonthlyIds !== undefined ? deletedMonthlyIds : (currentState.deletedMonthlyIds || []),
      submissions: submissions !== undefined ? submissions : currentState.submissions,
      projects: projects !== undefined ? projects : currentState.projects,
      projectRab: projectRab !== undefined ? projectRab : currentState.projectRab,
      projectExpenses: projectExpenses !== undefined ? projectExpenses : currentState.projectExpenses,
      accurateAccounts: accurateAccounts !== undefined ? accurateAccounts : currentState.accurateAccounts,
      accurateMappedReports: accurateMappedReports !== undefined ? accurateMappedReports : currentState.accurateMappedReports,
      auditLogs: auditLogs !== undefined ? auditLogs : currentState.auditLogs,
      companySettings: companySettings !== undefined
        ? {
            ...(currentState.companySettings || {}),
            ...companySettings,
            companySignersByCompany: {
              ...((currentState.companySettings || {}).companySignersByCompany || {}),
              ...(companySettings?.companySignersByCompany || {}),
            },
            companyProfiles: {
              ...((currentState.companySettings || {}).companyProfiles || {}),
              ...(companySettings?.companyProfiles || {}),
            },
          }
        : currentState.companySettings,
      waSecuritySettings: waSecuritySettings !== undefined ? waSecuritySettings : currentState.waSecuritySettings,
      waMethod: waMethod !== undefined ? waMethod : currentState.waMethod,
      masterAutoSendEnabled: masterAutoSendEnabled !== undefined ? masterAutoSendEnabled : currentState.masterAutoSendEnabled,
      autoReminderHour: autoReminderHour !== undefined ? autoReminderHour : currentState.autoReminderHour,
      autoReminderEnabled: autoReminderEnabled !== undefined ? autoReminderEnabled : currentState.autoReminderEnabled,
      enableAiAutoReply: enableAiAutoReply !== undefined ? enableAiAutoReply : currentState.enableAiAutoReply,
      reminderActiveDays: reminderActiveDays !== undefined ? reminderActiveDays : currentState.reminderActiveDays,
      skipHolidays: skipHolidays !== undefined ? skipHolidays : currentState.skipHolidays,
      skipWeekends: skipWeekends !== undefined ? skipWeekends : currentState.skipWeekends,
      requireFridaySignature: requireFridaySignature !== undefined ? requireFridaySignature : currentState.requireFridaySignature,
      allowLocationCheckin: allowLocationCheckin !== undefined ? allowLocationCheckin : currentState.allowLocationCheckin,
      autoReplyScope: autoReplyScope !== undefined ? autoReplyScope : currentState.autoReplyScope,
      reminderTone: reminderTone !== undefined ? reminderTone : currentState.reminderTone,
      fridayVerifications: fridayVerifications !== undefined ? { ...(currentState.fridayVerifications || {}), ...fridayVerifications } : (currentState.fridayVerifications || {}),
      lastCronPing: lastCronPing !== undefined ? lastCronPing : currentState.lastCronPing,
      lastCronStatus: lastCronStatus !== undefined ? lastCronStatus : currentState.lastCronStatus,
      lastCronSentDate: lastCronSentDate !== undefined ? lastCronSentDate : currentState.lastCronSentDate,
      autoDriveBackupEnabled: autoDriveBackupEnabled !== undefined ? Boolean(autoDriveBackupEnabled) : (currentState.autoDriveBackupEnabled !== false),
      autoDriveBackupHour: autoDriveBackupHour !== undefined ? String(autoDriveBackupHour) : (currentState.autoDriveBackupHour || "17:00"),
      autoDriveBackupFolderId: autoDriveBackupFolderId !== undefined ? String(autoDriveBackupFolderId).trim() : (currentState.autoDriveBackupFolderId || ""),
      autoDriveSkipWeekends: autoDriveSkipWeekends !== undefined ? Boolean(autoDriveSkipWeekends) : (currentState.autoDriveSkipWeekends !== false),
      lastDriveBackupSentDate: currentState.lastDriveBackupSentDate || "",
      lastDriveBackupPing: currentState.lastDriveBackupPing || "",
      lastDriveBackupStatus: currentState.lastDriveBackupStatus || "",
      lastDriveBackupUrl: currentState.lastDriveBackupUrl || "",
      lastDriveBackupAt: currentState.lastDriveBackupAt || "",
      googleDriveServerOAuth: currentState.googleDriveServerOAuth,
      
      // Preserve admin keys
      adminUsername: currentState.adminUsername || "admin",
      adminPassword: currentState.adminPassword || "admin123",
      adminToken: currentState.adminToken || crypto.randomUUID(),
    };

    writeState(updatedState);
    if (hasConfiguredServerAuthCredentials() && !checkServerPermissionDenied() && !checkServerQuotaExceeded()) {
      syncAttendanceToFirestore(updatedState).catch((err) => {
        console.warn("[Firestore] Auto-sync notice:", err?.message);
      });
      if (updatedState.npwpRecords && updatedState.npwpRecords.length > 0) {
        syncNpwpToFirestore(updatedState.npwpRecords).catch((err) => {
          console.warn("[Firestore] Auto-sync NPWP notice:", err?.message);
        });
      }
    }
    res.json({ success: true, message: "State synchronized successfully" });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to synchronize state" });
  }
});

// Sync & Restore NPWP directly to/from Firebase Firestore
app.post("/api/npwp/firebase-sync", async (req, res) => {
  try {
    const cur = readState();
    const records = req.body?.npwpRecords || cur.npwpRecords || [];
    const ok = await syncNpwpToFirestore(records);
    if (ok && records.length > 0) {
      cur.npwpRecords = records;
      writeState(cur);
    }
    return res.json({
      success: ok,
      message: ok ? `Berhasil menyinkronkan ${records.length} data NPWP ke Firebase Firestore!` : "Gagal sinkron data NPWP ke Firebase",
      totalRecords: records.length
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal sinkron NPWP ke Firestore: " + err.message });
  }
});

app.get("/api/npwp/firebase-restore", async (req, res) => {
  try {
    const cur = readState();
    const restored = await restoreNpwpFromFirestore(cur);
    if (restored && restored.npwpRecords && restored.npwpRecords.length > 0) {
      writeState(restored);
      return res.json({
        success: true,
        message: `Berhasil memulihkan ${restored.npwpRecords.length} data NPWP dari Firebase Firestore!`,
        totalRecords: restored.npwpRecords.length,
        npwpRecords: restored.npwpRecords
      });
    }
    return res.json({
      success: true,
      message: "Tidak ada data NPWP baru di Firebase Firestore.",
      totalRecords: (cur.npwpRecords || []).length,
      npwpRecords: cur.npwpRecords || []
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal memulihkan NPWP dari Firestore: " + err.message });
  }
});


// Restore Attendance directly from Firebase Firestore
app.post("/api/admin/restore-from-firestore", async (req, res) => {
  try {
    const cur = readState();
    const restored = await restoreAttendanceFromFirestore(cur);
    if (restored && restored.attendanceRecords && restored.attendanceRecords.length > 0) {
      writeState(restored);
      return res.json({
        success: true,
        message: `Berhasil memulihkan ${restored.attendanceRecords.length} data absensi dari Firebase Firestore!`,
        data: restored
      });
    }
    return res.json({
      success: true,
      message: "Tidak ada data absensi tambahan di Firebase Firestore.",
      data: cur
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal memulihkan dari Firestore: " + err.message });
  }
});

// Master Unified Storage API - Guaranteed permanent single-source-of-truth for all 6 menus
app.get("/api/unified-storage", (req, res) => {
  try {
    const state = readState();
    const scopeParam = String(req.query.scope || "").toLowerCase().trim();
    const requestedScopes = scopeParam
      ? new Set(scopeParam.split(",").map((s) => s.trim()).filter(Boolean))
      : null;
    const activeMasterDrive = String(state.masterDriveEmail || 'akuncoding211@gmail.com').trim().toLowerCase();
    const filteredDrives = (state.googleDrives || []).filter((d: any) =>
      String(d?.email || '').trim().toLowerCase() === activeMasterDrive
    );

    if (requestedScopes && requestedScopes.size > 0) {
      const scopedPayload: any = {
        success: true,
        scope: scopeParam,
        timestamp: new Date().toISOString(),
      };
      if (requestedScopes.has("drives")) {
        scopedPayload.googleDrives = filteredDrives;
        scopedPayload.masterDriveEmail = activeMasterDrive;
      }
      if (requestedScopes.has("workers")) {
        scopedPayload.workers = state.workers || [];
        scopedPayload.deletedWorkerIds = state.deletedWorkerIds || [];
      }
      if (requestedScopes.has("loans")) {
        scopedPayload.employeeLoans = state.employeeLoans || [];
        scopedPayload.deletedLoanIds = state.deletedLoanIds || [];
      }
      if (requestedScopes.has("leave_letters")) {
        scopedPayload.leaveLetters = state.leaveLetters || [];
        scopedPayload.deletedLeaveLetterIds = state.deletedLeaveLetterIds || [];
      }
      if (requestedScopes.has("submissions")) {
        scopedPayload.submissions = state.submissions || [];
        scopedPayload.deletedSubmissionIds = state.deletedSubmissionIds || [];
      }
      if (requestedScopes.has("pph23")) {
        scopedPayload.pph23ObligatedCompanies = state.pph23ObligatedCompanies || [];
        scopedPayload.deletedPph23ObligatedIds = state.deletedPph23ObligatedIds || [];
        scopedPayload.bupotExemptCompanies = state.bupotExemptCompanies || [];
        scopedPayload.deletedBupotExemptIds = state.deletedBupotExemptIds || [];
      }
      if (requestedScopes.has("kop_surat")) {
        scopedPayload.kopSuratLinks = state.kopSuratLinks || [];
        scopedPayload.deletedKopSuratIds = state.deletedKopSuratIds || [];
      }
      if (requestedScopes.has("app-meta")) {
        scopedPayload.companySettings = state.companySettings || {};
        scopedPayload.googleDrives = filteredDrives;
        scopedPayload.masterDriveEmail = activeMasterDrive;
        scopedPayload.deletedSubmissionIds = state.deletedSubmissionIds || [];
        scopedPayload.raw = {
          pettyCashHolders: state.pettyCashHolders || [],
          pettyCashReports: state.pettyCashReports || [],
          npwpRecords: state.npwpRecords || [],
          deletedNpwpIds: state.deletedNpwpIds || [],
          sppdRecords: state.sppdRecords || [],
          agendaItems: state.agendaItems || [],
          projects: state.projects || [],
          projectRab: state.projectRab || [],
          projectExpenses: state.projectExpenses || [],
          internalMemos: state.internalMemos || [],
          deletedMemoIds: state.deletedMemoIds || [],
          kopSuratLinks: state.kopSuratLinks || [],
          deletedKopSuratIds: state.deletedKopSuratIds || [],
          employeeLoans: state.employeeLoans || [],
          deletedLoanIds: state.deletedLoanIds || [],
          leaveLetters: state.leaveLetters || [],
          deletedLeaveLetterIds: state.deletedLeaveLetterIds || [],
          workers: state.workers || [],
          deletedWorkerIds: state.deletedWorkerIds || [],
          monthlyTransactions: state.monthlyTransactions || [],
          deletedMonthlyIds: state.deletedMonthlyIds || [],
          bupotExemptCompanies: state.bupotExemptCompanies || [],
          deletedBupotExemptIds: state.deletedBupotExemptIds || [],
          pph23ObligatedCompanies: state.pph23ObligatedCompanies || [],
          deletedPph23ObligatedIds: state.deletedPph23ObligatedIds || [],
        };
      }
      return res.json(scopedPayload);
    }

    res.json({
      success: true,
      timestamp: new Date().toISOString(),
      googleDrives: filteredDrives,
      masterDriveEmail: activeMasterDrive,
      deletedSubmissionIds: state.deletedSubmissionIds || [],
      companySettings: state.companySettings || {},
      raw: state
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/unified-storage", (req, res) => {
  try {
    const incoming = req.body || {};
    const state = readState();
    
    // Selectively merge any provided collections from any menu
    if (incoming.submissions !== undefined) state.submissions = (incoming.submissions || []).map(enforceSubmissionIdFormat);
    if (incoming.pettyCashReports !== undefined) state.pettyCashReports = incoming.pettyCashReports;
    if (incoming.pettyCashHolders !== undefined) state.pettyCashHolders = incoming.pettyCashHolders;
    const incomingDeletedList: string[] = Array.isArray(incoming.deletedWorkerIds)
      ? incoming.deletedWorkerIds.map(String).filter(Boolean)
      : [];
    const incomingUnblockList: string[] = Array.isArray(incoming.unblockWorkerIds)
      ? incoming.unblockWorkerIds.map(String).filter(Boolean)
      : [];
    const prevDelSet = new Set((state.deletedWorkerIds || []).map(String).filter(Boolean));
    const delSet = new Set([...prevDelSet, ...incomingDeletedList]);
    const deletedTs: Record<string, number> = { ...(state.deletedWorkerTimestamps || {}) };
    const nowTs = Date.now();
    incomingDeletedList.forEach((dId) => {
      if (!prevDelSet.has(dId)) deletedTs[dId] = nowTs;
    });
    incomingUnblockList.forEach((uId) => {
      delSet.delete(uId);
      delete deletedTs[uId];
    });
    if (incoming.workers !== undefined && Array.isArray(incoming.workers)) {
      incoming.workers.forEach((iw: any) => {
        if (!iw || !iw.id) return;
        const id = String(iw.id).trim();
        const isLegacyFaranabilaW07 =
          id === "W07" && String(iw.name || "").toLowerCase().includes("faranabila");
        if (isLegacyFaranabilaW07) return;
        if (delSet.has(id) && !incomingDeletedList.includes(id)) {
          const incomingTime = Number(iw.updatedAt || 0);
          const delTime = Number(deletedTs[id] || 0);
          if ((id === "W07" && !isLegacyFaranabilaW07) || incomingTime > delTime) {
            delSet.delete(id);
            delete deletedTs[id];
          }
        }
      });
      const wMap = new Map<string, any>();
      (state.workers || []).forEach((sw: any) => {
        if (sw && sw.id && !delSet.has(String(sw.id))) wMap.set(String(sw.id), sw);
      });
      incoming.workers.forEach((iw: any) => {
        if (!iw || !iw.id) return;
        const id = String(iw.id).trim();
        if (delSet.has(id)) return;
        const prev = wMap.get(id);
        if (!prev || Number(iw.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
          wMap.set(id, { ...(prev || {}), ...iw });
        }
      });
      state.workers = Array.from(wMap.values()).sort((a: any, b: any) =>
        String(a.id || "").localeCompare(String(b.id || ""), undefined, { numeric: true })
      );
    }
    state.deletedWorkerIds = Array.from(delSet);
    state.deletedWorkerTimestamps = deletedTs;
    if (incoming.attendanceRecords !== undefined) state.attendanceRecords = incoming.attendanceRecords;
    if (incoming.attendanceLogs !== undefined) state.attendanceLogs = incoming.attendanceLogs;
    if (incoming.attendancePin !== undefined) state.attendancePin = incoming.attendancePin;
    if (incoming.npwpRecords !== undefined) state.npwpRecords = incoming.npwpRecords;
    if (incoming.sppdRecords !== undefined) state.sppdRecords = incoming.sppdRecords;
    if (incoming.agendaItems !== undefined) state.agendaItems = incoming.agendaItems;
    if (incoming.deletedMonthlyIds !== undefined && Array.isArray(incoming.deletedMonthlyIds)) {
      state.deletedMonthlyIds = Array.from(new Set([...(state.deletedMonthlyIds || []), ...incoming.deletedMonthlyIds.map(String)]));
    }
    if (incoming.monthlyTransactions !== undefined && Array.isArray(incoming.monthlyTransactions)) {
      const delMonthly = new Set((state.deletedMonthlyIds || []).map(String));
      state.monthlyTransactions = incoming.monthlyTransactions.filter((m: any) => m && m.id && !delMonthly.has(String(m.id)));
    }
    if (incoming.deletedBupotExemptIds !== undefined && Array.isArray(incoming.deletedBupotExemptIds)) {
      state.deletedBupotExemptIds = Array.from(new Set([...(state.deletedBupotExemptIds || []), ...incoming.deletedBupotExemptIds.map(String)]));
    }
    if (incoming.bupotExemptCompanies !== undefined && Array.isArray(incoming.bupotExemptCompanies)) {
      const delExempt = new Set((state.deletedBupotExemptIds || []).map(String));
      state.bupotExemptCompanies = incoming.bupotExemptCompanies.filter((c: any) => c && c.id && !delExempt.has(String(c.id)));
    }
    if (incoming.deletedPph23ObligatedIds !== undefined && Array.isArray(incoming.deletedPph23ObligatedIds)) {
      state.deletedPph23ObligatedIds = Array.from(new Set([...(state.deletedPph23ObligatedIds || []), ...incoming.deletedPph23ObligatedIds.map(String)]));
    }
    if (incoming.pph23ObligatedCompanies !== undefined && Array.isArray(incoming.pph23ObligatedCompanies)) {
      const delObligated = new Set((state.deletedPph23ObligatedIds || []).map(String));
      state.pph23ObligatedCompanies = incoming.pph23ObligatedCompanies.filter((c: any) => c && c.id && !delObligated.has(String(c.id)));
    }
    if (incoming.internalMemos !== undefined) state.internalMemos = incoming.internalMemos;
    if (incoming.deletedKopSuratIds !== undefined && Array.isArray(incoming.deletedKopSuratIds)) {
      state.deletedKopSuratIds = Array.from(new Set(incoming.deletedKopSuratIds.map(String).filter(Boolean))).slice(-200);
    }
    if (incoming.kopSuratLinks !== undefined && Array.isArray(incoming.kopSuratLinks)) {
      const delKop = new Set((state.deletedKopSuratIds || []).map(String));
      state.kopSuratLinks = incoming.kopSuratLinks.filter((k: any) => k && k.id && !delKop.has(String(k.id)));
    }
    if (incoming.projects !== undefined) state.projects = incoming.projects;
    if (incoming.projectRab !== undefined) state.projectRab = incoming.projectRab;
    if (incoming.projectExpenses !== undefined) state.projectExpenses = incoming.projectExpenses;
    if (incoming.accurateAccounts !== undefined) state.accurateAccounts = incoming.accurateAccounts;
    if (incoming.accurateMappedReports !== undefined) state.accurateMappedReports = incoming.accurateMappedReports;
    if (incoming.auditLogs !== undefined) state.auditLogs = incoming.auditLogs;
    if (incoming.companySettings !== undefined) {
      state.companySettings = {
        ...(state.companySettings || {}),
        ...incoming.companySettings,
        companySignersByCompany: {
          ...((state.companySettings || {}).companySignersByCompany || {}),
          ...(incoming.companySettings?.companySignersByCompany || {}),
        },
        companyProfiles: {
          ...((state.companySettings || {}).companyProfiles || {}),
          ...(incoming.companySettings?.companyProfiles || {}),
        },
      };
    }
    if (incoming.employeeLoans !== undefined) state.employeeLoans = incoming.employeeLoans;
    if (incoming.deletedLeaveLetterIds !== undefined && Array.isArray(incoming.deletedLeaveLetterIds)) {
      state.deletedLeaveLetterIds = Array.from(new Set([...(state.deletedLeaveLetterIds || []), ...incoming.deletedLeaveLetterIds.map(String)]));
    }
    if (incoming.leaveLetters !== undefined && Array.isArray(incoming.leaveLetters)) {
      const delLeave = new Set((state.deletedLeaveLetterIds || []).map(String));
      state.leaveLetters = incoming.leaveLetters.filter((l: any) => l && l.id && !delLeave.has(String(l.id)));
    }
    if (typeof incoming.masterDriveEmail === 'string' && incoming.masterDriveEmail.includes('@') && incoming.masterDriveEmail.includes('.')) {
      state.masterDriveEmail = incoming.masterDriveEmail.trim().toLowerCase();
    } else if (!state.masterDriveEmail) {
      state.masterDriveEmail = 'akuncoding211@gmail.com';
    }
    if (incoming.googleDrives !== undefined && Array.isArray(incoming.googleDrives)) {
      const ACTIVE_LOCKED_DRIVE_EMAIL = String(state.masterDriveEmail || 'akuncoding211@gmail.com').trim().toLowerCase();
      const lockedIncoming = incoming.googleDrives
        .filter((d: any) => String(d?.email || '').trim().toLowerCase() === ACTIVE_LOCKED_DRIVE_EMAIL)
        .map((d: any) => ({ ...d, email: ACTIVE_LOCKED_DRIVE_EMAIL }));
      if (lockedIncoming.length > 0 || incoming.googleDrives.length === 0) {
        state.googleDrives = lockedIncoming;
      } else {
        state.googleDrives = (state.googleDrives || []).filter(
          (d: any) => String(d?.email || '').trim().toLowerCase() === ACTIVE_LOCKED_DRIVE_EMAIL
        );
      }
    }

    writeState(state);
    res.json({
      success: true,
      message: "Seluruh data menu berhasil disimpan secara utuh ke server.",
      counts: {
        vouchers: (state.submissions || []).length,
        pettyCash: (state.pettyCashReports || []).length,
        workers: (state.workers || []).length,
        npwp: (state.npwpRecords || []).length,
        sppd: (state.sppdRecords || []).length,
        agenda: (state.agendaItems || []).length,
        employeeLoans: (state.employeeLoans || []).length
      }
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ============================================================================
// PUBLIC STANDALONE EMPLOYEE LEAVE REQUEST ENDPOINTS
// (No PII exposed: only id, name, role, division; submissions land as pending)
// ============================================================================
const SERVER_LEAVE_QUOTA_DEFAULT = 12;

const normalizeLeavePersonName = (val: any): string =>
  String(val || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const getServerJakartaTodayIso = (): string => {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (_) {}
  return new Date().toISOString().slice(0, 10);
};

const isServerWeekendOrFixedHoliday = (ymd: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay();
  if (day === 0 || day === 6) return true;
  const fixed = new Set(["01-01", "05-01", "06-01", "08-17", "12-25"]);
  if (fixed.has(ymd.slice(5))) return true;
  return false;
};

const countServerWorkingDays = (startIso: string, endIso: string): number => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) return 0;
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return 0;
  const diff = Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  if (diff > 400) return diff;
  let working = 0;
  const cur = new Date(s);
  while (cur <= e) {
    const ymd = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
    if (!isServerWeekendOrFixedHoliday(ymd)) working++;
    cur.setDate(cur.getDate() + 1);
  }
  return working > 0 ? working : diff;
};

const computeServerLeaveBalance = (state: any, workerId: string, workerName: string, year: string) => {
  const workers: any[] = Array.isArray(state.workers) ? state.workers : [];
  const attendanceRecords: any[] = Array.isArray(state.attendanceRecords) ? state.attendanceRecords : [];
  const leaveLetters: any[] = Array.isArray(state.leaveLetters) ? state.leaveLetters : [];
  const deletedLeaveSet = new Set((state.deletedLeaveLetterIds || []).map(String));
  const todayIso = getServerJakartaTodayIso();

  const matchedWorker =
    workers.find((w) => workerId && String(w?.id || "").trim() === workerId) ||
    workers.find((w) => workerName && normalizeLeavePersonName(w?.name) === normalizeLeavePersonName(workerName)) ||
    null;

  const targetName = normalizeLeavePersonName(matchedWorker?.name || workerName);
  const targetId = String(matchedWorker?.id || workerId || "").trim();

  let usedLeaveDays = 0;
  let usedLettersCount = 0;
  let pendingLettersCount = 0;
  const coveredLeaveDates = new Set<string>();

  leaveLetters.forEach((l) => {
    if (!l || l.isBlankTemplate || deletedLeaveSet.has(String(l.id))) return;
    if (normalizeLeavePersonName(l.namaKaryawan) !== targetName) return;
    const lYear = String(l.tanggalMulai || l.tanggalSurat || "").slice(0, 4);
    if (lYear !== year) return;
    const st = String(l.status || "").trim();
    if (st === "Menunggu Persetujuan") {
      pendingLettersCount++;
      return;
    }
    if (st === "Ditolak" || st === "Draft") return;
    if (l.source === "employee_link" && st !== "Disetujui" && st !== "Selesai") return;
    const days =
      typeof l.jumlahHariCuti === "number" && l.jumlahHariCuti > 0
        ? l.jumlahHariCuti
        : countServerWorkingDays(String(l.tanggalMulai || ""), String(l.tanggalSelesai || ""));
    usedLeaveDays += days;
    usedLettersCount++;
    if (/^\d{4}-\d{2}-\d{2}$/.test(l.tanggalMulai) && /^\d{4}-\d{2}-\d{2}$/.test(l.tanggalSelesai)) {
      const s = new Date(`${l.tanggalMulai}T00:00:00`);
      const e = new Date(`${l.tanggalSelesai}T00:00:00`);
      if (!isNaN(s.getTime()) && !isNaN(e.getTime()) && e >= s) {
        const cur = new Date(s);
        let guard = 0;
        while (cur <= e && guard < 180) {
          const ymd = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
          if (ymd.startsWith(`${year}-`) && !isServerWeekendOrFixedHoliday(ymd)) coveredLeaveDates.add(ymd);
          cur.setDate(cur.getDate() + 1);
          guard++;
        }
      }
    }
  });

  const companyActiveDates = new Set<string>();
  attendanceRecords.forEach((r) => {
    if (!r) return;
    Object.entries(r.attendance || {}).forEach(([d, v]) => {
      if (v === true && d.startsWith(`${year}-`) && d <= todayIso && !isServerWeekendOrFixedHoliday(d)) {
        companyActiveDates.add(d);
      }
    });
    const isDashStatus = (txt: any) => {
      const s = String(txt || "").trim().toLowerCase();
      return !s || s === "-" || s === "–" || s === "—" || s === "n/a";
    };
    Object.entries(r.customStatus || {}).forEach(([d, v]) => {
      if (v && !isDashStatus(v) && d.startsWith(`${year}-`) && d <= todayIso && !isServerWeekendOrFixedHoliday(d)) {
        companyActiveDates.add(d);
      }
    });
  });

  const matchedAtt = attendanceRecords.find(
    (r) =>
      (targetId && String(r?.workerId || "").trim() === targetId) ||
      (targetName && r?.workerName && normalizeLeavePersonName(r.workerName) === targetName)
  );

  const absenTanpaKeteranganDates: string[] = [];
  const manualCutiAbsenDates: string[] = [];
  const unfilledDates: string[] = [];
  if (matchedAtt) {
    const isDashStatus = (txt: any) => {
      const s = String(txt || "").trim().toLowerCase();
      return !s || s === "-" || s === "–" || s === "—" || s === "n/a";
    };
    const workerDates: string[] = [
      ...Object.entries(matchedAtt.attendance || {})
        .filter(([, v]) => v === true)
        .map(([d]) => d),
      ...Object.entries(matchedAtt.customStatus || {})
        .filter(([, v]) => Boolean(v) && !isDashStatus(v))
        .map(([d]) => d),
      ...Object.keys(matchedAtt.dateUpdatedAt || {}),
    ]
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d.startsWith(`${year}-`))
      .sort();
    const earliest = workerDates[0] || null;
    const candidateDates = new Set<string>(companyActiveDates);
    Object.entries(matchedAtt.customStatus || {}).forEach(([d, v]) => {
      if (v && !isDashStatus(v) && d.startsWith(`${year}-`) && d <= todayIso && !isServerWeekendOrFixedHoliday(d)) {
        candidateDates.add(d);
      }
    });
    const isExcused = (txt: string) => {
      const s = String(txt || "").toLowerCase();
      return ["sakit", "izin", "ijin", "cuti", "meeting", "dinas", "sppd", "libur", "wfh"].some((k) => s.includes(k));
    };
    const isExplicitAlfa = (txt: string) => {
      const s = String(txt || "").trim().toLowerCase();
      return s === "alfa" || s === "alpa" || s === "alpha" || s === "mangkir";
    };
    const deact = matchedWorker?.deactivatedDate && /^\d{4}-\d{2}-\d{2}$/.test(matchedWorker.deactivatedDate)
      ? matchedWorker.deactivatedDate
      : null;

    Array.from(candidateDates)
      .sort()
      .forEach((d) => {
        if (d > todayIso || isServerWeekendOrFixedHoliday(d)) return;
        if (deact && d >= deact) return;
        if (coveredLeaveDates.has(d)) return;
        if (matchedAtt.attendance?.[d] === true) return;
        const cRaw = String(matchedAtt.customStatus?.[d] || "").trim();
        const rRaw = String(matchedAtt.reasons?.[d] || "").trim();
        if (cRaw.toLowerCase() === "cuti") {
          manualCutiAbsenDates.push(d);
          return;
        }
        if (isExcused(cRaw) || isExcused(rRaw)) return;
        if (isExplicitAlfa(cRaw)) {
          absenTanpaKeteranganDates.push(d);
          return;
        }
        if (earliest && d >= earliest && companyActiveDates.has(d)) {
          unfilledDates.push(d);
        }
      });
  }

  const remainingBeforeRequest =
    SERVER_LEAVE_QUOTA_DEFAULT -
    usedLeaveDays -
    absenTanpaKeteranganDates.length -
    manualCutiAbsenDates.length;

  return {
    quota: SERVER_LEAVE_QUOTA_DEFAULT,
    usedLeaveDays,
    usedLettersCount,
    pendingLettersCount,
    absenTanpaKeteranganDays: absenTanpaKeteranganDates.length,
    absenTanpaKeteranganDates,
    manualCutiAbsenDays: manualCutiAbsenDates.length,
    manualCutiAbsenDates,
    unfilledDays: unfilledDates.length,
    unfilledDates,
    remainingBeforeRequest,
  };
};

app.get("/api/public/leave-bootstrap", (_req, res) => {
  try {
    const state = readState();
    const deletedWorkerIds = new Set((state.deletedWorkerIds || []).map(String));
    const workers = (state.workers || [])
      .filter(
        (w: any) =>
          w &&
          w.name &&
          w.isActive !== false &&
          w.workerCategory !== "lapangan" &&
          !deletedWorkerIds.has(String(w.id || ""))
      )
      .sort((a: any, b: any) =>
        String(a.id || "").localeCompare(String(b.id || ""), undefined, { numeric: true })
      )
      .map((w: any) => ({
        id: String(w.id || ""),
        name: String(w.name || ""),
        role: String(w.role || ""),
        division: String(w.division || ""),
      }));

    res.json({
      success: true,
      defaultQuota: SERVER_LEAVE_QUOTA_DEFAULT,
      year: getServerJakartaTodayIso().slice(0, 4),
      workers,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get("/api/public/leave-balance", (req, res) => {
  try {
    const workerId = String(req.query.workerId || "").trim().slice(0, 40);
    const workerName = String(req.query.name || "").trim().slice(0, 120);
    const yearParam = String(req.query.year || getServerJakartaTodayIso().slice(0, 4)).trim();
    const year = /^\d{4}$/.test(yearParam) ? yearParam : getServerJakartaTodayIso().slice(0, 4);
    if (!workerId && !workerName) {
      return res.status(400).json({ success: false, error: "Nama atau ID karyawan wajib diisi." });
    }
    const state = readState();
    const balance = computeServerLeaveBalance(state, workerId, workerName, year);
    res.json({ success: true, year, ...balance });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/public/leave-request", (req, res) => {
  try {
    const body = req.body || {};
    const namaKaryawan = String(body.namaKaryawan || "").trim().slice(0, 120);
    const jabatanPemohon = String(body.jabatanPemohon || "").trim().slice(0, 120);
    const divisi = String(body.divisi || "").trim().slice(0, 120);
    const tanggalMulai = String(body.tanggalMulai || "").trim();
    const tanggalSelesai = String(body.tanggalSelesai || "").trim();
    const alasanCuti = String(body.alasanCuti || "").trim().slice(0, 600);
    const namaRekanPengganti = String(body.namaRekanPengganti || "").trim().slice(0, 120);
    const divisiPengganti = String(body.divisiPengganti || "").trim().slice(0, 120);

    if (!namaKaryawan) {
      return res.status(400).json({ success: false, error: "Nama karyawan wajib diisi." });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggalMulai) || !/^\d{4}-\d{2}-\d{2}$/.test(tanggalSelesai)) {
      return res.status(400).json({ success: false, error: "Format tanggal tidak valid (YYYY-MM-DD)." });
    }
    if (tanggalSelesai < tanggalMulai) {
      return res.status(400).json({ success: false, error: "Tanggal selesai tidak boleh sebelum tanggal mulai." });
    }
    if (!alasanCuti) {
      return res.status(400).json({ success: false, error: "Alasan cuti wajib diisi." });
    }

    const state = readState();
    const existing: any[] = Array.isArray(state.leaveLetters) ? state.leaveLetters : [];
    const todayIso = getServerJakartaTodayIso();
    const year = tanggalMulai.slice(0, 4);
    const monthNum = Math.max(1, Math.min(12, parseInt(tanggalMulai.slice(5, 7), 10) || 1));
    const romans = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
    let maxSeq = 0;
    existing.forEach((item) => {
      const m = String(item?.nomorSurat || "").match(/^(\d{1,4})\s*\/SP-CUTI/i);
      if (m) {
        const seq = parseInt(m[1], 10);
        if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
      }
    });
    const nomorSurat = `${String(maxSeq + 1).padStart(3, "0")}/SP-CUTI/HRD/${romans[monthNum - 1]}/${year}`;
    const jumlahHariCuti = countServerWorkingDays(tanggalMulai, tanggalSelesai) || 1;
    const balance = computeServerLeaveBalance(
      state,
      String(body.workerId || "").trim().slice(0, 40),
      namaKaryawan,
      year
    );
    const nowIso = new Date().toISOString();

    const newLetter = {
      id: `cuti_emp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      nomorSurat,
      isBlankTemplate: false,
      tanggalSurat: todayIso,
      kotaSurat: "Jakarta",
      kepadaYth: "Direktur Utama",
      namaPerusahaan: "PT. Nusantara Mineral Sukses Abadi",
      namaKaryawan,
      jabatanPemohon,
      divisi: divisi || jabatanPemohon,
      tanggalMulai,
      tanggalSelesai,
      periodeCutiCustom: "",
      jumlahHariCuti,
      jatahCutiTahunan: SERVER_LEAVE_QUOTA_DEFAULT,
      autoCalculateSisaCuti: true,
      alasanCuti,
      sisaCuti: String(Math.max(0, balance.remainingBeforeRequest - jumlahHariCuti)),
      namaRekanPengganti,
      divisiPengganti,
      signerCount: 4,
      showPemohonTtd: true,
      showMengetahui1: true,
      showMengetahui2: true,
      showMenyetujui: true,
      labelPemohon: "Pemohon",
      tampilkanNamaPemohonDiTtd: true,
      mengetahui1Label: "Mengetahui",
      mengetahui1Nama: "Sri Ekowati",
      mengetahui1Jabatan: "Manager Keuangan",
      mengetahui2Label: "Mengetahui",
      mengetahui2Nama: "Harijon",
      mengetahui2Jabatan: "Dir. Keuangan",
      menyetujuiLabel: "Menyetujui",
      menyetujuiNama: "H. Andi Nursyam Halid",
      menyetujuiJabatan: "Direktur Utama",
      showKopSurat: true,
      status: "Menunggu Persetujuan",
      source: "employee_link",
      absenTanpaKeteranganDays: balance.absenTanpaKeteranganDays,
      absenTanpaKeteranganDates: balance.absenTanpaKeteranganDates,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    state.leaveLetters = [newLetter, ...existing].slice(0, 500);
    writeState(state);

    res.json({ success: true, letter: newLetter });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Dedicated Pinjaman Karyawan & Pembayaran Cicilan API Endpoints
app.get("/api/employee-loans", (req, res) => {
  try {
    const state = readState();
    res.json({ success: true, employeeLoans: state.employeeLoans || [] });

  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/employee-loans", (req, res) => {
  try {
    const state = readState();
    const { employeeLoans } = req.body;
    if (Array.isArray(employeeLoans)) {
      state.employeeLoans = employeeLoans;
      writeState(state);
      return res.json({
        success: true,
        message: `Berhasil menyimpan ${employeeLoans.length} data pinjaman karyawan!`,
        employeeLoans
      });
    }
    return res.status(400).json({ success: false, error: "Format data employeeLoans tidak valid" });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Dedicated SPPD API Endpoints
app.get("/api/sppd", (req, res) => {
  try {
    const state = readState();
    res.json({ success: true, sppdRecords: state.sppdRecords || [] });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/sppd", (req, res) => {
  try {
    const state = readState();
    const currentRecords: any[] = state.sppdRecords || [];
    
    // Check if the body contains a full records array or single record
    if (req.body.sppdRecords && Array.isArray(req.body.sppdRecords)) {
      state.sppdRecords = req.body.sppdRecords;
    } else if (req.body.record || req.body.noSppd) {
      const incoming = req.body.record || req.body;
      const existingIdx = currentRecords.findIndex(r => r.id === incoming.id || r.noSppd === incoming.noSppd);
      if (existingIdx >= 0) {
        currentRecords[existingIdx] = { ...currentRecords[existingIdx], ...incoming };
      } else {
        currentRecords.unshift(incoming);
      }
      state.sppdRecords = currentRecords;
    }

    writeState(state);
    res.json({ success: true, sppdRecords: state.sppdRecords });
  } catch (error: any) {
    console.error("Gagal menyimpan SPPD:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.delete("/api/sppd/:id", (req, res) => {
  try {
    const { id } = req.params;
    const state = readState();
    const currentRecords: any[] = state.sppdRecords || [];
    state.sppdRecords = currentRecords.filter(r => r.id !== id && r.noSppd !== id);
    writeState(state);
    res.json({ success: true, sppdRecords: state.sppdRecords });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Dedicated Project & RAB (Accurate Style) API Endpoints
app.get("/api/projects", (req, res) => {
  try {
    const state = readState();
    res.json({
      success: true,
      projects: state.projects || [],
      projectRab: state.projectRab || [],
      projectExpenses: state.projectExpenses || []
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/projects", (req, res) => {
  try {
    const state = readState();
    const currentProjects: any[] = state.projects || [];
    
    if (req.body.projects && Array.isArray(req.body.projects)) {
      state.projects = req.body.projects;
    } else if (req.body.project) {
      const incoming = req.body.project;
      const existingIdx = currentProjects.findIndex(p => p.id === incoming.id || p.code === incoming.code);
      if (existingIdx >= 0) {
        currentProjects[existingIdx] = { ...currentProjects[existingIdx], ...incoming, updatedAt: new Date().toISOString() };
      } else {
        currentProjects.unshift({
          ...incoming,
          id: incoming.id || `PRJ-${Date.now()}`,
          createdAt: incoming.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      }
      state.projects = currentProjects;
    }

    if (req.body.projectRab && Array.isArray(req.body.projectRab)) {
      state.projectRab = req.body.projectRab;
    }
    if (req.body.projectExpenses && Array.isArray(req.body.projectExpenses)) {
      state.projectExpenses = req.body.projectExpenses;
    }

    writeState(state);
    res.json({
      success: true,
      projects: state.projects,
      projectRab: state.projectRab,
      projectExpenses: state.projectExpenses
    });
  } catch (error: any) {
    console.error("Gagal menyimpan data proyek:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.delete("/api/projects/:id", (req, res) => {
  try {
    const { id } = req.params;
    const state = readState();
    state.projects = (state.projects || []).filter(p => p.id !== id && p.code !== id);
    // Also clean up or preserve associated items
    state.projectRab = (state.projectRab || []).filter(r => r.projectId !== id);
    state.projectExpenses = (state.projectExpenses || []).filter(e => e.projectId !== id);
    writeState(state);
    res.json({ success: true, projects: state.projects });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/projects/:id/rab", (req, res) => {
  try {
    const { id } = req.params;
    const state = readState();
    let currentRab: any[] = state.projectRab || [];

    if (req.body.rabItems && Array.isArray(req.body.rabItems)) {
      // Replace or merge items for this project
      const others = currentRab.filter(r => r.projectId !== id);
      state.projectRab = [...others, ...req.body.rabItems];
    } else if (req.body.item) {
      const item = req.body.item;
      item.projectId = id;
      item.totalBudget = (Number(item.volume) || 0) * (Number(item.unitPrice) || 0);
      const existingIdx = currentRab.findIndex(r => r.id === item.id);
      if (existingIdx >= 0) {
        currentRab[existingIdx] = { ...currentRab[existingIdx], ...item, updatedAt: new Date().toISOString() };
      } else {
        currentRab.push({
          ...item,
          id: item.id || `rab-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          actualSpent: item.actualSpent || 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      }
      state.projectRab = currentRab;
    }

    writeState(state);
    res.json({ success: true, projectRab: state.projectRab });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.delete("/api/projects/:id/rab/:itemId", (req, res) => {
  try {
    const { itemId } = req.params;
    const state = readState();
    state.projectRab = (state.projectRab || []).filter(r => r.id !== itemId);
    writeState(state);
    res.json({ success: true, projectRab: state.projectRab });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/projects/:id/expenses", (req, res) => {
  try {
    const { id } = req.params;
    const state = readState();
    const currentExpenses: any[] = state.projectExpenses || [];
    const expense = req.body.expense || req.body;
    expense.projectId = id;
    expense.id = expense.id || `exp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    expense.createdAt = expense.createdAt || new Date().toISOString();
    
    currentExpenses.unshift(expense);
    state.projectExpenses = currentExpenses;

    // If linked to a rab item, update actualSpent
    if (expense.rabItemId) {
      const rabItem = (state.projectRab || []).find(r => r.id === expense.rabItemId);
      if (rabItem) {
        rabItem.actualSpent = (Number(rabItem.actualSpent) || 0) + (Number(expense.amount) || 0);
        rabItem.updatedAt = new Date().toISOString();
      }
    }

    writeState(state);
    res.json({
      success: true,
      projectExpenses: state.projectExpenses,
      projectRab: state.projectRab
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.delete("/api/projects/:id/expenses/:expId", (req, res) => {
  try {
    const { expId } = req.params;
    const state = readState();
    const existing = (state.projectExpenses || []).find(e => e.id === expId);
    if (existing && existing.rabItemId) {
      const rabItem = (state.projectRab || []).find(r => r.id === existing.rabItemId);
      if (rabItem) {
        rabItem.actualSpent = Math.max(0, (Number(rabItem.actualSpent) || 0) - (Number(existing.amount) || 0));
        rabItem.updatedAt = new Date().toISOString();
      }
    }
    state.projectExpenses = (state.projectExpenses || []).filter(e => e.id !== expId);
    writeState(state);
    res.json({
      success: true,
      projectExpenses: state.projectExpenses,
      projectRab: state.projectRab
    });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// GET Backup JSON File (Admin download full database state)
app.get("/api/admin/export-backup", (req, res) => {
  try {
    const state = readState();
    const today = getJakartaDateStr();
    const fileName = `Backup_Database_NMSA_${today}.json`;
    
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.send(JSON.stringify(state, null, 2));
  } catch (err: any) {
    res.status(500).json({ error: "Gagal mengekspor cadangan database: " + err.message });
  }
});

// POST Restore JSON Backup File (Admin restore state)
app.post("/api/admin/restore-backup", (req, res) => {
  try {
    if (!validateAdminToken(req)) {
      return res.status(401).json({ success: false, error: "Unauthorized: Admin login required" });
    }

    const backupData = req.body;
    if (!backupData || typeof backupData !== "object") {
      return res.status(400).json({ success: false, error: "Format file JSON tidak valid." });
    }

    const currentState = readState();
    const restoredState = {
      ...backupData,
      // Preserve admin credentials if not explicitly present in backup
      adminUsername: backupData.adminUsername || currentState.adminUsername || "admin",
      adminPassword: backupData.adminPassword || currentState.adminPassword || "admin123",
      adminToken: currentState.adminToken || crypto.randomUUID(),
    };

    writeState(restoredState);
    res.json({ success: true, message: "Database berhasil dipulihkan secara menyeluruh!", restoredState });
  } catch (err: any) {
    res.status(500).json({ success: false, error: "Gagal memulihkan database: " + err.message });
  }
});

// Geolocation Constants & Calculations
const OFFICE_LAT = -6.244342;
const OFFICE_LON = 106.843073;
const MAX_DISTANCE_METERS = 150;

// Dynamic, multi-format WhatsApp Attendance Reminder Generator (24 Distinct Layouts, Day-of-Week & Time-of-Day Aware)
function getRandomReminderMessage(name: string, url: string, workerId?: string, dateStr?: string): string {
  const dStr = dateStr || getJakartaDateStr();
  let hour = 9;
  try {
    const jktTimeString = new Date().toLocaleTimeString("en-US", { timeZone: "Asia/Jakarta", hour12: false });
    hour = parseInt(jktTimeString.split(":")[0], 10) || 9;
  } catch (e) {
    hour = new Date().getHours();
  }
  return getDynamicReminderMessage(name, workerId || name, url, dStr, hour);
}

function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371e3; // metres
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c; // in meters
}

async function getReverseGeocode(lat: number, lon: number): Promise<string> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=id`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": "PTNusantaraMineralSuksesAbadi/1.0 (akuncoding211@gmail.com)"
      }
    });
    if (response.ok) {
      const data = await response.json();
      return data.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    }
  } catch (err) {
    console.error("Gagal melakukan reverse geocoding:", err);
  }
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

// POST Self Attendance (Used by workers via WhatsApp links)
app.post("/api/self-attend", async (req, res) => {
  try {
    const { workerId, date, pin, latitude, longitude, signature, isFieldLocation, locationName } = req.body;
    if (!workerId || !date) {
      return res.status(400).json({ error: "ID karyawan dan tanggal wajib diisi." });
    }

    const state = readState();
    const workers = state.workers || [];
    
    // Flexible worker lookup: ID (case-insensitive), phone, or name
    const cleanId = String(workerId).trim().toLowerCase();
    const cleanDigits = String(workerId).replace(/[^0-9]/g, "");
    const worker = workers.find((w: any) => {
      if (w.id && String(w.id).trim().toLowerCase() === cleanId) return true;
      if (w.name && String(w.name).trim().toLowerCase() === cleanId) return true;
      if (cleanDigits.length >= 8 && w.phoneNumber) {
        const pDigits = String(w.phoneNumber).replace(/[^0-9]/g, "");
        if (pDigits.endsWith(cleanDigits) || cleanDigits.endsWith(pDigits)) return true;
      }
      const wDigits = String(w.id).replace(/[^0-9]/g, "");
      if (cleanDigits && wDigits && (cleanDigits === wDigits || parseInt(cleanDigits) === parseInt(wDigits))) return true;
      return false;
    });

    if (!worker) {
      return res.status(404).json({ error: `Karyawan dengan ID/Nama '${workerId}' tidak ditemukan di sistem.` });
    }
    const resolvedWorkerId = worker.id;
    const workerName = worker.name;

    // Check time limits: Working days, closing time is 19:00 WIB (7 PM)
    const timeDetails = getJakartaTimeDetails();
    if (timeDetails.isWorkingDay && timeDetails.hour >= 19) {
      const timeStr = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      if (!state.attendanceLogs) {
        state.attendanceLogs = [];
      }
      state.attendanceLogs.unshift({
        id: "LOG-" + Date.now() + "-" + Math.random().toString(36).substr(2, 4),
        workerId: resolvedWorkerId,
        workerName,
        date,
        time: timeStr,
        latitude: latitude || 0,
        longitude: longitude || 0,
        distance: 0,
        address: "Absen ditolak: Melewati batas jam 19.00 WIB",
        status: "DITOLAK_WAKTU"
      });
      if (state.attendanceLogs.length > 500) {
        state.attendanceLogs = state.attendanceLogs.slice(0, 500);
      }
      writeState(state);
      return res.status(403).json({ 
        error: "Gagal absen: Absen Mandiri telah ditutup! Batas waktu absensi mandiri di hari kerja adalah pukul 19.00 WIB. Jika Anda lupa melakukan absen hari ini, silakan hubungi Mandor." 
      });
    }

    const effectiveLat = latitude !== undefined ? latitude : OFFICE_LAT;
    const effectiveLon = longitude !== undefined ? longitude : OFFICE_LON;
    const distance = calculateDistance(effectiveLat, effectiveLon, OFFICE_LAT, OFFICE_LON);
    const address = isFieldLocation && locationName ? `Dinas Lapangan: ${locationName}` : await getReverseGeocode(effectiveLat, effectiveLon);
    const now = new Date();
    const timeStr = now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    // Ensure logs array exists
    if (!state.attendanceLogs) {
      state.attendanceLogs = [];
    }

    // Helper to log
    const addLog = (status: "BERHASIL" | "DITOLAK_LOKASI" | "DITOLAK_PIN" | "DITOLAK_WAKTU") => {
      state.attendanceLogs.unshift({
        id: "LOG-" + Date.now() + "-" + Math.random().toString(36).substr(2, 4),
        workerId: resolvedWorkerId,
        workerName,
        date,
        time: timeStr,
        latitude: effectiveLat,
        longitude: effectiveLon,
        distance: Math.round(distance),
        address,
        status
      });
      if (state.attendanceLogs.length > 500) {
        state.attendanceLogs = state.attendanceLogs.slice(0, 500);
      }
    };

    const isFieldMode = Boolean(isFieldLocation || req.body.isRemote || req.body.locationType === "lapangan");
    if (!isFieldMode && distance > MAX_DISTANCE_METERS) {
      addLog("DITOLAK_LOKASI");
      writeState(state);
      return res.status(403).json({ 
        error: `Gagal absen: Lokasi Anda terlalu jauh (~${Math.round(distance)} meter) dari kantor pusat. Jika Anda bertugas di site/lapangan, pilih opsi Hadir Lapangan / Dinas.` 
      });
    }

    // Kebijakan PIN harian ditiadakan: absensi karyawan hanya membutuhkan kehadiran di sekitar kantor Wisma NH

    const records = state.attendanceRecords || [];

    // Attempt to find a record for this worker that already covers this date
    const attendTs = Date.now();
    let recordUpdated = false;
    for (const r of records) {
      if (r.workerId === resolvedWorkerId && r.attendance && r.attendance[date] !== undefined) {
        r.attendance[date] = true;
        if (!r.dateUpdatedAt) r.dateUpdatedAt = {};
        r.dateUpdatedAt[date] = attendTs;
        if (r.customStatus) delete r.customStatus[date];
        if (r.reasons) delete r.reasons[date];
        recordUpdated = true;
        break;
      }
    }

    // If no existing record covers the date, create/append one
    if (!recordUpdated) {
      const workerRecord = records.find((r: any) => r.workerId === resolvedWorkerId);
      if (workerRecord) {
        if (!workerRecord.attendance) {
          workerRecord.attendance = {};
        }
        workerRecord.attendance[date] = true;
        if (!workerRecord.dateUpdatedAt) workerRecord.dateUpdatedAt = {};
        workerRecord.dateUpdatedAt[date] = attendTs;
        if (workerRecord.customStatus) delete workerRecord.customStatus[date];
        if (workerRecord.reasons) delete workerRecord.reasons[date];
      } else {
        records.push({
          workerId: resolvedWorkerId,
          attendance: { [date]: true },
          dateUpdatedAt: { [date]: attendTs },
          dailyAllowance: 25000 // default allowance
        });
      }
    }

    const signatures = state.signatures || {};
    if (signature) {
      signatures[resolvedWorkerId] = signature;
    }

    // Friday Digital Signature Verification to Server
    const dateObj = new Date(date + "T00:00:00");
    const isFridayDate = dateObj.getDay() === 5 || req.body.isFriday;
    let verificationInfo: any = null;
    if (signature || isFridayDate) {
      const serverTimestamp = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB";
      const token = `VERIF-NMSA-JUMAT-${resolvedWorkerId.slice(0, 6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
      verificationInfo = {
        token,
        workerId: resolvedWorkerId,
        workerName: worker.name,
        date,
        verified: true,
        verifiedAt: serverTimestamp,
        distance: Math.round(distance),
        latitude,
        longitude,
        serverStamp: "TERVERIFIKASI RESMI SERVER APLIKASI PT NMSA",
        device: String(req.headers["user-agent"] || "Mobile Browser").slice(0, 100)
      };
      if (!state.fridayVerifications) state.fridayVerifications = {};
      state.fridayVerifications[`${resolvedWorkerId}_${date}`] = verificationInfo;
    }

    addLog("BERHASIL");

    writeState({
      ...state,
      attendanceRecords: records,
      signatures,
      fridayVerifications: state.fridayVerifications
    });

    res.json({ 
      success: true, 
      message: `Presensi berhasil tercatat! Terima kasih ${worker.name}.${verificationInfo ? " Tanda Tangan Digital Resmi TERVERIFIKASI ke Server!" : ""}`,
      workerName: worker.name,
      verified: !!verificationInfo,
      verification: verificationInfo
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Gagal melakukan absen mandiri" });
  }
});

// POST Quick/Instant Attendance Check-in via Bot link
app.post("/api/quick-self-attend", async (req, res) => {
  try {
    const { workerId, date, latitude, longitude, status, reason, signature, isFriday, isFieldLocation, locationName } = req.body;
    if (!workerId || !date) {
      return res.status(400).json({ error: "ID karyawan dan tanggal wajib diisi." });
    }

    const state = readState();
    const workers = state.workers || [];

    // Flexible worker lookup: ID (case-insensitive), phone, or name
    const cleanId = String(workerId).trim().toLowerCase();
    const cleanDigits = String(workerId).replace(/[^0-9]/g, "");
    const worker = workers.find((w: any) => {
      if (w.id && String(w.id).trim().toLowerCase() === cleanId) return true;
      if (w.name && String(w.name).trim().toLowerCase() === cleanId) return true;
      if (cleanDigits.length >= 8 && w.phoneNumber) {
        const pDigits = String(w.phoneNumber).replace(/[^0-9]/g, "");
        if (pDigits.endsWith(cleanDigits) || cleanDigits.endsWith(pDigits)) return true;
      }
      const wDigits = String(w.id).replace(/[^0-9]/g, "");
      if (cleanDigits && wDigits && (cleanDigits === wDigits || parseInt(cleanDigits) === parseInt(wDigits))) return true;
      return false;
    });

    if (!worker) {
      return res.status(404).json({ error: `Karyawan dengan ID/Nama '${workerId}' tidak ditemukan di sistem.` });
    }
    const resolvedWorkerId = worker.id;
    const workerName = worker.name;

    // Check holiday / weekend
    const holidayCheck = await checkIsHolidayOrWeekend(date);
    if (holidayCheck.isBlocked) {
      return res.status(403).json({
        error: `Hari ini adalah ${holidayCheck.reason}. Absensi mandiri ditiadakan pada hari libur / tanggal merah. Selamat berlibur!`,
        isHoliday: true,
        reason: holidayCheck.reason
      });
    }

    // Check time limits: Working days, closing time is 19:00 WIB (7 PM)
    const timeDetails = getJakartaTimeDetails();
    if (timeDetails.isWorkingDay && timeDetails.hour >= 19) {
      return res.status(403).json({ 
        error: "Gagal absen: Absen Mandiri telah ditutup! Batas waktu absensi mandiri di hari kerja adalah pukul 19.00 WIB. Jika Anda lupa melakukan absen hari ini, silakan hubungi Mandor." 
      });
    }

    const records = state.attendanceRecords || [];
    const now = new Date();
    const timeStr = now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    const isFieldMode = Boolean(isFieldLocation || req.body.isRemote || req.body.locationType === "lapangan" || req.body.allowFieldAttendance || status === "Hadir Lapangan");
    const effectiveLat = latitude !== undefined ? latitude : OFFICE_LAT;
    const effectiveLon = longitude !== undefined ? longitude : OFFICE_LON;
    const distance = calculateDistance(effectiveLat, effectiveLon, OFFICE_LAT, OFFICE_LON);
    const address = isFieldMode && locationName ? `Dinas Lapangan: ${locationName}` : await getReverseGeocode(effectiveLat, effectiveLon);

    if (status === "Hadir" || status === "Hadir Lapangan") {
      if (!isFieldMode && (latitude === undefined || longitude === undefined)) {
        return res.status(400).json({ error: "Verifikasi lokasi GPS wajib diaktifkan untuk melakukan presensi mandiri." });
      }

      if (!state.attendanceLogs) {
        state.attendanceLogs = [];
      }

      if (!isFieldMode && distance > MAX_DISTANCE_METERS) {
        state.attendanceLogs.unshift({
          id: "LOG-" + Date.now() + "-" + Math.random().toString(36).substr(2, 4),
          workerId: resolvedWorkerId,
          workerName,
          date,
          time: timeStr,
          latitude: effectiveLat,
          longitude: effectiveLon,
          distance: Math.round(distance),
          address,
          status: "DITOLAK_LOKASI"
        });
        if (state.attendanceLogs.length > 500) {
          state.attendanceLogs = state.attendanceLogs.slice(0, 500);
        }
        writeState(state);

        return res.json({ 
          success: false, 
          reason: "OUTSIDE",
          distance: Math.round(distance)
        });
      }

      // Inside range or field mode! Mark Present
      const quickTs = Date.now();
      let recordUpdated = false;
      for (const r of records) {
        if (r.workerId === resolvedWorkerId) {
          if (!r.attendance) r.attendance = {};
          r.attendance[date] = true;
          if (!r.dateUpdatedAt) r.dateUpdatedAt = {};
          r.dateUpdatedAt[date] = quickTs;
          // Clear custom status
          if (r.customStatus && r.customStatus[date]) delete r.customStatus[date];
          if (r.reasons && r.reasons[date]) delete r.reasons[date];
          recordUpdated = true;
          break;
        }
      }

      if (!recordUpdated) {
        records.push({
          workerId: resolvedWorkerId,
          attendance: { [date]: true },
          dateUpdatedAt: { [date]: quickTs },
          dailyAllowance: 25000
        });
      }

      state.attendanceLogs.unshift({
        id: "LOG-" + Date.now() + "-" + Math.random().toString(36).substr(2, 4),
        workerId: resolvedWorkerId,
        workerName,
        date,
        time: timeStr,
        latitude: effectiveLat,
        longitude: effectiveLon,
        distance: Math.round(distance),
        address,
        status: isFieldMode ? "BERHASIL_LAPANGAN" : "BERHASIL"
      });
      if (state.attendanceLogs.length > 500) {
        state.attendanceLogs = state.attendanceLogs.slice(0, 500);
      }

      // Friday verification token & signature saving
      const dateObj = new Date(date + "T00:00:00");
      const isFridayDate = isFriday || dateObj.getDay() === 5;
      let verificationInfo: any = null;
      if (signature || isFridayDate) {
        const serverTimestamp = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB";
        const token = `VERIF-NMSA-JUMAT-${resolvedWorkerId.slice(0, 6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
        verificationInfo = {
          token,
          workerId: resolvedWorkerId,
          workerName,
          date,
          verified: true,
          verifiedAt: serverTimestamp,
          distance: Math.round(distance),
          latitude: effectiveLat,
          longitude: effectiveLon,
          serverStamp: "TERVERIFIKASI RESMI SERVER APLIKASI PT NMSA",
          device: String(req.headers["user-agent"] || "Mobile Browser").slice(0, 100)
        };
        if (!state.fridayVerifications) state.fridayVerifications = {};
        state.fridayVerifications[`${resolvedWorkerId}_${date}`] = verificationInfo;

        const signatures = state.signatures || {};
        if (signature) {
          signatures[resolvedWorkerId] = signature;
        }
        state.signatures = signatures;
      }

      writeState({
        ...state,
        attendanceRecords: records,
        signatures: state.signatures,
        fridayVerifications: state.fridayVerifications
      });

      const locationDetailMsg = isFieldMode
        ? ` Lokasi: ${address}`
        : (verificationInfo ? " Tanda Tangan Digital Resmi TERVERIFIKASI ke Server!" : ` Lokasi: ${Math.round(distance)} meter dari kantor.`);

      return res.json({
        success: true,
        message: `Absen Berhasil! Halo *${workerName}*, presensi kehadiran Anda hari ini tanggal *${date}* berhasil dicatat.${locationDetailMsg}`,
        verified: !!verificationInfo,
        verification: verificationInfo
      });

    } else {
      // Non-present status
      let recordUpdated = false;
      for (const r of records) {
        if (r.workerId === resolvedWorkerId) {
          if (!r.attendance) r.attendance = {};
          r.attendance[date] = false;

          if (!r.customStatus) r.customStatus = {};
          r.customStatus[date] = status;

          if (!r.reasons) r.reasons = {};
          r.reasons[date] = reason || "Dipilih via tautan instan";

          recordUpdated = true;
          break;
        }
      }

      if (!recordUpdated) {
        records.push({
          workerId: resolvedWorkerId,
          attendance: { [date]: false },
          customStatus: { [date]: status },
          reasons: { [date]: reason || "Dipilih via tautan instan" },
          dailyAllowance: 25000
        });
      }

      if (!state.attendanceLogs) {
        state.attendanceLogs = [];
      }
      state.attendanceLogs.unshift({
        id: "LOG-" + Date.now() + "-" + Math.random().toString(36).substr(2, 4),
        workerId: resolvedWorkerId,
        workerName,
        date,
        time: timeStr,
        latitude: effectiveLat,
        longitude: effectiveLon,
        distance: Math.round(distance),
        address: address || `Absen status ${status} via tautan instan`,
        status: "BERHASIL"
      });
      if (state.attendanceLogs.length > 500) {
        state.attendanceLogs = state.attendanceLogs.slice(0, 500);
      }

      writeState({
        ...state,
        attendanceRecords: records
      });

      return res.json({
        success: true,
        message: `Status absensi Anda hari ini tanggal *${date}* telah dicatat sebagai *${status}* di sistem admin.`
      });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Gagal memproses instant check-in" });
  }
});

// POST Update Worker Profile (by workers themselves)
app.post("/api/update-worker-profile", (req, res) => {
  try {
    const { workerId, bankName, bankAccount, phoneNumber, nik, photoUrl, name, role } = req.body;
    if (!workerId) {
      return res.status(400).json({ error: "ID karyawan wajib diisi." });
    }

    const state = readState();
    const workers = state.workers || [];

    const workerIndex = workers.findIndex((w: any) => w.id === workerId);
    if (workerIndex === -1) {
      return res.status(404).json({ error: "Karyawan tidak ditemukan." });
    }

    const worker = workers[workerIndex];
    if (bankName !== undefined) worker.bankName = bankName;
    if (bankAccount !== undefined) worker.bankAccount = bankAccount;
    if (phoneNumber !== undefined) worker.phoneNumber = phoneNumber;
    if (nik !== undefined) worker.nik = nik;
    if (photoUrl !== undefined) worker.photoUrl = photoUrl;
    if (name !== undefined && name.trim() !== "") worker.name = name;
    if (role !== undefined && role.trim() !== "") worker.role = role;
    worker.updatedAt = Date.now();

    writeState({
      ...state,
      workers
    });

    res.json({ 
      success: true, 
      message: "Profil Anda berhasil diperbarui!", 
      worker: worker
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Gagal memperbarui profil." });
  }
});

// ============================================================================
// PRIVATE SERVER-ONLY EMPLOYEE PROFILES & SALARY (TIDAK UNTUK DIPUBLIKASIKAN)
// Disimpan terpisah dari data-store.json / workers / shared-state / public API.
// ============================================================================
const verifiedFirebaseTokenCache = new Map<string, { email: string; expiresAt: number }>();

function readPrivateEmployeeProfiles(): Record<string, any> {
  try {
    if (fs.existsSync(PRIVATE_EMPLOYEE_PROFILES_FILE)) {
      const raw = fs.readFileSync(PRIVATE_EMPLOYEE_PROFILES_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    }
  } catch (err) {
    console.error("Error reading private-employee-profiles.json:", err);
  }
  return {};
}

function writePrivateEmployeeProfiles(profiles: Record<string, any>) {
  fs.writeFileSync(PRIVATE_EMPLOYEE_PROFILES_FILE, JSON.stringify(profiles, null, 2), "utf-8");
}

function getFirebaseWebApiKeyForVerify(): string {
  const envKey = String(process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY || "").trim();
  if (envKey) return envKey;
  try {
    const cfgPath = path.join(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
      return String(cfg?.apiKey || "").trim();
    }
  } catch (_) {}
  return "";
}

async function verifyPrivateEmployeeAccess(
  req: express.Request
): Promise<{ ok: boolean; actor: string }> {
  const state = readState();
  const adminTokenHeader = String(req.headers["x-admin-token"] || "").trim();
  if (adminTokenHeader && state.adminToken && adminTokenHeader === state.adminToken) {
    return { ok: true, actor: "admin-token" };
  }

  const authHeader = String(req.headers.authorization || "").trim();
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return { ok: false, actor: "" };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return { ok: false, actor: "" };
  }
  if (state.adminToken && idToken === state.adminToken) {
    return { ok: true, actor: "admin-token" };
  }

  const tokenHash = crypto.createHash("sha256").update(idToken).digest("hex");
  const cached = verifiedFirebaseTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, actor: cached.email };
  }

  const apiKey = getFirebaseWebApiKeyForVerify();
  if (!apiKey) {
    return { ok: false, actor: "" };
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return { ok: false, actor: "" };
    const data: any = await resp.json().catch(() => null);
    const user = data?.users?.[0];
    if (!user?.localId) return { ok: false, actor: "" };
    const actorEmail = String(user.email || user.localId).trim();
    verifiedFirebaseTokenCache.set(tokenHash, {
      email: actorEmail,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    if (verifiedFirebaseTokenCache.size > 200) {
      const oldestKey = verifiedFirebaseTokenCache.keys().next().value;
      if (oldestKey) verifiedFirebaseTokenCache.delete(oldestKey);
    }
    return { ok: true, actor: actorEmail };
  } catch {
    return { ok: false, actor: "" };
  }
}

function sanitizePrivateEmployeeProfile(workerId: string, body: any, actor: string) {
  const cleanStr = (v: any, max = 300): string =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const cleanNum = (v: any): number => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(Math.round(n), 999999999999);
  };
  const cleanEnum = (v: any, allowed: string[]): string => {
    const s = cleanStr(v, 40);
    return allowed.includes(s) ? s : "";
  };
  return {
    workerId,
    nikKtp: cleanStr(body?.nikKtp, 40),
    npwpPribadi: cleanStr(body?.npwpPribadi, 40),
    noKk: cleanStr(body?.noKk, 40),
    tempatLahir: cleanStr(body?.tempatLahir, 80),
    tanggalLahir: cleanStr(body?.tanggalLahir, 20),
    jenisKelamin: cleanEnum(body?.jenisKelamin, ["Laki-laki", "Perempuan"]),
    statusPernikahan: cleanEnum(body?.statusPernikahan, ["Belum Menikah", "Menikah", "Cerai"]),
    agama: cleanStr(body?.agama, 40),
    pendidikanTerakhir: cleanStr(body?.pendidikanTerakhir, 60),
    alamatKtp: cleanStr(body?.alamatKtp, 500),
    alamatDomisili: cleanStr(body?.alamatDomisili, 500),
    emailPribadi: cleanStr(body?.emailPribadi, 120),
    kontakDaruratNama: cleanStr(body?.kontakDaruratNama, 120),
    kontakDaruratHubungan: cleanStr(body?.kontakDaruratHubungan, 60),
    kontakDaruratTelepon: cleanStr(body?.kontakDaruratTelepon, 40),
    tanggalMasuk: cleanStr(body?.tanggalMasuk, 20),
    statusKepegawaian: cleanEnum(body?.statusKepegawaian, [
      "Tetap",
      "Kontrak",
      "Probation",
      "Magang",
      "Harian",
    ]),
    noBpjsKesehatan: cleanStr(body?.noBpjsKesehatan, 50),
    noBpjsKetenagakerjaan: cleanStr(body?.noBpjsKetenagakerjaan, 50),
    bankName: cleanStr(body?.bankName, 80),
    bankAccount: cleanStr(body?.bankAccount, 60),
    bankAccountHolder: cleanStr(body?.bankAccountHolder, 120),
    gajiPokok: cleanNum(body?.gajiPokok),
    tunjanganJabatan: cleanNum(body?.tunjanganJabatan),
    tunjanganTransport: cleanNum(body?.tunjanganTransport),
    tunjanganMakan: cleanNum(body?.tunjanganMakan),
    tunjanganLain: cleanNum(body?.tunjanganLain),
    potonganBpjs: cleanNum(body?.potonganBpjs),
    potonganPph21: cleanNum(body?.potonganPph21),
    potonganLain: cleanNum(body?.potonganLain),
    catatanGaji: cleanStr(body?.catatanGaji, 1000),
    catatanInternal: cleanStr(body?.catatanInternal, 1000),
    updatedAt: Date.now(),
    updatedBy: actor || "admin",
  };
}

app.get("/api/private/employee-profiles", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  const authCheck = await verifyPrivateEmployeeAccess(req);
  if (!authCheck.ok) {
    return res.status(401).json({ success: false, error: "Akses ditolak: wajib login admin." });
  }
  const profiles = readPrivateEmployeeProfiles();
  return res.json({ success: true, profiles });
});

app.get("/api/private/employee-profiles/:workerId", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  const authCheck = await verifyPrivateEmployeeAccess(req);
  if (!authCheck.ok) {
    return res.status(401).json({ success: false, error: "Akses ditolak: wajib login admin." });
  }
  const workerId = String(req.params.workerId || "").trim().slice(0, 64);
  if (!workerId) {
    return res.status(400).json({ success: false, error: "ID karyawan wajib diisi." });
  }
  const profiles = readPrivateEmployeeProfiles();
  return res.json({ success: true, profile: profiles[workerId] || null });
});

app.put("/api/private/employee-profiles/:workerId", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  const authCheck = await verifyPrivateEmployeeAccess(req);
  if (!authCheck.ok) {
    return res.status(401).json({ success: false, error: "Akses ditolak: wajib login admin." });
  }
  const workerId = String(req.params.workerId || "").trim().slice(0, 64);
  if (!workerId) {
    return res.status(400).json({ success: false, error: "ID karyawan wajib diisi." });
  }
  try {
    const profiles = readPrivateEmployeeProfiles();
    const saved = sanitizePrivateEmployeeProfile(workerId, req.body || {}, authCheck.actor);
    profiles[workerId] = saved;
    writePrivateEmployeeProfiles(profiles);
    return res.json({ success: true, profile: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Gagal menyimpan profil privat." });
  }
});

app.post("/api/private/employee-profiles", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  const authCheck = await verifyPrivateEmployeeAccess(req);
  if (!authCheck.ok) {
    return res.status(401).json({ success: false, error: "Akses ditolak: wajib login admin." });
  }
  const workerId = String(req.body?.workerId || "").trim().slice(0, 64);
  if (!workerId) {
    return res.status(400).json({ success: false, error: "ID karyawan wajib diisi." });
  }
  try {
    const profiles = readPrivateEmployeeProfiles();
    const saved = sanitizePrivateEmployeeProfile(workerId, req.body || {}, authCheck.actor);
    profiles[workerId] = saved;
    writePrivateEmployeeProfiles(profiles);
    return res.json({ success: true, profile: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Gagal menyimpan profil privat." });
  }
});

app.delete("/api/private/employee-profiles/:workerId", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  const authCheck = await verifyPrivateEmployeeAccess(req);
  if (!authCheck.ok) {
    return res.status(401).json({ success: false, error: "Akses ditolak: wajib login admin." });
  }
  const workerId = String(req.params.workerId || "").trim().slice(0, 64);
  if (!workerId) {
    return res.status(400).json({ success: false, error: "ID karyawan wajib diisi." });
  }
  try {
    const profiles = readPrivateEmployeeProfiles();
    if (profiles[workerId]) {
      delete profiles[workerId];
      writePrivateEmployeeProfiles(profiles);
    }
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Gagal menghapus profil privat." });
  }
});

// POST /api/worker-report (Worker reports a problem or a situation like Sakit, Izin, Meeting di Luar)
app.post("/api/worker-report", async (req, res) => {
  try {
    const { workerId, description, status, latitude, longitude } = req.body;
    if (!workerId) {
      return res.status(400).json({ error: "ID karyawan wajib diisi." });
    }

    const state = readState();
    const workers = state.workers || [];
    const worker = workers.find((w: any) => w.id === workerId);
    if (!worker) {
      return res.status(404).json({ error: "Karyawan tidak ditemukan." });
    }

    const todayYMD = getJakartaDateStr();
    const now = new Date();
    const timeStr = now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Jakarta" });

    // Update attendance record in state if a status is reported
    if (status) {
      const weekStart = getMondayDateStr(todayYMD);
      const records = state.attendanceRecords || [];
      let record = records.find((r: any) => r.workerId === workerId && r.attendance && r.attendance[weekStart] !== undefined);
      
      if (!record) {
        const weekDates: string[] = [];
        const parts = weekStart.split("-").map(Number);
        for (let i = 0; i < 5; i++) {
          const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + i, 12, 0, 0));
          const year = d.getUTCFullYear();
          const month = String(d.getUTCMonth() + 1).padStart(2, "0");
          const day = String(d.getUTCDate()).padStart(2, "0");
          weekDates.push(`${year}-${month}-${day}`);
        }
        
        const initialAttendance: { [date: string]: boolean } = {};
        weekDates.forEach((dStr) => {
          initialAttendance[dStr] = false;
        });
        
        record = {
          workerId,
          attendance: initialAttendance,
          dailyAllowance: state.globalAllowance || 25000,
          customStatus: {},
          reasons: {}
        };
        records.push(record);
      }
      
      if (!record.customStatus) record.customStatus = {};
      if (!record.reasons) record.reasons = {};
      
      const mapped = status === "Sakit" ? "Sakit" : status === "Izin" ? "Izin" : "Meeting";
      record.customStatus[todayYMD] = mapped;
      record.reasons[todayYMD] = description || "";
      
      // Sakit, Izin, and Meeting di Luar are all marked absent (false) for meal allowance purposes.
      record.attendance[todayYMD] = false;
      
      state.attendanceRecords = records;
    }

    // Ensure logs array exists
    if (!state.attendanceLogs) {
      state.attendanceLogs = [];
    }

    const lat = typeof latitude === "number" ? latitude : 0;
    const lon = typeof longitude === "number" ? longitude : 0;
    const distance = (lat !== 0 && lon !== 0) ? calculateDistance(lat, lon, OFFICE_LAT, OFFICE_LON) : 0;
    const geoAddress = (lat !== 0 && lon !== 0) ? await getReverseGeocode(lat, lon) : "";

    const logType = status ? "LAPORAN_SITUASI" : "LAPORAN_KENDALA";
    const logAddress = status 
      ? `Laporan Situasi (${status}): ${description || '-'}${geoAddress ? ' | Lokasi: ' + geoAddress : ''}`
      : `Laporan kendala: ${description || "Link absensi bermasalah / tidak bisa diakses"}${geoAddress ? ' | Lokasi: ' + geoAddress : ''}`;

    // Add to logs with custom status and GPS coordinates
    state.attendanceLogs.unshift({
      id: "LOG-REP-" + Date.now() + "-" + Math.random().toString(36).substr(2, 4),
      workerId: worker.id,
      workerName: worker.name,
      date: todayYMD,
      time: timeStr,
      latitude: lat,
      longitude: lon,
      distance: Math.round(distance),
      address: logAddress || geoAddress || "Lokasi GPS Lapangan",
      status: logType
    });

    if (state.attendanceLogs.length > 500) {
      state.attendanceLogs = state.attendanceLogs.slice(0, 500);
    }
    writeState(state);

    // Try sending WhatsApp notification via unified Baileys module
    const waStatus = baileys.getStatus();
    let sentToAdmin = false;
    let sentToRoles = 0;

    let messageText = "";
    if (status) {
      messageText = `⚠️ *LAPORAN SITUASI ABSEN* 👷‍♂️\n\nHalo Admin / Mandor,\nKaryawan berikut melaporkan situasi absen mereka hari ini:\n\n👤 *Nama:* ${worker.name}\n🆔 *ID:* ${worker.id}\n📞 *No. WA:* ${worker.phoneNumber || '-'}\n💼 *Jabatan:* ${worker.role}\n📅 *Waktu:* ${todayYMD} ${timeStr} WIB\n\n📢 *Situasi:* *${status}*\n💬 *Alasan:* _${description || '-'}_`;
    } else {
      messageText = `⚠️ *LAPORAN KENDALA LINK ABSENSI* 👷‍♂️\n\nHalo Admin / Mandor,\nKaryawan berikut melaporkan kendala pada link absensi mereka hari ini:\n\n👤 *Nama:* ${worker.name}\n🆔 *ID:* ${worker.id}\n📞 *No. WA:* ${worker.phoneNumber || '-'}\n💼 *Jabatan:* ${worker.role}\n📅 *Waktu:* ${todayYMD} ${timeStr} WIB\n\n💬 *Kendala:* _${description || 'Terdapat kendala ketika membuka link absensi.'}_\n\n_Harap bantu verifikasi atau lakukan pencatatan kehadiran manual di dashboard admin._ 🙏`;
    }

    if (baileys.isConnected()) {
      // 1. Send to self (the logged in admin account) if possible
      if (waStatus.user?.id) {
        try {
          await baileys.sendMessage(waStatus.user.id, messageText);
          sentToAdmin = true;
        } catch (e) {
          console.error("Failed to send report to self/admin user:", e);
        }
      }

      // 2. Send to any other workers who are Admin, Mandor or Manager
      const adminWorkers = workers.filter((w: any) => 
        w.isActive && 
        w.phoneNumber && 
        (w.role?.toLowerCase().includes("admin") || 
         w.role?.toLowerCase().includes("mandor") || 
         w.role?.toLowerCase().includes("manager") || 
         w.role?.toLowerCase().includes("hr"))
      );

      for (const admin of adminWorkers) {
        try {
          await baileys.sendMessage(admin.phoneNumber, messageText);
          sentToRoles++;
        } catch (e) {
          console.error(`Failed to send report to admin/mandor worker (${admin.name}):`, e);
        }
      }
    }

    res.json({
      success: true,
      message: status 
        ? `Laporan situasi (${status}) Anda berhasil terkirim ke Admin.` 
        : "Laporan kendala berhasil terkirim dan dicatat di dashboard Admin.",
      waSent: sentToAdmin || sentToRoles > 0,
      recipients: {
        adminSelf: sentToAdmin,
        adminRolesCount: sentToRoles
      }
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Gagal memproses laporan." });
  }
});

// Endpoint to Parse Petty Cash PDF / Image
app.post("/api/parse-petty-cash", async (req, res) => {
  try {
    if (!validateAdminToken(req)) {
      return res.status(401).json({ success: false, error: "Unauthorized: Admin login required" });
    }

    const { fileBase64, fileName, mimeType } = req.body;

    if (!fileBase64) {
      return res.status(400).json({ error: "No file content provided" });
    }

    if (getGeminiApiKeys().length === 0) {
      return res.status(500).json({ 
        error: "GEMINI_API_KEY belum dikonfigurasi pada server (Render Environment / Settings > Secrets)." 
      });
    }

    const ai = getGeminiClient();
    const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, "").trim();
    const defaultMime = normalizeDocumentMimeType(cleanBase64, mimeType);
    
    const inlinePart = {
      inlineData: {
        mimeType: defaultMime,
        data: cleanBase64,
      },
    };

    const textPart = {
      text: `Analyze this field worker petty cash document (PDF/Image) and extract all transaction lines. 
The document's file name is: "${fileName}".
Strictly structure your response in Indonesian/English as specified below.
Provide a clean summary of cash inflows (In/Kredit/Penerimaan) and outflows (Out/Debet/Pengeluaran).
Ensure you capture:
1. Transaction Date (format YYYY-MM-DD or keep original if clear)
2. Description of the transaction (keterangan)
3. Category (e.g., Material, Transport, Konsumsi, Tools, Lain-lain)
4. Amount (numeric value only)
5. Worker Name (Nama Karyawan/Karyawan. If not explicitly found inside the document content, look for the worker's name in the file name "${fileName}". For example, in "10. LAPORAN DANA OPERASIONAL Bpk Suryo Pranoto - Bpk Hasby (Periode 17 - 23 Juni 2026).pdf", the worker name is "Bpk Suryo Pranoto & Bpk Hasby" or "Suryo Pranoto, Hasby". If no worker name can be found anywhere, use "Karyawan Lapangan")
6. Transaction Type: 'EXPENSE' or 'INCOME'

Also find the overall document summary if stated, such as:
- Total cash received (Total Penerimaan)
- Total cash spent (Total Pengeluaran)
- Worker/Field staff name (Check the file name "${fileName}" if the document itself doesn't mention it clearly. Do NOT leave this empty)
- Period / Month of report (Check the file name "${fileName}" for month/period if the document itself doesn't mention it clearly, e.g. "Juni 2026" or "17 - 23 Juni 2026")

Return a strict JSON response conforming exactly to this structure:
{
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "description": "Bought cement",
      "category": "Material",
      "amount": 250000,
      "worker": "Budiono",
      "type": "EXPENSE"
    }
  ],
  "summary": {
    "totalIncome": 1000000,
    "totalExpense": 250000,
    "remainingBalance": 750000,
    "workerName": "Budiono",
    "reportMonth": "Juni 2026"
  }
}
`,
    };

    console.log("Analyzing file: size =" + cleanBase64.length + " bytes, type =" + defaultMime);

    const { response, modelUsed } = await generateWithModelFallback(ai, PRIMARY_GEMINI_MODELS, {
      contents: [inlinePart, textPart],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transactions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING },
                  description: { type: Type.STRING },
                  category: { type: Type.STRING },
                  amount: { type: Type.INTEGER },
                  worker: { type: Type.STRING },
                  type: { type: Type.STRING, enum: ["EXPENSE", "INCOME"] },
                },
                required: ["date", "description", "category", "amount", "type"],
              },
            },
            summary: {
              type: Type.OBJECT,
              properties: {
                totalIncome: { type: Type.INTEGER },
                totalExpense: { type: Type.INTEGER },
                remainingBalance: { type: Type.INTEGER },
                workerName: { type: Type.STRING },
                reportMonth: { type: Type.STRING },
              },
              required: ["totalIncome", "totalExpense", "remainingBalance", "workerName", "reportMonth"],
            },
          },
          required: ["transactions", "summary"],
        },
      },
    });
    console.log(`Successfully completed document analysis using model: ${modelUsed}`);

    const resultText = response.text;
    if (!resultText) {
      throw new Error("No response received from Gemini engine");
    }

    const parsedData = JSON.parse(resultText);
    res.json(parsedData);
  } catch (error: any) {
    console.error("Gemini Parsing error:", error);
    const formatted = formatGeminiErrorMessage(error);
    res.status(formatted.status).json({ error: formatted.message, details: formatted.details });
  }
});

// Endpoint to Parse Bank Statement PDF / Image
app.post("/api/parse-bank-statement", async (req, res) => {
  try {
    if (!validateAdminToken(req)) {
      return res.status(401).json({ success: false, error: "Unauthorized: Admin login required" });
    }

    const { fileBase64, fileName, mimeType } = req.body;

    if (!fileBase64) {
      return res.status(400).json({ error: "No file content provided" });
    }

    if (getGeminiApiKeys().length === 0) {
      return res.status(500).json({ 
        error: "GEMINI_API_KEY belum dikonfigurasi pada server (Render Environment / Settings > Secrets)." 
      });
    }

    const ai = getGeminiClient();
    const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, "").trim();
    const defaultMime = normalizeDocumentMimeType(cleanBase64, mimeType);
    
    const inlinePart = {
      inlineData: {
        mimeType: defaultMime,
        data: cleanBase64,
      },
    };

    const textPart = {
      text: `Analyze this bank statement document (PDF/Image) and extract the statement details and all transaction rows.
The document's file name is: "${fileName}".
Strictly structure your response in Indonesian/English as specified below.
Ensure you capture:
1. Bank Name (e.g. BCA, MANDIRI, BRI, BNI, etc. - identify clearly)
2. Account Number / Nomor Rekening (if any)
3. Account Holder / Pemilik Rekening (if any)
4. Statement Period / Periode Rekening Koran
5. Transactions list:
   - Date (format YYYY-MM-DD or keep original if clear)
   - Description / Keterangan (description of mutasi)
   - Amount (numeric value only)
   - Type (DEBIT for money out / pengeluaran, CREDIT for money in / pemasukan)
   - Balance (the remaining balance after the transaction, numeric value only, if specified)

Also find the overall summary if stated:
- Total Debet (Pengeluaran/Debet)
- Total Kredit (Pemasukan/Kredit)
- Starting Balance (Saldo Awal)
- Ending Balance (Saldo Akhir)

Return a strict JSON response conforming exactly to this structure:
{
  "transactions": [
    {
      "date": "YYYY-MM-DD",
      "description": "TRANSFER DR BUDI",
      "amount": 500000,
      "type": "CREDIT",
      "balance": 2500000
    }
  ],
  "summary": {
    "bankName": "MANDIRI",
    "accountNumber": "1234567890",
    "accountHolder": "PT. Nusantara Mineral Sukses Abadi",
    "period": "Mei 2026",
    "totalDebit": 4500000,
    "totalCredit": 12000000,
    "startingBalance": 1000000,
    "endingBalance": 8500000
  }
}`,
    };

    console.log("Analyzing bank statement: size =" + fileBase64.length + " bytes, type =" + defaultMime);

    const { response, modelUsed } = await generateWithModelFallback(ai, PRIMARY_GEMINI_MODELS, {
      contents: [inlinePart, textPart],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transactions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING },
                  description: { type: Type.STRING },
                  amount: { type: Type.INTEGER },
                  type: { type: Type.STRING, enum: ["DEBIT", "CREDIT"] },
                  balance: { type: Type.INTEGER },
                },
                required: ["date", "description", "amount", "type"],
              },
            },
            summary: {
              type: Type.OBJECT,
              properties: {
                bankName: { type: Type.STRING },
                accountNumber: { type: Type.STRING },
                accountHolder: { type: Type.STRING },
                period: { type: Type.STRING },
                totalDebit: { type: Type.INTEGER },
                totalCredit: { type: Type.INTEGER },
                startingBalance: { type: Type.INTEGER },
                endingBalance: { type: Type.INTEGER },
              },
              required: ["bankName", "totalDebit", "totalCredit"],
            },
          },
          required: ["transactions", "summary"],
        },
      },
    });
    console.log(`Successfully completed bank statement analysis using model: ${modelUsed}`);

    const resultText = response.text;
    if (!resultText) {
      throw new Error("No response received from Gemini engine");
    }

    const parsedData = JSON.parse(resultText);
    res.json(parsedData);
  } catch (error: any) {
    console.error("Gemini Bank Statement Parsing error:", error);
    const formatted = formatGeminiErrorMessage(error);
    res.status(formatted.status).json({ error: formatted.message, details: formatted.details });
  }
});

// --- HEALTH CHECK ENDPOINT ---
app.all(["/api/health", "/api/ping", "/api/keepalive", "/health", "/ping"], (req, res) => {
  const waStatus = baileys.getStatus();
  const hasCreds = baileys.hasCredentials();

  if (hasCreds && waStatus.status === "disconnected" && !baileys.isTransitioning()) {
    baileys.init().catch((err) => console.error("Error auto-reviving Baileys on health ping:", err));
  }

  if (req.method === "HEAD") {
    return res.status(200).end();
  }

  return res.status(200).json({
    status: "ok",
    service: "Sistem Terpadu & Modul WhatsApp Baileys PT NMSA",
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    baileys: {
      status: waStatus.status,
      connectedUser: waStatus.user,
      hasCredentials: hasCreds,
    },
  });
});

// GET /api/data & GET /api/vouchers (Clean JSON endpoints for Make.com / external tools)
app.get(["/api/data", "/api/vouchers", "/api/summary"], (req, res) => {
  const state = readState();
  const allSubmissions = state.submissions || [];
  const pettyCashReports = state.pettyCashReports || [];
  const workers = (state.workers || []).map((w: any) => ({
    id: w.id,
    name: w.name,
    role: w.role,
    phoneNumber: w.phoneNumber,
    isActive: w.isActive
  }));

  const totalNominal = allSubmissions.reduce((acc: number, s: any) => acc + (Number(s.totalAmount) || Number(s.nominal) || 0), 0);
  const unpaidList = allSubmissions.filter((s: any) => s.statusPembayaran !== 'SUDAH DIBAYAR' && s.status !== 'PAID');
  const paidList = allSubmissions.filter((s: any) => s.statusPembayaran === 'SUDAH DIBAYAR' || s.status === 'PAID');

  res.json({
    company: "PT Nusantara Mineral Sukses Abadi",
    summary: {
      totalVouchers: allSubmissions.length,
      totalNominal,
      unpaidVouchersCount: unpaidList.length,
      unpaidNominal: unpaidList.reduce((acc: number, s: any) => acc + (Number(s.totalAmount) || Number(s.nominal) || 0), 0),
      paidVouchersCount: paidList.length,
      paidNominal: paidList.reduce((acc: number, s: any) => acc + (Number(s.totalAmount) || Number(s.nominal) || 0), 0),
      totalWorkers: workers.length,
      totalPettyCashReports: pettyCashReports.length
    },
    vouchers: allSubmissions.slice(0, 100).map((s: any) => ({
      id: s.id,
      kode: s.kode || s.noVoucher,
      tanggal: s.tanggal,
      perihal: s.perihal || s.keterangan,
      kepada: s.kepada || s.namaPenerima,
      totalAmount: s.totalAmount || s.nominal,
      statusPembayaran: s.statusPembayaran || (s.isPaid ? 'SUDAH DIBAYAR' : 'BELUM DIBAYAR'),
      metodePembayaran: s.metodePembayaran || s.metode,
      kategori: s.kategori
    })),
    pettyCashReports: pettyCashReports.slice(0, 50),
    workers
  });
});

// POST /api/sync-submissions (Frontend syncs all submissions, single submission, or tombstones to backend memory)
app.post("/api/sync-submissions", (req, res) => {
  try {
    const { submissions, submission, deletedId, deletedIds, clearDeletedIds } = req.body || {};
    const state = readState();
    if (!Array.isArray(state.submissions)) state.submissions = [];
    if (!Array.isArray(state.deletedSubmissionIds)) state.deletedSubmissionIds = [];

    const delSet = new Set<string>(state.deletedSubmissionIds.map((x: any) => String(x).trim()).filter(Boolean));
    if (deletedId) delSet.add(String(deletedId).trim());
    if (Array.isArray(deletedIds)) {
      deletedIds.forEach((x: any) => {
        if (x) delSet.add(String(x).trim());
      });
    }
    if (Array.isArray(clearDeletedIds)) {
      clearDeletedIds.forEach((x: any) => {
        if (x) delSet.delete(String(x).trim());
      });
    }

    if (submission && submission.id) {
      delSet.delete(String(submission.id).trim());
    }

    state.deletedSubmissionIds = Array.from(delSet).slice(-1000);
    const delLowerSet = new Set(state.deletedSubmissionIds.map((x: string) => x.toLowerCase()));

    if (Array.isArray(submissions)) {
      const map = new Map<string, any>();
      (state.submissions || []).forEach((s: any) => {
        if (s && s.id && !delLowerSet.has(String(s.id).toLowerCase().trim())) {
          map.set(String(s.id).toLowerCase().trim(), s);
        }
      });
      submissions.forEach((s: any) => {
        if (s && s.id && !delLowerSet.has(String(s.id).toLowerCase().trim())) {
          const normalized = enforceSubmissionIdFormat(s);
          const normKey = String(normalized.id).toLowerCase().trim();
          if (!delLowerSet.has(normKey)) {
            map.set(normKey, normalized);
          }
        }
      });
      state.submissions = Array.from(map.values());
      writeState(state);
      return res.json({
        success: true,
        count: state.submissions.length,
        deletedSubmissionIds: state.deletedSubmissionIds
      });
    } else if (submission && submission.id) {
      const normalized = enforceSubmissionIdFormat(submission);
      const subId = String(normalized.id).toLowerCase().trim();
      const idx = state.submissions.findIndex((s: any) => String(s.id).toLowerCase().trim() === subId);
      if (idx >= 0) {
        state.submissions[idx] = normalized;
      } else {
        state.submissions.unshift(normalized);
      }
      writeState(state);
      return res.json({
        success: true,
        id: normalized.id,
        count: state.submissions.length,
        deletedSubmissionIds: state.deletedSubmissionIds
      });
    } else if (deletedId || Array.isArray(deletedIds) || Array.isArray(clearDeletedIds)) {
      state.submissions = state.submissions.filter(
        (s: any) => s && s.id && !delLowerSet.has(String(s.id).toLowerCase().trim())
      );
      writeState(state);
      return res.json({
        success: true,
        count: state.submissions.length,
        deletedSubmissionIds: state.deletedSubmissionIds
      });
    } else {
      return res.status(400).json({ error: "Payload submissions harus berupa array atau objek submission valid." });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/sync-submissions/:id (Remove deleted voucher from data-store.json and record tombstone)
app.delete("/api/sync-submissions/:id", (req, res) => {
  try {
    const rawId = decodeURIComponent(req.params.id || "").trim();
    const targetLower = rawId.toLowerCase();
    const state = readState();
    if (!Array.isArray(state.submissions)) state.submissions = [];
    if (!Array.isArray(state.deletedSubmissionIds)) state.deletedSubmissionIds = [];

    const beforeCount = state.submissions.length;
    state.submissions = state.submissions.filter(
      (s: any) => String(s?.id || "").toLowerCase().trim() !== targetLower
    );

    const existingDel = new Set<string>(state.deletedSubmissionIds.map((x: any) => String(x).trim()).filter(Boolean));
    if (rawId) existingDel.add(rawId);
    state.deletedSubmissionIds = Array.from(existingDel).slice(-1000);

    writeState(state);
    return res.json({
      success: true,
      id: rawId,
      removed: beforeCount - state.submissions.length,
      remainingCount: state.submissions.length,
      deletedSubmissionIds: state.deletedSubmissionIds
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/drive/delete-submission-folder (Delete or trash voucher's Google Drive folder via user OAuth token or Service Account fallback)
app.post("/api/drive/delete-submission-folder", async (req, res) => {
  try {
    const authHeader = req.headers.authorization || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const { submission, accessToken: bodyToken } = req.body || {};
    const sub = submission || {};

    const tokensToTry: { token: string; source: string }[] = [];
    const clientToken = String(bodyToken || bearerToken || "").trim();
    if (clientToken) {
      tokensToTry.push({ token: clientToken, source: "client_oauth" });
    }

    try {
      const creds = getServiceAccountCredentials();
      if (creds && creds.clientEmail && creds.privateKey) {
        const saTokens = await authorizeServiceAccountJwt({
          email: creds.clientEmail,
          key: creds.privateKey,
          scopes: ["https://www.googleapis.com/auth/drive"]
        });
        if (saTokens?.access_token) {
          tokensToTry.push({ token: saTokens.access_token, source: "service_account" });
        }
      }
    } catch (saErr: any) {
      console.warn("[Drive Delete Folder] Service account fallback unavailable:", saErr?.message || saErr);
    }

    if (tokensToTry.length === 0) {
      return res.json({
        success: false,
        needsAuth: true,
        message: "Akun Google Drive belum terhubung dan Service Account server belum tersedia."
      });
    }

    const extractDriveId = (url?: string): string | null => {
      if (!url || typeof url !== "string") return null;
      const dMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (dMatch?.[1]) return dMatch[1];
      const fMatch = url.match(/\/folders\/([a-zA-Z0-9_-]+)/);
      if (fMatch?.[1]) return fMatch[1];
      const idMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
      if (idMatch?.[1]) return idMatch[1];
      return null;
    };

    const isStructuralFolderName = (name?: string): boolean => {
      const n = String(name || "").trim();
      if (!n) return true;
      const lower = n.toLowerCase();
      if (lower === "voucher-app" || lower === "my drive" || lower === "drive saya") return true;
      if (/^20\d{2}$/.test(n)) return true;
      if (/^\d{1,2}$/.test(n)) return true;
      if (/^\d{1,2}\.\s*(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)$/i.test(n)) return true;
      return false;
    };

    const rawKode = String(sub.kode || "").trim();
    const cleanKode = rawKode.replace(/[\/\\?%*:|"<>.]/g, "-");
    const vNumMatch = rawKode.match(/(\d{3,6})(?:\s*[-+]|\s*$|\s*\))/);
    const vNum = String(sub.voucherNumber || (vNumMatch ? vNumMatch[1] : "") || "").trim();
    const cleanJenis = String(sub.jenisPengajuan || (sub.isPettyCash ? "Petty Cash" : "Pengajuan")).trim().replace(/[\/\\?%*:|"<>.]/g, "");
    const cleanPenerima = String(sub.dibayarkanKepada || (sub.isPettyCash ? sub.pettyCashCustodian : "") || "Penerima").trim().replace(/[\/\\?%*:|"<>.]/g, "");

    let standardName = "";
    if (sub.isInvoice && sub.invoiceNumber) {
      const cleanInv = String(sub.invoiceNumber).trim().replace(/[\/\\?%*:|"<>.]/g, "");
      standardName = cleanKode ? `${cleanKode} - Pembayaran-${cleanInv}` : `Pembayaran-${cleanInv}`;
    } else if (cleanJenis || cleanPenerima) {
      const txBase = `Pembayaran-${cleanJenis}+${cleanPenerima}`;
      standardName = cleanKode ? `${cleanKode} - ${txBase}` : txBase;
    }
    const legacyName = cleanJenis && cleanPenerima ? `${cleanJenis} - ${cleanPenerima}` : "";

    const extraCandidates: string[] = Array.isArray(sub.folderNameCandidates) ? sub.folderNameCandidates.filter(Boolean) : [];
    const fileUrls: string[] = Array.isArray(sub.fileUrls) ? [...sub.fileUrls] : [];
    if (Array.isArray(sub.googleDriveFiles)) {
      sub.googleDriveFiles.forEach((f: any) => { if (f?.url) fileUrls.push(f.url); });
    }
    if (sub.buktiPembayaran?.url) fileUrls.push(sub.buktiPembayaran.url);
    if (sub.googleDriveFileUrl) fileUrls.push(sub.googleDriveFileUrl);

    const recipientPrefix = String(sub.dibayarkanKepada || "").trim().toLowerCase().slice(0, 5);
    const cleanKodeLower = cleanKode.toLowerCase();

    const findMatchingFoldersWithToken = async (token: string): Promise<{ folders: { id: string; name: string }[]; authFailed: boolean }> => {
      const found = new Map<string, { id: string; name: string }>();
      let authFailed = false;

      const safeDriveFetch = async (url: string) => {
        const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (resp.status === 401) authFailed = true;
        return resp;
      };

      // 1. Direct folderId
      if (sub.googleDriveFolderId) {
        try {
          const r = await safeDriveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(sub.googleDriveFolderId)}?supportsAllDrives=true&fields=id,name,mimeType,trashed`
          );
          if (r.ok) {
            const d: any = await r.json();
            if (d?.id && d.mimeType === "application/vnd.google-apps.folder" && !d.trashed && !isStructuralFolderName(d.name)) {
              found.set(d.id, { id: d.id, name: d.name });
            }
          }
        } catch (_) {}
      }

      // 2. Parent folders of attached files
      for (const u of fileUrls) {
        const fid = extractDriveId(u);
        if (!fid) continue;
        try {
          const fr = await safeDriveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fid)}?supportsAllDrives=true&fields=id,name,mimeType,parents,trashed`
          );
          if (fr.ok) {
            const fd: any = await fr.json();
            if (fd?.mimeType === "application/vnd.google-apps.folder" && !fd.trashed && !isStructuralFolderName(fd.name)) {
              found.set(fd.id, { id: fd.id, name: fd.name });
            } else if (Array.isArray(fd?.parents)) {
              for (const pid of fd.parents) {
                const pr = await safeDriveFetch(
                  `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(pid)}?supportsAllDrives=true&fields=id,name,mimeType,trashed`
                );
                if (pr.ok) {
                  const pd: any = await pr.json();
                  if (pd?.id && pd.mimeType === "application/vnd.google-apps.folder" && !pd.trashed && !isStructuralFolderName(pd.name)) {
                    found.set(pd.id, { id: pd.id, name: pd.name });
                  }
                }
              }
            }
          }
        } catch (_) {}
      }

      // 3. Search by exact candidate names & cleanKode
      const exactNames = Array.from(new Set([standardName, legacyName, ...extraCandidates].filter(Boolean)));
      for (const name of exactNames) {
        if (isStructuralFolderName(name)) continue;
        try {
          const q = `name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
          const sr = await safeDriveFetch(
            `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=20`
          );
          if (sr.ok) {
            const sd: any = await sr.json();
            (sd.files || []).forEach((f: any) => {
              if (f?.id && !isStructuralFolderName(f.name)) found.set(f.id, { id: f.id, name: f.name });
            });
          }
        } catch (_) {}
      }

      if (cleanKode && cleanKode.length >= 4 && cleanKode.toUpperCase() !== "HO") {
        try {
          const qKode = `name contains '${cleanKode.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
          const sr = await safeDriveFetch(
            `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(qKode)}&fields=files(id,name)&pageSize=20`
          );
          if (sr.ok) {
            const sd: any = await sr.json();
            (sd.files || []).forEach((f: any) => {
              if (f?.id && !isStructuralFolderName(f.name)) found.set(f.id, { id: f.id, name: f.name });
            });
          }
        } catch (_) {}
      }

      // 4. Search by numeric voucher number (e.g. 1088) verified with recipient / Pembayaran- / cleanKode
      if (vNum && vNum.length >= 3) {
        try {
          const qNum = `name contains '${vNum}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
          const sr = await safeDriveFetch(
            `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=${encodeURIComponent(qNum)}&fields=files(id,name)&pageSize=30`
          );
          if (sr.ok) {
            const sd: any = await sr.json();
            (sd.files || []).forEach((f: any) => {
              if (!f?.id || isStructuralFolderName(f.name)) return;
              const fLower = String(f.name || "").toLowerCase();
              const hasVoucherToken = new RegExp(`(^|[^0-9])${vNum}([^0-9]|$)`).test(fLower);
              if (!hasVoucherToken) return;
              const matchesKode = cleanKodeLower && cleanKodeLower.length >= 4 && fLower.includes(cleanKodeLower);
              const matchesRecipient = recipientPrefix.length >= 3 && fLower.includes(recipientPrefix);
              const matchesTxPattern = fLower.includes("pembayaran-") && (fLower.includes("bkk-") || fLower.includes("bkm-") || fLower.includes("inv-"));
              if (matchesKode || matchesRecipient || matchesTxPattern) {
                found.set(f.id, { id: f.id, name: f.name });
              }
            });
          }
        } catch (_) {}
      }

      return { folders: Array.from(found.values()), authFailed };
    };

    const deleteFolderWithToken = async (folderId: string, token: string): Promise<boolean> => {
      const delRes = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?supportsAllDrives=true`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (delRes.ok || delRes.status === 404) return true;

      const trashRes = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?supportsAllDrives=true`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ trashed: true })
      });
      return trashRes.ok || trashRes.status === 404;
    };

    const deletedFolders: { id: string; name: string; via: string }[] = [];
    let anyAuthFailed = false;
    let foundAnyCandidate = false;

    for (const entry of tokensToTry) {
      const { folders, authFailed } = await findMatchingFoldersWithToken(entry.token);
      if (authFailed) anyAuthFailed = true;
      if (folders.length === 0) continue;

      foundAnyCandidate = true;
      for (const folder of folders) {
        if (deletedFolders.some((df) => df.id === folder.id)) continue;
        let removed = await deleteFolderWithToken(folder.id, entry.token);
        if (!removed) {
          // Try deleting with any remaining tokens (e.g., Service Account or user OAuth)
          for (const alt of tokensToTry) {
            if (alt.token === entry.token) continue;
            removed = await deleteFolderWithToken(folder.id, alt.token);
            if (removed) {
              deletedFolders.push({ ...folder, via: alt.source });
              break;
            }
          }
        } else {
          deletedFolders.push({ ...folder, via: entry.source });
        }
      }
      if (deletedFolders.length > 0) break;
    }

    if (deletedFolders.length > 0) {
      return res.json({
        success: true,
        deletedCount: deletedFolders.length,
        folderName: deletedFolders.map((f) => f.name).join(", "),
        deletedFolders,
        message: `Folder Google Drive "${deletedFolders[0].name}"${deletedFolders.length > 1 ? ` (+${deletedFolders.length - 1} folder duplikat)` : ""} berhasil dihapus.`
      });
    }

    return res.json({
      success: false,
      needsAuth: anyAuthFailed && !foundAnyCandidate,
      message: foundAnyCandidate
        ? "Folder ditemukan di Google Drive, tetapi izin akun/Service Account saat ini tidak diizinkan menghapus folder tersebut."
        : "Folder Google Drive tidak ditemukan atau sudah terhapus sebelumnya."
    });
  } catch (err: any) {
    console.error("[Drive Delete Folder Error]:", err);
    return res.status(500).json({ success: false, error: err?.message || String(err) });
  }
});

// GET /api/submissions/:id (Fetch single submission for public share-view / voucher)
app.get(["/api/submissions/:id", "/api/submissions/single"], (req, res) => {
  try {
    const id = req.params?.id || req.query?.id || req.query?.kode;
    const cleanId = String(id || "").toLowerCase().trim();
    const state = readState();
    const sub = (state.submissions || []).find((s: any) => 
      String(s.id || "").toLowerCase().trim() === cleanId ||
      String(s.kode || "").toLowerCase().trim() === cleanId
    );

    if (sub) {
      return res.json({ success: true, submission: sub });
    }
    return res.status(404).json({ success: false, error: "Transaksi tidak ditemukan di penyimpanan server." });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/internal-memos (Fetch all saved internal memos)
app.get("/api/internal-memos", (req, res) => {
  try {
    const state = readState();
    return res.json({ success: true, memos: state.internalMemos || [] });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/internal-memos (Save single memo or sync batch of memos)
app.post("/api/internal-memos", (req, res) => {
  try {
    const { memo, memos } = req.body;
    const state = readState();
    if (!state.internalMemos) state.internalMemos = [];

    if (Array.isArray(memos)) {
      const map = new Map();
      (state.internalMemos || []).forEach((m: any) => { if (m && m.id) map.set(m.id, m); });
      memos.forEach((m: any) => { if (m && m.id) map.set(m.id, m); });
      const mergedList = Array.from(map.values());
      mergedList.sort((a: any, b: any) => {
        const seqA = parseInt(String(a.nomorMemo || '').replace(/\D+/g, ''), 10) || 0;
        const seqB = parseInt(String(b.nomorMemo || '').replace(/\D+/g, ''), 10) || 0;
        if (seqA !== seqB) return seqB - seqA;
        return new Date(b.tanggal || b.createdAt || 0).getTime() - new Date(a.tanggal || a.createdAt || 0).getTime();
      });
      state.internalMemos = mergedList;
      writeState(state);
      return res.json({ success: true, count: state.internalMemos.length });
    } else if (memo && memo.id) {
      const idx = state.internalMemos.findIndex((m: any) => m.id === memo.id);
      if (idx >= 0) {
        state.internalMemos[idx] = memo;
      } else {
        state.internalMemos.unshift(memo);
      }
      state.internalMemos.sort((a: any, b: any) => {
        const seqA = parseInt(String(a.nomorMemo || '').replace(/\D+/g, ''), 10) || 0;
        const seqB = parseInt(String(b.nomorMemo || '').replace(/\D+/g, ''), 10) || 0;
        if (seqA !== seqB) return seqB - seqA;
        return new Date(b.tanggal || b.createdAt || 0).getTime() - new Date(a.tanggal || a.createdAt || 0).getTime();
      });
      writeState(state);
      return res.json({ success: true, memo });
    } else {
      return res.status(400).json({ error: "Payload harus berisi memo atau memos." });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/internal-memos/:id (Delete memo from backend state)
app.delete("/api/internal-memos/:id", (req, res) => {
  try {
    const { id } = req.params;
    const state = readState();
    state.internalMemos = (state.internalMemos || []).filter((m: any) => m.id !== id);
    writeState(state);
    return res.json({ success: true, id });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Helper to determine weekday in Jakarta timezone ("Sunday"=0, "Saturday"=6, etc.)
function getJakartaDayOfWeek(dateStr: string): number {
  const parts = dateStr.split("-").map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0));
  const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    weekday: "long"
  });
  const dayName = weekdayFormatter.format(d);
  if (dayName === "Sunday") return 0;
  if (dayName === "Monday") return 1;
  if (dayName === "Tuesday") return 2;
  if (dayName === "Wednesday") return 3;
  if (dayName === "Thursday") return 4;
  if (dayName === "Friday") return 5;
  if (dayName === "Saturday") return 6;
  return d.getDay();
}

// Persistent & memory cache for Indonesian Holidays (rolling 2-year ahead auto-detection)
const HOLIDAYS_CACHE_FILE = process.env.VERCEL
  ? path.join("/tmp", "holidays-cache.json")
  : path.join(process.cwd(), "holidays-cache.json");

const HOLIDAY_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // Refresh every 30 days automatically (or immediately when a future year is missing)

interface ServerHolidaysCache {
  holidays: Record<string, string>; // YYYY-MM-DD -> Indonesian name
  fetchedAt: number;
  fetchedAtIso: string;
  coveredYears: number[];
  officialYears: number[];
  sources: string[];
}

let serverHolidaysCache: ServerHolidaysCache | null = null;
let holidaysFetchInFlight: Promise<ServerHolidaysCache> | null = null;

// Fallback list of major national holidays in Indonesia (Multi-Year 2025-2030 & perpetual fixed dates)
const FIXED_ANNUAL_HOLIDAYS: Record<string, string> = {
  "01-01": "Tahun Baru Masehi",
  "05-01": "Hari Buruh Internasional",
  "06-01": "Hari Lahir Pancasila",
  "08-17": "Hari Kemerdekaan Republik Indonesia",
  "12-25": "Hari Raya Natal",
};

const OFFICIAL_BUILTIN_YEARS = new Set([2025, 2026, 2027]);

const FALLBACK_HOLIDAYS: Record<string, string> = {
  // 2025 (SKB 3 Menteri Resmi)
  "2025-01-01": "Tahun Baru 2025 Masehi",
  "2025-01-27": "Isra Mikraj Nabi Muhammad SAW",
  "2025-01-28": "Cuti Bersama Tahun Baru Imlek 2576 Kongzili",
  "2025-01-29": "Tahun Baru Imlek 2576 Kongzili",
  "2025-03-28": "Cuti Bersama Hari Suci Nyepi (Tahun Baru Saka 1947)",
  "2025-03-29": "Hari Suci Nyepi (Tahun Baru Saka 1947)",
  "2025-03-31": "Hari Raya Idul Fitri 1446 Hijriah",
  "2025-04-01": "Hari Raya Idul Fitri 1446 Hijriah",
  "2025-04-02": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-03": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-04": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-07": "Cuti Bersama Hari Raya Idul Fitri 1446 H",
  "2025-04-18": "Wafat Yesus Kristus",
  "2025-04-20": "Kebangkitan Yesus Kristus (Paskah)",
  "2025-05-01": "Hari Buruh Internasional",
  "2025-05-12": "Hari Raya Waisak 2569 BE",
  "2025-05-13": "Cuti Bersama Hari Raya Waisak 2569 BE",
  "2025-05-29": "Kenaikan Yesus Kristus",
  "2025-05-30": "Cuti Bersama Kenaikan Yesus Kristus",
  "2025-06-01": "Hari Lahir Pancasila",
  "2025-06-06": "Hari Raya Idul Adha 1446 Hijriah",
  "2025-06-09": "Cuti Bersama Hari Raya Idul Adha 1446 H",
  "2025-06-27": "Tahun Baru Islam 1447 Hijriah",
  "2025-08-17": "Proklamasi Kemerdekaan RI Ke-80",
  "2025-09-05": "Maulid Nabi Muhammad SAW",
  "2025-12-25": "Kelahiran Yesus Kristus (Hari Raya Natal)",
  "2025-12-26": "Cuti Bersama Kelahiran Yesus Kristus (Natal)",
  // 2026 (SKB 3 Menteri Resmi)
  "2026-01-01": "Tahun Baru 2026 Masehi",
  "2026-01-16": "Isra Mikraj Nabi Muhammad SAW",
  "2026-02-16": "Cuti Bersama Tahun Baru Imlek 2577 Kongzili",
  "2026-02-17": "Tahun Baru Imlek 2577 Kongzili",
  "2026-03-18": "Cuti Bersama Hari Suci Nyepi (Tahun Baru Saka 1948)",
  "2026-03-19": "Hari Suci Nyepi (Tahun Baru Saka 1948)",
  "2026-03-20": "Cuti Bersama Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-21": "Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-22": "Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-23": "Cuti Bersama Hari Raya Idulfitri 1447 Hijriah",
  "2026-03-24": "Cuti Bersama Hari Raya Idulfitri 1447 Hijriah",
  "2026-04-03": "Wafat Yesus Kristus (Jumat Agung)",
  "2026-04-05": "Kebangkitan Yesus Kristus (Paskah)",
  "2026-05-01": "Hari Buruh Internasional",
  "2026-05-14": "Kenaikan Yesus Kristus",
  "2026-05-15": "Cuti Bersama Kenaikan Yesus Kristus",
  "2026-05-27": "Hari Raya Iduladha 1447 Hijriah",
  "2026-05-28": "Cuti Bersama Hari Raya Iduladha 1447 Hijriah",
  "2026-05-31": "Hari Raya Waisak 2570 BE",
  "2026-06-01": "Hari Lahir Pancasila",
  "2026-06-16": "Tahun Baru Islam 1 Muharam 1448 Hijriah",
  "2026-08-17": "Proklamasi Kemerdekaan RI Ke-81",
  "2026-08-25": "Maulid Nabi Muhammad SAW",
  "2026-12-24": "Cuti Bersama Kelahiran Yesus Kristus (Natal)",
  "2026-12-25": "Kelahiran Yesus Kristus (Hari Raya Natal)",
  // 2027 (SKB 3 Menteri Resmi)
  "2027-01-01": "Tahun Baru 2027 Masehi",
  "2027-01-05": "Isra Mikraj Nabi Muhammad SAW 1448 H",
  "2027-02-05": "Cuti Bersama Tahun Baru Imlek 2578 Kongzili",
  "2027-02-06": "Tahun Baru Imlek 2578 Kongzili",
  "2027-03-08": "Hari Suci Nyepi (Tahun Baru Saka 1949)",
  "2027-03-09": "Cuti Bersama Hari Raya Idulfitri 1448 H",
  "2027-03-10": "Hari Raya Idulfitri 1448 Hijriah",
  "2027-03-11": "Hari Raya Idulfitri 1448 Hijriah",
  "2027-03-12": "Cuti Bersama Hari Raya Idulfitri 1448 H",
  "2027-03-15": "Cuti Bersama Hari Raya Idulfitri 1448 H",
  "2027-03-25": "Cuti Bersama Wafat Yesus Kristus",
  "2027-03-26": "Wafat Yesus Kristus",
  "2027-03-28": "Kebangkitan Yesus Kristus (Paskah)",
  "2027-05-01": "Hari Buruh Internasional",
  "2027-05-06": "Kenaikan Yesus Kristus",
  "2027-05-17": "Hari Raya Iduladha 1448 Hijriah",
  "2027-05-18": "Cuti Bersama Hari Raya Iduladha 1448 H",
  "2027-05-19": "Cuti Bersama Hari Raya Waisak 2571 BE",
  "2027-05-20": "Hari Raya Waisak 2571 BE",
  "2027-06-01": "Hari Lahir Pancasila",
  "2027-06-06": "Tahun Baru Islam 1 Muharam 1449 H",
  "2027-08-15": "Maulid Nabi Muhammad SAW",
  "2027-08-17": "Proklamasi Kemerdekaan RI Ke-82",
  "2027-12-24": "Cuti Bersama Kelahiran Yesus Kristus (Natal)",
  "2027-12-25": "Kelahiran Yesus Kristus (Hari Raya Natal)",
  "2027-12-26": "Isra Mikraj Nabi Muhammad SAW 1449 H",
  // 2028
  "2028-01-01": "Tahun Baru 2028 Masehi",
  "2028-01-26": "Tahun Baru Imlek 2579 Kongzili",
  "2028-02-23": "Isra Mikraj Nabi Muhammad SAW",
  "2028-02-28": "Hari Raya Idul Fitri 1449 Hijriah",
  "2028-02-29": "Hari Raya Idul Fitri 1449 Hijriah",
  "2028-03-17": "Hari Suci Nyepi Tahun Baru Saka 1950",
  "2028-04-14": "Wafat Yesus Kristus",
  "2028-05-01": "Hari Buruh Internasional",
  "2028-05-09": "Hari Raya Waisak 2572 BE",
  "2028-05-25": "Kenaikan Yesus Kristus",
  "2028-06-01": "Hari Lahir Pancasila",
  "2028-06-05": "Hari Raya Idul Adha 1449 Hijriah",
  "2028-06-25": "Tahun Baru Islam 1450 Hijriah",
  "2028-08-17": "Hari Kemerdekaan Republik Indonesia",
  "2028-09-03": "Maulid Nabi Muhammad SAW",
  "2028-12-25": "Hari Raya Natal",
  // 2029
  "2029-01-01": "Tahun Baru 2029 Masehi",
  "2029-02-13": "Tahun Baru Imlek 2580 Kongzili",
  "2029-02-16": "Hari Raya Idul Fitri 1450 Hijriah",
  "2029-02-17": "Hari Raya Idul Fitri 1450 Hijriah",
  "2029-03-15": "Hari Suci Nyepi Tahun Baru Saka 1951",
  "2029-03-30": "Wafat Yesus Kristus",
  "2029-05-01": "Hari Buruh Internasional",
  "2029-05-10": "Kenaikan Yesus Kristus",
  "2029-05-27": "Hari Raya Waisak 2573 BE",
  "2029-05-25": "Hari Raya Idul Adha 1450 Hijriah",
  "2029-06-01": "Hari Lahir Pancasila",
  "2029-06-14": "Tahun Baru Islam 1451 Hijriah",
  "2029-08-17": "Hari Kemerdekaan Republik Indonesia",
  "2029-08-23": "Maulid Nabi Muhammad SAW",
  "2029-12-25": "Hari Raya Natal",
  // 2030
  "2030-01-01": "Tahun Baru 2030 Masehi",
  "2030-02-02": "Tahun Baru Imlek 2581 Kongzili",
  "2030-02-05": "Hari Raya Idul Fitri 1451 Hijriah",
  "2030-02-06": "Hari Raya Idul Fitri 1451 Hijriah",
  "2030-03-05": "Hari Suci Nyepi Tahun Baru Saka 1952",
  "2030-04-19": "Wafat Yesus Kristus",
  "2030-05-01": "Hari Buruh Internasional",
  "2030-05-30": "Kenaikan Yesus Kristus",
  "2030-06-01": "Hari Lahir Pancasila",
  "2030-08-17": "Hari Kemerdekaan Republik Indonesia",
  "2030-12-25": "Hari Raya Natal",
};

function normalizeHolidayDateKey(rawKey: string): string | null {
  const clean = String(rawKey || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  if (/^\d{8}$/.test(clean)) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
  }
  const m = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }
  return null;
}

function getJakartaCurrentYear(): number {
  const ds = getJakartaDateStr();
  const y = Number(ds.slice(0, 4));
  return Number.isFinite(y) && y >= 2020 ? y : new Date().getFullYear();
}

function loadServerHolidaysCacheFromDisk(): ServerHolidaysCache | null {
  if (serverHolidaysCache) return serverHolidaysCache;
  try {
    if (fs.existsSync(HOLIDAYS_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HOLIDAYS_CACHE_FILE, "utf-8"));
      if (parsed && typeof parsed.holidays === "object" && parsed.holidays !== null) {
        serverHolidaysCache = {
          holidays: parsed.holidays,
          fetchedAt: Number(parsed.fetchedAt || 0),
          fetchedAtIso: String(parsed.fetchedAtIso || ""),
          coveredYears: Array.isArray(parsed.coveredYears) ? parsed.coveredYears.map(Number).filter(Number.isFinite) : [],
          officialYears: Array.isArray(parsed.officialYears) ? parsed.officialYears.map(Number).filter(Number.isFinite) : [],
          sources: Array.isArray(parsed.sources) ? parsed.sources.map(String) : [],
        };
        return serverHolidaysCache;
      }
    }
  } catch (err) {
    console.warn("Unable to read holidays-cache.json:", err);
  }
  return null;
}

function saveServerHolidaysCacheToDisk(cache: ServerHolidaysCache): void {
  serverHolidaysCache = cache;
  try {
    fs.writeFileSync(HOLIDAYS_CACHE_FILE, JSON.stringify(cache, null, 2), "utf-8");
  } catch (err) {
    console.warn("Unable to write holidays-cache.json:", err);
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "PTNusantaraMineralSuksesAbadi/1.0" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseGuangreiCalendar(raw: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    const ymd = normalizeHolidayDateKey(k);
    if (!ymd || !v || typeof v !== "object") continue;
    const entry = v as any;
    const isHolidayFlag = entry.holiday === true || entry.is_national_holiday === true;
    const summaryRaw = Array.isArray(entry.summary)
      ? entry.summary.filter(Boolean).join(" / ")
      : typeof entry.summary === "string"
      ? entry.summary
      : typeof entry.name === "string"
      ? entry.name
      : "";
    const cleanName = String(summaryRaw || "").trim();
    if (!cleanName) continue;
    const isCuti = cleanName.toLowerCase().includes("cuti bersama");
    if (isHolidayFlag || isCuti) {
      out[ymd] = cleanName;
    }
  }
  return out;
}

function parseHolidayArrayApi(raw: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const ymd = normalizeHolidayDateKey(item.holiday_date || item.date || "");
    const cleanName = String(item.holiday_name || item.name || item.description || "").trim();
    if (!ymd || !cleanName) continue;
    const isCuti = cleanName.toLowerCase().includes("cuti bersama");
    const isNat = item.is_national_holiday !== false;
    if (isNat || isCuti) {
      out[ymd] = cleanName;
    }
  }
  return out;
}

async function fetchIndonesianHolidays(options?: {
  force?: boolean;
  fromYear?: number;
  toYear?: number;
}): Promise<ServerHolidaysCache> {
  const now = Date.now();
  const currentYear = getJakartaCurrentYear();
  const startYear = Math.min(options?.fromYear || currentYear, currentYear);
  const endYear = Math.max(options?.toYear || currentYear + 2, currentYear + 2);
  const requiredYears: number[] = [];
  for (let y = startYear; y <= endYear; y++) requiredYears.push(y);

  const existing = loadServerHolidaysCacheFromDisk();
  const isFresh =
    existing &&
    now - existing.fetchedAt < HOLIDAY_CACHE_TTL_MS &&
    requiredYears.every((y) => existing.coveredYears.includes(y));

  if (!options?.force && isFresh && existing) {
    return existing;
  }

  if (holidaysFetchInFlight) {
    return holidaysFetchInFlight;
  }

  holidaysFetchInFlight = (async () => {
    const mergedOnline: Record<string, string> = { ...(existing?.holidays || {}) };
    const sources: string[] = [];
    const officialYearCount = new Map<number, number>();

    const recordHoliday = (ymd: string, name: string) => {
      const y = Number(ymd.slice(0, 4));
      if (!Number.isFinite(y)) return;
      mergedOnline[ymd] = name;
      officialYearCount.set(y, (officialYearCount.get(y) || 0) + 1);
    };

    // 1. Primary source: GitHub guangrei/Json-Indonesia-holidays (covers multi-year + Cuti Bersama)
    const guangreiRaw = await fetchJsonWithTimeout(
      "https://raw.githubusercontent.com/guangrei/Json-Indonesia-holidays/master/calendar.json",
      7000
    );
    if (guangreiRaw) {
      const parsed = parseGuangreiCalendar(guangreiRaw);
      const count = Object.keys(parsed).length;
      if (count > 0) {
        Object.entries(parsed).forEach(([ymd, name]) => recordHoliday(ymd, name));
        sources.push("github-indonesia-holidays");
      }
    }

    // 2. Per-year rolling window sources for currentYear .. currentYear + 2 (and any requested year)
    const targetYears = new Set<number>([...requiredYears, currentYear + 1, currentYear + 2]);
    let usedApiHarilibur = false;
    let usedLiburDeno = false;

    for (const year of Array.from(targetYears).sort((a, b) => a - b)) {
      if (year < 2020 || year > 2045) continue;
      // Only query api-harilibur / libur.deno.dev when year has < 8 entries or force refresh
      const needYearFetch = Boolean(options?.force) || (officialYearCount.get(year) || 0) < 8;
      if (!needYearFetch) continue;

      const apiRaw = await fetchJsonWithTimeout(
        `https://api-harilibur.vercel.app/api?year=${year}`,
        6000
      );
      const parsedApi = parseHolidayArrayApi(apiRaw);
      if (Object.keys(parsedApi).length > 0) {
        Object.entries(parsedApi).forEach(([ymd, name]) => recordHoliday(ymd, name));
        usedApiHarilibur = true;
      }

      if ((officialYearCount.get(year) || 0) < 8) {
        const denoRaw = await fetchJsonWithTimeout(
          `https://libur.deno.dev/api?year=${year}`,
          6000
        );
        const parsedDeno = parseHolidayArrayApi(denoRaw);
        if (Object.keys(parsedDeno).length > 0) {
          Object.entries(parsedDeno).forEach(([ymd, name]) => {
            if (!mergedOnline[ymd]) recordHoliday(ymd, name);
          });
          usedLiburDeno = true;
        }
      }
    }

    if (usedApiHarilibur) sources.push("api-harilibur");
    if (usedLiburDeno) sources.push("libur-deno");

    // Recompute years that actually have >= 8 national/cuti entries from online sources
    const yearTotals = new Map<number, number>();
    Object.keys(mergedOnline).forEach((ymd) => {
      const y = Number(ymd.slice(0, 4));
      if (Number.isFinite(y)) yearTotals.set(y, (yearTotals.get(y) || 0) + 1);
    });

    const officialYears = Array.from(yearTotals.entries())
      .filter(([, count]) => count >= 8)
      .map(([y]) => y)
      .sort((a, b) => a - b);

    const coveredYearsSet = new Set<number>([...officialYears, ...OFFICIAL_BUILTIN_YEARS, ...requiredYears]);
    const finalSources = sources.length > 0 ? sources : existing?.sources || ["builtin-skb"];

    const updated: ServerHolidaysCache = {
      holidays: mergedOnline,
      fetchedAt: sources.length > 0 ? now : existing?.fetchedAt || now,
      fetchedAtIso: sources.length > 0 ? new Date(now).toISOString() : existing?.fetchedAtIso || new Date(now).toISOString(),
      coveredYears: Array.from(coveredYearsSet).sort((a, b) => a - b),
      officialYears: Array.from(new Set([...officialYears, ...OFFICIAL_BUILTIN_YEARS])).sort((a, b) => a - b),
      sources: finalSources,
    };

    if (sources.length > 0 || !existing) {
      saveServerHolidaysCacheToDisk(updated);
      console.log(
        `[Holidays] Auto-sync complete: ${Object.keys(updated.holidays).length} dates | official years: ${updated.officialYears.join(", ")} | sources: ${updated.sources.join(", ")}`
      );
    }

    return updated;
  })()
    .catch((err) => {
      console.error("[Holidays] Failed to fetch dynamically, using fallback:", err);
      return (
        existing || {
          holidays: {},
          fetchedAt: now,
          fetchedAtIso: new Date(now).toISOString(),
          coveredYears: Array.from(OFFICIAL_BUILTIN_YEARS).sort((a, b) => a - b),
          officialYears: Array.from(OFFICIAL_BUILTIN_YEARS).sort((a, b) => a - b),
          sources: ["builtin-skb"],
        }
      );
    })
    .finally(() => {
      holidaysFetchInFlight = null;
    });

  return holidaysFetchInFlight;
}

function buildMergedHolidaysPayload(
  cache: ServerHolidaysCache,
  fromYear: number,
  toYear: number
): Record<string, string> {
  const result: Record<string, string> = {};
  const addEntry = (ymd: string, name: string, sourcePriority: "builtin" | "online") => {
    const y = Number(ymd.slice(0, 4));
    if (!Number.isFinite(y) || y < fromYear || y > toYear) return;
    if (OFFICIAL_BUILTIN_YEARS.has(y)) {
      // Keep official SKB 3 Menteri wording for 2025-2027, while letting online add newly announced dates
      if (sourcePriority === "builtin" || !result[ymd]) {
        result[ymd] = name;
      }
    } else {
      // For future years (2028+), prefer live online SKB data over static estimates
      if (sourcePriority === "online" || !result[ymd]) {
        result[ymd] = name;
      }
    }
  };

  Object.entries(FALLBACK_HOLIDAYS).forEach(([ymd, name]) => addEntry(ymd, name, "builtin"));
  Object.entries(cache.holidays || {}).forEach(([ymd, name]) => addEntry(ymd, name, "online"));

  for (let y = fromYear; y <= toYear; y++) {
    Object.entries(FIXED_ANNUAL_HOLIDAYS).forEach(([mmdd, name]) => {
      const ymd = `${y}-${mmdd}`;
      if (!result[ymd]) result[ymd] = name;
    });
  }

  return result;
}

// Kick off non-blocking background warm-up and gentle daily rolling check (actual network fetch only if > 30 days old or new year enters the 2-year window)
setTimeout(() => {
  fetchIndonesianHolidays().catch(() => {});
}, 3000);
setInterval(() => {
  fetchIndonesianHolidays().catch(() => {});
}, 24 * 60 * 60 * 1000);

// Returns { isBlocked: boolean; reason: string | null }
async function checkIsHolidayOrWeekend(dateStr: string): Promise<{ isBlocked: boolean; reason: string | null }> {
  const dayOfWeek = getJakartaDayOfWeek(dateStr);
  if (dayOfWeek === 0) {
    return { isBlocked: true, reason: "Hari Minggu (Akhir Pekan)" };
  }
  if (dayOfWeek === 6) {
    return { isBlocked: true, reason: "Hari Sabtu (Akhir Pekan)" };
  }

  const normalizedDate = normalizeHolidayDateKey(dateStr) || dateStr;
  const targetYear = Number(normalizedDate.slice(0, 4));
  const isOfficialYear = OFFICIAL_BUILTIN_YEARS.has(targetYear);

  // Check verified built-in SKB 3 Menteri first for 2025-2027
  if (isOfficialYear && FALLBACK_HOLIDAYS[normalizedDate]) {
    return { isBlocked: true, reason: `Hari Libur Nasional: ${FALLBACK_HOLIDAYS[normalizedDate]}` };
  }

  // Check dynamically auto-synced online calendar (covers rolling 2+ years ahead)
  const cache = await fetchIndonesianHolidays({
    fromYear: Number.isFinite(targetYear) ? targetYear : undefined,
    toYear: Number.isFinite(targetYear) ? targetYear : undefined,
  });
  if (cache.holidays[normalizedDate]) {
    return { isBlocked: true, reason: `Hari Libur Nasional: ${cache.holidays[normalizedDate]}` };
  }

  // Check static multi-year fallback map
  if (FALLBACK_HOLIDAYS[normalizedDate]) {
    return { isBlocked: true, reason: `Hari Libur Nasional: ${FALLBACK_HOLIDAYS[normalizedDate]}` };
  }

  // Check fixed annual recurring holidays (MM-DD for endless future years)
  const monthDay = normalizedDate.slice(5);
  if (FIXED_ANNUAL_HOLIDAYS[monthDay]) {
    return { isBlocked: true, reason: `Hari Libur Nasional: ${FIXED_ANNUAL_HOLIDAYS[monthDay]}` };
  }

  return { isBlocked: false, reason: null };
}

// GET /api/holidays (Returns auto-synced Indonesian holidays for rolling 2-year ahead window or requested range)
app.get("/api/holidays", async (req, res) => {
  try {
    const currentYear = getJakartaCurrentYear();
    const rawFrom = Number(req.query.from);
    const rawTo = Number(req.query.to);
    const force = req.query.force === "1" || req.query.force === "true";

    const fromYear = Number.isFinite(rawFrom) && rawFrom >= 2020 && rawFrom <= 2045 ? Math.floor(rawFrom) : currentYear - 1;
    const toYear = Number.isFinite(rawTo) && rawTo >= fromYear && rawTo <= 2045 ? Math.floor(rawTo) : currentYear + 2;

    const cache = await fetchIndonesianHolidays({ force, fromYear, toYear });
    const holidays = buildMergedHolidaysPayload(cache, fromYear, toYear);

    // Filter online-detected official years (>= 8 entries in raw cache)
    const onlineYearCounts: Record<number, number> = {};
    Object.keys(cache.holidays || {}).forEach((ymd) => {
      const y = Number(ymd.slice(0, 4));
      if (Number.isFinite(y)) onlineYearCounts[y] = (onlineYearCounts[y] || 0) + 1;
    });
    const onlineOfficialYears = Object.entries(onlineYearCounts)
      .filter(([, count]) => count >= 8)
      .map(([y]) => Number(y))
      .sort((a, b) => a - b);

    res.json({
      holidays,
      rawOnlineHolidays: cache.holidays,
      fetchedAt: cache.fetchedAtIso,
      nextAutoCheckAt: new Date(cache.fetchedAt + HOLIDAY_CACHE_TTL_MS).toISOString(),
      rollingWindow: { startYear: currentYear, endYear: currentYear + 2 },
      coveredYears: cache.coveredYears,
      officialYears: cache.officialYears,
      onlineOfficialYears,
      sources: cache.sources,
      totalDates: Object.keys(holidays).length,
    });
  } catch (err: any) {
    console.error("/api/holidays error:", err);
    res.status(500).json({ error: "Gagal memuat daftar hari libur nasional." });
  }
});

// GET /api/holidays/status (Lightweight status check without forcing upstream fetch)
app.get("/api/holidays/status", (_req, res) => {
  const currentYear = getJakartaCurrentYear();
  const cache = loadServerHolidaysCacheFromDisk();
  res.json({
    fetchedAt: cache?.fetchedAtIso || null,
    nextAutoCheckAt: cache ? new Date(cache.fetchedAt + HOLIDAY_CACHE_TTL_MS).toISOString() : null,
    rollingWindow: { startYear: currentYear, endYear: currentYear + 2 },
    coveredYears: cache?.coveredYears || Array.from(OFFICIAL_BUILTIN_YEARS),
    officialYears: cache?.officialYears || Array.from(OFFICIAL_BUILTIN_YEARS),
    sources: cache?.sources || ["builtin-skb"],
    totalCachedOnlineDates: Object.keys(cache?.holidays || {}).length,
  });
});

// GET /api/check-holiday (Check if a given date YYYY-MM-DD is holiday or weekend)
app.get("/api/check-holiday", async (req, res) => {
  const dateStr = (req.query.date as string) || getJakartaDateStr();
  const holidayCheck = await checkIsHolidayOrWeekend(dateStr);
  res.json({
    date: dateStr,
    isHoliday: holidayCheck.isBlocked,
    reason: holidayCheck.reason
  });
});

// Scheduling & cron endpoints are handled inside server/whatsappBaileys.ts mounted at /api/baileys.

// ==========================================
// DYNAMIC SHARE IMAGE & OPEN GRAPH PREVIEW
// ==========================================
function escapeXml(unsafe: string): string {
  return String(unsafe || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function terbilangServer(nominal: number): string {
  if (!nominal || nominal === 0) return "Nol Rupiah";
  const angka = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
  function eja(n: number): string {
    n = Math.floor(Math.abs(n));
    if (n < 12) return " " + angka[n];
    if (n < 20) return eja(n - 10) + " Belas";
    if (n < 100) return eja(Math.floor(n / 10)) + " Puluh" + eja(n % 10);
    if (n < 200) return " Seratus" + eja(n - 100);
    if (n < 1000) return eja(Math.floor(n / 100)) + " Ratus" + eja(n % 100);
    if (n < 2000) return " Seribu" + eja(n - 1000);
    if (n < 1000000) return eja(Math.floor(n / 1000)) + " Ribu" + eja(n % 1000);
    if (n < 1000000000) return eja(Math.floor(n / 1000000)) + " Juta" + eja(n % 1000000);
    if (n < 1000000000000) return eja(Math.floor(n / 1000000000)) + " Miliar" + eja(n % 1000000000);
    return eja(Math.floor(n / 1000000000000)) + " Triliun" + eja(n % 1000000000000);
  }
  return (eja(nominal).trim() + " Rupiah").replace(/\s+/g, " ");
}

function formatIndoDateServer(dateStr?: string): string {
  if (!dateStr) return "-";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    const months = [
      "Januari", "Februari", "Maret", "April", "Mei", "Juni",
      "Juli", "Agustus", "September", "Oktober", "November", "Desember"
    ];
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  } catch {
    return String(dateStr);
  }
}

app.get("/api/share-image", async (req, res) => {
  try {
    const id = String(req.query.id || "").trim();
    const cleanId = id.toLowerCase();
    const state = readState();
    const sub = (state.submissions || []).find((s: any) => 
      String(s.id || "").toLowerCase() === cleanId ||
      String(s.kode || "").toLowerCase() === cleanId ||
      (req.query.kode && String(s.kode || "").toLowerCase() === String(req.query.kode).toLowerCase())
    );

    const jenis = (sub?.jenisPengajuan || req.query.transaksi || "Dokumen Transaksi").toString();
    const kode = (sub?.kode || req.query.kode || (id ? `DOC-${id.slice(0, 8).toUpperCase()}` : "DOC-TX")).toString();
    const kepada = (sub?.dibayarkanKepada || req.query.kepada || "Pihak Terkait").toString();
    const rawDate = (sub?.tanggal || req.query.tanggal || new Date().toISOString().split("T")[0]).toString();
    const tanggal = formatIndoDateServer(rawDate);
    const dibayarkanDengan = (sub?.dibayarkanDengan || req.query.bayar || "Cek/Transfer").toString();
    const companyIdHint = String(sub?.companyId || req.query.companyId || "").trim().toLowerCase();
    const isNhShare = companyIdHint === "nh" || /\/NH\/|-NH|NH-/i.test(kode);
    const companyDisplayName = String(
      sub?.companyName ||
      req.query.companyName ||
      (isNhShare ? "PT. NUSANTARA HALID" : "PT NUSANTARA MINERAL SUKSES ABADI")
    ).trim().toUpperCase();
    const companyMonogram = isNhShare
      ? "NH"
      : companyDisplayName
          .replace(/^PT\.?\s+/i, "")
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w: string) => w[0])
          .join("")
          .slice(0, 2) || "N";

    // Parse items list
    let itemsList: Array<{ item: string; total: number; volume?: string }> = [];
    if (Array.isArray(sub?.items) && sub.items.length > 0) {
      itemsList = sub.items.map((it: any) => ({
        item: String(it.item || it.nama || jenis),
        total: Number(it.total) || Number(it.nominal) || 0,
        volume: String(it.jumlahVolume || it.volume || "-")
      }));
    } else if (req.query.items) {
      try {
        const rawItems = JSON.parse(String(req.query.items));
        if (Array.isArray(rawItems) && rawItems.length > 0) {
          itemsList = rawItems.map((it: any) => ({
            item: String(it.item || it.nama || jenis),
            total: Number(it.total) || Number(it.nominal) || 0,
            volume: String(it.jumlahVolume || it.volume || "-")
          }));
        }
      } catch (e) {}
    }

    // Determine total nominal
    let rawNominal = 0;
    if (itemsList.length > 0) {
      rawNominal = itemsList.reduce((sum, it) => sum + (it.total || 0), 0);
    }
    if (!rawNominal || rawNominal === 0) {
      rawNominal = Number(req.query.nominal) || sub?.total || 0;
    }

    if (itemsList.length === 0) {
      itemsList = [{
        item: jenis,
        total: rawNominal,
        volume: "1 Dokumen"
      }];
    }

    const nominalStr = "Rp " + Number(rawNominal).toLocaleString("id-ID");
    const terbilangStr = terbilangServer(rawNominal);
    const isLunas = (sub?.status || req.query.status || "").toString().toLowerCase() === "lunas" || dibayarkanDengan === "Cek/Transfer";
    const statusText = isLunas ? "LUNAS" : "BELUM LUNAS";
    const statusBg = isLunas ? "#059669" : "#D97706";

    // Build Table Rows (max 3-4 rows for high legibility in 1200x630)
    const maxVisibleRows = 3;
    const displayItems = itemsList.slice(0, maxVisibleRows);
    const remainingCount = itemsList.length - maxVisibleRows;
    const remainingTotal = remainingCount > 0 
      ? itemsList.slice(maxVisibleRows).reduce((sum, it) => sum + (it.total || 0), 0)
      : 0;

    let itemRowsSvg = "";
    const startY = 278;
    const rowHeight = 36;
    displayItems.forEach((it, idx) => {
      const y = startY + (idx * rowHeight);
      const itName = it.item.length > 70 ? it.item.slice(0, 68) + "..." : it.item;
      const itTotal = "Rp " + Number(it.total).toLocaleString("id-ID");
      const itVol = it.volume && it.volume !== "-" ? it.volume : "1 Keg.";
      itemRowsSvg += `
        <rect x="50" y="${y - 18}" width="1100" height="${rowHeight}" fill="${idx % 2 === 0 ? "#F8FAFC" : "#FFFFFF"}" />
        <line x1="50" y1="${y + 18}" x2="1150" y2="${y + 18}" stroke="#E2E8F0" stroke-width="1" />
        <text x="75" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="14" font-weight="bold" fill="#64748B">${idx + 1}</text>
        <text x="120" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="14" font-weight="600" fill="#1E293B">${escapeXml(itName)}</text>
        <text x="880" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="13" font-weight="500" fill="#64748B" text-anchor="middle">${escapeXml(itVol)}</text>
        <text x="1125" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="15" font-weight="bold" fill="#0F172A" text-anchor="end">${escapeXml(itTotal)}</text>
      `;
    });

    if (remainingCount > 0) {
      const y = startY + (displayItems.length * rowHeight);
      const remTotalStr = "Rp " + Number(remainingTotal).toLocaleString("id-ID");
      itemRowsSvg += `
        <rect x="50" y="${y - 18}" width="1100" height="${rowHeight}" fill="#F1F5F9" />
        <line x1="50" y1="${y + 18}" x2="1150" y2="${y + 18}" stroke="#E2E8F0" stroke-width="1" />
        <text x="75" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="14" font-weight="bold" fill="#64748B">•</text>
        <text x="120" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="13" font-weight="bold" fill="#475569" font-style="italic">+ ${remainingCount} Rincian Item Transaksi Lainnya</text>
        <text x="880" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="13" font-weight="500" fill="#64748B" text-anchor="middle">${remainingCount} Item</text>
        <text x="1125" y="${y + 5}" font-family="Liberation Sans, sans-serif" font-size="14" font-weight="bold" fill="#0F172A" text-anchor="end">${escapeXml(remTotalStr)}</text>
      `;
    }

    const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
      <defs>
        <linearGradient id="goldBar" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#D97706" />
          <stop offset="50%" stop-color="#F59E0B" />
          <stop offset="100%" stop-color="#D97706" />
        </linearGradient>
      </defs>

      <!-- Clean Document Canvas Background -->
      <rect width="1200" height="630" fill="#F1F5F9" />
      
      <!-- Authentic Physical Voucher Paper Sheet -->
      <rect x="25" y="16" width="1150" height="598" rx="16" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5" />
      <rect x="25" y="16" width="1150" height="7" rx="3" fill="url(#goldBar)" />

      <!-- Company Header Section -->
      <g transform="translate(55, 38)">
        <!-- Emblem Logo -->
        <rect x="0" y="0" width="56" height="56" rx="12" fill="#D97706" fill-opacity="0.12" stroke="#D97706" stroke-width="1.5" />
        <text x="28" y="38" font-family="Liberation Sans, sans-serif" font-size="${companyMonogram.length > 1 ? 22 : 30}" font-weight="bold" fill="#B45309" text-anchor="middle">${escapeXml(companyMonogram)}</text>

        <!-- Company Name & Category -->
        <text x="70" y="24" font-family="Liberation Sans, sans-serif" font-size="20" font-weight="bold" fill="#0F172A" letter-spacing="1">${escapeXml(companyDisplayName)}</text>
        <text x="70" y="46" font-family="Liberation Sans, sans-serif" font-size="12" font-weight="600" fill="#64748B" letter-spacing="0.5">${isNhShare ? "WISMA NH BUILDING LT. 1 • JAKARTA SELATAN" : "GENERAL TRADING, NICKEL ORE MINING &amp; MINERALS INDUSTRY"}</text>
      </g>

      <!-- Top Right Meta & Status -->
      <g transform="translate(850, 36)">
        <!-- Voucher Code Box -->
        <rect x="0" y="0" width="170" height="44" rx="8" fill="#F8FAFC" stroke="#0F172A" stroke-width="1.5" />
        <text x="85" y="17" font-family="Liberation Sans, sans-serif" font-size="10" font-weight="bold" fill="#64748B" text-anchor="middle">NO. VOUCHER</text>
        <text x="85" y="36" font-family="Liberation Sans, sans-serif" font-size="14" font-weight="bold" fill="#0F172A" text-anchor="middle">${escapeXml(kode)}</text>

        <!-- Status Badge -->
        <rect x="180" y="0" width="115" height="44" rx="8" fill="${statusBg}" />
        <text x="237" y="28" font-family="Liberation Sans, sans-serif" font-size="13" font-weight="bold" fill="#FFFFFF" text-anchor="middle" letter-spacing="1">${escapeXml(statusText)}</text>
      </g>

      <!-- Official Title Banner -->
      <rect x="50" y="106" width="1100" height="38" rx="6" fill="#0F172A" />
      <text x="600" y="131" font-family="Liberation Sans, sans-serif" font-size="15" font-weight="bold" fill="#FFFFFF" text-anchor="middle" letter-spacing="2">
        BUKTI PENGELUARAN KAS / BANK (VOUCHER)
      </text>

      <!-- Voucher Metadata Grid -->
      <rect x="50" y="152" width="1100" height="68" rx="8" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1.2" />
      
      <!-- Metadata Row 1: Dibayarkan Kepada & Tanggal -->
      <text x="70" y="176" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#64748B">DIBAYARKAN KEPADA :</text>
      <text x="235" y="176" font-family="Liberation Sans, sans-serif" font-size="14" font-weight="bold" fill="#0F172A">${escapeXml(kepada)}</text>
      
      <text x="670" y="176" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#64748B">TANGGAL TRANSAKSI :</text>
      <text x="825" y="176" font-family="Liberation Sans, sans-serif" font-size="14" font-weight="bold" fill="#0F172A">${escapeXml(tanggal)}</text>

      <!-- Metadata Row 2: Jenis Pengajuan & Pembayaran -->
      <text x="70" y="204" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#64748B">JENIS PENGAJUAN :</text>
      <text x="235" y="204" font-family="Liberation Sans, sans-serif" font-size="13" font-weight="600" fill="#334155">${escapeXml(jenis)}</text>

      <text x="670" y="204" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#64748B">METODE BAYAR :</text>
      <text x="825" y="204" font-family="Liberation Sans, sans-serif" font-size="13" font-weight="bold" fill="#059669">${escapeXml(dibayarkanDengan)}</text>

      <!-- Table Header (Isi Transaksi) -->
      <rect x="50" y="230" width="1100" height="30" fill="#E2E8F0" stroke="#CBD5E1" stroke-width="1" />
      <text x="75" y="250" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#334155">NO</text>
      <text x="120" y="250" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#334155">ISI TRANSAKSI / RINCIAN URAIAN</text>
      <text x="880" y="250" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#334155" text-anchor="middle">VOLUME</text>
      <text x="1125" y="250" font-family="Liberation Sans, sans-serif" font-size="11" font-weight="bold" fill="#334155" text-anchor="end">TOTAL (RP)</text>

      <!-- Table Body Rows -->
      ${itemRowsSvg}

      <!-- Total Jumlah Highlight Banner -->
      <rect x="50" y="418" width="1100" height="88" rx="10" fill="#FFFBEB" stroke="#FCD34D" stroke-width="2" />
      <text x="75" y="445" font-family="Liberation Sans, sans-serif" font-size="12" font-weight="bold" fill="#92400E" letter-spacing="1">TOTAL JUMLAH PEMBAYARAN :</text>
      <text x="75" y="485" font-family="Liberation Sans, sans-serif" font-size="34" font-weight="bold" fill="#B45309">${escapeXml(nominalStr)}</text>
      
      <!-- Terbilang Text Inside Total Box -->
      <text x="440" y="482" font-family="Liberation Sans, sans-serif" font-size="13" font-style="italic" fill="#78350F">Terbilang: &quot;${escapeXml(terbilangStr.length > 55 ? terbilangStr.slice(0, 52) + "..." : terbilangStr)}&quot;</text>

      <!-- Verification Badge -->
      <rect x="940" y="438" width="185" height="46" rx="8" fill="#D97706" />
      <text x="1032" y="466" font-family="Liberation Sans, sans-serif" font-size="13" font-weight="bold" fill="#FFFFFF" text-anchor="middle" letter-spacing="1">TERVERIFIKASI</text>

      <!-- Official Authorization / Signatures Block -->
      <g transform="translate(50, 520)">
        <!-- Signature 1: Pembuat -->
        <rect x="0" y="0" width="345" height="66" rx="6" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1" />
        <text x="172" y="19" font-family="Liberation Sans, sans-serif" font-size="10" font-weight="bold" fill="#64748B" text-anchor="middle">DIBUAT OLEH</text>
        <line x1="25" y1="42" x2="320" y2="42" stroke="#CBD5E1" stroke-dasharray="3,3" />
        <text x="172" y="55" font-family="Liberation Sans, sans-serif" font-size="12" font-weight="bold" fill="#0F172A" text-anchor="middle">STAFF FINANCE / KASIR</text>

        <!-- Signature 2: Pemeriksa -->
        <rect x="377" y="0" width="345" height="66" rx="6" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1" />
        <text x="550" y="19" font-family="Liberation Sans, sans-serif" font-size="10" font-weight="bold" fill="#64748B" text-anchor="middle">DIPERIKSA OLEH</text>
        <line x1="402" y1="42" x2="697" y2="42" stroke="#CBD5E1" stroke-dasharray="3,3" />
        <text x="550" y="55" font-family="Liberation Sans, sans-serif" font-size="12" font-weight="bold" fill="#0F172A" text-anchor="middle">ANDI DHIYA SALSABILA</text>

        <!-- Signature 3: Pengesah -->
        <rect x="755" y="0" width="345" height="66" rx="6" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1" />
        <text x="927" y="19" font-family="Liberation Sans, sans-serif" font-size="10" font-weight="bold" fill="#64748B" text-anchor="middle">DISAHKAN OLEH</text>
        <line x1="780" y1="42" x2="1075" y2="42" stroke="#CBD5E1" stroke-dasharray="3,3" />
        <text x="927" y="55" font-family="Liberation Sans, sans-serif" font-size="12" font-weight="bold" fill="#0F172A" text-anchor="middle">ANDI NURSYAM HALID</text>
      </g>
    </svg>
    `;

    try {
      const { Resvg } = await import("@resvg/resvg-js");
      const fontFiles = [
        path.join(process.cwd(), "server", "fonts", "LiberationSans-Bold.ttf"),
        path.join(process.cwd(), "server", "fonts", "LiberationSans-Regular.ttf"),
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
      ].filter(f => fs.existsSync(f));

      const resvg = new Resvg(svg, {
        fitTo: { mode: "width", value: 1200 },
        font: {
          loadSystemFonts: true,
          fontFiles: fontFiles.length > 0 ? fontFiles : undefined,
          defaultFontFamily: "Liberation Sans"
        }
      });
      const pngData = resvg.render();
      const pngBuffer = pngData.asPng();
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(pngBuffer);
    } catch (renderErr) {
      console.warn("Resvg PNG render fallback to SVG:", renderErr);
      res.setHeader("Content-Type", "image/svg+xml");
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(svg);
    }
  } catch (err: any) {
    console.error("Error generating share image:", err);
    res.status(500).json({ error: "Gagal membuat gambar share transaksi." });
  }
});

// Public Share Link HTML Pre-renderer with Open Graph tags
app.get(["/shared-view*", "/voucher/:id*"], async (req, res, next) => {
  try {
    const id = (req.params as any)?.id || String(req.query.id || "").trim();
    const cleanId = id.toLowerCase();
    const state = readState();
    const sub = (state.submissions || []).find((s: any) => 
      String(s.id || "").toLowerCase() === cleanId ||
      String(s.kode || "").toLowerCase() === cleanId ||
      (req.query.kode && String(s.kode || "").toLowerCase() === String(req.query.kode).toLowerCase())
    );

    const jenis = (sub?.jenisPengajuan || req.query.transaksi || "Dokumen Transaksi").toString();
    const kode = (sub?.kode || req.query.kode || (id ? `DOC-${id.slice(0, 8).toUpperCase()}` : "DOC-TX")).toString();
    const kepada = (sub?.dibayarkanKepada || req.query.kepada || "").toString();
    const rawNominal = sub 
      ? ((sub.items || []).reduce((acc: number, it: any) => acc + (Number(it.total) || Number(it.nominal) || 0), 0) || sub.total || 0) 
      : (Number(req.query.nominal) || 0);
    const nominalStr = "Rp " + (Number(rawNominal) || 0).toLocaleString("id-ID");
    const rawDate = (sub?.tanggal || req.query.tanggal || new Date().toISOString().split("T")[0]).toString();
    const tanggal = formatIndoDateServer(rawDate);

    const companyIdHint = String(sub?.companyId || req.query.companyId || "").trim().toLowerCase();
    const isNhShare = companyIdHint === "nh" || /\/NH\/|-NH|NH-/i.test(kode);
    const resolvedCompanyName = String(
      sub?.companyName ||
      req.query.companyName ||
      (isNhShare ? "PT. Nusantara Halid" : "PT. Nusantara Mineral Sukses Abadi")
    ).trim();

    const pageTitle = `Voucher ${kode}: ${jenis} (${nominalStr}) | ${resolvedCompanyName}`;
    const pageDesc = `BUKTI PENGELUARAN KAS / BANK • No. Voucher: ${kode} • Dibayarkan Kepada: ${kepada || '-'} • Tanggal: ${tanggal} • Total: ${nominalStr}. Klik untuk melihat rincian isi transaksi & bukti bayar resmi.`;
    const host = req.get("host") || "localhost:3000";
    const protocol = (req.headers["x-forwarded-proto"] as string) || req.protocol || "http";

    // Forward complete parameters to share-image
    const imgParams = new URLSearchParams();
    if (id) imgParams.set("id", id);
    if (kode) imgParams.set("kode", kode);
    if (kepada) imgParams.set("kepada", kepada);
    if (rawDate) imgParams.set("tanggal", rawDate);
    if (jenis) imgParams.set("transaksi", jenis);
    if (rawNominal) imgParams.set("nominal", String(rawNominal));
    if (companyIdHint) imgParams.set("companyId", companyIdHint);
    if (resolvedCompanyName) imgParams.set("companyName", resolvedCompanyName);
    if (req.query.status || sub?.status) imgParams.set("status", String(req.query.status || sub?.status || "LUNAS"));
    if (req.query.bayar || sub?.dibayarkanDengan) imgParams.set("bayar", String(req.query.bayar || sub?.dibayarkanDengan || "Cek/Transfer"));
    if (sub?.items) {
      imgParams.set("items", JSON.stringify(sub.items.slice(0, 5)));
    } else if (req.query.items) {
      imgParams.set("items", String(req.query.items));
    }

    const imageUrl = `${protocol}://${host}/api/share-image?${imgParams.toString()}`;

    const isDev = process.env.NODE_ENV !== "production" && fs.existsSync(path.join(process.cwd(), "src", "main.tsx"));
    const indexPath = !isDev
      ? path.join(process.cwd(), "dist", "index.html")
      : path.join(process.cwd(), "index.html");

    if (fs.existsSync(indexPath)) {
      let html = fs.readFileSync(indexPath, "utf-8");

      // In dev mode, run Vite's HTML transformer so /@vite/client & React scripts are properly injected
      if (isDev && viteInstance) {
        try {
          html = await viteInstance.transformIndexHtml(req.originalUrl, html);
        } catch (vErr) {
          console.warn("Vite transformIndexHtml warning:", vErr);
        }
      }

      // Inject / Replace Open Graph & Twitter meta tags
      const ogMetaTags = `
    <title>${escapeXml(pageTitle)}</title>
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeXml(pageTitle)}" />
    <meta property="og:description" content="${escapeXml(pageDesc)}" />
    <meta property="og:image" content="${imageUrl}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeXml(pageTitle)}" />
    <meta name="twitter:description" content="${escapeXml(pageDesc)}" />
    <meta name="twitter:image" content="${imageUrl}" />
      `;

      html = html.replace(/<title>.*?<\/title>/i, ogMetaTags);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(html);
    }
  } catch (err) {
    console.error("Error in shared-view SSR handler:", err);
  }
  next();
});


// --- Firebase Firestore Attendance Persistence Routes ---
app.post("/api/attendance/firebase-sync", async (req, res) => {
  try {
    const currentState = readState();
    const ok = await syncAttendanceToFirestore(currentState);
    return res.json({
      success: ok,
      message: ok ? "Data absensi dan laporan berhasil disinkronkan ke Firebase Firestore!" : "Gagal sinkron ke Firebase",
      totalRecords: (currentState.attendanceRecords || []).length,
      totalWeeklyReports: (currentState.weeklyReports || []).length
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal sinkron ke Firestore", details: err.message });
  }
});

app.get("/api/attendance/firebase-restore", async (req, res) => {
  try {
    const currentState = readState();
    const restored = await restoreAttendanceFromFirestore(currentState);
    if (restored) {
      writeState(restored);
    }
    return res.json({
      success: true,
      attendanceRecords: restored.attendanceRecords || [],
      weeklyReports: restored.weeklyReports || [],
      workers: restored.workers || []
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal memulihkan absensi dari Firestore", details: err.message });
  }
});

app.post("/api/attendance/save-report", async (req, res) => {
  try {
    const { report } = req.body;
    if (!report || !report.id) {
      return res.status(400).json({ error: "Missing report payload" });
    }
    const state = readState();
    const existing = state.weeklyReports || [];
    const idx = existing.findIndex((r: any) => r.id === report.id || (r.weekStartDate === report.weekStartDate && r.weekEndDate === report.weekEndDate));
    if (idx !== -1) {
      existing[idx] = { ...existing[idx], ...report };
    } else {
      existing.unshift(report);
    }
    state.weeklyReports = existing;
    writeState(state);

    let syncedToFirestore = false;
    const db = initFirebaseFirestore();
    if (db && !checkServerPermissionDenied() && !checkServerQuotaExceeded()) {
      const serverUser = await ensureServerAuth();
      if (serverUser) {
        try {
          const repId = report.id || `rep_${report.weekStartDate || Date.now()}`;
          const { doc, setDoc } = await import("firebase/firestore");
          await setDoc(doc(db, "attendance", `rep_${repId}`), {
            ...report,
            syncedAt: new Date().toISOString()
          }, { merge: true });
          await setDoc(doc(db, "attendance", "current_records"), {
            weeklyReports: existing,
            updatedAt: new Date().toISOString()
          }, { merge: true });
          syncedToFirestore = true;
        } catch (fbErr: any) {
          markServerQuotaExceeded(fbErr);
          markServerPermissionDenied(fbErr);
        }
      }
    }

    return res.json({
      success: true,
      syncedToFirestore,
      message: syncedToFirestore
        ? "Laporan mingguan berhasil disimpan ke Firebase dan server!"
        : "Laporan mingguan berhasil disimpan di server!",
      report
    });
  } catch (err: any) {
    return res.status(500).json({ error: "Gagal menyimpan laporan ke Firebase", details: err.message });
  }
});

// --- Unattended Google Drive Attendance Auto-Backup Cron (UptimeRobot 1x/hari) ---
const pendingDriveOAuthSessions = new Map<
  string,
  { clientId: string; clientSecret: string; folderId: string; redirectUri: string; createdAt: number }
>();

app.get("/api/attendance/drive-backup-status", (req, res) => {
  try {
    const state = readState();
    const authInfo = getAttendanceDriveServerAuthInfo(state);
    const saCreds = getServiceAccountCredentials();
    const hasServerDriveAuth = authInfo.hasOAuthRefresh || Boolean(saCreds?.clientEmail && saCreds?.privateKey);
    const serverDriveAuthMode = authInfo.hasOAuthRefresh
      ? "oauth_refresh"
      : saCreds?.clientEmail
      ? "service_account"
      : "none";

    return res.json({
      success: true,
      autoDriveBackupEnabled: state.autoDriveBackupEnabled !== false,
      autoDriveBackupHour: state.autoDriveBackupHour || "17:00",
      autoDriveBackupFolderId: state.autoDriveBackupFolderId || "",
      autoDriveSkipWeekends: state.autoDriveSkipWeekends !== false,
      lastDriveBackupSentDate: state.lastDriveBackupSentDate || "",
      lastDriveBackupPing: state.lastDriveBackupPing || "",
      lastDriveBackupStatus: state.lastDriveBackupStatus || "",
      lastDriveBackupUrl: state.lastDriveBackupUrl || "",
      lastDriveBackupAt: state.lastDriveBackupAt || "",
      hasServerDriveAuth,
      serverDriveAuthMode,
      serviceAccountEmail: saCreds?.clientEmail || null,
      connectedDriveEmail: state.googleDriveServerOAuth?.connectedEmail || null,
      hasEnvOAuthClient: Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET),
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Gagal memuat status backup Drive" });
  }
});

app.post("/api/attendance/drive-oauth-init", (req, res) => {
  try {
    const { clientId, clientSecret, folderId, originOverride } = req.body || {};
    const cId = String(clientId || process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
    const cSec = String(clientSecret || process.env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim();
    if (!cId || !cSec) {
      return res.status(400).json({
        success: false,
        error: "Masukkan Google OAuth Client ID dan Client Secret terlebih dahulu (atau set GOOGLE_OAUTH_CLIENT_ID & GOOGLE_OAUTH_CLIENT_SECRET di Render).",
      });
    }

    const fwdProto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
    const fwdHost = String(req.headers["x-forwarded-host"] || req.get("host") || "").split(",")[0].trim();
    const detectedOrigin = fwdHost ? `${fwdProto}://${fwdHost}` : String(originOverride || "").trim();
    const baseOrigin = String(originOverride || detectedOrigin).replace(/\/+$/, "");
    const redirectUri = `${baseOrigin}/api/attendance/drive-oauth-callback`;

    const now = Date.now();
    for (const [k, v] of pendingDriveOAuthSessions.entries()) {
      if (now - v.createdAt > 10 * 60 * 1000) pendingDriveOAuthSessions.delete(k);
    }

    const stateNonce = crypto.randomBytes(24).toString("hex");
    pendingDriveOAuthSessions.set(stateNonce, {
      clientId: cId,
      clientSecret: cSec,
      folderId: String(folderId || "").trim(),
      redirectUri,
      createdAt: now,
    });

    const params = new URLSearchParams({
      client_id: cId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state: stateNonce,
    });

    return res.json({
      success: true,
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      redirectUri,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Gagal memulai otorisasi OAuth Google Drive." });
  }
});

app.get("/api/attendance/drive-oauth-callback", async (req, res) => {
  const escapeHtml = (s: string) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  try {
    const code = String(req.query.code || "").trim();
    const stateNonce = String(req.query.state || "").trim();
    const oauthErr = String(req.query.error || "").trim();

    if (oauthErr) {
      return res.status(400).send(`<html><body style="font-family:sans-serif;padding:24px;"><h2>Otorisasi Dibatalkan</h2><p>${escapeHtml(oauthErr)}</p></body></html>`);
    }

    const pending = pendingDriveOAuthSessions.get(stateNonce);
    pendingDriveOAuthSessions.delete(stateNonce);

    if (!code || !pending || Date.now() - pending.createdAt > 10 * 60 * 1000) {
      return res.status(400).send(`<html><body style="font-family:sans-serif;padding:24px;"><h2>Sesi Otorisasi Kedaluwarsa</h2><p>Silakan ulangi klik tombol Hubungkan Google Drive 24 Jam dari aplikasi.</p></body></html>`);
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: pending.clientId,
        client_secret: pending.clientSecret,
        redirect_uri: pending.redirectUri,
        grant_type: "authorization_code",
      }).toString(),
    });
    const tokenJson: any = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson?.access_token) {
      const errDesc = tokenJson?.error_description || tokenJson?.error || `HTTP ${tokenRes.status}`;
      return res.status(400).send(`<html><body style="font-family:sans-serif;padding:24px;"><h2>Gagal Menukar Kode OAuth</h2><p>${escapeHtml(errDesc)}</p></body></html>`);
    }

    const refreshToken = String(tokenJson.refresh_token || "").trim();
    if (!refreshToken) {
      return res.status(400).send(`<html><body style="font-family:sans-serif;padding:24px;"><h2>Refresh Token Tidak Dikembalikan Google</h2><p>Pastikan Anda menyetujui akses ulang (hapus akses aplikasi ini di myaccount.google.com/permissions lalu hubungkan lagi).</p></body></html>`);
    }

    let connectedEmail = "";
    try {
      const aboutRes = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (aboutRes.ok) {
        const aboutJson: any = await aboutRes.json().catch(() => ({}));
        connectedEmail = String(aboutJson?.user?.emailAddress || "").trim();
      }
    } catch (_) {}

    const state = readState();
    state.googleDriveServerOAuth = {
      refreshToken,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      connectedEmail,
      configuredAt: new Date().toISOString(),
    };
    if (pending.folderId) {
      state.autoDriveBackupFolderId = pending.folderId;
    }
    writeState(state);

    return res.send(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Google Drive 24 Jam Terhubung</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background:#f8fafc; color:#0f172a; padding:24px; }
    .card { max-width:680px; margin:24px auto; background:#fff; border:1px solid #cbd5e1; border-radius:16px; padding:24px; box-shadow:0 8px 24px rgba(15,23,42,0.06); }
    .badge { display:inline-block; background:#dcfce7; color:#166534; font-weight:700; font-size:12px; padding:4px 10px; border-radius:8px; }
    pre { background:#0f172a; color:#e2e8f0; padding:14px; border-radius:10px; overflow:auto; font-size:12px; line-height:1.5; }
    .note { background:#fffbeb; border:1px solid #fde68a; color:#92400e; padding:12px; border-radius:10px; font-size:13px; margin-top:14px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">TERHUBUNG PERMANEN</span>
    <h2 style="margin:12px 0 6px;">OAuth Refresh Token Google Drive Aktif 24 Jam</h2>
    <p style="color:#475569;font-size:14px;margin-top:0;">Akun: <strong>${escapeHtml(connectedEmail || "Google Drive")}</strong> — UptimeRobot sekarang bisa memperbarui token dan menyimpan absensi otomatis tanpa membuka browser.</p>
    <div class="note">
      <strong>Penting untuk Render Free Plan:</strong> Karena Render Free mereset penyimpanan lokal saat restart/deploy ulang, salin 3 variabel berikut ke <strong>Render Dashboard &rarr; Environment Variables</strong> agar koneksi bertahan selamanya:
    </div>
    <pre>GOOGLE_OAUTH_CLIENT_ID=${escapeHtml(pending.clientId)}
GOOGLE_OAUTH_CLIENT_SECRET=${escapeHtml(pending.clientSecret)}
GOOGLE_DRIVE_REFRESH_TOKEN=${escapeHtml(refreshToken)}</pre>
    <p style="font-size:13px;color:#64748b;">Anda dapat menutup tab ini dan kembali ke halaman aplikasi.</p>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage({ type: "nmsa-drive-oauth-complete", email: ${JSON.stringify(connectedEmail)} }, "*");
      }
    } catch (e) {}
  </script>
</body>
</html>`);
  } catch (err: any) {
    return res.status(500).send(`<html><body style="font-family:sans-serif;padding:24px;"><h2>Error Server</h2><p>${escapeHtml(err?.message || "Gagal memproses callback OAuth.")}</p></body></html>`);
  }
});

app.post("/api/attendance/drive-oauth-config", async (req, res) => {
  try {
    const { refreshToken, clientId, clientSecret, folderId, clear } = req.body || {};
    const state = readState();

    if (clear) {
      delete state.googleDriveServerOAuth;
      if (folderId !== undefined) {
        state.autoDriveBackupFolderId = String(folderId).trim();
      }
      writeState(state);
      return res.json({ success: true, message: "Konfigurasi OAuth Drive server dihapus." });
    }

    const rToken = String(refreshToken || "").trim();
    const cId = String(clientId || process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
    const cSec = String(clientSecret || process.env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim();

    if (!rToken || !cId || !cSec) {
      return res.status(400).json({
        success: false,
        error: "Lengkapi Refresh Token, Client ID, dan Client Secret Google OAuth.",
      });
    }

    // Verify exchange works before saving
    const verifyRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cId,
        client_secret: cSec,
        refresh_token: rToken,
        grant_type: "refresh_token",
      }).toString(),
    });
    const verifyJson: any = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !verifyJson?.access_token) {
      return res.status(400).json({
        success: false,
        error: `Refresh Token tidak valid: ${verifyJson?.error_description || verifyJson?.error || `HTTP ${verifyRes.status}`}`,
      });
    }

    let connectedEmail = "";
    try {
      const aboutRes = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", {
        headers: { Authorization: `Bearer ${verifyJson.access_token}` },
      });
      if (aboutRes.ok) {
        const aboutJson: any = await aboutRes.json().catch(() => ({}));
        connectedEmail = String(aboutJson?.user?.emailAddress || "").trim();
      }
    } catch (_) {}

    state.googleDriveServerOAuth = {
      refreshToken: rToken,
      clientId: cId,
      clientSecret: cSec,
      connectedEmail,
      configuredAt: new Date().toISOString(),
    };
    if (folderId !== undefined) {
      state.autoDriveBackupFolderId = String(folderId).trim();
    }
    writeState(state);

    return res.json({
      success: true,
      connectedEmail,
      message: `Kredensial OAuth Refresh Token Google Drive server berhasil diverifikasi & disimpan${connectedEmail ? ` (${connectedEmail})` : ""}!`,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Gagal menyimpan kredensial Drive server" });
  }
});

app.all("/api/attendance/cron-drive-backup", async (req, res) => {
  try {
    const force = req.query.force === "true" || req.body?.force === true;
    const markSent = req.query.markSent !== "false" && req.body?.markSent !== false;

    const result = await runAttendanceDriveCron(
      {
        readState,
        writeState,
        getJakartaDateStr,
        getServiceAccountCredentials,
        authorizeServiceAccountJwt,
        restoreAttendanceFromFirestore,
        hasConfiguredServerAuthCredentials,
        syncAttendanceToFirestore,
      },
      { force, markSent }
    );

    if (force && !result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      executed: false,
      message: err?.message || "Gagal menjalankan cron pencadangan Google Drive.",
    });
  }
});

// API fallback for unmatched endpoints
app.use("/api", (req, res) => {
  return res.status(404).json({ success: false, error: `Endpoint API '${req.originalUrl || req.url}' tidak ditemukan di server.` });
});

// Centralized error handler to prevent 500 crash
app.use((err: any, req: any, res: any, next: any) => {
  console.error("[Server Error]", err);
  if (res.headersSent) return next(err);
  return res.status(500).json({ success: false, error: err?.message || "Internal server error" });
});

async function bootstrap() {
  const isDev = process.env.NODE_ENV !== "production" && fs.existsSync(path.join(process.cwd(), "src", "main.tsx"));
  if (isDev) {
    console.log("Starting dev server with Vite middleware...");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: {
          ignored: [
            "**/auth_info_baileys/**",
            "**/data-store.json",
            "**/wa_session_backup.json",
            "**/tmp/**",
          ],
        },
      },
      appType: "spa",
    });
    viteInstance = vite;
    app.get("/@vite/client", async (req, res, next) => {
      try {
        const transformed = await vite.transformRequest("/@vite/client");
        if (transformed && typeof transformed.code === "string") {
          const patchedCode = transformed.code.replace(
            /const transport = normalizeModuleRunnerTransport\([\s\S]*?\}\)\(\)\s*\);/,
            "const transport = { connect() {}, async disconnect() {}, async send() {}, async invoke() {} };"
          );
          res
            .status(200)
            .set({
              "Content-Type": "application/javascript; charset=utf-8",
              "Cache-Control": "no-store, no-cache, must-revalidate",
            })
            .end(patchedCode);
          return;
        }
      } catch {
        // Fallback to default vite middleware
      }
      next();
    });
    app.use(vite.middlewares);

    // Dev fallback for SPA navigation
    app.use("*", async (req, res, next) => {
      if (req.method !== "GET" || req.originalUrl.startsWith("/api")) return next();
      const url = req.originalUrl;
      try {
        const indexPath = path.join(process.cwd(), "index.html");
        let template = fs.readFileSync(indexPath, "utf-8");
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ "Content-Type": "text/html; charset=utf-8" }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace?.(e);
        next(e);
      }
    });
  } else {
    console.log("Starting production server...");
    const distPath = path.join(process.cwd(), "dist");
    app.use("/assets", express.static(path.join(distPath, "assets")));
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("sw.js") || filePath.endsWith("registerSW.js")) {
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          } else if (filePath.endsWith(".webmanifest")) {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*", (req, res) => {
      if (req.originalUrl.startsWith("/api")) {
        return res.status(404).json({ success: false, error: `Endpoint API '${req.originalUrl}' tidak ditemukan.` });
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const serverInstance = app.listen(PORT, HOST, () => {
    console.log(`Server is running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
    // Delay WhatsApp Baileys service boot so Vite dev server stabilizes completely first
    setTimeout(() => {
      try {
        if (baileys.hasCredentials()) {
          console.log("[Startup] Kredensial / backup sesi Baileys terdeteksi.");
          baileys.init().catch((err) => console.warn("Notice: Baileys initialization postponed:", err?.message || err));
        }
      } catch (e: any) {
        console.warn("Could not check Baileys credentials on startup:", e?.message || e);
      }
    }, 10000);

    // Restore attendance & NPWP records from Firebase Firestore only if server Firebase Auth is configured
    setTimeout(async () => {
      try {
        if (!hasConfiguredServerAuthCredentials()) return;
        console.log("[Startup] Memeriksa Firebase Firestore untuk memulihkan data absensi & NPWP...");
        const cur = readState();
        const restoredAtt = await restoreAttendanceFromFirestore(cur);
        const restoredBoth = await restoreNpwpFromFirestore(restoredAtt);
        
        let shouldWrite = false;
        const countAttDates = (recs: any[]) => (recs || []).reduce((sum, r) => sum + Object.values(r?.attendance || {}).filter(v => v === true).length, 0);
        const curAttCount = countAttDates(cur.attendanceRecords);
        const restAttCount = countAttDates(restoredBoth.attendanceRecords);

        if (
          restAttCount > curAttCount || 
          (restoredBoth.attendanceRecords && restoredBoth.attendanceRecords.length > (cur.attendanceRecords || []).length) ||
          ((restoredBoth.weeklyReports || []).length > (cur.weeklyReports || []).length) ||
          ((restoredBoth.workers || []).length > (cur.workers || []).length)
        ) {
          shouldWrite = true;
          console.log(`[Startup] Berhasil memulihkan ${restAttCount} catatan absensi, ${(restoredBoth.workers || []).length} karyawan & ${(restoredBoth.weeklyReports || []).length} laporan mingguan dari Firebase Firestore!`);
        }
        if (restoredBoth.npwpRecords && restoredBoth.npwpRecords.length > (cur.npwpRecords || []).length) {
          shouldWrite = true;
          console.log(`[Startup] Berhasil memulihkan ${restoredBoth.npwpRecords.length} data NPWP dari Firebase Firestore!`);
        }
        if (shouldWrite) {
          writeState(restoredBoth);
        }
      } catch (err: any) {
        console.warn("[Startup] Gagal auto-restore dari Firestore:", err?.message);
      }
    }, 1500);
  });

  serverInstance.on("error", (err: any) => {
    if (err && err.code === "EADDRINUSE") {
      console.warn(`[Server] Port ${PORT} already in use. Not starting a second server instance.`);
      return;
    }
    console.error(`[Server Listen Error] ${err?.message || err}`);
  });
}

if (!process.env.VERCEL) {
  bootstrap().catch((err) => {
    console.error("[Server Bootstrap Fatal]", err);
  });
}

export default app;
