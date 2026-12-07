import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  FolderTree,
  HardDrive,
  ImagePlus,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Square,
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
  buildSlipMigrationPlan,
  DRIVE_ROOT_CATEGORIES,
} from '../utils/driveOrganizer';
import {
  clearDriveFolderCache,
  deleteDriveFile,
  fetchDriveFilePreviewBlobUrl,
  listDriveFolderFiles,
  uploadOrganizedBackupToDrive,
  uploadOrganizedImageToDrive,
} from '../services/driveService';
import {
  fetchCanonicalDutySlip,
  fetchCanonicalExpenseReceipt,
  fetchCanonicalPaymentSlip,
  LAZY_SLIP_MARKER,
  restoreFromBackupBundle,
  saveClassroomSettings,
  upsertDutyRecord,
  upsertExpense,
  upsertFundPayment,
  wipeClassroomData,
  writeClassroomSnapshotNow,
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

  // Bulk Slip Organizer / Migration to Google Drive
  const [confirmMigrateOpen, setConfirmMigrateOpen] = useState(false);
  const [migratingSlips, setMigratingSlips] = useState(false);
  const [migrationProgress, setMigrationProgress] = useState<{
    done: number;
    total: number;
    succeeded: number;
    failed: number;
    currentLabel: string;
    currentFolder: string;
  } | null>(null);
  const cancelMigrationRef = useRef(false);

  // High-Security Wipe Modal
  const [wipeMode, setWipeMode] = useState<'financial_only' | 'all' | null>(null);
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [wipingBusy, setWipingBusy] = useState(false);

  const migrationPlan = useMemo(
    () =>
      buildSlipMigrationPlan({
        students,
        fundRounds,
        payments,
        dutyRecords,
        expenses,
      }),
    [students, fundRounds, payments, dutyRecords, expenses],
  );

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
    payments: payments.map((p) =>
      p.slipDataUrl === LAZY_SLIP_MARKER ? { ...p, slipDataUrl: '' } : p,
    ),
    dutyRecords: dutyRecords.map((d) =>
      d.slipDataUrl === LAZY_SLIP_MARKER ? { ...d, slipDataUrl: '' } : d,
    ),
    expenses: expenses.map((e) =>
      e.receiptDataUrl === LAZY_SLIP_MARKER ? { ...e, receiptDataUrl: '' } : e,
    ),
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
      const uploaded = await uploadOrganizedBackupToDrive({
        accessToken: driveAccessToken,
        rootFolderId: form.driveFolderId || settings.driveFolderId,
        classroomName: form.classroomName || settings.classroomName,
        data: bundle,
        isoDate: getTodayIsoDate(),
      });
      onNotify(
        'success',
        `สำรองข้อมูลไฟล์ ${uploaded.name} เข้าโฟลเดอร์ ${uploaded.folderPathLabel || DRIVE_ROOT_CATEGORIES.BACKUP} เรียบร้อยแล้ว`,
      );
      loadDriveFiles();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'สำรองข้อมูลเข้า Google Drive ไม่สำเร็จ');
    } finally {
      setBackingUpDrive(false);
    }
  };

  const handleConfirmMigrateSlipsToDrive = async () => {
    if (!driveAccessToken) {
      setConfirmMigrateOpen(false);
      onNotify('info', 'กรุณาเข้าสู่ระบบ Google Drive ก่อนย้ายสลิป');
      return;
    }
    const itemsSnapshot = [...migrationPlan.items];
    if (itemsSnapshot.length === 0) {
      setConfirmMigrateOpen(false);
      return;
    }

    setConfirmMigrateOpen(false);
    setMigratingSlips(true);
    cancelMigrationRef.current = false;
    clearDriveFolderCache();

    const rootFolderId = (form.driveFolderId || settings.driveFolderId || '').trim();
    const roomName = (form.classroomName || settings.classroomName || 'กองกลางห้อง2').trim();

    let succeeded = 0;
    let failed = 0;
    let lastError = '';
    const nextPayments = [...payments];
    const nextDutyRecords = [...dutyRecords];
    const nextExpenses = [...expenses];

    const flushSnapshot = async () => {
      try {
        await writeClassroomSnapshotNow({
          settings,
          students,
          fundRounds,
          payments: nextPayments,
          dutyRecords: nextDutyRecords,
          expenses: nextExpenses,
        });
      } catch {
        // Best-effort snapshot refresh during bulk migration
      }
    };

    setMigrationProgress({
      done: 0,
      total: itemsSnapshot.length,
      succeeded: 0,
      failed: 0,
      currentLabel: itemsSnapshot[0].label,
      currentFolder: itemsSnapshot[0].target.folderPath.join(' / '),
    });

    try {
      for (let idx = 0; idx < itemsSnapshot.length; idx += 1) {
        if (cancelMigrationRef.current) break;
        const item = itemsSnapshot[idx];

        setMigrationProgress({
          done: idx,
          total: itemsSnapshot.length,
          succeeded,
          failed,
          currentLabel: item.label,
          currentFolder: item.target.folderPath.join(' / '),
        });

        try {
          let resolvedDataUrl = item.dataUrl;
          if (resolvedDataUrl === LAZY_SLIP_MARKER) {
            if (item.kind === 'fund' && item.payment) {
              resolvedDataUrl = await fetchCanonicalPaymentSlip(item.payment.id);
            } else if (item.kind === 'duty' && item.dutyRecord) {
              resolvedDataUrl = await fetchCanonicalDutySlip(item.dutyRecord.id);
            } else if (item.kind === 'expense' && item.expense) {
              resolvedDataUrl = await fetchCanonicalExpenseReceipt(item.expense.id);
            }
          }

          if (!resolvedDataUrl || !resolvedDataUrl.startsWith('data:image/')) {
            // Slip was already cleared on the canonical doc; mark cleanly in local snapshot copy
            if (item.kind === 'fund' && item.payment) {
              const i = nextPayments.findIndex((p) => p.id === item.payment!.id);
              if (i !== -1) nextPayments[i] = { ...nextPayments[i], slipDataUrl: '' };
            } else if (item.kind === 'duty' && item.dutyRecord) {
              const i = nextDutyRecords.findIndex((d) => d.id === item.dutyRecord!.id);
              if (i !== -1) nextDutyRecords[i] = { ...nextDutyRecords[i], slipDataUrl: '' };
            } else if (item.kind === 'expense' && item.expense) {
              const i = nextExpenses.findIndex((e) => e.id === item.expense!.id);
              if (i !== -1) nextExpenses[i] = { ...nextExpenses[i], receiptDataUrl: '' };
            }
            succeeded += 1;
            continue;
          }

          const uploaded = await uploadOrganizedImageToDrive(
            driveAccessToken,
            rootFolderId,
            roomName,
            item.target,
            resolvedDataUrl,
          );

          if (item.kind === 'fund' && item.payment) {
            const updatedPay: Omit<FundPayment, 'id'> = {
              roundId: item.payment.roundId,
              studentId: item.payment.studentId,
              amount: item.payment.amount,
              status: item.payment.status,
              paymentMethod: item.payment.paymentMethod,
              payerAccountType: item.payment.payerAccountType,
              payerAccountName: item.payment.payerAccountName,
              transferDateTime: item.payment.transferDateTime,
              slipDataUrl: '',
              driveFileId: uploaded.id,
              driveFileUrl: uploaded.webViewLink,
              driveFileName: uploaded.name,
              rejectReason: item.payment.rejectReason,
              submittedAt: item.payment.submittedAt,
              reviewedAt: item.payment.reviewedAt,
            };
            await upsertFundPayment(item.payment.id, updatedPay, { skipSnapshotSync: true });
            const i = nextPayments.findIndex((p) => p.id === item.payment!.id);
            if (i !== -1) nextPayments[i] = { id: item.payment.id, ...updatedPay };
          } else if (item.kind === 'duty' && item.dutyRecord) {
            const updatedDuty = {
              date: item.dutyRecord.date,
              dayOfWeek: item.dutyRecord.dayOfWeek,
              studentId: item.dutyRecord.studentId,
              status: item.dutyRecord.status,
              swappedWithStudentId: item.dutyRecord.swappedWithStudentId,
              fineAmount: item.dutyRecord.fineAmount,
              fineStatus: item.dutyRecord.fineStatus,
              paymentMethod: item.dutyRecord.paymentMethod,
              payerAccountType: item.dutyRecord.payerAccountType,
              payerAccountName: item.dutyRecord.payerAccountName,
              transferDateTime: item.dutyRecord.transferDateTime,
              slipDataUrl: '',
              driveFileId: uploaded.id,
              driveFileUrl: uploaded.webViewLink,
              driveFileName: uploaded.name,
              note: item.dutyRecord.note,
            };
            await upsertDutyRecord(updatedDuty, item.dutyRecord, { skipSnapshotSync: true });
            const i = nextDutyRecords.findIndex((d) => d.id === item.dutyRecord!.id);
            if (i !== -1) {
              nextDutyRecords[i] = {
                ...nextDutyRecords[i],
                ...updatedDuty,
                updatedAt: new Date().toISOString(),
              };
            }
          } else if (item.kind === 'expense' && item.expense) {
            const updatedExp = {
              title: item.expense.title,
              amount: item.expense.amount,
              category: item.expense.category,
              date: item.expense.date,
              recordedBy: item.expense.recordedBy,
              note: item.expense.note,
              receiptDataUrl: '',
              driveFileId: uploaded.id,
              driveFileUrl: uploaded.webViewLink,
            };
            await upsertExpense(updatedExp, item.expense, { skipSnapshotSync: true });
            const i = nextExpenses.findIndex((e) => e.id === item.expense!.id);
            if (i !== -1) {
              nextExpenses[i] = {
                ...nextExpenses[i],
                ...updatedExp,
                updatedAt: new Date().toISOString(),
              };
            }
          }
          succeeded += 1;
          if (succeeded % 10 === 0) {
            await flushSnapshot();
          }
        } catch (err) {
          failed += 1;
          lastError = err instanceof Error ? err.message : String(err);
          // Stop early if token expired or Firestore quota exhausted to avoid wasting Drive API calls
          const lower = lastError.toLowerCase();
          if (
            lower.includes('401') ||
            lower.includes('หมดอายุ') ||
            lower.includes('quota') ||
            lower.includes('resource-exhausted')
          ) {
            break;
          }
        }
      }

      if (succeeded > 0) {
        await flushSnapshot();
      }

      setMigrationProgress((prev) =>
        prev
          ? {
              ...prev,
              done: succeeded + failed,
              succeeded,
              failed,
            }
          : null,
      );

      if (cancelMigrationRef.current) {
        onNotify(
          'info',
          `หยุดชั่วคราวแล้ว — ย้ายขึ้น Google Drive สำเร็จ ${succeeded} ไฟล์ (สามารถกดย้ายต่อได้ภายหลัง)`,
        );
      } else if (failed === 0) {
        onNotify(
          'success',
          `ย้ายและจัดหมวดหมู่สลิปทั้งหมด ${succeeded} ไฟล์ขึ้น Google Drive และล้างภาพออกจาก Firestore เรียบร้อยแล้ว!`,
        );
      } else {
        onNotify(
          'error',
          `ย้ายสำเร็จ ${succeeded} ไฟล์ ไม่สำเร็จ ${failed} ไฟล์${
            lastError.toLowerCase().includes('quota') || lastError.toLowerCase().includes('resource-exhausted')
              ? ' (โควตา Firebase วันนี้เต็ม กรุณากดทำต่อหลังโควตารีเซ็ต)'
              : ''
          }`,
        );
      }
      loadDriveFiles();
    } finally {
      setMigratingSlips(false);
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
          <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/70 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
              สำรองข้อมูล ส่งออกรายงาน และกู้คืนระบบ
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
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
              className="rounded-xl bg-gradient-to-br from-sky-50/80 via-white to-pink-50/70 dark:from-sky-950/50 dark:via-slate-900/90 dark:to-pink-950/40 border border-sky-100/90 dark:border-slate-700/80 px-3.5 py-3 text-center"
            >
              <span className="block text-xs text-slate-500 dark:text-slate-400">{item.label}</span>
              <span className="mt-1 block text-lg font-bold font-money text-slate-900 dark:text-slate-100">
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
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-sky-200 text-sky-800 hover:bg-sky-50 dark:bg-slate-800/90 dark:border-sky-800/70 dark:text-sky-300 dark:hover:bg-sky-950/60 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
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
            className={`min-h-[44px] px-4 py-2 rounded-xl bg-white border border-pink-200 text-pink-700 hover:bg-pink-50 dark:bg-slate-800/90 dark:border-pink-800/70 dark:text-pink-300 dark:hover:bg-pink-950/50 text-sm font-semibold inline-flex items-center gap-2 ${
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
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">ตั้งค่าห้องเรียนและการเงิน</h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              ปรับแต่งชื่อห้อง เงินยกยอด ค่าปรับเริ่มต้น พร้อมเพย์ รูป QR Code และรหัส PIN เหรัญญิก
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="set-room-name" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                ชื่อห้องเรียน / ชื่อระบบ
              </label>
              <input
                id="set-room-name"
                type="text"
                maxLength={100}
                required
                value={form.classroomName}
                onChange={(e) => setForm((f) => ({ ...f, classroomName: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>

            <div>
              <label htmlFor="set-year" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                ปีการศึกษา (พ.ศ.)
              </label>
              <input
                id="set-year"
                type="text"
                maxLength={20}
                required
                value={form.academicYear}
                onChange={(e) => setForm((f) => ({ ...f, academicYear: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-default-fine" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                ค่าปรับขาดเวรเริ่มต้น (บาท/ครั้ง)
              </label>
              <input
                id="set-default-fine"
                type="number"
                min={0}
                value={form.defaultDutyFine}
                onChange={(e) => setForm((f) => ({ ...f, defaultDutyFine: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-opening-balance" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                เงินยกยอดตั้งต้น (บาท)
              </label>
              <input
                id="set-opening-balance"
                type="number"
                step="any"
                value={form.openingBalance}
                onChange={(e) => setForm((f) => ({ ...f, openingBalance: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-pp-id" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                เบอร์พร้อมเพย์ / เลขบัตรประชาชนพร้อมเพย์
              </label>
              <input
                id="set-pp-id"
                type="text"
                maxLength={32}
                value={form.promptPayId}
                onChange={(e) => setForm((f) => ({ ...f, promptPayId: e.target.value }))}
                placeholder="เช่น 0812345678"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm font-money"
              />
            </div>

            <div>
              <label htmlFor="set-pp-name" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                ชื่อบัญชีพร้อมเพย์
              </label>
              <input
                id="set-pp-name"
                type="text"
                maxLength={100}
                value={form.promptPayName}
                onChange={(e) => setForm((f) => ({ ...f, promptPayName: e.target.value }))}
                placeholder="เช่น นางสาวสมใจ เหรัญญิกห้อง 2"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="set-drive-folder" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                Google Drive Folder ID ปลายทาง (สำหรับเก็บสลิปและไฟล์สำรอง)
              </label>
              <input
                id="set-drive-folder"
                type="text"
                maxLength={128}
                value={form.driveFolderId}
                onChange={(e) => setForm((f) => ({ ...f, driveFolderId: e.target.value }))}
                placeholder="วาง Folder ID จาก URL โฟลเดอร์ Google Drive (เว้นว่างเพื่อบันทึกไว้ที่ My Drive)"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm font-money"
              />
            </div>
          </div>

          {/* Custom QR Code Upload */}
          <div className="rounded-2xl border border-sky-100 dark:border-sky-900/60 bg-sky-50/30 dark:bg-sky-950/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  รูป QR Code พร้อมเพย์ที่อัปโหลดเอง (.jpg)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  หากไม่ได้อัปโหลด ระบบจะสร้าง QR Code พร้อมเพย์อัตโนมัติจากเบอร์ด้านบน
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 dark:bg-slate-800 dark:border-sky-800/70 dark:text-sky-300 dark:hover:bg-sky-950/60 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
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
                    className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-medium cursor-pointer"
                  >
                    ลบรูป QR
                  </button>
                )}
              </div>
            </div>
            {form.customQrDataUrl && (
              <div className="bg-white p-2 rounded-xl border border-slate-200 dark:border-slate-600 inline-block">
                <img
                  src={form.customQrDataUrl}
                  alt="ตัวอย่าง QR Code ของห้อง"
                  className="w-36 h-36 object-contain"
                />
              </div>
            )}
          </div>

          {/* Change Treasurer PIN */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label htmlFor="set-new-pin" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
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
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm font-money"
              />
            </div>
            <div>
              <label htmlFor="set-confirm-pin" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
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
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm font-money"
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
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/70 dark:text-sky-400 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                เชื่อมต่อ Google Drive และจัดระเบียบโฟลเดอร์สลิป
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                จัดแยกโฟลเดอร์อัตโนมัติตาม <strong className="text-slate-700 dark:text-slate-200">หมวดหมู่ → เดือน (พ.ศ.) → รอบเก็บเงิน → เลขที่ 01–36</strong> พร้อมตั้งสิทธิ์ดูผ่านลิงก์และล้างรูปออกจาก Firestore เพื่อประหยัดโควตากว่า 95%
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {driveAccessToken && driveUser ? (
              <>
                <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                  เชื่อมต่อแล้ว: {driveUser.email}
                </span>
                <button
                  type="button"
                  onClick={loadDriveFiles}
                  disabled={loadingDriveFiles}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDriveFiles ? 'animate-spin' : ''}`} />
                  รีเฟรช
                </button>
                <button
                  type="button"
                  onClick={onGoogleDriveSignOut}
                  className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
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

        {/* Folder Organization Structure & One-Click Migration Card */}
        <div className="rounded-2xl bg-white/85 dark:bg-slate-900/75 border border-sky-200/80 dark:border-slate-700/80 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-100 to-pink-100 dark:from-sky-900/70 dark:to-pink-900/60 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                <FolderTree className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                  โครงสร้างโฟลเดอร์บน Google Drive และย้ายสลิปเก่าทั้งหมด
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  ทุกไฟล์จะเรียงตามเดือน (พ.ศ.) และเลขที่นักเรียน 01–36 ตรวจสอบย้อนหลังได้ทันที
                </p>
              </div>
            </div>

            {migrationPlan.totalCount > 0 ? (
              <button
                type="button"
                disabled={migratingSlips || !driveAccessToken}
                onClick={() => setConfirmMigrateOpen(true)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-pink-500 hover:opacity-95 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
              >
                {migratingSlips ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudUpload className="w-4 h-4" />
                )}
                ย้ายสลิปขึ้น Google Drive ({migrationPlan.totalCount} ไฟล์)
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 rounded-xl px-3 py-2 shrink-0">
                <CheckCircle2 className="w-4 h-4" />
                ย้ายสลิปครบทุกไฟล์แล้ว
              </span>
            )}
          </div>

          {/* Visual Folder Tree Blueprint */}
          <div className="rounded-xl bg-slate-50/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 p-3 text-xs text-slate-700 dark:text-slate-300 font-money space-y-1.5 overflow-x-auto">
            <p className="font-sans font-semibold text-slate-800 dark:text-slate-100 mb-1">
              โฟลเดอร์หลัก: {form.driveFolderId.trim() ? 'โฟลเดอร์ตาม Folder ID ที่ตั้งไว้' : `My Drive / ${form.classroomName || settings.classroomName || 'กองกลางห้อง2'}`}
            </p>
            <p className="whitespace-nowrap">
              ├─ <strong className="text-sky-700 dark:text-sky-400">{DRIVE_ROOT_CATEGORIES.FUND}/</strong>2569-12_ธันวาคม/2569-12-10_ชื่อรอบ/เลขที่_01_ชื่อ_วันที่_20บาท.webp
            </p>
            <p className="whitespace-nowrap">
              ├─ <strong className="text-pink-700 dark:text-pink-400">{DRIVE_ROOT_CATEGORIES.DUTY}/</strong>2569-12_ธันวาคม/เลขที่_05_ชื่อ_เวรวันที่_10บาท.webp
            </p>
            <p className="whitespace-nowrap">
              ├─ <strong className="text-amber-700 dark:text-amber-400">{DRIVE_ROOT_CATEGORIES.EXPENSE}/</strong>2569-12_ธันวาคม/2569-12-06_หมวดหมู่_ชื่อรายการ.webp
            </p>
            <p className="whitespace-nowrap">
              └─ <strong className="text-emerald-700 dark:text-emerald-400">{DRIVE_ROOT_CATEGORIES.BACKUP}/</strong>2569-12_ธันวาคม/backup_{form.classroomName || 'กองกลางห้อง2'}_2569-12-06.json
            </p>
          </div>

          {/* Live Pending Migration Stats */}
          {migrationPlan.totalCount > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/50 border border-sky-100 dark:border-sky-800/60 px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400 block">สลิปเก็บเงินค้างใน DB</span>
                <strong className="text-sm font-money text-sky-800 dark:text-sky-300">{migrationPlan.fundCount} ไฟล์</strong>
              </div>
              <div className="rounded-xl bg-pink-50/70 dark:bg-pink-950/50 border border-pink-100 dark:border-pink-800/60 px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400 block">สลิปค่าปรับเวรค้างใน DB</span>
                <strong className="text-sm font-money text-pink-800 dark:text-pink-300">{migrationPlan.dutyCount} ไฟล์</strong>
              </div>
              <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/50 border border-amber-100 dark:border-amber-800/60 px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400 block">ใบเสร็จรายจ่ายค้างใน DB</span>
                <strong className="text-sm font-money text-amber-800 dark:text-amber-300">{migrationPlan.expenseCount} ไฟล์</strong>
              </div>
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/50 border border-emerald-100 dark:border-emerald-800/60 px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400 block">ลดโควตาอ่านต่อครั้งได้</span>
                <strong className="text-sm font-money text-emerald-800 dark:text-emerald-300">
                  ~{migrationPlan.estimatedReadUnitsSavedPerOpen} units ({migrationPlan.estimatedKb.toLocaleString()} KB)
                </strong>
              </div>
            </div>
          )}

          {!driveAccessToken && migrationPlan.totalCount > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 rounded-xl px-3 py-2">
              กรุณากดปุ่ม <strong>Sign in with Google</strong> ด้านบนก่อน จึงจะสามารถกดย้ายสลิปขึ้น Google Drive ได้
            </p>
          )}

          {/* Live Progress Bar while Migrating */}
          {migratingSlips && migrationProgress && (
            <div className="rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  กำลังจัดหมวดหมู่และย้ายไฟล์ {migrationProgress.done} / {migrationProgress.total}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    cancelMigrationRef.current = true;
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  หยุดชั่วคราว
                </button>
              </div>
              <div className="w-full h-2.5 rounded-full bg-white dark:bg-slate-800 overflow-hidden border border-sky-100 dark:border-sky-800/60">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-pink-500 transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((migrationProgress.done / Math.max(1, migrationProgress.total)) * 100),
                    )}%`,
                  }}
                />
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5">
                <p className="truncate">
                  ไฟล์ปัจจุบัน: <strong className="text-slate-800 dark:text-slate-100">{migrationProgress.currentLabel}</strong>
                </p>
                <p className="truncate font-money text-sky-700 dark:text-sky-400">
                  โฟลเดอร์: {migrationProgress.currentFolder}
                </p>
              </div>
            </div>
          )}
        </div>

        {driveAccessToken ? (
          loadingDriveFiles ? (
            <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-sky-600 dark:text-sky-400" />
              กำลังโหลดไฟล์ในโฟลเดอร์ Google Drive...
            </div>
          ) : driveFiles.length === 0 ? (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-200 dark:border-slate-700 p-6 text-center space-y-1">
              <FolderOpen className="w-7 h-7 mx-auto text-slate-400 dark:text-slate-500" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">ไม่พบไฟล์ในโฟลเดอร์ปลายทาง</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl overflow-hidden bg-white/80 dark:bg-slate-900/75">
              {driveFiles.map((file) => {
                const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
                return (
                  <div
                    key={file.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-sky-50/30 dark:hover:bg-slate-800/60"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      {isFolder && <FolderOpen className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{file.name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-money">
                          {isFolder ? 'โฟลเดอร์' : file.createdTime ? formatThaiBuddhistDate(file.createdTime) : ''}
                          {!isFolder && file.size
                            ? ` · ${Math.max(1, Math.round(Number(file.size) / 1024))} KB`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isFolder ? (
                        <a
                          href={file.webViewLink || `https://drive.google.com/drive/folders/${file.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-3 rounded-lg border border-sky-200 dark:border-sky-800/70 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/60 text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          เปิดโฟลเดอร์
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handlePreviewDriveFile(file)}
                          className="min-h-[36px] px-3 rounded-lg border border-sky-200 dark:border-sky-800/70 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/60 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          เปิดดู
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeletingDriveFile(file)}
                        className="min-h-[36px] px-3 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        ลบ
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="rounded-xl bg-sky-50/40 dark:bg-sky-950/35 border border-sky-100 dark:border-sky-900/60 px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
            เข้าสู่ระบบด้วยบัญชี Google ด้านบนเพื่อเปิดใช้งานการอัปโหลดสลิปแยกโฟลเดอร์อัตโนมัติ สำรองข้อมูลเข้า Drive และจัดการไฟล์ในโฟลเดอร์
          </div>
        )}
      </section>

      {/* 4. High-Security Data Wipe */}
      <section className="rounded-2xl bg-rose-50/50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/70 p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-900/60 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-rose-900 dark:text-rose-200">
              ล้างข้อมูลระบบ (ความปลอดภัยระดับสูง)
            </h2>
            <p className="text-xs sm:text-sm text-rose-700 dark:text-rose-300/90">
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
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white dark:bg-slate-900/80 border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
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
            <div className="rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-100 dark:border-sky-800/60 p-3.5 text-xs text-slate-700 dark:text-slate-300 space-y-1">
              <p>
                รูปแบบไฟล์:{' '}
                <strong className="text-sky-800 dark:text-sky-300">
                  {pendingRestore.sourceFormat === 'legacy'
                    ? 'ไฟล์สำรองจากเว็บเดิม (แปลงโครงสร้างอัตโนมัติ)'
                    : pendingRestore.sourceFormat === 'hybrid'
                    ? 'ไฟล์สำรองแบบผสม (แปลงโครงสร้างอัตโนมัติ)'
                    : 'ไฟล์สำรองระบบปัจจุบัน'}
                </strong>
              </p>
              <p>
                ชื่อห้องในไฟล์สำรอง: <strong className="text-slate-900 dark:text-slate-100">{pendingRestore.bundle.settings.classroomName}</strong>
              </p>
              <p>
                วันที่ส่งออก:{' '}
                <span className="font-money">
                  {formatThaiBuddhistDate(pendingRestore.bundle.exportedAt)}
                </span>
              </p>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm">
              {[
                { label: 'รายชื่อนักเรียน', count: pendingRestore.bundle.students.length },
                { label: 'รอบเก็บเงินกองกลาง', count: pendingRestore.bundle.fundRounds.length },
                { label: 'รายการชำระเงิน / สลิป', count: pendingRestore.bundle.payments.length },
                { label: 'ประวัติเวรและค่าปรับ', count: pendingRestore.bundle.dutyRecords.length },
                { label: 'รายการรายจ่ายห้อง', count: pendingRestore.bundle.expenses.length },
              ].map((row) => (
                <div key={row.label} className="px-4 py-2.5 flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-300">{row.label}</span>
                  <span className="font-money font-bold text-slate-900 dark:text-slate-100">{row.count} รายการ</span>
                </div>
              ))}
            </div>

            {pendingRestore.warnings.length > 0 && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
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
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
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

      {/* Confirm Bulk Slip Migration to Google Drive Modal */}
      <ConfirmModal
        open={confirmMigrateOpen}
        onClose={() => setConfirmMigrateOpen(false)}
        onConfirm={handleConfirmMigrateSlipsToDrive}
        variant="primary"
        title="ยืนยันย้ายและจัดระเบียบสลิปขึ้น Google Drive"
        description={`ระบบจะสร้างโฟลเดอร์แยกหมวดหมู่ → เดือน (พ.ศ.) → รอบเก็บเงิน และอัปโหลดไฟล์เรียงตามเลขที่นักเรียน 01–36 รวมทั้งหมด ${migrationPlan.totalCount} ไฟล์:\n\n• สลิปเก็บเงินกองกลาง: ${migrationPlan.fundCount} ไฟล์\n• สลิปค่าปรับเวร: ${migrationPlan.dutyCount} ไฟล์\n• ใบเสร็จรายจ่าย: ${migrationPlan.expenseCount} ไฟล์\n\nเมื่ออัปโหลดแต่ละไฟล์ขึ้น Google Drive สำเร็จแล้ว ระบบจะตั้งสิทธิ์ให้ทุกคนที่มีลิงก์เปิดดูได้ และล้างภาพออกจาก Firestore เพื่อลดโควตาการอ่านลงประมาณ ${migrationPlan.estimatedReadUnitsSavedPerOpen} read units ต่อการเปิดเว็บ 1 ครั้ง`}
        confirmLabel={`เริ่มย้าย ${migrationPlan.totalCount} ไฟล์ขึ้น Drive`}
        cancelLabel="ยกเลิก"
      />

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
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 p-3.5 text-xs text-rose-800 dark:text-rose-200 space-y-1.5 leading-relaxed">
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
            className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800/70 text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            ดาวน์โหลดไฟล์สำรอง (.json) ก่อนล้างข้อมูล
          </button>

          <div>
            <label htmlFor="wipe-confirm-phrase" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1.5">
              พิมพ์คำว่า <strong className="text-rose-700 dark:text-rose-400">{WIPE_PHRASE}</strong> เพื่อยืนยัน
            </label>
            <input
              id="wipe-confirm-phrase"
              type="text"
              value={wipeConfirmText}
              onChange={(e) => setWipeConfirmText(e.target.value)}
              placeholder={WIPE_PHRASE}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-rose-500 focus:ring-2 focus:ring-rose-200 dark:focus:ring-rose-500/30 outline-none text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={wipingBusy}
              onClick={() => setWipeMode(null)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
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
