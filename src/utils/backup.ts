import {
  ActiveDutyDay,
  BackupBundle,
  ClassroomSettings,
  DutyDay,
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  Student,
} from '../types/models';
import { getDayOfWeekFromIsoDate, getTodayIsoDate, hashPin } from './formatting';

export type BackupSourceFormat = 'current' | 'legacy' | 'hybrid';

export interface ParsedBackupResult {
  bundle: BackupBundle;
  sourceFormat: BackupSourceFormat;
  warnings: string[];
}

type UnknownRecord = Record<string, unknown>;

const KNOWN_PREFIXES = ['เด็กชาย', 'เด็กหญิง', 'นางสาว', 'ด.ช.', 'ด.ญ.', 'น.ส.', 'นาย'];

const DUTY_DAY_MAP: Record<string, DutyDay> = {
  mon: DutyDay.MON,
  monday: DutyDay.MON,
  '1': DutyDay.MON,
  'จันทร์': DutyDay.MON,
  'วันจันทร์': DutyDay.MON,
  'จ': DutyDay.MON,
  'จ.': DutyDay.MON,
  tue: DutyDay.TUE,
  tues: DutyDay.TUE,
  tuesday: DutyDay.TUE,
  '2': DutyDay.TUE,
  'อังคาร': DutyDay.TUE,
  'วันอังคาร': DutyDay.TUE,
  'อ': DutyDay.TUE,
  'อ.': DutyDay.TUE,
  wed: DutyDay.WED,
  wednesday: DutyDay.WED,
  '3': DutyDay.WED,
  'พุธ': DutyDay.WED,
  'วันพุธ': DutyDay.WED,
  'พ': DutyDay.WED,
  'พ.': DutyDay.WED,
  thu: DutyDay.THU,
  thur: DutyDay.THU,
  thurs: DutyDay.THU,
  thursday: DutyDay.THU,
  '4': DutyDay.THU,
  'พฤหัส': DutyDay.THU,
  'พฤหัสบดี': DutyDay.THU,
  'วันพฤหัสบดี': DutyDay.THU,
  'พฤ': DutyDay.THU,
  'พฤ.': DutyDay.THU,
  fri: DutyDay.FRI,
  friday: DutyDay.FRI,
  '5': DutyDay.FRI,
  'ศุกร์': DutyDay.FRI,
  'วันศุกร์': DutyDay.FRI,
  'ศ': DutyDay.FRI,
  'ศ.': DutyDay.FRI,
  none: DutyDay.NONE,
  '-': DutyDay.NONE,
  'ไม่มี': DutyDay.NONE,
};

function isPlainObject(val: unknown): val is UnknownRecord {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function asString(val: unknown, fallback = ''): string {
  if (val === null || val === undefined) return fallback;
  return String(val);
}

function asFiniteNumber(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeTimestampToIso(val: unknown, fallbackIso: string): string {
  if (val === null || val === undefined || val === '') return fallbackIso;

  // Firestore Timestamp object ({ seconds, nanoseconds } or { _seconds, _nanoseconds })
  if (isPlainObject(val)) {
    const secs = val.seconds ?? val._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      return new Date(secs * 1000).toISOString();
    }
    return fallbackIso;
  }

  // Unix timestamp in ms or seconds
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val > 1e11 ? val : val * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? fallbackIso : d.toISOString();
  }

  const str = String(val).trim();
  if (!str) return fallbackIso;

  // Already ISO-like YYYY-MM-DD or YYYY-MM-DDTHH:mm...
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 40);
  }

  // Slash date DD/MM/YYYY or DD/MM/BBBB (Buddhist Era)
  const dmyMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, '0');
    const mm = dmyMatch[2].padStart(2, '0');
    let yyyy = parseInt(dmyMatch[3], 10);
    if (yyyy > 2400) yyyy -= 543;
    if (dmyMatch[4] && dmyMatch[5]) {
      return `${yyyy}-${mm}-${dd}T${dmyMatch[4].padStart(2, '0')}:${dmyMatch[5]}`;
    }
    return `${yyyy}-${mm}-${dd}`;
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return fallbackIso;
}

function normalizeIsoDate(val: unknown, fallbackDate: string): string {
  const iso = normalizeTimestampToIso(val, fallbackDate);
  const candidate = iso.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
    return candidate;
  }
  return fallbackDate;
}

