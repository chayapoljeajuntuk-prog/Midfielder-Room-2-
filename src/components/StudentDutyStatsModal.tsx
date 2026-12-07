import { useMemo } from 'react';
import { CheckCircle2, Clock, Eye, XCircle } from 'lucide-react';
import { ClassroomSettings, DutyDay, DutyRecord, Student } from '../types/models';
import {
  computeStudentDutyStats,
  formatMoney,
  getStudentFullName,
  getStudentShortName,
} from '../utils/finance';
import { DUTY_DAY_LABELS, formatThaiBuddhistDate } from '../utils/formatting';
import { LAZY_SLIP_MARKER } from '../utils/snapshotCache';
import { Modal } from './CommonModals';

interface StudentDutyStatsModalProps {
  student: Student | null;
  dutyRecords: DutyRecord[];
  settings: ClassroomSettings;
  referenceDate: string;
  studentMap: Map<string, Student>;
  onClose: () => void;
  onViewProof: (title: string, imageUrl?: string, driveUrl?: string, subtitle?: string) => void;
}

export function StudentDutyStatsModal({
  student,
  dutyRecords,
  settings,
  referenceDate,
  studentMap,
  onClose,
  onViewProof,
}: StudentDutyStatsModalProps) {
  const referenceMonth = referenceDate.slice(0, 7);

  const stats = useMemo(() => {
    if (!student) return null;
    return computeStudentDutyStats(student, dutyRecords, settings, referenceMonth);
  }, [student, dutyRecords, settings, referenceMonth]);

  const subtitle = student
    ? `เลขที่ ${String(student.number).padStart(2, '0')} · เวรประจำ${DUTY_DAY_LABELS[student.dutyDay]} · ค่าปรับ${
        student.useCustomFine ? 'เฉพาะตัว' : 'มาตรฐาน'
      } ${formatMoney(stats?.effectiveFineAmount ?? settings.defaultDutyFine)}/ครั้ง`
    : undefined;

  return (
    <Modal
      open={Boolean(student)}
      onClose={onClose}
      title={student ? `สถิติการทำเวร · ${getStudentFullName(student)}` : 'สถิติการทำเวร'}
      subtitle={subtitle}
      maxWidthClass="max-w-xl"
    >
      {student && stats && (
        <div className="space-y-5">
          {/* 4 Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-rose-200/70 dark:border-rose-800/60 bg-rose-50/45 dark:bg-rose-950/40 px-3 py-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-300">ขาดเวรทั้งหมด</p>
              <p
                className={`mt-1 text-xl font-bold font-money ${
                  stats.missedCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {stats.missedCount} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">ครั้ง</span>
              </p>
            </div>

            <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/35 px-3 py-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-300">ทำเวร / สลับเวร</p>
              <p className="mt-1 text-xl font-bold font-money text-emerald-700 dark:text-emerald-400">
                {stats.doneCount + stats.swappedCount}{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">ครั้ง</span>
              </p>
            </div>

            <div className="rounded-xl border border-sky-200/70 dark:border-sky-800/60 bg-sky-50/45 dark:bg-sky-950/40 px-3 py-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-300">ค่าปรับสะสม</p>
              <p className="mt-1 text-xl font-bold font-money text-sky-700 dark:text-sky-300">
                {formatMoney(stats.totalFineAmount)}
              </p>
            </div>

            <div className="rounded-xl border border-pink-200/70 dark:border-pink-800/60 bg-pink-50/45 dark:bg-pink-950/40 px-3 py-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-300">ค้างชำระ</p>
              <p
                className={`mt-1 text-xl font-bold font-money ${
                  stats.unpaidFineAmount + stats.pendingFineAmount > 0
                    ? 'text-pink-600 dark:text-pink-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {formatMoney(stats.unpaidFineAmount + stats.pendingFineAmount)}
              </p>
            </div>
          </div>

          {/* Unboxed Key Context Line for Treasurer Fining Decisions */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-300 border-y border-slate-100 dark:border-slate-800 py-2.5">
            <span>
              เดือนนี้ขาดเวร{' '}
              <strong className="font-money text-slate-900 dark:text-slate-100">{stats.missedInMonthCount} ครั้ง</strong>
            </span>
            <span aria-hidden="true">·</span>
            {stats.lastMissedDate ? (
              <span>
                ขาดล่าสุด{' '}
                <strong className="font-money text-slate-900 dark:text-slate-100">
                  {formatThaiBuddhistDate(stats.lastMissedDate)}
                </strong>
                {stats.lastFineAmount !== null && (
                  <>
                    {' '}
                    (ปรับ{' '}
                    <strong className="font-money text-rose-600 dark:text-rose-400">
                      {formatMoney(stats.lastFineAmount)}
                    </strong>
                    )
                  </>
                )}
              </span>
            ) : (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">ยังไม่เคยมีประวัติขาดเวร</span>
            )}
            {stats.paidFineAmount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  ชำระแล้ว{' '}
                  <strong className="font-money text-emerald-700 dark:text-emerald-400">
                    {formatMoney(stats.paidFineAmount)}
                  </strong>
                </span>
              </>
            )}
          </div>

          {/* Monthly Breakdown */}
          {stats.monthlyBreakdown.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200">สรุปสถิติรายเดือน</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-800/60">
                {stats.monthlyBreakdown.map((m) => (
                  <div
                    key={m.monthKey}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-slate-800 dark:text-slate-100">{m.label}</span>
                    <div className="flex flex-wrap items-center gap-x-2.5 text-slate-600 dark:text-slate-300 font-money">
                      <span>
                        ขาด <strong className="text-rose-600 dark:text-rose-400">{m.missedCount}</strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        ทำเวร <strong className="text-emerald-700 dark:text-emerald-400">{m.doneCount}</strong>
                      </span>
                      {m.swappedCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            สลับ <strong className="text-sky-700 dark:text-sky-300">{m.swappedCount}</strong>
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        ค่าปรับ {formatMoney(m.fineAmount)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Chronological Duty History */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                ประวัติการทำเวรและค่าปรับ ({stats.records.length} รายการ)
              </h4>
            </div>

            {stats.records.length === 0 ? (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                ยังไม่มีประวัติการขาดเวรหรือบันทึกการทำเวรของนักเรียนคนนี้
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-800/60 max-h-[260px] overflow-y-auto">
                {stats.records.map((rec) => {
                  const swapPartner = rec.swappedWithStudentId
                    ? studentMap.get(rec.swappedWithStudentId)
                    : undefined;
                  return (
                    <div
                      key={rec.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 text-slate-600 dark:text-slate-300">
                          <span className="font-money font-semibold text-slate-900 dark:text-slate-100">
                            {formatThaiBuddhistDate(rec.date)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{DUTY_DAY_LABELS[rec.dayOfWeek as DutyDay]}</span>
                          <span aria-hidden="true">·</span>
                          {rec.status === 'done' && (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">ทำเวรแล้ว</span>
                          )}
                          {rec.status === 'swapped' && (
                            <span className="text-sky-700 dark:text-sky-300 font-semibold">
                              สลับเวร{swapPartner ? `กับ ${swapPartner.firstName}` : ''}
                            </span>
                          )}
                          {rec.status === 'missed' && (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold">
                              ขาดเวร ·{' '}
                              <span className="font-money">{formatMoney(rec.fineAmount)}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 text-slate-500 dark:text-slate-400">
                          {rec.status === 'missed' && rec.fineStatus === 'paid' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3 h-3" /> ชำระแล้ว
                              {rec.paymentMethod === 'promptpay'
                                ? ' (พร้อมเพย์)'
                                : rec.paymentMethod === 'cash'
                                ? ' (เงินสด)'
                                : ''}
                            </span>
                          )}
                          {rec.status === 'missed' && rec.fineStatus === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                              <Clock className="w-3 h-3" /> รอตรวจสลิป
                            </span>
                          )}
                          {rec.status === 'missed' && rec.fineStatus === 'unpaid' && (
                            <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                              <XCircle className="w-3 h-3" /> ค้างชำระ
                            </span>
                          )}
                          {rec.note && <span className="truncate">หมายเหตุ: {rec.note}</span>}
                        </div>
                      </div>

                      {(rec.slipDataUrl || rec.driveFileUrl) && (
                        <button
                          type="button"
                          onClick={() =>
                            onViewProof(
                              `สลิปค่าปรับเวร — ${getStudentShortName(student)}`,
                              rec.slipDataUrl === LAZY_SLIP_MARKER
                                ? `lazy:duty:${rec.id}`
                                : rec.slipDataUrl || undefined,
                              rec.driveFileUrl || undefined,
                              `${formatThaiBuddhistDate(rec.date)} · ${formatMoney(rec.fineAmount)}`,
                            )
                          }
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          ดูสลิป
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 text-white text-sm font-medium cursor-pointer transition-colors"
            >
              ปิด
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
