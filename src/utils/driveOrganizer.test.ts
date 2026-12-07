import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBackupDriveTarget,
  buildDutySlipDriveTarget,
  buildExpenseReceiptDriveTarget,
  buildFundSlipDriveTarget,
  buildSlipMigrationPlan,
  DRIVE_ROOT_CATEGORIES,
  extractDriveFileId,
  formatThaiMonthFolder,
  getDrivePublicImageUrl,
} from './driveOrganizer';
import { DutyDay, DutyRecord, Expense, FundPayment, FundRound, Student } from '../types/models';

test('formatThaiMonthFolder produces chronologically sortable BE year-month with Thai month name', () => {
  assert.equal(formatThaiMonthFolder('2026-11-25'), '2569-11_พฤศจิกายน');
  assert.equal(formatThaiMonthFolder('2026-12-06'), '2569-12_ธันวาคม');
  assert.equal(formatThaiMonthFolder('2027-01-15'), '2570-01_มกราคม');
  assert.ok(formatThaiMonthFolder('2026-11-25') < formatThaiMonthFolder('2026-12-06'));
  assert.ok(formatThaiMonthFolder('2026-12-06') < formatThaiMonthFolder('2027-01-15'));
});

test('buildFundSlipDriveTarget separates by month, round, and zero-padded student number', () => {
  const target = buildFundSlipDriveTarget({
    studentNumber: 3,
    studentName: 'ชยพล ใจจันทึก',
    roundTitle: 'เงินห้องเดือนธันวาครั้งที่ 1',
    roundDueDate: '2026-12-10',
    paymentDate: '2026-12-06',
    amount: 20,
    dataUrl: 'data:image/webp;base64,AAA',
  });

  assert.deepEqual(target.folderPath, [
    DRIVE_ROOT_CATEGORIES.FUND,
    '2569-12_ธันวาคม',
    '2569-12-10_เงินห้องเดือนธันวาครั้งที่_1',
  ]);
  assert.equal(
    target.fileName,
    'เลขที่_03_ชยพล_ใจจันทึก_วันที่_06-12-2569_20บาท.webp',
  );
});

test('buildDutySlipDriveTarget groups duty fine slips by month and zero-padded student number', () => {
  const target = buildDutySlipDriveTarget({
    studentNumber: 9,
    studentName: 'วีรภัทร หาญสงคราม',
    dutyDate: '2026-12-04',
    fineAmount: 10,
    dataUrl: 'data:image/jpeg;base64,BBB',
  });

  assert.deepEqual(target.folderPath, [
    DRIVE_ROOT_CATEGORIES.DUTY,
    '2569-12_ธันวาคม',
  ]);
  assert.equal(
    target.fileName,
    'เลขที่_09_วีรภัทร_หาญสงคราม_เวรวันที่_04-12-2569_10บาท.jpg',
  );
});

test('buildExpenseReceiptDriveTarget and buildBackupDriveTarget organize cleanly by month', () => {
  const expenseTarget = buildExpenseReceiptDriveTarget({
    title: 'ซื้อไม้กวาด/ถังขยะ',
    category: 'อุปกรณ์ทำความสะอาด',
    date: '2026-12-06',
    amount: 120,
    dataUrl: 'data:image/webp;base64,CCC',
  });
  assert.deepEqual(expenseTarget.folderPath, [
    DRIVE_ROOT_CATEGORIES.EXPENSE,
    '2569-12_ธันวาคม',
  ]);
  assert.equal(
    expenseTarget.fileName,
    '2569-12-06_อุปกรณ์ทำความสะอาด_ซื้อไม้กวาด-ถังขยะ_120บาท.webp',
  );

  const backupTarget = buildBackupDriveTarget('กองกลางห้อง2', '2026-12-06');
  assert.deepEqual(backupTarget.folderPath, [
    DRIVE_ROOT_CATEGORIES.BACKUP,
    '2569-12_ธันวาคม',
  ]);
  assert.equal(backupTarget.fileName, 'backup_กองกลางห้อง2_2569-12-06.json');
});

test('extractDriveFileId and getDrivePublicImageUrl handle Drive URLs and IDs', () => {
  assert.equal(
    extractDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=drivesdk'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    extractDriveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz',
  );
  assert.equal(
    getDrivePublicImageUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view'),
    'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz&sz=w1600',
  );
});

