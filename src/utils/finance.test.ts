import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLedgerEntries,
  buildMonthlyChartData,
  computeKpiSummary,
  computeRoundProgress,
  computeStudentDutyStats,
  formatMoney,
  getEffectiveFineForStudent,
  groupLedgerIntoFolders,
  isRoundCompleted,
  partitionFundRounds,
} from './finance';
import {
  formatSlipDriveFilename,
  formatThaiBuddhistDate,
  generateCsvReport,
  parseBatchStudents,
} from './formatting';
import { generatePromptPayPayload } from './promptpay';
import {
  ClassroomSettings,
  DutyDay,
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  Student,
} from '../types/models';

const mockSettings: ClassroomSettings = {
  classroomName: 'กองกลองห้อง2',
  academicYear: '2569',
  defaultDutyFine: 20,
  openingBalance: 1000,
  promptPayId: '0812345678',
  promptPayName: 'เหรัญญิก ห้อง 2',
  customQrDataUrl: '',
  driveFolderId: '',
  treasurerPinHash: 'mockhash12345678',
  seeded: true,
  updatedAt: '2026-12-01T00:00:00Z',
};

const mockStudents: Student[] = [
  {
    id: 'stu-1',
    number: 1,
    prefix: 'ด.ช.',
    firstName: 'สมชาย',
    lastName: 'ใจดี',
    nickname: 'ชาย',
    dutyDay: DutyDay.MON,
    useCustomFine: false,
    customFineAmount: 0,
    createdAt: '2026-05-01T00:00:00Z',
    updatedAt: '2026-05-01T00:00:00Z',
  },
  {
    id: 'stu-2',
    number: 2,
    prefix: 'ด.ญ.',
    firstName: 'มานี',
    lastName: 'รักเรียน',
    nickname: 'นี',
    dutyDay: DutyDay.TUE,
    useCustomFine: true,
    customFineAmount: 35,
    createdAt: '2026-05-01T00:00:00Z',
    updatedAt: '2026-05-01T00:00:00Z',
  },
];

