import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BackupBundle,
  ClassroomSettings,
  DutyDay,
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  OperationType,
  Student,
} from '../types/models';
import { hashPin } from '../utils/formatting';
import {
  ArchivedSnapshotSummary,
  ClassroomArchiveDocument,
  ClassroomSnapshotPayload,
  computeArchivedSummary,
  createRealtimePauseController,
  isLazySlipMarker,
  LAZY_SLIP_MARKER,
  mergeActiveAndArchivedPayments,
  patchSnapshotDeleteDutyRecord,
  patchSnapshotDeleteExpense,
  patchSnapshotDeletePayment,
  patchSnapshotDeleteRound,
  patchSnapshotDeleteStudent,
  patchSnapshotRoundStatus,
  patchSnapshotSettings,
  patchSnapshotSwapDutyDays,
  patchSnapshotUpsertDutyRecord,
  patchSnapshotUpsertExpense,
  patchSnapshotUpsertPayment,
  patchSnapshotUpsertRound,
  patchSnapshotUpsertStudent,
  patchSnapshotUpsertStudentsBatch,
  SingleDocClassroomSnapshot,
  splitClassroomSnapshotIntoActiveAndArchive,
} from '../utils/snapshotCache';
import { db, handleFirestoreError, isQuotaOrOfflineError } from './firebase';

const CACHE_KEY = 'kongklang_room2_local_cache_v1';
const SNAPSHOT_COLLECTION = 'public_cache';
const SNAPSHOT_DOC_ID = 'classroom_snapshot';
const ARCHIVE_DOC_ID = 'classroom_archive';
const VISIBILITY_PAUSE_GRACE_MS = 15_000;
const IDLE_PAUSE_TIMEOUT_MS = 180_000;

export interface ClassroomDataSnapshot {
  settings: ClassroomSettings;
  students: Student[];
  fundRounds: FundRound[];
  payments: FundPayment[];
  archivedPayments?: FundPayment[];
  archiveUpdatedAt?: string;
  archivedLoadedStamp?: string | null;
  archivedSummary?: ArchivedSnapshotSummary | null;
  dutyRecords: DutyRecord[];
  expenses: Expense[];
  cachedAt?: string;
}

export interface WriteSyncOptions {
  skipSnapshotSync?: boolean;
}

export const DEFAULT_TREASURER_PIN = '1234';

let latestSnapshot: SingleDocClassroomSnapshot | null = null;
let cachedArchiveDoc: ClassroomArchiveDocument | null = null;
const lazySlipMemoryCache = new Map<string, string>();

function getSnapshotDocRef() {
  return doc(db, SNAPSHOT_COLLECTION, SNAPSHOT_DOC_ID);
}

function getArchiveDocRef() {
  return doc(db, SNAPSHOT_COLLECTION, ARCHIVE_DOC_ID);
}

export function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export async function createDefaultSettings(): Promise<ClassroomSettings> {
  const pinHash = await hashPin(DEFAULT_TREASURER_PIN);
  return {
    classroomName: 'กองกลองห้อง2',
    academicYear: '2569',
    defaultDutyFine: 20,
    openingBalance: 1200,
    promptPayId: '0812345678',
    promptPayName: 'เหรัญญิก กองกลองห้อง2',
    customQrDataUrl: '',
    driveFolderId: '',
    treasurerPinHash: pinHash,
    seeded: false,
    updatedAt: new Date().toISOString(),
  };
}

