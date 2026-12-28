import { PrintTabMode, Submission, SubmissionPrintConfig } from '../types';

export const GLOBAL_PRINT_CONFIG_STORAGE_KEY = 'nmsa_default_print_config_v1';

export const DEFAULT_PRINT_CONFIG: Required<Omit<SubmissionPrintConfig, 'updatedAt'>> = {
  defaultTab: 'both',
  includeF1: true,
  includeF2: false,
  layoutMode: 'standard',
  includeBuktiBayar: true,
  includeInvoiceDocs: true,
  includePettyCashFile: true,
  includeAccurateMapping: true,
  includeSalarySlip: false,
  includeSppd: true,
  includeCicilan: true,
};

const VALID_TABS: PrintTabMode[] = [
  'both',
  'pengajuan',
  'pengeluaran',
  'lampiran',
  'slip_gaji',
  'sppd_sheet',
  'only_invoice_payment',
  'lembar_cicilan',
  'accurate_mapping',
];

const VALID_LAYOUTS = ['standard', 'compact_70', 'eco_1page'] as const;

export function sanitizePrintConfig(raw: any): SubmissionPrintConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: SubmissionPrintConfig = {};

  if (typeof raw.defaultTab === 'string' && VALID_TABS.includes(raw.defaultTab as PrintTabMode)) {
    out.defaultTab = raw.defaultTab as PrintTabMode;
  }
  if (typeof raw.layoutMode === 'string' && (VALID_LAYOUTS as readonly string[]).includes(raw.layoutMode)) {
    out.layoutMode = raw.layoutMode as 'standard' | 'compact_70' | 'eco_1page';
  }
  if (typeof raw.includeF1 === 'boolean') out.includeF1 = raw.includeF1;
  if (typeof raw.includeF2 === 'boolean') out.includeF2 = raw.includeF2;
  if (typeof raw.includeBuktiBayar === 'boolean') out.includeBuktiBayar = raw.includeBuktiBayar;
  if (typeof raw.includeInvoiceDocs === 'boolean') out.includeInvoiceDocs = raw.includeInvoiceDocs;
  if (typeof raw.includePettyCashFile === 'boolean') out.includePettyCashFile = raw.includePettyCashFile;
  if (typeof raw.includeAccurateMapping === 'boolean') out.includeAccurateMapping = raw.includeAccurateMapping;
  if (typeof raw.includeSalarySlip === 'boolean') out.includeSalarySlip = raw.includeSalarySlip;
  if (typeof raw.includeSppd === 'boolean') out.includeSppd = raw.includeSppd;
  if (typeof raw.includeCicilan === 'boolean') out.includeCicilan = raw.includeCicilan;
  if (typeof raw.updatedAt === 'string' && raw.updatedAt) out.updatedAt = raw.updatedAt;

  return Object.keys(out).length > 0 ? out : undefined;
}

export function loadGlobalPrintConfig(): SubmissionPrintConfig | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(GLOBAL_PRINT_CONFIG_STORAGE_KEY);
    if (!raw) return undefined;
    return sanitizePrintConfig(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function saveGlobalPrintConfig(config: SubmissionPrintConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = sanitizePrintConfig(config) || {};
    localStorage.setItem(
      GLOBAL_PRINT_CONFIG_STORAGE_KEY,
      JSON.stringify({ ...clean, updatedAt: new Date().toISOString() })
    );
    if (typeof clean.includeF2 === 'boolean') {
      localStorage.setItem('nmsa_voucher_show_f2', String(clean.includeF2));
    }
  } catch {}
}

export function clearGlobalPrintConfig(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(GLOBAL_PRINT_CONFIG_STORAGE_KEY);
  } catch {}
}

/**
 * Resolves the effective print configuration for a transaction.
 *
 * Priority in Shared View (external links):
 *   1. submission.printConfig (saved on server / Firestore — single source of truth!)
 *   2. urlOverride (decoded from URL query params ?pc=...&pt=...&lm=...)
 *   3. Safe defaults (respecting submission.showF2 if set)
 *   NOTE: Never reads viewer's localStorage in shared view!
 *
 * Priority in Internal App View:
 *   1. submission.printConfig (per-transaction saved override)
 *   2. Global default from localStorage (nmsa_default_print_config_v1)
 *   3. Safe defaults (respecting submission.showF2 / legacy nmsa_voucher_show_f2)
 */
