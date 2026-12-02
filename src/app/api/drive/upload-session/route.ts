import { NextRequest, NextResponse } from "next/server";
import {
  createResumableUploadSession,
  getDriveConfigStatus,
} from "@/lib/google-drive";
import { buildSavedFileName } from "@/lib/video-metadata";

interface UploadSessionRequestBody {
  fileName?: string;
  customName?: string;
  mimeType?: string;
  fileSize?: number;
  durationSeconds?: number;
  uploaderName?: string;
  note?: string;
  passcode?: string;
}

export async function POST(request: NextRequest) {
  const config = getDriveConfigStatus();
  if (!config.configured) {
    return NextResponse.json(
      { error: "Google Drive is not configured yet." },
      { status: 503 }
    );
  }

  let body: UploadSessionRequestBody;
  try {
    body = (await request.json()) as UploadSessionRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const expectedPasscode = process.env.UPLOAD_PASSCODE?.trim();
  if (expectedPasscode && body.passcode?.trim() !== expectedPasscode) {
    return NextResponse.json(
      { error: "Incorrect upload passcode." },
      { status: 401 }
    );
  }

  const fileName = body.fileName?.trim();
  const mimeType = body.mimeType?.trim();
  const fileSize = body.fileSize;
  const uploaderName = body.uploaderName?.trim();

  if (!fileName || !mimeType || typeof fileSize !== "number" || fileSize <= 0) {
    return NextResponse.json(
      { error: "Valid fileName, mimeType, and fileSize are required." },
      { status: 400 }
    );
  }

  if (!mimeType.startsWith("video/")) {
    return NextResponse.json(
      { error: "Only video files are allowed." },
      { status: 400 }
    );
  }

  if (!uploaderName) {
    return NextResponse.json(
      { error: "Uploader name is required." },
      { status: 400 }
    );
  }

  const savedFileName = buildSavedFileName(
    fileName,
    body.customName,
    uploaderName
  );

  const durationSeconds =
    typeof body.durationSeconds === "number" &&
    Number.isFinite(body.durationSeconds) &&
    body.durationSeconds > 0
      ? Math.round(body.durationSeconds)
      : undefined;

  try {
    const origin = request.headers.get("origin");
    const uploadUrl = await createResumableUploadSession({
      fileName: savedFileName,
      originalFileName: fileName,
      mimeType,
      fileSize,
      uploaderName,
      durationSeconds,
      note: body.note,
      origin,
    });

    return NextResponse.json({ uploadUrl, savedFileName });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to initialize upload.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