test('buildSlipMigrationPlan sorts fund slips by month, round, then student number 01..36 and computes quota savings', () => {
  const students: Student[] = [
    {
      id: 's12',
      number: 12,
      prefix: 'นาย',
      firstName: 'สิบสอง',
      lastName: 'ทดสอบ',
      nickname: '',
      dutyDay: DutyDay.MON,
      useCustomFine: false,
      customFineAmount: 0,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 's02',
      number: 2,
      prefix: 'น.ส.',
      firstName: 'สอง',
      lastName: 'ทดสอบ',
      nickname: '',
      dutyDay: DutyDay.TUE,
      useCustomFine: false,
      customFineAmount: 0,
      createdAt: '',
      updatedAt: '',
    },
  ];

  const rounds: FundRound[] = [
    {
      id: 'r_dec',
      title: 'ธันวาครั้งที่1',
      amountPerStudent: 20,
      dueDate: '2026-12-10',
      category: 'ค่าห้องประจำ',
      description: '',
      status: 'open',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'r_nov',
      title: 'พฤศจิกาครั้งที่1',
      amountPerStudent: 20,
      dueDate: '2026-11-15',
      category: 'ค่าห้องประจำ',
      description: '',
      status: 'closed',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const fakeImg = `data:image/webp;base64,${'A'.repeat(8000)}`;
  const payments: FundPayment[] = [
    {
      id: 'p1',
      roundId: 'r_dec',
      studentId: 's12',
      amount: 20,
      status: 'approved',
      paymentMethod: 'promptpay',
      payerAccountType: 'self',
      payerAccountName: '',
      transferDateTime: '2026-12-02',
      slipDataUrl: fakeImg,
      driveFileId: '',
      driveFileUrl: '',
      driveFileName: '',
      rejectReason: '',
      submittedAt: '',
      reviewedAt: '',
    },
    {
      id: 'p2',
      roundId: 'r_nov',
      studentId: 's12',
      amount: 20,
      status: 'approved',
      paymentMethod: 'promptpay',
      payerAccountType: 'self',
      payerAccountName: '',
      transferDateTime: '2026-11-12',
      slipDataUrl: fakeImg,
      driveFileId: '',
      driveFileUrl: '',
      driveFileName: '',
      rejectReason: '',
      submittedAt: '',
      reviewedAt: '',
    },
    {
      id: 'p3',
      roundId: 'r_nov',
      studentId: 's02',
      amount: 20,
      status: 'approved',
      paymentMethod: 'promptpay',
      payerAccountType: 'self',
      payerAccountName: '',
      transferDateTime: '2026-11-14',
      slipDataUrl: fakeImg,
      driveFileId: '',
      driveFileUrl: '',
      driveFileName: '',
      rejectReason: '',
      submittedAt: '',
      reviewedAt: '',
    },
    {
      id: 'p_already_moved',
      roundId: 'r_dec',
      studentId: 's02',
      amount: 20,
      status: 'approved',
      paymentMethod: 'cash',
      payerAccountType: 'self',
      payerAccountName: '',
      transferDateTime: '2026-12-03',
      slipDataUrl: '',
      driveFileId: 'already_in_drive',
      driveFileUrl: 'https://drive.google.com/file/d/already_in_drive/view',
      driveFileName: '',
      rejectReason: '',
      submittedAt: '',
      reviewedAt: '',
    },
  ];

  const dutyRecords: DutyRecord[] = [
    {
      id: 'd1',
      date: '2026-12-05',
      dayOfWeek: 'fri',
      studentId: 's02',
      status: 'missed',
      swappedWithStudentId: '',
      fineAmount: 10,
      fineStatus: 'paid',
      paymentMethod: 'promptpay',
      payerAccountType: 'self',
      payerAccountName: '',
      transferDateTime: '2026-12-05',
      slipDataUrl: fakeImg,
      driveFileId: '',
      driveFileUrl: '',
      driveFileName: '',
      note: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const expenses: Expense[] = [
    {
      id: 'e1',
      title: 'ซื้อปากกาไวท์บอร์ด',
      amount: 45,
      category: 'อุปกรณ์การเรียน',
      date: '2026-12-01',
      recordedBy: 'เหรัญญิก',
      note: '',
      receiptDataUrl: fakeImg,
      driveFileId: '',
      driveFileUrl: '',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const plan = buildSlipMigrationPlan({
    students,
    fundRounds: rounds,
    payments,
    dutyRecords,
    expenses,
  });

  assert.equal(plan.fundCount, 3);
  assert.equal(plan.dutyCount, 1);
  assert.equal(plan.expenseCount, 1);
  assert.equal(plan.totalCount, 5);
  assert.deepEqual(
    plan.items.map((i) => i.recordId),
    ['p3', 'p2', 'p1', 'd1', 'e1'],
  );
  assert.ok(plan.estimatedReadUnitsSavedPerOpen >= 9);
  assert.equal(plan.previewFolders.length, 4);
});
