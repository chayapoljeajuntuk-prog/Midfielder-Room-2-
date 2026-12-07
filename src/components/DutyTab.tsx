import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart2,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Eye,
  Pencil,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  ActiveDutyDay,
  ClassroomSettings,
  DutyDay,
  DutyRecord,
  Student,
} from '../types/models';
import {
  formatMoney,
  getEffectiveFineForStudent,
  getStudentShortName,
} from '../utils/finance';
import {
  ACTIVE_DUTY_DAYS,
  DUTY_DAY_LABELS,
  formatThaiBuddhistDate,
  getDayOfWeekFromIsoDate,
  getTodayIsoDate,
} from '../utils/formatting';
import { uploadDutySlipToDrive } from '../services/driveService';
import {
  deleteDutyRecordDoc,
  fetchCanonicalDutySlip,
  LAZY_SLIP_MARKER,
  swapStudentsDutyDay,
  upsertDutyRecord,
} from '../services/firestoreService';
import { ConfirmModal, Modal } from './CommonModals';
import { PaymentSlipModal, PaymentSubmissionPayload } from './PaymentSlipModal';
import { StudentDutyStatsModal } from './StudentDutyStatsModal';

interface DutyTabProps {
  settings: ClassroomSettings;
  students: Student[];
  dutyRecords: DutyRecord[];
  isTreasurer: boolean;
  driveAccessToken: string | null;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onViewProof: (
    title: string,
    imageUrl?: string,
    driveUrl?: string,
    subtitle?: string,
  ) => void;
}

const DAY_COLORS: Record<ActiveDutyDay, string> = {
  mon: 'border-sky-200/80 bg-gradient-to-b from-sky-50/90 to-white dark:border-sky-800/60 dark:from-sky-950/55 dark:to-slate-900/80',
  tue: 'border-pink-200/80 bg-gradient-to-b from-pink-50/90 to-white dark:border-pink-800/60 dark:from-pink-950/50 dark:to-slate-900/80',
  wed: 'border-sky-200/80 bg-gradient-to-b from-cyan-50/80 to-white dark:border-cyan-800/60 dark:from-cyan-950/50 dark:to-slate-900/80',
  thu: 'border-pink-200/80 bg-gradient-to-b from-rose-50/80 to-white dark:border-rose-800/60 dark:from-rose-950/50 dark:to-slate-900/80',
  fri: 'border-sky-300/75 bg-gradient-to-b from-sky-100/65 via-white to-pink-50/65 dark:border-sky-700/60 dark:from-sky-950/55 dark:via-slate-900/85 dark:to-pink-950/45',
};

