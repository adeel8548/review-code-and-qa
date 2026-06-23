-- ============================================================
-- CODE SECURITY AUDITOR — Database Tables
-- ============================================================

-- Enum-like constraints via CHECK for portability

CREATE TABLE IF NOT EXISTS public.uploaded_files (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name     TEXT NOT NULL,
  storage_path  TEXT NOT NULL UNIQUE,
  public_url    TEXT NOT NULL,
  file_size     BIGINT,
  mime_type     TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.uploaded_files IS 'Tracks every file uploaded to the code-files storage bucket.';

CREATE TABLE IF NOT EXISTS public.audit_reports (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uploaded_file_id  UUID NOT NULL REFERENCES public.uploaded_files(id) ON DELETE CASCADE,
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  total_issues      INTEGER NOT NULL DEFAULT 0,
  error_message     TEXT,
  started_at        TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.audit_reports IS 'One audit run per uploaded file (single file or ZIP archive).';

CREATE TABLE IF NOT EXISTS public.audit_issues (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id       UUID NOT NULL REFERENCES public.audit_reports(id) ON DELETE CASCADE,
  file_path       TEXT NOT NULL,
  issue_type      TEXT NOT NULL
                  CHECK (issue_type IN ('bug', 'security', 'performance', 'maintainability')),
  line_location   TEXT NOT NULL,
  description     TEXT NOT NULL,
  suggested_fix   TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.audit_issues IS 'Individual bugs/security findings linked to an audit report.';

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_uploaded_files_created_at
  ON public.uploaded_files (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_reports_uploaded_file_id
  ON public.audit_reports (uploaded_file_id);

CREATE INDEX IF NOT EXISTS idx_audit_reports_status
  ON public.audit_reports (status);

CREATE INDEX IF NOT EXISTS idx_audit_reports_created_at
  ON public.audit_reports (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_issues_report_id
  ON public.audit_issues (report_id);

CREATE INDEX IF NOT EXISTS idx_audit_issues_issue_type
  ON public.audit_issues (issue_type);

-- Row Level Security
ALTER TABLE public.uploaded_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_issues ENABLE ROW LEVEL SECURITY;

-- Demo policies: anon + authenticated can read/write
CREATE POLICY "uploaded_files_select"
  ON public.uploaded_files FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "uploaded_files_insert"
  ON public.uploaded_files FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

CREATE POLICY "audit_reports_select"
  ON public.audit_reports FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "audit_reports_insert"
  ON public.audit_reports FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

CREATE POLICY "audit_reports_update"
  ON public.audit_reports FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

CREATE POLICY "audit_issues_select"
  ON public.audit_issues FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "audit_issues_insert"
  ON public.audit_issues FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

-- Convenience view: report summary with file name
CREATE OR REPLACE VIEW public.audit_report_summary AS
SELECT
  r.id              AS report_id,
  r.status,
  r.total_issues,
  r.error_message,
  r.started_at,
  r.completed_at,
  r.created_at,
  f.id              AS uploaded_file_id,
  f.file_name,
  f.public_url,
  f.file_size,
  f.mime_type
FROM public.audit_reports r
JOIN public.uploaded_files f ON f.id = r.uploaded_file_id
ORDER BY r.created_at DESC;

COMMENT ON VIEW public.audit_report_summary IS 'Joins audit reports with uploaded file metadata for dashboard queries.';