export function resolveEffectivePrintConfig(
  submission: Partial<Submission>,
  options?: {
    isSharedView?: boolean;
    urlOverride?: Partial<SubmissionPrintConfig>;
  }
): Required<Omit<SubmissionPrintConfig, 'updatedAt'>> {
  const isSharedView = Boolean(options?.isSharedView);
  const subCfg = sanitizePrintConfig(submission?.printConfig);
  const urlCfg = sanitizePrintConfig(options?.urlOverride);
  const globalCfg = isSharedView ? undefined : loadGlobalPrintConfig();

  let legacyShowF2: boolean | undefined = undefined;
  if (typeof submission?.showF2 === 'boolean') {
    legacyShowF2 = submission.showF2;
  } else if (!isSharedView && typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem('nmsa_voucher_show_f2');
      if (raw !== null) legacyShowF2 = raw === 'true';
    } catch {}
  }

  // In shared view: server's submission.printConfig strictly overrides URL params.
  const primary = isSharedView ? (subCfg || urlCfg) : (subCfg || globalCfg);
  const secondary = isSharedView ? urlCfg : globalCfg;

  const pickBool = (
    key: Exclude<keyof SubmissionPrintConfig, 'defaultTab' | 'layoutMode' | 'updatedAt'>,
    fallback: boolean
  ): boolean => {
    if (typeof primary?.[key] === 'boolean') return primary[key]!;
    if (typeof secondary?.[key] === 'boolean') return secondary[key]!;
    return fallback;
  };

  return {
    defaultTab: primary?.defaultTab || secondary?.defaultTab || DEFAULT_PRINT_CONFIG.defaultTab,
    layoutMode: primary?.layoutMode || secondary?.layoutMode || DEFAULT_PRINT_CONFIG.layoutMode,
    includeF1: pickBool('includeF1', DEFAULT_PRINT_CONFIG.includeF1),
    includeF2:
      typeof primary?.includeF2 === 'boolean'
        ? primary.includeF2
        : typeof secondary?.includeF2 === 'boolean'
        ? secondary.includeF2
        : legacyShowF2 !== undefined
        ? legacyShowF2
        : DEFAULT_PRINT_CONFIG.includeF2,
    includeBuktiBayar: pickBool('includeBuktiBayar', DEFAULT_PRINT_CONFIG.includeBuktiBayar),
    includeInvoiceDocs: pickBool('includeInvoiceDocs', DEFAULT_PRINT_CONFIG.includeInvoiceDocs),
    includePettyCashFile: pickBool('includePettyCashFile', DEFAULT_PRINT_CONFIG.includePettyCashFile),
    includeAccurateMapping: pickBool('includeAccurateMapping', DEFAULT_PRINT_CONFIG.includeAccurateMapping),
    includeSalarySlip: pickBool('includeSalarySlip', DEFAULT_PRINT_CONFIG.includeSalarySlip),
    includeSppd: pickBool('includeSppd', DEFAULT_PRINT_CONFIG.includeSppd),
    includeCicilan: pickBool('includeCicilan', DEFAULT_PRINT_CONFIG.includeCicilan),
  };
}

/**
 * Encodes print config into ultra-compact URL query params (used as fallback & preview hint on share links).
 */
export function encodePrintConfigToQuery(cfg: SubmissionPrintConfig): {
  pc: string;
  pt?: string;
  lm?: string;
} {
  const parts: string[] = [];
  if (cfg.includeF1 !== false) parts.push('f1');
  if (cfg.includeF2 === true) parts.push('f2');
  if (cfg.includeBuktiBayar !== false) parts.push('bb');
  if (cfg.includeInvoiceDocs !== false) parts.push('inv');
  if (cfg.includePettyCashFile !== false) parts.push('lpj');
  if (cfg.includeAccurateMapping !== false) parts.push('am');
  if (cfg.includeSalarySlip === true) parts.push('sg');
  if (cfg.includeSppd !== false) parts.push('sp');
  if (cfg.includeCicilan !== false) parts.push('cc');

  const out: { pc: string; pt?: string; lm?: string } = {
    pc: parts.length > 0 ? parts.join('.') : 'none',
  };
  if (cfg.defaultTab && cfg.defaultTab !== 'both') {
    out.pt = cfg.defaultTab;
  }
  if (cfg.layoutMode && cfg.layoutMode !== 'standard') {
    out.lm = cfg.layoutMode;
  }
  return out;
}

