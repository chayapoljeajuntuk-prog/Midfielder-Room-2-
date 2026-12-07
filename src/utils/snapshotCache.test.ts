import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compactSnapshotForSingleDoc,
  createRealtimePauseController,
  createVisibilityPauseController,
  LAZY_SLIP_MARKER,
  mergeActiveAndArchivedPayments,
  patchSnapshotDeleteRound,
  patchSnapshotSwapDutyDays,
  patchSnapshotUpsertDutyRecord,
  patchSnapshotUpsertExpense,
  patchSnapshotUpsertPayment,
  splitClassroomSnapshotIntoActiveAndArchive,
} from './snapshotCache';
import { computeKpiSummary } from './finance';
import { ClassroomSettings, DutyDay, DutyRecord, Expense, FundPayment, FundRound, Student } from '../types/models';

const baseSettings: ClassroomSettings = {
  classroomName: 'กองกลางห้อง2',
  academicYear: '2569',
  defaultDutyFine: 10,
  openingBalance: 0,
  promptPayId: '1618032449',
  promptPayName: 'เหรัญญิก',
  customQrDataUrl: '',
  driveFolderId: '',
  treasurerPinHash: '12345678',
  seeded: true,
  updatedAt: '2026-12-06T00:00:00.000Z',
};

const baseStudents: Student[] = [
  {
    id: 's2',
    number: 2,
    prefix: 'น.ส.',
    firstName: 'สอง',
    lastName: 'ดี',
    nickname: '',
    dutyDay: DutyDay.TUE,
    useCustomFine: false,
    customFineAmount: 0,
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 's1',
    number: 1,
    prefix: 'นาย',
    firstName: 'หนึ่ง',
    lastName: 'ดี',
    nickname: '',
    dutyDay: DutyDay.MON,
    useCustomFine: false,
    customFineAmount: 0,
    createdAt: '',
    updatedAt: '',
  },
];

const baseRounds: FundRound[] = [
  {
    id: 'r1',
    title: 'รอบ 1',
    amountPerStudent: 20,
    dueDate: '2026-11-25',
    category: 'ค่าห้อง',
    description: '',
    status: 'closed',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-25T00:00:00.000Z',
  },
];

test('compactSnapshotForSingleDoc replaces embedded base64 slips with LAZY marker and sorts collections cleanly', () => {
  const bigBase64 = `data:image/webp;base64,${'A'.repeat(25000)}`;
  const payment: FundPayment = {
    id: 'r1_s1',
    roundId: 'r1',
    studentId: 's1',
    amount: 20,
    status: 'approved',
    paymentMethod: 'promptpay',
    payerAccountType: 'self',
    payerAccountName: 'หนึ่ง',
    transferDateTime: '2026-11-25',
    slipDataUrl: bigBase64,
    driveFileId: '',
    driveFileUrl: '',
    driveFileName: '',
    rejectReason: '',
    submittedAt: '',
    reviewedAt: '',
  };
  const duty: DutyRecord = {
    id: 'd1',
    date: '2026-12-05',
    dayOfWeek: 'fri',
    studentId: 's1',
    status: 'missed',
    swappedWithStudentId: '',
    fineAmount: 10,
    fineStatus: 'paid',
    paymentMethod: 'promptpay',
    payerAccountType: 'self',
    payerAccountName: '',
    transferDateTime: '2026-12-05',
    slipDataUrl: bigBase64,
    driveFileId: '',
    driveFileUrl: '',
    driveFileName: '',
    note: '',
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
  };
  const expense: Expense = {
    id: 'e1',
    title: 'ไม้กวาด',
    amount: 50,
    category: 'อุปกรณ์',
    date: '2026-12-06',
    recordedBy: 'เหรัญญิก',
    note: '',
    receiptDataUrl: bigBase64,
    driveFileId: '',
    driveFileUrl: '',
    createdAt: '2026-12-06T00:00:00.000Z',
    updatedAt: '2026-12-06T00:00:00.000Z',
  };

  const compact = compactSnapshotForSingleDoc({
    settings: baseSettings,
    students: baseStudents,
    fundRounds: baseRounds,
    payments: [payment],
    dutyRecords: [duty],
    expenses: [expense],
  });

  assert.equal(compact.version, 1);
  assert.deepEqual(
    compact.students.map((s) => s.number),
    [1, 2],
  );
  assert.equal(compact.payments[0].slipDataUrl, LAZY_SLIP_MARKER);
  assert.equal(compact.dutyRecords[0].slipDataUrl, LAZY_SLIP_MARKER);
  assert.equal(compact.expenses[0].receiptDataUrl, LAZY_SLIP_MARKER);
  assert.ok(JSON.stringify(compact).length < 5000);
});

