import {
  ActiveDutyDay,
  ClassroomSettings,
  DutyDay,
  FundPayment,
  FundRound,
  LedgerEntry,
  Student,
} from '../types/models';
import { getStudentShortName } from './finance';

export const DUTY_DAY_LABELS: Record<DutyDay, string> = {
  [DutyDay.MON]: 'วันจันทร์',
  [DutyDay.TUE]: 'วันอังคาร',
  [DutyDay.WED]: 'วันพุธ',
  [DutyDay.THU]: 'วันพฤหัสบดี',
  [DutyDay.FRI]: 'วันศุกร์',
  [DutyDay.NONE]: 'ยังไม่ได้กำหนด',
};

export const ACTIVE_DUTY_DAYS: ActiveDutyDay[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getNowLocalDateTimeInput(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

export function getDayOfWeekFromIsoDate(isoDate: string): ActiveDutyDay {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return 'mon';
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = dt.getDay(); // 0=Sun, 1=Mon...5=Fri, 6=Sat
  const map: Record<number, ActiveDutyDay> = {
    1: 'mon',
    2: 'tue',
    3: 'wed',
    4: 'thu',
    5: 'fri',
  };
  return map[day] || 'mon';
}

/**
 * Formats ISO date (YYYY-MM-DD or YYYY-MM-DDTHH:mm) into DD/MM/BBBB (Buddhist Era, พ.ศ.)
 */
export function formatThaiBuddhistDate(isoDate: string): string {
  if (!isoDate || isoDate === '0000-00-00') return 'ยกยอดเริ่มต้น';
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return isoDate;
  const year = parseInt(parts[0], 10);
  if (Number.isNaN(year)) return isoDate;
  const beYear = year > 2400 ? year : year + 543;
  return `${parts[2]}/${parts[1]}/${beYear}`;
}

/**
 * Formats auto-generated Google Drive slip filename strictly matching:
 * "01_ชื่อนักเรียน_วันที่_วัน/เดือน/ปี.jpg" (2-digit padded student number and พ.ศ. year)
 */
export function formatSlipDriveFilename(
  studentNumber: number,
  studentName: string,
  isoDate: string,
): string {
  const num = String(Math.max(0, Math.floor(studentNumber))).padStart(2, '0');
  const safeName = studentName.trim().replace(/\s+/g, '_').replace(/[\\:*?"<>|]/g, '');
  const thaiDate = formatThaiBuddhistDate(isoDate || getTodayIsoDate());
  return `${num}_${safeName}_วันที่_${thaiDate}.jpg`;
}

const DAY_PARSE_MAP: Record<string, DutyDay> = {
  mon: DutyDay.MON,
  monday: DutyDay.MON,
  'จันทร์': DutyDay.MON,
  'วันจันทร์': DutyDay.MON,
  'จ': DutyDay.MON,
  'จ.': DutyDay.MON,
  tue: DutyDay.TUE,
  tuesday: DutyDay.TUE,
  'อังคาร': DutyDay.TUE,
  'วันอังคาร': DutyDay.TUE,
  'อ': DutyDay.TUE,
  'อ.': DutyDay.TUE,
  wed: DutyDay.WED,
  wednesday: DutyDay.WED,
  'พุธ': DutyDay.WED,
  'วันพุธ': DutyDay.WED,
  'พ': DutyDay.WED,
  'พ.': DutyDay.WED,
  thu: DutyDay.THU,
  thursday: DutyDay.THU,
  'พฤหัส': DutyDay.THU,
  'พฤหัสบดี': DutyDay.THU,
  'วันพฤหัสบดี': DutyDay.THU,
  'พฤ': DutyDay.THU,
  'พฤ.': DutyDay.THU,
  fri: DutyDay.FRI,
  friday: DutyDay.FRI,
  'ศุกร์': DutyDay.FRI,
  'วันศุกร์': DutyDay.FRI,
  'ศ': DutyDay.FRI,
  'ศ.': DutyDay.FRI,
};

export interface ParsedBatchStudent {
  number: number;
  prefix: string;
  firstName: string;
  lastName: string;
  nickname: string;
  dutyDay: DutyDay;
}

/**
 * Parses pasted student rows (supports comma, tab, or whitespace separation).
 * Example formats:
 *   1, ด.ช., สมชาย, ใจดี, ชาย, จันทร์
 *   2 ด.ญ. มานี มีใจ นี อังคาร
 *   3 นาย กิตติ พัฒนา
 */
export function parseBatchStudents(rawText: string, startingNumber = 1): ParsedBatchStudent[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const results: ParsedBatchStudent[] = [];
  let autoNum = startingNumber;

  for (const line of lines) {
    const tokens = line.includes('\t')
      ? line.split('\t').map((t) => t.trim()).filter(Boolean)
      : line.includes(',')
      ? line.split(',').map((t) => t.trim()).filter(Boolean)
      : line.split(/\s+/).filter(Boolean);

    if (tokens.length === 0) continue;

    let idx = 0;
    let num = autoNum;
    if (/^\d+$/.test(tokens[0])) {
      num = Math.min(999, Math.max(1, parseInt(tokens[0], 10)));
      idx = 1;
    }

    const knownPrefixes = ['ด.ช.', 'ด.ญ.', 'เด็กชาย', 'เด็กหญิง', 'นาย', 'นางสาว', 'น.ส.'];
    let prefix = 'นาย';
    if (tokens[idx] && knownPrefixes.includes(tokens[idx])) {
      prefix = tokens[idx];
      idx += 1;
    } else if (tokens[idx]) {
      // Handle attached prefix like "ด.ช.สมชาย"
      const matchedPrefix = knownPrefixes.find((p) => tokens[idx].startsWith(p) && tokens[idx].length > p.length);
      if (matchedPrefix) {
        prefix = matchedPrefix;
        tokens[idx] = tokens[idx].slice(matchedPrefix.length);
      }
    }

    const firstName = tokens[idx] || '';
    const lastName = tokens[idx + 1] || '-';
    if (!firstName) continue;

    let nickname = '';
    let dutyDay: DutyDay = DutyDay.NONE;

    const rest = tokens.slice(idx + 2);
    for (const token of rest) {
      const mappedDay = DAY_PARSE_MAP[token.toLowerCase()] || DAY_PARSE_MAP[token];
      if (mappedDay) {
        dutyDay = mappedDay;
      } else if (!nickname) {
        nickname = token;
      }
    }

    results.push({
      number: num,
      prefix: prefix.slice(0, 30),
      firstName: firstName.slice(0, 80),
      lastName: lastName.slice(0, 80),
      nickname: nickname.slice(0, 40),
      dutyDay,
    });
    autoNum = num + 1;
  }

  return results;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates an Excel-ready UTF-8 BOM CSV report containing:
 * Section 1: Per-student payment status matrix across all fund rounds
 * Section 2: Complete income & expense ledger with running balance
 */
export function generateCsvReport(
  settings: ClassroomSettings,
  students: Student[],
  rounds: FundRound[],
  payments: FundPayment[],
  ledgerEntries: LedgerEntry[],
): string {
  const rows: string[] = [];

  rows.push([`รายงานการเงินห้องเรียน: ${settings.classroomName}`, `ปีการศึกษา ${settings.academicYear}`].map(escapeCsvCell).join(','));
  rows.push('');

  // Section 1: Student payment status per round
  rows.push(['ส่วนที่ 1: ตารางสถานะการจ่ายเงินกองกลางรายบุคคล'].map(escapeCsvCell).join(','));
  const header1 = [
    'เลขที่',
    'ชื่อ-นามสกุล',
    'ชื่อเล่น',
    'วันทำเวร',
    ...rounds.map((r) => `${r.title} (${r.amountPerStudent} บ.)`),
    'ยอดชำระแล้วรวม (บาท)',
  ];
  rows.push(header1.map(escapeCsvCell).join(','));

  const sortedStudents = [...students].sort((a, b) => a.number - b.number);
  for (const s of sortedStudents) {
    let paidSum = 0;
    const roundCols = rounds.map((r) => {
      const p = payments.find((item) => item.roundId === r.id && item.studentId === s.id);
      if (p?.status === 'approved') {
        paidSum += p.amount;
        return 'จ่ายแล้ว';
      }
      if (p?.status === 'pending') return 'รอตรวจสอบ';
      if (p?.status === 'rejected') return 'ถูกปฏิเสธ/ยังไม่จ่าย';
      return 'ยังไม่จ่าย';
    });

    rows.push(
      [
        s.number,
        getStudentShortName(s),
        s.nickname || '-',
        DUTY_DAY_LABELS[s.dutyDay] || '-',
        ...roundCols,
        paidSum,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  rows.push('');
  rows.push(['ส่วนที่ 2: บัญชีรายรับ-รายจ่าย (เดินบัญชีทั้งหมด)'].map(escapeCsvCell).join(','));
  rows.push(
    ['วันที่', 'ประเภท', 'รายการ', 'รายละเอียด', 'รายรับ (บาท)', 'รายจ่าย (บาท)', 'ยอดคงเหลือสะสม (บาท)']
      .map(escapeCsvCell)
      .join(','),
  );

  for (const entry of ledgerEntries) {
    rows.push(
      [
        formatThaiBuddhistDate(entry.date),
        entry.typeLabel,
        entry.title,
        entry.subtitle,
        entry.income,
        entry.expense,
        entry.runningBalance,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return `\uFEFF${rows.join('\r\n')}`;
}

/**
 * Deterministic SHA-256 hash of Treasurer PIN with static domain salt.
 */
export async function hashPin(pin: string): Promise<string> {
  const salted = `kongklang-room2-v1::${pin.trim()}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(salted);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback deterministic FNV-1a 64-bit hex for non-subtle contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < salted.length; i++) {
    const c = salted.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function triggerFileDownload(content: string | Blob, filename: string, mimeType: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
