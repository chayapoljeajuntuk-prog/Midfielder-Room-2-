import {
  ClassroomSettings,
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  KpiSummary,
  LedgerEntry,
  LedgerFolder,
  LedgerFolderGroupMode,
  MonthlyChartPoint,
  Student,
} from '../types/models';
import { ArchivedSnapshotSummary, LAZY_SLIP_MARKER } from './snapshotCache';

const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

const THAI_MONTHS_FULL = [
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
];

export function formatMoney(amount: number, showPlus = false): string {
  const isNeg = amount < 0;
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('th-TH', {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (isNeg) return `-฿${formatted}`;
  if (showPlus && amount > 0) return `+฿${formatted}`;
  return `฿${formatted}`;
}

export function getStudentFullName(student: Student): string {
  const nick = student.nickname ? ` (${student.nickname})` : '';
  return `${student.prefix}${student.firstName} ${student.lastName}${nick}`.trim();
}

export function getStudentShortName(student: Student): string {
  return `${student.prefix}${student.firstName} ${student.lastName}`.trim();
}

export function getEffectiveFineForStudent(student: Student, settings: ClassroomSettings): number {
  if (student.useCustomFine) {
    return Math.max(0, Number(student.customFineAmount) || 0);
  }
  return Math.max(0, Number(settings.defaultDutyFine) || 0);
}

export function computeRoundProgress(
  round: FundRound,
  students: Student[],
  payments: FundPayment[],
) {
  const roundPayments = payments.filter((p) => p.roundId === round.id);
  const paymentByStudent = new Map<string, FundPayment>();
  for (const p of roundPayments) {
    paymentByStudent.set(p.studentId, p);
  }

  let paidCount = 0;
  let pendingCount = 0;
  let unpaidCount = 0;

  for (const s of students) {
    const p = paymentByStudent.get(s.id);
    if (p?.status === 'approved') {
      paidCount += 1;
    } else if (p?.status === 'pending') {
      pendingCount += 1;
    } else {
      unpaidCount += 1;
    }
  }

  const totalStudents = students.length;
  const percentage = totalStudents > 0 ? Math.round((paidCount / totalStudents) * 100) : 0;
  const isFullyCollected = totalStudents > 0 && paidCount === totalStudents;

  return {
    paidCount,
    pendingCount,
    unpaidCount,
    totalStudents,
    percentage,
    isFullyCollected,
    paymentByStudent,
  };
}

export function isRoundCompleted(
  round: FundRound,
  students: Student[],
  payments: FundPayment[],
): boolean {
  if (round.status === 'closed') return true;
  const progress = computeRoundProgress(round, students, payments);
  return progress.isFullyCollected;
}

export function partitionFundRounds(
  rounds: FundRound[],
  students: Student[],
  payments: FundPayment[],
): { activeRounds: FundRound[]; completedRounds: FundRound[] } {
  const activeRounds: FundRound[] = [];
  const completedRounds: FundRound[] = [];

  for (const round of rounds) {
    if (isRoundCompleted(round, students, payments)) {
      completedRounds.push(round);
    } else {
      activeRounds.push(round);
    }
  }

  return { activeRounds, completedRounds };
}

export function computeKpiSummary(
  settings: ClassroomSettings,
  students: Student[],
  rounds: FundRound[],
  payments: FundPayment[],
  dutyRecords: DutyRecord[],
  expenses: Expense[],
  archivedSummary?: ArchivedSnapshotSummary | null,
): KpiSummary {
  const openingBalance = Number(settings.openingBalance) || 0;

  const activeFundIncome = payments
    .filter((p) => p.status === 'approved')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const collectedFundIncome =
    activeFundIncome + (archivedSummary ? Number(archivedSummary.archivedCollectedFundIncome) || 0 : 0);

  const collectedFineIncome = dutyRecords
    .filter((d) => d.status === 'missed' && d.fineStatus === 'paid')
    .reduce((sum, d) => sum + (Number(d.fineAmount) || 0), 0);

  const totalIncome = openingBalance + collectedFundIncome + collectedFineIncome;

  const totalExpenses = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  // Net balance CAN be negative when expenses exceed income
  const netBalance = totalIncome - totalExpenses;

  // Outstanding fund fees across all rounds for current students
  const studentIds = new Set(students.map((s) => s.id));
  let unpaidFundAmount = archivedSummary
    ? Number(archivedSummary.archivedUnpaidFundAmount) || 0
    : 0;
  for (const round of rounds) {
    if (archivedSummary && round.status === 'closed') {
      continue;
    }
    const approvedForRound = new Set(
      payments
        .filter((p) => p.roundId === round.id && p.status === 'approved')
        .map((p) => p.studentId),
    );
    for (const sid of studentIds) {
      if (!approvedForRound.has(sid)) {
        unpaidFundAmount += Number(round.amountPerStudent) || 0;
      }
    }
  }

  // Outstanding duty fines (unpaid or pending approval)
  const unpaidFineAmount = dutyRecords
    .filter((d) => d.status === 'missed' && (d.fineStatus === 'unpaid' || d.fineStatus === 'pending'))
    .reduce((sum, d) => sum + (Number(d.fineAmount) || 0), 0);

  const totalOutstanding = unpaidFundAmount + unpaidFineAmount;

  return {
    netBalance,
    totalIncome,
    totalExpenses,
    totalOutstanding,
    openingBalance,
    collectedFundIncome,
    collectedFineIncome,
    unpaidFundAmount,
    unpaidFineAmount,
  };
}

export function buildLedgerEntries(
  settings: ClassroomSettings,
  students: Student[],
  rounds: FundRound[],
  payments: FundPayment[],
  dutyRecords: DutyRecord[],
  expenses: Expense[],
): LedgerEntry[] {
  const studentMap = new Map(students.map((s) => [s.id, s]));
  const roundMap = new Map(rounds.map((r) => [r.id, r]));

  const raw: Omit<LedgerEntry, 'runningBalance'>[] = [];

  // 1. Opening balance (always first)
  if (settings.openingBalance !== 0) {
    raw.push({
      id: 'opening-balance',
      date: '0000-00-00',
      sortKey: '0000-00-00T00:00:00.000Z',
      type: 'opening',
      typeLabel: 'เงินยกยอดเริ่มต้น',
      title: `เงินยกยอดเริ่มต้น ปีการศึกษา ${settings.academicYear}`,
      subtitle: settings.classroomName,
      income: settings.openingBalance > 0 ? settings.openingBalance : 0,
      expense: settings.openingBalance < 0 ? Math.abs(settings.openingBalance) : 0,
    });
  }

  // 2. Approved fund payments
  for (const p of payments) {
    if (p.status !== 'approved') continue;
    const student = studentMap.get(p.studentId);
    const round = roundMap.get(p.roundId);
    const datePart = (p.transferDateTime || p.reviewedAt || p.submittedAt || '').slice(0, 10) || '2026-01-01';
    const sortKey = p.transferDateTime || p.reviewedAt || p.submittedAt || `${datePart}T12:00:00`;
    raw.push({
      id: `fund-${p.id}`,
      date: datePart,
      sortKey,
      type: 'fund',
      typeLabel: 'ค่ากองกลาง',
      title: round ? round.title : 'เก็บเงินกองกลาง',
      subtitle: student
        ? `เลขที่ ${student.number} ${getStudentShortName(student)} · ${p.paymentMethod === 'promptpay' ? 'พร้อมเพย์' : 'เงินสด'}`
        : p.payerAccountName || 'นักเรียน',
      income: Number(p.amount) || 0,
      expense: 0,
      roundId: p.roundId,
      category: round?.category || 'ค่ากองกลาง',
      proofImageUrl:
        p.slipDataUrl === LAZY_SLIP_MARKER ? `lazy:payment:${p.id}` : p.slipDataUrl || undefined,
      driveFileUrl: p.driveFileUrl || undefined,
      proofLabel: p.driveFileName || 'สลิปค่ากองกลาง',
    });
  }

  // 3. Paid duty fines
  for (const d of dutyRecords) {
    if (d.status !== 'missed' || d.fineStatus !== 'paid' || d.fineAmount <= 0) continue;
    const student = studentMap.get(d.studentId);
    const datePart = (d.transferDateTime || d.updatedAt || d.date || '').slice(0, 10) || d.date;
    const sortKey = d.transferDateTime || d.updatedAt || `${d.date}T16:00:00`;
    raw.push({
      id: `fine-${d.id}`,
      date: datePart,
      sortKey,
      type: 'fine',
      typeLabel: 'ค่าปรับเวร',
      title: `ค่าปรับขาดเวร (${d.date})`,
      subtitle: student
        ? `เลขที่ ${student.number} ${getStudentShortName(student)}`
        : 'นักเรียน',
      income: Number(d.fineAmount) || 0,
      expense: 0,
      category: 'ค่าปรับเวร',
      proofImageUrl:
        d.slipDataUrl === LAZY_SLIP_MARKER ? `lazy:duty:${d.id}` : d.slipDataUrl || undefined,
      driveFileUrl: d.driveFileUrl || undefined,
      proofLabel: d.driveFileName || 'สลิปค่าปรับเวร',
    });
  }

  // 4. Expenses
  for (const e of expenses) {
    raw.push({
      id: `expense-${e.id}`,
      date: e.date,
      sortKey: `${e.date}T${(e.createdAt || '').slice(11, 19) || '18:00:00'}`,
      type: 'expense',
      typeLabel: 'รายจ่ายห้อง',
      title: e.title,
      subtitle: `${e.category} · บันทึกโดย ${e.recordedBy}`,
      income: 0,
      expense: Number(e.amount) || 0,
      category: e.category || 'รายจ่ายห้อง',
      proofImageUrl:
        e.receiptDataUrl === LAZY_SLIP_MARKER ? `lazy:expense:${e.id}` : e.receiptDataUrl || undefined,
      driveFileUrl: e.driveFileUrl || undefined,
      proofLabel: `ใบเสร็จ: ${e.title}`,
    });
  }

  raw.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  let running = 0;
  return raw.map((item) => {
    running += item.income - item.expense;
    return {
      ...item,
      runningBalance: running,
    };
  });
}

export function buildMonthlyChartData(entries: LedgerEntry[]): MonthlyChartPoint[] {
  const buckets = new Map<string, { income: number; expense: number }>();

  for (const entry of entries) {
    if (entry.type === 'opening' || !/^\d{4}-\d{2}/.test(entry.date)) continue;
    const monthKey = entry.date.slice(0, 7); // YYYY-MM
    const current = buckets.get(monthKey) || { income: 0, expense: 0 };
    current.income += entry.income;
    current.expense += entry.expense;
    buckets.set(monthKey, current);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([monthKey, val]) => {
      const [yStr, mStr] = monthKey.split('-');
      const mIdx = Math.max(0, Math.min(11, parseInt(mStr, 10) - 1));
      const beYearShort = String((parseInt(yStr, 10) + 543) % 100).padStart(2, '0');
      return {
        monthKey,
        label: `${THAI_MONTHS_SHORT[mIdx]} ${beYearShort}`,
        income: val.income,
        expense: val.expense,
        net: val.income - val.expense,
      };
    });
}

function formatThaiFullMonthYear(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const mIdx = Math.max(0, Math.min(11, parseInt(mStr, 10) - 1));
  const beYear = parseInt(yStr, 10) + 543;
  if (Number.isNaN(beYear)) return monthKey;
  return `${THAI_MONTHS_FULL[mIdx]} ${beYear}`;
}

function matchesLedgerQuery(entry: LedgerEntry, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const haystacks = [
    entry.title,
    entry.subtitle,
    entry.typeLabel,
    entry.category || '',
    entry.date,
    entry.proofLabel || '',
  ];
  // Also allow searching by DD/MM/BBBB Buddhist date format
  if (/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) {
    const [y, m, d] = entry.date.split('-');
    const beYear = parseInt(y, 10) + 543;
    haystacks.push(`${d}/${m}/${beYear}`);
    const mIdx = parseInt(m, 10) - 1;
    if (mIdx >= 0 && mIdx < 12) {
      haystacks.push(`${THAI_MONTHS_FULL[mIdx]} ${beYear}`);
      haystacks.push(`${THAI_MONTHS_SHORT[mIdx]} ${String(beYear).slice(-2)}`);
    }
  }
  return haystacks.some((h) => h.toLowerCase().includes(normalizedQuery));
}

export function groupLedgerIntoFolders(
  entries: LedgerEntry[],
  mode: LedgerFolderGroupMode,
  searchQuery = '',
): LedgerFolder[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matched = normalizedQuery
    ? entries.filter((e) => matchesLedgerQuery(e, normalizedQuery))
    : entries;

  const folderMap = new Map<string, LedgerFolder>();

  for (const entry of matched) {
    let id: string;
    let name: string;
    let subtitle: string;
    let kind: LedgerFolder['kind'];
    let folderSortKey: string;

    if (mode === 'month') {
      if (entry.type === 'opening' || !/^\d{4}-\d{2}/.test(entry.date)) {
        id = 'folder-opening';
        name = 'เงินยกยอดเริ่มต้น';
        subtitle = 'ยอดเงินตั้งต้นประจำปีการศึกษา';
        kind = 'opening';
        folderSortKey = '0000-00';
      } else {
        const monthKey = entry.date.slice(0, 7);
        id = `folder-month-${monthKey}`;
        name = formatThaiFullMonthYear(monthKey);
        subtitle = 'สรุปรายการประจำเดือน';
        kind = 'month';
        folderSortKey = monthKey;
      }
    } else {
      // 'round' mode: organize by Fund Round, Duty Fines, Room Expenses, Opening Balance
      if (entry.type === 'fund') {
        const roundKey = entry.roundId || entry.title;
        id = `folder-fund-${roundKey}`;
        name = entry.title;
        subtitle = entry.category ? `รอบเก็บเงิน · ${entry.category}` : 'รอบเก็บเงินกองกลาง';
        kind = 'fund';
        folderSortKey = entry.sortKey;
      } else if (entry.type === 'fine') {
        id = 'folder-fine';
        name = 'ค่าปรับขาดเวร';
        subtitle = 'ประวัติการชำระค่าปรับเวรทำความสะอาด';
        kind = 'fine';
        folderSortKey = entry.sortKey;
      } else if (entry.type === 'expense') {
        id = 'folder-expense';
        name = 'รายจ่ายห้องเรียน';
        subtitle = 'รายการเบิกจ่ายและใบเสร็จค่าใช้จ่าย';
        kind = 'expense';
        folderSortKey = entry.sortKey;
      } else {
        id = 'folder-opening';
        name = 'เงินยกยอดเริ่มต้น';
        subtitle = 'ยอดเงินตั้งต้นประจำปีการศึกษา';
        kind = 'opening';
        folderSortKey = '0000-00-00';
      }
    }

    const existing = folderMap.get(id);
    const hasProof = Boolean(entry.proofImageUrl || entry.driveFileUrl);
    if (!existing) {
      folderMap.set(id, {
        id,
        name,
        subtitle,
        kind,
        sortKey: folderSortKey,
        entries: [entry],
        totalIncome: entry.income,
        totalExpense: entry.expense,
        netAmount: entry.income - entry.expense,
        proofCount: hasProof ? 1 : 0,
        incomeCount: entry.income > 0 ? 1 : 0,
        expenseCount: entry.expense > 0 ? 1 : 0,
      });
    } else {
      existing.entries.push(entry);
      existing.totalIncome += entry.income;
      existing.totalExpense += entry.expense;
      existing.netAmount += entry.income - entry.expense;
      if (hasProof) existing.proofCount += 1;
      if (entry.income > 0) existing.incomeCount += 1;
      if (entry.expense > 0) existing.expenseCount += 1;
      if (folderSortKey > existing.sortKey) {
        existing.sortKey = folderSortKey;
      }
    }
  }

  const folders = Array.from(folderMap.values());

  // Inside each folder, display newest transactions first while preserving chronological runningBalance
  for (const folder of folders) {
    folder.entries.reverse();
    if (folder.kind === 'month') {
      const parts: string[] = [];
      if (folder.incomeCount > 0) parts.push(`รายรับ ${folder.incomeCount} รายการ`);
      if (folder.expenseCount > 0) parts.push(`รายจ่าย ${folder.expenseCount} รายการ`);
      folder.subtitle = parts.join(' · ') || 'รายการประจำเดือน';
    }
  }

  if (mode === 'month') {
    folders.sort((a, b) => {
      if (a.kind === 'opening') return 1;
      if (b.kind === 'opening') return -1;
      return b.sortKey.localeCompare(a.sortKey);
    });
  } else {
    const kindRank: Record<LedgerFolder['kind'], number> = {
      fund: 0,
      fine: 1,
      expense: 2,
      month: 3,
      opening: 4,
    };
    folders.sort((a, b) => {
      if (kindRank[a.kind] !== kindRank[b.kind]) {
        return kindRank[a.kind] - kindRank[b.kind];
      }
      return b.sortKey.localeCompare(a.sortKey);
    });
  }

  return folders;
}

export interface StudentDutyMonthSummary {
  monthKey: string;
  label: string;
  doneCount: number;
  missedCount: number;
  swappedCount: number;
  fineAmount: number;
}

export interface StudentDutyStats {
  totalRecords: number;
  doneCount: number;
  missedCount: number;
  swappedCount: number;
  missedInMonthCount: number;
  totalFineAmount: number;
  paidFineAmount: number;
  unpaidFineAmount: number;
  pendingFineAmount: number;
  effectiveFineAmount: number;
  lastMissedDate: string | null;
  lastFineAmount: number | null;
  records: DutyRecord[];
  monthlyBreakdown: StudentDutyMonthSummary[];
}

export function computeStudentDutyStats(
  student: Student,
  dutyRecords: DutyRecord[],
  settings: ClassroomSettings,
  referenceMonth?: string,
): StudentDutyStats {
  const records = dutyRecords
    .filter((r) => r.studentId === student.id)
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  let doneCount = 0;
  let missedCount = 0;
  let swappedCount = 0;
  let missedInMonthCount = 0;
  let totalFineAmount = 0;
  let paidFineAmount = 0;
  let unpaidFineAmount = 0;
  let pendingFineAmount = 0;
  let lastMissedDate: string | null = null;
  let lastFineAmount: number | null = null;

  const monthMap = new Map<string, StudentDutyMonthSummary>();

  for (const r of records) {
    const fine = Math.max(0, Number(r.fineAmount) || 0);
    const monthKey = /^\d{4}-\d{2}/.test(r.date) ? r.date.slice(0, 7) : 'unknown';

    let monthBucket = monthMap.get(monthKey);
    if (!monthBucket) {
      monthBucket = {
        monthKey,
        label: monthKey === 'unknown' ? 'ไม่ระบุเดือน' : formatThaiFullMonthYear(monthKey),
        doneCount: 0,
        missedCount: 0,
        swappedCount: 0,
        fineAmount: 0,
      };
      monthMap.set(monthKey, monthBucket);
    }

    if (r.status === 'done') {
      doneCount += 1;
      monthBucket.doneCount += 1;
    } else if (r.status === 'swapped') {
      swappedCount += 1;
      monthBucket.swappedCount += 1;
    } else if (r.status === 'missed') {
      missedCount += 1;
      monthBucket.missedCount += 1;
      totalFineAmount += fine;
      monthBucket.fineAmount += fine;

      if (referenceMonth && monthKey === referenceMonth) {
        missedInMonthCount += 1;
      }

      if (lastMissedDate === null) {
        lastMissedDate = r.date;
        lastFineAmount = fine;
      }

      if (r.fineStatus === 'paid') {
        paidFineAmount += fine;
      } else if (r.fineStatus === 'pending') {
        pendingFineAmount += fine;
      } else if (r.fineStatus === 'unpaid') {
        unpaidFineAmount += fine;
      }
    }
  }

  const monthlyBreakdown = Array.from(monthMap.values()).sort((a, b) =>
    b.monthKey.localeCompare(a.monthKey),
  );

  return {
    totalRecords: records.length,
    doneCount,
    missedCount,
    swappedCount,
    missedInMonthCount,
    totalFineAmount,
    paidFineAmount,
    unpaidFineAmount,
    pendingFineAmount,
    effectiveFineAmount: getEffectiveFineForStudent(student, settings),
    lastMissedDate,
    lastFineAmount,
    records,
    monthlyBreakdown,
  };
}

