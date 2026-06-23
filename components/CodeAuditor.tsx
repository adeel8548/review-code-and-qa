"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  completeAuditReport,
  createAuditReport,
  failAuditReport,
  fetchIssuesByReportId,
  fetchRecentAuditReports,
  formatReportStatus,
  insertUploadedFile,
} from "@/lib/supabase/audit-repository";
import {
  AUDIT_FUNCTION_NAME,
  getSupabase,
} from "@/lib/supabase/client";
import {
  getPublicFileUrl,
  uploadFileWithProgress,
  type UploadProgress,
} from "@/lib/supabase/storage-upload";
import type {
  AuditIssue,
  AuditReportSummary,
  AuditStatus,
} from "@/lib/types/audit";
import {
  ISSUE_TYPE_COLORS,
  ISSUE_TYPE_LABELS,
} from "@/lib/types/audit";
import { getFunctionErrorMessage } from "@/lib/utils/function-error";
import {
  formatFileSize,
  MAX_FILE_SIZE_LABEL,
  validateFileSize,
} from "@/lib/constants/upload";

const ACCEPTED_EXTENSIONS = [
  ".zip",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".cs",
  ".php",
  ".rb",
  ".sql",
  ".json",
  ".yaml",
  ".yml",
  ".md",
  ".html",
  ".css",
  ".scss",
];

function isAcceptedFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function validateSelectedFile(file: File): string | null {
  const sizeError = validateFileSize(file);
  if (sizeError) return sizeError;

  if (!isAcceptedFile(file)) {
    return `Unsupported file type. Accepted: ${ACCEPTED_EXTENSIONS.join(", ")}`;
  }

  return null;
}

function UploadProgressBar({
  progress,
  fileName,
}: {
  progress: UploadProgress;
  fileName: string;
}) {
  return (
    <div className="mt-4 rounded-xl border border-blue-500/20 bg-blue-500/5 p-4">
      <div className="mb-2 flex items-center justify-between gap-3 text-sm">
        <span className="truncate font-medium text-blue-300">
          Uploading {fileName}
        </span>
        <span className="shrink-0 font-mono text-blue-200">
          {progress.percentage}%
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-zinc-800">
        <div
          className="h-full rounded-full bg-gradient-to-r from-blue-600 to-[var(--accent)] transition-[width] duration-150 ease-out"
          style={{ width: `${progress.percentage}%` }}
          role="progressbar"
          aria-valuenow={progress.percentage}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Upload progress"
        />
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">
        {formatFileSize(progress.loaded)} / {formatFileSize(progress.total)}
        {progress.percentage >= 100 ? " — upload complete" : ""}
      </p>
    </div>
  );
}

function StatusBadge({ status }: { status: AuditStatus }) {
  const config: Record<
    AuditStatus,
    { label: string; className: string } | null
  > = {
    idle: null,
    uploading: {
      label: "Uploading…",
      className: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    },
    analyzing: {
      label: "Analyzing…",
      className: "bg-[var(--accent)]/15 text-[var(--accent-hover)] border-[var(--accent)]/30",
    },
    success: {
      label: "Complete",
      className: "bg-green-500/15 text-green-400 border-green-500/30",
    },
    error: {
      label: "Error",
      className: "bg-red-500/15 text-red-400 border-red-500/30",
    },
  };

  const item = config[status];
  if (!item) return null;

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${item.className}`}
    >
      {(status === "uploading" || status === "analyzing") && (
        <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
      )}
      {item.label}
    </span>
  );
}

function IssueCard({ issue }: { issue: AuditIssue }) {
  const typeKey = issue.issueType in ISSUE_TYPE_LABELS
    ? (issue.issueType as keyof typeof ISSUE_TYPE_LABELS)
    : "bug";

  return (
    <article className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-5 transition-colors hover:border-[var(--accent)]/40">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${ISSUE_TYPE_COLORS[typeKey]}`}
        >
          {ISSUE_TYPE_LABELS[typeKey]}
        </span>
        <span className="font-mono text-xs text-[var(--muted)]">
          {issue.filePath}
        </span>
        <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-300">
          L{issue.lineLocation}
        </span>
      </div>
      <p className="mb-3 text-sm leading-relaxed text-zinc-200">
        {issue.description}
      </p>
      <div className="rounded-lg border border-green-500/20 bg-green-500/5 p-3">
        <p className="mb-1 text-xs font-medium uppercase tracking-wide text-green-400">
          Suggested Fix
        </p>
        <p className="text-sm leading-relaxed text-zinc-300">
          {issue.suggestedFix}
        </p>
      </div>
    </article>
  );
}

