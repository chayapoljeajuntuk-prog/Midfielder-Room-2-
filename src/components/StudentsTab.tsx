import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, Upload, Users } from 'lucide-react';
import { ClassroomSettings, DutyDay, Student } from '../types/models';
import { formatMoney, getEffectiveFineForStudent, getStudentShortName } from '../utils/finance';
import { DUTY_DAY_LABELS, parseBatchStudents } from '../utils/formatting';
import {
  batchImportStudents,
  deleteStudentDoc,
  upsertStudent,
} from '../services/firestoreService';
import { ConfirmModal, Modal } from './CommonModals';

const PREFIX_OPTIONS = ['ด.ช.', 'ด.ญ.', 'นาย', 'นางสาว', 'เด็กชาย', 'เด็กหญิง'];

interface StudentsTabProps {
  settings: ClassroomSettings;
  students: Student[];
  isTreasurer: boolean;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function StudentsTab({ settings, students, isTreasurer, onNotify }: StudentsTabProps) {
  const [searchQuery, setSearchQuery] = useState('');

  // Single Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [form, setForm] = useState({
    number: '1',
    prefix: 'ด.ช.',
    firstName: '',
    lastName: '',
    nickname: '',
    dutyDay: DutyDay.MON as DutyDay,
    useCustomFine: false,
    customFineAmount: String(settings.defaultDutyFine),
  });
  const [saving, setSaving] = useState(false);

  // Batch Import Modal
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchText, setBatchText] = useState('');
  const [importing, setImporting] = useState(false);

  // Delete Confirm Modal
  const [deletingStudent, setDeletingStudent] = useState<Student | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const nextStudentNumber = useMemo(() => {
    if (students.length === 0) return 1;
    return Math.max(...students.map((s) => s.number)) + 1;
  }, [students]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => {
      const hay = `${s.number} ${s.prefix} ${s.firstName} ${s.lastName} ${s.nickname} ${
        DUTY_DAY_LABELS[s.dutyDay]
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [students, searchQuery]);

  const parsedBatchPreview = useMemo(
    () => parseBatchStudents(batchText, nextStudentNumber),
    [batchText, nextStudentNumber],
  );

  const openAddModal = () => {
    setEditingStudent(null);
    setForm({
      number: String(nextStudentNumber),
      prefix: 'ด.ช.',
      firstName: '',
      lastName: '',
      nickname: '',
      dutyDay: DutyDay.MON,
      useCustomFine: false,
      customFineAmount: String(settings.defaultDutyFine),
    });
    setModalOpen(true);
  };

  const openEditModal = (s: Student) => {
    setEditingStudent(s);
    setForm({
      number: String(s.number),
      prefix: s.prefix,
      firstName: s.firstName,
      lastName: s.lastName,
      nickname: s.nickname,
      dutyDay: s.dutyDay,
      useCustomFine: s.useCustomFine,
      customFineAmount: String(s.useCustomFine ? s.customFineAmount : settings.defaultDutyFine),
    });
    setModalOpen(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(form.number, 10);
    if (Number.isNaN(num) || num < 1 || num > 999) {
      onNotify('error', 'เลขที่ต้องอยู่ระหว่าง 1 ถึง 999');
      return;
    }
    if (!form.firstName.trim() || !form.lastName.trim()) {
      onNotify('error', 'กรุณากรอกชื่อและนามสกุลให้ครบถ้วน');
      return;
    }

    setSaving(true);
    try {
      await upsertStudent(
        {
          number: num,
          prefix: form.prefix,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          nickname: form.nickname.trim(),
          dutyDay: form.dutyDay,
          useCustomFine: form.useCustomFine,
          customFineAmount: form.useCustomFine ? Math.max(0, Number(form.customFineAmount) || 0) : 0,
        },
        editingStudent || undefined,
      );
      setModalOpen(false);
      onNotify(
        'success',
        editingStudent ? 'แก้ไขข้อมูลนักเรียนเรียบร้อยแล้ว' : 'เพิ่มรายชื่อนักเรียนเรียบร้อยแล้ว',
      );
    } catch {
      onNotify('error', 'ไม่สามารถบันทึกข้อมูลนักเรียนได้');
    } finally {
      setSaving(false);
    }
  };

  const handleBatchImport = async () => {
    if (parsedBatchPreview.length === 0) {
      onNotify('error', 'ไม่พบรายชื่อที่ถูกต้องสำหรับนำเข้า');
      return;
    }
    setImporting(true);
    try {
      const count = await batchImportStudents(
        parsedBatchPreview.map((item) => ({
          ...item,
          useCustomFine: false,
          customFineAmount: 0,
        })),
      );
      setBatchModalOpen(false);
      setBatchText('');
      onNotify('success', `นำเข้านักเรียนสำเร็จจำนวน ${count} คน`);
    } catch {
      onNotify('error', 'นำเข้ารายชื่อแบบกลุ่มไม่สำเร็จ');
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteStudent = async () => {
    if (!deletingStudent) return;
    setDeletingBusy(true);
    try {
      await deleteStudentDoc(deletingStudent.id);
      setDeletingStudent(null);
      onNotify('success', `ลบรายชื่อ ${deletingStudent.firstName} เรียบร้อยแล้ว`);
    } catch {
      onNotify('error', 'ไม่สามารถลบรายชื่อนักเรียนได้');
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl glass-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-sky-100/80 dark:border-slate-800 bg-gradient-to-r from-sky-50/45 via-white/60 to-pink-50/45 dark:from-sky-950/35 dark:via-slate-900/70 dark:to-pink-950/30 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                รายชื่อนักเรียนในห้อง ({students.length} คน)
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                จัดการเลขที่ ชื่อ-นามสกุล ชื่อเล่น วันทำเวร และอัตราค่าปรับเฉพาะบุคคล
              </p>
            </div>

            {isTreasurer && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setBatchText('');
                    setBatchModalOpen(true);
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300 dark:hover:bg-sky-900/60 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  นำเข้าแบบกลุ่ม
                </button>
                <button
                  type="button"
                  onClick={openAddModal}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-pink-500 text-white text-sm font-semibold inline-flex items-center gap-2 hover:opacity-95 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  เพิ่มนักเรียน
                </button>
              </div>
            )}
          </div>

          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาเลขที่ ชื่อ ชื่อเล่น หรือวันเวร..."
              aria-label="ค้นหารายชื่อนักเรียน"
              className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm"
            />
          </div>
        </div>

        {filteredStudents.length === 0 ? (
          <div className="p-10 text-center space-y-2 text-slate-500 dark:text-slate-400">
            <Users className="w-8 h-8 mx-auto text-sky-300 dark:text-sky-600" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">ไม่พบรายชื่อนักเรียน</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="bg-gradient-to-r from-sky-50/85 via-white to-pink-50/75 dark:from-sky-950/50 dark:via-slate-900/90 dark:to-pink-950/40 border-b border-sky-100 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4 w-20">เลขที่</th>
                  <th className="py-3 px-4">ชื่อ – นามสกุล</th>
                  <th className="py-3 px-4">ชื่อเล่น</th>
                  <th className="py-3 px-4">วันทำเวร</th>
                  <th className="py-3 px-4 text-right">อัตราค่าปรับเวร</th>
                  {isTreasurer && <th className="py-3 px-4 text-right">จัดการ</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {filteredStudents.map((s) => (
                  <tr key={s.id} className="hover:bg-sky-50/25 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-3 px-4 font-money font-bold text-sky-700 dark:text-sky-400">
                      {String(s.number).padStart(2, '0')}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                      {getStudentShortName(s)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{s.nickname || '—'}</td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{DUTY_DAY_LABELS[s.dutyDay]}</td>
                    <td className="py-3 px-4 text-right font-money text-slate-700 dark:text-slate-200">
                      {formatMoney(getEffectiveFineForStudent(s, settings))}
                      {s.useCustomFine && (
                        <span className="ml-1.5 text-xs text-pink-600 dark:text-pink-400 font-sans">(เฉพาะบุคคล)</span>
                      )}
                    </td>
                    {isTreasurer && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(s)}
                            aria-label={`แก้ไขข้อมูล ${s.firstName}`}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-sky-950/60 hover:text-sky-700 dark:hover:text-sky-300 cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingStudent(s)}
                            aria-label={`ลบรายชื่อ ${s.firstName}`}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Single Add/Edit Student Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingStudent ? 'แก้ไขข้อมูลนักเรียน' : 'เพิ่มนักเรียนใหม่'}
      >
        <form onSubmit={handleSaveStudent} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="stu-number" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                เลขที่
              </label>
              <input
                id="stu-number"
                type="number"
                min={1}
                max={999}
                required
                value={form.number}
                onChange={(e) => setForm((f) => ({ ...f, number: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="stu-prefix" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                คำนำหน้า
              </label>
              <select
                id="stu-prefix"
                value={form.prefix}
                onChange={(e) => setForm((f) => ({ ...f, prefix: e.target.value }))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                {PREFIX_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="stu-first" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                ชื่อ
              </label>
              <input
                id="stu-first"
                type="text"
                required
                maxLength={80}
                value={form.firstName}
                onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
            <div>
              <label htmlFor="stu-last" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                นามสกุล
              </label>
              <input
                id="stu-last"
                type="text"
                required
                maxLength={80}
                value={form.lastName}
                onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="stu-nick" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                ชื่อเล่น
              </label>
              <input
                id="stu-nick"
                type="text"
                maxLength={40}
                value={form.nickname}
                onChange={(e) => setForm((f) => ({ ...f, nickname: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>

            <div>
              <label htmlFor="stu-duty" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                วันทำเวร
              </label>
              <select
                id="stu-duty"
                value={form.dutyDay}
                onChange={(e) => setForm((f) => ({ ...f, dutyDay: e.target.value as DutyDay }))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                {Object.values(DutyDay).map((d) => (
                  <option key={d} value={d}>
                    {DUTY_DAY_LABELS[d]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5 bg-slate-50/50 dark:bg-slate-800/60">
            <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={form.useCustomFine}
                onChange={(e) => setForm((f) => ({ ...f, useCustomFine: e.target.checked }))}
                className="w-4 h-4 rounded accent-pink-600"
              />
              กำหนดค่าปรับขาดเวรเฉพาะบุคคล (ค่าเริ่มต้นห้องคือ {formatMoney(settings.defaultDutyFine)})
            </label>

            {form.useCustomFine && (
              <div>
                <label htmlFor="stu-custom-fine" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  จำนวนเงินค่าปรับเฉพาะบุคคล (บาท)
                </label>
                <input
                  id="stu-custom-fine"
                  type="number"
                  min={0}
                  value={form.customFineAmount}
                  onChange={(e) => setForm((f) => ({ ...f, customFineAmount: e.target.value }))}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm font-money"
                />
              </div>
            )}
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
              disabled={saving}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'กำลังบันทึก...' : editingStudent ? 'บันทึกการแก้ไข' : 'เพิ่มนักเรียน'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Batch Import Modal */}
      <Modal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
        title="นำเข้ารายชื่อนักเรียนแบบกลุ่ม (Batch Import)"
        subtitle="วางรายชื่อทีละบรรทัด รูปแบบ: เลขที่ คำนำหน้า ชื่อ นามสกุล ชื่อเล่น วันเวร (คั่นด้วยเว้นวรรค, จุลภาค หรือ Tab)"
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <textarea
            rows={6}
            value={batchText}
            onChange={(e) => setBatchText(e.target.value)}
            placeholder={`ตัวอย่าง:\n9 ด.ช. พีรพล สมหวัง พีร์ จันทร์\n10, ด.ญ., ณัชชา, รุ่งเรือง, ชา, อังคาร\n11 นาย วรเมธ ใจกล้า เมธ พุธ`}
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 dark:focus:ring-sky-500/30 outline-none text-sm font-sans"
          />

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              ตัวอย่างรายการที่อ่านได้ ({parsedBatchPreview.length} คน)
            </p>
            {parsedBatchPreview.length > 0 ? (
              <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="py-2 px-3">เลขที่</th>
                      <th className="py-2 px-3">ชื่อ-นามสกุล</th>
                      <th className="py-2 px-3">ชื่อเล่น</th>
                      <th className="py-2 px-3">วันเวร</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                    {parsedBatchPreview.map((row, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 px-3 font-money font-semibold">{row.number}</td>
                        <td className="py-1.5 px-3">
                          {row.prefix}
                          {row.firstName} {row.lastName}
                        </td>
                        <td className="py-1.5 px-3 text-slate-500 dark:text-slate-400">{row.nickname || '—'}</td>
                        <td className="py-1.5 px-3">{DUTY_DAY_LABELS[row.dutyDay]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">วางรายชื่อด้านบนเพื่อตรวจสอบตัวอย่างก่อนนำเข้า</p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setBatchModalOpen(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={importing || parsedBatchPreview.length === 0}
              onClick={handleBatchImport}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {importing
                ? 'กำลังนำเข้า...'
                : `นำเข้าทั้งหมด ${parsedBatchPreview.length} คน`}
            </button>
          </div>
        </div>
      </Modal>

      {/* Delete Student Confirm Modal */}
      <ConfirmModal
        open={Boolean(deletingStudent)}
        onClose={() => setDeletingStudent(null)}
        onConfirm={handleDeleteStudent}
        loading={deletingBusy}
        title="ยืนยันลบรายชื่อนักเรียน"
        description={`ต้องการลบ "${
          deletingStudent ? getStudentShortName(deletingStudent) : ''
        }" (เลขที่ ${deletingStudent?.number || ''}) ออกจากห้องเรียนหรือไม่?`}
        confirmLabel="ลบรายชื่อ"
      />
    </div>
  );
}
