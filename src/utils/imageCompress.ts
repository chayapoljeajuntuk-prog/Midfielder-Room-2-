export interface CompressImageOptions {
  maxWidth?: number;
  maxHeight?: number;
  minWidth?: number;
  quality?: number;
  minQuality?: number;
  maxChars?: number;
  preferWebp?: boolean;
}

export interface CompressedImageResult {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  savedPercent: number;
  width: number;
  height: number;
  mimeType: string;
}

/**
 * Balanced presets designed to keep Thai text, amounts, timestamps, and QR codes
 * clearly readable while keeping files compact (~35-65 KB for bank slips).
 */
export const SLIP_COMPRESS_PRESET: Required<CompressImageOptions> = {
  maxWidth: 720,
  maxHeight: 1120,
  minWidth: 480,
  quality: 0.68,
  minQuality: 0.46,
  maxChars: 88000, // ~65 KB binary
  preferWebp: true,
};

export const RECEIPT_COMPRESS_PRESET: Required<CompressImageOptions> = {
  maxWidth: 800,
  maxHeight: 1200,
  minWidth: 520,
  quality: 0.68,
  minQuality: 0.46,
  maxChars: 110000, // ~82 KB binary
  preferWebp: true,
};

export const QR_COMPRESS_PRESET: Required<CompressImageOptions> = {
  maxWidth: 600,
  maxHeight: 600,
  minWidth: 360,
  quality: 0.76,
  minQuality: 0.55,
  maxChars: 90000, // ~67 KB binary
  preferWebp: true,
};

export function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const ratio = Math.min(maxWidth / safeW, maxHeight / safeH, 1);
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const base64 = dataUrl.slice(commaIdx + 1);
  if (!base64) return 0;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function computeSavingsPercent(originalBytes: number, compressedBytes: number): number {
  if (originalBytes <= 0 || compressedBytes >= originalBytes) return 0;
  return Math.min(
    99,
    Math.max(0, Math.round(((originalBytes - compressedBytes) / originalBytes) * 100)),
  );
}

export function formatFileSizeLabel(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

let cachedWebpSupport: boolean | null = null;

function supportsCanvasWebp(): boolean {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  try {
    const probe = document.createElement('canvas');
    probe.width = 2;
    probe.height = 2;
    cachedWebpSupport = probe.toDataURL('image/webp', 0.8).startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const useObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    if (useObjectUrl) {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('รูปแบบไฟล์รูปภาพไม่ถูกต้อง'));
      };
      img.src = objectUrl;
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('รูปแบบไฟล์รูปภาพไม่ถูกต้อง'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.readAsDataURL(file);
  });
}

/**
 * Progressive step-down rendering preserves crisp thin Thai vowels/tone marks
 * and small reference numbers when shrinking large phone screenshots/photos.
 */
function renderProgressiveToCanvas(
  img: HTMLImageElement,
  targetWidth: number,
  targetHeight: number,
): HTMLCanvasElement {
  let currSource: CanvasImageSource = img;
  let currW = img.naturalWidth || img.width;
  let currH = img.naturalHeight || img.height;

  while (currW > targetWidth * 2 && currH > targetHeight * 2) {
    const nextW = Math.max(targetWidth, Math.round(currW * 0.5));
    const nextH = Math.max(targetHeight, Math.round(currH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(currSource, 0, 0, nextW, nextH);
    currSource = stepCanvas;
    currW = nextW;
    currH = nextH;
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = targetWidth;
  finalCanvas.height = targetHeight;
  const ctx = finalCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('เบราว์เซอร์ไม่รองรับการบีบอัดรูปภาพ');
  }

  // White matte background so transparent PNGs stay clean and readable
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(currSource, 0, 0, targetWidth, targetHeight);

  return finalCanvas;
}

function encodeCanvas(
  canvas: HTMLCanvasElement,
  quality: number,
  mimeType: 'image/webp' | 'image/jpeg',
): { dataUrl: string; mimeType: string } {
  const dataUrl = canvas.toDataURL(mimeType, quality);
  if (mimeType === 'image/webp' && !dataUrl.startsWith('data:image/webp')) {
    return {
      dataUrl: canvas.toDataURL('image/jpeg', quality),
      mimeType: 'image/jpeg',
    };
  }
  return { dataUrl, mimeType };
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('ไม่สามารถอ่านรูปภาพจาก Data URL ได้'));
    img.src = dataUrl;
  });
}

