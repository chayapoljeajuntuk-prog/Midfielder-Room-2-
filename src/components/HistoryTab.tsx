import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Eye,
  FileSpreadsheet,
  Folder,
  FolderCheck,
  FolderOpen,
  List,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import {
  FundPayment,
  FundRound,
  LedgerEntry,
  LedgerFolder,
  MonthlyChartPoint,
  Student,
} from '../types/models';
import {
  computeRoundProgress,
  formatMoney,
  groupLedgerIntoFolders,
  isRoundCompleted,
} from '../utils/finance';
import { formatThaiBuddhistDate } from '../utils/formatting';
import { updateFundRoundStatus } from '../services/firestoreService';

interface HistoryTabProps {
  ledgerEntries: LedgerEntry[];
  monthlyChart: MonthlyChartPoint[];
  students?: Student[];
  rounds?: FundRound[];
  payments?: FundPayment[];
  isTreasurer?: boolean;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
  onViewProof: (title: string, imageUrl?: string, driveUrl?: string, subtitle?: string) => void;
}

type HistoryViewMode = 'round' | 'month' | 'table';
type LedgerTypeFilter = 'all' | 'opening' | 'fund' | 'fine' | 'expense';

interface EnrichedLedgerFolder extends LedgerFolder {
  round?: FundRound;
  isCompletedRound?: boolean;
  roundProgressLabel?: string;
}

function getFolderTheme(kind: LedgerFolder['kind'], isCompletedRound?: boolean) {
  if (kind === 'fund' && isCompletedRound) {
    return {
      iconBg: 'bg-gradient-to-br from-emerald-400 to-sky-500 text-white shadow-emerald-500/20',
      cardHover:
        'hover:border-emerald-300/90 hover:shadow-[0_12px_28px_-14px_rgba(16,185,129,0.28)]',
      surface: 'bg-white/92 border-emerald-100/90',
      tabAccent: 'bg-gradient-to-r from-emerald-100 to-sky-100 border-emerald-200/70',
    };
  }
  switch (kind) {
    case 'fund':
      return {
        iconBg: 'bg-gradient-to-br from-sky-400 to-sky-600 text-white shadow-sky-500/20',
        cardHover:
          'hover:border-sky-300/90 hover:shadow-[0_12px_28px_-14px_rgba(14,165,233,0.3)]',
        surface: 'bg-white/90 border-sky-100/90',
        tabAccent: 'bg-sky-100/90 border-sky-200/70',
      };
    case 'fine':
      return {
        iconBg: 'bg-gradient-to-br from-rose-400 to-pink-500 text-white shadow-rose-500/20',
        cardHover:
          'hover:border-rose-300/90 hover:shadow-[0_12px_28px_-14px_rgba(244,63,94,0.26)]',
        surface: 'bg-white/90 border-rose-100/90',
        tabAccent: 'bg-rose-100/90 border-rose-200/70',
      };
    case 'expense':
      return {
        iconBg: 'bg-gradient-to-br from-pink-400 to-pink-600 text-white shadow-pink-500/20',
        cardHover:
          'hover:border-pink-300/90 hover:shadow-[0_12px_28px_-14px_rgba(236,72,153,0.28)]',
        surface: 'bg-white/90 border-pink-100/90',
        tabAccent: 'bg-pink-100/90 border-pink-200/70',
      };
    case 'month':
      return {
        iconBg: 'bg-gradient-to-br from-sky-500 to-pink-500 text-white shadow-sky-500/20',
        cardHover:
          'hover:border-pink-200/90 hover:shadow-[0_12px_28px_-14px_rgba(14,165,233,0.28)]',
        surface: 'bg-white/90 border-sky-100/90',
        tabAccent: 'bg-gradient-to-r from-sky-100 to-pink-100 border-sky-200/60',
      };
    case 'opening':
    default:
      return {
        iconBg: 'bg-gradient-to-br from-cyan-500 to-sky-600 text-white shadow-cyan-500/20',
        cardHover:
          'hover:border-cyan-300/90 hover:shadow-[0_12px_28px_-14px_rgba(6,182,212,0.26)]',
        surface: 'bg-white/90 border-cyan-100/90',
        tabAccent: 'bg-cyan-100/80 border-cyan-200/70',
      };
  }
}

