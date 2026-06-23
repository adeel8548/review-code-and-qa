-- Raise code-files bucket limit to 150 MB
UPDATE storage.buckets
SET file_size_limit = 157286400
WHERE id = 'code-files';
