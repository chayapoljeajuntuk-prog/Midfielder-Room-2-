import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Info,
  KeyRound,
  Loader2,
  X,
} from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} max-h-[92vh] flex flex-col bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-sky-200/80 overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 bg-gradient-to-r from-sky-50/85 via-white to-pink-50/85 border-b border-sky-100/80 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
              {title}
            </h2>
            {subtitle && <p className="text-xs sm:text-sm text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="min-w-[40px] min-h-[40px] -mr-2 -mt-1 flex items-center justify-center rounded-xl text-slate-400 hover:text-pink-600 hover:bg-pink-50/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 flex-1">{children}</div>
      </div>
    </div>
  );
}

interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'primary';
  loading?: boolean;
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'ยืนยัน',
  cancelLabel = 'ยกเลิก',
  variant = 'danger',
  loading = false,
}: ConfirmModalProps) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md">
      <div className="space-y-5">
        <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-line">{description}</p>
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`min-h-[44px] px-5 py-2 rounded-xl text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
              variant === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-sky-600 hover:bg-sky-700'
            }`}
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface ImageViewerModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  imageUrl?: string;
  driveFileUrl?: string;
  subtitle?: string;
  loading?: boolean;
}

export function ImageViewerModal({
  open,
  onClose,
  title,
  imageUrl,
  driveFileUrl,
  subtitle,
  loading = false,
}: ImageViewerModalProps) {
  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={subtitle} maxWidthClass="max-w-xl">
      <div className="space-y-4">
        {loading ? (
          <div className="h-64 rounded-2xl bg-slate-50 border border-slate-100 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
            <span className="text-sm">กำลังโหลดหลักฐาน...</span>
          </div>
        ) : imageUrl ? (
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-2 flex items-center justify-center">
            <img
              src={imageUrl}
              alt={title}
              referrerPolicy="no-referrer"
              className="max-h-[60vh] w-auto rounded-xl object-contain"
            />
          </div>
        ) : (
          <div className="h-48 rounded-2xl bg-sky-50/60 border border-sky-100 flex flex-col items-center justify-center gap-2 text-slate-600 p-4 text-center">
            <ImageIcon className="w-8 h-8 text-sky-500" />
            <p className="text-sm font-medium text-slate-700">
              ไฟล์หลักฐานถูกจัดเก็บบน Google Drive เรียบร้อยแล้ว
            </p>
            <p className="text-xs text-slate-500">
              (ลบภาพออกจาก Firestore เพื่อประหยัดพื้นที่ฐานข้อมูลอัตโนมัติ)
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {driveFileUrl ? (
            <a
              href={driveFileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-50 text-sky-700 hover:bg-sky-100 text-sm font-medium transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
              เปิดดูไฟล์ต้นฉบับบน Google Drive
            </a>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors cursor-pointer"
          >
            ปิด
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface TreasurerPinModalProps {
  open: boolean;
  onClose: () => void;
  onVerify: (pin: string) => Promise<boolean>;
}

export function TreasurerPinModal({ open, onClose, onVerify }: TreasurerPinModalProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (open) {
      setPin('');
      setError('');
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) {
      setError('กรุณากรอกรหัสผ่าน PIN');
      return;
    }
    setChecking(true);
    setError('');
    try {
      const ok = await onVerify(pin.trim());
      if (!ok) {
        setError('รหัสผ่าน PIN ไม่ถูกต้อง กรุณาลองใหม่');
      } else {
        onClose();
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="เข้าสู่โหมดเหรัญญิก"
      subtitle="กรอกรหัสผ่าน PIN เพื่อปลดล็อกสิทธิ์จัดการระบบและตั้งค่า"
      maxWidthClass="max-w-sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="rounded-2xl bg-gradient-to-br from-sky-50 to-pink-50 border border-sky-100 p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white text-sky-600 flex items-center justify-center shadow-xs shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            สำหรับเหรัญญิกประจำห้องเท่านั้น (ค่าเริ่มต้นระบบใหม่คือ{' '}
            <span className="font-money font-semibold text-slate-900">1234</span>{' '}
            สามารถเปลี่ยนได้ในหน้าตั้งค่า)
          </p>
        </div>

        <div>
          <label htmlFor="treasurer-pin-input" className="block text-sm font-medium text-slate-700 mb-1.5">
            รหัสผ่าน PIN
          </label>
          <input
            id="treasurer-pin-input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              if (error) setError('');
            }}
            placeholder="กรอกรหัส PIN 4–8 หลัก"
            className="w-full min-h-[48px] px-4 rounded-xl border border-slate-200 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 outline-none text-center text-xl tracking-[0.4em] font-money"
          />
          {error && (
            <p className="mt-2 text-xs text-rose-600 flex items-center gap-1.5" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={checking}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-pink-500 text-white text-sm font-semibold hover:opacity-95 transition-opacity inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {checking && <Loader2 className="w-4 h-4 animate-spin" />}
            ปลดล็อกสิทธิ์
          </button>
        </div>
      </form>
    </Modal>
  );
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed top-16 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-2xl shadow-lg border bg-white ${
            toast.type === 'success'
              ? 'border-emerald-200 text-emerald-900'
              : toast.type === 'error'
              ? 'border-rose-200 text-rose-900'
              : 'border-sky-200 text-sky-900'
          }`}
        >
          {toast.type === 'success' && (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          )}
          {toast.type === 'error' && (
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          )}
          {toast.type === 'info' && <Info className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />}
          <p className="text-sm font-medium flex-1 leading-snug">{toast.text}</p>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="ปิดการแจ้งเตือน"
            className="text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
