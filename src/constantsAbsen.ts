import { Worker } from "./types";

export const INITIAL_WORKERS: Worker[] = [
  { id: "W01", name: "Bpk Faisal Zainuddin", phoneNumber: "081342993880", role: "Staff Operasional HO", division: "Operasional HO", workerCategory: "ho", isActive: true },
  { id: "W02", name: "Ibu Sri Ekowati", phoneNumber: "085121315059", role: "Manager Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W03", name: "Deasy Annisa Syahdani", phoneNumber: "08997419199", role: "Staff Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W04", name: "Andi Dhiya Salsabila", phoneNumber: "085121311713", role: "Staff Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W05", name: "Addrian Firmansyah Zain", phoneNumber: "085711655612", role: "Staff Operasional HO", division: "Operasional HO", workerCategory: "ho", isActive: true },
  { id: "W06", name: "Nur Wahyudi", phoneNumber: "+62 881-0240-40191", role: "Staff Keuangan & Admin", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W07", name: "Faranabila Zeolita Athalia", phoneNumber: "+447459719586", role: "Staff Administrasi HO", division: "Administrasi & Umum", workerCategory: "ho", isActive: true },
  { id: "W08", name: "Andi Respati Syarif", phoneNumber: "+62 857-5125-0015", role: "Staff Operasional HO", division: "Operasional HO", workerCategory: "ho", isActive: true },
  { id: "W09", name: "Junaedi", phoneNumber: "+62 895-3914-41239", role: "Staff Operasional HO", division: "Operasional HO", workerCategory: "ho", isActive: true },
];

export const INDONESIAN_DAYS = {
  Monday: "Senin",
  Tuesday: "Selasa",
  Wednesday: "Rabu",
  Thursday: "Kamis",
  Friday: "Jumat",
};

export const COMMON_CATEGORIES = [
  "Material",
  "Transport",
  "Konsumsi",
  "Tools",
  "Keamanan / Koordinasi",
  "Lain-lain",
];

