import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  Check,
  Copy,
  ImagePlus,
  Loader2,
  QrCode,
  Upload,
} from 'lucide-react';
import { ClassroomSettings, Student } from '../types/models';
import { formatMoney, getStudentShortName } from '../utils/finance';
import { getNowLocalDateTimeInput } from '../utils/formatting';
import {
  CompressedImageResult,
  compressImageFileWithStats,
  formatFileSizeLabel,
  SLIP_COMPRESS_PRESET,
} from '../utils/imageCompress';
import { generatePromptPayQrDataUrl } from '../utils/promptpay';
import { Modal } from './CommonModals';

export interface PaymentSubmissionPayload {
  paymentMethod: 'promptpay' | 'cash';
  payerAccountType: 'self' | 'parent';
  payerAccountName: string;
  transferDateTime: string;
  slipDataUrl: string;
}

interface PaymentSlipModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  itemLabel: string;
  amount: number;
  student: Student | null;
  settings: ClassroomSettings;
  submitting: boolean;
  onSubmit: (payload: PaymentSubmissionPayload) => Promise<void>;
}

export function PaymentSlipModal({
  open,
  onClose,
  title,
  itemLabel,
  amount,
  student,
  settings,
  submitting,
  onSubmit,
}: PaymentSlipModalProps) {
  const [paymentMethod, setPaymentMethod] = useState<'promptpay' | 'cash'>('promptpay');
  const [payerAccountType, setPayerAccountType] = useState<'self' | 'parent'>('self');
  const [payerAccountName, setPayerAccountName] = useState('');
  const [transferDateTime, setTransferDateTime] = useState(getNowLocalDateTimeInput());
  const [slipDataUrl, setSlipDataUrl] = useState('');
  const [slipStats, setSlipStats] = useState<Pick<
    CompressedImageResult,
    'originalBytes' | 'compressedBytes' | 'savedPercent' | 'width' | 'height'
  > | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [autoQrUrl, setAutoQrUrl] = useState('');
  const [qrMode, setQrMode] = useState<'custom' | 'auto'>(
    settings.customQrDataUrl ? 'custom' : 'auto',
  );
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !student) return;
    setPaymentMethod('promptpay');
    setPayerAccountType('self');
    setPayerAccountName(getStudentShortName(student));
    setTransferDateTime(getNowLocalDateTimeInput());
    setSlipDataUrl('');
    setSlipStats(null);
    setError('');
    setQrMode(settings.customQrDataUrl ? 'custom' : 'auto');
  }, [open, student, settings.customQrDataUrl]);

  useEffect(() => {
    let active = true;
    if (!open || !settings.promptPayId) {
      setAutoQrUrl('');
      return;
    }
    generatePromptPayQrDataUrl(settings.promptPayId, amount)
      .then((url) => {
        if (active) setAutoQrUrl(url);
      })
      .catch(() => {
        if (active) setAutoQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [open, settings.promptPayId, amount]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setCompressing(true);
    try {
      const result = await compressImageFileWithStats(file, SLIP_COMPRESS_PRESET);
      setSlipDataUrl(result.dataUrl);
      setSlipStats({
        originalBytes: result.originalBytes,
        compressedBytes: result.compressedBytes,
        savedPercent: result.savedPercent,
        width: result.width,
        height: result.height,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถบีบอัดรูปสลิปได้');
    } finally {
      setCompressing(false);
      e.target.value = '';
    }
  };

  const handleCopyPromptPay = async () => {
    if (!settings.promptPayId) return;
    try {
      await navigator.clipboard.writeText(settings.promptPayId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted context
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payerAccountName.trim()) {
      setError('กรุณาระบุชื่อบัญชีผู้โอนหรือชื่อผู้ชำระเงิน');
      return;
    }
    if (!transferDateTime) {
      setError('กรุณาระบุวันที่และเวลาที่โอนเงิน');
      return;
    }
    if (paymentMethod === 'promptpay' && !slipDataUrl) {
      setError('กรุณาแนบรูปสลิปการโอนเงินสำหรับวิธีชำระพร้อมเพย์');
      return;
    }

    setError('');
    await onSubmit({
      paymentMethod,
      payerAccountType,
      payerAccountName: payerAccountName.trim(),
      transferDateTime,
      slipDataUrl,
    });
  };

  const activeQrSrc =
    qrMode === 'custom' && settings.customQrDataUrl ? settings.customQrDataUrl : autoQrUrl;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={
        student
          ? `เลขที่ ${student.number} ${getStudentShortName(student)} · ${itemLabel}`
          : itemLabel
      }
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleFormSubmit} className="space-y-4">
        {/* Amount banner */}
        <div className="rounded-2xl bg-gradient-to-r from-sky-50 to-pink-50 border border-sky-100 px-4 py-3 flex items-center justify-between gap-3">
          <span className="text-sm font-medium text-slate-700">ยอดที่ต้องชำระ</span>
          <span className="text-xl font-bold font-money text-sky-700">{formatMoney(amount)}</span>
        </div>

        {/* Payment Method Selector */}
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">วิธีชำระเงิน</label>
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setPaymentMethod('promptpay')}
              className={`min-h-[44px] rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                paymentMethod === 'promptpay'
                  ? 'bg-white text-sky-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <QrCode className="w-4 h-4" />
              พร้อมเพย์ (โอนเงิน)
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethod('cash')}
              className={`min-h-[44px] rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                paymentMethod === 'cash'
                  ? 'bg-white text-pink-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Banknote className="w-4 h-4" />
              เงินสด
            </button>
          </div>
        </div>

        {/* PromptPay QR Section */}
        {paymentMethod === 'promptpay' && (
          <div className="rounded-2xl border border-sky-100 bg-sky-50/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-sky-900">QR Code พร้อมเพย์</span>
              {settings.customQrDataUrl && settings.promptPayId && (
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-sky-100">
                  <button
                    type="button"
                    onClick={() => setQrMode('custom')}
                    className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                      qrMode === 'custom'
                        ? 'bg-sky-600 text-white font-medium'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    รูป QR ห้อง
                  </button>
                  <button
                    type="button"
                    onClick={() => setQrMode('auto')}
                    className={`px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                      qrMode === 'auto'
                        ? 'bg-sky-600 text-white font-medium'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    QR ระบุยอดอัตโนมัติ
                  </button>
                </div>
              )}
            </div>

            {activeQrSrc ? (
              <div className="flex flex-col items-center gap-2">
                <div className="bg-white p-3 rounded-2xl border border-sky-100 shadow-xs">
                  <img
                    src={activeQrSrc}
                    alt="QR Code พร้อมเพย์สำหรับชำระเงิน"
                    referrerPolicy="no-referrer"
                    className="w-48 h-48 object-contain"
                  />
                </div>
                <div className="text-center space-y-0.5">
                  {settings.promptPayName && (
                    <p className="text-sm font-semibold text-slate-800">{settings.promptPayName}</p>
                  )}
                  {settings.promptPayId && (
                    <div className="inline-flex items-center gap-2 text-xs text-slate-600">
                      <span className="font-money">{settings.promptPayId}</span>
                      <button
                        type="button"
                        onClick={handleCopyPromptPay}
                        className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-800 font-medium cursor-pointer"
                      >
                        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied ? 'คัดลอกแล้ว' : 'คัดลอก'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 text-center py-4">
                เหรัญญิกยังไม่ได้ตั้งค่าเบอร์พร้อมเพย์หรือรูป QR Code
              </p>
            )}
          </div>
        )}

        {/* Payer Account Type */}
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1.5">ประเภทบัญชีผู้โอน</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setPayerAccountType('self');
                if (student && !payerAccountName.trim()) {
                  setPayerAccountName(getStudentShortName(student));
                }
              }}
              className={`min-h-[44px] px-3 rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
                payerAccountType === 'self'
                  ? 'border-sky-500 bg-sky-50 text-sky-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              บัญชีตัวเอง
            </button>
            <button
              type="button"
              onClick={() => setPayerAccountType('parent')}
              className={`min-h-[44px] px-3 rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
                payerAccountType === 'parent'
                  ? 'border-pink-400 bg-pink-50 text-pink-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              บัญชีผู้ปกครอง
            </button>
          </div>
        </div>

        {/* Payer Account Name */}
        <div>
          <label htmlFor="payer-account-name" className="block text-sm font-medium text-slate-700 mb-1">
            ชื่อบัญชีผู้โอน / ผู้ชำระ
          </label>
          <input
            id="payer-account-name"
            type="text"
            maxLength={120}
            value={payerAccountName}
            onChange={(e) => setPayerAccountName(e.target.value)}
            placeholder="เช่น นางสมหญิง ใจดี"
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 outline-none text-sm"
          />
        </div>

        {/* Transfer DateTime */}
        <div>
          <label htmlFor="transfer-datetime" className="block text-sm font-medium text-slate-700 mb-1">
            วันที่และเวลาที่โอน / ชำระ
          </label>
          <input
            id="transfer-datetime"
            type="datetime-local"
            value={transferDateTime}
            onChange={(e) => setTransferDateTime(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 focus:border-sky-500 focus:ring-2 focus:ring-sky-200 outline-none text-sm font-money"
          />
        </div>

        {/* Slip Upload with auto compression */}
        <div>
          <label htmlFor="slip-file-input" className="block text-sm font-medium text-slate-700 mb-1">
            แนบรูปสลิปการโอนเงิน {paymentMethod === 'cash' && '(ไม่บังคับสำหรับเงินสด)'}
          </label>
          <label
            htmlFor="slip-file-input"
            className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border-2 border-dashed border-sky-200 bg-sky-50/30 hover:bg-sky-50/70 transition-colors cursor-pointer"
          >
            {compressing ? (
              <div className="flex items-center gap-2 text-sky-700 text-sm py-3">
                <Loader2 className="w-5 h-5 animate-spin" />
                กำลังบีบอัดรูปสลิปอัตโนมัติ...
              </div>
            ) : slipDataUrl ? (
              <div className="flex flex-col items-center gap-2 w-full">
                <img
                  src={slipDataUrl}
                  alt="ตัวอย่างสลิปที่แนบ"
                  className="max-h-52 rounded-xl object-contain border border-slate-200 bg-white"
                />
                <div className="text-center space-y-0.5">
                  <span className="text-xs text-sky-700 font-medium inline-flex items-center gap-1">
                    <Upload className="w-3.5 h-3.5" />
                    แตะเพื่อเปลี่ยนรูปสลิป (บีบอัดแล้ว{' '}
                    {slipStats
                      ? formatFileSizeLabel(slipStats.compressedBytes)
                      : `~${Math.round((slipDataUrl.length * 0.75) / 1024)} KB`}
                    )
                  </span>
                  {slipStats && slipStats.savedPercent > 0 && (
                    <p className="text-[11px] text-emerald-700">
                      ลดขนาดลง {slipStats.savedPercent}% จาก {formatFileSizeLabel(slipStats.originalBytes)} ·
                      ขนาดภาพ {slipStats.width}×{slipStats.height}px
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1.5 py-2 text-center">
                <ImagePlus className="w-6 h-6 text-sky-500" />
                <span className="text-sm font-medium text-slate-700">เลือกรูปสลิปจากเครื่อง</span>
                <span className="text-xs text-slate-500">
                  ระบบจะย่อและบีบอัดขนาดให้เล็กลงอัตโนมัติ โดยยังคงความคมชัดให้อ่านรายละเอียดได้ครบ
                </span>
              </div>
            )}
            <input
              id="slip-file-input"
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 flex items-center gap-2" role="alert">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={submitting || compressing}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-gradient-to-r from-sky-600 to-pink-500 text-white text-sm font-semibold hover:opacity-95 transition-opacity inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            ส่งแจ้งชำระเงิน
          </button>
        </div>
      </form>
    </Modal>
  );
}
