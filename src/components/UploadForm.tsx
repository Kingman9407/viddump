"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  DuplicateInfo,
  QueuedVideo,
  UploadQueueItem,
} from "@/components/UploadQueueItem";
import { VideoDropzone } from "@/components/VideoDropzone";
import {
  buildSavedFileName,
  formatDuration,
  readVideoDuration,
} from "@/lib/video-metadata";

interface DriveStatus {
  configured: boolean;
  passcodeRequired: boolean;
}

interface FieldErrors {
  files?: string;
  uploaderName?: string;
  passcode?: string;
}

interface DuplicateApiMatch {
  clientId: string;
  matchedFileId: string;
  matchedFileName: string;
  matchType: "saved_name" | "original_name";
}

function isVideoFile(file: File): boolean {
  if (file.type.startsWith("video/")) return true;
  return /\.(mp4|mov|webm|mkv|avi|m4v|mpeg|mpg|3gp)$/i.test(file.name);
}

export function UploadForm() {
  const uploaderId = useId();
  const uploaderHintId = useId();
  const uploaderErrId = useId();
  const noteId = useId();
  const passcodeId = useId();
  const passcodeErrId = useId();

  const uploaderRef = useRef<HTMLInputElement>(null);
  const passcodeRef = useRef<HTMLInputElement>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);
  const activeItemIdRef = useRef<string | null>(null);
  const canceledIdsRef = useRef<Set<string>>(new Set());
  const queueRef = useRef<QueuedVideo[]>([]);

  const [driveStatus, setDriveStatus] = useState<DriveStatus | null>(null);
  const [queue, setQueue] = useState<QueuedVideo[]>([]);
  const [uploaderName, setUploaderName] = useState("");
  const [note, setNote] = useState("");
  const [passcode, setPasscode] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [isQueueRunning, setIsQueueRunning] = useState(false);
  const [isCheckingDuplicates, setIsCheckingDuplicates] = useState(false);
  const [queueSummary, setQueueSummary] = useState("");

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    let active = true;
    fetch("/api/drive/status")
      .then((res) => res.json())
      .then((data: DriveStatus) => {
        if (active) setDriveStatus(data);
      })
      .catch(() => {
        if (active) setDriveStatus({ configured: false, passcodeRequired: false });
      });
    return () => {
      active = false;
    };
  }, []);

  const updateItem = useCallback(
    (id: string, patch: Partial<QueuedVideo>) => {
      setQueue((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
      );
    },
    []
  );

  const checkDuplicatesForItems = useCallback(
    async (itemsToCheck: QueuedVideo[], code: string, name: string) => {
      if (itemsToCheck.length === 0) return;
      if (driveStatus?.passcodeRequired && !code.trim()) return;

      setIsCheckingDuplicates(true);
      try {
        const res = await fetch("/api/drive/check-duplicates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            passcode: code.trim(),
            files: itemsToCheck.map((item) => ({
              clientId: item.id,
              originalFileName: item.file.name,
              savedFileName: buildSavedFileName(
                item.file.name,
                item.customName,
                name.trim() || "user"
              ),
            })),
          }),
        });

        if (!res.ok) return;
        const data = (await res.json()) as { matches?: DuplicateApiMatch[] };
        const matchMap = new Map<string, DuplicateInfo>();
        for (const m of data.matches ?? []) {
          matchMap.set(m.clientId, {
            matchedFileId: m.matchedFileId,
            matchedFileName: m.matchedFileName,
            matchType: m.matchType,
          });
        }

        const checkedIds = new Set(itemsToCheck.map((i) => i.id));
        setQueue((prev) =>
          prev.map((item) => {
            if (!checkedIds.has(item.id) || item.status === "success") {
              return item;
            }
            const match = matchMap.get(item.id) ?? null;
            return {
              ...item,
              duplicateMatch: match,
              status:
                match && item.status === "queued"
                  ? "skipped"
                  : !match && item.status === "skipped"
                    ? "queued"
                    : item.status,
            };
          })
        );
      } catch {
        // Non-blocking check; upload still works if duplicate check fails.
      } finally {
        setIsCheckingDuplicates(false);
      }
    },
    [driveStatus?.passcodeRequired]
  );

  const handleFilesAdd = async (selectedFiles: File[]) => {
    const validVideos = selectedFiles.filter(isVideoFile);
    if (validVideos.length === 0) {
      setErrors((prev) => ({
        ...prev,
        files: "Please select valid video files (MP4, MOV, WebM, MKV, etc.).",
      }));
      return;
    }

    const newItems: QueuedVideo[] = validVideos.map((file) => ({
      id: `${file.name}-${file.size}-${crypto.randomUUID()}`,
      file,
      customName: "",
      status: "queued",
      progress: 0,
    }));

    setErrors((prev) => ({ ...prev, files: undefined }));
    setQueue((prev) => [...prev, ...newItems]);

    // Read durations in parallel without blocking the UI
    newItems.forEach((item) => {
      readVideoDuration(item.file).then((durationSeconds) => {
        if (durationSeconds) {
          updateItem(item.id, { durationSeconds });
        }
      });
    });

    await checkDuplicatesForItems(newItems, passcode, uploaderName);
  };

  const handleCustomNameChange = (id: string, value: string) => {
    updateItem(id, { customName: value });
  };

  const handleToggleSkip = (id: string) => {
    setQueue((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          status: item.status === "skipped" ? "queued" : "skipped",
        };
      })
    );
  };

  const handleRemove = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handleCancelActive = (id: string) => {
    canceledIdsRef.current.add(id);
    if (activeItemIdRef.current === id && activeXhrRef.current) {
      activeXhrRef.current.abort();
    }
  };

  const handleRetry = (id: string) => {
    canceledIdsRef.current.delete(id);
    updateItem(id, {
      status: "queued",
      progress: 0,
      statusMessage: undefined,
    });
  };

  const validateUploaderName = (value: string): string | undefined => {
    if (!value.trim()) return "Please enter your name so we know who uploaded this.";
    if (value.trim().length < 2) return "Name must be at least 2 characters.";
    return undefined;
  };

  const validatePasscode = (value: string): string | undefined => {
    if (driveStatus?.passcodeRequired && !value.trim()) {
      return "Please enter the shared upload passcode.";
    }
    return undefined;
  };

  const uploadToDrive = (
    itemId: string,
    uploadUrl: string,
    videoFile: File
  ): Promise<{ driveFileId?: string }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhrRef.current = xhr;
      activeItemIdRef.current = itemId;

      xhr.open("PUT", uploadUrl, true);
      xhr.setRequestHeader("Content-Type", videoFile.type || "video/mp4");

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const pct = (event.loaded / event.total) * 100;
          updateItem(itemId, { progress: pct });
        }
      };

      xhr.onload = () => {
        activeXhrRef.current = null;
        activeItemIdRef.current = null;
        if (xhr.status >= 200 && xhr.status < 300) {
          let driveFileId: string | undefined;
          try {
            const parsed = JSON.parse(xhr.responseText) as { id?: string };
            driveFileId = parsed.id;
          } catch {
            // Empty or non-JSON response still indicates Drive accepted the upload.
          }
          resolve({ driveFileId });
        } else {
          reject(
            new Error(
              `Google Drive returned status ${xhr.status}. Please check Drive permissions.`
            )
          );
        }
      };

      xhr.onerror = () => {
        activeXhrRef.current = null;
        activeItemIdRef.current = null;
        reject(new Error("Network error while uploading video to Google Drive."));
      };

      xhr.onabort = () => {
        activeXhrRef.current = null;
        activeItemIdRef.current = null;
        reject(new Error("UPLOAD_CANCELED"));
      };

      xhr.send(videoFile);
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const uploadableIds = queue
      .filter(
        (item) =>
          item.status === "queued" ||
          item.status === "error" ||
          item.status === "canceled"
      )
      .map((item) => item.id);

    const nextErrors: FieldErrors = {
      uploaderName: validateUploaderName(uploaderName),
      passcode: validatePasscode(passcode),
      files:
        queue.length === 0
          ? "Please add at least one video to the queue."
          : uploadableIds.length === 0
            ? "All queued videos are skipped or already uploaded."
            : undefined,
    };

    setErrors(nextErrors);

    if (nextErrors.uploaderName) {
      uploaderRef.current?.focus();
      return;
    }
    if (nextErrors.passcode) {
      passcodeRef.current?.focus();
      return;
    }
    if (nextErrors.files) {
      return;
    }

    setIsQueueRunning(true);
    let uploadedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < uploadableIds.length; i++) {
      const itemId = uploadableIds[i];
      const current = queueRef.current.find((q) => q.id === itemId);
      if (!current || current.status === "skipped" || current.status === "success") {
        continue;
      }

      canceledIdsRef.current.delete(itemId);
      setQueueSummary(
        `Uploading ${i + 1} of ${uploadableIds.length}: ${current.file.name}`
      );

      try {
        updateItem(itemId, {
          status: "preparing",
          progress: 0,
          statusMessage: "Connecting to Google Drive...",
        });

        const sessionRes = await fetch("/api/drive/upload-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: current.file.name,
            customName: current.customName.trim(),
            mimeType: current.file.type || "video/mp4",
            fileSize: current.file.size,
            durationSeconds: current.durationSeconds,
            uploaderName: uploaderName.trim(),
            note: note.trim(),
            passcode: passcode.trim(),
          }),
        });

        const sessionData = (await sessionRes.json()) as {
          uploadUrl?: string;
          savedFileName?: string;
          error?: string;
        };

        if (!sessionRes.ok || !sessionData.uploadUrl) {
          throw new Error(sessionData.error || "Could not start upload session.");
        }

        if (canceledIdsRef.current.has(itemId)) {
          throw new Error("UPLOAD_CANCELED");
        }

        const finalName = sessionData.savedFileName || current.file.name;
        updateItem(itemId, {
          status: "uploading",
          savedFileName: finalName,
          statusMessage: `Uploading "${finalName}"...`,
        });

        const { driveFileId } = await uploadToDrive(
          itemId,
          sessionData.uploadUrl,
          current.file
        );

        let discordNote = "";
        try {
          const durationText = formatDuration(current.durationSeconds) ?? undefined;
          const notifyRes = await fetch("/api/discord/notify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fileName: finalName,
              uploaderName: uploaderName.trim(),
              note: note.trim(),
              fileSize: current.file.size,
              durationText,
              driveFileId,
              passcode: passcode.trim(),
            }),
          });
          const notifyData = (await notifyRes.json()) as { sent?: boolean };
          if (notifyData.sent) {
            discordNote = " Discord notified.";
          }
        } catch {
          // Non-blocking Discord notification
        }

        uploadedCount++;
        updateItem(itemId, {
          status: "success",
          progress: 100,
          statusMessage: `Saved as "${finalName}".${discordNote}`,
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Upload failed.";
        if (message === "UPLOAD_CANCELED") {
          updateItem(itemId, {
            status: "canceled",
            progress: 0,
            statusMessage: "Canceled by user.",
          });
        } else {
          failedCount++;
          updateItem(itemId, {
            status: "error",
            statusMessage: message,
          });
        }
      }
    }

    setIsQueueRunning(false);
    setQueueSummary(
      `Queue finished: ${uploadedCount} uploaded${failedCount > 0 ? `, ${failedCount} failed` : ""}.`
    );
  };

  const readyCount = queue.filter(
    (item) =>
      item.status === "queued" ||
      item.status === "error" ||
      item.status === "canceled"
  ).length;
  const completedCount = queue.filter((item) => item.status === "success").length;

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-950 sm:p-8"
    >
      <VideoDropzone
        queueCount={queue.length}
        onFilesAdd={handleFilesAdd}
        disabled={isQueueRunning}
        error={errors.files}
      />

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor={uploaderId}
            className="block text-sm font-medium text-slate-900 dark:text-slate-100"
          >
            Your name <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          <input
            ref={uploaderRef}
            id={uploaderId}
            name="uploaderName"
            type="text"
            required
            autoComplete="name"
            enterKeyHint="next"
            disabled={isQueueRunning}
            value={uploaderName}
            aria-invalid={errors.uploaderName ? "true" : undefined}
            aria-describedby={
              errors.uploaderName
                ? `${uploaderHintId} ${uploaderErrId}`
                : uploaderHintId
            }
            onChange={(e) => {
              const next = e.target.value;
              setUploaderName(next);
              if (errors.uploaderName) {
                setErrors((prev) => ({
                  ...prev,
                  uploaderName: validateUploaderName(next),
                }));
              }
            }}
            onBlur={(e) => {
              if (e.target.value) {
                setErrors((prev) => ({
                  ...prev,
                  uploaderName: validateUploaderName(e.target.value),
                }));
                checkDuplicatesForItems(queue, passcode, e.target.value);
              }
            }}
            placeholder="e.g. Aseem or Alex"
            className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <p
            id={uploaderHintId}
            className="text-xs text-slate-500 dark:text-slate-400"
          >
            Added to every saved filename and Drive description.
          </p>
          {errors.uploaderName && (
            <p id={uploaderErrId} className="text-sm text-red-600 dark:text-red-400">
              {errors.uploaderName}
            </p>
          )}
        </div>

        {driveStatus?.passcodeRequired ? (
          <div className="space-y-1.5">
            <label
              htmlFor={passcodeId}
              className="block text-sm font-medium text-slate-900 dark:text-slate-100"
            >
              Shared upload passcode{" "}
              <span aria-hidden="true" className="text-red-500">*</span>
            </label>
            <input
              ref={passcodeRef}
              id={passcodeId}
              name="passcode"
              type="password"
              required
              autoComplete="current-password"
              enterKeyHint="done"
              disabled={isQueueRunning}
              value={passcode}
              aria-invalid={errors.passcode ? "true" : undefined}
              aria-describedby={errors.passcode ? passcodeErrId : undefined}
              onChange={(e) => {
                const next = e.target.value;
                setPasscode(next);
                if (errors.passcode) {
                  setErrors((prev) => ({
                    ...prev,
                    passcode: validatePasscode(next),
                  }));
                }
              }}
              onBlur={(e) => {
                if (e.target.value) {
                  setErrors((prev) => ({
                    ...prev,
                    passcode: validatePasscode(e.target.value),
                  }));
                  checkDuplicatesForItems(queue, e.target.value, uploaderName);
                }
              }}
              placeholder="Enter shared passcode"
              className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            {errors.passcode && (
              <p id={passcodeErrId} className="text-sm text-red-600 dark:text-red-400">
                {errors.passcode}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <label
              htmlFor={noteId}
              className="block text-sm font-medium text-slate-900 dark:text-slate-100"
            >
              Note for this batch (optional)
            </label>
            <input
              id={noteId}
              name="note"
              type="text"
              disabled={isQueueRunning}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What are these clips about?"
              className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        )}
      </div>

      {driveStatus?.passcodeRequired && (
        <div className="space-y-1.5">
          <label
            htmlFor={noteId}
            className="block text-sm font-medium text-slate-900 dark:text-slate-100"
          >
            Note for this batch (optional)
          </label>
          <textarea
            id={noteId}
            name="note"
            rows={2}
            disabled={isQueueRunning}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What are these clips about?"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      )}

      {queue.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Upload queue ({queue.length}{" "}
              {queue.length === 1 ? "video" : "videos"})
            </h2>
            <div className="flex items-center gap-3">
              {isCheckingDuplicates && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Checking Drive for duplicates...
                </span>
              )}
              {!isQueueRunning && (
                <button
                  type="button"
                  onClick={() =>
                    checkDuplicatesForItems(queue, passcode, uploaderName)
                  }
                  className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Check duplicates
                </button>
              )}
            </div>
          </div>

          <ul className="space-y-3">
            {queue.map((item) => (
              <UploadQueueItem
                key={item.id}
                item={item}
                uploaderName={uploaderName}
                isQueueRunning={isQueueRunning}
                onCustomNameChange={handleCustomNameChange}
                onToggleSkip={handleToggleSkip}
                onRemove={handleRemove}
                onCancel={handleCancelActive}
                onRetry={handleRetry}
              />
            ))}
          </ul>
        </div>
      )}

      {queueSummary && (
        <p
          role="status"
          aria-live="polite"
          className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
        >
          {queueSummary}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <button
          type="submit"
          disabled={isQueueRunning}
          className="min-h-12 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isQueueRunning
            ? "Uploading queue..."
            : readyCount > 0
              ? `Upload ${readyCount} ${readyCount === 1 ? "video" : "videos"} to Drive`
              : "Upload to Google Drive"}
        </button>

        {completedCount > 0 && (
          <Link
            href="/videos"
            className="min-h-12 inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            Open Video Gallery →
          </Link>
        )}
      </div>
    </form>
  );
}
