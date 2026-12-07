import {
  ClassroomSettings,
  DutyDay,
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  Student,
} from '../types/models';

export const LAZY_SLIP_MARKER = '__LAZY__';

export interface ArchivedSnapshotSummary {
  archivedRoundCount: number;
  archivedPaymentCount: number;
  archivedCollectedFundIncome: number;
  archivedUnpaidFundAmount: number;
}

export interface ClassroomSnapshotPayload {
  settings: ClassroomSettings;
  students: Student[];
  fundRounds: FundRound[];
  payments: FundPayment[];
  dutyRecords: DutyRecord[];
  expenses: Expense[];
  archiveUpdatedAt?: string;
  archivedSummary?: ArchivedSnapshotSummary;
}

export interface SingleDocClassroomSnapshot extends ClassroomSnapshotPayload {
  version: number;
  updatedAt: string;
}

export interface ClassroomArchiveDocument {
  version: number;
  updatedAt: string;
  payments: FundPayment[];
}

export function isLazySlipMarker(val?: string | null): boolean {
  return val === LAZY_SLIP_MARKER;
}

export function compactSlipField(val?: string | null): string {
  if (!val) return '';
  if (val === LAZY_SLIP_MARKER) return LAZY_SLIP_MARKER;
  if (val.startsWith('data:image/')) return LAZY_SLIP_MARKER;
  return val.slice(0, 500);
}

export function compactSnapshotForSingleDoc(
  snapshot: ClassroomSnapshotPayload,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  const students = [...snapshot.students]
    .sort((a, b) => a.number - b.number)
    .slice(0, 200);

  const fundRounds = [...snapshot.fundRounds]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100);

  const payments = snapshot.payments.slice(0, 500).map((p) => ({
    ...p,
    slipDataUrl: compactSlipField(p.slipDataUrl),
  }));

  const dutyRecords = [...snapshot.dutyRecords]
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 500)
    .map((d) => ({
      ...d,
      slipDataUrl: compactSlipField(d.slipDataUrl),
    }));

  const expenses = [...snapshot.expenses]
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 300)
    .map((e) => ({
      ...e,
      receiptDataUrl: compactSlipField(e.receiptDataUrl),
    }));

  const result: SingleDocClassroomSnapshot = {
    version: 1,
    updatedAt: updatedAt.slice(0, 40),
    settings: { ...snapshot.settings },
    students,
    fundRounds,
    payments,
    dutyRecords,
    expenses,
  };

  if (snapshot.archiveUpdatedAt !== undefined) {
    result.archiveUpdatedAt = snapshot.archiveUpdatedAt.slice(0, 40);
  }
  if (snapshot.archivedSummary !== undefined) {
    result.archivedSummary = {
      archivedRoundCount: Math.max(0, Math.round(Number(snapshot.archivedSummary.archivedRoundCount) || 0)),
      archivedPaymentCount: Math.max(0, Math.round(Number(snapshot.archivedSummary.archivedPaymentCount) || 0)),
      archivedCollectedFundIncome: Math.max(0, Number(snapshot.archivedSummary.archivedCollectedFundIncome) || 0),
      archivedUnpaidFundAmount: Math.max(0, Number(snapshot.archivedSummary.archivedUnpaidFundAmount) || 0),
    };
  }

  return result;
}

/**
 * Computes exact KPI summary totals for closed/archived rounds so Home KPIs
 * stay 100% accurate without loading `public_cache/classroom_archive`.
 */