function normalizeDutyDay(val: unknown): DutyDay {
  if (val === null || val === undefined) return DutyDay.NONE;
  const raw = String(val).trim();
  if (!raw) return DutyDay.NONE;
  return DUTY_DAY_MAP[raw.toLowerCase()] || DUTY_DAY_MAP[raw] || DutyDay.NONE;
}

function normalizeActiveDutyDay(val: unknown, fallbackIsoDate: string): ActiveDutyDay {
  const mapped = normalizeDutyDay(val);
  if (mapped !== DutyDay.NONE) {
    return mapped as ActiveDutyDay;
  }
  return getDayOfWeekFromIsoDate(fallbackIsoDate);
}

function toSafeDocId(
  rawId: unknown,
  prefix: string,
  index: number,
  usedIds: Set<string>,
): string {
  const rawStr = asString(rawId).trim();
  let candidate = '';
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(rawStr)) {
    candidate = rawStr;
  } else if (rawStr) {
    const cleaned = rawStr
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 110);
    candidate = cleaned ? `${prefix}_${cleaned}`.slice(0, 120) : `${prefix}_${index + 1}`;
  } else {
    candidate = `${prefix}_${index + 1}`;
  }

  let finalId = candidate;
  let suffix = 2;
  while (usedIds.has(finalId)) {
    finalId = `${candidate.slice(0, 118)}_${suffix}`;
    suffix += 1;
  }
  usedIds.add(finalId);
  return finalId;
}

function splitLegacyStudentName(
  rawPrefix: unknown,
  rawFirstName: unknown,
  rawLastName: unknown,
  rawCombinedName: unknown,
): { prefix: string; firstName: string; lastName: string } {
  let prefix = asString(rawPrefix).trim();
  const explicitFirst = asString(rawFirstName).trim();
  const explicitLast = asString(rawLastName).trim();

  if (explicitFirst) {
    return {
      prefix: (prefix || 'นาย').slice(0, 30),
      firstName: explicitFirst.slice(0, 80),
      lastName: (explicitLast || '-').slice(0, 80),
    };
  }

  let fullName = asString(rawCombinedName).trim();
  if (!fullName) {
    return {
      prefix: (prefix || 'นาย').slice(0, 30),
      firstName: '-',
      lastName: '-',
    };
  }

  // Strip duplicate prefix if fullName already begins with provided prefix
  if (prefix && fullName.startsWith(prefix)) {
    fullName = fullName.slice(prefix.length).trim();
  } else if (!prefix) {
    const matched = KNOWN_PREFIXES.find((p) => fullName.startsWith(p));
    if (matched) {
      prefix = matched;
      fullName = fullName.slice(matched.length).trim();
    }
  }

  const parts = fullName.split(/\s+/).filter(Boolean);
  const firstName = parts[0] || '-';
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : '-';

  return {
    prefix: (prefix || 'นาย').slice(0, 30),
    firstName: firstName.slice(0, 80),
    lastName: lastName.slice(0, 80),
  };
}

function normalizePaymentStatus(rawStatus: unknown): 'pending' | 'approved' | 'rejected' | 'unpaid' {
  const s = asString(rawStatus).trim().toLowerCase();
  if (
    s === 'approved' ||
    s === 'paid' ||
    s === 'verified' ||
    s === 'completed' ||
    s === 'confirmed' ||
    s === 'success' ||
    s === 'จ่ายแล้ว' ||
    s === 'ชำระแล้ว' ||
    s === 'อนุมัติ'
  ) {
    return 'approved';
  }
  if (
    s === 'rejected' ||
    s === 'declined' ||
    s === 'cancelled' ||
    s === 'canceled' ||
    s === 'failed' ||
    s === 'ปฏิเสธ'
  ) {
    return 'rejected';
  }
  if (s === 'unpaid' || s === 'none' || s === 'not_paid' || s === 'ยังไม่จ่าย') {
    return 'unpaid';
  }
  return 'pending';
}

function normalizePaymentMethod(rawMethod: unknown): 'promptpay' | 'cash' {
  const s = asString(rawMethod).trim().toLowerCase();
  if (s === 'cash' || s === 'เงินสด') {
    return 'cash';
  }
  return 'promptpay';
}

