import {
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  Student,
} from '../types/models';

const THAI_MONTH_NAMES = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
] as const;

export const DRIVE_ROOT_CATEGORIES = {
  FUND: '01_สลิปเก็บเงินกองกลาง',
  DUTY: '02_สลิปค่าปรับเวร',
  EXPENSE: '03_ใบเสร็จรายจ่าย',
  BACKUP: '04_ไฟล์สำรองข้อมูล',
} as const;

/**
 * Sanitizes a folder or file name segment so it is safe on Google Drive, Windows, macOS, and Android.
 */
export function sanitizeDriveName(raw: string, maxLen = 70): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[/\\:*?"<>|#%]+/g, '-')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '');
  return (cleaned || 'ไม่ระบุ').slice(0, maxLen);
}

/**
 * Parses YYYY-MM-DD (or ISO datetime) into { adYear, beYear, month, day } safely.
 */
function parseIsoDateParts(isoDate?: string): {
  adYear: number;
  beYear: number;
  month: number;
  day: number;
} {
  const clean = String(isoDate || '').slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const rawYear = parseInt(m[1], 10);
    const month = Math.min(12, Math.max(1, parseInt(m[2], 10)));
    const day = Math.min(31, Math.max(1, parseInt(m[3], 10)));
    const adYear = rawYear > 2400 ? rawYear - 543 : rawYear;
    const beYear = rawYear > 2400 ? rawYear : rawYear + 543;
    return { adYear, beYear, month, day };
  }
  const now = new Date();
  const adYear = now.getFullYear();
  return {
    adYear,
    beYear: adYear + 543,
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

/**
 * Formats sortable Buddhist-Era month folder name: e.g. "2569-12_ธันวาคม"
 */
export function formatThaiMonthFolder(isoDate?: string): string {
  const { beYear, month } = parseIsoDateParts(isoDate);
  const mm = String(month).padStart(2, '0');
  const monthName = THAI_MONTH_NAMES[month - 1] || 'ไม่ระบุเดือน';
  return `${beYear}-${mm}_${monthName}`;
}

/**
 * Formats sortable Buddhist-Era date string: e.g. "2569-12-06"
 */
export function formatSortableBeDate(isoDate?: string): string {
  const { beYear, month, day } = parseIsoDateParts(isoDate);
  return `${beYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Formats DD-MM-BBBB (Buddhist Era) with hyphens (safe for filenames).
 */
export function formatFilenameBeDate(isoDate?: string): string {
  const { beYear, month, day } = parseIsoDateParts(isoDate);
  return `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${beYear}`;
}

export function getExtensionFromDataUrl(dataUrl: string): 'webp' | 'png' | 'jpg' {
  if (dataUrl.startsWith('data:image/webp')) return 'webp';
  if (dataUrl.startsWith('data:image/png')) return 'png';
  return 'jpg';
}

export interface DriveTargetSpec {
  folderPath: string[];
  fileName: string;
}

/**
 * Builds organized Drive folder path and zero-padded student-number filename for a Fund Payment slip:
 *   01_สลิปเก็บเงินกองกลาง / 2569-12_ธันวาคม / 2569-12-10_เงินห้องเดือนธันวาครั้งที่1 / เลขที่_01_ชื่อ_นามสกุล_วันที่_06-12-2569_20บาท.webp
 */
export function buildFundSlipDriveTarget(params: {
  studentNumber: number;
  studentName: string;
  roundTitle: string;
  roundDueDate?: string;
  paymentDate?: string;
  amount?: number;
  dataUrl?: string;
}): DriveTargetSpec {
  const referenceDate = params.roundDueDate || params.paymentDate;
  const monthFolder = formatThaiMonthFolder(referenceDate);
  const roundPrefix = formatSortableBeDate(referenceDate);
  const roundFolder = `${roundPrefix}_${sanitizeDriveName(params.roundTitle, 48)}`;

  const num = String(Math.max(0, Math.floor(params.studentNumber))).padStart(2, '0');
  const safeStudent = sanitizeDriveName(params.studentName, 45);
  const payDateLabel = formatFilenameBeDate(params.paymentDate || referenceDate);
  const amountTag =
    typeof params.amount === 'number' && params.amount > 0
      ? `_${Math.round(params.amount)}บาท`
      : '';
  const ext = params.dataUrl ? getExtensionFromDataUrl(params.dataUrl) : 'webp';

  return {
    folderPath: [DRIVE_ROOT_CATEGORIES.FUND, monthFolder, roundFolder],
    fileName: `เลขที่_${num}_${safeStudent}_วันที่_${payDateLabel}${amountTag}.${ext}`,
  };
}

/**
 * Builds organized Drive folder path and zero-padded student-number filename for a Duty Fine slip:
 *   02_สลิปค่าปรับเวร / 2569-12_ธันวาคม / เลขที่_05_ชื่อ_นามสกุล_เวรวันที่_06-12-2569_10บาท.webp
 */
export function buildDutySlipDriveTarget(params: {
  studentNumber: number;
  studentName: string;
  dutyDate: string;
  paymentDate?: string;
  fineAmount?: number;
  dataUrl?: string;
}): DriveTargetSpec {
  const monthFolder = formatThaiMonthFolder(params.dutyDate || params.paymentDate);
  const num = String(Math.max(0, Math.floor(params.studentNumber))).padStart(2, '0');
  const safeStudent = sanitizeDriveName(params.studentName, 45);
  const dutyDateLabel = formatFilenameBeDate(params.dutyDate || params.paymentDate);
  const amountTag =
    typeof params.fineAmount === 'number' && params.fineAmount > 0
      ? `_${Math.round(params.fineAmount)}บาท`
      : '';
  const ext = params.dataUrl ? getExtensionFromDataUrl(params.dataUrl) : 'webp';

  return {
    folderPath: [DRIVE_ROOT_CATEGORIES.DUTY, monthFolder],
    fileName: `เลขที่_${num}_${safeStudent}_เวรวันที่_${dutyDateLabel}${amountTag}.${ext}`,
  };
}

/**
 * Builds organized Drive folder path and chronologically sortable filename for an Expense receipt:
 *   03_ใบเสร็จรายจ่าย / 2569-12_ธันวาคม / 2569-12-06_อุปกรณ์ทำความสะอาด_ซื้อไม้กวาด_50บาท.webp
 */
export function buildExpenseReceiptDriveTarget(params: {
  title: string;
  category: string;
  date: string;
  amount?: number;
  dataUrl?: string;
}): DriveTargetSpec {
  const monthFolder = formatThaiMonthFolder(params.date);
  const datePrefix = formatSortableBeDate(params.date);
  const safeCategory = sanitizeDriveName(params.category, 25);
  const safeTitle = sanitizeDriveName(params.title, 40);
  const amountTag =
    typeof params.amount === 'number' && params.amount > 0
      ? `_${Math.round(params.amount)}บาท`
      : '';
  const ext = params.dataUrl ? getExtensionFromDataUrl(params.dataUrl) : 'webp';

  return {
    folderPath: [DRIVE_ROOT_CATEGORIES.EXPENSE, monthFolder],
    fileName: `${datePrefix}_${safeCategory}_${safeTitle}${amountTag}.${ext}`,
  };
}

/**
 * Builds organized Drive folder path for JSON backups:
 *   04_ไฟล์สำรองข้อมูล / 2569-12_ธันวาคม / backup_กองกลางห้อง2_2569-12-06.json
 */
export function buildBackupDriveTarget(classroomName: string, isoDate: string): DriveTargetSpec {
  const monthFolder = formatThaiMonthFolder(isoDate);
  const datePrefix = formatSortableBeDate(isoDate);
  const safeRoom = sanitizeDriveName(classroomName || 'กองกลางห้อง2', 40);
  return {
    folderPath: [DRIVE_ROOT_CATEGORIES.BACKUP, monthFolder],
    fileName: `backup_${safeRoom}_${datePrefix}.json`,
  };
}

/**
 * Extracts Google Drive file ID from common Drive URL formats.
 */
export function extractDriveFileId(driveUrl?: string): string | null {
  if (!driveUrl) return null;
  const trimmed = driveUrl.trim();
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch) return fileMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return idParamMatch[1];
  return null;
}

/**
 * Returns a direct public thumbnail image URL for a Google Drive file (works without Google login once file is shared as anyone-reader).
 */
export function getDrivePublicImageUrl(driveFileIdOrUrl?: string, width = 1600): string | undefined {
  if (!driveFileIdOrUrl) return undefined;
  const trimmed = driveFileIdOrUrl.trim();
  const id = trimmed.startsWith('http') ? extractDriveFileId(trimmed) : trimmed;
  if (!id || !/^[a-zA-Z0-9_-]{10,}$/.test(id)) return undefined;
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${width}`;
}

export type SlipMigrationKind = 'fund' | 'duty' | 'expense';

export interface SlipMigrationItem {
  kind: SlipMigrationKind;
  recordId: string;
  label: string;
  sortKey: string;
  dataUrl: string;
  bytes: number;
  target: DriveTargetSpec;
  payment?: FundPayment;
  dutyRecord?: DutyRecord;
  expense?: Expense;
}

export interface SlipMigrationPlan {
  items: SlipMigrationItem[];
  fundCount: number;
  dutyCount: number;
  expenseCount: number;
  totalCount: number;
  estimatedBytes: number;
  estimatedKb: number;
  estimatedReadUnitsSavedPerOpen: number;
  previewFolders: string[];
}

/**
 * Scans all records that still store embedded base64 images in Firestore and builds
 * a deterministically sorted migration plan (Month -> Round/Category -> Student Number).
 */
export function buildSlipMigrationPlan(params: {
  students: Student[];
  fundRounds: FundRound[];
  payments: FundPayment[];
  dutyRecords: DutyRecord[];
  expenses: Expense[];
}): SlipMigrationPlan {
  const studentMap = new Map(params.students.map((s) => [s.id, s]));
  const roundMap = new Map(params.fundRounds.map((r) => [r.id, r]));
  const items: SlipMigrationItem[] = [];
  const folderSet = new Set<string>();

  let fundCount = 0;
  let dutyCount = 0;
  let expenseCount = 0;

  const isPendingMigrationImage = (val?: string) =>
    Boolean(val && (val.startsWith('data:image/') || val === '__LAZY__'));
  const estimatePendingBytes = (val: string) => (val === '__LAZY__' ? 26000 : val.length);

  for (const p of params.payments) {
    if (!isPendingMigrationImage(p.slipDataUrl)) continue;
    const student = studentMap.get(p.studentId);
    const round = roundMap.get(p.roundId);
    const num = student?.number ?? 999;
    const name = student ? `${student.firstName} ${student.lastName}` : p.payerAccountName || p.studentId;
    const roundTitle = round?.title || p.roundId;
    const payDate = (p.transferDateTime || p.submittedAt || round?.dueDate || '').slice(0, 10);
    const target = buildFundSlipDriveTarget({
      studentNumber: num,
      studentName: name,
      roundTitle,
      roundDueDate: round?.dueDate,
      paymentDate: payDate,
      amount: p.amount,
      dataUrl: p.slipDataUrl === '__LAZY__' ? undefined : p.slipDataUrl,
    });
    folderSet.add(target.folderPath.join(' / '));
    fundCount += 1;
    items.push({
      kind: 'fund',
      recordId: p.id,
      label: `เลขที่ ${num} ${name} (${roundTitle})`,
      sortKey: `1|${target.folderPath.join('|')}|${String(num).padStart(3, '0')}|${payDate}`,
      dataUrl: p.slipDataUrl,
      bytes: estimatePendingBytes(p.slipDataUrl),
      target,
      payment: p,
    });
  }

  for (const d of params.dutyRecords) {
    if (!isPendingMigrationImage(d.slipDataUrl)) continue;
    const student = studentMap.get(d.studentId);
    const num = student?.number ?? 999;
    const name = student ? `${student.firstName} ${student.lastName}` : d.payerAccountName || d.studentId;
    const target = buildDutySlipDriveTarget({
      studentNumber: num,
      studentName: name,
      dutyDate: d.date,
      paymentDate: (d.transferDateTime || d.date).slice(0, 10),
      fineAmount: d.fineAmount,
      dataUrl: d.slipDataUrl === '__LAZY__' ? undefined : d.slipDataUrl,
    });
    folderSet.add(target.folderPath.join(' / '));
    dutyCount += 1;
    items.push({
      kind: 'duty',
      recordId: d.id,
      label: `เลขที่ ${num} ${name} (ค่าปรับเวร ${formatFilenameBeDate(d.date)})`,
      sortKey: `2|${target.folderPath.join('|')}|${String(num).padStart(3, '0')}|${d.date}`,
      dataUrl: d.slipDataUrl,
      bytes: estimatePendingBytes(d.slipDataUrl),
      target,
      dutyRecord: d,
    });
  }

  for (const ex of params.expenses) {
    if (!isPendingMigrationImage(ex.receiptDataUrl)) continue;
    const target = buildExpenseReceiptDriveTarget({
      title: ex.title,
      category: ex.category,
      date: ex.date,
      amount: ex.amount,
      dataUrl: ex.receiptDataUrl === '__LAZY__' ? undefined : ex.receiptDataUrl,
    });
    folderSet.add(target.folderPath.join(' / '));
    expenseCount += 1;
    items.push({
      kind: 'expense',
      recordId: ex.id,
      label: `ใบเสร็จ ${ex.title} (${formatFilenameBeDate(ex.date)})`,
      sortKey: `3|${target.folderPath.join('|')}|${ex.date}|${ex.title}`,
      dataUrl: ex.receiptDataUrl,
      bytes: estimatePendingBytes(ex.receiptDataUrl),
      target,
      expense: ex,
    });
  }

  items.sort((a, b) => a.sortKey.localeCompare(b.sortKey, 'th'));

  const estimatedBytes = items.reduce((sum, item) => sum + item.bytes, 0);
  const estimatedKb = Math.round(estimatedBytes / 1024);
  const estimatedReadUnitsSavedPerOpen = Math.ceil(estimatedBytes / 4096);

  return {
    items,
    fundCount,
    dutyCount,
    expenseCount,
    totalCount: items.length,
    estimatedBytes,
    estimatedKb,
    estimatedReadUnitsSavedPerOpen,
    previewFolders: Array.from(folderSet).sort((a, b) => a.localeCompare(b, 'th')),
  };
}
