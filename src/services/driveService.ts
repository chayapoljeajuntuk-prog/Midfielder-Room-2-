import { DriveFileItem } from '../types/models';
import {
  buildBackupDriveTarget,
  buildDutySlipDriveTarget,
  buildExpenseReceiptDriveTarget,
  buildFundSlipDriveTarget,
  DriveTargetSpec,
  sanitizeDriveName,
} from '../utils/driveOrganizer';
import { formatSlipDriveFilename, getTodayIsoDate } from '../utils/formatting';
import { dataUrlToBlob } from '../utils/imageCompress';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface UploadedDriveFile {
  id: string;
  name: string;
  webViewLink: string;
  folderId?: string;
  folderPathLabel?: string;
}

// In-memory folder cache (parentId::name -> folderId) to avoid duplicate folder lookups/creation during batch uploads
const folderIdCache = new Map<string, string>();

export function clearDriveFolderCache(): void {
  folderIdCache.clear();
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function parseDriveError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    const msg = data?.error?.message || res.statusText;
    if (res.status === 401) {
      return 'สิทธิ์เชื่อมต่อ Google Drive หมดอายุ กรุณาเข้าสู่ระบบ Google ใหม่';
    }
    if (res.status === 404) {
      return 'ไม่พบโฟลเดอร์ Google Drive ตาม Folder ID ที่ระบุ';
    }
    return `Google Drive Error (${res.status}): ${msg}`;
  } catch {
    return `Google Drive Error (${res.status})`;
  }
}

/**
 * Finds an existing non-trashed folder by exact name under parentId (or My Drive root),
 * or creates it if it does not exist yet.
 */
export async function ensureDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string,
): Promise<string> {
  const safeName = sanitizeDriveName(folderName, 80);
  const cleanParent = (parentId || '').trim();
  const cacheKey = `${cleanParent || 'root'}::${safeName}`;
  const cached = folderIdCache.get(cacheKey);
  if (cached) return cached;

  const parentClause = cleanParent
    ? `'${escapeDriveQueryValue(cleanParent)}' in parents`
    : `'root' in parents`;
  const q = `mimeType = '${FOLDER_MIME}' and name = '${escapeDriveQueryValue(
    safeName,
  )}' and ${parentClause} and trashed = false`;

  const searchParams = new URLSearchParams({
    q,
    pageSize: '1',
    fields: 'files(id,name)',
  });

  const searchRes = await fetch(`${DRIVE_API_BASE}/files?${searchParams.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!searchRes.ok) {
    throw new Error(await parseDriveError(searchRes));
  }
  const searchJson = await searchRes.json();
  const existingId = searchJson?.files?.[0]?.id;
  if (typeof existingId === 'string' && existingId) {
    folderIdCache.set(cacheKey, existingId);
    return existingId;
  }

  // Create new folder
  const metadata: Record<string, unknown> = {
    name: safeName,
    mimeType: FOLDER_MIME,
  };
  if (cleanParent) {
    metadata.parents = [cleanParent];
  }

  const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });
  if (!createRes.ok) {
    throw new Error(await parseDriveError(createRes));
  }
  const createdJson = await createRes.json();
  const newId = String(createdJson.id || '');
  if (!newId) {
    throw new Error('ไม่สามารถสร้างโฟลเดอร์บน Google Drive ได้');
  }
  folderIdCache.set(cacheKey, newId);
  return newId;
}

/**
 * Ensures the root classroom folder and every nested category/month/round folder exist in order.
 * Returns { rootFolderId, leafFolderId, fullPathLabel }.
 */
export async function ensureDriveFolderPath(
  accessToken: string,
  configuredRootFolderId: string,
  classroomName: string,
  segments: string[],
): Promise<{ rootFolderId: string; leafFolderId: string; fullPathLabel: string }> {
  const trimmedRoot = (configuredRootFolderId || '').trim();
  const rootName = sanitizeDriveName(classroomName || 'กองกลางห้อง2', 50);
  const rootFolderId = trimmedRoot
    ? trimmedRoot
    : await ensureDriveFolder(accessToken, rootName);

  let currentId = rootFolderId;
  for (const seg of segments) {
    if (!seg.trim()) continue;
    currentId = await ensureDriveFolder(accessToken, seg, currentId);
  }

  const prefixLabel = trimmedRoot ? '' : `${rootName} / `;
  return {
    rootFolderId,
    leafFolderId: currentId,
    fullPathLabel: `${prefixLabel}${segments.join(' / ')}`,
  };
}

/**
 * Shares an uploaded Drive file as anyone-with-link reader so classmates can view slips
 * directly inside the web app without signing into Google.
 * Fails silently if the user's Google Workspace admin disables public link sharing.
 */
export async function makeDriveFileAnyoneReadable(
  accessToken: string,
  fileId: string,
): Promise<boolean> {
  if (!fileId) return false;
  try {
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
        }),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function uploadBlobToDrive(
  accessToken: string,
  folderId: string,
  fileName: string,
  blob: Blob,
): Promise<UploadedDriveFile> {
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType: blob.type || 'application/octet-stream',
  };
  const trimmedFolder = folderId.trim();
  if (trimmedFolder) {
    metadata.parents = [trimmedFolder];
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' }),
  );
  form.append('file', blob, fileName);

  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,webViewLink`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    },
  );

  if (!res.ok) {
    throw new Error(await parseDriveError(res));
  }

  const json = await res.json();
  return {
    id: String(json.id || ''),
    name: String(json.name || fileName),
    webViewLink:
      String(json.webViewLink || '') ||
      `https://drive.google.com/file/d/${json.id}/view`,
    folderId: trimmedFolder || undefined,
  };
}

