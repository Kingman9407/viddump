export interface DriveConfigStatus {
  configured: boolean;
  passcodeRequired: boolean;
  missing: string[];
}

export interface DriveVideoFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  webViewLink?: string;
  description?: string;
  parents?: string[];
  trashed?: boolean;
  hasThumbnail?: boolean;
  thumbnailLink?: string;
  videoMediaMetadata?: {
    durationMillis?: string;
    width?: number;
    height?: number;
  };
  appProperties?: {
    originalFileName?: string;
    durationSeconds?: string;
  };
}

export interface DuplicateCheckInput {
  clientId: string;
  originalFileName: string;
  savedFileName: string;
}

export interface DuplicateMatch {
  clientId: string;
  matchedFileId: string;
  matchedFileName: string;
  matchType: "saved_name" | "original_name";
}

const REQUIRED_ENV_VARS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REFRESH_TOKEN",
  "GOOGLE_DRIVE_FOLDER_ID",
] as const;

export function getDriveFolderId(): string {
  const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim();
  if (!folderId) {
    throw new Error("GOOGLE_DRIVE_FOLDER_ID is not configured.");
  }
  return folderId;
}

/**
 * Checks whether all required Google Drive environment variables are set.
 */
export function getDriveConfigStatus(): DriveConfigStatus {
  const missing = REQUIRED_ENV_VARS.filter((key) => !process.env[key]?.trim());
  return {
    configured: missing.length === 0,
    passcodeRequired: Boolean(process.env.UPLOAD_PASSCODE?.trim()),
    missing: [...missing],
  };
}

/**
 * Exchanges the stored OAuth2 refresh token for a short-lived Google Drive access token.
 */
export async function getGoogleAccessToken(): Promise<string> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN?.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Google Drive OAuth credentials are not configured.");
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to refresh Google access token: ${errorText}`);
  }

  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("Google OAuth response did not include an access_token.");
  }

  return data.access_token;
}

/**
 * Creates a Google Drive resumable upload session URI for direct browser-to-Drive upload.
 */
export async function createResumableUploadSession(params: {
  fileName: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  uploaderName: string;
  durationSeconds?: number;
  note?: string;
  origin?: string | null;
}): Promise<string> {
  const folderId = getDriveFolderId();
  const accessToken = await getGoogleAccessToken();

  const descriptionParts = [`Uploaded by: ${params.uploaderName}`];
  if (params.note?.trim()) {
    descriptionParts.push(`Note: ${params.note.trim()}`);
  }

  const appProperties: Record<string, string> = {
    originalFileName: params.originalFileName.slice(0, 120),
  };
  if (
    typeof params.durationSeconds === "number" &&
    Number.isFinite(params.durationSeconds) &&
    params.durationSeconds > 0
  ) {
    appProperties.durationSeconds = String(Math.round(params.durationSeconds));
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json; charset=UTF-8",
    "X-Upload-Content-Type": params.mimeType,
    "X-Upload-Content-Length": String(params.fileSize),
  };

  if (params.origin) {
    headers.Origin = params.origin;
  }

  const response = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true",
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: params.fileName,
        mimeType: params.mimeType,
        parents: [folderId],
        description: descriptionParts.join("\n"),
        appProperties,
      }),
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google Drive upload session failed: ${errorText}`);
  }

  const uploadUrl = response.headers.get("location");
  if (!uploadUrl) {
    throw new Error("Google Drive did not return a resumable upload Location header.");
  }

  return uploadUrl;
}

/**
 * Lists video files inside the configured Google Drive folder.
 */
export async function listDriveVideos(): Promise<DriveVideoFile[]> {
  const folderId = getDriveFolderId();
  const accessToken = await getGoogleAccessToken();
  const query = `'${folderId}' in parents and trashed = false and mimeType contains 'video/'`;
  const url = new URL("https://www.googleapis.com/drive/v3/files");
  url.searchParams.set("q", query);
  url.searchParams.set("orderBy", "createdTime desc");
  url.searchParams.set("pageSize", "100");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  url.searchParams.set(
    "fields",
    "files(id,name,mimeType,size,createdTime,webViewLink,description,hasThumbnail,thumbnailLink,videoMediaMetadata,appProperties)"
  );

  const response = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to list Google Drive videos: ${errorText}`);
  }

  const data = (await response.json()) as { files?: DriveVideoFile[] };
  return data.files ?? [];
}

/**
 * Checks whether candidate filenames already exist in the configured Drive folder.
 */
export async function findDuplicateVideos(
  candidates: DuplicateCheckInput[]
): Promise<DuplicateMatch[]> {
  if (candidates.length === 0) return [];

  const existing = await listDriveVideos();
  const byName = new Map<string, DriveVideoFile>();
  const byOriginalName = new Map<string, DriveVideoFile>();

  for (const file of existing) {
    const lowerName = file.name.trim().toLowerCase();
    if (!byName.has(lowerName)) {
      byName.set(lowerName, file);
    }
    const orig = file.appProperties?.originalFileName?.trim().toLowerCase();
    if (orig && !byOriginalName.has(orig)) {
      byOriginalName.set(orig, file);
    }
  }

  const matches: DuplicateMatch[] = [];
  for (const item of candidates) {
    const savedKey = item.savedFileName.trim().toLowerCase();
    const origKey = item.originalFileName.trim().toLowerCase();

    const savedHit = byName.get(savedKey);
    if (savedHit) {
      matches.push({
        clientId: item.clientId,
        matchedFileId: savedHit.id,
        matchedFileName: savedHit.name,
        matchType: "saved_name",
      });
      continue;
    }

    const origHit = byName.get(origKey) ?? byOriginalName.get(origKey);
    if (origHit) {
      matches.push({
        clientId: item.clientId,
        matchedFileId: origHit.id,
        matchedFileName: origHit.name,
        matchType: "original_name",
      });
    }
  }

  return matches;
}

/**
 * Fetches metadata for a single Google Drive file and verifies it belongs to the target folder.
 */
export async function getDriveFileMetadata(
  fileId: string
): Promise<DriveVideoFile> {
  const folderId = getDriveFolderId();
  const accessToken = await getGoogleAccessToken();
  const url = new URL(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`
  );
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set(
    "fields",
    "id,name,mimeType,size,parents,trashed,hasThumbnail,thumbnailLink"
  );

  const response = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to fetch Drive file metadata: ${errorText}`);
  }

  const file = (await response.json()) as DriveVideoFile;
  if (file.trashed || !file.parents?.includes(folderId)) {
    throw new Error("FORBIDDEN_OUTSIDE_FOLDER");
  }

  return file;
}

/**
 * Streams a file's binary content from Google Drive.
 */
export async function fetchDriveFileStream(fileId: string): Promise<Response> {
  const accessToken = await getGoogleAccessToken();
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to download Drive file: ${errorText}`);
  }

  return response;
}

/**
 * Fetches a Drive thumbnail image using the server's OAuth access token.
 */
export async function fetchDriveThumbnail(
  thumbnailLink: string
): Promise<Response> {
  const accessToken = await getGoogleAccessToken();
  const response = await fetch(thumbnailLink, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Thumbnail unavailable");
  }

  return response;
}
