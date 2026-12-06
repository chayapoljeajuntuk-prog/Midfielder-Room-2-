import { DriveFileItem } from '../types/models';
import { formatSlipDriveFilename } from '../utils/formatting';
import { dataUrlToBlob } from '../utils/imageCompress';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export interface UploadedDriveFile {
  id: string;
  name: string;
  webViewLink: string;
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
  };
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
  return uploadBlobToDrive(accessToken, folderId, fileName, blob);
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
    ? `'${trimmed.replace(/'/g, "\\'")}' in parents and trashed = false`
    : `trashed = false and (mimeType contains 'image/' or mimeType = 'application/json')`;

  const params = new URLSearchParams({
    q,
    orderBy: 'createdTime desc',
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
