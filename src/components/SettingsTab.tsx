import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  CloudUpload,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  ImagePlus,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  BackupBundle,
  ClassroomSettings,
  DriveFileItem,
  DutyRecord,
  Expense,
  FundPayment,
  FundRound,
  LedgerEntry,
  Student,
} from '../types/models';
import {
  formatThaiBuddhistDate,
  generateCsvReport,
  getTodayIsoDate,
  hashPin,
  triggerFileDownload,
} from '../utils/formatting';
import { parseAndNormalizeBackupJson, ParsedBackupResult } from '../utils/backup';
import {
  compressDataUrlImage,
  compressImageFile,
  QR_COMPRESS_PRESET,
  RECEIPT_COMPRESS_PRESET,
  SLIP_COMPRESS_PRESET,
} from '../utils/imageCompress';
import {
  deleteDriveFile,
  fetchDriveFilePreviewBlobUrl,
  listDriveFolderFiles,
  uploadJsonBackupToDrive,
} from '../services/driveService';
import {
  restoreFromBackupBundle,
  saveClassroomSettings,
  wipeClassroomData,
} from '../services/firestoreService';
import { ConfirmModal, Modal } from './CommonModals';

interface SettingsTabProps {
  settings: ClassroomSettings;
  students: Student[];
  fundRounds: FundRound[];
  payments: FundPayment[];
  dutyRecords: DutyRecord[];
  expenses: Expense[];
  ledgerEntries: LedgerEntry[];
  driveUser: User | null;
  driveAccessToken: string | null;
  signingInDrive: boolean;
  onGoogleDriveSignIn: () => Promise<void>;
  onGoogleDriveSignOut: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onViewProof: (
    title: string,
    imageUrl?: string,
    driveUrl?: string,
    subtitle?: string,
    loading?: boolean,
  ) => void;
}

const WIPE_PHRASE = 'ยืนยันล้างข้อมูล';