export function CodeAuditor() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [status, setStatus] = useState<AuditStatus>("idle");
  const [issues, setIssues] = useState<AuditIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lastAuditedFile, setLastAuditedFile] = useState<string | null>(null);
  const [history, setHistory] = useState<AuditReportSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(
    null,
  );
  const abortRef = useRef<AbortController | null>(null);

  const isLoading = status === "uploading" || status === "analyzing";

  const loadHistory = useCallback(async () => {
    try {
      setHistoryLoading(true);
      const supabase = getSupabase();
      const reports = await fetchRecentAuditReports(supabase, 10);
      setHistory(reports);
    } catch {
      // History is optional if tables are not migrated yet.
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const resetReport = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIssues([]);
    setError(null);
    setLastAuditedFile(null);
    setUploadProgress(null);
    setStatus("idle");
  }, []);

  const handleFileChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0] ?? null;
      resetReport();

      if (!file) {
        setSelectedFile(null);
        return;
      }

      const validationError = validateSelectedFile(file);
      if (validationError) {
        setSelectedFile(null);
        setError(validationError);
        setStatus("error");
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
        return;
      }

      setSelectedFile(file);
    },
    [resetReport],
  );

  const handleAudit = useCallback(async () => {
    if (!selectedFile) {
      setError("Please select a file to audit.");
      setStatus("error");
      return;
    }

    const validationError = validateSelectedFile(selectedFile);
    if (validationError) {
      setError(validationError);
      setStatus("error");
      return;
    }

    setError(null);
    setIssues([]);
    setUploadProgress({
      loaded: 0,
      total: selectedFile.size,
      percentage: 0,
    });
    setStatus("uploading");

    let reportId: string | null = null;
    const abortController = new AbortController();
    abortRef.current = abortController;

    try {
      const supabase = getSupabase();
      const timestamp = Date.now();
      const storagePath = `${timestamp}-${selectedFile.name}`;
      const mimeType =
        selectedFile.type ||
        (selectedFile.name.toLowerCase().endsWith(".zip")
          ? "application/zip"
          : "text/plain");

      await uploadFileWithProgress({
        file: selectedFile,
        storagePath,
        mimeType,
        signal: abortController.signal,
        onProgress: setUploadProgress,
      });

      const fileUrl = getPublicFileUrl(storagePath);

      const uploadedFile = await insertUploadedFile(supabase, {
        fileName: selectedFile.name,
        storagePath,
        publicUrl: fileUrl,
        fileSize: selectedFile.size,
        mimeType,
      });

      reportId = await createAuditReport(supabase, uploadedFile.id);
      setActiveReportId(reportId);
      setUploadProgress({
        loaded: selectedFile.size,
        total: selectedFile.size,
        percentage: 100,
      });
      setStatus("analyzing");

      const { data, error: invokeError } = await supabase.functions.invoke<
        AuditIssue[]
      >(AUDIT_FUNCTION_NAME, {
        body: {
          fileUrl,
          fileName: selectedFile.name,
        },
      });

      if (invokeError) {
        const message = await getFunctionErrorMessage(
          invokeError,
          "Audit function failed.",
        );
        throw new Error(message);
      }

      if (!data) {
        throw new Error("Audit function returned no data.");
      }

      if (!Array.isArray(data)) {
        const errPayload = data as { error?: string };
        throw new Error(
          errPayload.error ?? "Unexpected response format from audit function.",
        );
      }

      await completeAuditReport(supabase, reportId, data);

      setIssues(data);
      setLastAuditedFile(selectedFile.name);
      setUploadProgress(null);
      setStatus("success");
      void loadHistory();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "An unexpected error occurred.";

      if (reportId) {
        await failAuditReport(getSupabase(), reportId, message);
        void loadHistory();
      }

      setUploadProgress(null);
      setError(message);
      setStatus("error");
    } finally {
      abortRef.current = null;
    }
  }, [selectedFile, loadHistory]);

  const handleLoadReport = useCallback(async (report: AuditReportSummary) => {
    try {
      setError(null);
      const supabase = getSupabase();
      const reportIssues = await fetchIssuesByReportId(supabase, report.report_id);
      setIssues(reportIssues);
      setLastAuditedFile(report.file_name);
      setActiveReportId(report.report_id);
      setStatus("success");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to load saved report.";
      setError(message);
      setStatus("error");
    }
  }, []);

  const issueCounts = issues.reduce<Record<string, number>>((acc, issue) => {
    acc[issue.issueType] = (acc[issue.issueType] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 shadow-xl shadow-black/20">
        <div className="mb-6">
          <h2 className="text-xl font-semibold tracking-tight">
            Upload Source File
          </h2>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Upload a code file to Supabase Storage, then run an AI-powered
            security and bug audit via Edge Functions.
          </p>
        </div>

        <div
          className="mb-6 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[var(--card-border)] bg-[var(--background)] px-6 py-10 transition-colors hover:border-[var(--accent)]/50"
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              fileInputRef.current?.click();
            }
          }}
          role="button"
          tabIndex={0}
          aria-label="Select a file to upload"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS.join(",")}
            onChange={handleFileChange}
            className="hidden"
            disabled={isLoading}
          />
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)]/15 text-[var(--accent-hover)]">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" x2="12" y1="3" y2="15" />
            </svg>
          </div>
          <p className="text-sm font-medium text-zinc-200">
            {selectedFile
              ? selectedFile.name
              : "Click to select a source file"}
          </p>
          {selectedFile && (
            <p className="mt-1 text-xs text-[var(--muted)]">
              {formatFileSize(selectedFile.size)}
            </p>
          )}
          {!selectedFile && (
            <p className="mt-1 text-xs text-[var(--muted)]">
              ZIP archives, TypeScript, JavaScript, Python, Go — max{" "}
              {MAX_FILE_SIZE_LABEL}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleAudit}
            disabled={!selectedFile || isLoading}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading && (
              <svg
                className="h-4 w-4 animate-spin"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
            )}
            {status === "uploading"
              ? "Uploading…"
              : status === "analyzing"
                ? "Analyzing…"
                : "Run Security Audit"}
          </button>

          {(selectedFile || issues.length > 0 || error) && (
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                resetReport();
                if (fileInputRef.current) {
                  fileInputRef.current.value = "";
                }
              }}
              disabled={isLoading}
              className="rounded-lg border border-[var(--card-border)] px-4 py-2.5 text-sm text-zinc-300 transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Clear
            </button>
          )}

          <StatusBadge status={status} />
        </div>

        {status === "uploading" && uploadProgress && selectedFile && (
          <UploadProgressBar
            progress={uploadProgress}
            fileName={selectedFile.name}
          />
        )}

        {status === "analyzing" && (
          <div className="mt-4 rounded-xl border border-[var(--accent)]/20 bg-[var(--accent)]/5 p-4">
            <div className="flex items-center gap-3 text-sm text-[var(--accent-hover)]">
              <svg
                className="h-4 w-4 animate-spin"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
              Upload complete — AI is analyzing your code…
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
          >
            {error}
          </div>
        )}
      </section>

      {(status === "success" || issues.length > 0) && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">
                Audit Report
              </h2>
              {lastAuditedFile && (
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Results for{" "}
                  <span className="font-mono text-zinc-300">
                    {lastAuditedFile}
                  </span>
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-sm">
                <span className="text-[var(--muted)]">Total: </span>
                <span className="font-semibold">{issues.length}</span>
              </span>
              {Object.entries(issueCounts).map(([type, count]) => {
                const key = type in ISSUE_TYPE_LABELS
                  ? (type as keyof typeof ISSUE_TYPE_LABELS)
                  : "bug";
                return (
                  <span
                    key={type}
                    className={`rounded-lg border px-3 py-1.5 text-sm ${ISSUE_TYPE_COLORS[key]}`}
                  >
                    {ISSUE_TYPE_LABELS[key]}: {count}
                  </span>
                );
              })}
            </div>
          </div>

          {issues.length === 0 ? (
            <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-8 text-center">
              <p className="text-lg font-medium text-green-400">
                No issues found
              </p>
              <p className="mt-1 text-sm text-[var(--muted)]">
                The AI auditor did not detect bugs or security risks in this
                file.
              </p>
            </div>
          ) : (
            <div className="grid gap-4">
              {issues.map((issue, index) => (
                <IssueCard
                  key={`${issue.filePath}-${issue.lineLocation}-${index}`}
                  issue={issue}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">
              Audit History
            </h2>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Saved reports from database tables
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={historyLoading}
            className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>

        {historyLoading ? (
          <p className="text-sm text-[var(--muted)]">Loading history…</p>
        ) : history.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">
            No saved audits yet. Run a scan to populate{" "}
            <span className="font-mono">audit_reports</span>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--card-border)] text-[var(--muted)]">
                  <th className="pb-3 pr-4 font-medium">File</th>
                  <th className="pb-3 pr-4 font-medium">Status</th>
                  <th className="pb-3 pr-4 font-medium">Issues</th>
                  <th className="pb-3 pr-4 font-medium">Date</th>
                  <th className="pb-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {history.map((report) => (
                  <tr
                    key={report.report_id}
                    className={`border-b border-[var(--card-border)]/60 ${
                      activeReportId === report.report_id ? "bg-zinc-800/40" : ""
                    }`}
                  >
                    <td className="py-3 pr-4 font-mono text-xs text-zinc-200">
                      {report.file_name}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs ${
                          report.status === "completed"
                            ? "border-green-500/30 text-green-400"
                            : report.status === "failed"
                              ? "border-red-500/30 text-red-400"
                              : "border-blue-500/30 text-blue-400"
                        }`}
                      >
                        {formatReportStatus(report.status)}
                      </span>
                    </td>
                    <td className="py-3 pr-4">{report.total_issues}</td>
                    <td className="py-3 pr-4 text-[var(--muted)]">
                      {new Date(report.created_at).toLocaleString()}
                    </td>
                    <td className="py-3">
                      <button
                        type="button"
                        onClick={() => void handleLoadReport(report)}
                        disabled={report.status !== "completed"}
                        className="text-xs text-[var(--accent-hover)] hover:underline disabled:cursor-not-allowed disabled:text-zinc-500"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
