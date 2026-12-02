"use client";

import { useId } from "react";
import { UploadProgress } from "@/components/UploadProgress";
import { buildSavedFileName, formatDuration } from "@/lib/video-metadata";

export type QueueItemStatus =
  | "queued"
  | "preparing"
  | "uploading"
  | "success"
  | "error"
  | "canceled"
  | "skipped";

export interface DuplicateInfo {
  matchedFileId: string;
  matchedFileName: string;
  matchType: "saved_name" | "original_name";
}

export interface QueuedVideo {
  id: string;
  file: File;
  customName: string;
  durationSeconds?: number;
  status: QueueItemStatus;
  progress: number;
  statusMessage?: string;
  savedFileName?: string;
  duplicateMatch?: DuplicateInfo | null;
}

interface UploadQueueItemProps {
  item: QueuedVideo;
  uploaderName: string;
  isQueueRunning: boolean;
  onCustomNameChange: (id: string, value: string) => void;
  onToggleSkip: (id: string) => void;
  onRemove: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
}

function splitFileName(name: string): { base: string; ext: string } {
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex <= 0) {
    return { base: name, ext: "" };
  }
  return {
    base: name.slice(0, dotIndex),
    ext: name.slice(dotIndex),
  };
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const value = bytes / Math.pow(1024, index);
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function UploadQueueItem({
  item,
  uploaderName,
  isQueueRunning,
  onCustomNameChange,
  onToggleSkip,
  onRemove,
  onCancel,
  onRetry,
}: UploadQueueItemProps) {
  const nameInputId = useId();
  const parts = splitFileName(item.file.name);
  const durationLabel = formatDuration(item.durationSeconds);
  const previewName = buildSavedFileName(
    item.file.name,
    item.customName,
    uploaderName.trim() || "your-name"
  );

  const isActive = item.status === "preparing" || item.status === "uploading";
  const isLocked = isActive || item.status === "success" || isQueueRunning;

  return (
    <li className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <p
              className="flex min-w-0 whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-slate-100"
              title={item.file.name}
            >
              <span className="truncate">{parts.base}</span>
              <span>{parts.ext}</span>
            </p>
            {item.status === "success" && (
              <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                Uploaded
              </span>
            )}
            {item.status === "skipped" && (
              <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                Skipped
              </span>
            )}
            {item.status === "canceled" && (
              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                Canceled
              </span>
            )}
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {formatBytes(item.file.size)}
            {durationLabel ? ` · ${durationLabel}` : ""}
            {` · Saves as: ${previewName}`}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isActive && (
            <button
              type="button"
              onClick={() => onCancel(item.id)}
              className="min-h-9 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
            >
              Cancel
            </button>
          )}
          {(item.status === "error" || item.status === "canceled") &&
            !isQueueRunning && (
              <button
                type="button"
                onClick={() => onRetry(item.id)}
                className="min-h-9 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
              >
                Re-queue
              </button>
            )}
          {!isActive && (
            <button
              type="button"
              onClick={() => onRemove(item.id)}
              className="min-h-9 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              Remove
            </button>
          )}
        </div>
      </div>

      {item.duplicateMatch && item.status !== "success" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <p>
            <strong>Already uploaded in Drive:</strong>{" "}
            <span className="font-mono">{item.duplicateMatch.matchedFileName}</span>
          </p>
          {!isActive && !isQueueRunning && (
            <button
              type="button"
              onClick={() => onToggleSkip(item.id)}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950"
            >
              {item.status === "skipped" ? "Upload anyway" : "Skip duplicate"}
            </button>
          )}
        </div>
      )}

      {item.status !== "success" && item.status !== "skipped" && (
        <div className="space-y-1">
          <label
            htmlFor={nameInputId}
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Custom video name (optional)
          </label>
          <input
            id={nameInputId}
            type="text"
            disabled={isLocked}
            value={item.customName}
            onChange={(e) => onCustomNameChange(item.id, e.target.value)}
            placeholder={parts.base}
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
      )}

      {(item.status === "preparing" ||
        item.status === "uploading" ||
        item.status === "success" ||
        item.status === "error") && (
        <UploadProgress
          status={item.status}
          progress={item.progress}
          statusMessage={item.statusMessage}
        />
      )}
    </li>
  );
}
