import QRCode from 'qrcode';

function crc16CcittFalse(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

export function sanitizePromptPayId(rawId: string): string {
  return rawId.replace(/\D/g, '');
}

/**
 * Generates an official EMVCo Thai PromptPay QR payload string.
 * Supports 10-digit Thai mobile numbers (e.g., 0812345678) and 13-digit National ID / Tax ID.
 */
export function generatePromptPayPayload(rawTarget: string, amount?: number): string {
  const digits = sanitizePromptPayId(rawTarget);
  if (!digits) return '';

  let targetSubTag = '01';
  let formattedTarget = digits;

  if (digits.length === 10 && digits.startsWith('0')) {
    targetSubTag = '01'; // Mobile phone
    formattedTarget = `0066${digits.slice(1)}`;
  } else if (digits.length === 13) {
    targetSubTag = '02'; // National ID / Tax ID
    formattedTarget = digits;
  } else if (digits.length >= 15) {
    targetSubTag = '03'; // E-Wallet ID
    formattedTarget = digits.slice(0, 15);
  } else {
    targetSubTag = '01';
    formattedTarget = digits.padStart(13, '0');
  }

  const merchantAccountInfo =
    tlv('00', 'A000000677010111') + tlv(targetSubTag, formattedTarget);

  const chunks = [
    tlv('00', '01'), // Payload Format Indicator
    tlv('01', amount && amount > 0 ? '12' : '11'), // 12 = Dynamic with amount, 11 = Static
    tlv('29', merchantAccountInfo),
    tlv('58', 'TH'), // Country Code
    tlv('53', '764'), // Currency THB
  ];

  if (amount && amount > 0) {
    chunks.push(tlv('54', amount.toFixed(2)));
  }

  const payloadWithoutCrc = `${chunks.join('')}6304`;
  const crc = crc16CcittFalse(payloadWithoutCrc);
  return `${payloadWithoutCrc}${crc}`;
}

export async function generatePromptPayQrDataUrl(
  promptPayId: string,
  amount?: number,
): Promise<string> {
  const payload = generatePromptPayPayload(promptPayId, amount);
  if (!payload) return '';
  return QRCode.toDataURL(payload, {
    width: 320,
    margin: 2,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}
