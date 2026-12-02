/**
 * Reads local video duration (in seconds) from a File before uploading.
 */
export function readVideoDuration(file: File): Promise<number | undefined> {
  if (typeof window === "undefined") {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";

    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve(undefined);
    }, 5000);

    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration)
          : undefined;
      cleanup();
      resolve(duration);
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(undefined);
    };

    video.src = url;
  });
}

/**
 * Builds the final Google Drive filename (`Custom Name - Uploader.ext`).
 */
export function buildSavedFileName(
  originalName: string,
  customName: string | undefined,
  uploaderName: string
): string {
  const sanitize = (value: string) =>
    value.replace(/[\\/:*?"<>|]+/g, "-").trim();

  const dotIndex = originalName.lastIndexOf(".");
  const ext = dotIndex > 0 ? originalName.slice(dotIndex) : "";
  const originalBase =
    dotIndex > 0 ? originalName.slice(0, dotIndex) : originalName;

  const titlePart = sanitize(customName?.trim() || originalBase) || "video";
  const userPart = sanitize(uploaderName) || "user";

  return `${titlePart} - ${userPart}${ext}`;
}

/**
 * Formats seconds into `MM:SS` or `H:MM:SS`.
 */
export function formatDuration(totalSeconds?: number): string | null {
  if (
    typeof totalSeconds !== "number" ||
    !Number.isFinite(totalSeconds) ||
    totalSeconds <= 0
  ) {
    return null;
  }

  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
