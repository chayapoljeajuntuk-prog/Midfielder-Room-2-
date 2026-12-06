import { ArrowDownLeft, ArrowUpRight, Clock, Wallet } from 'lucide-react';
import { KpiSummary } from '../types/models';
import { formatMoney } from '../utils/finance';

interface KpiOverviewProps {
  kpi: KpiSummary;
  loading?: boolean;
}

export function KpiOverview({ kpi, loading = false }: KpiOverviewProps) {
  const isNegative = kpi.netBalance < 0;

  if (loading) {
    return (
      <section aria-label="สรุปภาพรวมการเงิน" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="rounded-2xl glass-card p-4 sm:p-5 h-[126px] animate-pulse"
          >
            <div className="h-3.5 w-24 bg-sky-100 rounded mb-4" />
            <div className="h-7 w-32 bg-pink-100/70 rounded mb-2" />
            <div className="h-3 w-20 bg-slate-100 rounded" />
          </div>
        ))}
      </section>
    );
  }

  return (
    <section
      aria-label="สรุปภาพรวมการเงิน"
      data-testid="kpi-overview"
      className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
    >
      {/* 1. Net Balance (Signature Sky-to-Pink Gradient Anchor) */}
      <div
        className={`relative overflow-hidden rounded-2xl p-4 sm:p-5 border transition-transform duration-200 hover:-translate-y-0.5 ${
          isNegative
            ? 'bg-gradient-to-br from-rose-50 via-pink-50 to-white border-rose-200 shadow-sm'
            : 'bg-gradient-to-br from-sky-500 via-sky-600 to-pink-500 border-sky-400/50 text-white shadow-[0_14px_30px_-14px_rgba(14,165,233,0.55)]'
        }`}
      >
        {!isNegative && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-white/15 blur-xl"
          />
        )}
        <div className="relative flex items-center justify-between gap-2">
          <span
            className={`text-xs sm:text-sm font-medium ${
              isNegative ? 'text-rose-700' : 'text-sky-50'
            }`}
          >
            เงินกองกลางคงเหลือสุทธิ
          </span>
          <span
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
              isNegative ? 'bg-rose-100 text-rose-600' : 'bg-white/20 text-white'
            }`}
          >
            <Wallet className="w-4 h-4" />
          </span>
        </div>
        <p
          data-testid="kpi-net-balance"
          className={`relative mt-2.5 text-xl sm:text-2xl lg:text-3xl font-bold font-money tracking-tight ${
            isNegative ? 'text-rose-700' : 'text-white'
          }`}
        >
          {formatMoney(kpi.netBalance)}
        </p>
        <p
          className={`relative mt-1.5 text-xs leading-snug ${
            isNegative ? 'text-rose-600 font-medium' : 'text-white/85'
          }`}
        >
          {isNegative ? 'ยอดติดลบ (รายจ่ายมากกว่ารายรับ)' : 'รายรับรวมหักรายจ่ายทั้งหมด'}
        </p>
      </div>

      {/* 2. Total Income */}
      <div className="rounded-2xl glass-card p-4 sm:p-5 transition-transform duration-200 hover:-translate-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-medium text-slate-600">รายรับรวม</span>
          <span className="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
            <ArrowDownLeft className="w-4 h-4" />
          </span>
        </div>
        <p
          data-testid="kpi-total-income"
          className="mt-2.5 text-xl sm:text-2xl lg:text-3xl font-bold font-money text-sky-700 tracking-tight"
        >
          {formatMoney(kpi.totalIncome)}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 leading-snug">
          ยกยอด <span className="font-money text-slate-700">{formatMoney(kpi.openingBalance)}</span> ·
          เก็บได้{' '}
          <span className="font-money text-slate-700">
            {formatMoney(kpi.collectedFundIncome + kpi.collectedFineIncome)}
          </span>
        </p>
      </div>

      {/* 3. Total Expenses */}
      <div className="rounded-2xl glass-card-pink p-4 sm:p-5 transition-transform duration-200 hover:-translate-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-medium text-slate-600">รายจ่ายรวม</span>
          <span className="w-8 h-8 rounded-xl bg-pink-50 text-pink-600 flex items-center justify-center shrink-0">
            <ArrowUpRight className="w-4 h-4" />
          </span>
        </div>
        <p
          data-testid="kpi-total-expenses"
          className="mt-2.5 text-xl sm:text-2xl lg:text-3xl font-bold font-money text-pink-600 tracking-tight"
        >
          {formatMoney(kpi.totalExpenses)}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 leading-snug">รายการเบิกจ่ายทั้งหมดของห้อง</p>
      </div>

      {/* 4. Outstanding Amount */}
      <div className="rounded-2xl glass-card p-4 sm:p-5 border-amber-200/75 transition-transform duration-200 hover:-translate-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-medium text-slate-600">ยอดค้างจ่าย</span>
          <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </span>
        </div>
        <p
          data-testid="kpi-outstanding"
          className="mt-2.5 text-xl sm:text-2xl lg:text-3xl font-bold font-money text-amber-700 tracking-tight"
        >
          {formatMoney(kpi.totalOutstanding)}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 leading-snug">
          กองกลาง <span className="font-money text-slate-700">{formatMoney(kpi.unpaidFundAmount)}</span> ·
          ค่าปรับ <span className="font-money text-slate-700">{formatMoney(kpi.unpaidFineAmount)}</span>
        </p>
      </div>
    </section>
  );
}