const mockRounds: FundRound[] = [
  {
    id: 'round-1',
    title: 'ค่าห้องเดือน ธ.ค.',
    amountPerStudent: 100,
    dueDate: '2026-12-15',
    category: 'ค่าห้องประจำเดือน',
    description: 'เก็บค่าห้องประจำเดือน',
    status: 'open',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
];

const mockPayments: FundPayment[] = [
  {
    id: 'round-1_stu-1',
    roundId: 'round-1',
    studentId: 'stu-1',
    amount: 100,
    status: 'approved',
    paymentMethod: 'promptpay',
    payerAccountType: 'self',
    payerAccountName: 'สมชาย ใจดี',
    transferDateTime: '2026-12-02T10:00',
    slipDataUrl: '',
    driveFileId: 'drv1',
    driveFileUrl: 'https://drive.google.com/file/d/drv1/view',
    driveFileName: '01_สมชาย_ใจดี_วันที่_02/12/2569.jpg',
    rejectReason: '',
    submittedAt: '2026-12-02T10:05:00Z',
    reviewedAt: '2026-12-02T10:10:00Z',
  },
];

const mockDuty: DutyRecord[] = [
  {
    id: 'duty-1',
    date: '2026-12-03',
    dayOfWeek: 'thu',
    studentId: 'stu-2',
    status: 'missed',
    swappedWithStudentId: '',
    fineAmount: 35,
    fineStatus: 'paid',
    paymentMethod: 'cash',
    payerAccountType: 'self',
    payerAccountName: 'มานี รักเรียน',
    transferDateTime: '2026-12-03T16:30',
    slipDataUrl: '',
    driveFileId: '',
    driveFileUrl: '',
    driveFileName: '',
    note: 'ลืมอยู่เวร',
    createdAt: '2026-12-03T16:00:00Z',
    updatedAt: '2026-12-03T16:30:00Z',
  },
  {
    id: 'duty-2',
    date: '2026-12-04',
    dayOfWeek: 'fri',
    studentId: 'stu-1',
    status: 'missed',
    swappedWithStudentId: '',
    fineAmount: 20,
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
    createdAt: '2026-12-04T16:00:00Z',
    updatedAt: '2026-12-04T16:00:00Z',
  },
];

const mockExpenses: Expense[] = [
  {
    id: 'exp-1',
    title: 'ซื้อไม้กวาดและถังขยะ',
    amount: 1500,
    category: 'อุปกรณ์ทำความสะอาด',
    date: '2026-12-05',
    recordedBy: 'เหรัญญิก',
    note: 'ร้านสหกรณ์',
    receiptDataUrl: 'data:image/jpeg;base64,abc',
    driveFileId: '',
    driveFileUrl: '',
    createdAt: '2026-12-05T09:00:00Z',
    updatedAt: '2026-12-05T09:00:00Z',
  },
];

test('KPI calculation handles negative net balance and outstanding fees accurately', () => {
  const kpi = computeKpiSummary(
    mockSettings,
    mockStudents,
    mockRounds,
    mockPayments,
    mockDuty,
    mockExpenses,
  );
  // Income = 1000 (opening) + 100 (fund) + 35 (paid fine) = 1135
  // Expense = 1500 -> Net Balance = -365 (negative allowed!)
  assert.equal(kpi.totalIncome, 1135);
  assert.equal(kpi.totalExpenses, 1500);
  assert.equal(kpi.netBalance, -365);
  assert.equal(formatMoney(kpi.netBalance), '-฿365');
  // Outstanding = 100 (stu-2 unpaid round-1) + 20 (stu-1 unpaid fine) = 120
  assert.equal(kpi.unpaidFundAmount, 100);
  assert.equal(kpi.unpaidFineAmount, 20);
  assert.equal(kpi.totalOutstanding, 120);
});

test('Ledger entries calculate running balance chronologically and monthly chart aggregates properly', () => {
  const ledger = buildLedgerEntries(
    mockSettings,
    mockStudents,
    mockRounds,
    mockPayments,
    mockDuty,
    mockExpenses,
  );
  assert.equal(ledger.length, 4);
  assert.equal(ledger[0].type, 'opening');
  assert.equal(ledger[0].runningBalance, 1000);
  assert.equal(ledger[1].runningBalance, 1100);
  assert.equal(ledger[2].runningBalance, 1135);
  assert.equal(ledger[3].runningBalance, -365);

  const chart = buildMonthlyChartData(ledger);
  assert.equal(chart.length, 1);
  assert.equal(chart[0].monthKey, '2026-12');
  assert.equal(chart[0].income, 135);
  assert.equal(chart[0].expense, 1500);
});

test('Round progress detects 100% completion and custom fine override works', () => {
  const progressPartial = computeRoundProgress(mockRounds[0], mockStudents, mockPayments);
  assert.equal(progressPartial.percentage, 50);
  assert.equal(progressPartial.isFullyCollected, false);

  const fullPayments: FundPayment[] = [
    ...mockPayments,
    { ...mockPayments[0], id: 'round-1_stu-2', studentId: 'stu-2', status: 'approved' },
  ];
  const progressFull = computeRoundProgress(mockRounds[0], mockStudents, fullPayments);
  assert.equal(progressFull.percentage, 100);
  assert.equal(progressFull.isFullyCollected, true);

  assert.equal(getEffectiveFineForStudent(mockStudents[0], mockSettings), 20);
  assert.equal(getEffectiveFineForStudent(mockStudents[1], mockSettings), 35);
});

test('Slip Google Drive filename formats 2-digit number and Buddhist Era year correctly', () => {
  assert.equal(formatThaiBuddhistDate('2026-12-05'), '05/12/2569');
  assert.equal(
    formatSlipDriveFilename(1, 'สมชาย ใจดี', '2026-12-05'),
    '01_สมชาย_ใจดี_วันที่_05/12/2569.jpg',
  );
  assert.equal(
    formatSlipDriveFilename(12, 'มานี รักเรียน', '2026-05-09'),
    '12_มานี_รักเรียน_วันที่_09/05/2569.jpg',
  );
});

test('PromptPay EMVCo QR payload generates valid CRC and amount tag', () => {
  const payload = generatePromptPayPayload('081-234-5678', 150);
  assert.ok(payload.startsWith('000201010212'));
  assert.ok(payload.includes('0066812345678'));
  assert.ok(payload.includes('5406150.00'));
  assert.equal(payload.slice(-8, -4), '6304');
  assert.match(payload.slice(-4), /^[0-9A-F]{4}$/);
});

test('Batch student parser and UTF-8 BOM CSV export work end-to-end', () => {
  const parsed = parseBatchStudents('1 ด.ช. สมชาย ใจดี ชาย จันทร์\n2, ด.ญ., มานี, รักเรียน, นี, อังคาร');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].number, 1);
  assert.equal(parsed[0].dutyDay, DutyDay.MON);
  assert.equal(parsed[1].firstName, 'มานี');
  assert.equal(parsed[1].dutyDay, DutyDay.TUE);

  const ledger = buildLedgerEntries(
    mockSettings,
    mockStudents,
    mockRounds,
    mockPayments,
    mockDuty,
    mockExpenses,
  );
  const csv = generateCsvReport(mockSettings, mockStudents, mockRounds, mockPayments, ledger);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert.ok(csv.includes('ส่วนที่ 1: ตารางสถานะการจ่ายเงินกองกลางรายบุคคล'));
  assert.ok(csv.includes('ส่วนที่ 2: บัญชีรายรับ-รายจ่าย'));
  assert.ok(csv.includes('จ่ายแล้ว'));
  assert.ok(csv.includes('ยังไม่จ่าย'));
});