function normalizeDutyStatus(rawStatus: unknown): 'done' | 'missed' | 'swapped' {
  const s = asString(rawStatus).trim().toLowerCase();
  if (
    s === 'missed' ||
    s === 'absent' ||
    s === 'skip' ||
    s === 'skipped' ||
    s === 'late' ||
    s === 'ขาดเวร' ||
    s === 'ไม่มาทำเวร' ||
    s === 'ไม่ทำ'
  ) {
    return 'missed';
  }
  if (s === 'swapped' || s === 'swap' || s === 'substitute' || s === 'แลกเวร') {
    return 'swapped';
  }
  return 'done';
}

function normalizeDutyFineStatus(
  rawFineStatus: unknown,
  rawFinePaid: unknown,
  dutyStatus: 'done' | 'missed' | 'swapped',
  fineAmount: number,
): 'none' | 'unpaid' | 'pending' | 'paid' {
  const s = asString(rawFineStatus).trim().toLowerCase();
  if (
    s === 'paid' ||
    s === 'approved' ||
    s === 'completed' ||
    s === 'ชำระแล้ว' ||
    s === 'จ่ายแล้ว' ||
    rawFinePaid === true
  ) {
    return 'paid';
  }
  if (s === 'pending' || s === 'waiting' || s === 'รอตรวจสอบ') {
    return 'pending';
  }
  if (s === 'unpaid' || s === 'owed' || s === 'ยังไม่จ่าย' || s === 'ค้างจ่าย') {
    return 'unpaid';
  }
  if (dutyStatus === 'missed' && fineAmount > 0) {
    return 'unpaid';
  }
  return 'none';
}

function normalizeDutyPaymentMethod(
  rawMethod: unknown,
  fineStatus: 'none' | 'unpaid' | 'pending' | 'paid',
): 'none' | 'promptpay' | 'cash' {
  const s = asString(rawMethod).trim().toLowerCase();
  if (s === 'cash' || s === 'เงินสด') return 'cash';
  if (
    s === 'promptpay' ||
    s === 'transfer' ||
    s === 'qr' ||
    s === 'bank' ||
    s === 'พร้อมเพย์' ||
    s === 'โอน' ||
    s === 'โอนเงิน'
  ) {
    return 'promptpay';
  }
  if (fineStatus === 'paid') return 'cash';
  return 'none';
}

function sanitizeImageDataOrUrl(
  rawVal: unknown,
  maxChars: number,
  label: string,
  warnings: string[],
): string {
  const str = asString(rawVal).trim();
  if (!str) return '';
  if (str.length > maxChars) {
    warnings.push(`ข้ามรูปภาพขนาดใหญ่เกินขีดจำกัด (${label})`);
    return '';
  }
  return str;
}

/**
 * Parses and normalizes JSON backup files from EITHER:
 * 1. Current app schema: { settings, students, fundRounds, payments, dutyRecords, expenses }
 * 2. Legacy web schema:  { config, students, campaigns, payments, expenses, dutyLogs }
 * 3. Hybrid combinations of both schemas.
 */