export function SettingsTab({
  settings,
  students,
  fundRounds,
  payments,
  dutyRecords,
  expenses,
  ledgerEntries,
  driveUser,
  driveAccessToken,
  signingInDrive,
  onGoogleDriveSignIn,
  onGoogleDriveSignOut,
  onNotify,
  onViewProof,
}: SettingsTabProps) {
  // Classroom settings form
  const [form, setForm] = useState({
    classroomName: settings.classroomName,
    academicYear: settings.academicYear,
    defaultDutyFine: String(settings.defaultDutyFine),
    openingBalance: String(settings.openingBalance),
    promptPayId: settings.promptPayId,
    promptPayName: settings.promptPayName,
    customQrDataUrl: settings.customQrDataUrl,
    driveFolderId: settings.driveFolderId,
    newPin: '',
    confirmNewPin: '',
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [compressingQr, setCompressingQr] = useState(false);

  // Backup / Restore states
  const [backingUpDrive, setBackingUpDrive] = useState(false);
  const [preparingRestore, setPreparingRestore] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<ParsedBackupResult | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Drive File Manager states
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [loadingDriveFiles, setLoadingDriveFiles] = useState(false);
  const [deletingDriveFile, setDeletingDriveFile] = useState<DriveFileItem | null>(null);
  const [deletingDriveBusy, setDeletingDriveBusy] = useState(false);

  // High-Security Wipe Modal
  const [wipeMode, setWipeMode] = useState<'financial_only' | 'all' | null>(null);
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [wipingBusy, setWipingBusy] = useState(false);

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      classroomName: settings.classroomName,
      academicYear: settings.academicYear,
      defaultDutyFine: String(settings.defaultDutyFine),
      openingBalance: String(settings.openingBalance),
      promptPayId: settings.promptPayId,
      promptPayName: settings.promptPayName,
      customQrDataUrl: settings.customQrDataUrl,
      driveFolderId: settings.driveFolderId,
    }));
  }, [settings]);

  const loadDriveFiles = async () => {
    if (!driveAccessToken) return;
    setLoadingDriveFiles(true);
    try {
      const files = await listDriveFolderFiles(driveAccessToken, form.driveFolderId || settings.driveFolderId);
      setDriveFiles(files);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการไฟล์ Google Drive ได้');
    } finally {
      setLoadingDriveFiles(false);
    }
  };

  useEffect(() => {
    if (driveAccessToken) {
      loadDriveFiles();
    } else {
      setDriveFiles([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveAccessToken, settings.driveFolderId]);

  const buildBackupBundle = (): BackupBundle => ({
    version: 1,
    exportedAt: new Date().toISOString(),
    appName: settings.classroomName || 'กองกลองห้อง2',
    settings,
    students,
    fundRounds,
    payments,
    dutyRecords,
    expenses,
  });

  const handleDownloadJsonBackup = () => {
    const bundle = buildBackupBundle();
    const fileName = `backup_kongklang_room2_${getTodayIsoDate()}.json`;
    triggerFileDownload(JSON.stringify(bundle, null, 2), fileName, 'application/json;charset=utf-8');
    onNotify('success', `ดาวน์โหลดไฟล์สำรอง ${fileName} เรียบร้อยแล้ว`);
  };

  const handleBackupToDrive = async () => {
    if (!driveAccessToken) {
      onNotify('info', 'กรุณาเข้าสู่ระบบ Google Drive ก่อนสำรองข้อมูลขึ้น Drive');
      return;
    }
    setBackingUpDrive(true);
    try {
      const bundle = buildBackupBundle();
      const fileName = `backup_kongklang_room2_${formatThaiBuddhistDate(getTodayIsoDate()).replace(/\//g, '-')}.json`;
      await uploadJsonBackupToDrive(
        driveAccessToken,
        form.driveFolderId || settings.driveFolderId,
        fileName,
        bundle,
      );
      onNotify('success', `สำรองข้อมูลไฟล์ ${fileName} เข้า Google Drive เรียบร้อยแล้ว`);
      loadDriveFiles();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'สำรองข้อมูลเข้า Google Drive ไม่สำเร็จ');
    } finally {
      setBackingUpDrive(false);
    }
  };

  const handleExportCsvReport = () => {
    const csv = generateCsvReport(settings, students, fundRounds, payments, ledgerEntries);
    const fileName = `report_kongklang_room2_${getTodayIsoDate()}.csv`;
    triggerFileDownload(csv, fileName, 'text/csv;charset=utf-8');
    onNotify('success', `ส่งออกรายงาน Excel (.csv UTF-8 BOM) เรียบร้อยแล้ว`);
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPreparingRestore(true);
    try {
      const text = await file.text();
      const rawJson = JSON.parse(text) as unknown;
      const normalized = await parseAndNormalizeBackupJson(rawJson, settings);

      // Compress embedded base64 slips/receipts so restored backups stay compact & quota-friendly
      const { bundle } = normalized;
      if (bundle.settings.customQrDataUrl.startsWith('data:image/') && bundle.settings.customQrDataUrl.length > 60000) {
        bundle.settings.customQrDataUrl = await compressDataUrlImage(
          bundle.settings.customQrDataUrl,
          QR_COMPRESS_PRESET,
        );
      }
      for (const p of bundle.payments) {
        if (p.slipDataUrl.startsWith('data:image/') && p.slipDataUrl.length > 45000) {
          p.slipDataUrl = await compressDataUrlImage(p.slipDataUrl, SLIP_COMPRESS_PRESET);
        }
      }
      for (const d of bundle.dutyRecords) {
        if (d.slipDataUrl.startsWith('data:image/') && d.slipDataUrl.length > 45000) {
          d.slipDataUrl = await compressDataUrlImage(d.slipDataUrl, SLIP_COMPRESS_PRESET);
        }
      }
      for (const ex of bundle.expenses) {
        if (ex.receiptDataUrl.startsWith('data:image/') && ex.receiptDataUrl.length > 60000) {
          ex.receiptDataUrl = await compressDataUrlImage(ex.receiptDataUrl, RECEIPT_COMPRESS_PRESET);
        }
      }

      setPendingRestore(normalized);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error
          ? err.message
          : 'ไม่สามารถอ่านไฟล์สำรองได้ กรุณาตรวจสอบว่าเป็นไฟล์ JSON ที่ถูกต้อง',
      );
    } finally {
      setPreparingRestore(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setRestoring(true);
    try {
      await restoreFromBackupBundle(pendingRestore.bundle, {
        students,
        fundRounds,
        payments,
        dutyRecords,
        expenses,
      });
      setPendingRestore(null);
      onNotify('success', 'กู้คืนข้อมูลทั้งหมดลง Firestore เรียบร้อยแล้ว');
    } catch {
      onNotify('error', 'ไม่สามารถกู้คืนข้อมูลได้ กรุณาตรวจสอบความถูกต้องของไฟล์และการเชื่อมต่อ');
    } finally {
      setRestoring(false);
    }
  };

  const handleUploadQr = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCompressingQr(true);
    try {
      const compressed = await compressImageFile(file, QR_COMPRESS_PRESET);
      setForm((prev) => ({ ...prev, customQrDataUrl: compressed }));
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'ไม่สามารถอ่านรูป QR Code ได้');
    } finally {
      setCompressingQr(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.classroomName.trim()) {
      onNotify('error', 'กรุณากรอกชื่อห้องเรียน');
      return;
    }

    let nextPinHash = settings.treasurerPinHash;
    if (form.newPin.trim() || form.confirmNewPin.trim()) {
      if (form.newPin.trim().length < 4) {
        onNotify('error', 'รหัสผ่าน PIN ใหม่ต้องมีอย่างน้อย 4 ตัวอักษร');
        return;
      }
      if (form.newPin.trim() !== form.confirmNewPin.trim()) {
        onNotify('error', 'รหัสผ่าน PIN ใหม่และยืนยันรหัสผ่านไม่ตรงกัน');
        return;
      }
      nextPinHash = await hashPin(form.newPin.trim());
    }

    setSavingSettings(true);
    try {
      await saveClassroomSettings({
        classroomName: form.classroomName.trim(),
        academicYear: form.academicYear.trim() || '2569',
        defaultDutyFine: Math.max(0, Number(form.defaultDutyFine) || 0),
        openingBalance: Number(form.openingBalance) || 0,
        promptPayId: form.promptPayId.trim(),
        promptPayName: form.promptPayName.trim(),
        customQrDataUrl: form.customQrDataUrl,
        driveFolderId: form.driveFolderId.trim(),
        treasurerPinHash: nextPinHash,
        seeded: true,
        updatedAt: new Date().toISOString(),
      });
      setForm((prev) => ({ ...prev, newPin: '', confirmNewPin: '' }));
      onNotify('success', 'บันทึกการตั้งค่าระบบเรียบร้อยแล้ว');
    } catch {
      onNotify('error', 'ไม่สามารถบันทึกการตั้งค่าได้');
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePreviewDriveFile = async (file: DriveFileItem) => {
    if (!driveAccessToken) return;
    if (file.mimeType.startsWith('image/')) {
      onViewProof(file.name, undefined, file.webViewLink, 'กำลังดึงภาพจาก Google Drive...', true);
      try {
        const blobUrl = await fetchDriveFilePreviewBlobUrl(driveAccessToken, file.id);
        onViewProof(
          file.name,
          blobUrl,
          file.webViewLink,
          file.createdTime ? `อัปโหลดเมื่อ ${formatThaiBuddhistDate(file.createdTime)}` : undefined,
          false,
        );
      } catch {
        onViewProof(
          file.name,
          undefined,
          file.webViewLink,
          'ไม่สามารถแสดงพรีวิวได้ สามารถกดเปิดไฟล์ต้นฉบับบน Google Drive ด้านล่าง',
          false,
        );
      }
    } else {
      onViewProof(
        file.name,
        undefined,
        file.webViewLink,
        `ไฟล์ประเภท ${file.mimeType} · กดปุ่มด้านล่างเพื่อเปิดดูบน Google Drive`,
        false,
      );
    }
  };

  const handleConfirmDeleteDriveFile = async () => {
    if (!deletingDriveFile || !driveAccessToken) return;
    setDeletingDriveBusy(true);
    try {
      await deleteDriveFile(driveAccessToken, deletingDriveFile.id);
      setDriveFiles((prev) => prev.filter((f) => f.id !== deletingDriveFile.id));
      onNotify('success', `ลบไฟล์ "${deletingDriveFile.name}" ออกจาก Google Drive เรียบร้อยแล้ว`);
      setDeletingDriveFile(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'ไม่สามารถลบไฟล์จาก Google Drive ได้');
    } finally {
      setDeletingDriveBusy(false);
    }
  };

  const handleConfirmWipe = async () => {
    if (!wipeMode || wipeConfirmText.trim() !== WIPE_PHRASE) return;
    setWipingBusy(true);
    try {
      await wipeClassroomData(wipeMode, {
        settings,
        students,
        fundRounds,
        payments,
        dutyRecords,
        expenses,
      });
      setWipeMode(null);
      setWipeConfirmText('');
      onNotify(
        'success',
        wipeMode === 'financial_only'
          ? 'ล้างข้อมูลการเงินทั้งหมดเรียบร้อยแล้ว (คงรายชื่อนักเรียนไว้)'
          : 'ล้างข้อมูลทั้งหมดในห้องเรียนเรียบร้อยแล้ว',
      );
    } catch {
      onNotify('error', 'ไม่สามารถล้างข้อมูลได้');
    } finally {
      setWipingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Backup, Export & Restore */}
      <section className="rounded-2xl glass-card p-4 sm:p-5 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              สำรองข้อมูล ส่งออกรายงาน และกู้คืนระบบ
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              ตรวจสอบจำนวนข้อมูลปัจจุบัน สำรองไฟล์ JSON ลงเครื่องหรือ Google Drive และส่งออกรายงาน Excel (.csv)
            </p>
          </div>
        </div>

        {/* Record counts summary */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {[
            { label: 'นักเรียน', count: students.length },
            { label: 'รอบเก็บเงิน', count: fundRounds.length },
            { label: 'การชำระเงิน', count: payments.length },
            { label: 'บันทึกเวร/ค่าปรับ', count: dutyRecords.length },
            { label: 'รายจ่ายห้อง', count: expenses.length },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl bg-gradient-to-br from-sky-50/80 via-white to-pink-50/70 border border-sky-100/90 px-3.5 py-3 text-center"
            >
              <span className="block text-xs text-slate-500">{item.label}</span>
              <span className="mt-1 block text-lg font-bold font-money text-slate-900">
                {item.count}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDownloadJsonBackup}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            ดาวน์โหลดไฟล์สำรอง (.json)
          </button>

          <button
            type="button"
            disabled={backingUpDrive}
            onClick={handleBackupToDrive}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-sky-200 text-sky-800 hover:bg-sky-50 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {backingUpDrive ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CloudUpload className="w-4 h-4" />
            )}
            สำรองเข้า Google Drive (.json)
          </button>

          <button
            type="button"
            onClick={handleExportCsvReport}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            ส่งออกรายงาน Excel (.csv)
          </button>

          <label
            className={`min-h-[44px] px-4 py-2 rounded-xl bg-white border border-pink-200 text-pink-700 hover:bg-pink-50 text-sm font-semibold inline-flex items-center gap-2 ${
              preparingRestore ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
            }`}
          >
            {preparingRestore ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RotateCcw className="w-4 h-4" />
            )}
            {preparingRestore ? 'กำลังเตรียมและบีบอัดสลิป...' : 'กู้คืนข้อมูลจากไฟล์ (.json)'}
            <input
              type="file"
              accept="application/json,.json"
              disabled={preparingRestore}
              onChange={handleSelectRestoreFile}
              className="sr-only"
            />
          </label>
        </div>
      </section>

      {/* 2. Classroom Settings Form */}
      <section className="rounded-2xl glass-card p-4 sm:p-5">
        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">ตั้งค่าห้องเรียนและการเงิน</h2>
            <p className="text-xs sm:text-sm text-slate-500">
              ปรับแต่งชื่อห้อง เงินยกยอด ค่าปรับเริ่มต้น พร้อมเพย์ รูป QR Code และรหัส PIN เหรัญญิก
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="set-room-name" className="block text-sm font-medium text-slate-700 mb-1">
                ชื่อห้องเรียน / ชื่อระบบ
              </label>
              <input
                id="set-room-name"
                type="text"
                maxLength={100}
                required
                value={form.classroomName}
                onChange={(e) => setForm((f) => ({ ...f, classroomName: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div>
              <label htmlFor="set-year" className="block text-sm font-medium text-slate-700 mb-1">
                ปีการศึกษา (พ.ศ.)
              </label>
              <input
                id="set-year"
                type="text"
                maxLength={20}
                required
                value={form.academicYear}
                onChange={(e) => setForm((f) => ({ ...f, academicYear: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-default-fine" className="block text-sm font-medium text-slate-700 mb-1">
                ค่าปรับขาดเวรเริ่มต้น (บาท/ครั้ง)
              </label>
              <input
                id="set-default-fine"
                type="number"
                min={0}
                value={form.defaultDutyFine}
                onChange={(e) => setForm((f) => ({ ...f, defaultDutyFine: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-opening-balance" className="block text-sm font-medium text-slate-700 mb-1">
                เงินยกยอดตั้งต้น (บาท)
              </label>
              <input
                id="set-opening-balance"
                type="number"
                step="any"
                value={form.openingBalance}
                onChange={(e) => setForm((f) => ({ ...f, openingBalance: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-pp-id" className="block text-sm font-medium text-slate-700 mb-1">
                เบอร์พร้อมเพย์ / เลขบัตรประชาชนพร้อมเพย์
              </label>
              <input
                id="set-pp-id"
                type="text"
                maxLength={32}
                value={form.promptPayId}
                onChange={(e) => setForm((f) => ({ ...f, promptPayId: e.target.value }))}
                placeholder="เช่น 0812345678"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-pp-name" className="block text-sm font-medium text-slate-700 mb-1">
                ชื่อบัญชีพร้อมเพย์
              </label>
              <input
                id="set-pp-name"
                type="text"
                maxLength={100}
                value={form.promptPayName}
                onChange={(e) => setForm((f) => ({ ...f, promptPayName: e.target.value }))}
                placeholder="เช่น นางสาวสมใจ เหรัญญิกห้อง 2"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="set-drive-folder" className="block text-sm font-medium text-slate-700 mb-1">
                Google Drive Folder ID ปลายทาง (สำหรับเก็บสลิปและไฟล์สำรอง)
              </label>
              <input
                id="set-drive-folder"
                type="text"
                maxLength={128}
                value={form.driveFolderId}
                onChange={(e) => setForm((f) => ({ ...f, driveFolderId: e.target.value }))}
                placeholder="วาง Folder ID จาก URL โฟลเดอร์ Google Drive (เว้นว่างเพื่อบันทึกไว้ที่ My Drive)"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-money"
              />
            </div>
          </div>

          {/* Custom QR Code Upload */}
          <div className="rounded-2xl border border-sky-100 bg-sky-50/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-slate-800">
                  รูป QR Code พร้อมเพย์ที่อัปโหลดเอง (.jpg)
                </p>
                <p className="text-xs text-slate-500">
                  หากไม่ได้อัปโหลด ระบบจะสร้าง QR Code พร้อมเพย์อัตโนมัติจากเบอร์ด้านบน
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                  {compressingQr ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" />
                  )}
                  อัปโหลดรูป QR (.jpg)
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/*"
                    onChange={handleUploadQr}
                    className="sr-only"
                  />
                </label>
                {form.customQrDataUrl && (
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, customQrDataUrl: '' }))}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium cursor-pointer"
                  >
                    ลบรูป QR
                  </button>
                )}
              </div>
            </div>
            {form.customQrDataUrl && (
              <div className="bg-white p-2 rounded-xl border border-slate-200 inline-block">
                <img
                  src={form.customQrDataUrl}
                  alt="ตัวอย่าง QR Code ของห้อง"
                  className="w-36 h-36 object-contain"
                />
              </div>
            )}
          </div>

          {/* Change Treasurer PIN */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="set-new-pin" className="block text-sm font-medium text-slate-700 mb-1">
                เปลี่ยนรหัสผ่านเหรัญญิก (PIN ใหม่ — เว้นว่างหากไม่เปลี่ยน)
              </label>
              <input
                id="set-new-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={form.newPin}
                onChange={(e) => setForm((f) => ({ ...f, newPin: e.target.value }))}
                placeholder="กรอก PIN ใหม่ (อย่างน้อย 4 หลัก)"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-money"
              />
            </div>
            <div>
              <label htmlFor="set-confirm-pin" className="block text-sm font-medium text-slate-700 mb-1">
                ยืนยันรหัสผ่าน PIN ใหม่
              </label>
              <input
                id="set-confirm-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={form.confirmNewPin}
                onChange={(e) => setForm((f) => ({ ...f, confirmNewPin: e.target.value }))}
                placeholder="กรอก PIN ใหม่อีกครั้ง"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm font-money"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-pink-500 text-white text-sm font-semibold inline-flex items-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-60"
            >
              {savingSettings ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              บันทึกการตั้งค่า
            </button>
          </div>
        </form>
      </section>

      {/* 3. Google Drive Connection & Folder File Manager */}
      <section className="rounded-2xl glass-card-pink p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                เชื่อมต่อ Google Drive และจัดการไฟล์สลิป
              </h2>
              <p className="text-xs sm:text-sm text-slate-500">
                Access Token เก็บในหน่วยความจำเท่านั้น · อัปโหลดสลิปเป็น{' '}
                <span className="font-money text-slate-700">01_ชื่อนักเรียน_วันที่_วัน/เดือน/ปี.jpg</span>{' '}
                และลบภาพออกจาก Firestore ทันที
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {driveAccessToken && driveUser ? (
              <>
                <span className="text-xs text-emerald-700 font-medium">
                  เชื่อมต่อแล้ว: {driveUser.email}
                </span>
                <button
                  type="button"
                  onClick={loadDriveFiles}
                  disabled={loadingDriveFiles}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDriveFiles ? 'animate-spin' : ''}`} />
                  รีเฟรช
                </button>
                <button
                  type="button"
                  onClick={onGoogleDriveSignOut}
                  className="min-h-[40px] px-3 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  ตัดการเชื่อมต่อ
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={signingInDrive}
                onClick={onGoogleDriveSignIn}
                className="gsi-material-button"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg viewBox="0 0 48 48" style={{ display: 'block' }}>
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                    </svg>
                  </div>
                  <span>{signingInDrive ? 'กำลังเชื่อมต่อ...' : 'Sign in with Google'}</span>
                </div>
              </button>
            )}
          </div>
        </div>

        {driveAccessToken ? (
          loadingDriveFiles ? (
            <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
              กำลังโหลดไฟล์ในโฟลเดอร์ Google Drive...
            </div>
          ) : driveFiles.length === 0 ? (
            <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-6 text-center space-y-1">
              <FolderOpen className="w-7 h-7 mx-auto text-slate-400" />
              <p className="text-sm font-medium text-slate-600">ไม่พบไฟล์ในโฟลเดอร์ปลายทาง</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
              {driveFiles.map((file) => (
                <div
                  key={file.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-sky-50/30"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
                    <p className="text-xs text-slate-500 font-money">
                      {file.createdTime ? formatThaiBuddhistDate(file.createdTime) : ''}
                      {file.size ? ` · ${Math.max(1, Math.round(Number(file.size) / 1024))} KB` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handlePreviewDriveFile(file)}
                      className="min-h-[36px] px-3 rounded-lg border border-sky-200 text-sky-700 hover:bg-sky-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      เปิดดู
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingDriveFile(file)}
                      className="min-h-[36px] px-3 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      ลบไฟล์
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="rounded-xl bg-sky-50/40 border border-sky-100 px-4 py-3 text-xs text-slate-600">
            เข้าสู่ระบบด้วยบัญชี Google ด้านบนเพื่อเปิดใช้งานการอัปโหลดสลิปอัตโนมัติ สำรองข้อมูลเข้า Drive และจัดการไฟล์ในโฟลเดอร์
          </div>
        )}
      </section>

      {/* 4. High-Security Data Wipe */}
      <section className="rounded-2xl bg-rose-50/50 border border-rose-200 p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-rose-900">
              ล้างข้อมูลระบบ (ความปลอดภัยระดับสูง)
            </h2>
            <p className="text-xs sm:text-sm text-rose-700">
              เหมาะสำหรับขึ้นภาคเรียนหรือปีการศึกษาใหม่ ต้องพิมพ์คำยืนยันก่อนดำเนินการทุกครั้ง
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setWipeMode('financial_only');
              setWipeConfirmText('');
            }}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            ล้างเฉพาะข้อมูลการเงิน (คงรายชื่อนักเรียน)
          </button>

          <button
            type="button"
            onClick={() => {
              setWipeMode('all');
              setWipeConfirmText('');
            }}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <AlertTriangle className="w-4 h-4" />
            ล้างข้อมูลทั้งหมด (รวมรายชื่อนักเรียน)
          </button>
        </div>
      </section>

      {/* Restore Preview Modal */}
      <Modal
        open={Boolean(pendingRestore)}
        onClose={() => setPendingRestore(null)}
        title="ยืนยันการกู้คืนข้อมูลลง Firestore"
        subtitle="ตรวจสอบสรุปจำนวนรายการจากไฟล์สำรองก่อนเขียนลงฐานข้อมูลแบบ Batch"
        maxWidthClass="max-w-md"
      >
        {pendingRestore && (
          <div className="space-y-4">
            <div className="rounded-xl bg-sky-50 border border-sky-100 p-3.5 text-xs text-slate-700 space-y-1">
              <p>
                รูปแบบไฟล์:{' '}
                <strong className="text-sky-800">
                  {pendingRestore.sourceFormat === 'legacy'
                    ? 'ไฟล์สำรองจากเว็บเดิม (แปลงโครงสร้างอัตโนมัติ)'
                    : pendingRestore.sourceFormat === 'hybrid'
                    ? 'ไฟล์สำรองแบบผสม (แปลงโครงสร้างอัตโนมัติ)'
                    : 'ไฟล์สำรองระบบปัจจุบัน'}
                </strong>
              </p>
              <p>
                ชื่อห้องในไฟล์สำรอง: <strong>{pendingRestore.bundle.settings.classroomName}</strong>
              </p>
              <p>
                วันที่ส่งออก:{' '}
                <span className="font-money">
                  {formatThaiBuddhistDate(pendingRestore.bundle.exportedAt)}
                </span>
              </p>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl text-sm">
              {[
                { label: 'รายชื่อนักเรียน', count: pendingRestore.bundle.students.length },
                { label: 'รอบเก็บเงินกองกลาง', count: pendingRestore.bundle.fundRounds.length },
                { label: 'รายการชำระเงิน / สลิป', count: pendingRestore.bundle.payments.length },
                { label: 'ประวัติเวรและค่าปรับ', count: pendingRestore.bundle.dutyRecords.length },
                { label: 'รายการรายจ่ายห้อง', count: pendingRestore.bundle.expenses.length },
              ].map((row) => (
                <div key={row.label} className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-600">{row.label}</span>
                  <span className="font-money font-bold text-slate-900">{row.count} รายการ</span>
                </div>
              ))}
            </div>

            {pendingRestore.warnings.length > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 space-y-1">
                <p className="font-semibold">หมายเหตุการแปลงข้อมูล:</p>
                {pendingRestore.warnings.slice(0, 3).map((w, i) => (
                  <p key={i}>· {w}</p>
                ))}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={restoring}
                onClick={() => setPendingRestore(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={handleConfirmRestore}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {restoring && <Loader2 className="w-4 h-4 animate-spin" />}
                ยืนยันกู้คืนข้อมูล
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Google Drive File Confirm Modal */}
      <ConfirmModal
        open={Boolean(deletingDriveFile)}
        onClose={() => setDeletingDriveFile(null)}
        onConfirm={handleConfirmDeleteDriveFile}
        loading={deletingDriveBusy}
        title="ยืนยันลบไฟล์บน Google Drive"
        description={`ต้องการลบไฟล์ "${deletingDriveFile?.name || ''}" ออกจาก Google Drive อย่างถาวรหรือไม่? การกระทำนี้ไม่สามารถกู้คืนได้`}
        confirmLabel="ลบไฟล์ออกจาก Drive"
      />

      {/* High-Security Wipe Modal */}
      <Modal
        open={Boolean(wipeMode)}
        onClose={() => setWipeMode(null)}
        title={
          wipeMode === 'financial_only'
            ? 'ยืนยันล้างเฉพาะข้อมูลการเงิน'
            : 'ยืนยันล้างข้อมูลทั้งหมดในระบบ'
        }
        subtitle="การดำเนินการนี้ไม่สามารถย้อนกลับได้ แนะนำให้ดาวน์โหลดไฟล์สำรองก่อนทุกครั้ง"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 space-y-1.5 leading-relaxed">
            {wipeMode === 'financial_only' ? (
              <p>
                ระบบจะลบ <strong>รอบเก็บเงิน ({fundRounds.length})</strong>,{' '}
                <strong>การชำระเงิน ({payments.length})</strong>,{' '}
                <strong>ประวัติเวร/ค่าปรับ ({dutyRecords.length})</strong>,{' '}
                <strong>รายจ่าย ({expenses.length})</strong> และรีเซ็ตเงินยกยอดเป็น 0 บาท
                (คงรายชื่อนักเรียนและตั้งค่าห้องไว้)
              </p>
            ) : (
              <p>
                ระบบจะลบ <strong>ข้อมูลทั้งหมดทุกหมวด</strong> รวมถึงรายชื่อนักเรียน ({students.length} คน),
                รอบเก็บเงิน, สลิปการโอน, ประวัติเวร และรายจ่ายทั้งหมด
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={handleDownloadJsonBackup}
            className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 hover:bg-sky-100 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            ดาวน์โหลดไฟล์สำรอง (.json) ก่อนล้างข้อมูล
          </button>

          <div>
            <label htmlFor="wipe-confirm-phrase" className="block text-sm font-medium text-slate-700 mb-1.5">
              พิมพ์คำว่า <strong className="text-rose-700">{WIPE_PHRASE}</strong> เพื่อยืนยัน
            </label>
            <input
              id="wipe-confirm-phrase"
              type="text"
              value={wipeConfirmText}
              onChange={(e) => setWipeConfirmText(e.target.value)}
              placeholder={WIPE_PHRASE}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-rose-300 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 outline-none text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={wipingBusy}
              onClick={() => setWipeMode(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              disabled={wipingBusy || wipeConfirmText.trim() !== WIPE_PHRASE}
              onClick={handleConfirmWipe}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {wipingBusy && <Loader2 className="w-4 h-4 animate-spin" />}
              ยืนยันล้างข้อมูล
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
