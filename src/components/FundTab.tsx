import React, { useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  FolderCheck,
  Lock,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  Unlock,
  XCircle,
} from 'lucide-react';
import {
  ClassroomSettings,
  FundPayment,
  FundRound,
  Student,
} from '../types/models';
import {
  computeRoundProgress,
  formatMoney,
  getStudentShortName,
  partitionFundRounds,
} from '../utils/finance';
import { formatThaiBuddhistDate, getTodayIsoDate } from '../utils/formatting';
import { uploadFundSlipToDrive } from '../services/driveService';
import {
  deleteFundRoundAndPayments,
  fetchCanonicalPaymentSlip,
  LAZY_SLIP_MARKER,
  updateFundRoundStatus,
  upsertFundPayment,
  upsertFundRound,
} from '../services/firestoreService';
import { ConfirmModal, Modal } from './CommonModals';
import { PaymentSlipModal, PaymentSubmissionPayload } from './PaymentSlipModal';

const ROUND_CATEGORIES = [
  'ค่าห้องประจำเดือน',
  'กิจกรรมห้องเรียน',
  'ค่าเอกสาร/ชีท',
  'อุปกรณ์ทำความสะอาด',
  'ของขวัญ/งานโรงเรียน',
  'อื่นๆ',
];

interface FundTabProps {
  settings: ClassroomSettings;
  students: Student[];
  rounds: FundRound[];
  payments: FundPayment[];
  isTreasurer: boolean;
  driveAccessToken: string | null;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onViewProof: (
    title: string,
    imageUrl?: string,
    driveUrl?: string,
    subtitle?: string,
  ) => void;
  onGoToHistory?: () => void;
}