test('groupLedgerIntoFolders organizes by round/category, by month, and filters by search query', () => {
  const extraRound: FundRound = {
    id: 'round-2',
    title: 'ค่าอุปกรณ์กีฬาสี',
    amountPerStudent: 50,
    dueDate: '2026-11-20',
    category: 'กิจกรรมห้อง',
    description: 'เก็บค่าอุปกรณ์กีฬาสี',
    status: 'closed',
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-20T00:00:00Z',
  };
  const extraPayment: FundPayment = {
    ...mockPayments[0],
    id: 'round-2_stu-2',
    roundId: 'round-2',
    studentId: 'stu-2',
    amount: 50,
    transferDateTime: '2026-11-15T09:00',
    driveFileId: '',
    driveFileUrl: '',
    driveFileName: '',
    slipDataUrl: '',
  };

  const ledger = buildLedgerEntries(
    mockSettings,
    mockStudents,
    [...mockRounds, extraRound],
    [...mockPayments, extraPayment],
    mockDuty,
    mockExpenses,
  );

  // 1. Group by round & category
  const roundFolders = groupLedgerIntoFolders(ledger, 'round');
  assert.equal(roundFolders.length, 5);
  // Fund rounds first (newest first), then fine, expense, opening
  assert.equal(roundFolders[0].kind, 'fund');
  assert.equal(roundFolders[0].name, 'ค่าห้องเดือน ธ.ค.');
  assert.equal(roundFolders[0].totalIncome, 100);
  assert.equal(roundFolders[0].proofCount, 1);

  assert.equal(roundFolders[1].kind, 'fund');
  assert.equal(roundFolders[1].name, 'ค่าอุปกรณ์กีฬาสี');
  assert.equal(roundFolders[1].totalIncome, 50);

  assert.equal(roundFolders[2].kind, 'fine');
  assert.equal(roundFolders[2].totalIncome, 35);

  assert.equal(roundFolders[3].kind, 'expense');
  assert.equal(roundFolders[3].totalExpense, 1500);
  assert.equal(roundFolders[3].proofCount, 1);

  assert.equal(roundFolders[4].kind, 'opening');
  assert.equal(roundFolders[4].totalIncome, 1000);

  // 2. Group by month
  const monthFolders = groupLedgerIntoFolders(ledger, 'month');
  assert.equal(monthFolders.length, 3);
  assert.equal(monthFolders[0].name, 'ธันวาคม 2569');
  assert.equal(monthFolders[0].entries.length, 3);
  assert.equal(monthFolders[0].totalIncome, 135);
  assert.equal(monthFolders[0].totalExpense, 1500);

  assert.equal(monthFolders[1].name, 'พฤศจิกายน 2569');
  assert.equal(monthFolders[1].entries.length, 1);
  assert.equal(monthFolders[1].totalIncome, 50);

  assert.equal(monthFolders[2].kind, 'opening');

  // 3. Search filter narrows folders cleanly
  const searched = groupLedgerIntoFolders(ledger, 'round', 'สมชาย');
  assert.equal(searched.length, 1);
  assert.equal(searched[0].name, 'ค่าห้องเดือน ธ.ค.');
  assert.equal(searched[0].entries.length, 1);
});

