import { NextRequest, NextResponse } from "next/server";
import { getDriveConfigStatus, listDriveVideos } from "@/lib/google-drive";

interface FilesRequestBody {
  passcode?: string;
}

export interface GalleryVideoItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  webViewLink?: string;
  description?: string;
  hasThumbnail: boolean;
  durationSeconds?: number;
  resolution?: string;
  originalFileName?: string;
}

export async function POST(request: NextRequest) {
  const config = getDriveConfigStatus();
  if (!config.configured) {
    return NextResponse.json(
      { configured: false, files: [] },
      { status: 503 }
    );
  }

  const expectedPasscode = process.env.UPLOAD_PASSCODE?.trim();
  if (expectedPasscode) {
    let body: FilesRequestBody = {};
    try {
      body = (await request.json()) as FilesRequestBody;
    } catch {
      return NextResponse.json({ error: "Passcode required." }, { status: 401 });
    }

    if (body.passcode?.trim() !== expectedPasscode) {
      return NextResponse.json(
        { error: "Incorrect passcode." },
        { status: 401 }
      );
    }
  }

  try {
    const rawFiles = await listDriveVideos();
    const files: GalleryVideoItem[] = rawFiles.map((file) => {
      const millis = Number(file.videoMediaMetadata?.durationMillis);
      const appDuration = Number(file.appProperties?.durationSeconds);
      let durationSeconds: number | undefined;
      if (millis > 0 && Number.isFinite(millis)) {
        durationSeconds = Math.round(millis / 1000);
      } else if (appDuration > 0 && Number.isFinite(appDuration)) {
        durationSeconds = Math.round(appDuration);
      }

      const height = file.videoMediaMetadata?.height;
      const resolution =
        typeof height === "number" && height > 0 ? `${height}p` : undefined;

      return {
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        size: file.size,
        createdTime: file.createdTime,
        webViewLink: file.webViewLink,
        description: file.description,
        hasThumbnail: Boolean(file.hasThumbnail || file.thumbnailLink),
        durationSeconds,
        resolution,
        originalFileName: file.appProperties?.originalFileName,
      };
    });

    return NextResponse.json({ configured: true, files });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load Drive videos.";
    return NextResponse.json(
      { configured: true, error: message, files: [] },
      { status: 500 }
    );
  }
}
