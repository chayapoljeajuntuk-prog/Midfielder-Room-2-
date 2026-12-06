import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAndNormalizeBackupJson } from './backup';
import { hashPin } from './formatting';
import { DutyDay } from '../types/models';

test('parses legacy web app JSON backup and normalizes every collection accurately', async () => {
  const legacyPayload = {
    exportedAt: '2026-11-28T10:00:00.000Z',
    config: {
      roomName: 'ม.5/2 ห้องเดิม',
      academicYear: '2569',
      treasurerPin: '5678',
      promptPayId: '0891112222',
      promptPayName: 'เหรัญญิก ห้อง 2',
      qrImageUrl: 'data:image/jpeg;base64,qrdata',
      driveFolderId: 'folder_legacy_123',
      dutyFineAmount: 25,
      initialFund: 2500,
    },
    students: [
      {
        id: 'stu.01',
        studentNo: 1,
        prefix: 'ด.ช.',
        name: 'สมชาย ใจดี',
        nickname: 'ชาย',
        dutyDay: 'วันจันทร์',
        customFineAmount: null,
        isActive: true,
      },
      {
        id: 'stu 02',
        studentNo: 2,
        prefix: '',
        name: 'ด.ญ.มานี รักเรียน',
        nickname: 'นี',
        dutyDay: 'Tue',
        customFineAmount: 40,
        isActive: true,
      },
      {
        id: 'stu_03',
        studentNo: 3,
        prefix: 'นาย',
        name: 'นาย กิตติ',
        nickname: 'กิต',
        dutyDay: '',
        customFineAmount: 0,
        isActive: false,
      },
    ],
    campaigns: [
      {
        id: 'camp.dec',
        title: 'ค่าห้องเดือน ธ.ค.',
        amountPerStudent: 100,
        dueDate: '15/12/2569',
        description: 'เก็บค่าห้องประจำเดือน',
        category: 'ค่าห้องประจำเดือน',
        status: 'active',
        createdAt: { seconds: 1764547200, nanoseconds: 0 },
      },
      {
        id: 'camp_nov',
        title: 'ค่าชีทเรียน พ.ย.',
        amountPerStudent: 60,
        dueDate: '2026-11-20',
        description: '',
        category: 'ค่าเอกสาร',
        status: 'completed',
        createdAt: '2026-11-01T08:00:00.000Z',
      },
    ],
    payments: [
      {
        id: 'pay.1',
        campaignId: 'camp.dec',
        studentId: 'stu.01',
        studentNo: 1,
        studentName: 'สมชาย ใจดี',
        amount: 100,
        status: 'paid',
        type: 'parent',
        paidAt: '2026-12-02T10:15:00.000Z',
        method: 'promptpay',
        note: 'โอนแล้ว',
        driveFileId: 'drv_1',
        driveFileName: '01_สมชาย.jpg',
        driveWebViewLink: 'https://drive.google.com/file/d/drv_1/view',
      },
      {
        id: 'pay.2',
        campaignId: 'camp.dec',
        studentId: '', // Missing studentId -> should resolve via studentNo=2
        studentNo: 2,
        studentName: 'มานี รักเรียน',
        amount: 100,
        status: 'pending',
        type: 'self',
        paidAt: '2026-12-03T09:00:00.000Z',
        method: 'เงินสด',
        note: '',
        driveFileId: '',
        driveFileName: '',
        driveWebViewLink: '',
      },
      {
        id: 'pay.unpaid',
        campaignId: 'camp.dec',
        studentId: 'stu_03',
        studentNo: 3,
        studentName: 'กิตติ',
        amount: 100,
        status: 'unpaid',
        type: 'self',
        paidAt: '',
        method: '',
        note: '',
        driveFileId: '',
        driveFileName: '',
        driveWebViewLink: '',
      },
    ],
    expenses: [
      {
        id: 'exp.1',
        title: 'ซื้อไม้กวาดห้อง',
        amount: 320,
        category: 'อุปกรณ์ทำความสะอาด',
        date: '05/12/2569',
        recordedBy: 'เหรัญญิก',
        receiptUrl: 'data:image/jpeg;base64,receipt123',
        note: 'ร้านสหกรณ์',
        createdAt: '2026-12-05T11:00:00.000Z',
      },
      {
        id: 'exp.2',
        title: 'ถ่ายเอกสารชีท',
        amount: 180,
        category: 'เอกสาร',
        date: '2026-12-04',
        recordedBy: 'หัวหน้าห้อง',
        receiptUrl: 'https://drive.google.com/file/d/exp_drv/view',
        note: '',
        createdAt: '2026-12-04T11:00:00.000Z',
      },
    ],
    dutyLogs: [
      {
        id: 'duty.1',
        date: '2026-12-03',
        studentId: 'stu 02',
        studentNo: 2,
        studentName: 'มานี รักเรียน',
        dayOfWeek: 'พฤหัสบดี',
        status: 'absent',
        fineAmount: 40,
        finePaid: true,
        fineStatus: '',
        fineMethod: 'cash',
        finePaidAt: '2026-12-03T16:30:00.000Z',
        note: 'ลืมอยู่เวร',
      },
      {
        id: 'duty.2',
        date: '2026-12-04',
        studentId: 'stu.01',
        studentNo: 1,
        studentName: 'สมชาย ใจดี',
        dayOfWeek: '',
        status: 'missed',
        fineAmount: 25,
        finePaid: false,
        fineStatus: 'unpaid',
        fineMethod: '',
        finePaidAt: '',
        note: '',
      },
    ],
  };

  const result = await parseAndNormalizeBackupJson(legacyPayload);
  assert.equal(result.sourceFormat, 'legacy');
  const { bundle } = result;

  // Settings check + PIN hashing
  assert.equal(bundle.settings.classroomName, 'ม.5/2 ห้องเดิม');
  assert.equal(bundle.settings.academicYear, '2569');
  assert.equal(bundle.settings.defaultDutyFine, 25);
  assert.equal(bundle.settings.openingBalance, 2500);
  assert.equal(bundle.settings.promptPayId, '0891112222');
  assert.equal(bundle.settings.customQrDataUrl, 'data:image/jpeg;base64,qrdata');
  assert.equal(bundle.settings.driveFolderId, 'folder_legacy_123');
  assert.equal(bundle.settings.treasurerPinHash, await hashPin('5678'));

  // Students check (safe IDs, split names, dutyDay, custom fine)
  assert.equal(bundle.students.length, 3);
  assert.match(bundle.students[0].id, /^[a-zA-Z0-9_-]+$/);
  assert.equal(bundle.students[0].number, 1);
  assert.equal(bundle.students[0].prefix, 'ด.ช.');
  assert.equal(bundle.students[0].firstName, 'สมชาย');
  assert.equal(bundle.students[0].lastName, 'ใจดี');
  assert.equal(bundle.students[0].dutyDay, DutyDay.MON);
  assert.equal(bundle.students[0].useCustomFine, false);

  assert.equal(bundle.students[1].prefix, 'ด.ญ.');
  assert.equal(bundle.students[1].firstName, 'มานี');
  assert.equal(bundle.students[1].lastName, 'รักเรียน');
  assert.equal(bundle.students[1].dutyDay, DutyDay.TUE);
  assert.equal(bundle.students[1].useCustomFine, true);
  assert.equal(bundle.students[1].customFineAmount, 40);

  assert.equal(bundle.students[2].prefix, 'นาย');
  assert.equal(bundle.students[2].firstName, 'กิตติ');
  assert.equal(bundle.students[2].lastName, '-');
  assert.equal(bundle.students[2].dutyDay, DutyDay.NONE);

  // Campaigns -> FundRounds
  assert.equal(bundle.fundRounds.length, 2);
  assert.equal(bundle.fundRounds[0].dueDate, '2026-12-15');
  assert.equal(bundle.fundRounds[0].status, 'open');
  assert.equal(bundle.fundRounds[1].status, 'closed');

  // Payments (remapped IDs, unpaid skipped, studentNo fallback resolved)
  assert.equal(bundle.payments.length, 2);
  assert.equal(bundle.payments[0].roundId, bundle.fundRounds[0].id);
  assert.equal(bundle.payments[0].studentId, bundle.students[0].id);
  assert.equal(bundle.payments[0].status, 'approved');
  assert.equal(bundle.payments[0].payerAccountType, 'parent');
  assert.equal(bundle.payments[0].driveFileUrl, 'https://drive.google.com/file/d/drv_1/view');

  assert.equal(bundle.payments[1].studentId, bundle.students[1].id);
  assert.equal(bundle.payments[1].status, 'pending');
  assert.equal(bundle.payments[1].paymentMethod, 'cash');

  // Expenses (Buddhist date + Drive receiptUrl vs base64 receiptUrl)
  assert.equal(bundle.expenses.length, 2);
  assert.equal(bundle.expenses[0].date, '2026-12-05');
  assert.equal(bundle.expenses[0].receiptDataUrl, 'data:image/jpeg;base64,receipt123');
  assert.equal(bundle.expenses[1].driveFileUrl, 'https://drive.google.com/file/d/exp_drv/view');
  assert.equal(bundle.expenses[1].receiptDataUrl, '');

  // DutyLogs -> DutyRecords
  assert.equal(bundle.dutyRecords.length, 2);
  assert.equal(bundle.dutyRecords[0].studentId, bundle.students[1].id);
  assert.equal(bundle.dutyRecords[0].dayOfWeek, 'thu');
  assert.equal(bundle.dutyRecords[0].status, 'missed');
  assert.equal(bundle.dutyRecords[0].fineStatus, 'paid');
  assert.equal(bundle.dutyRecords[0].paymentMethod, 'cash');

  assert.equal(bundle.dutyRecords[1].studentId, bundle.students[0].id);
  assert.equal(bundle.dutyRecords[1].dayOfWeek, 'fri'); // 2026-12-04 is Friday
  assert.equal(bundle.dutyRecords[1].fineStatus, 'unpaid');
});

