export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export enum DutyDay {
  MON = 'mon',
  TUE = 'tue',
  WED = 'wed',
  THU = 'thu',
  FRI = 'fri',
  NONE = 'none',
}

export enum TabId {
  FUND = 'fund',
  HISTORY = 'history',
  DUTY = 'duty',
  EXPENSES = 'expenses',
  STUDENTS = 'students',
  SETTINGS = 'settings',
}

export type ActiveDutyDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri';

export interface ClassroomSettings {
  classroomName: string;
  academicYear: string;
  defaultDutyFine: number;
  openingBalance: number;
  promptPayId: string;
  promptPayName: string;
  customQrDataUrl: string;
  driveFolderId: string;
  treasurerPinHash: string;
  seeded: boolean;
  updatedAt: string;
}

export interface Student {
  id: string;
  number: number;
  prefix: string;
  firstName: string;
  lastName: string;
  nickname: string;
  dutyDay: DutyDay;
  useCustomFine: boolean;
  customFineAmount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FundRound {
  id: string;
  title: string;
  amountPerStudent: number;
  dueDate: string; // YYYY-MM-DD
  category: string;
  description: string;
  status: 'open' | 'closed';
  createdAt: string;
  updatedAt: string;
}

export interface FundPayment {
  id: string;
  roundId: string;
  studentId: string;
  amount: number;
  status: 'pending' | 'approved' | 'rejected';
  paymentMethod: 'promptpay' | 'cash';
  payerAccountType: 'self' | 'parent';
  payerAccountName: string;
  transferDateTime: string;
  slipDataUrl: string;
  driveFileId: string;
  driveFileUrl: string;
  driveFileName: string;
  rejectReason: string;
  submittedAt: string;
  reviewedAt: string;
}

export interface DutyRecord {
  id: string;
  date: string; // YYYY-MM-DD
  dayOfWeek: ActiveDutyDay;
  studentId: string;
  status: 'done' | 'missed' | 'swapped';
  swappedWithStudentId: string;
  fineAmount: number;
  fineStatus: 'none' | 'unpaid' | 'pending' | 'paid';
  paymentMethod: 'none' | 'promptpay' | 'cash';
  payerAccountType: 'none' | 'self' | 'parent';
  payerAccountName: string;
  transferDateTime: string;
  slipDataUrl: string;
  driveFileId: string;
  driveFileUrl: string;
  driveFileName: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface Expense {
  id: string;
  title: string;
  amount: number;
  category: string;
  date: string; // YYYY-MM-DD
  recordedBy: string;
  note: string;
  receiptDataUrl: string;
  driveFileId: string;
  driveFileUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  date: string;
  sortKey: string;
  type: 'opening' | 'fund' | 'fine' | 'expense';
  typeLabel: string;
  title: string;
  subtitle: string;
  income: number;
  expense: number;
  runningBalance: number;
  roundId?: string;
  category?: string;
  proofImageUrl?: string;
  driveFileUrl?: string;
  proofLabel?: string;
}

export type LedgerFolderGroupMode = 'round' | 'month';

export interface LedgerFolder {
  id: string;
  name: string;
  subtitle: string;
  kind: 'opening' | 'fund' | 'fine' | 'expense' | 'month';
  sortKey: string;
  entries: LedgerEntry[];
  totalIncome: number;
  totalExpense: number;
  netAmount: number;
  proofCount: number;
  incomeCount: number;
  expenseCount: number;
}

export interface MonthlyChartPoint {
  monthKey: string;
  label: string;
  income: number;
  expense: number;
  net: number;
}

export interface KpiSummary {
  netBalance: number;
  totalIncome: number;
  totalExpenses: number;
  totalOutstanding: number;
  openingBalance: number;
  collectedFundIncome: number;
  collectedFineIncome: number;
  unpaidFundAmount: number;
  unpaidFineAmount: number;
}

export interface BackupBundle {
  version: number;
  exportedAt: string;
  appName: string;
  settings: ClassroomSettings;
  students: Student[];
  fundRounds: FundRound[];
  payments: FundPayment[];
  dutyRecords: DutyRecord[];
  expenses: Expense[];
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  webViewLink?: string;
  thumbnailLink?: string;
}