/**
 * Uploads an image data URL into its exact nested Google Drive folder path and makes it readable via link.
 */
export async function uploadOrganizedImageToDrive(
  accessToken: string,
  configuredRootFolderId: string,
  classroomName: string,
  target: DriveTargetSpec,
  dataUrl: string,
): Promise<UploadedDriveFile> {
  const { leafFolderId, fullPathLabel } = await ensureDriveFolderPath(
    accessToken,
    configuredRootFolderId,
    classroomName,
    target.folderPath,
  );
  const blob = dataUrlToBlob(dataUrl);
  const uploaded = await uploadBlobToDrive(accessToken, leafFolderId, target.fileName, blob);
  await makeDriveFileAnyoneReadable(accessToken, uploaded.id);
  return {
    ...uploaded,
    folderId: leafFolderId,
    folderPathLabel: fullPathLabel,
  };
}

export async function uploadFundSlipToDrive(params: {
  accessToken: string;
  rootFolderId: string;
  classroomName: string;
  studentNumber: number;
  studentName: string;
  roundTitle: string;
  roundDueDate?: string;
  paymentDate?: string;
  amount?: number;
  slipDataUrl: string;
}): Promise<UploadedDriveFile> {
  const target = buildFundSlipDriveTarget({
    studentNumber: params.studentNumber,
    studentName: params.studentName,
    roundTitle: params.roundTitle,
    roundDueDate: params.roundDueDate,
    paymentDate: params.paymentDate,
    amount: params.amount,
    dataUrl: params.slipDataUrl,
  });
  return uploadOrganizedImageToDrive(
    params.accessToken,
    params.rootFolderId,
    params.classroomName,
    target,
    params.slipDataUrl,
  );
}

export async function uploadDutySlipToDrive(params: {
  accessToken: string;
  rootFolderId: string;
  classroomName: string;
  studentNumber: number;
  studentName: string;
  dutyDate: string;
  paymentDate?: string;
  fineAmount?: number;
  slipDataUrl: string;
}): Promise<UploadedDriveFile> {
  const target = buildDutySlipDriveTarget({
    studentNumber: params.studentNumber,
    studentName: params.studentName,
    dutyDate: params.dutyDate,
    paymentDate: params.paymentDate,
    fineAmount: params.fineAmount,
    dataUrl: params.slipDataUrl,
  });
  return uploadOrganizedImageToDrive(
    params.accessToken,
    params.rootFolderId,
    params.classroomName,
    target,
    params.slipDataUrl,
  );
}