test('parses current app JSON backup seamlessly and preserves existing structure', async () => {
  const currentPayload = {
    version: 1,
    exportedAt: '2026-12-05T12:00:00.000Z',
    appName: 'กองกลองห้อง2',
    settings: {
      classroomName: 'กองกลองห้อง2',
      academicYear: '2569',
      defaultDutyFine: 20,
      openingBalance: 1200,
      promptPayId: '0812345678',
      promptPayName: 'เหรัญญิก กองกลองห้อง2',
      customQrDataUrl: '',
      driveFolderId: '',
      treasurerPinHash: await hashPin('1234'),
      seeded: true,
      updatedAt: '2026-12-05T12:00:00.000Z',
    },
    students: [
      {
        id: 'stu_01',
        number: 1,
        prefix: 'ด.ช.',
        firstName: 'กิตติภพ',
        lastName: 'แสงทอง',
        nickname: 'ต้น',
        dutyDay: 'mon',
        useCustomFine: false,
        customFineAmount: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    fundRounds: [
      {
        id: 'round_1',
        title: 'ค่าห้อง ธ.ค.',
        amountPerStudent: 100,
        dueDate: '2026-12-15',
        category: 'ค่าห้องประจำเดือน',
        description: '',
        status: 'open',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    payments: [],
    dutyRecords: [],
    expenses: [],
  };

  const result = await parseAndNormalizeBackupJson(currentPayload);
  assert.equal(result.sourceFormat, 'current');
  assert.equal(result.bundle.students.length, 1);
  assert.equal(result.bundle.students[0].id, 'stu_01');
  assert.equal(result.bundle.fundRounds[0].id, 'round_1');
});

test('rejects completely unrelated JSON payloads with a clear error', async () => {
  await assert.rejects(() => parseAndNormalizeBackupJson({ foo: 'bar' }), /ไม่พบโครงสร้างข้อมูลสำรอง/);
  await assert.rejects(() => parseAndNormalizeBackupJson([1, 2, 3]), /ไม่ใช่รูปแบบข้อมูลสำรอง/);
});

test('preserves live PromptPay ID, name, and custom QR when backup leaves them empty', async () => {
  const legacyBlankPromptPay = {
    config: {
      roomName: 'กองกลองห้อง2',
      academicYear: '2569 (เทอม 2)',
      treasurerPin: '2026',
      promptPayId: '',
      promptPayName: 'เหรัญญิก กองกลองห้อง2',
      driveFolderId: 'folder_xyz',
      dutyFineAmount: 20,
      initialFund: 0,
    },
    students: [],
    campaigns: [],
    payments: [],
    expenses: [],
    dutyLogs: [],
  };

  const result = await parseAndNormalizeBackupJson(legacyBlankPromptPay, {
    promptPayId: '1618032449',
    promptPayName: 'นาง สุภาพร ชฎาชัย',
    customQrDataUrl: 'data:image/webp;base64,liveqr123',
  });

  assert.equal(result.bundle.settings.promptPayId, '1618032449');
  assert.equal(result.bundle.settings.promptPayName, 'นาง สุภาพร ชฎาชัย');
  assert.equal(result.bundle.settings.customQrDataUrl, 'data:image/webp;base64,liveqr123');
  assert.equal(result.bundle.settings.driveFolderId, 'folder_xyz');
});

test('deduplicates legacy duty_fine mirror payments so fines are not double-counted and merges slipUrl/method onto dutyRecords', async () => {
  const legacyWithMirrorFines = {
    config: { roomName: 'กองกลางห้อง2', academicYear: '2569', initialFund: 0 },
    students: [
      { id: 'stu_01', studentNo: 1, prefix: 'นาย', name: 'สมชาย ใจดี', dutyDay: 'mon' },
    ],
    campaigns: [
      { id: 'camp_1', title: 'ค่าห้อง พ.ย.', amountPerStudent: 20, dueDate: '2026-11-11', status: 'closed' },
    ],
    payments: [
      {
        id: 'pay_fund_1',
        campaignId: 'camp_1',
        studentId: 'stu_01',
        studentNo: 1,
        amount: 20,
        status: 'paid',
        method: 'promptpay',
        paidAt: '2026-11-11T08:00:00.000Z',
      },
      {
        id: 'fine_2026-11-12_stu_01',
        campaignId: 'duty_fine',
        studentId: 'stu_01',
        studentNo: 1,
        amount: 10,
        status: 'paid',
        method: 'promptpay',
        slipUrl: 'data:image/jpeg;base64,fineslip999',
        paidAt: '2026-11-12T08:00:00.000Z',
      },
    ],
    dutyLogs: [
      {
        id: '2026-11-12_stu_01',
        date: '2026-11-12',
        studentId: 'stu_01',
        studentNo: 1,
        status: 'absent',
        fineAmount: 10,
        finePaid: true,
        fineStatus: 'paid',
        finePaidAt: '2026-11-12T08:00:00.000Z',
      },
    ],
    expenses: [],
  };

  const { bundle } = await parseAndNormalizeBackupJson(legacyWithMirrorFines);
  assert.equal(bundle.payments.length, 1);
  assert.equal(bundle.payments[0].roundId, 'camp_1');
  assert.equal(bundle.dutyRecords.length, 1);
  assert.equal(bundle.dutyRecords[0].fineAmount, 10);
  assert.equal(bundle.dutyRecords[0].paymentMethod, 'promptpay');
  assert.equal(bundle.dutyRecords[0].slipDataUrl, 'data:image/jpeg;base64,fineslip999');
});


