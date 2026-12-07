import React, { useMemo, useState } from 'react';
import {
  Eye,
  ImagePlus,
  Loader2,
  Plus,
  Receipt,
  Trash2,
} from 'lucide-react';
import { ClassroomSettings, Expense } from '../types/models';
import { formatMoney } from '../utils/finance';
import { formatThaiBuddhistDate, getTodayIsoDate } from '../utils/formatting';
import {
  CompressedImageResult,
  compressImageFileWithStats,
  formatFileSizeLabel,
  RECEIPT_COMPRESS_PRESET,
} from '../utils/imageCompress';
import { uploadExpenseReceiptToDrive } from '../services/driveService';
import { deleteExpenseDoc, LAZY_SLIP_MARKER, upsertExpense } from '../services/firestoreService';
import { ConfirmModal, Modal } from './CommonModals';

const EXPENSE_CATEGORIES = [
  'อุปกรณ์ทำความสะอาด',
  'ค่าเอกสาร/ชีท',
  'อุปกรณ์การเรียน/ไวท์บอร์ด',
  'กิจกรรมห้องเรียน',
  'ของเยี่ยม/สวัสดิการ',
  'อื่นๆ',
];

interface ExpensesTabProps {
  settings: ClassroomSettings;
  expenses: Expense[];
  isTreasurer: boolean;
  driveAccessToken: string | null;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onViewProof: (title: string, imageUrl?: string, driveUrl?: string, subtitle?: string) => void;
}

