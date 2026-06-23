-- ============================================================
-- FULL SUPABASE SCHEMA — Code Security & Bug Auditor
-- Run in Supabase SQL Editor or: supabase db push
-- ============================================================

-- ────────────────────────────────────────────────────────────
-- STORAGE: code-files bucket
-- ────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('code-files', 'code-files', true, 157286400)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit;

CREATE POLICY "Allow public uploads to code-files"
ON storage.objects FOR INSERT TO anon, authenticated
WITH CHECK (bucket_id = 'code-files');

CREATE POLICY "Allow public reads from code-files"
ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id = 'code-files');

-- ────────────────────────────────────────────────────────────
-- TABLE 1: uploaded_files
-- Har upload ka record (Storage se linked)
-- ────────────────────────────────────────────────────────────
CREATE TABLE public.uploaded_files (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name     TEXT NOT NULL,
  storage_path  TEXT NOT NULL UNIQUE,
  public_url    TEXT NOT NULL,
  file_size     BIGINT,
  mime_type     TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ────────────────────────────────────────────────────────────
-- TABLE 2: audit_reports
-- Har audit run ka summary
-- ────────────────────────────────────────────────────────────
CREATE TABLE public.audit_reports (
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

-- ────────────────────────────────────────────────────────────
-- TABLE 3: audit_issues
-- Har bug/security finding ka detail
-- ────────────────────────────────────────────────────────────
CREATE TABLE public.audit_issues (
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

-- ────────────────────────────────────────────────────────────
-- INDEXES
-- ────────────────────────────────────────────────────────────
CREATE INDEX idx_uploaded_files_created_at ON public.uploaded_files (created_at DESC);
CREATE INDEX idx_audit_reports_uploaded_file_id ON public.audit_reports (uploaded_file_id);
CREATE INDEX idx_audit_reports_status ON public.audit_reports (status);
CREATE INDEX idx_audit_reports_created_at ON public.audit_reports (created_at DESC);
CREATE INDEX idx_audit_issues_report_id ON public.audit_issues (report_id);
CREATE INDEX idx_audit_issues_issue_type ON public.audit_issues (issue_type);

-- ────────────────────────────────────────────────────────────
-- ROW LEVEL SECURITY
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.uploaded_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_issues ENABLE ROW LEVEL SECURITY;

CREATE POLICY "uploaded_files_select" ON public.uploaded_files FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "uploaded_files_insert" ON public.uploaded_files FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "audit_reports_select" ON public.audit_reports FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "audit_reports_insert" ON public.audit_reports FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "audit_reports_update" ON public.audit_reports FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "audit_issues_select" ON public.audit_issues FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "audit_issues_insert" ON public.audit_issues FOR INSERT TO anon, authenticated WITH CHECK (true);

-- ────────────────────────────────────────────────────────────
-- VIEW: audit_report_summary (dashboard ke liye)
-- ────────────────────────────────────────────────────────────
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