export function loadLocalCache(): ClassroomDataSnapshot | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ClassroomDataSnapshot;
    if (!parsed || !parsed.settings) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveLocalCache(snapshot: ClassroomDataSnapshot): void {
  try {
    const payload: ClassroomDataSnapshot = {
      ...snapshot,
      cachedAt: new Date().toISOString(),
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function clampNum(val: unknown, min: number, max: number): number {
  const n = Number(val);
  if (Number.isNaN(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function ensureIsoDate(val: unknown): string {
  const s = String(val ?? '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}

function sanitizeSettingsPayload(s: ClassroomSettings): ClassroomSettings {
  return {
    classroomName: clampStr(s.classroomName.trim() || 'กองกลองห้อง2', 100),
    academicYear: clampStr(s.academicYear.trim() || '2569', 20),
    defaultDutyFine: clampNum(s.defaultDutyFine, 0, 100000),
    openingBalance: clampNum(s.openingBalance, -10000000, 10000000),
    promptPayId: clampStr(s.promptPayId.trim(), 32),
    promptPayName: clampStr(s.promptPayName.trim(), 100),
    customQrDataUrl: clampStr(s.customQrDataUrl || '', 250000),
    driveFolderId: clampStr(s.driveFolderId.trim(), 128),
    treasurerPinHash: clampStr(s.treasurerPinHash, 128),
    seeded: Boolean(s.seeded),
    updatedAt: clampStr(s.updatedAt || new Date().toISOString(), 40),
  };
}

function sanitizeStudentPayload(s: Omit<Student, 'id'>): Omit<Student, 'id'> {
  const validDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'none'];
  return {
    number: Math.round(clampNum(s.number, 1, 999)),
    prefix: clampStr(s.prefix.trim() || 'นาย', 30),
    firstName: clampStr(s.firstName.trim() || '-', 80),
    lastName: clampStr(s.lastName.trim() || '-', 80),
    nickname: clampStr(s.nickname.trim(), 40),
    dutyDay: (validDays.includes(s.dutyDay) ? s.dutyDay : DutyDay.NONE) as DutyDay,
    useCustomFine: Boolean(s.useCustomFine),
    customFineAmount: clampNum(s.customFineAmount, 0, 100000),
    createdAt: clampStr(s.createdAt || new Date().toISOString(), 40),
    updatedAt: clampStr(s.updatedAt || new Date().toISOString(), 40),
  };
}

function sanitizeFundRoundPayload(r: Omit<FundRound, 'id'>): Omit<FundRound, 'id'> {
  return {
    title: clampStr(r.title.trim() || 'รอบเก็บเงิน', 120),
    amountPerStudent: clampNum(r.amountPerStudent, 1, 1000000),
    dueDate: ensureIsoDate(r.dueDate),
    category: clampStr(r.category.trim() || 'ค่าห้องประจำเดือน', 60),
    description: clampStr(r.description.trim(), 500),
    status: r.status === 'closed' ? 'closed' : 'open',
    createdAt: clampStr(r.createdAt || new Date().toISOString(), 40),
    updatedAt: clampStr(r.updatedAt || new Date().toISOString(), 40),
  };
}

function sanitizePaymentPayload(p: Omit<FundPayment, 'id'>): Omit<FundPayment, 'id'> {
  return {
    roundId: clampStr(p.roundId, 128),
    studentId: clampStr(p.studentId, 128),
    amount: clampNum(p.amount, 0, 1000000),
    status: p.status === 'approved' || p.status === 'rejected' ? p.status : 'pending',
    paymentMethod: p.paymentMethod === 'cash' ? 'cash' : 'promptpay',
    payerAccountType: p.payerAccountType === 'parent' ? 'parent' : 'self',
    payerAccountName: clampStr(p.payerAccountName.trim(), 120),
    transferDateTime: clampStr(p.transferDateTime, 40),
    slipDataUrl: clampStr(p.slipDataUrl || '', 350000),
    driveFileId: clampStr(p.driveFileId || '', 128),
    driveFileUrl: clampStr(p.driveFileUrl || '', 500),
    driveFileName: clampStr(p.driveFileName || '', 200),
    rejectReason: clampStr(p.rejectReason || '', 300),
    submittedAt: clampStr(p.submittedAt || new Date().toISOString(), 40),
    reviewedAt: clampStr(p.reviewedAt || '', 40),
  };
}

function sanitizeDutyRecordPayload(d: Omit<DutyRecord, 'id'>): Omit<DutyRecord, 'id'> {
  const validDays = ['mon', 'tue', 'wed', 'thu', 'fri'];
  const validStatuses = ['done', 'missed', 'swapped'];
  const validFineStatuses = ['none', 'unpaid', 'pending', 'paid'];
  const validMethods = ['none', 'promptpay', 'cash'];
  const validPayerTypes = ['none', 'self', 'parent'];

  return {
    date: ensureIsoDate(d.date),
    dayOfWeek: (validDays.includes(d.dayOfWeek) ? d.dayOfWeek : 'mon') as DutyRecord['dayOfWeek'],
    studentId: clampStr(d.studentId, 128),
    status: (validStatuses.includes(d.status) ? d.status : 'done') as DutyRecord['status'],
    swappedWithStudentId: clampStr(d.swappedWithStudentId || '', 128),
    fineAmount: clampNum(d.fineAmount, 0, 100000),
    fineStatus: (validFineStatuses.includes(d.fineStatus)
      ? d.fineStatus
      : 'none') as DutyRecord['fineStatus'],
    paymentMethod: (validMethods.includes(d.paymentMethod)
      ? d.paymentMethod
      : 'none') as DutyRecord['paymentMethod'],
    payerAccountType: (validPayerTypes.includes(d.payerAccountType)
      ? d.payerAccountType
      : 'none') as DutyRecord['payerAccountType'],
    payerAccountName: clampStr(d.payerAccountName || '', 120),
    transferDateTime: clampStr(d.transferDateTime || '', 40),
    slipDataUrl: clampStr(d.slipDataUrl || '', 350000),
    driveFileId: clampStr(d.driveFileId || '', 128),
    driveFileUrl: clampStr(d.driveFileUrl || '', 500),
    driveFileName: clampStr(d.driveFileName || '', 200),
    note: clampStr(d.note || '', 300),
    createdAt: clampStr(d.createdAt || new Date().toISOString(), 40),
    updatedAt: clampStr(d.updatedAt || new Date().toISOString(), 40),
  };
}

function sanitizeExpensePayload(e: Omit<Expense, 'id'>): Omit<Expense, 'id'> {
  return {
    title: clampStr(e.title.trim() || 'รายจ่าย', 140),
    amount: clampNum(e.amount, 0.01, 10000000),
    category: clampStr(e.category.trim() || 'อุปกรณ์ห้องเรียน', 60),
    date: ensureIsoDate(e.date),
    recordedBy: clampStr(e.recordedBy.trim() || 'เหรัญญิก', 100),
    note: clampStr(e.note || '', 500),
    receiptDataUrl: clampStr(e.receiptDataUrl || '', 400000),
    driveFileId: clampStr(e.driveFileId || '', 128),
    driveFileUrl: clampStr(e.driveFileUrl || '', 500),
    createdAt: clampStr(e.createdAt || new Date().toISOString(), 40),
    updatedAt: clampStr(e.updatedAt || new Date().toISOString(), 40),
  };
}

// --- On-Demand Archive Loader (loaded ONLY when opening History or Settings) ---

export async function fetchArchivedPayments(
  expectedArchiveUpdatedAt?: string,
): Promise<FundPayment[]> {
  if (
    cachedArchiveDoc &&
    (!expectedArchiveUpdatedAt || cachedArchiveDoc.updatedAt === expectedArchiveUpdatedAt)
  ) {
    return cachedArchiveDoc.payments;
  }

  const snap = await getDoc(getArchiveDocRef());
  if (!snap.exists()) {
    cachedArchiveDoc = {
      version: 1,
      updatedAt: expectedArchiveUpdatedAt || '',
      payments: [],
    };
    return [];
  }

  const data = snap.data() as ClassroomArchiveDocument;
  const payments = Array.isArray(data.payments) ? data.payments : [];
  cachedArchiveDoc = {
    version: data.version || 1,
    updatedAt: data.updatedAt || expectedArchiveUpdatedAt || '',
    payments,
  };
  return payments;
}

// --- On-Demand Lazy Slip Fetchers (1-doc read + memory cache) ---

export async function fetchCanonicalPaymentSlip(paymentId: string): Promise<string> {
  const key = `payment:${paymentId}`;
  const cached = lazySlipMemoryCache.get(key);
  if (cached) return cached;

  const snap = await getDoc(doc(db, 'payments', paymentId));
  if (!snap.exists()) return '';
  const data = snap.data() as Partial<FundPayment>;
  const slip =
    typeof data.slipDataUrl === 'string' && !isLazySlipMarker(data.slipDataUrl)
      ? data.slipDataUrl
      : '';
  if (slip) {
    lazySlipMemoryCache.set(key, slip);
  }
  return slip;
}

export async function fetchCanonicalDutySlip(recordId: string): Promise<string> {
  const key = `duty:${recordId}`;
  const cached = lazySlipMemoryCache.get(key);
  if (cached) return cached;

  const snap = await getDoc(doc(db, 'duty_records', recordId));
  if (!snap.exists()) return '';
  const data = snap.data() as Partial<DutyRecord>;
  const slip =
    typeof data.slipDataUrl === 'string' && !isLazySlipMarker(data.slipDataUrl)
      ? data.slipDataUrl
      : '';
  if (slip) {
    lazySlipMemoryCache.set(key, slip);
  }
  return slip;
}

export async function fetchCanonicalExpenseReceipt(expenseId: string): Promise<string> {
  const key = `expense:${expenseId}`;
  const cached = lazySlipMemoryCache.get(key);
  if (cached) return cached;

  const snap = await getDoc(doc(db, 'expenses', expenseId));
  if (!snap.exists()) return '';
  const data = snap.data() as Partial<Expense>;
  const receipt =
    typeof data.receiptDataUrl === 'string' && !isLazySlipMarker(data.receiptDataUrl)
      ? data.receiptDataUrl
      : '';
  if (receipt) {
    lazySlipMemoryCache.set(key, receipt);
  }
  return receipt;
}

/**
 * Ensures we NEVER write the compact `'__LAZY__'` marker into canonical Firestore docs.
 * If the caller passes `LAZY_SLIP_MARKER` (from the compact single-doc snapshot), we look up
 * and preserve the real base64 image from memory cache or the canonical Firestore doc.
 */
async function resolveCanonicalImageForWrite(
  kind: 'payment' | 'duty' | 'expense',
  docId: string,
  incomingValue: string,
): Promise<string> {
  const key = `${kind}:${docId}`;
  if (!isLazySlipMarker(incomingValue)) {
    if (incomingValue.startsWith('data:image/')) {
      lazySlipMemoryCache.set(key, incomingValue);
    } else if (!incomingValue) {
      lazySlipMemoryCache.delete(key);
    }
    return incomingValue;
  }

  try {
    if (kind === 'payment') return await fetchCanonicalPaymentSlip(docId);
    if (kind === 'duty') return await fetchCanonicalDutySlip(docId);
    return await fetchCanonicalExpenseReceipt(docId);
  } catch {
    return '';
  }
}

// --- Active Snapshot + Archive Sync Helpers ---

export async function writeClassroomSnapshotNow(
  payload: ClassroomSnapshotPayload,
): Promise<SingleDocClassroomSnapshot> {
  const now = new Date().toISOString();
  const { activeSnapshot, archiveDoc } = splitClassroomSnapshotIntoActiveAndArchive(
    {
      ...payload,
      settings: sanitizeSettingsPayload(payload.settings),
    },
    now,
  );
  const batch = writeBatch(db);
  batch.set(getSnapshotDocRef(), activeSnapshot);
  batch.set(getArchiveDocRef(), archiveDoc);
  await batch.commit();
  latestSnapshot = activeSnapshot;
  cachedArchiveDoc = archiveDoc;
  return activeSnapshot;
}

/**
 * Fast 1-doc transaction for mutations that only affect the active snapshot
 * (settings, duty records, expenses, duty swaps, open-round payments).
 */
async function patchActiveSnapshotOnly(
  patchFn: (current: SingleDocClassroomSnapshot) => SingleDocClassroomSnapshot,
): Promise<void> {
  try {
    const updated = await runTransaction(db, async (tx) => {
      const ref = getSnapshotDocRef();
      const snap = await tx.get(ref);
      const base = snap.exists()
        ? (snap.data() as SingleDocClassroomSnapshot)
        : latestSnapshot;
      if (!base || !base.settings?.treasurerPinHash) {
        return null;
      }
      const next = patchFn(base);
      const normalized: SingleDocClassroomSnapshot = {
        ...next,
        settings: sanitizeSettingsPayload(next.settings),
      };
      tx.set(ref, normalized);
      return normalized;
    });

    if (updated) {
      latestSnapshot = updated;
    } else {
      bootstrapSnapshotFromCanonicalCollections().catch(() => undefined);
    }
  } catch (error) {
    console.warn('Snapshot cache sync skipped:', error);
  }
}

/**
 * Atomic 2-doc transaction for mutations that cross the active/archive boundary
 * (closing/reopening/deleting rounds, adding/deleting students when closed rounds exist,
 * or editing payments in closed rounds).
 */
async function patchActiveAndArchiveTransaction(
  mutateFull: (full: SingleDocClassroomSnapshot) => SingleDocClassroomSnapshot,
  updatedAt = new Date().toISOString(),
): Promise<void> {
  try {
    const result = await runTransaction(db, async (tx) => {
      const snapRef = getSnapshotDocRef();
      const archRef = getArchiveDocRef();
      const [snapDoc, archDoc] = await Promise.all([tx.get(snapRef), tx.get(archRef)]);
      const baseSnap = snapDoc.exists()
        ? (snapDoc.data() as SingleDocClassroomSnapshot)
        : latestSnapshot;
      if (!baseSnap || !baseSnap.settings?.treasurerPinHash) {
        return null;
      }
      const existingArchivePayments = archDoc.exists()
        ? ((archDoc.data() as ClassroomArchiveDocument).payments || [])
        : cachedArchiveDoc?.payments || [];

      const mergedFull: SingleDocClassroomSnapshot = {
        ...baseSnap,
        payments: mergeActiveAndArchivedPayments(baseSnap.payments || [], existingArchivePayments),
      };

      const mutated = mutateFull(mergedFull);
      const { activeSnapshot, archiveDoc } = splitClassroomSnapshotIntoActiveAndArchive(
        {
          ...mutated,
          settings: sanitizeSettingsPayload(mutated.settings),
        },
        updatedAt,
      );

      tx.set(snapRef, activeSnapshot);
      tx.set(archRef, archiveDoc);
      return { activeSnapshot, archiveDoc };
    });

    if (result) {
      latestSnapshot = result.activeSnapshot;
      cachedArchiveDoc = result.archiveDoc;
    } else {
      bootstrapSnapshotFromCanonicalCollections().catch(() => undefined);
    }
  } catch (error) {
    console.warn('Active/archive cache sync skipped:', error);
  }
}

let seedInFlight = false;
let bootstrapInFlight = false;
let splitUpgradeInFlight = false;

/**
 * Seeds starter classroom data ONLY once when the server confirms `settings/classroom` does not exist.
 * Writes canonical collections, active snapshot, and empty archive in one batch.
 */
async function seedStarterClassroomOnce(): Promise<SingleDocClassroomSnapshot | null> {
  if (seedInFlight) return null;
  seedInFlight = true;
  try {
    const settingsRef = doc(db, 'settings', 'classroom');
    const now = new Date().toISOString();
    const defaultSettings = sanitizeSettingsPayload({
      ...(await createDefaultSettings()),
      seeded: true,
      updatedAt: now,
    });

    const batch = writeBatch(db);
    batch.set(settingsRef, defaultSettings);

    const starterStudents: Student[] = [
      { id: 'stu_01', number: 1, prefix: 'ด.ช.', firstName: 'กิตติภพ', lastName: 'แสงทอง', nickname: 'ต้น', dutyDay: DutyDay.MON, useCustomFine: false, customFineAmount: 0, createdAt: now, updatedAt: now },
      { id: 'stu_02', number: 2, prefix: 'ด.ญ.', firstName: 'พิมพ์ชนก', lastName: 'แก้วใส', nickname: 'พิมพ์', dutyDay: DutyDay.MON, useCustomFine: false, customFineAmount: 0, createdAt: now, updatedAt: now },
      { id: 'stu_03', number: 3, prefix: 'ด.ช.', firstName: 'ณัฐภัทร', lastName: 'วงศ์สุวรรณ', nickname: 'ณัฐ', dutyDay: DutyDay.TUE, useCustomFine: false, customFineAmount: 0, createdAt: now, updatedAt: now },
      { id: 'stu_04', number: 4, prefix: 'ด.ญ.', firstName: 'ชญานิศ', lastName: 'ศรีประเสริฐ', nickname: 'นิศ', dutyDay: DutyDay.TUE, useCustomFine: false, customFineAmount: 0, createdAt: now, updatedAt: now },
      { id: 'stu_05', number: 5, prefix: 'ด.ช.', firstName: 'ธนกฤต', lastName: 'บุญมี', nickname: 'กฤต', dutyDay: DutyDay.WED, useCustomFine: false, customFineAmount: 0, createdAt: now, updatedAt: now },
      { id: 'stu_06', number: 6, prefix: 'ด.ญ.', firstName: 'ปภาวรินท์', lastName: 'ใจเย็น', nickname: 'แพรว', dutyDay: DutyDay.THU, useCustomFine: false, customFineAmount: 0, createdAt: now, updatedAt: now },
    ];

    for (const s of starterStudents) {
      const { id, ...rest } = s;
      batch.set(doc(db, 'students', id), sanitizeStudentPayload(rest));
    }

    const starterRound: FundRound = {
      id: 'round_dec_2026',
      ...sanitizeFundRoundPayload({
        title: 'ค่ากองกลางประจำเดือน ธ.ค.',
        amountPerStudent: 100,
        dueDate: '2026-12-20',
        category: 'ค่าห้องประจำเดือน',
        description: 'ค่าอุปกรณ์ทำความสะอาด ปากกาไวท์บอร์ด และกระดาษทิชชู่ประจำห้อง 2',
        status: 'open',
        createdAt: now,
        updatedAt: now,
      }),
    };
    const { id: roundId, ...roundRest } = starterRound;
    batch.set(doc(db, 'fund_rounds', roundId), roundRest);

    const starterExpense: Expense = {
      id: 'exp_dec_01',
      ...sanitizeExpensePayload({
        title: 'ซื้อไม้กวาด น้ำยาถูพื้น และปากกาไวท์บอร์ด',
        amount: 285,
        category: 'อุปกรณ์ทำความสะอาด',
        date: '2026-12-04',
        recordedBy: 'เหรัญญิกห้อง 2',
        note: 'สหกรณ์โรงเรียน',
        receiptDataUrl: '',
        driveFileId: '',
        driveFileUrl: '',
        createdAt: '2026-12-04T12:30:00Z',
        updatedAt: '2026-12-04T12:30:00Z',
      }),
    };
    const { id: expId, ...expRest } = starterExpense;
    batch.set(doc(db, 'expenses', expId), expRest);

    const { activeSnapshot, archiveDoc } = splitClassroomSnapshotIntoActiveAndArchive(
      {
        settings: defaultSettings,
        students: starterStudents,
        fundRounds: [starterRound],
        payments: [],
        dutyRecords: [],
        expenses: [starterExpense],
      },
      now,
    );
    batch.set(getSnapshotDocRef(), activeSnapshot);
    batch.set(getArchiveDocRef(), archiveDoc);

    await batch.commit();
    latestSnapshot = activeSnapshot;
    cachedArchiveDoc = archiveDoc;
    return activeSnapshot;
  } catch (error) {
    if (isQuotaOrOfflineError(error)) {
      return null;
    }
    handleFirestoreError(error, OperationType.WRITE, 'settings/classroom');
  } finally {
    seedInFlight = false;
  }
}

/**
 * One-time automatic migration: builds `public_cache/classroom_snapshot` (active) and
 * `public_cache/classroom_archive` (closed rounds) from the 6 canonical collections.
 */
async function bootstrapSnapshotFromCanonicalCollections(
  onReady?: (snap: SingleDocClassroomSnapshot) => void,
): Promise<SingleDocClassroomSnapshot | null> {
  if (bootstrapInFlight) return null;
  bootstrapInFlight = true;
  try {
    const settingsSnap = await getDoc(doc(db, 'settings', 'classroom'));
    if (!settingsSnap.exists()) {
      const seeded = await seedStarterClassroomOnce();
      if (seeded && onReady) onReady(seeded);
      return seeded;
    }

    const [studentsSnap, roundsSnap, paymentsSnap, dutySnap, expensesSnap] = await Promise.all([
      getDocs(query(collection(db, 'students'), where('number', '>=', 1), limit(200))),
      getDocs(query(collection(db, 'fund_rounds'), where('status', 'in', ['open', 'closed']), limit(100))),
      getDocs(
        query(
          collection(db, 'payments'),
          where('status', 'in', ['pending', 'approved', 'rejected']),
          limit(500),
        ),
      ),
      getDocs(
        query(
          collection(db, 'duty_records'),
          where('status', 'in', ['done', 'missed', 'swapped']),
          limit(500),
        ),
      ),
      getDocs(query(collection(db, 'expenses'), where('amount', '>', 0), limit(300))),
    ]);

    const settings = sanitizeSettingsPayload(settingsSnap.data() as ClassroomSettings);
    const students = studentsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Student, 'id'>) }))
      .sort((a, b) => a.number - b.number);
    const fundRounds = roundsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<FundRound, 'id'>) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const payments = paymentsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<FundPayment, 'id'>),
    }));
    const dutyRecords = dutySnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DutyRecord, 'id'>) }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    const expenses = expensesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

    const activeSnapshot = await writeClassroomSnapshotNow({
      settings,
      students,
      fundRounds,
      payments,
      dutyRecords,
      expenses,
    });

    if (onReady) onReady(activeSnapshot);
    return activeSnapshot;
  } catch (error) {
    if (isQuotaOrOfflineError(error)) {
      return null;
    }
    console.error('Failed to bootstrap single-doc classroom snapshot:', error);
    return null;
  } finally {
    bootstrapInFlight = false;
  }
}