export async function parseAndNormalizeBackupJson(
  rawInput: unknown,
  fallbackSettings?: Partial<ClassroomSettings>,
): Promise<ParsedBackupResult> {
  if (!isPlainObject(rawInput)) {
    throw new Error('ไฟล์ JSON ไม่ใช่รูปแบบข้อมูลสำรองที่ถูกต้อง');
  }

  // Unwrap `{ data: { ... } }` if the top-level object wraps the backup payload
  let root: UnknownRecord = rawInput;
  const hasKnownKey = (obj: UnknownRecord) =>
    isPlainObject(obj.settings) ||
    isPlainObject(obj.config) ||
    Array.isArray(obj.students) ||
    Array.isArray(obj.fundRounds) ||
    Array.isArray(obj.campaigns) ||
    Array.isArray(obj.payments) ||
    Array.isArray(obj.dutyRecords) ||
    Array.isArray(obj.dutyLogs) ||
    Array.isArray(obj.expenses);

  if (!hasKnownKey(root) && isPlainObject(root.data) && hasKnownKey(root.data)) {
    root = root.data;
  }

  if (!hasKnownKey(root)) {
    throw new Error('ไม่พบโครงสร้างข้อมูลสำรองที่รองรับในไฟล์นี้');
  }

  const hasCurrentMarkers =
    isPlainObject(root.settings) ||
    Array.isArray(root.fundRounds) ||
    Array.isArray(root.dutyRecords);
  const hasLegacyMarkers =
    isPlainObject(root.config) ||
    Array.isArray(root.campaigns) ||
    Array.isArray(root.dutyLogs);

  const sourceFormat: BackupSourceFormat =
    hasLegacyMarkers && hasCurrentMarkers
      ? 'hybrid'
      : hasLegacyMarkers
      ? 'legacy'
      : 'current';

  const nowIso = new Date().toISOString();
  const todayIso = getTodayIsoDate();
  const warnings: string[] = [];

  // 1. Settings / Config
  const rawSettings = isPlainObject(root.settings) ? root.settings : {};
  const rawConfig = isPlainObject(root.config) ? root.config : {};
  const mergedConfig: UnknownRecord = { ...rawConfig, ...rawSettings };

  let treasurerPinHash = asString(mergedConfig.treasurerPinHash).trim();
  if (treasurerPinHash.length < 8) {
    const legacyPin = asString(mergedConfig.treasurerPin).trim();
    if (legacyPin) {
      treasurerPinHash = /^[a-f0-9]{64}$/i.test(legacyPin)
        ? legacyPin
        : await hashPin(legacyPin);
    } else if (fallbackSettings?.treasurerPinHash && fallbackSettings.treasurerPinHash.length >= 8) {
      treasurerPinHash = fallbackSettings.treasurerPinHash;
    } else {
      treasurerPinHash = await hashPin('1234');
    }
  }

  const incomingPromptPayId = asString(mergedConfig.promptPayId).trim();
  const incomingPromptPayName = asString(mergedConfig.promptPayName).trim();
  const incomingQr = asString(mergedConfig.customQrDataUrl ?? mergedConfig.qrImageUrl).trim();
  const incomingDriveFolderId = asString(mergedConfig.driveFolderId).trim();

  const resolvedPromptPayId = (
    incomingPromptPayId || asString(fallbackSettings?.promptPayId).trim()
  ).slice(0, 32);
  const resolvedPromptPayName = (
    !incomingPromptPayId &&
    fallbackSettings?.promptPayId?.trim() &&
    fallbackSettings?.promptPayName?.trim()
      ? fallbackSettings.promptPayName.trim()
      : incomingPromptPayName || asString(fallbackSettings?.promptPayName).trim()
  ).slice(0, 100);
  const resolvedRawQr = incomingQr || asString(fallbackSettings?.customQrDataUrl).trim();
  const resolvedDriveFolderId = (
    incomingDriveFolderId || asString(fallbackSettings?.driveFolderId).trim()
  ).slice(0, 128);

  const settings: ClassroomSettings = {
    classroomName:
      asString(
        mergedConfig.classroomName ?? mergedConfig.roomName ?? fallbackSettings?.classroomName,
        'กองกลองห้อง2',
      )
        .trim()
        .slice(0, 100) || 'กองกลองห้อง2',
    academicYear:
      asString(
        mergedConfig.academicYear ?? fallbackSettings?.academicYear,
        '2569',
      )
        .trim()
        .slice(0, 20) || '2569',
    defaultDutyFine: Math.min(
      100000,
      Math.max(
        0,
        asFiniteNumber(
          mergedConfig.defaultDutyFine ??
            mergedConfig.dutyFineAmount ??
            fallbackSettings?.defaultDutyFine,
          20,
        ),
      ),
    ),
    openingBalance: Math.min(
      10000000,
      Math.max(
        -10000000,
        asFiniteNumber(
          mergedConfig.openingBalance ??
            mergedConfig.initialFund ??
            fallbackSettings?.openingBalance,
          0,
        ),
      ),
    ),
    promptPayId: resolvedPromptPayId,
    promptPayName: resolvedPromptPayName,
    customQrDataUrl: sanitizeImageDataOrUrl(resolvedRawQr, 250000, 'QR Code', warnings),
    driveFolderId: resolvedDriveFolderId,
    treasurerPinHash: treasurerPinHash.slice(0, 128),
    seeded: true,
    updatedAt: normalizeTimestampToIso(mergedConfig.updatedAt, nowIso).slice(0, 40),
  };

  // 2. Students
  const rawStudents = Array.isArray(root.students) ? root.students : [];
  const usedStudentIds = new Set<string>();
  const studentIdMap = new Map<string, string>();
  const studentNoToIdMap = new Map<number, string>();
  const students: Student[] = [];

  rawStudents.forEach((item, idx) => {
    if (!isPlainObject(item)) return;
    const rawId = asString(item.id).trim();
    const safeId = toSafeDocId(rawId, 'stu', idx, usedStudentIds);
    if (rawId) studentIdMap.set(rawId, safeId);

    const studentNum = Math.min(
      999,
      Math.max(1, Math.round(asFiniteNumber(item.number ?? item.studentNo, idx + 1))),
    );
    if (!studentNoToIdMap.has(studentNum)) {
      studentNoToIdMap.set(studentNum, safeId);
    }

    const { prefix, firstName, lastName } = splitLegacyStudentName(
      item.prefix,
      item.firstName,
      item.lastName,
      item.name,
    );

    const rawCustomFine = item.customFineAmount;
    const customFineNum = Math.min(100000, Math.max(0, asFiniteNumber(rawCustomFine, 0)));
    const useCustomFine =
      typeof item.useCustomFine === 'boolean'
        ? item.useCustomFine
        : rawCustomFine !== null &&
          rawCustomFine !== undefined &&
          rawCustomFine !== '' &&
          customFineNum > 0;

    const createdAt = normalizeTimestampToIso(item.createdAt, nowIso).slice(0, 40);
    const updatedAt = normalizeTimestampToIso(item.updatedAt, createdAt).slice(0, 40);

    students.push({
      id: safeId,
      number: studentNum,
      prefix,
      firstName,
      lastName,
      nickname: asString(item.nickname).trim().slice(0, 40),
      dutyDay: normalizeDutyDay(item.dutyDay),
      useCustomFine,
      customFineAmount: useCustomFine ? customFineNum : 0,
      createdAt,
      updatedAt,
    });
  });

  // 3. Fund Rounds / Campaigns
  const rawRoundsSource = [
    ...(Array.isArray(root.fundRounds) ? root.fundRounds : []),
    ...(Array.isArray(root.campaigns) ? root.campaigns : []),
  ];
  const usedRoundIds = new Set<string>();
  const roundIdMap = new Map<string, string>();
  const fundRounds: FundRound[] = [];

  rawRoundsSource.forEach((item, idx) => {
    if (!isPlainObject(item)) return;
    const rawId = asString(item.id).trim();
    if (rawId && roundIdMap.has(rawId)) return; // avoid duplicates in hybrid files
    const safeId = toSafeDocId(rawId, 'round', idx, usedRoundIds);
    if (rawId) roundIdMap.set(rawId, safeId);

    const createdAt = normalizeTimestampToIso(item.createdAt, nowIso).slice(0, 40);
    const updatedAt = normalizeTimestampToIso(item.updatedAt, createdAt).slice(0, 40);
    const rawStatus = asString(item.status, 'open').trim().toLowerCase();
    const status: 'open' | 'closed' =
      rawStatus === 'closed' || rawStatus === 'completed' || rawStatus === 'done'
        ? 'closed'
        : 'open';

    fundRounds.push({
      id: safeId,
      title: asString(item.title, `รอบเก็บเงิน ${idx + 1}`).trim().slice(0, 120) || `รอบเก็บเงิน ${idx + 1}`,
      amountPerStudent: Math.min(
        1000000,
        Math.max(1, asFiniteNumber(item.amountPerStudent, 1)),
      ),
      dueDate: normalizeIsoDate(item.dueDate, createdAt.slice(0, 10) || todayIso),
      category: asString(item.category, 'ค่าห้องประจำเดือน').trim().slice(0, 60) || 'ค่าห้องประจำเดือน',
      description: asString(item.description).trim().slice(0, 500),
      status,
      createdAt,
      updatedAt,
    });
  });

  // Pre-scan dutyLogs / dutyRecords IDs so legacy duplicate `campaignId: "duty_fine"` mirror payments
  // are never double-counted alongside dutyLogs, while still enriching dutyRecords with slip/method info.
  const rawDutySource = [
    ...(Array.isArray(root.dutyRecords) ? root.dutyRecords : []),
    ...(Array.isArray(root.dutyLogs) ? root.dutyLogs : []),
  ];
  const rawDutyIdSet = new Set<string>();
  for (const d of rawDutySource) {
    if (isPlainObject(d)) {
      const idStr = asString(d.id).trim();
      if (idStr) rawDutyIdSet.add(idStr);
    }
  }
  const legacyFinePaymentByDutyId = new Map<string, UnknownRecord>();

  // 4. Payments
  const rawPayments = Array.isArray(root.payments) ? root.payments : [];
  const usedPaymentIds = new Set<string>();
  const payments: FundPayment[] = [];
  let legacyFallbackRoundAdded = false;

  const ensureLegacyFallbackRound = (): string => {
    const fallbackId = 'round_legacy_general';
    if (!legacyFallbackRoundAdded && !usedRoundIds.has(fallbackId)) {
      usedRoundIds.add(fallbackId);
      legacyFallbackRoundAdded = true;
      fundRounds.push({
        id: fallbackId,
        title: 'ประวัติการเก็บเงิน (นำเข้าจากระบบเดิม)',
        amountPerStudent: 1,
        dueDate: todayIso,
        category: 'นำเข้าจากระบบเดิม',
        description: 'รอบเก็บเงินอัตโนมัติสำหรับรายการชำระเงินเดิมที่ไม่ได้ระบุรอบ',
        status: 'closed',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    return fallbackId;
  };

  rawPayments.forEach((item, idx) => {
    if (!isPlainObject(item)) return;
    const mappedStatus = normalizePaymentStatus(item.status);
    // Legacy exports may include placeholder "unpaid" rows; skip so students accurately show as unpaid
    if (mappedStatus === 'unpaid') return;

    const rawRoundId = asString(item.roundId ?? item.campaignId).trim();
    const rawPayId = asString(item.id).trim();
    const strippedDutyId = rawPayId.startsWith('fine_') ? rawPayId.slice('fine_'.length) : rawPayId;
    const isLegacyDutyFineMirror =
      rawRoundId.toLowerCase() === 'duty_fine' ||
      (rawPayId.startsWith('fine_') && !roundIdMap.has(rawRoundId));
    if (isLegacyDutyFineMirror && (rawDutyIdSet.has(strippedDutyId) || rawDutySource.length > 0)) {
      if (strippedDutyId) {
        legacyFinePaymentByDutyId.set(strippedDutyId, item);
      }
      return;
    }

    let safeRoundId = rawRoundId ? roundIdMap.get(rawRoundId) : undefined;
    if (!safeRoundId) {
      if (rawRoundId) {
        safeRoundId = toSafeDocId(rawRoundId, 'round', idx, usedRoundIds);
        roundIdMap.set(rawRoundId, safeRoundId);
      } else {
        safeRoundId = ensureLegacyFallbackRound();
      }
    }

    const rawStudentId = asString(item.studentId).trim();
    const rawStudentNo = asFiniteNumber(item.studentNo, 0);
    let safeStudentId =
      (rawStudentId ? studentIdMap.get(rawStudentId) : undefined) ||
      (rawStudentNo > 0 ? studentNoToIdMap.get(Math.round(rawStudentNo)) : undefined);
    if (!safeStudentId) {
      safeStudentId = toSafeDocId(rawStudentId || `no_${rawStudentNo || idx + 1}`, 'stu', idx, new Set());
    }

    const isLegacyPayment = item.roundId === undefined && item.campaignId !== undefined;
    const preferredCompositeId = `${safeRoundId}_${safeStudentId}`;
    let safePaymentId: string;
    if (
      isLegacyPayment &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(preferredCompositeId) &&
      !usedPaymentIds.has(preferredCompositeId)
    ) {
      safePaymentId = preferredCompositeId;
      usedPaymentIds.add(safePaymentId);
    } else {
      safePaymentId = toSafeDocId(item.id || preferredCompositeId, 'pay', idx, usedPaymentIds);
    }

    const rawAccountType = asString(item.payerAccountType ?? item.type).trim().toLowerCase();
    const payerAccountType: 'self' | 'parent' =
      rawAccountType === 'parent' || rawAccountType === 'ผู้ปกครอง' ? 'parent' : 'self';

    const paidOrTransfer = item.transferDateTime ?? item.paidAt;
    const transferDateTime = paidOrTransfer
      ? normalizeTimestampToIso(paidOrTransfer, '').slice(0, 40)
      : '';
    const submittedAt = normalizeTimestampToIso(
      item.submittedAt ?? item.paidAt ?? item.createdAt,
      nowIso,
    ).slice(0, 40);
    const reviewedAt =
      item.reviewedAt !== undefined
        ? normalizeTimestampToIso(item.reviewedAt, '').slice(0, 40)
        : mappedStatus === 'approved'
        ? (transferDateTime || submittedAt).slice(0, 40)
        : '';

    const slipUrl = sanitizeImageDataOrUrl(
      item.slipDataUrl ?? item.slipUrl ?? '',
      350000,
      `สลิป #${idx + 1}`,
      warnings,
    );

    payments.push({
      id: safePaymentId,
      roundId: safeRoundId,
      studentId: safeStudentId,
      amount: Math.min(1000000, Math.max(0, asFiniteNumber(item.amount, 0))),
      status: mappedStatus,
      paymentMethod: normalizePaymentMethod(item.paymentMethod ?? item.method),
      payerAccountType,
      payerAccountName: asString(item.payerAccountName ?? item.studentName).trim().slice(0, 120),
      transferDateTime,
      slipDataUrl: slipUrl,
      driveFileId: asString(item.driveFileId).trim().slice(0, 128),
      driveFileUrl: asString(item.driveFileUrl ?? item.driveWebViewLink).trim().slice(0, 500),
      driveFileName: asString(item.driveFileName).trim().slice(0, 200),
      rejectReason: asString(
        item.rejectReason ?? (mappedStatus === 'rejected' ? item.note : ''),
      )
        .trim()
        .slice(0, 300),
      submittedAt,
      reviewedAt,
    });
  });

  // 5. Duty Records / Duty Logs
  const usedDutyIds = new Set<string>();
  const dutyRecords: DutyRecord[] = [];

  rawDutySource.forEach((item, idx) => {
    if (!isPlainObject(item)) return;
    const rawDutyId = asString(item.id).trim();
    const matchedFinePay = rawDutyId ? legacyFinePaymentByDutyId.get(rawDutyId) : undefined;
    const safeId = toSafeDocId(item.id, 'duty', idx, usedDutyIds);

    const isoDate = normalizeIsoDate(item.date, todayIso);
    const dayOfWeek = normalizeActiveDutyDay(item.dayOfWeek, isoDate);

    const rawStudentId = asString(item.studentId).trim();
    const rawStudentNo = asFiniteNumber(item.studentNo, 0);
    let safeStudentId =
      (rawStudentId ? studentIdMap.get(rawStudentId) : undefined) ||
      (rawStudentNo > 0 ? studentNoToIdMap.get(Math.round(rawStudentNo)) : undefined);
    if (!safeStudentId) {
      safeStudentId = toSafeDocId(rawStudentId || `no_${rawStudentNo || idx + 1}`, 'stu', idx, new Set());
    }

    const rawSwappedId = asString(item.swappedWithStudentId).trim();
    const swappedWithStudentId = rawSwappedId
      ? studentIdMap.get(rawSwappedId) ||
        (/^[a-zA-Z0-9_-]{1,128}$/.test(rawSwappedId) ? rawSwappedId : '')
      : '';

    const status = normalizeDutyStatus(item.status);
    const fineAmount = Math.min(100000, Math.max(0, asFiniteNumber(item.fineAmount, 0)));
    const fineStatus = normalizeDutyFineStatus(item.fineStatus, item.finePaid, status, fineAmount);
    const paymentMethod = normalizeDutyPaymentMethod(
      item.paymentMethod ?? item.fineMethod ?? matchedFinePay?.paymentMethod ?? matchedFinePay?.method,
      fineStatus,
    );

    const rawPayerType = asString(
      item.payerAccountType ?? matchedFinePay?.payerAccountType ?? matchedFinePay?.type,
    )
      .trim()
      .toLowerCase();
    const payerAccountType: 'none' | 'self' | 'parent' =
      rawPayerType === 'parent'
        ? 'parent'
        : rawPayerType === 'self'
        ? 'self'
        : fineStatus === 'paid' || fineStatus === 'pending'
        ? 'self'
        : 'none';

    const finePaidOrTransfer =
      item.transferDateTime ?? item.finePaidAt ?? matchedFinePay?.transferDateTime ?? matchedFinePay?.paidAt;
    const transferDateTime = finePaidOrTransfer
      ? normalizeTimestampToIso(finePaidOrTransfer, '').slice(0, 40)
      : '';

    const createdAt = normalizeTimestampToIso(item.createdAt, `${isoDate}T08:00:00.000Z`).slice(0, 40);
    const updatedAt = normalizeTimestampToIso(
      item.updatedAt ?? item.finePaidAt,
      createdAt,
    ).slice(0, 40);

    dutyRecords.push({
      id: safeId,
      date: isoDate,
      dayOfWeek,
      studentId: safeStudentId,
      status,
      swappedWithStudentId,
      fineAmount,
      fineStatus,
      paymentMethod,
      payerAccountType,
      payerAccountName: asString(
        item.payerAccountName ?? matchedFinePay?.payerAccountName ?? item.studentName,
      )
        .trim()
        .slice(0, 120),
      transferDateTime,
      slipDataUrl: sanitizeImageDataOrUrl(
        item.slipDataUrl ?? item.slipUrl ?? matchedFinePay?.slipDataUrl ?? matchedFinePay?.slipUrl ?? '',
        350000,
        `สลิปค่าปรับ #${idx + 1}`,
        warnings,
      ),
      driveFileId: asString(item.driveFileId ?? matchedFinePay?.driveFileId).trim().slice(0, 128),
      driveFileUrl: asString(
        item.driveFileUrl ??
          item.driveWebViewLink ??
          matchedFinePay?.driveFileUrl ??
          matchedFinePay?.driveWebViewLink,
      )
        .trim()
        .slice(0, 500),
      driveFileName: asString(item.driveFileName ?? matchedFinePay?.driveFileName).trim().slice(0, 200),
      note: asString(item.note).trim().slice(0, 300),
      createdAt,
      updatedAt,
    });
  });

  // 6. Expenses
  const rawExpenses = Array.isArray(root.expenses) ? root.expenses : [];
  const usedExpenseIds = new Set<string>();
  const expenses: Expense[] = [];

  rawExpenses.forEach((item, idx) => {
    if (!isPlainObject(item)) return;
    const amount = Math.min(10000000, asFiniteNumber(item.amount, 0));
    if (amount <= 0) return;

    const safeId = toSafeDocId(item.id, 'exp', idx, usedExpenseIds);
    const isoDate = normalizeIsoDate(item.date, todayIso);
    const createdAt = normalizeTimestampToIso(item.createdAt, `${isoDate}T12:00:00.000Z`).slice(0, 40);
    const updatedAt = normalizeTimestampToIso(item.updatedAt, createdAt).slice(0, 40);

    const rawReceiptUrl = asString(item.receiptUrl).trim();
    const isDriveReceiptLink = /^https?:\/\/.*drive\.google\.com/i.test(rawReceiptUrl);

    const receiptDataUrl = sanitizeImageDataOrUrl(
      item.receiptDataUrl ?? (isDriveReceiptLink ? '' : rawReceiptUrl),
      400000,
      `ใบเสร็จ #${idx + 1}`,
      warnings,
    );
    const driveFileUrl = asString(
      item.driveFileUrl ?? (isDriveReceiptLink ? rawReceiptUrl : ''),
    )
      .trim()
      .slice(0, 500);

    expenses.push({
      id: safeId,
      title: asString(item.title, `รายจ่ายห้อง ${idx + 1}`).trim().slice(0, 140) || `รายจ่ายห้อง ${idx + 1}`,
      amount: Math.max(0.01, amount),
      category: asString(item.category, 'อุปกรณ์ห้องเรียน').trim().slice(0, 60) || 'อุปกรณ์ห้องเรียน',
      date: isoDate,
      recordedBy: asString(item.recordedBy, 'เหรัญญิก').trim().slice(0, 100) || 'เหรัญญิก',
      note: asString(item.note).trim().slice(0, 500),
      receiptDataUrl,
      driveFileId: asString(item.driveFileId).trim().slice(0, 128),
      driveFileUrl,
      createdAt,
      updatedAt,
    });
  });

  const bundle: BackupBundle = {
    version: asFiniteNumber(root.version, 1),
    exportedAt: normalizeTimestampToIso(root.exportedAt ?? root.timestamp, nowIso),
    appName: asString(root.appName, settings.classroomName) || settings.classroomName,
    settings,
    students,
    fundRounds,
    payments,
    dutyRecords,
    expenses,
  };

  return {
    bundle,
    sourceFormat,
    warnings,
  };
}
