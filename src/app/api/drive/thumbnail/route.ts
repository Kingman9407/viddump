import { NextRequest, NextResponse } from "next/server";
import {
  fetchDriveThumbnail,
  getDriveConfigStatus,
  getDriveFileMetadata,
} from "@/lib/google-drive";

export async function GET(request: NextRequest) {
  const config = getDriveConfigStatus();
  if (!config.configured) {
    return NextResponse.json(
      { error: "Google Drive is not configured." },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(request.url);
  const fileId = searchParams.get("fileId")?.trim();
  const passcode = searchParams.get("passcode")?.trim();

  const expectedPasscode = process.env.UPLOAD_PASSCODE?.trim();
  if (expectedPasscode && passcode !== expectedPasscode) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!fileId || !/^[a-zA-Z0-9_-]+$/.test(fileId)) {
    return NextResponse.json({ error: "Valid fileId is required." }, { status: 400 });
  }

  try {
    const metadata = await getDriveFileMetadata(fileId);
    if (!metadata.thumbnailLink) {
      return NextResponse.json(
        { error: "Thumbnail not ready yet." },
        { status: 404 }
      );
    }

    const thumbRes = await fetchDriveThumbnail(metadata.thumbnailLink);
    const headers = new Headers();
    headers.set(
      "Content-Type",
      thumbRes.headers.get("content-type") || "image/jpeg"
    );
    headers.set("Cache-Control", "private, max-age=300");

    return new NextResponse(thumbRes.body, {
      status: 200,
      headers,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "FORBIDDEN_OUTSIDE_FOLDER") {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    return NextResponse.json(
      { error: "Failed to load thumbnail." },
      { status: 404 }
    );
  }
}
