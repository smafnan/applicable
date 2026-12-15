"use client";

import { FileText, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { cn, formatFileSize } from "@/lib/utils";
import { IconButton } from "./icon-button";
import { Spinner } from "./spinner";

export interface FileDropProps {
  value: File | null;
  onChange: (file: File | null) => void;
  /** Accepted extensions and/or MIME types, e.g. [".pdf", ".docx", "image/*"]. Empty = anything. */
  accept?: readonly string[];
  /** Maximum size in megabytes. */
  maxSizeMB?: number;
  /** Main line of the empty zone. */
  title?: ReactNode;
  /** Second line; defaults to the accepted types and size limit. */
  hint?: ReactNode;
  /** Error from outside (e.g. the server could not read the file). Shown instead of the built-in validation error. */
  error?: string | null;
  /** Called with a ready-to-show message when a file is rejected (wrong type, too large). */
  onReject?: (message: string) => void;
  /** Show the selected file as being processed. */
  busy?: boolean;
  busyLabel?: string;
  /** Also accept a file pasted anywhere on the page while this zone is mounted. */
  paste?: boolean;
  disabled?: boolean;
  /** Accessible name of the zone; defaults to "Upload a file". */
  "aria-label"?: string;
  icon?: ReactNode;
  compact?: boolean;
  className?: string;
}

function describeAccept(accept: readonly string[]): string {
  return accept
    .map((entry) => (entry.startsWith(".") ? entry.slice(1).toUpperCase() : entry.endsWith("/*") ? `${entry.slice(0, -2)}s` : entry))
    .join(", ");
}

function matchesAccept(file: File, accept: readonly string[]): boolean {
  if (accept.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.some((raw) => {
    const entry = raw.trim().toLowerCase();
    if (entry.startsWith(".")) return name.endsWith(entry);
    if (entry.endsWith("/*")) return type.startsWith(entry.slice(0, -1));
    return type === entry;
  });
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA";
}

/**
 * Upload zone for one file: drag and drop, click or tap to browse, or paste.
 * Validates type and size, then shows the selected file with replace/remove.
 */
export function FileDrop({
  value,
  onChange,
  accept = [],
  maxSizeMB = 10,
  title = "Drop a file here, or tap to browse",
  hint,
  error,
  onReject,
  busy = false,
  busyLabel = "Reading…",
  paste = true,
  disabled = false,
  icon,
  compact = false,
  className,
  "aria-label": ariaLabel = "Upload a file",
}: FileDropProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [rejection, setRejection] = useState<string | null>(null);
  const hintId = useId();
  const errorId = useId();

  const shownError = error ?? rejection;
  const acceptText = accept.length > 0 ? describeAccept(accept) : "";
  const defaultHint = [acceptText, `up to ${maxSizeMB} MB`].filter(Boolean).join(" · ");

  const take = (file: File | undefined | null) => {
    if (!file || disabled || busy) return;
    let problem: string | null = null;
    if (!matchesAccept(file, accept)) {
      problem = `“${file.name}” isn’t a supported file type. Use ${acceptText || "a supported format"}.`;
    } else if (file.size > maxSizeMB * 1024 * 1024) {
      problem = `“${file.name}” is ${formatFileSize(file.size)} — the limit is ${maxSizeMB} MB.`;
    } else if (file.size === 0) {
      problem = `“${file.name}” is empty.`;
    }
    if (problem) {
      setRejection(problem);
      onReject?.(problem);
      return;
    }
    setRejection(null);
    onChange(file);
  };
  const takeRef = useRef(take);
  useEffect(() => {
    takeRef.current = take;
  });

  useEffect(() => {
    if (!paste || disabled) return;
    const onPaste = (event: ClipboardEvent) => {
      const file = event.clipboardData?.files?.[0];
      if (!file || isEditable(event.target)) return;
      event.preventDefault();
      takeRef.current(file);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [paste, disabled]);

  const openPicker = () => {
    if (!disabled && !busy) inputRef.current?.click();
  };

  const dragHandlers = {
    onDragEnter: (event: DragEvent) => {
      if (disabled || busy || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    },
    onDragOver: (event: DragEvent) => {
      if (disabled || busy || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (disabled || busy) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      take(event.dataTransfer.files?.[0]);
    },
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      tabIndex={-1}
      aria-hidden="true"
      className="sr-only"
      accept={accept.length > 0 ? accept.join(",") : undefined}
      disabled={disabled}
      onChange={(event) => {
        take(event.target.files?.[0]);
        event.target.value = "";
      }}
    />
  );

  const errorNode = shownError ? (
    <p id={errorId} role="alert" className="mt-2 text-[0.8125rem] font-medium text-gap-ink">
      {shownError}
    </p>
  ) : null;

  if (value) {
    return (
      <div className={className} {...dragHandlers}>
        {input}
        <div
          className={cn(
            "flex items-center gap-3 rounded-card border bg-surface p-3 shadow-hairline transition-colors",
            dragging ? "border-accent-600 bg-accent-50" : shownError ? "border-gap-line" : "border-line-strong",
          )}
        >
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-control border border-accent-line bg-accent-soft text-accent-ink"
          >
            {busy ? <Spinner size="md" /> : <FileText className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{value.name}</p>
            <p className="text-[0.8125rem] text-ink-muted" aria-live="polite">
              {busy ? busyLabel : formatFileSize(value.size)}
            </p>
          </div>
          <IconButton aria-label="Choose a different file" onClick={openPicker} disabled={disabled || busy}>
            <RefreshCw />
          </IconButton>
          <IconButton
            aria-label={`Remove ${value.name}`}
            variant="danger"
            disabled={disabled || busy}
            onClick={() => {
              setRejection(null);
              onChange(null);
            }}
          >
            <Trash2 />
          </IconButton>
        </div>
        {errorNode}
      </div>
    );
  }

  return (
    <div className={className} {...dragHandlers}>
      {input}
      <button
        type="button"
        onClick={openPicker}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-describedby={cn(hintId, shownError && errorId)}
        className={cn(
          "group flex w-full flex-col items-center justify-center rounded-card border-[1.5px] border-dashed text-center transition-[background-color,border-color] duration-150",
          compact ? "gap-2 px-4 py-5" : "gap-3 px-6 py-9 sm:py-11",
          dragging
            ? "border-accent-600 bg-accent-50"
            : shownError
              ? "border-gap bg-gap-soft/40 hover:bg-gap-soft/60"
              : "border-line-strong bg-surface/60 hover:border-accent-400 hover:bg-accent-50/50",
          "disabled:pointer-events-none disabled:opacity-50",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex items-center justify-center rounded-card border transition-transform duration-200 ease-soft group-hover:-translate-y-0.5",
            compact ? "size-10 [&_svg]:size-5" : "size-12 [&_svg]:size-6",
            dragging ? "border-accent-300 bg-surface text-accent-600" : "border-line bg-surface text-ink-muted shadow-card",
          )}
        >
          {icon ?? <UploadCloud />}
        </span>
        <span className="space-y-1">
          <span className="block text-sm font-semibold text-ink">{dragging ? "Drop it to upload" : title}</span>
          <span id={hintId} className="block text-[0.8125rem] text-ink-muted">
            {hint ?? defaultHint}
          </span>
        </span>
      </button>
      {errorNode}
    </div>
  );
}