function compressLoadedImage(
  img: HTMLImageElement,
  originalBytes: number,
  options: CompressImageOptions = {},
): CompressedImageResult {
  const maxWidth = options.maxWidth ?? SLIP_COMPRESS_PRESET.maxWidth;
  const maxHeight = options.maxHeight ?? SLIP_COMPRESS_PRESET.maxHeight;
  const minWidth = options.minWidth ?? SLIP_COMPRESS_PRESET.minWidth;
  const initialQuality = options.quality ?? SLIP_COMPRESS_PRESET.quality;
  const minQuality = options.minQuality ?? SLIP_COMPRESS_PRESET.minQuality;
  const maxChars = options.maxChars ?? SLIP_COMPRESS_PRESET.maxChars;
  const mimeType: 'image/webp' | 'image/jpeg' =
    (options.preferWebp ?? true) && supportsCanvasWebp() ? 'image/webp' : 'image/jpeg';

  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;
  let { width, height } = computeTargetDimensions(srcWidth, srcHeight, maxWidth, maxHeight);

  let canvas = renderProgressiveToCanvas(img, width, height);

  // Pass 1: crisp initial encode (handles 90% of slips in a single fast call)
  let encoded = encodeCanvas(canvas, initialQuality, mimeType);

  // Pass 2: if still over budget, step to balanced readability-preserving quality
  if (encoded.dataUrl.length > maxChars) {
    const midQuality = Math.max(minQuality, Number(((initialQuality + minQuality) / 2).toFixed(2)));
    encoded = encodeCanvas(canvas, midQuality, mimeType);
  }

  // Pass 3: if still over budget, resize directly toward budget while preserving readable minWidth
  if (encoded.dataUrl.length > maxChars) {
    const effectiveMinWidth = Math.min(minWidth, width);
    const scale = Math.min(0.88, Math.sqrt(maxChars / encoded.dataUrl.length) * 0.96);
    const nextWidth = Math.max(effectiveMinWidth, Math.round(width * scale));
    if (nextWidth < width) {
      const ratio = nextWidth / width;
      width = nextWidth;
      height = Math.max(200, Math.round(height * ratio));
      canvas = renderProgressiveToCanvas(img, width, height);
    }
    encoded = encodeCanvas(canvas, Math.max(minQuality, 0.56), mimeType);
  }

  // Pass 4: final compact pass if image had unusually high photo noise
  if (encoded.dataUrl.length > maxChars) {
    encoded = encodeCanvas(canvas, minQuality, mimeType);
  }

  const safeOriginalBytes = originalBytes || estimateDataUrlBytes(encoded.dataUrl);
  const compressedBytes = estimateDataUrlBytes(encoded.dataUrl);

  return {
    dataUrl: encoded.dataUrl,
    originalBytes: safeOriginalBytes,
    compressedBytes,
    savedPercent: computeSavingsPercent(safeOriginalBytes, compressedBytes),
    width,
    height,
    mimeType: encoded.mimeType,
  };
}

/**
 * Compresses an uploaded image file on the client using progressive high-quality Canvas downscaling
 * and fast WebP/JPEG adaptive encoding (max 4 fast passes) so slips stay compact (~35-65 KB)
 * while keeping Thai text, amounts, timestamps, and QR details sharp and readable.
 */
export async function compressImageFileWithStats(
  file: File,
  options: CompressImageOptions = {},
): Promise<CompressedImageResult> {
  const img = await loadImageFromFile(file);
  return compressLoadedImage(img, file.size, options);
}

/**
 * Compresses an embedded base64 Data URL image (e.g. legacy slips inside a JSON backup)
 * if it is larger than the target size, returning the smaller of original vs compressed.
 */
export async function compressDataUrlImage(
  dataUrl: string,
  options: CompressImageOptions = {},
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return dataUrl;
  const maxChars = options.maxChars ?? SLIP_COMPRESS_PRESET.maxChars;
  if (dataUrl.startsWith('data:image/webp') && dataUrl.length <= maxChars) {
    return dataUrl;
  }
  try {
    const img = await loadImageFromDataUrl(dataUrl);
    const result = compressLoadedImage(img, estimateDataUrlBytes(dataUrl), options);
    return result.dataUrl.length < dataUrl.length ? result.dataUrl : dataUrl;
  } catch {
    return dataUrl;
  }
}

/**
 * Backward-compatible wrapper returning only the compressed Data URL string.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<string> {
  const result = await compressImageFileWithStats(file, options);
  return result.dataUrl;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header?.match(/data:(.*?);base64/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(base64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}