export function DutyTab({
  settings,
  students,
  dutyRecords,
  isTreasurer,
  driveAccessToken,
  onNotify,
  onViewProof,
}: DutyTabProps) {
  const [checkDate, setCheckDate] = useState(getTodayIsoDate());
  const [showAllForCheck, setShowAllForCheck] = useState(false);
  const [fineOverrides, setFineOverrides] = useState<Record<string, string>>({});
  const [swapTargets, setSwapTargets] = useState<Record<string, string>>({});
  const [checkingStudentId, setCheckingStudentId] = useState<string | null>(null);

  // Swap Day Modal
  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [swapStudentA, setSwapStudentA] = useState('');
  const [swapStudentB, setSwapStudentB] = useState('');
  const [swappingBusy, setSwappingBusy] = useState(false);

  // History filter
  const [historyFilter, setHistoryFilter] = useState<'all' | 'unpaid' | 'pending'>('all');

  // Edit Duty Record Modal
  const [editingRecord, setEditingRecord] = useState<DutyRecord | null>(null);
  const [editForm, setEditForm] = useState({
    status: 'done' as DutyRecord['status'],
    fineAmount: '0',
    fineStatus: 'none' as DutyRecord['fineStatus'],
    note: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete Confirm Modal
  const [deletingRecord, setDeletingRecord] = useState<DutyRecord | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Pay Fine Slip Modal
  const [payingRecord, setPayingRecord] = useState<DutyRecord | null>(null);
  const [submittingFinePayment, setSubmittingFinePayment] = useState(false);

  // Per-student duty statistics modal
  const [statsStudent, setStatsStudent] = useState<Student | null>(null);

  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  const missedCountByStudent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of dutyRecords) {
      if (r.status === 'missed') {
        counts.set(r.studentId, (counts.get(r.studentId) || 0) + 1);
      }
    }
    return counts;
  }, [dutyRecords]);

  const studentsByDay = useMemo(() => {
    const grouped: Record<ActiveDutyDay, Student[]> = {
      mon: [],
      tue: [],
      wed: [],
      thu: [],
      fri: [],
    };
    for (const s of students) {
      if (s.dutyDay !== DutyDay.NONE && grouped[s.dutyDay as ActiveDutyDay]) {
        grouped[s.dutyDay as ActiveDutyDay].push(s);
      }
    }
    return grouped;
  }, [students]);

  const selectedDayOfWeek = useMemo(() => getDayOfWeekFromIsoDate(checkDate), [checkDate]);

  const checkInStudents = useMemo(() => {
    if (showAllForCheck) return students;
    return studentsByDay[selectedDayOfWeek] || [];
  }, [showAllForCheck, students, studentsByDay, selectedDayOfWeek]);

  const recordsOnCheckDate = useMemo(() => {
    const map = new Map<string, DutyRecord>();
    for (const r of dutyRecords) {
      if (r.date === checkDate) {
        map.set(r.studentId, r);
      }
    }
    return map;
  }, [dutyRecords, checkDate]);

  const filteredHistory = useMemo(() => {
    return dutyRecords.filter((r) => {
      if (historyFilter === 'unpaid') return r.status === 'missed' && r.fineStatus === 'unpaid';
      if (historyFilter === 'pending') return r.status === 'missed' && r.fineStatus === 'pending';
      return true;
    });
  }, [dutyRecords, historyFilter]);

  const handleSwapDutyDays = async (e: React.FormEvent) => {
    e.preventDefault();
    const stuA = studentMap.get(swapStudentA);
    const stuB = studentMap.get(swapStudentB);
    if (!stuA || !stuB || stuA.id === stuB.id) {
      onNotify('error', 'กรุณาเลือกนักเรียน 2 คนที่แตกต่างกันเพื่อสลับวันเวร');
      return;
    }
    setSwappingBusy(true);
    try {
      await swapStudentsDutyDay(stuA, stuB);
      setSwapModalOpen(false);
      setSwapStudentA('');
      setSwapStudentB('');
      onNotify(
        'success',
        `สลับวันเวรระหว่าง ${stuA.firstName} และ ${stuB.firstName} เรียบร้อยแล้ว`,
      );
    } catch {
      onNotify('error', 'ไม่สามารถสลับวันเวรได้');
    } finally {
      setSwappingBusy(false);
    }
  };

  const handleMarkAttendance = async (
    student: Student,
    status: 'done' | 'missed' | 'swapped',
  ) => {
    setCheckingStudentId(student.id);
    try {
      const existing = recordsOnCheckDate.get(student.id);
      const defaultFine = getEffectiveFineForStudent(student, settings);
      const customStr = fineOverrides[student.id];
      const fineVal =
        status === 'missed'
          ? Math.max(0, customStr !== undefined ? Number(customStr) || 0 : defaultFine)
          : 0;
      const swapWithId = status === 'swapped' ? swapTargets[student.id] || '' : '';

      await upsertDutyRecord(
        {
          date: checkDate,
          dayOfWeek: selectedDayOfWeek,
          studentId: student.id,
          status,
          swappedWithStudentId: swapWithId,
          fineAmount: fineVal,
          fineStatus: status === 'missed' && fineVal > 0 ? 'unpaid' : 'none',
          paymentMethod: existing?.paymentMethod || 'none',
          payerAccountType: existing?.payerAccountType || 'none',
          payerAccountName: existing?.payerAccountName || '',
          transferDateTime: existing?.transferDateTime || '',
          slipDataUrl: existing?.slipDataUrl || '',
          driveFileId: existing?.driveFileId || '',
          driveFileUrl: existing?.driveFileUrl || '',
          driveFileName: existing?.driveFileName || '',
          note:
            status === 'swapped' && swapWithId
              ? `สลับเวรกับ ${studentMap.get(swapWithId)?.firstName || ''}`
              : existing?.note || '',
        },
        existing,
      );

      onNotify(
        'success',
        status === 'done'
          ? `เช็คชื่อ ${student.firstName}: ทำเวรแล้ว`
          : status === 'missed'
          ? `บันทึก ${student.firstName} ขาดเวร (ค่าปรับ ${formatMoney(fineVal)})`
          : `บันทึก ${student.firstName} สลับเวรเรียบร้อยแล้ว`,
      );
    } catch {
      onNotify('error', 'ไม่สามารถบันทึกการเช็คชื่อเวรได้');
    } finally {
      setCheckingStudentId(null);
    }
  };

  const openEditModal = (rec: DutyRecord) => {
    setEditingRecord(rec);
    setEditForm({
      status: rec.status,
      fineAmount: String(rec.fineAmount),
      fineStatus: rec.fineStatus,
      note: rec.note,
    });
  };

  const handleSaveEditRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setSavingEdit(true);
    try {
      const fineNum = editForm.status === 'missed' ? Math.max(0, Number(editForm.fineAmount) || 0) : 0;
      const nextFineStatus =
        editForm.status !== 'missed' || fineNum <= 0
          ? 'none'
          : editForm.fineStatus === 'none'
          ? 'unpaid'
          : editForm.fineStatus;

      await upsertDutyRecord(
        {
          ...editingRecord,
          status: editForm.status,
          fineAmount: fineNum,
          fineStatus: nextFineStatus,
          note: editForm.note.trim(),
        },
        editingRecord,
      );
      setEditingRecord(null);
      onNotify('success', 'แก้ไขประวัติเวรเรียบร้อยแล้ว');
    } catch {
      onNotify('error', 'ไม่สามารถแก้ไขประวัติเวรได้');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteRecord = async () => {
    if (!deletingRecord) return;
    setDeletingBusy(true);
    try {
      await deleteDutyRecordDoc(deletingRecord.id);
      setDeletingRecord(null);
      onNotify('success', 'ลบประวัติเวรเรียบร้อยแล้ว');
    } catch {
      onNotify('error', 'ไม่สามารถลบประวัติเวรได้');
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleSubmitFinePayment = async (payload: PaymentSubmissionPayload) => {
    if (!payingRecord) return;
    const student = studentMap.get(payingRecord.studentId);
    setSubmittingFinePayment(true);
    try {
      let slipDataUrl = payload.slipDataUrl;
      let driveFileId = payingRecord.driveFileId;
      let driveFileUrl = payingRecord.driveFileUrl;
      let driveFileName = payingRecord.driveFileName;

      if (driveAccessToken && slipDataUrl && student) {
        try {
          const uploaded = await uploadDutySlipToDrive({
            accessToken: driveAccessToken,
            rootFolderId: settings.driveFolderId,
            classroomName: settings.classroomName,
            studentNumber: student.number,
            studentName: `${student.firstName} ${student.lastName}`,
            dutyDate: payingRecord.date,
            paymentDate: payload.transferDateTime.slice(0, 10),
            fineAmount: payingRecord.fineAmount,
            slipDataUrl,
          });
          driveFileId = uploaded.id;
          driveFileUrl = uploaded.webViewLink;
          driveFileName = uploaded.name;
          slipDataUrl = ''; // Clear slip image from Firestore immediately
        } catch {
          // Keep compressed slip in Firestore if Drive fails
        }
      }

      await upsertDutyRecord(
        {
          ...payingRecord,
          fineStatus: 'pending',
          paymentMethod: payload.paymentMethod,
          payerAccountType: payload.payerAccountType,
          payerAccountName: payload.payerAccountName,
          transferDateTime: payload.transferDateTime,
          slipDataUrl,
          driveFileId,
          driveFileUrl,
          driveFileName,
        },
        payingRecord,
      );
      setPayingRecord(null);
      onNotify('success', 'ส่งแจ้งชำระค่าปรับเวรเรียบร้อยแล้ว รอเหรัญญิกตรวจสอบ');
    } catch {
      onNotify('error', 'ส่งแจ้งชำระค่าปรับไม่สำเร็จ');
    } finally {
      setSubmittingFinePayment(false);
    }
  };

  const handleApproveFine = async (rec: DutyRecord) => {
    const student = studentMap.get(rec.studentId);
    try {
      let slipDataUrl = rec.slipDataUrl;
      let driveFileId = rec.driveFileId;
      let driveFileUrl = rec.driveFileUrl;
      let driveFileName = rec.driveFileName;

      if (driveAccessToken && slipDataUrl && !driveFileId && student) {
        try {
          const resolvedSlip =
            slipDataUrl === LAZY_SLIP_MARKER
              ? await fetchCanonicalDutySlip(rec.id)
              : slipDataUrl;
          if (resolvedSlip && resolvedSlip.startsWith('data:image/')) {
            const uploaded = await uploadDutySlipToDrive({
              accessToken: driveAccessToken,
              rootFolderId: settings.driveFolderId,
              classroomName: settings.classroomName,
              studentNumber: student.number,
              studentName: `${student.firstName} ${student.lastName}`,
              dutyDate: rec.date,
              paymentDate: (rec.transferDateTime || rec.date).slice(0, 10),
              fineAmount: rec.fineAmount,
              slipDataUrl: resolvedSlip,
            });
            driveFileId = uploaded.id;
            driveFileUrl = uploaded.webViewLink;
            driveFileName = uploaded.name;
            slipDataUrl = ''; // Clear slip from Firestore immediately after Drive upload
          }
        } catch {
          // Allow approval even if Drive upload fails
        }
      }

      await upsertDutyRecord(
        {
          ...rec,
          fineStatus: 'paid',
          slipDataUrl,
          driveFileId,
          driveFileUrl,
          driveFileName,
        },
        rec,
      );
      onNotify('success', `ยืนยันชำระค่าปรับของ ${student?.firstName || 'นักเรียน'} เรียบร้อยแล้ว`);
    } catch {
      onNotify('error', 'ไม่สามารถอนุมัติค่าปรับได้');
    }
  };

  const handleRejectFine = async (rec: DutyRecord) => {
    try {
      await upsertDutyRecord(
        {
          ...rec,
          fineStatus: 'unpaid',
          slipDataUrl: '',
        },
        rec,
      );
      onNotify('info', 'ตีกลับสลิปค่าปรับเป็นสถานะค้างชำระแล้ว');
    } catch {
      onNotify('error', 'ไม่สามารถตีกลับสลิปได้');
    }
  };

  return (
    <div className="space-y-5">
      {/* Mon–Fri Duty Schedule (No "หน้าที่เวร" column per spec) */}
      <section className="rounded-2xl glass-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
              ตารางเวรทำความสะอาดประจำวัน (จันทร์ – ศุกร์)
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              ค่าปรับขาดเวรเริ่มต้น <span className="font-money font-semibold text-pink-600 dark:text-pink-400">{formatMoney(settings.defaultDutyFine)}</span> / ครั้ง
            </p>
          </div>

          {isTreasurer && (
            <button
              type="button"
              onClick={() => setSwapModalOpen(true)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300 dark:hover:bg-sky-900/60 text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
              สลับวันเวรนักเรียน
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {ACTIVE_DUTY_DAYS.map((day) => {
            const list = studentsByDay[day];
            return (
              <div
                key={day}
                className={`rounded-2xl border p-3.5 flex flex-col gap-2.5 ${DAY_COLORS[day]}`}
              >
                <div className="flex items-center justify-between border-b border-slate-900/5 dark:border-white/10 pb-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {DUTY_DAY_LABELS[day as DutyDay]}
                  </h3>
                  <span className="text-xs font-money text-slate-600 dark:text-slate-400">{list.length} คน</span>
                </div>
                {list.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">ยังไม่มีรายชื่อเวร</p>
                ) : (
                  <ul className="space-y-1.5">
                    {list.map((s) => {
                      const missed = missedCountByStudent.get(s.id) || 0;
                      return (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() => setStatsStudent(s)}
                            aria-label={`ดูสถิติการทำเวรของ ${getStudentShortName(s)}`}
                            className="w-full text-left text-sm text-slate-800 dark:text-slate-100 flex items-center justify-between gap-2 bg-white/80 hover:bg-sky-50/90 hover:text-sky-800 dark:bg-slate-800/80 dark:hover:bg-sky-950/70 dark:hover:text-sky-200 rounded-xl px-2.5 py-1.5 min-h-[36px] transition-colors cursor-pointer group"
                          >
                            <span className="truncate">
                              <span className="font-money text-xs text-slate-500 dark:text-slate-400 mr-1.5">
                                {String(s.number).padStart(2, '0')}
                              </span>
                              <span className="group-hover:underline underline-offset-2">
                                {s.firstName}
                                {s.nickname ? ` (${s.nickname})` : ''}
                              </span>
                            </span>
                            {missed > 0 && (
                              <span className="text-[11px] font-money font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                                ขาด {missed}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Treasurer Daily Check-in Panel */}
      {isTreasurer && (
        <section className="rounded-2xl glass-card-pink p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-pink-50 text-pink-600 dark:bg-pink-950/60 dark:text-pink-400 flex items-center justify-center shrink-0">
                <CalendarCheck2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">เช็คชื่อเวรรายวัน (เหรัญญิก)</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  เลือกวันที่เพื่อเช็คชื่อ · กดที่ชื่อนักเรียนเพื่อดูสถิติการทำเวรและค่าปรับย้อนหลังก่อนปรับ
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={checkDate}
                onChange={(e) => setCheckDate(e.target.value)}
                aria-label="เลือกวันที่เช็คชื่อเวร"
                className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 focus:border-sky-500 outline-none text-sm font-money"
              />
              <button
                type="button"
                onClick={() => setShowAllForCheck((v) => !v)}
                className={`min-h-[42px] px-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                  showAllForCheck
                    ? 'bg-sky-600 border-sky-600 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 dark:bg-slate-800/90 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {showAllForCheck
                  ? 'กำลังแสดงทุกคน'
                  : `เฉพาะเวร${DUTY_DAY_LABELS[selectedDayOfWeek as DutyDay]}`}
              </button>
            </div>
          </div>

          {checkInStudents.length === 0 ? (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-5 text-center text-sm text-slate-500 dark:text-slate-400">
              ไม่มีนักเรียนประจำเวร{DUTY_DAY_LABELS[selectedDayOfWeek as DutyDay]} — กดปุ่มเพื่อแสดงรายชื่อทุกคนได้
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-2xl overflow-hidden">
              {checkInStudents.map((student) => {
                const existing = recordsOnCheckDate.get(student.id);
                const defaultFine = getEffectiveFineForStudent(student, settings);
                const fineInputVal =
                  fineOverrides[student.id] !== undefined
                    ? fineOverrides[student.id]
                    : String(existing?.fineAmount || defaultFine);

                return (
                  <div
                    key={student.id}
                    className="p-3.5 bg-white dark:bg-slate-900/75 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-sky-50 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300 font-money font-bold text-xs flex items-center justify-center shrink-0">
                        {String(student.number).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setStatsStudent(student)}
                          aria-label={`ดูสถิติการทำเวรของ ${getStudentShortName(student)}`}
                          className="text-left text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 dark:hover:text-sky-300 inline-flex items-center gap-1.5 max-w-full cursor-pointer group"
                        >
                          <span className="truncate group-hover:underline underline-offset-2">
                            {getStudentShortName(student)}
                            {student.nickname ? ` (${student.nickname})` : ''}
                          </span>
                          <BarChart2 className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 shrink-0 opacity-75 group-hover:opacity-100" />
                        </button>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {existing
                            ? existing.status === 'done'
                              ? 'บันทึกแล้ว: ทำเวรแล้ว'
                              : existing.status === 'missed'
                              ? `บันทึกแล้ว: ขาดเวร (ค่าปรับ ${formatMoney(existing.fineAmount)})`
                              : 'บันทึกแล้ว: สลับเวร'
                            : 'ยังไม่ได้เช็คชื่อวันนี้'}
                          {(missedCountByStudent.get(student.id) || 0) > 0 && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="text-rose-600 dark:text-rose-400 font-medium font-money">
                                ขาดเวรสะสม {missedCountByStudent.get(student.id)} ครั้ง
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5">
                        <label
                          htmlFor={`fine-input-${student.id}`}
                          className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap"
                        >
                          ค่าปรับ:
                        </label>
                        <input
                          id={`fine-input-${student.id}`}
                          type="number"
                          min={0}
                          value={fineInputVal}
                          onChange={(e) =>
                            setFineOverrides((prev) => ({ ...prev, [student.id]: e.target.value }))
                          }
                          className="w-20 min-h-[38px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-money text-right"
                        />
                      </div>

                      <select
                        aria-label={`เลือกเพื่อนที่สลับเวรกับ ${student.firstName}`}
                        value={swapTargets[student.id] || ''}
                        onChange={(e) =>
                          setSwapTargets((prev) => ({ ...prev, [student.id]: e.target.value }))
                        }
                        className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 max-w-[140px]"
                      >
                        <option value="">สลับกับ...</option>
                        {students
                          .filter((x) => x.id !== student.id)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.number}. {x.firstName}
                            </option>
                          ))}
                      </select>

                      <button
                        type="button"
                        disabled={checkingStudentId === student.id}
                        onClick={() => handleMarkAttendance(student, 'done')}
                        className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          existing?.status === 'done'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60'
                        }`}
                      >
                        ทำเวรแล้ว
                      </button>
                      <button
                        type="button"
                        disabled={checkingStudentId === student.id}
                        onClick={() => handleMarkAttendance(student, 'missed')}
                        className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          existing?.status === 'missed'
                            ? 'bg-rose-600 text-white'
                            : 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300 dark:hover:bg-rose-900/60'
                        }`}
                      >
                        ขาดเวร
                      </button>
                      <button
                        type="button"
                        disabled={checkingStudentId === student.id}
                        onClick={() => handleMarkAttendance(student, 'swapped')}
                        className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          existing?.status === 'swapped'
                            ? 'bg-sky-600 text-white'
                            : 'bg-sky-50 text-sky-700 hover:bg-sky-100 dark:bg-sky-950/60 dark:text-sky-300 dark:hover:bg-sky-900/60'
                        }`}
                      >
                        สลับเวร
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Duty History & Fine Payments */}
      <section className="rounded-2xl glass-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-sky-100/80 dark:border-slate-800 bg-gradient-to-r from-sky-50/40 via-white/60 to-pink-50/40 dark:from-sky-950/35 dark:via-slate-900/70 dark:to-pink-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
              ประวัติการทำเวรและค่าปรับ
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              ตรวจสอบย้อนหลัง แจ้งชำระค่าปรับพร้อมแนบสลิป หรือแก้ไขประวัติเวร
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-xl">
            {[
              { id: 'all', label: `ทั้งหมด (${dutyRecords.length})` },
              {
                id: 'unpaid',
                label: `ค้างชำระ (${
                  dutyRecords.filter((r) => r.status === 'missed' && r.fineStatus === 'unpaid').length
                })`,
              },
              {
                id: 'pending',
                label: `รอตรวจ (${
                  dutyRecords.filter((r) => r.status === 'missed' && r.fineStatus === 'pending').length
                })`,
              },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setHistoryFilter(f.id as typeof historyFilter)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  historyFilter === f.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-50'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            ยังไม่มีประวัติการเช็คชื่อเวรในหมวดนี้
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredHistory.map((rec) => {
              const student = studentMap.get(rec.studentId);
              return (
                <div
                  key={rec.id}
                  className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-sky-50/25 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-money font-medium text-slate-700 dark:text-slate-200">
                        {formatThaiBuddhistDate(rec.date)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{DUTY_DAY_LABELS[rec.dayOfWeek as DutyDay]}</span>
                      <span aria-hidden="true">·</span>
                      {rec.status === 'done' && (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">ทำเวรแล้ว</span>
                      )}
                      {rec.status === 'swapped' && (
                        <span className="text-sky-700 dark:text-sky-400 font-semibold">สลับเวร</span>
                      )}
                      {rec.status === 'missed' && (
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                          ขาดเวร · ค่าปรับ <span className="font-money">{formatMoney(rec.fineAmount)}</span>
                        </span>
                      )}
                    </div>
                    {student ? (
                      <button
                        type="button"
                        onClick={() => setStatsStudent(student)}
                        aria-label={`ดูสถิติการทำเวรของ ${getStudentShortName(student)}`}
                        className="text-left text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 dark:hover:text-sky-300 inline-flex items-center gap-1.5 cursor-pointer group"
                      >
                        <span className="group-hover:underline underline-offset-2">
                          เลขที่ {student.number} {getStudentShortName(student)}
                        </span>
                        <BarChart2 className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 shrink-0 opacity-70 group-hover:opacity-100" />
                      </button>
                    ) : (
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">ไม่พบข้อมูลนักเรียน</p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 text-xs">
                      {rec.status === 'missed' && rec.fineStatus === 'unpaid' && (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                          <XCircle className="w-3.5 h-3.5" /> ค้างชำระค่าปรับ
                        </span>
                      )}
                      {rec.status === 'missed' && rec.fineStatus === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                          <Clock className="w-3.5 h-3.5" /> รอเหรัญญิกตรวจสลิปค่าปรับ
                        </span>
                      )}
                      {rec.status === 'missed' && rec.fineStatus === 'paid' && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> ชำระค่าปรับแล้ว
                        </span>
                      )}
                      {rec.note && <span className="text-slate-500 dark:text-slate-400">หมายเหตุ: {rec.note}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {(rec.slipDataUrl || rec.driveFileUrl) && (
                      <button
                        type="button"
                        onClick={() =>
                          onViewProof(
                            `สลิปค่าปรับเวร — ${student ? getStudentShortName(student) : ''}`,
                            rec.slipDataUrl === LAZY_SLIP_MARKER
                              ? `lazy:duty:${rec.id}`
                              : rec.slipDataUrl || undefined,
                            rec.driveFileUrl || undefined,
                            `${formatThaiBuddhistDate(rec.date)} · ${formatMoney(rec.fineAmount)}`,
                          )
                        }
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" /> ดูสลิป
                      </button>
                    )}

                    {rec.status === 'missed' && rec.fineStatus === 'unpaid' && (
                      <button
                        type="button"
                        onClick={() => setPayingRecord(rec)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" /> แจ้งชำระค่าปรับ
                      </button>
                    )}

                    {rec.status === 'missed' && rec.fineStatus === 'pending' && isTreasurer && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleApproveFine(rec)}
                          className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          อนุมัติค่าปรับ
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRejectFine(rec)}
                          className="min-h-[38px] px-3 rounded-xl border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-semibold cursor-pointer"
                        >
                          ปฏิเสธ
                        </button>
                      </>
                    )}

                    {isTreasurer && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(rec)}
                          aria-label={`แก้ไขประวัติเวรของ ${student?.firstName || ''}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-sky-950/60 hover:text-sky-700 dark:hover:text-sky-300 cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingRecord(rec)}
                          aria-label={`ลบประวัติเวรของ ${student?.firstName || ''}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Swap Duty Days Modal */}
      <Modal
        open={swapModalOpen}
        onClose={() => setSwapModalOpen(false)}
        title="สลับวันเวรระหว่างนักเรียน"
        subtitle="ระบบจะสลับวันทำเวรประจำสัปดาห์ของนักเรียนทั้งสองคนให้อัตโนมัติ"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSwapDutyDays} className="space-y-4">
          <div>
            <label htmlFor="swap-student-a" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              นักเรียนคนที่ 1
            </label>
            <select
              id="swap-student-a"
              required
              value={swapStudentA}
              onChange={(e) => setSwapStudentA(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="">-- เลือกนักเรียน --</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  เลขที่ {s.number} {s.firstName} {s.lastName} ({DUTY_DAY_LABELS[s.dutyDay]})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="swap-student-b" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              นักเรียนคนที่ 2
            </label>
            <select
              id="swap-student-b"
              required
              value={swapStudentB}
              onChange={(e) => setSwapStudentB(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="">-- เลือกนักเรียน --</option>
              {students
                .filter((s) => s.id !== swapStudentA)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    เลขที่ {s.number} {s.firstName} {s.lastName} ({DUTY_DAY_LABELS[s.dutyDay]})
                  </option>
                ))}
            </select>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setSwapModalOpen(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={swappingBusy}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {swappingBusy ? 'กำลังสลับ...' : 'ยืนยันสลับวันเวร'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Duty History Modal */}
      <Modal
        open={Boolean(editingRecord)}
        onClose={() => setEditingRecord(null)}
        title="แก้ไขประวัติเวรย้อนหลัง"
        subtitle={
          editingRecord
            ? `${formatThaiBuddhistDate(editingRecord.date)} · ${
                studentMap.get(editingRecord.studentId)?.firstName || ''
              }`
            : ''
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveEditRecord} className="space-y-4">
          <div>
            <label htmlFor="edit-duty-status" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              สถานะเวร
            </label>
            <select
              id="edit-duty-status"
              value={editForm.status}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, status: e.target.value as DutyRecord['status'] }))
              }
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
            >
              <option value="done">ทำเวรแล้ว</option>
              <option value="missed">ขาดเวร</option>
              <option value="swapped">สลับเวร</option>
            </select>
          </div>

          {editForm.status === 'missed' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-fine-amount" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  ยอดค่าปรับ (บาท)
                </label>
                <input
                  id="edit-fine-amount"
                  type="number"
                  min={0}
                  value={editForm.fineAmount}
                  onChange={(e) => setEditForm((f) => ({ ...f, fineAmount: e.target.value }))}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm font-money"
                />
              </div>
              <div>
                <label htmlFor="edit-fine-status" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  สถานะค่าปรับ
                </label>
                <select
                  id="edit-fine-status"
                  value={editForm.fineStatus}
                  onChange={(e) =>
                    setEditForm((f) => ({
                      ...f,
                      fineStatus: e.target.value as DutyRecord['fineStatus'],
                    }))
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="unpaid">ค้างชำระ</option>
                  <option value="pending">รอตรวจสอบ</option>
                  <option value="paid">ชำระแล้ว</option>
                </select>
              </div>
            </div>
          )}

          <div>
            <label htmlFor="edit-duty-note" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              หมายเหตุ
            </label>
            <input
              id="edit-duty-note"
              type="text"
              maxLength={300}
              value={editForm.note}
              onChange={(e) => setEditForm((f) => ({ ...f, note: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setEditingRecord(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingEdit ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Pay Duty Fine Slip Modal */}
      <PaymentSlipModal
        open={Boolean(payingRecord)}
        onClose={() => setPayingRecord(null)}
        title="แจ้งชำระค่าปรับเวร"
        itemLabel={
          payingRecord ? `ค่าปรับขาดเวรวันที่ ${formatThaiBuddhistDate(payingRecord.date)}` : ''
        }
        amount={payingRecord?.fineAmount || 0}
        student={payingRecord ? studentMap.get(payingRecord.studentId) || null : null}
        settings={settings}
        submitting={submittingFinePayment}
        onSubmit={handleSubmitFinePayment}
      />

      {/* Delete Duty Record Confirm Modal */}
      <ConfirmModal
        open={Boolean(deletingRecord)}
        onClose={() => setDeletingRecord(null)}
        onConfirm={handleDeleteRecord}
        loading={deletingBusy}
        title="ยืนยันลบประวัติเวร"
        description={`ต้องการลบประวัติเวรวันที่ ${
          deletingRecord ? formatThaiBuddhistDate(deletingRecord.date) : ''
        } ของ ${
          deletingRecord ? studentMap.get(deletingRecord.studentId)?.firstName || '' : ''
        } หรือไม่?`}
        confirmLabel="ลบประวัติเวร"
      />

      {/* Per-student Duty Statistics Modal */}
      <StudentDutyStatsModal
        student={statsStudent}
        dutyRecords={dutyRecords}
        settings={settings}
        referenceDate={checkDate}
        studentMap={studentMap}
        onClose={() => setStatsStudent(null)}
        onViewProof={onViewProof}
      />
    </div>
  );
}
