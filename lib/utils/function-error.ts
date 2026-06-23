import { FunctionsHttpError } from "@supabase/supabase-js";

export async function getFunctionErrorMessage(
  error: Error,
  fallback = "Edge function request failed.",
): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = (await error.context.json()) as { error?: string };
      if (body.error) {
        return body.error;
      }
    } catch {
      // Fall through to generic message.
    }
  }

  return error.message || fallback;
}