export function computeArchivedSummary(
  students: Student[],
  fundRounds: FundRound[],
  archivedPayments: FundPayment[],
): ArchivedSnapshotSummary {
  const closedRounds = fundRounds.filter((r) => r.status === 'closed');
  const closedRoundIds = new Set(closedRounds.map((r) => r.id));
  const validPayments = archivedPayments.filter((p) => closedRoundIds.has(p.roundId));

  const archivedCollectedFundIncome = validPayments
    .filter((p) => p.status === 'approved')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const studentIds = new Set(students.map((s) => s.id));
  let archivedUnpaidFundAmount = 0;
  for (const round of closedRounds) {
    const approvedForRound = new Set(
      validPayments
        .filter((p) => p.roundId === round.id && p.status === 'approved')
        .map((p) => p.studentId),
    );
    for (const sid of studentIds) {
      if (!approvedForRound.has(sid)) {
        archivedUnpaidFundAmount += Number(round.amountPerStudent) || 0;
      }
    }
  }

  return {
    archivedRoundCount: closedRounds.length,
    archivedPaymentCount: validPayments.length,
    archivedCollectedFundIncome,
    archivedUnpaidFundAmount,
  };
}

/**
 * Splits a full classroom dataset into:
 * 1. `activeSnapshot`: Real-time single doc containing ONLY open-round payments + tiny `archivedSummary`
 * 2. `archiveDoc`: On-demand archive doc containing closed-round payments (loaded only in History / Settings)
 */
export function splitClassroomSnapshotIntoActiveAndArchive(
  snapshot: ClassroomSnapshotPayload,
  updatedAt = new Date().toISOString(),
): {
  activeSnapshot: SingleDocClassroomSnapshot;
  archiveDoc: ClassroomArchiveDocument;
} {
  const closedRoundIds = new Set(
    snapshot.fundRounds.filter((r) => r.status === 'closed').map((r) => r.id),
  );

  const activePayments: FundPayment[] = [];
  const archivedPayments: FundPayment[] = [];

  for (const p of snapshot.payments) {
    const compacted: FundPayment = {
      ...p,
      slipDataUrl: compactSlipField(p.slipDataUrl),
    };
    if (closedRoundIds.has(p.roundId)) {
      archivedPayments.push(compacted);
    } else {
      activePayments.push(compacted);
    }
  }

  const archivedSummary = computeArchivedSummary(
    snapshot.students,
    snapshot.fundRounds,
    archivedPayments,
  );

  const isoStamp = updatedAt.slice(0, 40);
  const activeSnapshot = compactSnapshotForSingleDoc(
    {
      ...snapshot,
      payments: activePayments,
      archiveUpdatedAt: isoStamp,
      archivedSummary,
    },
    isoStamp,
  );

  const archiveDoc: ClassroomArchiveDocument = {
    version: 1,
    updatedAt: isoStamp,
    payments: archivedPayments.slice(0, 1000),
  };

  return { activeSnapshot, archiveDoc };
}

/**
 * Deduplicates and merges active-round payments with lazily loaded closed-round archive payments.
 */
export function mergeActiveAndArchivedPayments(
  activePayments: FundPayment[],
  archivedPayments: FundPayment[],
): FundPayment[] {
  if (archivedPayments.length === 0) return activePayments;
  if (activePayments.length === 0) return archivedPayments;

  const byId = new Map<string, FundPayment>();
  for (const p of archivedPayments) {
    byId.set(p.id, p);
  }
  for (const p of activePayments) {
    byId.set(p.id, p);
  }
  return Array.from(byId.values());
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((existing) => existing.id === item.id);
  if (idx === -1) return [...list, item];
  const next = [...list];
  next[idx] = item;
  return next;
}

export function patchSnapshotSettings(
  snap: SingleDocClassroomSnapshot,
  settings: ClassroomSettings,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc({ ...snap, settings }, updatedAt);
}

export function patchSnapshotUpsertStudent(
  snap: SingleDocClassroomSnapshot,
  student: Student,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, students: upsertById(snap.students, student) },
    updatedAt,
  );
}

export function patchSnapshotUpsertStudentsBatch(
  snap: SingleDocClassroomSnapshot,
  studentsToAdd: Student[],
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  let nextStudents = [...snap.students];
  for (const s of studentsToAdd) {
    nextStudents = upsertById(nextStudents, s);
  }
  return compactSnapshotForSingleDoc({ ...snap, students: nextStudents }, updatedAt);
}

