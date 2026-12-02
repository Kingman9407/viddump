import { NextRequest, NextResponse } from "next/server";
import {
  DuplicateCheckInput,
  findDuplicateVideos,
  getDriveConfigStatus,
} from "@/lib/google-drive";

interface CheckDuplicatesBody {
  passcode?: string;
  files?: DuplicateCheckInput[];
}

export async function POST(request: NextRequest) {
  const config = getDriveConfigStatus();
  if (!config.configured) {
    return NextResponse.json(
      { error: "Google Drive is not configured yet." },
      { status: 503 }
    );
  }

  let body: CheckDuplicatesBody;
  try {
    body = (await request.json()) as CheckDuplicatesBody;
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

  const candidates = Array.isArray(body.files)
    ? body.files
        .filter(
          (item) =>
            item &&
            typeof item.clientId === "string" &&
            typeof item.originalFileName === "string" &&
            typeof item.savedFileName === "string"
        )
        .slice(0, 50)
    : [];

  try {
    const matches = await findDuplicateVideos(candidates);
    return NextResponse.json({ matches });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to check existing Drive videos.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