/**
 * Decodes compact URL query params (?pc=f1.bb&pt=...&lm=...) back into Partial<SubmissionPrintConfig>.
 */
export function decodePrintConfigFromSearchParams(
  sp: URLSearchParams
): Partial<SubmissionPrintConfig> | null {
  const pc = sp.get('pc');
  const pt = sp.get('pt');
  const lm = sp.get('lm');
  if (!pc && !pt && !lm) return null;

  const out: Partial<SubmissionPrintConfig> = {};

  if (pc !== null) {
    const tokens = new Set(
      pc
        .toLowerCase()
        .split(/[.,\-_]/)
        .map((t) => t.trim())
        .filter(Boolean)
    );
    out.includeF1 = tokens.has('f1');
    out.includeF2 = tokens.has('f2');
    out.includeBuktiBayar = tokens.has('bb');
    out.includeInvoiceDocs = tokens.has('inv');
    out.includePettyCashFile = tokens.has('lpj');
    out.includeAccurateMapping = tokens.has('am');
    out.includeSalarySlip = tokens.has('sg');
    out.includeSppd = tokens.has('sp');
    out.includeCicilan = tokens.has('cc');
  }

  if (pt && VALID_TABS.includes(pt as PrintTabMode)) {
    out.defaultTab = pt as PrintTabMode;
  }

  if (lm && (VALID_LAYOUTS as readonly string[]).includes(lm)) {
    out.layoutMode = lm as 'standard' | 'compact_70' | 'eco_1page';
  }

  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Returns short human-readable labels for the active printed sections.
 */
export function summarizePrintConfigLabels(
  cfg: SubmissionPrintConfig,
  context?: {
    hasPettyCash?: boolean;
    hasAccurateMapping?: boolean;
    isSalary?: boolean;
    hasSppd?: boolean;
    isCicilan?: boolean;
  }
): string[] {
  const tab = cfg.defaultTab || 'both';
  if (tab === 'pengajuan') {
    return cfg.includeF2 ? ['Hanya F1', 'F2'] : ['Hanya F1'];
  }
  if (tab === 'pengeluaran') return ['Hanya Bukti Bayar'];
  if (tab === 'lampiran') return ['Hanya Lampiran'];
  if (tab === 'slip_gaji') return ['Hanya Slip Gaji'];
  if (tab === 'sppd_sheet') return ['Hanya SPPD & Visum'];
  if (tab === 'lembar_cicilan') return ['Hanya Lembar Cicilan'];
  if (tab === 'accurate_mapping') return ['Hanya Pemetaan Accurate (Opsi 2)'];

  const labels: string[] = [];
  if (cfg.includeF1 !== false) labels.push('F1');
  if (cfg.includeF2 === true) labels.push('F2');
  if (cfg.includeBuktiBayar !== false) labels.push('Bukti Bayar');
  if (cfg.includeInvoiceDocs !== false) labels.push('Invoice / B1');
  if (context?.hasPettyCash && cfg.includePettyCashFile !== false) labels.push('LPJ Petty Cash');
  if (context?.hasAccurateMapping && cfg.includeAccurateMapping !== false) labels.push('Pemetaan Accurate');
  if (context?.isSalary && cfg.includeSalarySlip === true) labels.push('Slip Gaji');
  if (context?.hasSppd && cfg.includeSppd !== false) labels.push('SPPD');
  if (context?.isCicilan && cfg.includeCicilan !== false) labels.push('Cicilan');

  return labels.length > 0 ? labels : ['Tidak ada lembar dipilih'];
}

export function isPrintConfigEqual(
  a: Required<Omit<SubmissionPrintConfig, 'updatedAt'>>,
  b: Required<Omit<SubmissionPrintConfig, 'updatedAt'>>
): boolean {
  return (
    a.defaultTab === b.defaultTab &&
    a.layoutMode === b.layoutMode &&
    a.includeF1 === b.includeF1 &&
    a.includeF2 === b.includeF2 &&
    a.includeBuktiBayar === b.includeBuktiBayar &&
    a.includeInvoiceDocs === b.includeInvoiceDocs &&
    a.includePettyCashFile === b.includePettyCashFile &&
    a.includeAccurateMapping === b.includeAccurateMapping &&
    a.includeSalarySlip === b.includeSalarySlip &&
    a.includeSppd === b.includeSppd &&
    a.includeCicilan === b.includeCicilan
  );
}