export function patchSnapshotDeleteStudent(
  snap: SingleDocClassroomSnapshot,
  studentId: string,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, students: snap.students.filter((s) => s.id !== studentId) },
    updatedAt,
  );
}

export function patchSnapshotSwapDutyDays(
  snap: SingleDocClassroomSnapshot,
  studentAId: string,
  newDayA: DutyDay,
  studentBId: string,
  newDayB: DutyDay,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  const students = snap.students.map((s) => {
    if (s.id === studentAId) return { ...s, dutyDay: newDayA, updatedAt };
    if (s.id === studentBId) return { ...s, dutyDay: newDayB, updatedAt };
    return s;
  });
  return compactSnapshotForSingleDoc({ ...snap, students }, updatedAt);
}

export function patchSnapshotUpsertRound(
  snap: SingleDocClassroomSnapshot,
  round: FundRound,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, fundRounds: upsertById(snap.fundRounds, round) },
    updatedAt,
  );
}

export function patchSnapshotRoundStatus(
  snap: SingleDocClassroomSnapshot,
  roundId: string,
  status: 'open' | 'closed',
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  const fundRounds = snap.fundRounds.map((r) =>
    r.id === roundId ? { ...r, status, updatedAt } : r,
  );
  return compactSnapshotForSingleDoc({ ...snap, fundRounds }, updatedAt);
}

export function patchSnapshotDeleteRound(
  snap: SingleDocClassroomSnapshot,
  roundId: string,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    {
      ...snap,
      fundRounds: snap.fundRounds.filter((r) => r.id !== roundId),
      payments: snap.payments.filter((p) => p.roundId !== roundId),
    },
    updatedAt,
  );
}

export function patchSnapshotUpsertPayment(
  snap: SingleDocClassroomSnapshot,
  payment: FundPayment,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, payments: upsertById(snap.payments, payment) },
    updatedAt,
  );
}

export function patchSnapshotDeletePayment(
  snap: SingleDocClassroomSnapshot,
  paymentId: string,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, payments: snap.payments.filter((p) => p.id !== paymentId) },
    updatedAt,
  );
}

export function patchSnapshotUpsertDutyRecord(
  snap: SingleDocClassroomSnapshot,
  record: DutyRecord,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, dutyRecords: upsertById(snap.dutyRecords, record) },
    updatedAt,
  );
}

export function patchSnapshotDeleteDutyRecord(
  snap: SingleDocClassroomSnapshot,
  recordId: string,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, dutyRecords: snap.dutyRecords.filter((d) => d.id !== recordId) },
    updatedAt,
  );
}

export function patchSnapshotUpsertExpense(
  snap: SingleDocClassroomSnapshot,
  expense: Expense,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, expenses: upsertById(snap.expenses, expense) },
    updatedAt,
  );
}

export function patchSnapshotDeleteExpense(
  snap: SingleDocClassroomSnapshot,
  expenseId: string,
  updatedAt = new Date().toISOString(),
): SingleDocClassroomSnapshot {
  return compactSnapshotForSingleDoc(
    { ...snap, expenses: snap.expenses.filter((e) => e.id !== expenseId) },
    updatedAt,
  );
}

export interface VisibilityPauseController {
  handleVisibilityChange: (isHidden: boolean) => void;
  isPaused: () => boolean;
  dispose: () => void;
}

/**
 * Auto-pauses realtime listeners after the page stays hidden for `graceMs`,
 * and resumes immediately when the user returns to the tab/app.
 */
export function createVisibilityPauseController(options: {
  graceMs?: number;
  onPause: () => void;
  onResume: () => void;
}): VisibilityPauseController {
  const graceMs = options.graceMs ?? 15_000;
  let paused = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearPendingTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    handleVisibilityChange(isHidden: boolean) {
      if (disposed) return;
      if (isHidden) {
        if (paused || timer !== null) return;
        timer = setTimeout(() => {
          timer = null;
          if (disposed || paused) return;
          paused = true;
          options.onPause();
        }, graceMs);
      } else {
        clearPendingTimer();
        if (paused) {
          paused = false;
          options.onResume();
        }
      }
    },
    isPaused() {
      return paused;
    },
    dispose() {
      disposed = true;
      clearPendingTimer();
    },
  };
}