export interface ClassroomRealtimeCallbacks {
  onSettings: (settings: ClassroomSettings) => void;
  onStudents: (students: Student[]) => void;
  onRounds: (rounds: FundRound[]) => void;
  onPayments: (payments: FundPayment[]) => void;
  onDutyRecords: (records: DutyRecord[]) => void;
  onExpenses: (expenses: Expense[]) => void;
  onArchiveMeta?: (meta: {
    archiveUpdatedAt: string;
    archivedSummary: ArchivedSnapshotSummary | null;
  }) => void;
  onStatusChange: (status: { offline: boolean; message: string }) => void;
}

/**
 * Quota-Optimized Real-Time Subscription:
 * - Listens to a SINGLE compact active document (`public_cache/classroom_snapshot`) containing
 *   only open-round payments + tiny `archivedSummary`, while closed-round payments stay in
 *   `public_cache/classroom_archive` and load on-demand only in History / Settings.
 * - Automatically pauses the Firestore listener when:
 *   1. The tab/app is hidden for 15 seconds (`visibilitychange`), OR
 *   2. The page stays idle without any user interaction for 3 minutes (`pointerdown`, `keydown`, `touchstart`, `wheel`, `scroll`).
 *   Resumes real-time syncing immediately when the user returns or touches the screen.
 */