export function HistoryTab({
  ledgerEntries,
  monthlyChart,
  students = [],
  rounds = [],
  payments = [],
  isTreasurer = false,
  onNotify,
  onViewProof,
}: HistoryTabProps) {
  const [viewMode, setViewMode] = useState<HistoryViewMode>('round');
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<LedgerTypeFilter>('all');
  const [reopeningId, setReopeningId] = useState<string | null>(null);

  const roundById = useMemo(() => new Map(rounds.map((r) => [r.id, r])), [rounds]);

  const folders = useMemo<EnrichedLedgerFolder[]>(() => {
    if (viewMode === 'table') return [];
    const baseFolders = groupLedgerIntoFolders(ledgerEntries, viewMode, searchQuery);
    if (viewMode === 'month') {
      return baseFolders;
    }

    const enriched: EnrichedLedgerFolder[] = baseFolders.map((folder) => {
      if (folder.kind !== 'fund') return folder;
      const roundId = folder.entries[0]?.roundId || folder.id.replace(/^folder-fund-/, '');
      const matchedRound = roundById.get(roundId);
      if (!matchedRound) return folder;

      const progress = computeRoundProgress(matchedRound, students, payments);
      const completed = isRoundCompleted(matchedRound, students, payments);
      const roundProgressLabel = progress.isFullyCollected
        ? `เก็บครบแล้ว ${progress.paidCount}/${progress.totalStudents} คน (100%)`
        : completed
        ? `ปิดรอบแล้ว ${progress.paidCount}/${progress.totalStudents} คน (${progress.percentage}%)`
        : `กำลังเก็บเงิน ${progress.paidCount}/${progress.totalStudents} คน (${progress.percentage}%)`;

      return {
        ...folder,
        round: matchedRound,
        isCompletedRound: completed,
        roundProgressLabel,
      };
    });

    // Ensure completed rounds with 0 approved payments (e.g. manually closed) still appear as folders in History
    const existingIds = new Set(enriched.map((f) => f.id));
    const q = searchQuery.trim().toLowerCase();
    for (const r of rounds) {
      const folderId = `folder-fund-${r.id}`;
      if (existingIds.has(folderId)) continue;
      if (!isRoundCompleted(r, students, payments)) continue;
      if (
        q &&
        !r.title.toLowerCase().includes(q) &&
        !r.category.toLowerCase().includes(q)
      ) {
        continue;
      }
      const progress = computeRoundProgress(r, students, payments);
      enriched.push({
        id: folderId,
        name: r.title,
        subtitle: `รอบเก็บเงิน · ${r.category}`,
        kind: 'fund',
        sortKey: r.updatedAt || r.createdAt || r.dueDate,
        entries: [],
        totalIncome: 0,
        totalExpense: 0,
        netAmount: 0,
        proofCount: 0,
        incomeCount: 0,
        expenseCount: 0,
        round: r,
        isCompletedRound: true,
        roundProgressLabel: progress.isFullyCollected
          ? `เก็บครบแล้ว ${progress.paidCount}/${progress.totalStudents} คน (100%)`
          : `ปิดรอบแล้ว ${progress.paidCount}/${progress.totalStudents} คน (${progress.percentage}%)`,
      });
    }

    // Place completed fund round folders first, then active fund rounds, then fines, expenses, opening
    const rankFolder = (f: EnrichedLedgerFolder) => {
      if (f.kind === 'fund' && f.isCompletedRound) return 0;
      if (f.kind === 'fund') return 1;
      if (f.kind === 'fine') return 2;
      if (f.kind === 'expense') return 3;
      return 4;
    };
    enriched.sort((a, b) => {
      const ra = rankFolder(a);
      const rb = rankFolder(b);
      if (ra !== rb) return ra - rb;
      return b.sortKey.localeCompare(a.sortKey);
    });

    return enriched;
  }, [ledgerEntries, viewMode, searchQuery, roundById, rounds, students, payments]);

  const activeFolder = useMemo(() => {
    if (!openFolderId) return null;
    return folders.find((f) => f.id === openFolderId) || null;
  }, [folders, openFolderId]);

  const unfilteredActiveFolderName = useMemo(() => {
    if (!openFolderId || viewMode === 'table') return null;
    const allFolders = groupLedgerIntoFolders(ledgerEntries, viewMode, '');
    const fromLedger = allFolders.find((f) => f.id === openFolderId)?.name;
    if (fromLedger) return fromLedger;
    const roundId = openFolderId.replace(/^folder-fund-/, '');
    return roundById.get(roundId)?.title || null;
  }, [ledgerEntries, viewMode, openFolderId, roundById]);

  const flatEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = ledgerEntries.filter((e) => {
      if (typeFilter !== 'all' && e.type !== typeFilter) return false;
      if (!q) return true;
      const thaiDate = formatThaiBuddhistDate(e.date).toLowerCase();
      return (
        e.title.toLowerCase().includes(q) ||
        e.subtitle.toLowerCase().includes(q) ||
        e.typeLabel.toLowerCase().includes(q) ||
        thaiDate.includes(q) ||
        e.date.includes(q)
      );
    });
    return [...base].reverse();
  }, [ledgerEntries, typeFilter, searchQuery]);

  const totalMatchedItems = useMemo(
    () => folders.reduce((sum, f) => sum + f.entries.length, 0),
    [folders],
  );

  const handleChangeViewMode = (mode: HistoryViewMode) => {
    setViewMode(mode);
    setOpenFolderId(null);
  };

  const handleReopenRound = async (round: FundRound) => {
    setReopeningId(round.id);
    try {
      await updateFundRoundStatus(round.id, 'open');
      onNotify?.('success', `เปิดรอบ "${round.title}" กลับไปหน้าเก็บเงินเรียบร้อยแล้ว`);
    } catch {
      onNotify?.('error', 'ไม่สามารถเปิดรอบเก็บเงินได้');
    } finally {
      setReopeningId(null);
    }
  };

  const renderLedgerTable = (rows: LedgerEntry[]) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse min-w-[680px]">
        <thead>
          <tr className="bg-gradient-to-r from-sky-50/85 via-white to-pink-50/75 border-b border-sky-100 text-xs font-semibold text-slate-600">
            <th className="py-3 px-4">วันที่</th>
            <th className="py-3 px-4">รายการ</th>
            <th className="py-3 px-4 text-right">รายรับ</th>
            <th className="py-3 px-4 text-right">รายจ่าย</th>
            <th className="py-3 px-4 text-right">ยอดคงเหลือสะสม</th>
            <th className="py-3 px-4 text-center">หลักฐาน</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-sm">
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-sky-50/25 transition-colors">
              <td className="py-3.5 px-4 font-money text-xs text-slate-600 whitespace-nowrap">
                {formatThaiBuddhistDate(row.date)}
              </td>
              <td className="py-3.5 px-4">
                <p className="font-semibold text-slate-900">{row.title}</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {row.typeLabel} · {row.subtitle}
                </p>
              </td>
              <td className="py-3.5 px-4 text-right font-money font-semibold text-emerald-700 whitespace-nowrap">
                {row.income > 0 ? formatMoney(row.income, true) : '—'}
              </td>
              <td className="py-3.5 px-4 text-right font-money font-semibold text-pink-600 whitespace-nowrap">
                {row.expense > 0 ? `-${formatMoney(row.expense)}` : '—'}
              </td>
              <td
                className={`py-3.5 px-4 text-right font-money font-bold whitespace-nowrap ${
                  row.runningBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {formatMoney(row.runningBalance)}
              </td>
              <td className="py-3.5 px-4 text-center whitespace-nowrap">
                {row.proofImageUrl || row.driveFileUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      onViewProof(
                        row.proofLabel || row.title,
                        row.proofImageUrl,
                        row.driveFileUrl,
                        `${formatThaiBuddhistDate(row.date)} · ${row.subtitle}`,
                      )
                    }
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-sky-200 text-sky-700 hover:bg-sky-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    ดูหลักฐาน
                  </button>
                ) : (
                  <span className="text-xs text-slate-400">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Monthly Bar Chart */}
      <section className="rounded-2xl glass-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              กราฟสรุปรายรับ–รายจ่ายรายเดือน
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              เปรียบเทียบยอดรายรับจริง (ค่ากองกลาง + ค่าปรับเวร) กับรายจ่ายห้องในแต่ละเดือน
            </p>
          </div>
        </div>

        {monthlyChart.length === 0 ? (
          <div className="h-56 rounded-2xl bg-sky-50/40 border border-dashed border-sky-200 flex flex-col items-center justify-center text-slate-500 text-sm">
            ยังไม่มีรายการธุรกรรมรายเดือนสำหรับแสดงกราฟ
          </div>
        ) : (
          <div className="h-64 sm:h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyChart} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <defs>
                  <linearGradient id="skyIncomeGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#0284c7" />
                  </linearGradient>
                  <linearGradient id="pinkExpenseGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f472b6" />
                    <stop offset="100%" stopColor="#db2777" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#475569', fontSize: 12 }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#64748b', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `฿${Number(v).toLocaleString('th-TH')}`}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatMoney(Number(value) || 0),
                    name === 'income' ? 'รายรับ' : 'รายจ่าย',
                  ]}
                  contentStyle={{
                    borderRadius: '14px',
                    border: '1px solid #bae6fd',
                    boxShadow: '0 10px 26px rgba(14, 165, 233, 0.14)',
                    fontFamily: 'JetBrains Mono, IBM Plex Sans Thai, sans-serif',
                    fontSize: '13px',
                  }}
                />
                <Legend
                  formatter={(val) => (val === 'income' ? 'รายรับรวม' : 'รายจ่ายรวม')}
                  wrapperStyle={{ fontSize: '13px', paddingTop: '8px' }}
                />
                <Bar
                  dataKey="income"
                  name="income"
                  fill="url(#skyIncomeGradient)"
                  radius={[10, 10, 0, 0]}
                  maxBarSize={46}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="expense"
                  name="expense"
                  fill="url(#pinkExpenseGradient)"
                  radius={[10, 10, 0, 0]}
                  maxBarSize={46}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Folder-Organized Payment & Ledger Explorer */}
      <section className="rounded-2xl glass-card overflow-hidden">
        {/* Section Header + Mode Switcher + Search */}
        <div className="p-4 sm:p-5 border-b border-sky-100/80 bg-gradient-to-r from-sky-50/45 via-white/70 to-pink-50/45 space-y-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                {viewMode === 'table'
                  ? 'ตารางเดินบัญชีรวมทุกธุรกรรม'
                  : 'โฟลเดอร์ประวัติการเก็บเงินและบัญชี'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500">
                {viewMode === 'round'
                  ? 'รวมรอบเก็บเงินที่ครบแล้ว พร้อมโฟลเดอร์แยกตามรอบ ค่าปรับเวร และรายจ่าย กดเปิดเพื่อดูสลิป'
                  : viewMode === 'month'
                  ? 'จัดแยกโฟลเดอร์รายเดือนตามปี พ.ศ. เพื่อค้นหาย้อนหลังได้สะดวก'
                  : 'แสดงยอดคงเหลือสะสม (Running Balance) ครบทุกหมวด พร้อมดูหลักฐานสลิปและใบเสร็จ'}
              </p>
            </div>

            {/* Grouping / View Mode Segmented Control */}
            <div
              role="group"
              aria-label="รูปแบบการจัดเรียงประวัติการเงิน"
              className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-sky-50/90 border border-sky-100 rounded-xl w-full sm:w-auto"
            >
              <button
                type="button"
                onClick={() => handleChangeViewMode('round')}
                aria-pressed={viewMode === 'round'}
                className={`min-h-[38px] px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  viewMode === 'round'
                    ? 'bg-white text-sky-800 shadow-xs ring-1 ring-pink-200/70 font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Folder className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span className="sm:hidden">รอบและหมวด</span>
                <span className="hidden sm:inline">ตามรอบและหมวด</span>
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('month')}
                aria-pressed={viewMode === 'month'}
                className={`min-h-[38px] px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  viewMode === 'month'
                    ? 'bg-white text-sky-800 shadow-xs ring-1 ring-pink-200/70 font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-pink-500 shrink-0" />
                ตามเดือน
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('table')}
                aria-pressed={viewMode === 'table'}
                className={`min-h-[38px] px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  viewMode === 'table'
                    ? 'bg-white text-sky-800 shadow-xs ring-1 ring-pink-200/70 font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                ตารางรวม
              </button>
            </div>
          </div>

          {/* Search Bar + Optional Type Filter (Flat Table Mode) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-sky-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="ค้นหาประวัติการเก็บเงิน"
                placeholder="ค้นหาชื่อนักเรียน, รอบเก็บเงิน, รายจ่าย หรือวันที่..."
                className="w-full min-h-[42px] pl-10 pr-9 py-2 rounded-xl bg-white/95 border border-sky-200/80 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-300/60 focus:border-sky-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="ล้างคำค้นหา"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-pink-600 hover:bg-pink-50 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {viewMode === 'table' ? (
              <div className="flex items-center gap-1 p-1 bg-sky-50/90 border border-sky-100 rounded-xl overflow-x-auto">
                {[
                  { id: 'all', label: 'ทั้งหมด' },
                  { id: 'opening', label: 'ยกยอด' },
                  { id: 'fund', label: 'ค่ากองกลาง' },
                  { id: 'fine', label: 'ค่าปรับเวร' },
                  { id: 'expense', label: 'รายจ่าย' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTypeFilter(item.id as LedgerTypeFilter)}
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      typeFilter === item.id
                        ? 'bg-white text-sky-800 shadow-xs ring-1 ring-pink-200/60 font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 font-medium whitespace-nowrap">
                {openFolderId
                  ? activeFolder
                    ? `กำลังเปิดโฟลเดอร์ · ${activeFolder.entries.length} รายการ`
                    : 'กำลังเปิดโฟลเดอร์ · 0 รายการที่ตรงคำค้น'
                  : `ทั้งหมด ${folders.length} โฟลเดอร์ · ${totalMatchedItems} รายการ`}
              </p>
            )}
          </div>
        </div>

        {/* Body Content */}
        {viewMode === 'table' ? (
          flatEntries.length === 0 ? (
            <div className="p-10 text-center space-y-2 text-slate-500">
              <FileSpreadsheet className="w-8 h-8 mx-auto text-sky-300" />
              <p className="text-sm font-medium text-slate-700">
                ไม่พบรายการเดินบัญชีที่ตรงกับเงื่อนไข
              </p>
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="mt-1 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold cursor-pointer"
                >
                  ล้างคำค้นหา
                </button>
              )}
            </div>
          ) : (
            renderLedgerTable(flatEntries)
          )
        ) : openFolderId ? (
          /* Opened Folder View with Breadcrumb & Ledger Table */
          <div>
            <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-sky-50/70 via-white to-pink-50/60 border-b border-sky-100/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setOpenFolderId(null)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-white border border-sky-200/90 text-sky-800 hover:bg-sky-50 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  กลับหน้าโฟลเดอร์
                </button>

                <nav aria-label="ตำแหน่งโฟลเดอร์" className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0">
                  <button
                    type="button"
                    onClick={() => setOpenFolderId(null)}
                    className="text-slate-500 hover:text-sky-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    โฟลเดอร์ทั้งหมด
                  </button>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-900 truncate">
                    <FolderOpen className="w-4 h-4 text-pink-500 shrink-0" />
                    <span className="truncate">
                      {activeFolder?.name || unfilteredActiveFolderName || 'โฟลเดอร์'}
                    </span>
                  </span>
                </nav>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {activeFolder && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-money">
                    {activeFolder.roundProgressLabel && (
                      <span
                        className={`font-sans font-semibold ${
                          activeFolder.isCompletedRound ? 'text-emerald-700' : 'text-sky-700'
                        }`}
                      >
                        {activeFolder.roundProgressLabel}
                      </span>
                    )}
                    {activeFolder.totalIncome > 0 && (
                      <span className="text-emerald-700 font-semibold">
                        รายรับ {formatMoney(activeFolder.totalIncome, true)}
                      </span>
                    )}
                    {activeFolder.totalExpense > 0 && (
                      <span className="text-pink-600 font-semibold">
                        รายจ่าย -{formatMoney(activeFolder.totalExpense)}
                      </span>
                    )}
                    {activeFolder.totalIncome > 0 && activeFolder.totalExpense > 0 && (
                      <span
                        className={`font-bold ${
                          activeFolder.netAmount < 0 ? 'text-rose-700' : 'text-sky-800'
                        }`}
                      >
                        สุทธิ {formatMoney(activeFolder.netAmount, activeFolder.netAmount > 0)}
                      </span>
                    )}
                  </div>
                )}

                {isTreasurer &&
                  activeFolder?.round &&
                  activeFolder.round.status === 'closed' && (
                    <button
                      type="button"
                      disabled={reopeningId === activeFolder.round.id}
                      onClick={() => handleReopenRound(activeFolder.round!)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      เปิดรอบกลับหน้าเก็บเงิน
                    </button>
                  )}
              </div>
            </div>

            {activeFolder && activeFolder.entries.length > 0 ? (
              renderLedgerTable(activeFolder.entries)
            ) : (
              <div className="p-10 text-center space-y-2.5 text-slate-500">
                <FolderOpen className="w-8 h-8 mx-auto text-sky-300" />
                <p className="text-sm font-medium text-slate-700">
                  {searchQuery
                    ? `ไม่พบรายการที่ตรงกับ "${searchQuery}" ในโฟลเดอร์นี้`
                    : 'ยังไม่มีรายการชำระเงินที่อนุมัติแล้วในโฟลเดอร์นี้'}
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold cursor-pointer"
                    >
                      ล้างคำค้นหา
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpenFolderId(null)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer"
                  >
                    ดูโฟลเดอร์ทั้งหมด
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : folders.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-slate-500">
            <Folder className="w-9 h-9 mx-auto text-sky-300" />
            <p className="text-sm font-medium text-slate-700">
              {searchQuery
                ? `ไม่พบโฟลเดอร์หรือรายการที่ตรงกับ "${searchQuery}"`
                : 'ยังไม่มีประวัติการเก็บเงินหรือธุรกรรมในระบบ'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="mt-1 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold cursor-pointer"
              >
                ล้างคำค้นหา
              </button>
            )}
          </div>
        ) : (
          /* Root Folder Grid */
          <div className="px-4 pb-5 pt-6 sm:px-5 sm:pb-6 sm:pt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-5">
            {folders.map((folder) => {
              const theme = getFolderTheme(folder.kind, folder.isCompletedRound);
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => setOpenFolderId(folder.id)}
                  aria-label={`เปิดโฟลเดอร์ ${folder.name} (${folder.entries.length} รายการ)`}
                  className={`group relative text-left rounded-2xl border p-4 pt-5 flex flex-col justify-between gap-3.5 transition-all duration-150 cursor-pointer active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${theme.surface} ${theme.cardHover}`}
                >
                  {/* Subtle Folder Tab Silhouette */}
                  <span
                    aria-hidden="true"
                    className={`absolute top-0 left-4 -translate-y-1/2 h-2.5 w-16 rounded-t-lg border border-b-0 ${theme.tabAccent}`}
                  />

                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <span
                        aria-hidden="true"
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shadow-sm shrink-0 transition-transform duration-150 group-hover:scale-105 ${theme.iconBg}`}
                      >
                        {folder.isCompletedRound ? (
                          <FolderCheck className="w-5 h-5" />
                        ) : (
                          <Folder className="w-5 h-5" />
                        )}
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-xs font-medium text-sky-700 opacity-80 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all">
                        เปิดดู
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>

                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug line-clamp-2">
                        {folder.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1 line-clamp-1">
                        {folder.subtitle}
                      </p>
                      {folder.roundProgressLabel && (
                        <p
                          className={`text-xs mt-1 font-medium inline-flex items-center gap-1 ${
                            folder.isCompletedRound ? 'text-emerald-700' : 'text-sky-700'
                          }`}
                        >
                          {folder.isCompletedRound && (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{folder.roundProgressLabel}</span>
                        </p>
                      )}
                      <p className="text-xs text-slate-500 mt-1 font-money">
                        {folder.entries.length} รายการ
                        {folder.proofCount > 0 ? ` · หลักฐาน ${folder.proofCount} ใบ` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Folder Financial Summary Footer */}
                  <div className="pt-3 border-t border-sky-100/80 flex flex-wrap items-center justify-between gap-2 text-xs font-money">
                    <div className="flex items-center gap-3">
                      {folder.totalIncome > 0 && (
                        <span className="font-semibold text-emerald-700">
                          {formatMoney(folder.totalIncome, true)}
                        </span>
                      )}
                      {folder.totalExpense > 0 && (
                        <span className="font-semibold text-pink-600">
                          -{formatMoney(folder.totalExpense)}
                        </span>
                      )}
                      {folder.totalIncome === 0 && folder.totalExpense === 0 && (
                        <span className="text-slate-400">฿0</span>
                      )}
                    </div>
                    {folder.totalIncome > 0 && folder.totalExpense > 0 && (
                      <span
                        className={`font-bold ${
                          folder.netAmount < 0 ? 'text-rose-700' : 'text-slate-700'
                        }`}
                      >
                        สุทธิ {formatMoney(folder.netAmount)}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
