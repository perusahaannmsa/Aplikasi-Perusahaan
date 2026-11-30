import { Submission } from '../types';

export interface DriveCompletenessResult {
  hasF1: boolean;
  hasF2: boolean;
  hasUnarchivedRawFiles: boolean;
  hasUnarchivedPayment: boolean;
  hasUnarchivedPetty: boolean;
  isComplete: boolean;
  needsSync: boolean;
}

/**
 * Single source of truth for checking whether a voucher's F1/F2 & attachments
 * are already archived in Google Drive. Shared between DriveSyncMass and SubmissionsList
 * so their counters and notification banners always match 100%.
 */
export function checkSubmissionDriveCompleteness(sub: Submission): DriveCompletenessResult {
  if (sub.driveArchived) {
    return {
      hasF1: true,
      hasF2: true,
      hasUnarchivedRawFiles: false,
      hasUnarchivedPayment: false,
      hasUnarchivedPetty: false,
      isComplete: true,
      needsSync: false,
    };
  }

  const driveFiles = sub.googleDriveFiles || [];

  const hasF1 = driveFiles.some(
    (f) =>
      (f.isF1 ||
        (f.name &&
          (f.name.startsWith('F1 -') ||
            f.name.startsWith('F1-') ||
            f.name.toUpperCase() === 'F1.PDF'))) &&
      !!f.url &&
      f.url.includes('drive.google.com')
  );

  const isF2Required =
    sub.showF2 !== undefined
      ? !!sub.showF2
      : typeof window !== 'undefined' &&
        localStorage.getItem('nmsa_voucher_show_f2') === 'true';

  const hasF2File = driveFiles.some(
    (f) =>
      (f.isF2 ||
        (f.name &&
          (f.name.startsWith('F2 -') ||
            f.name.startsWith('F2-') ||
            f.name.toUpperCase() === 'F2.PDF'))) &&
      !!f.url &&
      f.url.includes('drive.google.com')
  );

  const hasF2 = !isF2Required || hasF2File;

  const rawFiles = sub.files || [];
  const hasUnarchivedRawFiles = rawFiles.some(
    (f) => !f.isDrive && (!f.url || !f.url.includes('drive.google.com'))
  );

  const hasUnarchivedPayment = Boolean(
    sub.buktiPembayaran &&
      (!sub.buktiPembayaran.url || !sub.buktiPembayaran.url.includes('drive.google.com'))
  );

  const hasUnarchivedPetty = Boolean(
    sub.isPettyCash &&
      sub.pettyCashFile &&
      (!sub.pettyCashFile.url || !sub.pettyCashFile.url.includes('drive.google.com'))
  );

  const isComplete =
    hasF1 &&
    hasF2 &&
    !hasUnarchivedRawFiles &&
    !hasUnarchivedPayment &&
    !hasUnarchivedPetty;

  return {
    hasF1,
    hasF2,
    hasUnarchivedRawFiles,
    hasUnarchivedPayment,
    hasUnarchivedPetty,
    isComplete,
    needsSync: !isComplete,
  };
}