test('snapshot patch helpers update payments, duty records, expenses, duty swaps, and cascade round deletion', () => {
  let snap = compactSnapshotForSingleDoc({
    settings: baseSettings,
    students: baseStudents,
    fundRounds: baseRounds,
    payments: [],
    dutyRecords: [],
    expenses: [],
  });

  snap = patchSnapshotUpsertPayment(snap, {
    id: 'r1_s1',
    roundId: 'r1',
    studentId: 's1',
    amount: 20,
    status: 'pending',
    paymentMethod: 'promptpay',
    payerAccountType: 'self',
    payerAccountName: 'หนึ่ง',
    transferDateTime: '2026-12-06',
    slipDataUrl: 'data:image/webp;base64,ABC',
    driveFileId: '',
    driveFileUrl: '',
    driveFileName: '',
    rejectReason: '',
    submittedAt: '',
    reviewedAt: '',
  });
  assert.equal(snap.payments.length, 1);
  assert.equal(snap.payments[0].slipDataUrl, LAZY_SLIP_MARKER);

  snap = patchSnapshotSwapDutyDays(snap, 's1', DutyDay.TUE, 's2', DutyDay.MON);
  assert.equal(snap.students.find((s) => s.id === 's1')?.dutyDay, DutyDay.TUE);
  assert.equal(snap.students.find((s) => s.id === 's2')?.dutyDay, DutyDay.MON);

  snap = patchSnapshotUpsertDutyRecord(snap, {
    id: 'd1',
    date: '2026-12-06',
    dayOfWeek: 'fri',
    studentId: 's1',
    status: 'missed',
    swappedWithStudentId: '',
    fineAmount: 10,
    fineStatus: 'unpaid',
    paymentMethod: 'none',
    payerAccountType: 'none',
    payerAccountName: '',
    transferDateTime: '',
    slipDataUrl: '',
    driveFileId: '',
    driveFileUrl: '',
    driveFileName: '',
    note: '',
    createdAt: '',
    updatedAt: '',
  });
  assert.equal(snap.dutyRecords.length, 1);

  snap = patchSnapshotUpsertExpense(snap, {
    id: 'e1',
    title: 'ปากกา',
    amount: 30,
    category: 'อุปกรณ์',
    date: '2026-12-06',
    recordedBy: 'เหรัญญิก',
    note: '',
    receiptDataUrl: '',
    driveFileId: 'drv1',
    driveFileUrl: 'https://drive.google.com/file/d/drv1/view',
    createdAt: '',
    updatedAt: '',
  });
  assert.equal(snap.expenses.length, 1);

  snap = patchSnapshotDeleteRound(snap, 'r1');
  assert.equal(snap.fundRounds.length, 0);
  assert.equal(snap.payments.length, 0);
});

test('createVisibilityPauseController pauses after grace period when hidden and resumes on return', async () => {
  let pauses = 0;
  let resumes = 0;
  const ctrl = createVisibilityPauseController({
    graceMs: 30,
    onPause: () => {
      pauses += 1;
    },
    onResume: () => {
      resumes += 1;
    },
  });

  // Brief hide shorter than grace period should NOT pause
  ctrl.handleVisibilityChange(true);
  await new Promise((r) => setTimeout(r, 10));
  ctrl.handleVisibilityChange(false);
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(pauses, 0);
  assert.equal(resumes, 0);
  assert.equal(ctrl.isPaused(), false);

  // Sustained hide longer than grace period SHOULD pause, then resume immediately on visible
  ctrl.handleVisibilityChange(true);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(pauses, 1);
  assert.equal(ctrl.isPaused(), true);

  ctrl.handleVisibilityChange(false);
  assert.equal(resumes, 1);
  assert.equal(ctrl.isPaused(), false);

  ctrl.dispose();
});