test('partitionFundRounds separates active rounds from 100% completed or closed rounds', () => {
  const openIncomplete: FundRound = { ...mockRounds[0], id: 'r-open', status: 'open' };
  const openComplete: FundRound = { ...mockRounds[0], id: 'r-full-open', title: 'ครบร้อยเปอร์เซ็นต์', status: 'open' };
  const manuallyClosed: FundRound = { ...mockRounds[0], id: 'r-closed', title: 'ปิดรอบแล้ว', status: 'closed' };

  const payments: FundPayment[] = [
    { ...mockPayments[0], id: 'p1', roundId: 'r-open', studentId: 'stu-1', status: 'approved' },
    { ...mockPayments[0], id: 'p2', roundId: 'r-full-open', studentId: 'stu-1', status: 'approved' },
    { ...mockPayments[0], id: 'p3', roundId: 'r-full-open', studentId: 'stu-2', status: 'approved' },
  ];

  assert.equal(isRoundCompleted(openIncomplete, mockStudents, payments), false);
  assert.equal(isRoundCompleted(openComplete, mockStudents, payments), true);
  assert.equal(isRoundCompleted(manuallyClosed, mockStudents, payments), true);
  // Open round with 0 students stays active (not completed)
  assert.equal(isRoundCompleted(openIncomplete, [], []), false);

  const { activeRounds, completedRounds } = partitionFundRounds(
    [openIncomplete, openComplete, manuallyClosed],
    mockStudents,
    payments,
  );
  assert.deepEqual(
    activeRounds.map((r) => r.id),
    ['r-open'],
  );
  assert.deepEqual(
    completedRounds.map((r) => r.id),
    ['r-full-open', 'r-closed'],
  );
});

test('computeStudentDutyStats summarizes misses, fines, monthly breakdown, and empty state accurately', () => {
  const sampleRecords: DutyRecord[] = [
    {
      ...mockDuty[0],
      id: 'd-nov-1',
      studentId: 'stu-1',
      date: '2026-11-20',
      status: 'missed',
      fineAmount: 10,
      fineStatus: 'paid',
    },
    {
      ...mockDuty[0],
      id: 'd-nov-2',
      studentId: 'stu-1',
      date: '2026-11-26',
      status: 'missed',
      fineAmount: 20,
      fineStatus: 'paid',
    },
    {
      ...mockDuty[0],
      id: 'd-dec-1',
      studentId: 'stu-1',
      date: '2026-12-03',
      status: 'missed',
      fineAmount: 30,
      fineStatus: 'unpaid',
    },
    {
      ...mockDuty[0],
      id: 'd-dec-2',
      studentId: 'stu-1',
      date: '2026-12-04',
      status: 'done',
      fineAmount: 0,
      fineStatus: 'none',
    },
    {
      ...mockDuty[0],
      id: 'd-dec-3',
      studentId: 'stu-1',
      date: '2026-12-05',
      status: 'swapped',
      fineAmount: 0,
      fineStatus: 'none',
    },
  ];

  const stats = computeStudentDutyStats(mockStudents[0], sampleRecords, mockSettings, '2026-12');
  assert.equal(stats.totalRecords, 5);
  assert.equal(stats.doneCount, 1);
  assert.equal(stats.swappedCount, 1);
  assert.equal(stats.missedCount, 3);
  assert.equal(stats.missedInMonthCount, 1);
  assert.equal(stats.totalFineAmount, 60);
  assert.equal(stats.paidFineAmount, 30);
  assert.equal(stats.unpaidFineAmount, 30);
  assert.equal(stats.pendingFineAmount, 0);
  assert.equal(stats.lastMissedDate, '2026-12-03');
  assert.equal(stats.lastFineAmount, 30);
  assert.equal(stats.records[0].id, 'd-dec-3');
  assert.equal(stats.monthlyBreakdown.length, 2);
  assert.equal(stats.monthlyBreakdown[0].monthKey, '2026-12');
  assert.equal(stats.monthlyBreakdown[0].missedCount, 1);
  assert.equal(stats.monthlyBreakdown[0].fineAmount, 30);
  assert.equal(stats.monthlyBreakdown[1].monthKey, '2026-11');
  assert.equal(stats.monthlyBreakdown[1].missedCount, 2);
  assert.equal(stats.monthlyBreakdown[1].fineAmount, 30);

  // Empty history student
  const emptyStats = computeStudentDutyStats(mockStudents[1], sampleRecords, mockSettings, '2026-12');
  assert.equal(emptyStats.totalRecords, 0);
  assert.equal(emptyStats.missedCount, 0);
  assert.equal(emptyStats.lastMissedDate, null);
  assert.equal(emptyStats.lastFineAmount, null);
  assert.equal(emptyStats.effectiveFineAmount, 35);
});