export function subscribeToClassroomData(callbacks: ClassroomRealtimeCallbacks): () => void {
  let disposed = false;
  let activeUnsub: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const deliverSnapshot = (data: SingleDocClassroomSnapshot, fromServer: boolean) => {
    latestSnapshot = data;
    callbacks.onStatusChange({ offline: false, message: '' });
    if (data.settings) {
      callbacks.onSettings(data.settings);
    }
    callbacks.onStudents(Array.isArray(data.students) ? data.students : []);
    callbacks.onRounds(Array.isArray(data.fundRounds) ? data.fundRounds : []);
    callbacks.onPayments(Array.isArray(data.payments) ? data.payments : []);
    callbacks.onDutyRecords(Array.isArray(data.dutyRecords) ? data.dutyRecords : []);
    callbacks.onExpenses(Array.isArray(data.expenses) ? data.expenses : []);
    callbacks.onArchiveMeta?.({
      archiveUpdatedAt: data.archiveUpdatedAt || '',
      archivedSummary: data.archivedSummary || null,
    });

    // Transparently upgrade a pre-split snapshot into active + archive once on server confirmation
    if (
      fromServer &&
      !splitUpgradeInFlight &&
      data.archivedSummary === undefined &&
      Array.isArray(data.fundRounds) &&
      data.fundRounds.some((r) => r.status === 'closed')
    ) {
      splitUpgradeInFlight = true;
      writeClassroomSnapshotNow(data)
        .catch(() => undefined)
        .finally(() => {
          splitUpgradeInFlight = false;
        });
    }
  };

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const detachListener = () => {
    clearRetryTimer();
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };

  const attachListener = (attempt = 0) => {
    if (disposed) return;
    detachListener();

    const path = `${SNAPSHOT_COLLECTION}/${SNAPSHOT_DOC_ID}`;
    activeUnsub = onSnapshot(
      getSnapshotDocRef(),
      (snap) => {
        if (disposed) return;
        if (snap.exists()) {
          deliverSnapshot(snap.data() as SingleDocClassroomSnapshot, !snap.metadata.fromCache);
        } else if (!snap.metadata.fromCache) {
          bootstrapSnapshotFromCanonicalCollections((bootstrapped) => {
            if (!disposed) deliverSnapshot(bootstrapped, true);
          }).catch(() => undefined);
        }
      },
      (error: unknown) => {
        if (disposed) return;

        const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
        const isHardQuota = msg.includes('quota') || msg.includes('resource-exhausted');

        if (isQuotaOrOfflineError(error)) {
          callbacks.onStatusChange({
            offline: true,
            message: isHardQuota
              ? 'กำลังแสดงข้อมูลล่าสุดจากแคชในเครื่อง (โควตาฐานข้อมูลวันนี้เต็มชั่วคราว)'
              : 'กำลังแสดงข้อมูลล่าสุดจากแคชในเครื่อง (การเชื่อมต่อสะดุด กำลังเชื่อมต่อใหม่...)',
          });

          if (!isHardQuota && attempt < 3) {
            const delayMs = [2000, 5000, 10000][attempt] ?? 10000;
            clearRetryTimer();
            retryTimer = setTimeout(() => {
              retryTimer = null;
              attachListener(attempt + 1);
            }, delayMs);
          }
          return;
        }

        console.error(`Realtime listener error on ${path}:`, error);
        callbacks.onStatusChange({
          offline: true,
          message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลแบบเรียลไทม์ได้ชั่วคราว',
        });
        try {
          handleFirestoreError(error, OperationType.GET, path);
        } catch {
          // Logged structured info for diagnostics without crashing the subscription callback
        }
      },
    );
  };

  // Start real-time listener immediately
  attachListener(0);

  const pauseController = createRealtimePauseController({
    visibilityGraceMs: VISIBILITY_PAUSE_GRACE_MS,
    idleTimeoutMs: IDLE_PAUSE_TIMEOUT_MS,
    activityThrottleMs: 2_000,
    initiallyHidden: typeof document !== 'undefined' ? document.hidden : false,
    onPause: () => {
      detachListener();
    },
    onResume: () => {
      if (!disposed) {
        attachListener(0);
      }
    },
  });

  const handleVisibility = () => {
    if (typeof document !== 'undefined') {
      pauseController.handleVisibilityChange(document.hidden);
    }
  };

  const handleActivity = () => {
    pauseController.notifyActivity();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    window.addEventListener('touchstart', handleActivity, { passive: true });
    window.addEventListener('wheel', handleActivity, { passive: true });
    window.addEventListener('scroll', handleActivity, { passive: true });
  }

  return () => {
    disposed = true;
    pauseController.dispose();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('touchstart', handleActivity);
      window.removeEventListener('wheel', handleActivity);
      window.removeEventListener('scroll', handleActivity);
    }
    detachListener();
  };
}

