import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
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
import { db, handleFirestoreError, isQuotaOrOfflineError } from './firebase';

const CACHE_KEY = 'kongklang_room2_local_cache_v1';

export interface ClassroomDataSnapshot {
  settings: ClassroomSettings;
  students: Student[];
  fundRounds: FundRound[];
  payments: FundPayment[];
  dutyRecords: DutyRecord[];
  expenses: Expense[];
  cachedAt?: string;
}

export const DEFAULT_TREASURER_PIN = '1234';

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

let seedInFlight = false;

/**
 * Seeds starter classroom data ONLY once when the server confirms `settings/classroom` does not exist.
 * Piggybacks on the `settings/classroom` real-time listener so it costs 0 extra startup reads.
 */
async function seedStarterClassroomOnce(): Promise<void> {
  if (seedInFlight) return;
  seedInFlight = true;
  try {
    const settingsRef = doc(db, 'settings', 'classroom');
    const now = new Date().toISOString();
    const defaultSettings = await createDefaultSettings();
    defaultSettings.seeded = true;
    defaultSettings.updatedAt = now;

    const batch = writeBatch(db);
    batch.set(settingsRef, sanitizeSettingsPayload(defaultSettings));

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

    batch.set(
      doc(db, 'fund_rounds', 'round_dec_2026'),
      sanitizeFundRoundPayload({
        title: 'ค่ากองกลางประจำเดือน ธ.ค.',
        amountPerStudent: 100,
        dueDate: '2026-12-20',
        category: 'ค่าห้องประจำเดือน',
        description: 'ค่าอุปกรณ์ทำความสะอาด ปากกาไวท์บอร์ด และกระดาษทิชชู่ประจำห้อง 2',
        status: 'open',
        createdAt: now,
        updatedAt: now,
      }),
    );

    batch.set(
      doc(db, 'expenses', 'exp_dec_01'),
      sanitizeExpensePayload({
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
    );

    await batch.commit();
  } catch (error) {
    if (isQuotaOrOfflineError(error)) {
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, 'settings/classroom');
  } finally {
    seedInFlight = false;
  }
}

export interface ClassroomRealtimeCallbacks {
  onSettings: (settings: ClassroomSettings) => void;
  onStudents: (students: Student[]) => void;
  onRounds: (rounds: FundRound[]) => void;
  onPayments: (payments: FundPayment[]) => void;
  onDutyRecords: (records: DutyRecord[]) => void;
  onExpenses: (expenses: Expense[]) => void;
  onStatusChange: (status: { offline: boolean; message: string }) => void;
}

export function subscribeToClassroomData(callbacks: ClassroomRealtimeCallbacks): () => void {
  const handleErr = (error: unknown, path: string, op: OperationType) => {
    if (isQuotaOrOfflineError(error)) {
      callbacks.onStatusChange({
        offline: true,
        message: 'กำลังแสดงข้อมูลล่าสุดจากแคชในเครื่อง (ออฟไลน์หรือติดโควตาชั่วคราว)',
      });
      return;
    }
    console.error(`Realtime listener error on ${path}:`, error);
    callbacks.onStatusChange({
      offline: true,
      message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลแบบเรียลไทม์ได้ชั่วคราว',
    });
    try {
      handleFirestoreError(error, op, path);
    } catch {
      // Logged structured info for diagnostics without crashing the subscription callback
    }
  };

  const unsubSettings = onSnapshot(
    doc(db, 'settings', 'classroom'),
    (snap) => {
      if (snap.exists()) {
        callbacks.onSettings(snap.data() as ClassroomSettings);
        callbacks.onStatusChange({ offline: false, message: '' });
      } else if (!snap.metadata.fromCache) {
        // Server explicitly confirmed the database is brand new — seed once with 0 extra reads
        seedStarterClassroomOnce().catch(() => undefined);
      }
    },
    (err) => handleErr(err, 'settings/classroom', OperationType.GET),
  );

  const unsubStudents = onSnapshot(
    query(collection(db, 'students'), where('number', '>=', 1), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Student, 'id'>) }))
        .sort((a, b) => a.number - b.number);
      callbacks.onStudents(list);
    },
    (err) => handleErr(err, 'students', OperationType.LIST),
  );

  const unsubRounds = onSnapshot(
    query(collection(db, 'fund_rounds'), where('status', 'in', ['open', 'closed']), limit(100)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<FundRound, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      callbacks.onRounds(list);
    },
    (err) => handleErr(err, 'fund_rounds', OperationType.LIST),
  );

  const unsubPayments = onSnapshot(
    query(
      collection(db, 'payments'),
      where('status', 'in', ['pending', 'approved', 'rejected']),
      limit(500),
    ),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FundPayment, 'id'>) }));
      callbacks.onPayments(list);
    },
    (err) => handleErr(err, 'payments', OperationType.LIST),
  );

  const unsubDuty = onSnapshot(
    query(
      collection(db, 'duty_records'),
      where('status', 'in', ['done', 'missed', 'swapped']),
      limit(500),
    ),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DutyRecord, 'id'>) }))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
      callbacks.onDutyRecords(list);
    },
    (err) => handleErr(err, 'duty_records', OperationType.LIST),
  );

  const unsubExpenses = onSnapshot(
    query(collection(db, 'expenses'), where('amount', '>', 0), limit(300)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) }))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
      callbacks.onExpenses(list);
    },
    (err) => handleErr(err, 'expenses', OperationType.LIST),
  );

  return () => {
    unsubSettings();
    unsubStudents();
    unsubRounds();
    unsubPayments();
    unsubDuty();
    unsubExpenses();
  };
}