test('splitClassroomSnapshotIntoActiveAndArchive separates closed-round payments while preserving exact KPI parity', () => {
  const rounds: FundRound[] = [
    ...baseRounds, // r1 is closed (20 baht/student)
    {
      id: 'r2',
      title: 'รอบ 2 กำลังเก็บ',
      amountPerStudent: 50,
      dueDate: '2026-12-20',
      category: 'ค่าห้อง',
      description: '',
      status: 'open',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ];
  const allPayments: FundPayment[] = [
    {
      id: 'r1_s1',
      roundId: 'r1',
      studentId: 's1',
      amount: 20,
      status: 'approved',
      paymentMethod: 'promptpay',
      payerAccountType: 'self',
      payerAccountName: 'หนึ่ง',
      transferDateTime: '2026-11-20',
      slipDataUrl: 'data:image/webp;base64,OLD',
      driveFileId: '',
      driveFileUrl: '',
      driveFileName: '',
      rejectReason: '',
      submittedAt: '',
      reviewedAt: '',
    },
    {
      id: 'r2_s1',
      roundId: 'r2',
      studentId: 's1',
      amount: 50,
      status: 'approved',
      paymentMethod: 'promptpay',
      payerAccountType: 'self',
      payerAccountName: 'หนึ่ง',
      transferDateTime: '2026-12-06',
      slipDataUrl: 'data:image/webp;base64,NEW',
      driveFileId: '',
      driveFileUrl: '',
      driveFileName: '',
      rejectReason: '',
      submittedAt: '',
      reviewedAt: '',
    },
  ];

  const { activeSnapshot, archiveDoc } = splitClassroomSnapshotIntoActiveAndArchive({
    settings: baseSettings,
    students: baseStudents,
    fundRounds: rounds,
    payments: allPayments,
    dutyRecords: [],
    expenses: [],
  });

  // Active snapshot only carries open-round payments; closed-round payments live in archiveDoc
  assert.deepEqual(activeSnapshot.payments.map((p) => p.id), ['r2_s1']);
  assert.deepEqual(archiveDoc.payments.map((p) => p.id), ['r1_s1']);
  assert.equal(activeSnapshot.payments[0].slipDataUrl, LAZY_SLIP_MARKER);
  assert.equal(archiveDoc.payments[0].slipDataUrl, LAZY_SLIP_MARKER);

  // Archived summary totals match closed round (1 paid = 20, 1 unpaid = 20)
  assert.deepEqual(activeSnapshot.archivedSummary, {
    archivedRoundCount: 1,
    archivedPaymentCount: 1,
    archivedCollectedFundIncome: 20,
    archivedUnpaidFundAmount: 20,
  });

  // KPI before archive loads MUST equal KPI with all payments merged
  const kpiWithoutArchive = computeKpiSummary(
    baseSettings,
    baseStudents,
    rounds,
    activeSnapshot.payments,
    [],
    [],
    activeSnapshot.archivedSummary,
  );
  const merged = mergeActiveAndArchivedPayments(activeSnapshot.payments, archiveDoc.payments);
  const kpiWithArchive = computeKpiSummary(baseSettings, baseStudents, rounds, merged, [], [], null);

  assert.deepEqual(kpiWithoutArchive, kpiWithArchive);
  assert.equal(kpiWithoutArchive.collectedFundIncome, 70);
  assert.equal(kpiWithoutArchive.unpaidFundAmount, 70);
});

test('createRealtimePauseController auto-pauses on idle, wakes on user activity, and coordinates with background visibility', async () => {
  const events: string[] = [];
  const ctrl = createRealtimePauseController({
    visibilityGraceMs: 25,
    idleTimeoutMs: 45,
    activityThrottleMs: 10,
    onPause: (reason) => events.push(`pause:${reason}`),
    onResume: () => events.push('resume'),
  });

  // Activity within idle window keeps connection alive
  await new Promise((r) => setTimeout(r, 25));
  ctrl.notifyActivity();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(ctrl.isPaused(), false);
  assert.deepEqual(events, []);

  // Going idle longer than idleTimeoutMs triggers idle pause
  await new Promise((r) => setTimeout(r, 55));
  assert.equal(ctrl.isPaused(), true);
  assert.equal(ctrl.getPauseReason(), 'idle');
  assert.deepEqual(events, ['pause:idle']);

  // Any tap/scroll/key activity resumes immediately
  ctrl.notifyActivity();
  assert.equal(ctrl.isPaused(), false);
  assert.equal(ctrl.getPauseReason(), 'none');
  assert.deepEqual(events, ['pause:idle', 'resume']);

  // Hiding the page pauses after visibilityGraceMs and resumes immediately on return
  ctrl.handleVisibilityChange(true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(ctrl.isPaused(), true);
  assert.equal(ctrl.getPauseReason(), 'hidden');
  assert.deepEqual(events, ['pause:idle', 'resume', 'pause:hidden']);

  ctrl.handleVisibilityChange(false);
  assert.equal(ctrl.isPaused(), false);
  assert.deepEqual(events, ['pause:idle', 'resume', 'pause:hidden', 'resume']);

  ctrl.dispose();
});