// --- Settings Operations ---
export async function saveClassroomSettings(settings: ClassroomSettings): Promise<void> {
  const path = 'settings/classroom';
  const now = new Date().toISOString();
  const sanitized = sanitizeSettingsPayload({ ...settings, updatedAt: now });
  try {
    await setDoc(doc(db, 'settings', 'classroom'), sanitized);
    await patchActiveSnapshotOnly((cur) => patchSnapshotSettings(cur, sanitized, now));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Student Operations ---
export async function upsertStudent(
  student: Omit<Student, 'id' | 'createdAt' | 'updatedAt'>,
  existingStudent?: Student,
): Promise<string> {
  const now = new Date().toISOString();
  const id = existingStudent?.id || makeDocId('stu');
  const path = `students/${id}`;
  const sanitized = sanitizeStudentPayload({
    ...student,
    createdAt: existingStudent?.createdAt || now,
    updatedAt: now,
  });
  try {
    await setDoc(doc(db, 'students', id), sanitized);
    const hasArchivedRounds = Boolean(latestSnapshot?.archivedSummary?.archivedRoundCount);
    if (hasArchivedRounds && !existingStudent) {
      await patchActiveAndArchiveTransaction(
        (full) => patchSnapshotUpsertStudent(full, { id, ...sanitized }, now),
        now,
      );
    } else {
      await patchActiveSnapshotOnly((cur) =>
        patchSnapshotUpsertStudent(cur, { id, ...sanitized }, now),
      );
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function batchImportStudents(
  items: Omit<Student, 'id' | 'createdAt' | 'updatedAt'>[],
): Promise<number> {
  const now = new Date().toISOString();
  try {
    const createdStudents: Student[] = [];
    for (let i = 0; i < items.length; i += 350) {
      const batch = writeBatch(db);
      const slice = items.slice(i, i + 350);
      for (const item of slice) {
        const id = makeDocId('stu');
        const sanitized = sanitizeStudentPayload({
          ...item,
          createdAt: now,
          updatedAt: now,
        });
        batch.set(doc(db, 'students', id), sanitized);
        createdStudents.push({ id, ...sanitized });
      }
      await batch.commit();
    }
    if (createdStudents.length > 0) {
      const hasArchivedRounds = Boolean(latestSnapshot?.archivedSummary?.archivedRoundCount);
      if (hasArchivedRounds) {
        await patchActiveAndArchiveTransaction(
          (full) => patchSnapshotUpsertStudentsBatch(full, createdStudents, now),
          now,
        );
      } else {
        await patchActiveSnapshotOnly((cur) =>
          patchSnapshotUpsertStudentsBatch(cur, createdStudents, now),
        );
      }
    }
    return createdStudents.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'students');
  }
}

export async function deleteStudentDoc(studentId: string): Promise<void> {
  const path = `students/${studentId}`;
  const now = new Date().toISOString();
  try {
    await deleteDoc(doc(db, 'students', studentId));
    const hasArchivedRounds = Boolean(latestSnapshot?.archivedSummary?.archivedRoundCount);
    if (hasArchivedRounds) {
      await patchActiveAndArchiveTransaction(
        (full) => patchSnapshotDeleteStudent(full, studentId, now),
        now,
      );
    } else {
      await patchActiveSnapshotOnly((cur) => patchSnapshotDeleteStudent(cur, studentId, now));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function swapStudentsDutyDay(studentA: Student, studentB: Student): Promise<void> {
  const now = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'students', studentA.id), {
      dutyDay: studentB.dutyDay,
      updatedAt: now,
    });
    batch.update(doc(db, 'students', studentB.id), {
      dutyDay: studentA.dutyDay,
      updatedAt: now,
    });
    await batch.commit();
    await patchActiveSnapshotOnly((cur) =>
      patchSnapshotSwapDutyDays(cur, studentA.id, studentB.dutyDay, studentB.id, studentA.dutyDay, now),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'students');
  }
}

// --- Fund Round Operations ---
export async function upsertFundRound(
  round: Omit<FundRound, 'id' | 'createdAt' | 'updatedAt'>,
  existingRound?: FundRound,
): Promise<string> {
  const now = new Date().toISOString();
  const id = existingRound?.id || makeDocId('round');
  const path = `fund_rounds/${id}`;
  const sanitized = sanitizeFundRoundPayload({
    ...round,
    createdAt: existingRound?.createdAt || now,
    updatedAt: now,
  });
  try {
    await setDoc(doc(db, 'fund_rounds', id), sanitized);
    if (sanitized.status === 'closed' || existingRound?.status === 'closed') {
      await patchActiveAndArchiveTransaction(
        (full) => patchSnapshotUpsertRound(full, { id, ...sanitized }, now),
        now,
      );
    } else {
      await patchActiveSnapshotOnly((cur) =>
        patchSnapshotUpsertRound(cur, { id, ...sanitized }, now),
      );
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateFundRoundStatus(
  roundId: string,
  status: 'open' | 'closed',
): Promise<void> {
  const path = `fund_rounds/${roundId}`;
  const now = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'fund_rounds', roundId), {
      status,
      updatedAt: now,
    });
    // Closing moves payments active -> archive; reopening moves archive -> active
    await patchActiveAndArchiveTransaction(
      (full) => patchSnapshotRoundStatus(full, roundId, status, now),
      now,
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFundRoundAndPayments(
  roundId: string,
  paymentsForRound: FundPayment[],
): Promise<void> {
  const now = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'fund_rounds', roundId));
    for (const p of paymentsForRound) {
      batch.delete(doc(db, 'payments', p.id));
      lazySlipMemoryCache.delete(`payment:${p.id}`);
    }
    await batch.commit();
    await patchActiveAndArchiveTransaction(
      (full) => patchSnapshotDeleteRound(full, roundId, now),
      now,
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `fund_rounds/${roundId}`);
  }
}

// --- Payment Operations ---
export async function upsertFundPayment(
  paymentId: string,
  payload: Omit<FundPayment, 'id'>,
  options?: WriteSyncOptions,
): Promise<void> {
  const path = `payments/${paymentId}`;
  const now = new Date().toISOString();
  try {
    const canonicalSlip = await resolveCanonicalImageForWrite(
      'payment',
      paymentId,
      payload.slipDataUrl || '',
    );
    const sanitized = sanitizePaymentPayload({
      ...payload,
      slipDataUrl: canonicalSlip,
    });
    await setDoc(doc(db, 'payments', paymentId), sanitized);
    if (!options?.skipSnapshotSync) {
      const roundObj = latestSnapshot?.fundRounds?.find((r) => r.id === sanitized.roundId);
      if (roundObj?.status === 'closed') {
        await patchActiveAndArchiveTransaction(
          (full) => patchSnapshotUpsertPayment(full, { id: paymentId, ...sanitized }, now),
          now,
        );
      } else {
        await patchActiveSnapshotOnly((cur) =>
          patchSnapshotUpsertPayment(cur, { id: paymentId, ...sanitized }, now),
        );
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFundPaymentDoc(paymentId: string): Promise<void> {
  const path = `payments/${paymentId}`;
  const now = new Date().toISOString();
  try {
    await deleteDoc(doc(db, 'payments', paymentId));
    lazySlipMemoryCache.delete(`payment:${paymentId}`);
    const existsInActive = Boolean(latestSnapshot?.payments?.some((p) => p.id === paymentId));
    if (existsInActive) {
      await patchActiveSnapshotOnly((cur) => patchSnapshotDeletePayment(cur, paymentId, now));
    } else {
      await patchActiveAndArchiveTransaction(
        (full) => patchSnapshotDeletePayment(full, paymentId, now),
        now,
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Duty Record Operations ---
export async function upsertDutyRecord(
  record: Omit<DutyRecord, 'id' | 'createdAt' | 'updatedAt'>,
  existingRecord?: DutyRecord,
  options?: WriteSyncOptions,
): Promise<string> {
  const now = new Date().toISOString();
  const id = existingRecord?.id || makeDocId('duty');
  const path = `duty_records/${id}`;
  try {
    const canonicalSlip = await resolveCanonicalImageForWrite(
      'duty',
      id,
      record.slipDataUrl || '',
    );
    const sanitized = sanitizeDutyRecordPayload({
      ...record,
      slipDataUrl: canonicalSlip,
      createdAt: existingRecord?.createdAt || now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'duty_records', id), sanitized);
    if (!options?.skipSnapshotSync) {
      await patchActiveSnapshotOnly((cur) =>
        patchSnapshotUpsertDutyRecord(cur, { id, ...sanitized }, now),
      );
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDutyRecordDoc(recordId: string): Promise<void> {
  const path = `duty_records/${recordId}`;
  const now = new Date().toISOString();
  try {
    await deleteDoc(doc(db, 'duty_records', recordId));
    lazySlipMemoryCache.delete(`duty:${recordId}`);
    await patchActiveSnapshotOnly((cur) => patchSnapshotDeleteDutyRecord(cur, recordId, now));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Expense Operations (Permanent Receipts) ---
export async function upsertExpense(
  expense: Omit<Expense, 'id' | 'createdAt' | 'updatedAt'>,
  existingExpense?: Expense,
  options?: WriteSyncOptions,
): Promise<string> {
  const now = new Date().toISOString();
  const id = existingExpense?.id || makeDocId('exp');
  const path = `expenses/${id}`;
  try {
    const canonicalReceipt = await resolveCanonicalImageForWrite(
      'expense',
      id,
      expense.receiptDataUrl || '',
    );
    const sanitized = sanitizeExpensePayload({
      ...expense,
      receiptDataUrl: canonicalReceipt,
      createdAt: existingExpense?.createdAt || now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'expenses', id), sanitized);
    if (!options?.skipSnapshotSync) {
      await patchActiveSnapshotOnly((cur) =>
        patchSnapshotUpsertExpense(cur, { id, ...sanitized }, now),
      );
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteExpenseDoc(expenseId: string): Promise<void> {
  const path = `expenses/${expenseId}`;
  const now = new Date().toISOString();
  try {
    await deleteDoc(doc(db, 'expenses', expenseId));
    lazySlipMemoryCache.delete(`expense:${expenseId}`);
    await patchActiveSnapshotOnly((cur) => patchSnapshotDeleteExpense(cur, expenseId, now));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Backup Restore & Safe Wipe (Batch Operations) ---
async function commitOperationsInChunks(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>,
): Promise<void> {
  for (let i = 0; i < ops.length; i += 60) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 60)) {
      op(batch);
    }
    await batch.commit();
  }
}

export async function restoreFromBackupBundle(
  bundle: BackupBundle,
  existingData?: {
    students: Student[];
    fundRounds: FundRound[];
    payments: FundPayment[];
    dutyRecords: DutyRecord[];
    expenses: Expense[];
  },
): Promise<void> {
  const now = new Date().toISOString();
  const deleteOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  if (existingData) {
    for (const s of existingData.students) {
      deleteOps.push((batch) => batch.delete(doc(db, 'students', s.id)));
    }
    for (const r of existingData.fundRounds) {
      deleteOps.push((batch) => batch.delete(doc(db, 'fund_rounds', r.id)));
    }
    for (const p of existingData.payments) {
      deleteOps.push((batch) => batch.delete(doc(db, 'payments', p.id)));
    }
    for (const d of existingData.dutyRecords) {
      deleteOps.push((batch) => batch.delete(doc(db, 'duty_records', d.id)));
    }
    for (const e of existingData.expenses) {
      deleteOps.push((batch) => batch.delete(doc(db, 'expenses', e.id)));
    }
  }

  const writeOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  const nextSettings = sanitizeSettingsPayload({
    ...(bundle.settings || (await createDefaultSettings())),
    seeded: true,
    updatedAt: now,
  });
  writeOps.push((batch) => {
    batch.set(doc(db, 'settings', 'classroom'), nextSettings);
  });

  const nextStudents: Student[] = [];
  for (const s of bundle.students || []) {
    const { id, ...rest } = s;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('stu');
    const sanitized = sanitizeStudentPayload(rest);
    nextStudents.push({ id: safeId, ...sanitized });
    writeOps.push((batch) => batch.set(doc(db, 'students', safeId), sanitized));
  }

  const nextRounds: FundRound[] = [];
  for (const r of bundle.fundRounds || []) {
    const { id, ...rest } = r;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('round');
    const sanitized = sanitizeFundRoundPayload(rest);
    nextRounds.push({ id: safeId, ...sanitized });
    writeOps.push((batch) => batch.set(doc(db, 'fund_rounds', safeId), sanitized));
  }

  const nextPayments: FundPayment[] = [];
  for (const p of bundle.payments || []) {
    const { id, ...rest } = p;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('pay');
    const sanitized = sanitizePaymentPayload({
      ...rest,
      slipDataUrl: isLazySlipMarker(rest.slipDataUrl) ? '' : rest.slipDataUrl,
    });
    nextPayments.push({ id: safeId, ...sanitized });
    writeOps.push((batch) => batch.set(doc(db, 'payments', safeId), sanitized));
  }

  const nextDutyRecords: DutyRecord[] = [];
  for (const d of bundle.dutyRecords || []) {
    const { id, ...rest } = d;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('duty');
    const sanitized = sanitizeDutyRecordPayload({
      ...rest,
      slipDataUrl: isLazySlipMarker(rest.slipDataUrl) ? '' : rest.slipDataUrl,
    });
    nextDutyRecords.push({ id: safeId, ...sanitized });
    writeOps.push((batch) => batch.set(doc(db, 'duty_records', safeId), sanitized));
  }

  const nextExpenses: Expense[] = [];
  for (const e of bundle.expenses || []) {
    const { id, ...rest } = e;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('exp');
    const sanitized = sanitizeExpensePayload({
      ...rest,
      receiptDataUrl: isLazySlipMarker(rest.receiptDataUrl) ? '' : rest.receiptDataUrl,
    });
    nextExpenses.push({ id: safeId, ...sanitized });
    writeOps.push((batch) => batch.set(doc(db, 'expenses', safeId), sanitized));
  }

  try {
    lazySlipMemoryCache.clear();
    if (deleteOps.length > 0) {
      await commitOperationsInChunks(deleteOps);
    }
    await commitOperationsInChunks(writeOps);
    await writeClassroomSnapshotNow({
      settings: nextSettings,
      students: nextStudents,
      fundRounds: nextRounds,
      payments: nextPayments,
      dutyRecords: nextDutyRecords,
      expenses: nextExpenses,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch_restore');
  }
}

export async function wipeClassroomData(
  mode: 'financial_only' | 'all',
  current: {
    settings: ClassroomSettings;
    students: Student[];
    fundRounds: FundRound[];
    payments: FundPayment[];
    dutyRecords: DutyRecord[];
    expenses: Expense[];
  },
): Promise<void> {
  const now = new Date().toISOString();
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  for (const r of current.fundRounds) {
    ops.push((batch) => batch.delete(doc(db, 'fund_rounds', r.id)));
  }
  for (const p of current.payments) {
    ops.push((batch) => batch.delete(doc(db, 'payments', p.id)));
  }
  for (const d of current.dutyRecords) {
    ops.push((batch) => batch.delete(doc(db, 'duty_records', d.id)));
  }
  for (const e of current.expenses) {
    ops.push((batch) => batch.delete(doc(db, 'expenses', e.id)));
  }

  const nextSettings = sanitizeSettingsPayload({
    ...current.settings,
    openingBalance: 0,
    seeded: mode === 'all' ? true : current.settings.seeded,
    updatedAt: now,
  });

  if (mode === 'all') {
    for (const s of current.students) {
      ops.push((batch) => batch.delete(doc(db, 'students', s.id)));
    }
  }

  ops.push((batch) => {
    batch.set(doc(db, 'settings', 'classroom'), nextSettings);
  });

  try {
    lazySlipMemoryCache.clear();
    await commitOperationsInChunks(ops);
    await writeClassroomSnapshotNow({
      settings: nextSettings,
      students: mode === 'all' ? [] : current.students,
      fundRounds: [],
      payments: [],
      dutyRecords: [],
      expenses: [],
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `wipe_${mode}`);
  }
}

export { computeArchivedSummary, LAZY_SLIP_MARKER };