// --- Settings Operations ---
export async function saveClassroomSettings(settings: ClassroomSettings): Promise<void> {
  const path = 'settings/classroom';
  try {
    await setDoc(
      doc(db, 'settings', 'classroom'),
      sanitizeSettingsPayload({ ...settings, updatedAt: new Date().toISOString() }),
    );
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
  try {
    await setDoc(
      doc(db, 'students', id),
      sanitizeStudentPayload({
        ...student,
        createdAt: existingStudent?.createdAt || now,
        updatedAt: now,
      }),
    );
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
    let count = 0;
    for (let i = 0; i < items.length; i += 350) {
      const batch = writeBatch(db);
      const slice = items.slice(i, i + 350);
      for (const item of slice) {
        const id = makeDocId('stu');
        batch.set(
          doc(db, 'students', id),
          sanitizeStudentPayload({
            ...item,
            createdAt: now,
            updatedAt: now,
          }),
        );
        count += 1;
      }
      await batch.commit();
    }
    return count;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'students');
  }
}

export async function deleteStudentDoc(studentId: string): Promise<void> {
  const path = `students/${studentId}`;
  try {
    await deleteDoc(doc(db, 'students', studentId));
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
  try {
    await setDoc(
      doc(db, 'fund_rounds', id),
      sanitizeFundRoundPayload({
        ...round,
        createdAt: existingRound?.createdAt || now,
        updatedAt: now,
      }),
    );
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
  try {
    await updateDoc(doc(db, 'fund_rounds', roundId), {
      status,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteFundRoundAndPayments(
  roundId: string,
  paymentsForRound: FundPayment[],
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'fund_rounds', roundId));
    for (const p of paymentsForRound) {
      batch.delete(doc(db, 'payments', p.id));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `fund_rounds/${roundId}`);
  }
}

// --- Payment Operations ---
export async function upsertFundPayment(
  paymentId: string,
  payload: Omit<FundPayment, 'id'>,
): Promise<void> {
  const path = `payments/${paymentId}`;
  try {
    await setDoc(doc(db, 'payments', paymentId), sanitizePaymentPayload(payload));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteFundPaymentDoc(paymentId: string): Promise<void> {
  const path = `payments/${paymentId}`;
  try {
    await deleteDoc(doc(db, 'payments', paymentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Duty Record Operations ---
export async function upsertDutyRecord(
  record: Omit<DutyRecord, 'id' | 'createdAt' | 'updatedAt'>,
  existingRecord?: DutyRecord,
): Promise<string> {
  const now = new Date().toISOString();
  const id = existingRecord?.id || makeDocId('duty');
  const path = `duty_records/${id}`;
  try {
    await setDoc(
      doc(db, 'duty_records', id),
      sanitizeDutyRecordPayload({
        ...record,
        createdAt: existingRecord?.createdAt || now,
        updatedAt: now,
      }),
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDutyRecordDoc(recordId: string): Promise<void> {
  const path = `duty_records/${recordId}`;
  try {
    await deleteDoc(doc(db, 'duty_records', recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Expense Operations (Permanent Receipts) ---
export async function upsertExpense(
  expense: Omit<Expense, 'id' | 'createdAt' | 'updatedAt'>,
  existingExpense?: Expense,
): Promise<string> {
  const now = new Date().toISOString();
  const id = existingExpense?.id || makeDocId('exp');
  const path = `expenses/${id}`;
  try {
    await setDoc(
      doc(db, 'expenses', id),
      sanitizeExpensePayload({
        ...expense,
        createdAt: existingExpense?.createdAt || now,
        updatedAt: now,
      }),
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteExpenseDoc(expenseId: string): Promise<void> {
  const path = `expenses/${expenseId}`;
  try {
    await deleteDoc(doc(db, 'expenses', expenseId));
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

  if (bundle.settings) {
    writeOps.push((batch) => {
      batch.set(
        doc(db, 'settings', 'classroom'),
        sanitizeSettingsPayload({
          ...bundle.settings,
          seeded: true,
          updatedAt: new Date().toISOString(),
        }),
      );
    });
  }

  for (const s of bundle.students || []) {
    const { id, ...rest } = s;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('stu');
    writeOps.push((batch) => batch.set(doc(db, 'students', safeId), sanitizeStudentPayload(rest)));
  }

  for (const r of bundle.fundRounds || []) {
    const { id, ...rest } = r;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('round');
    writeOps.push((batch) => batch.set(doc(db, 'fund_rounds', safeId), sanitizeFundRoundPayload(rest)));
  }

  for (const p of bundle.payments || []) {
    const { id, ...rest } = p;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('pay');
    writeOps.push((batch) => batch.set(doc(db, 'payments', safeId), sanitizePaymentPayload(rest)));
  }

  for (const d of bundle.dutyRecords || []) {
    const { id, ...rest } = d;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('duty');
    writeOps.push((batch) => batch.set(doc(db, 'duty_records', safeId), sanitizeDutyRecordPayload(rest)));
  }

  for (const e of bundle.expenses || []) {
    const { id, ...rest } = e;
    const safeId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : makeDocId('exp');
    writeOps.push((batch) => batch.set(doc(db, 'expenses', safeId), sanitizeExpensePayload(rest)));
  }

  try {
    if (deleteOps.length > 0) {
      await commitOperationsInChunks(deleteOps);
    }
    await commitOperationsInChunks(writeOps);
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

  if (mode === 'all') {
    for (const s of current.students) {
      ops.push((batch) => batch.delete(doc(db, 'students', s.id)));
    }
    ops.push((batch) => {
      batch.set(
        doc(db, 'settings', 'classroom'),
        sanitizeSettingsPayload({
          ...current.settings,
          openingBalance: 0,
          seeded: true,
          updatedAt: new Date().toISOString(),
        }),
      );
    });
  } else {
    ops.push((batch) => {
      batch.set(
        doc(db, 'settings', 'classroom'),
        sanitizeSettingsPayload({
          ...current.settings,
          openingBalance: 0,
          updatedAt: new Date().toISOString(),
        }),
      );
    });
  }

  try {
    await commitOperationsInChunks(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `wipe_${mode}`);
  }
}
