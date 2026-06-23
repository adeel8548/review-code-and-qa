-- Create the code-files storage bucket (public read, 150 MB max)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('code-files', 'code-files', true, 157286400)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit;

-- Allow anonymous uploads and reads for the demo auditor flow
CREATE POLICY "Allow public uploads to code-files"
ON storage.objects
FOR INSERT
TO anon, authenticated
WITH CHECK (bucket_id = 'code-files');

CREATE POLICY "Allow public reads from code-files"
ON storage.objects
FOR SELECT
TO anon, authenticated
USING (bucket_id = 'code-files');
