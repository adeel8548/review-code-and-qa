export type AuditReportStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed";

export type IssueType = "bug" | "security" | "performance" | "maintainability";

export interface UploadedFileRow {
  id: string;
  file_name: string;
  storage_path: string;
  public_url: string;
  file_size: number | null;
  mime_type: string | null;
  created_at: string;
}

export interface AuditReportRow {
  id: string;
  uploaded_file_id: string;
  status: AuditReportStatus;
  total_issues: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface AuditIssueRow {
  id: string;
  report_id: string;
  file_path: string;
  issue_type: IssueType;
  line_location: string;
  description: string;
  suggested_fix: string;
  created_at: string;
}

export interface AuditReportSummary {
  report_id: string;
  status: AuditReportStatus;
  total_issues: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  uploaded_file_id: string;
  file_name: string;
  public_url: string;
  file_size: number | null;
  mime_type: string | null;
}

export interface AuditIssue {
  filePath: string;
  issueType: IssueType;
  lineLocation: string;
  description: string;
  suggestedFix: string;
}

export interface AuditRequestBody {
  fileUrl: string;
  fileName: string;
}

export type AuditStatus = "idle" | "uploading" | "analyzing" | "success" | "error";

export const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
  bug: "Bug",
  security: "Security",
  performance: "Performance",
  maintainability: "Maintainability",
};

export const ISSUE_TYPE_COLORS: Record<IssueType, string> = {
  bug: "bg-red-500/15 text-red-400 border-red-500/30",
  security: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  performance: "bg-yellow-500/15 text-yellow-400 border-yellow-500/30",
  maintainability: "bg-blue-500/15 text-blue-400 border-blue-500/30",
};

export function mapIssueRowToAuditIssue(row: AuditIssueRow): AuditIssue {
  return {
    filePath: row.file_path,
    issueType: row.issue_type,
    lineLocation: row.line_location,
    description: row.description,
    suggestedFix: row.suggested_fix,
  };
}

export function mapAuditIssueToRow(
  reportId: string,
  issue: AuditIssue,
): Omit<AuditIssueRow, "id" | "created_at"> {
  return {
    report_id: reportId,
    file_path: issue.filePath,
    issue_type: issue.issueType,
    line_location: issue.lineLocation,
    description: issue.description,
    suggested_fix: issue.suggestedFix,
  };
}
