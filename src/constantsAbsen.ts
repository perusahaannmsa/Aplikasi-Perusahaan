import { Worker } from "./types";

export const INITIAL_WORKERS: Worker[] = [
  { id: "W01", employeeNumber: "NMSA-001", name: "Bpk Faisal Zainuddin", phoneNumber: "081342993880", role: "Staff Operasional Lapangan", division: "Operasional Lapangan", workerCategory: "ho", isActive: true },
  { id: "W02", employeeNumber: "NMSA-002", name: "Ibu Sri Ekowati", phoneNumber: "085121315059", role: "Manager Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W03", employeeNumber: "NMSA-003", name: "Deasy Annisa Syahdane", phoneNumber: "08997419199", role: "Sekertaris Admin Direktur", division: "Operasional Direktur", workerCategory: "ho", isActive: true },
  { id: "W04", employeeNumber: "NMSA-004", name: "Andi Dhiya Salsabila", phoneNumber: "085121311713", role: "Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W05", employeeNumber: "NMSA-005", name: "Addrian Firmansyah Zain", phoneNumber: "085711655612", role: "Staff Operasional HO", division: "Operasional HO", workerCategory: "ho", isActive: true },
  { id: "W06", employeeNumber: "NMSA-006", name: "Nur Wahyudi", phoneNumber: "+62 881-0240-40191", role: "Staff Keuangan", division: "Keuangan & Akuntansi", workerCategory: "ho", isActive: true },
  { id: "W08", employeeNumber: "NMSA-007", name: "Andi Respati Syarif", phoneNumber: "+62 857-5125-0015", role: "Staff Operasional HO", division: "Operasional IPN", workerCategory: "ho", isActive: true },
  { id: "W09", employeeNumber: "NMSA-008", name: "Junaedi", phoneNumber: "+62 895-3914-41239", role: "Office Boy HO", division: "Cleaning Head Office", workerCategory: "ho", isActive: true },
  { id: "W10", employeeNumber: "NMSA-009", name: "Andi Moh. Taqdir Al-Hasby", role: "Karyawan", division: "Operasional Lapangan", workerCategory: "ho", isActive: true },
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
