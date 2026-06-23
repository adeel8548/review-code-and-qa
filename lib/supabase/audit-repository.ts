import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AuditIssue,
  AuditReportSummary,
  AuditReportStatus,
  UploadedFileRow,
} from "@/lib/types/audit";
import { mapAuditIssueToRow } from "@/lib/types/audit";

export async function insertUploadedFile(
  supabase: SupabaseClient,
  payload: {
    fileName: string;
    storagePath: string;
    publicUrl: string;
    fileSize: number;
    mimeType: string;
  },
): Promise<UploadedFileRow> {
  const { data, error } = await supabase
    .from("uploaded_files")
    .insert({
      file_name: payload.fileName,
      storage_path: payload.storagePath,
      public_url: payload.publicUrl,
      file_size: payload.fileSize,
      mime_type: payload.mimeType,
    })
    .select()
    .single();

  if (error) {
    throw new Error(`Failed to save uploaded file record: ${error.message}`);
  }

  return data as UploadedFileRow;
}

export async function createAuditReport(
  supabase: SupabaseClient,
  uploadedFileId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("audit_reports")
    .insert({
      uploaded_file_id: uploadedFileId,
      status: "processing",
      started_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error) {
    throw new Error(`Failed to create audit report: ${error.message}`);
  }

  return data.id as string;
}

export async function completeAuditReport(
  supabase: SupabaseClient,
  reportId: string,
  issues: AuditIssue[],
): Promise<void> {
  if (issues.length > 0) {
    const rows = issues.map((issue) => mapAuditIssueToRow(reportId, issue));
    const { error: issuesError } = await supabase
      .from("audit_issues")
      .insert(rows);

    if (issuesError) {
      throw new Error(`Failed to save audit issues: ${issuesError.message}`);
    }
  }

  const { error: reportError } = await supabase
    .from("audit_reports")
    .update({
      status: "completed",
      total_issues: issues.length,
      completed_at: new Date().toISOString(),
    })
    .eq("id", reportId);

  if (reportError) {
    throw new Error(`Failed to update audit report: ${reportError.message}`);
  }
}

export async function failAuditReport(
  supabase: SupabaseClient,
  reportId: string,
  errorMessage: string,
): Promise<void> {
  const { error } = await supabase
    .from("audit_reports")
    .update({
      status: "failed",
      error_message: errorMessage,
      completed_at: new Date().toISOString(),
    })
    .eq("id", reportId);

  if (error) {
    console.error("Failed to mark audit report as failed:", error.message);
  }
}

export async function fetchRecentAuditReports(
  supabase: SupabaseClient,
  limit = 10,
): Promise<AuditReportSummary[]> {
  const { data, error } = await supabase
    .from("audit_report_summary")
    .select("*")
    .limit(limit);

  if (error) {
    throw new Error(`Failed to load audit history: ${error.message}`);
  }

  return (data ?? []) as AuditReportSummary[];
}

export async function fetchIssuesByReportId(
  supabase: SupabaseClient,
  reportId: string,
): Promise<AuditIssue[]> {
  const { data, error } = await supabase
    .from("audit_issues")
    .select("*")
    .eq("report_id", reportId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`Failed to load audit issues: ${error.message}`);
  }

  return (data ?? []).map((row) => ({
    filePath: row.file_path as string,
    issueType: row.issue_type as AuditIssue["issueType"],
    lineLocation: row.line_location as string,
    description: row.description as string,
    suggestedFix: row.suggested_fix as string,
  }));
}

export function formatReportStatus(status: AuditReportStatus): string {
  const labels: Record<AuditReportStatus, string> = {
    pending: "Pending",
    processing: "Processing",
    completed: "Completed",
    failed: "Failed",
  };
  return labels[status];
}
