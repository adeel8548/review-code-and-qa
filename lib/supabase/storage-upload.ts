import { CODE_FILES_BUCKET } from "@/lib/supabase/client";
import {
  validateFileSize,
} from "@/lib/constants/upload";

export interface UploadProgress {
  loaded: number;
  total: number;
  percentage: number;
}

export interface StorageUploadOptions {
  file: File;
  storagePath: string;
  mimeType: string;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
}

const PROGRESS_THROTTLE_MS = 80;

function getStorageConfig(): { supabaseUrl: string; anonKey: string } {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!supabaseUrl || !anonKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    );
  }

  return { supabaseUrl, anonKey };
}

/** Legacy anon keys are JWTs (eyJ...); publishable keys are sb_publishable_... */
function isLegacyJwtKey(key: string): boolean {
  return key.startsWith("eyJ");
}

/**
 * No login required. Uses apikey only for publishable keys,
 * or apikey + Bearer JWT for legacy anon keys.
 */
function buildUploadHeaders(anonKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: anonKey,
    "x-upsert": "false",
  };

  if (isLegacyJwtKey(anonKey)) {
    headers.Authorization = `Bearer ${anonKey}`;
  }

  return headers;
}

function encodeStoragePath(storagePath: string): string {
  return storagePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function createProgressEmitter(
  onProgress: StorageUploadOptions["onProgress"],
): (loaded: number, total: number) => void {
  if (!onProgress) {
    return () => undefined;
  }

  let lastEmit = 0;

  return (loaded: number, total: number) => {
    const now = Date.now();
    const percentage =
      total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    const isComplete = loaded >= total;

    if (!isComplete && now - lastEmit < PROGRESS_THROTTLE_MS) {
      return;
    }

    lastEmit = now;
    onProgress({ loaded, total, percentage });
  };
}

function parseStorageError(responseText: string, status: number): string {
  try {
    const parsed = JSON.parse(responseText) as {
      message?: string;
      error?: string;
    };
    return parsed.message ?? parsed.error ?? `Upload failed (${status}).`;
  } catch {
    return `Upload failed (${status}).`;
  }
}

/**
 * Direct storage upload — no auth/login, with real-time progress.
 */
export function uploadFileWithProgress(
  options: StorageUploadOptions,
): Promise<void> {
  const { file, storagePath, mimeType, onProgress, signal } = options;

  const sizeError = validateFileSize(file);
  if (sizeError) {
    return Promise.reject(new Error(sizeError));
  }

  const { supabaseUrl, anonKey } = getStorageConfig();
  const authHeaders = buildUploadHeaders(anonKey);
  const emitProgress = createProgressEmitter(onProgress);

  const objectUrl = `${supabaseUrl}/storage/v1/object/${CODE_FILES_BUCKET}/${encodeStoragePath(storagePath)}`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", objectUrl, true);
    xhr.responseType = "text";

    for (const [key, value] of Object.entries(authHeaders)) {
      xhr.setRequestHeader(key, value);
    }

    xhr.setRequestHeader("Content-Type", mimeType);
    xhr.setRequestHeader("cache-control", "3600");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        emitProgress(event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        emitProgress(file.size, file.size);
        resolve();
        return;
      }
      reject(new Error(parseStorageError(xhr.responseText, xhr.status)));
    };

    xhr.onerror = () => reject(new Error("Network error during upload."));
    xhr.onabort = () => reject(new Error("Upload cancelled."));

    if (signal) {
      if (signal.aborted) {
        reject(new Error("Upload cancelled."));
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }

    xhr.send(file);
  });
}

export function getPublicFileUrl(storagePath: string): string {
  const { supabaseUrl } = getStorageConfig();
  return `${supabaseUrl}/storage/v1/object/public/${CODE_FILES_BUCKET}/${encodeStoragePath(storagePath)}`;
}