export interface RealtimePauseController {
  handleVisibilityChange: (isHidden: boolean) => void;
  notifyActivity: () => void;
  isPaused: () => boolean;
  getPauseReason: () => 'none' | 'hidden' | 'idle';
  dispose: () => void;
}

/**
 * Unified auto-pause controller for Firestore real-time listeners:
 * 1. Background auto-pause: pauses after tab/app stays hidden for `visibilityGraceMs` (default 15s).
 * 2. Idle auto-pause: pauses after no user interaction on a visible page for `idleTimeoutMs` (default 3m).
 * Resumes immediately on tab return or any pointer/touch/key/scroll interaction.
 */
export function createRealtimePauseController(options: {
  visibilityGraceMs?: number;
  idleTimeoutMs?: number;
  activityThrottleMs?: number;
  initiallyHidden?: boolean;
  onPause: (reason: 'hidden' | 'idle') => void;
  onResume: () => void;
}): RealtimePauseController {
  const visibilityGraceMs = options.visibilityGraceMs ?? 15_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 180_000;
  const activityThrottleMs = options.activityThrottleMs ?? 2_000;

  let disposed = false;
  let isHidden = Boolean(options.initiallyHidden);
  let hiddenPaused = false;
  let idlePaused = false;
  let listenerPaused = false;
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastActivityResetAt = Date.now();

  const clearHiddenTimer = () => {
    if (hiddenTimer !== null) {
      clearTimeout(hiddenTimer);
      hiddenTimer = null;
    }
  };

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const syncState = () => {
    if (disposed) return;
    const shouldPause = hiddenPaused || idlePaused;
    if (shouldPause && !listenerPaused) {
      listenerPaused = true;
      options.onPause(hiddenPaused ? 'hidden' : 'idle');
    } else if (!shouldPause && listenerPaused) {
      listenerPaused = false;
      options.onResume();
    }
  };

  const armIdleTimer = () => {
    clearIdleTimer();
    if (disposed || isHidden || idleTimeoutMs <= 0) return;
    lastActivityResetAt = Date.now();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (disposed || isHidden) return;
      idlePaused = true;
      syncState();
    }, idleTimeoutMs);
  };

  const armHiddenTimer = () => {
    if (disposed || hiddenPaused || hiddenTimer !== null) return;
    hiddenTimer = setTimeout(() => {
      hiddenTimer = null;
      if (disposed || !isHidden) return;
      hiddenPaused = true;
      syncState();
    }, visibilityGraceMs);
  };

  if (isHidden) {
    armHiddenTimer();
  } else {
    armIdleTimer();
  }

  return {
    handleVisibilityChange(nextHidden: boolean) {
      if (disposed) return;
      isHidden = nextHidden;
      if (nextHidden) {
        clearIdleTimer();
        armHiddenTimer();
      } else {
        clearHiddenTimer();
        hiddenPaused = false;
        idlePaused = false;
        armIdleTimer();
        syncState();
      }
    },
    notifyActivity() {
      if (disposed || isHidden) return;
      if (idlePaused) {
        idlePaused = false;
        armIdleTimer();
        syncState();
        return;
      }
      const now = Date.now();
      if (now - lastActivityResetAt >= activityThrottleMs) {
        armIdleTimer();
      }
    },
    isPaused() {
      return listenerPaused;
    },
    getPauseReason() {
      if (!listenerPaused) return 'none';
      return hiddenPaused ? 'hidden' : 'idle';
    },
    dispose() {
      disposed = true;
      clearHiddenTimer();
      clearIdleTimer();
    },
  };
}