export function ExpensesTab({
  settings,
  expenses,
  isTreasurer,
  driveAccessToken,
  onNotify,
  onViewProof,
}: ExpensesTabProps) {
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    title: '',
    amount: '',
    category: EXPENSE_CATEGORIES[0],
    date: getTodayIsoDate(),
    recordedBy: 'เหรัญญิกห้อง 2',
    note: '',
    receiptDataUrl: '',
  });
  const [receiptStats, setReceiptStats] = useState<Pick<
    CompressedImageResult,
    'originalBytes' | 'compressedBytes' | 'savedPercent' | 'width' | 'height'
  > | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deletingExpense, setDeletingExpense] = useState<Expense | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const filteredExpenses = useMemo(() => {
    if (categoryFilter === 'all') return expenses;
    return expenses.filter((e) => e.category === categoryFilter);
  }, [expenses, categoryFilter]);

  const filteredTotal = useMemo(
    () => filteredExpenses.reduce((sum, e) => sum + e.amount, 0),
    [filteredExpenses],
  );

  const openAddModal = () => {
    setForm({
      title: '',
      amount: '',
      category: EXPENSE_CATEGORIES[0],
      date: getTodayIsoDate(),
      recordedBy: settings.promptPayName || 'เหรัญญิกห้อง 2',
      note: '',
      receiptDataUrl: '',
    });
    setReceiptStats(null);
    setModalOpen(true);
  };

  const handleReceiptFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCompressing(true);
    try {
      const result = await compressImageFileWithStats(file, RECEIPT_COMPRESS_PRESET);
      setForm((prev) => ({ ...prev, receiptDataUrl: result.dataUrl }));
      setReceiptStats({
        originalBytes: result.originalBytes,
        compressedBytes: result.compressedBytes,
        savedPercent: result.savedPercent,
        width: result.width,
        height: result.height,
      });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'ไม่สามารถอ่านรูปใบเสร็จได้');
    } finally {
      setCompressing(false);
      e.target.value = '';
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = Number(form.amount);
    if (!form.title.trim()) {
      onNotify('error', 'กรุณาระบุชื่อรายการรายจ่าย');
      return;
    }
    if (Number.isNaN(amountNum) || amountNum <= 0) {
      onNotify('error', 'จำนวนเงินต้องมากกว่า 0 บาท');
      return;
    }

    setSaving(true);
    try {
      let driveFileId = '';
      let driveFileUrl = '';
      let receiptDataUrl = form.receiptDataUrl;

      // If Google Drive is connected, archive into organized month folder and clear Firestore base64 to save read quota
      if (driveAccessToken && receiptDataUrl) {
        try {
          const uploaded = await uploadExpenseReceiptToDrive({
            accessToken: driveAccessToken,
            rootFolderId: settings.driveFolderId,
            classroomName: settings.classroomName,
            title: form.title.trim(),
            category: form.category,
            date: form.date,
            amount: amountNum,
            receiptDataUrl,
          });
          driveFileId = uploaded.id;
          driveFileUrl = uploaded.webViewLink;
          receiptDataUrl = '';
        } catch {
          // Receipt stays safely stored in Firestore if Drive upload fails
        }
      }

      await upsertExpense({
        title: form.title.trim(),
        amount: amountNum,
        category: form.category,
        date: form.date,
        recordedBy: form.recordedBy.trim() || 'เหรัญญิก',
        note: form.note.trim(),
        receiptDataUrl,
        driveFileId,
        driveFileUrl,
      });

      setModalOpen(false);
      onNotify(
        'success',
        driveFileId
          ? 'บันทึกรายจ่ายและจัดเก็บใบเสร็จเข้าโฟลเดอร์ Google Drive เรียบร้อยแล้ว'
          : 'บันทึกรายจ่ายและเก็บหลักฐานใบเสร็จเรียบร้อยแล้ว',
      );
    } catch {
      onNotify('error', 'ไม่สามารถบันทึกรายจ่ายได้');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExpense = async () => {
    if (!deletingExpense) return;
    setDeletingBusy(true);
    try {
      await deleteExpenseDoc(deletingExpense.id);
      setDeletingExpense(null);
      onNotify('success', 'ลบรายการรายจ่ายเรียบร้อยแล้ว');
    } catch {
      onNotify('error', 'ไม่สามารถลบรายจ่ายได้');
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl glass-card-pink overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-pink-100/80 dark:border-slate-800 bg-gradient-to-r from-pink-50/45 via-white/60 to-sky-50/45 dark:from-slate-800/60 dark:via-slate-900/70 dark:to-slate-800/60 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">รายการรายจ่ายห้องเรียน</h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                รวมยอดที่แสดง{' '}
                <strong className="font-money text-pink-600 dark:text-pink-400">{formatMoney(filteredTotal)}</strong> ·
                เก็บภาพใบเสร็จไว้เป็นหลักฐานถาวร
              </p>
            </div>

            {isTreasurer && (
              <button
                type="button"
                onClick={openAddModal}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-gradient-to-r from-pink-500 to-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                บันทึกรายจ่าย
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 border border-transparent dark:border-slate-700 rounded-xl overflow-x-auto">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                categoryFilter === 'all'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              ทั้งหมด ({expenses.length})
            </button>
            {EXPENSE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {filteredExpenses.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-slate-500 dark:text-slate-400">
            <Receipt className="w-8 h-8 mx-auto text-pink-300 dark:text-pink-500/70" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">ยังไม่มีรายการรายจ่ายในหมวดนี้</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/90">
            {filteredExpenses.map((exp) => (
              <div
                key={exp.id}
                className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-pink-50/20 dark:hover:bg-slate-800/50 transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-money font-medium text-slate-700 dark:text-slate-200">
                      {formatThaiBuddhistDate(exp.date)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{exp.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>ผู้บันทึก: {exp.recordedBy}</span>
                  </div>
                  <p className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">{exp.title}</p>
                  {exp.note && <p className="text-xs text-slate-500 dark:text-slate-400">{exp.note}</p>}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span className="text-base sm:text-lg font-bold font-money text-pink-600 dark:text-pink-400">
                    -{formatMoney(exp.amount)}
                  </span>

                  <div className="flex items-center gap-2">
                    {(exp.receiptDataUrl || exp.driveFileUrl) && (
                      <button
                        type="button"
                        onClick={() =>
                          onViewProof(
                            `ใบเสร็จรับเงิน — ${exp.title}`,
                            exp.receiptDataUrl === LAZY_SLIP_MARKER
                              ? `lazy:expense:${exp.id}`
                              : exp.receiptDataUrl || undefined,
                            exp.driveFileUrl || undefined,
                            `${formatThaiBuddhistDate(exp.date)} · ${formatMoney(exp.amount)} · บันทึกโดย ${
                              exp.recordedBy
                            }`,
                          )
                        }
                        className="min-h-[38px] px-3 rounded-xl border border-pink-200 dark:border-pink-700/70 text-pink-700 dark:text-pink-300 hover:bg-pink-50 dark:hover:bg-pink-500/15 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        ดูใบเสร็จ
                      </button>
                    )}

                    {isTreasurer && (
                      <button
                        type="button"
                        onClick={() => setDeletingExpense(exp)}
                        aria-label={`ลบรายจ่าย ${exp.title}`}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Expense Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="บันทึกรายจ่ายห้องเรียน"
        subtitle="แนบภาพใบเสร็จเพื่อเก็บเป็นหลักฐานถาวรในระบบ"
      >
        <form onSubmit={handleSaveExpense} className="space-y-4">
          <div>
            <label htmlFor="exp-title" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              ชื่อรายการ
            </label>
            <input
              id="exp-title"
              type="text"
              required
              maxLength={140}
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="เช่น ซื้อปากกาไวท์บอร์ดและแปรงลบกระดาน"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-pink-400 focus:ring-2 focus:ring-pink-100 dark:focus:ring-pink-500/30 outline-none text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-amount" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                จำนวนเงิน (บาท)
              </label>
              <input
                id="exp-amount"
                type="number"
                min={0.01}
                step="any"
                required
                value={form.amount}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                placeholder="0.00"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-pink-400 focus:ring-2 focus:ring-pink-100 dark:focus:ring-pink-500/30 outline-none text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="exp-date" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                วันที่จ่าย
              </label>
              <input
                id="exp-date"
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:border-pink-400 outline-none text-sm font-money"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-category" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                หมวดหมู่
              </label>
              <select
                id="exp-category"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-sm"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="exp-recorder" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                ผู้บันทึก
              </label>
              <input
                id="exp-recorder"
                type="text"
                required
                maxLength={100}
                value={form.recordedBy}
                onChange={(e) => setForm((f) => ({ ...f, recordedBy: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="exp-note" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              หมายเหตุ (ไม่บังคับ)
            </label>
            <input
              id="exp-note"
              type="text"
              maxLength={500}
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              placeholder="ร้านค้า หรือรายละเอียดเพิ่มเติม"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm"
            />
          </div>

          <div>
            <label htmlFor="exp-receipt-file" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
              แนบรูปใบเสร็จรับเงิน (เก็บถาวรในฐานข้อมูล)
            </label>
            <label
              htmlFor="exp-receipt-file"
              className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border-2 border-dashed border-pink-200 dark:border-pink-700/60 bg-pink-50/30 dark:bg-slate-800/60 hover:bg-pink-50/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {compressing ? (
                <div className="flex items-center gap-2 text-pink-700 dark:text-pink-300 text-sm py-3">
                  <Loader2 className="w-5 h-5 animate-spin" /> กำลังบีบอัดรูปใบเสร็จ...
                </div>
              ) : form.receiptDataUrl ? (
                <div className="flex flex-col items-center gap-2">
                  <img
                    src={form.receiptDataUrl}
                    alt="ตัวอย่างใบเสร็จ"
                    className="max-h-48 rounded-xl object-contain border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="text-center space-y-0.5">
                    <span className="text-xs text-pink-700 dark:text-pink-300 font-medium">
                      แตะเพื่อเปลี่ยนรูปใบเสร็จ (บีบอัดแล้ว{' '}
                      {receiptStats
                        ? formatFileSizeLabel(receiptStats.compressedBytes)
                        : `~${Math.round((form.receiptDataUrl.length * 0.75) / 1024)} KB`}
                      )
                    </span>
                    {receiptStats && receiptStats.savedPercent > 0 && (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        ลดขนาดลง {receiptStats.savedPercent}% จาก{' '}
                        {formatFileSizeLabel(receiptStats.originalBytes)}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-center py-2 space-y-1">
                  <ImagePlus className="w-6 h-6 text-pink-500 dark:text-pink-400 mx-auto" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">อัปโหลดรูปใบเสร็จ</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">ระบบจะย่อและบีบอัดขนาดอัตโนมัติ โดยยังคงรายละเอียดคมชัด</p>
                </div>
              )}
              <input
                id="exp-receipt-file"
                type="file"
                accept="image/*"
                onChange={handleReceiptFile}
                className="sr-only"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving || compressing}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึกรายจ่าย'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Expense Confirm Modal */}
      <ConfirmModal
        open={Boolean(deletingExpense)}
        onClose={() => setDeletingExpense(null)}
        onConfirm={handleDeleteExpense}
        loading={deletingBusy}
        title="ยืนยันลบรายจ่าย"
        description={`ต้องการลบรายการ "${deletingExpense?.title || ''}" (${
          deletingExpense ? formatMoney(deletingExpense.amount) : ''
        }) หรือไม่?`}
        confirmLabel="ลบรายการจ่าย"
      />
    </div>
  );
}