export function FundTab({
  settings,
  students,
  rounds,
  payments,
  isTreasurer,
  driveAccessToken,
  onNotify,
  onViewProof,
  onGoToHistory,
}: FundTabProps) {
  const [selectedRoundId, setSelectedRoundId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'pending' | 'unpaid'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Round Create/Edit Modal state
  const [roundModalOpen, setRoundModalOpen] = useState(false);
  const [editingRound, setEditingRound] = useState<FundRound | null>(null);
  const [roundForm, setRoundForm] = useState({
    title: '',
    amountPerStudent: '100',
    dueDate: getTodayIsoDate(),
    category: ROUND_CATEGORIES[0],
    description: '',
  });
  const [savingRound, setSavingRound] = useState(false);

  // Delete Round Confirm
  const [deletingRound, setDeletingRound] = useState<FundRound | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Payment Submission Modal
  const [payingStudent, setPayingStudent] = useState<Student | null>(null);
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Reject Reason Modal
  const [rejectingPayment, setRejectingPayment] = useState<{
    payment: FundPayment;
    student: Student;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const { activeRounds, completedRounds } = useMemo(
    () => partitionFundRounds(rounds, students, payments),
    [rounds, students, payments],
  );

  const activeRound = useMemo(() => {
    if (activeRounds.length === 0) return null;
    const found = activeRounds.find((r) => r.id === selectedRoundId);
    if (found) return found;
    return activeRounds[0];
  }, [activeRounds, selectedRoundId]);

  const progress = useMemo(() => {
    if (!activeRound) return null;
    return computeRoundProgress(activeRound, students, payments);
  }, [activeRound, students, payments]);

  const filteredStudents = useMemo(() => {
    if (!activeRound || !progress) return [];
    const q = searchQuery.trim().toLowerCase();

    return students.filter((s) => {
      const p = progress.paymentByStudent.get(s.id);
      const effectiveStatus =
        p?.status === 'approved'
          ? 'paid'
          : p?.status === 'pending'
          ? 'pending'
          : 'unpaid';

      if (statusFilter !== 'all' && effectiveStatus !== statusFilter) return false;
      if (!q) return true;
      const haystack = `${s.number} ${s.prefix} ${s.firstName} ${s.lastName} ${s.nickname}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [activeRound, progress, students, statusFilter, searchQuery]);

  const openCreateRound = () => {
    setEditingRound(null);
    setRoundForm({
      title: '',
      amountPerStudent: '100',
      dueDate: getTodayIsoDate(),
      category: ROUND_CATEGORIES[0],
      description: '',
    });
    setRoundModalOpen(true);
  };

  const openEditRound = (round: FundRound) => {
    setEditingRound(round);
    setRoundForm({
      title: round.title,
      amountPerStudent: String(round.amountPerStudent),
      dueDate: round.dueDate,
      category: round.category,
      description: round.description,
    });
    setRoundModalOpen(true);
  };

  const handleSaveRound = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(roundForm.amountPerStudent);
    if (!roundForm.title.trim()) {
      onNotify('error', 'กรุณากรอกชื่อรอบเก็บเงิน');
      return;
    }
    if (Number.isNaN(amountNum) || amountNum <= 0) {
      onNotify('error', 'จำนวนเงินต่อคนต้องมากกว่า 0 บาท');
      return;
    }

    setSavingRound(true);
    try {
      const id = await upsertFundRound(
        {
          title: roundForm.title.trim(),
          amountPerStudent: amountNum,
          dueDate: roundForm.dueDate,
          category: roundForm.category,
          description: roundForm.description.trim(),
          status: editingRound?.status || 'open',
        },
        editingRound || undefined,
      );
      setSelectedRoundId(id);
      setRoundModalOpen(false);
      onNotify('success', editingRound ? 'แก้ไขรอบเก็บเงินเรียบร้อยแล้ว' : 'สร้างรอบเก็บเงินใหม่เรียบร้อยแล้ว');
    } catch {
      onNotify('error', 'ไม่สามารถบันทึกรอบเก็บเงินได้ กรุณาลองใหม่');
    } finally {
      setSavingRound(false);
    }
  };

  const handleConfirmDeleteRound = async () => {
    if (!deletingRound) return;
    setDeletingBusy(true);
    try {
      const roundPayments = payments.filter((p) => p.roundId === deletingRound.id);
      await deleteFundRoundAndPayments(deletingRound.id, roundPayments);
      setDeletingRound(null);
      setSelectedRoundId('');
      onNotify('success', `ลบรอบเก็บเงิน "${deletingRound.title}" เรียบร้อยแล้ว`);
    } catch {
      onNotify('error', 'ไม่สามารถลบรอบเก็บเงินได้');
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleToggleRoundStatus = async (round: FundRound) => {
    const nextStatus = round.status === 'open' ? 'closed' : 'open';
    try {
      await updateFundRoundStatus(round.id, nextStatus);
      if (nextStatus === 'closed') {
        setSelectedRoundId('');
      }
      onNotify(
        'success',
        nextStatus === 'closed'
          ? `ปิดรอบ "${round.title}" และย้ายไปหน้าประวัติการเก็บเงินแล้ว`
          : 'เปิดรอบเก็บเงินอีกครั้งแล้ว',
      );
    } catch {
      onNotify('error', 'ไม่สามารถเปลี่ยนสถานะรอบเก็บเงินได้');
    }
  };

  const handleSubmitPayment = async (payload: PaymentSubmissionPayload) => {
    if (!activeRound || !payingStudent) return;
    setSubmittingPayment(true);
    try {
      const paymentId = `${activeRound.id}_${payingStudent.id}`;
      let slipDataUrl = payload.slipDataUrl;
      let driveFileId = '';
      let driveFileUrl = '';
      let driveFileName = '';

      // If Google Drive is connected and slip attached, upload directly into organized Drive folders and clear Firestore slip!
      if (driveAccessToken && slipDataUrl) {
        try {
          const uploaded = await uploadFundSlipToDrive({
            accessToken: driveAccessToken,
            rootFolderId: settings.driveFolderId,
            classroomName: settings.classroomName,
            studentNumber: payingStudent.number,
            studentName: `${payingStudent.firstName} ${payingStudent.lastName}`,
            roundTitle: activeRound.title,
            roundDueDate: activeRound.dueDate,
            paymentDate: payload.transferDateTime.slice(0, 10),
            amount: activeRound.amountPerStudent,
            slipDataUrl,
          });
          driveFileId = uploaded.id;
          driveFileUrl = uploaded.webViewLink;
          driveFileName = uploaded.name;
          slipDataUrl = ''; // Immediately clear slip image from Firestore to save quota & storage
        } catch (driveErr) {
          onNotify(
            'info',
            `อัปโหลดสลิปขึ้น Google Drive ไม่สำเร็จ (${
              driveErr instanceof Error ? driveErr.message : 'ข้อผิดพลาด'
            }) ระบบจึงบันทึกสลิปไว้ใน Firestore ชั่วคราว`,
          );
        }
      }

      await upsertFundPayment(paymentId, {
        roundId: activeRound.id,
        studentId: payingStudent.id,
        amount: activeRound.amountPerStudent,
        status: 'pending',
        paymentMethod: payload.paymentMethod,
        payerAccountType: payload.payerAccountType,
        payerAccountName: payload.payerAccountName,
        transferDateTime: payload.transferDateTime,
        slipDataUrl,
        driveFileId,
        driveFileUrl,
        driveFileName,
        rejectReason: '',
        submittedAt: new Date().toISOString(),
        reviewedAt: '',
      });

      setPayingStudent(null);
      onNotify(
        'success',
        driveFileId
          ? 'ส่งแจ้งโอนเงินและอัปโหลดสลิปเข้า Google Drive เรียบร้อยแล้ว รอเหรัญญิกตรวจสอบ'
          : 'ส่งแจ้งชำระเงินเรียบร้อยแล้ว รอเหรัญญิกตรวจสอบ',
      );
    } catch {
      onNotify('error', 'ส่งแจ้งชำระเงินไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleApprovePayment = async (payment: FundPayment, student: Student) => {
    if (!activeRound) return;
    setReviewingId(payment.id);
    try {
      let slipDataUrl = payment.slipDataUrl;
      let driveFileId = payment.driveFileId;
      let driveFileUrl = payment.driveFileUrl;
      let driveFileName = payment.driveFileName;

      // Upload slip to organized Google Drive folder on approval if token available & slip still in Firestore
      if (driveAccessToken && slipDataUrl && !driveFileId) {
        try {
          const resolvedSlip =
            slipDataUrl === LAZY_SLIP_MARKER
              ? await fetchCanonicalPaymentSlip(payment.id)
              : slipDataUrl;
          if (resolvedSlip && resolvedSlip.startsWith('data:image/')) {
            const uploaded = await uploadFundSlipToDrive({
              accessToken: driveAccessToken,
              rootFolderId: settings.driveFolderId,
              classroomName: settings.classroomName,
              studentNumber: student.number,
              studentName: `${student.firstName} ${student.lastName}`,
              roundTitle: activeRound.title,
              roundDueDate: activeRound.dueDate,
              paymentDate: (payment.transferDateTime || payment.submittedAt).slice(0, 10),
              amount: payment.amount,
              slipDataUrl: resolvedSlip,
            });
            driveFileId = uploaded.id;
            driveFileUrl = uploaded.webViewLink;
            driveFileName = uploaded.name;
            slipDataUrl = ''; // Immediately remove slip image from Firestore to save quota/space
          }
        } catch (driveErr) {
          onNotify(
            'info',
            `อนุมัติสำเร็จ แต่ไม่สามารถย้ายสลิปเข้า Drive ได้: ${
              driveErr instanceof Error ? driveErr.message : ''
            }`,
          );
        }
      }

      await upsertFundPayment(payment.id, {
        ...payment,
        status: 'approved',
        slipDataUrl,
        driveFileId,
        driveFileUrl,
        driveFileName,
        rejectReason: '',
        reviewedAt: new Date().toISOString(),
      });

      // Check if round just hit 100% collected!
      const updatedPayments = payments.map((p) =>
        p.id === payment.id ? { ...p, status: 'approved' as const } : p,
      );
      if (!updatedPayments.some((p) => p.id === payment.id)) {
        updatedPayments.push({ ...payment, status: 'approved' });
      }
      const nextProgress = computeRoundProgress(activeRound, students, updatedPayments);
      if (nextProgress.isFullyCollected && activeRound.status === 'open') {
        await updateFundRoundStatus(activeRound.id, 'closed');
        setSelectedRoundId('');
        confetti({
          particleCount: 110,
          spread: 75,
          origin: { y: 0.6 },
          colors: ['#0284c7', '#38bdf8', '#ec4899', '#f472b6', '#10b981'],
        });
        onNotify(
          'success',
          `อนุมัติเรียบร้อย! เก็บเงินรอบ "${activeRound.title}" ครบ 100% และย้ายไปหน้าประวัติการเก็บเงินแล้ว`,
        );
      } else {
        onNotify(
          'success',
          driveFileId && !slipDataUrl
            ? `อนุมัติสลิปของ ${student.firstName} และย้ายสลิปเข้า Google Drive เรียบร้อยแล้ว`
            : `อนุมัติการชำระเงินของ ${student.firstName} เรียบร้อยแล้ว`,
        );
      }
    } catch {
      onNotify('error', 'ไม่สามารถอนุมัติรายการได้');
    } finally {
      setReviewingId(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingPayment) return;
    setReviewingId(rejectingPayment.payment.id);
    try {
      await upsertFundPayment(rejectingPayment.payment.id, {
        ...rejectingPayment.payment,
        status: 'rejected',
        rejectReason: rejectReason.trim() || 'สลิปไม่ชัดเจนหรือยอดไม่ตรง กรุณาแจ้งโอนใหม่',
        reviewedAt: new Date().toISOString(),
      });
      setRejectingPayment(null);
      setRejectReason('');
      onNotify('info', `ปฏิเสธสลิปของ ${rejectingPayment.student.firstName} แล้ว`);
    } catch {
      onNotify('error', 'ไม่สามารถปฏิเสธสลิปได้');
    } finally {
      setReviewingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Round Selector Header */}
      <div className="rounded-2xl glass-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">รอบเก็บเงินที่กำลังดำเนินการ</h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              เลือกรอบเก็บเงินเพื่อตรวจสอบสถานะหรือแจ้งชำระเงิน · รอบที่เก็บครบแล้วจะย้ายไปหน้าประวัติอัตโนมัติ
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {completedRounds.length > 0 && onGoToHistory && (
              <button
                type="button"
                onClick={onGoToHistory}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-sky-200 dark:border-sky-700/60 text-sky-800 dark:text-sky-200 hover:bg-sky-50 dark:hover:bg-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <FolderCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                ดูรอบที่เก็บครบแล้ว ({completedRounds.length})
              </button>
            )}
            {isTreasurer && (
              <button
                type="button"
                onClick={openCreateRound}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-pink-500 text-white text-sm font-semibold inline-flex items-center gap-2 hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                สร้างรอบเก็บเงิน
              </button>
            )}
          </div>
        </div>

        {activeRounds.length === 0 ? (
          completedRounds.length > 0 ? (
            <div className="rounded-2xl bg-gradient-to-r from-sky-50/75 via-white to-pink-50/70 dark:from-slate-800/80 dark:via-slate-900/90 dark:to-slate-800/80 border border-sky-100 dark:border-slate-700 p-7 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 to-sky-500 text-white flex items-center justify-center mx-auto shadow-sm">
                <FolderCheck className="w-5 h-5" />
              </div>
              <p className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                เก็บเงินครบทุกรอบแล้ว!
              </p>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                รอบเก็บเงินที่ครบแล้วทั้งหมด {completedRounds.length} รอบ ถูกย้ายไปจัดเก็บเป็นโฟลเดอร์ไว้ในหน้าประวัติการเก็บเงินเรียบร้อยแล้ว
              </p>
              {onGoToHistory && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={onGoToHistory}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-pink-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:opacity-95 cursor-pointer"
                  >
                    ไปดูในหน้าประวัติการเก็บเงิน
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-sky-50/50 dark:bg-slate-800/60 border border-dashed border-sky-200 dark:border-slate-700 p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">ยังไม่มีรอบเก็บเงินกองกลาง</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isTreasurer
                  ? 'กดปุ่ม "สร้างรอบเก็บเงิน" ด้านบนเพื่อเริ่มต้นเก็บเงินรอบแรก'
                  : 'รอเหรัญญิกสร้างรอบเก็บเงินใหม่'}
              </p>
            </div>
          )
        ) : (
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {activeRounds.map((r) => {
              const p = computeRoundProgress(r, students, payments);
              const isSelected = activeRound?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRoundId(r.id)}
                  className={`min-w-[228px] max-w-[276px] text-left rounded-2xl p-3.5 border transition-all shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-gradient-to-br from-sky-50 via-white to-pink-50 dark:from-sky-950/70 dark:via-slate-900 dark:to-pink-950/50 border-sky-400 dark:border-sky-400/70 shadow-[0_8px_22px_-12px_rgba(236,72,153,0.32)] ring-1 ring-pink-200/70 dark:ring-pink-400/30'
                      : 'bg-white/80 dark:bg-slate-800/70 border-sky-100/90 dark:border-slate-700/80 hover:border-pink-200 dark:hover:border-sky-500/50 hover:bg-white dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400 truncate">{r.category}</span>
                    <span className="text-xs font-medium text-sky-700 dark:text-sky-300 whitespace-nowrap">
                      กำลังเปิดรับ
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100 truncate">{r.title}</p>
                  <div className="mt-2 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-money font-semibold text-sky-700 dark:text-sky-300">
                      {formatMoney(r.amountPerStudent)}/คน
                    </span>
                    <span className="font-money">
                      {p.paidCount}/{p.totalStudents} ({p.percentage}%)
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Active Round Details & Student Status List */}
      {activeRound && progress && (
        <div className="rounded-2xl glass-card overflow-hidden">
          {/* Round Summary Bar */}
          <div className="p-4 sm:p-5 border-b border-sky-100/80 dark:border-slate-800 bg-gradient-to-r from-sky-50/45 via-white/60 to-pink-50/45 dark:from-slate-800/60 dark:via-slate-900/70 dark:to-slate-800/60 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>{activeRound.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>ครบกำหนด {formatThaiBuddhistDate(activeRound.dueDate)}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      activeRound.status === 'closed'
                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                        : 'text-sky-700 dark:text-sky-300 font-semibold'
                    }
                  >
                    {activeRound.status === 'closed' ? 'ปิดรอบแล้ว' : 'เปิดรับชำระเงิน'}
                  </span>
                </div>
                <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">{activeRound.title}</h3>
                {activeRound.description && (
                  <p className="text-sm text-slate-600 dark:text-slate-300">{activeRound.description}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="text-right mr-2">
                  <span className="block text-xs text-slate-500 dark:text-slate-400">ยอดเก็บต่อคน</span>
                  <span className="text-lg font-bold font-money text-sky-700 dark:text-sky-300">
                    {formatMoney(activeRound.amountPerStudent)}
                  </span>
                </div>

                {isTreasurer && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleToggleRoundStatus(activeRound)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {activeRound.status === 'open' ? (
                        <>
                          <Lock className="w-3.5 h-3.5" /> ปิดรอบ
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3.5 h-3.5" /> เปิดรอบ
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditRound(activeRound)}
                      aria-label={`แก้ไขรอบ ${activeRound.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-slate-800 hover:text-sky-700 dark:hover:text-sky-300 cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingRound(activeRound)}
                      aria-label={`ลบรอบ ${activeRound.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span>
                  เก็บครบแล้ว{' '}
                  <strong className="font-money text-emerald-700 dark:text-emerald-400">{progress.paidCount}</strong> /{' '}
                  <strong className="font-money text-slate-900 dark:text-slate-100">{progress.totalStudents}</strong> คน · รอตรวจ{' '}
                  <strong className="font-money text-amber-700 dark:text-amber-300">{progress.pendingCount}</strong> ·
                  ยังไม่จ่าย <strong className="font-money text-rose-600 dark:text-rose-400">{progress.unpaidCount}</strong>
                </span>
                <span className="font-money font-bold text-sky-700 dark:text-sky-300">{progress.percentage}%</span>
              </div>
              <div className="h-3 w-full rounded-full bg-gradient-to-r from-sky-100/80 to-pink-100/80 dark:from-slate-800 dark:to-slate-800 overflow-hidden p-0.5">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 via-sky-400 to-pink-500 transition-all duration-300"
                  style={{ width: `${progress.percentage}%` }}
                />
              </div>
            </div>

            {/* Filter & Search Toolbar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-1 p-1 bg-sky-50/90 dark:bg-slate-800/90 border border-sky-100 dark:border-slate-700 rounded-xl overflow-x-auto">
                {[
                  { id: 'all', label: `ทั้งหมด (${progress.totalStudents})` },
                  { id: 'paid', label: `จ่ายแล้ว (${progress.paidCount})` },
                  { id: 'pending', label: `รอตรวจสอบ (${progress.pendingCount})` },
                  { id: 'unpaid', label: `ยังไม่จ่าย (${progress.unpaidCount})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id as typeof statusFilter)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      statusFilter === f.id
                        ? 'bg-white dark:bg-slate-700 text-sky-800 dark:text-sky-100 shadow-xs ring-1 ring-pink-200/60 dark:ring-sky-400/35 font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="relative sm:w-64">
                <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหาเลขที่ หรือชื่อนักเรียน..."
                  aria-label="ค้นหานักเรียนในรอบเก็บเงิน"
                  className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm"
                />
              </div>
            </div>
          </div>

          {/* Student List */}
          {students.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              ยังไม่มีรายชื่อนักเรียนในระบบ กรุณาเพิ่มนักเรียนในแท็บ "รายชื่อนักเรียน"
            </div>
          ) : filteredStudents.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              ไม่พบนักเรียนตามตัวกรองที่เลือก
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/90">
              {filteredStudents.map((student) => {
                const payment = progress.paymentByStudent.get(student.id);
                const status = payment?.status;

                return (
                  <div
                    key={student.id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-sky-50/30 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-100 to-pink-100/80 dark:from-sky-500/20 dark:to-pink-500/20 text-sky-800 dark:text-sky-200 font-money font-bold text-sm flex items-center justify-center shrink-0 ring-1 ring-white dark:ring-sky-400/25">
                        {String(student.number).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {getStudentShortName(student)}
                          {student.nickname && (
                            <span className="text-slate-500 dark:text-slate-400 font-normal"> ({student.nickname})</span>
                          )}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs mt-0.5">
                          {status === 'approved' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              จ่ายแล้ว
                            </span>
                          )}
                          {status === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
                              <Clock className="w-3.5 h-3.5" />
                              รอตรวจสอบ
                            </span>
                          )}
                          {(!status || status === 'rejected') && (
                            <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                              <XCircle className="w-3.5 h-3.5" />
                              {status === 'rejected' ? 'สลิปถูกปฏิเสธ (ยังไม่จ่าย)' : 'ยังไม่จ่าย'}
                            </span>
                          )}
                          {payment && (
                            <>
                              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">
                                {payment.paymentMethod === 'promptpay' ? 'พร้อมเพย์' : 'เงินสด'}
                                {payment.payerAccountName ? ` · ${payment.payerAccountName}` : ''}
                              </span>
                            </>
                          )}
                        </div>
                        {status === 'rejected' && payment?.rejectReason && (
                          <p className="text-xs text-rose-600 dark:text-rose-400 mt-0.5">เหตุผล: {payment.rejectReason}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:justify-end shrink-0">
                      {payment && (payment.slipDataUrl || payment.driveFileUrl) && (
                        <button
                          type="button"
                          onClick={() =>
                            onViewProof(
                              `หลักฐานการโอน — ${getStudentShortName(student)}`,
                              payment.slipDataUrl === LAZY_SLIP_MARKER
                                ? `lazy:payment:${payment.id}`
                                : payment.slipDataUrl || undefined,
                              payment.driveFileUrl || undefined,
                              `${activeRound.title} · ${formatMoney(payment.amount)} · ${
                                payment.payerAccountType === 'parent' ? 'บัญชีผู้ปกครอง' : 'บัญชีตัวเอง'
                              }`,
                            )
                          }
                          className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          ดูสลิป
                        </button>
                      )}

                      {status === 'pending' && isTreasurer && payment && (
                        <>
                          <button
                            type="button"
                            disabled={reviewingId === payment.id}
                            onClick={() => handleApprovePayment(payment, student)}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            อนุมัติ
                          </button>
                          <button
                            type="button"
                            disabled={reviewingId === payment.id}
                            onClick={() => {
                              setRejectingPayment({ payment, student });
                              setRejectReason('');
                            }}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            ปฏิเสธ
                          </button>
                        </>
                      )}

                      {(!status || status === 'rejected') && (
                        <button
                          type="button"
                          onClick={() => setPayingStudent(student)}
                          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-pink-500 hover:opacity-95 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs shadow-sky-500/20 cursor-pointer active:scale-[0.98] transition-all"
                        >
                          <Send className="w-3.5 h-3.5" />
                          แจ้งโอนเงิน
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Create/Edit Fund Round Modal */}
      <Modal
        open={roundModalOpen}
        onClose={() => setRoundModalOpen(false)}
        title={editingRound ? 'แก้ไขรอบเก็บเงิน' : 'สร้างรอบเก็บเงินใหม่'}
        subtitle="กำหนดรายละเอียดและยอดเก็บต่อคนสำหรับห้องเรียน"
      >
        <form onSubmit={handleSaveRound} className="space-y-4">
          <div>
            <label htmlFor="round-title" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              ชื่อรอบเก็บเงิน
            </label>
            <input
              id="round-title"
              type="text"
              required
              maxLength={120}
              value={roundForm.title}
              onChange={(e) => setRoundForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="เช่น ค่ากองกลางเดือน ม.ค. 2570"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="round-amount" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                จำนวนเงินต่อคน (บาท)
              </label>
              <input
                id="round-amount"
                type="number"
                min={1}
                step="any"
                required
                value={roundForm.amountPerStudent}
                onChange={(e) => setRoundForm((f) => ({ ...f, amountPerStudent: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="round-due-date" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                วันครบกำหนด
              </label>
              <input
                id="round-due-date"
                type="date"
                required
                value={roundForm.dueDate}
                onChange={(e) => setRoundForm((f) => ({ ...f, dueDate: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm font-money"
              />
            </div>
          </div>

          <div>
            <label htmlFor="round-category" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              หมวดหมู่
            </label>
            <select
              id="round-category"
              value={roundForm.category}
              onChange={(e) => setRoundForm((f) => ({ ...f, category: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm"
            >
              {ROUND_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="round-desc" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              รายละเอียดเพิ่มเติม
            </label>
            <textarea
              id="round-desc"
              rows={3}
              maxLength={500}
              value={roundForm.description}
              onChange={(e) => setRoundForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="ระบุวัตถุประสงค์ในการเก็บเงินรอบนี้..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setRoundModalOpen(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={savingRound}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingRound ? 'กำลังบันทึก...' : editingRound ? 'บันทึกการแก้ไข' : 'สร้างรอบเก็บเงิน'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Payment Submission Modal */}
      <PaymentSlipModal
        open={Boolean(payingStudent && activeRound)}
        onClose={() => setPayingStudent(null)}
        title="แจ้งชำระเงินกองกลาง"
        itemLabel={activeRound?.title || ''}
        amount={activeRound?.amountPerStudent || 0}
        student={payingStudent}
        settings={settings}
        submitting={submittingPayment}
        onSubmit={handleSubmitPayment}
      />

      {/* Reject Slip Reason Modal */}
      <Modal
        open={Boolean(rejectingPayment)}
        onClose={() => setRejectingPayment(null)}
        title="ปฏิเสธสลิปการโอนเงิน"
        subtitle={
          rejectingPayment
            ? `เลขที่ ${rejectingPayment.student.number} ${getStudentShortName(
                rejectingPayment.student,
              )}`
            : ''
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmReject} className="space-y-4">
          <div>
            <label htmlFor="reject-reason-input" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              ระบุเหตุผลที่ปฏิเสธ (นักเรียนจะเห็นข้อความนี้)
            </label>
            <textarea
              id="reject-reason-input"
              rows={3}
              maxLength={300}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="เช่น ยอดโอนไม่ตรง หรือสลิปไม่ชัดเจน"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-rose-400 focus:ring-2 focus:ring-rose-100 dark:focus:ring-rose-500/30 outline-none text-sm"
            />
          </div>
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setRejectingPayment(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold cursor-pointer"
            >
              ยืนยันปฏิเสธสลิป
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Round Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deletingRound)}
        onClose={() => setDeletingRound(null)}
        onConfirm={handleConfirmDeleteRound}
        loading={deletingBusy}
        title="ยืนยันลบรอบเก็บเงิน"
        description={`ต้องการลบรอบเก็บเงิน "${deletingRound?.title || ''}" และข้อมูลการชำระเงินทั้งหมดในรอบนี้หรือไม่? การกระทำนี้ไม่สามารถย้อนกลับได้`}
        confirmLabel="ลบรอบเก็บเงิน"
      />
    </div>
  );
}