export async function uploadExpenseReceiptToDrive(params: {
  accessToken: string;
  rootFolderId: string;
  classroomName: string;
  title: string;
  category: string;
  date: string;
  amount?: number;
  receiptDataUrl: string;
}): Promise<UploadedDriveFile> {
  const target = buildExpenseReceiptDriveTarget({
    title: params.title,
    category: params.category,
    date: params.date,
    amount: params.amount,
    dataUrl: params.receiptDataUrl,
  });
  return uploadOrganizedImageToDrive(
    params.accessToken,
    params.rootFolderId,
    params.classroomName,
    target,
    params.receiptDataUrl,
  );
}

export async function uploadOrganizedBackupToDrive(params: {
  accessToken: string;
  rootFolderId: string;
  classroomName: string;
  data: unknown;
  isoDate?: string;
}): Promise<UploadedDriveFile> {
  const target = buildBackupDriveTarget(params.classroomName, params.isoDate || getTodayIsoDate());
  const { leafFolderId, fullPathLabel } = await ensureDriveFolderPath(
    params.accessToken,
    params.rootFolderId,
    params.classroomName,
    target.folderPath,
  );
  const blob = new Blob([JSON.stringify(params.data, null, 2)], {
    type: 'application/json',
  });
  const uploaded = await uploadBlobToDrive(accessTokenOrThrow(params.accessToken), leafFolderId, target.fileName, blob);
  return {
    ...uploaded,
    folderId: leafFolderId,
    folderPathLabel: fullPathLabel,
  };
}

function accessTokenOrThrow(token: string): string {
  if (!token) throw new Error('ยังไม่ได้เชื่อมต่อ Google Drive');
  return token;
}

export async function uploadSlipImageToDrive(
  accessToken: string,
  folderId: string,
  studentNumber: number,
  studentName: string,
  isoDate: string,
  slipDataUrl: string,
): Promise<UploadedDriveFile> {
  const baseFileName = formatSlipDriveFilename(studentNumber, studentName, isoDate);
  const blob = dataUrlToBlob(slipDataUrl);
  const fileName =
    blob.type === 'image/webp' && baseFileName.endsWith('.jpg')
      ? `${baseFileName.slice(0, -4)}.webp`
      : baseFileName;
  const uploaded = await uploadBlobToDrive(accessToken, folderId, fileName, blob);
  await makeDriveFileAnyoneReadable(accessToken, uploaded.id);
  return uploaded;
}

export async function uploadJsonBackupToDrive(
  accessToken: string,
  folderId: string,
  fileName: string,
  data: unknown,
): Promise<UploadedDriveFile> {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  });
  return uploadBlobToDrive(accessToken, folderId, fileName, blob);
}

export async function listDriveFolderFiles(
  accessToken: string,
  folderId: string,
): Promise<DriveFileItem[]> {
  const trimmed = folderId.trim();
  const q = trimmed
    ? `'${escapeDriveQueryValue(trimmed)}' in parents and trashed = false`
    : `trashed = false and (mimeType = '${FOLDER_MIME}' or mimeType contains 'image/' or mimeType = 'application/json')`;

  const params = new URLSearchParams({
    q,
    orderBy: 'folder,name asc',
    pageSize: '60',
    fields: 'files(id,name,mimeType,size,createdTime,webViewLink,thumbnailLink)',
  });

  const res = await fetch(`${DRIVE_API_BASE}/files?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new Error(await parseDriveError(res));
  }

  const json = await res.json();
  return Array.isArray(json.files) ? json.files : [];
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok && res.status !== 204) {
    throw new Error(await parseDriveError(res));
  }
}

export async function fetchDriveFilePreviewBlobUrl(
  accessToken: string,
  fileId: string,
): Promise<string> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!res.ok) {
    throw new Error(await parseDriveError(res));
  }

  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
