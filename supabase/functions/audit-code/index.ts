import { GoogleGenAI } from "npm:@google/genai@^1.0.0";
import JSZip from "npm:jszip@^3.10.1";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CODE_EXTENSIONS = [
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

const MAX_ZIP_FILES = 30;
const MAX_FILE_CHARS = 50_000;
const MAX_TOTAL_CHARS = 200_000;

interface AuditRequestBody {
  fileUrl: string;
  fileName: string;
}

interface AuditIssue {
  filePath: string;
  issueType: string;
  lineLocation: string;
  description: string;
  suggestedFix: string;
}

function jsonResponse(
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isZipFile(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".zip");
}

function isCodeFile(path: string): boolean {
  const lower = path.toLowerCase();
  return CODE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function shouldSkipZipEntry(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  return (
    normalized.includes("__MACOSX/") ||
    normalized.split("/").some((segment) => segment.startsWith(".")) ||
    normalized.includes("node_modules/") ||
    normalized.includes("dist/") ||
    normalized.includes("build/")
  );
}

async function extractZipFiles(
  buffer: ArrayBuffer,
): Promise<Map<string, string>> {
  const zip = await JSZip.loadAsync(buffer);
  const files = new Map<string, string>();
  let totalChars = 0;

  const entries = Object.entries(zip.files)
    .filter(([path, entry]) => !entry.dir && !shouldSkipZipEntry(path))
    .filter(([path]) => isCodeFile(path))
    .sort(([a], [b]) => a.localeCompare(b));

  for (const [path, entry] of entries) {
    if (files.size >= MAX_ZIP_FILES) {
      break;
    }

    const content = await entry.async("string");
    if (!content.trim()) {
      continue;
    }

    const truncated =
      content.length > MAX_FILE_CHARS
        ? content.slice(0, MAX_FILE_CHARS)
        : content;

    if (totalChars + truncated.length > MAX_TOTAL_CHARS) {
      break;
    }

    files.set(path.replace(/\\/g, "/"), truncated);
    totalChars += truncated.length;
  }

  return files;
}

function buildAuditPrompt(fileName: string, fileContent: string): string {
  return `You are an expert code security and bug auditor. Analyze the following source file for bugs, security vulnerabilities, performance issues, and maintainability problems.

File name: ${fileName}

Source code:
\`\`\`
${fileContent}
\`\`\`

Return ONLY a raw JSON array with no markdown, no code fences, and no additional text. Each array element must be an object with exactly these keys:
- filePath (string): the file path or name
- issueType (string): one of "bug", "security", "performance", or "maintainability"
- lineLocation (string): line number or range, e.g. "42" or "12-15"
- description (string): clear explanation of the issue
- suggestedFix (string): actionable fix recommendation

If no issues are found, return an empty array: []`;
}

function buildZipAuditPrompt(files: Map<string, string>): string {
  const fileBlocks = Array.from(files.entries())
    .map(
      ([path, content]) =>
        `--- FILE: ${path} ---\n\`\`\`\n${content}\n\`\`\``,
    )
    .join("\n\n");

  return `You are an expert code security and bug auditor. Analyze ALL of the following source files extracted from a ZIP archive for bugs, security vulnerabilities, performance issues, and maintainability problems.

${fileBlocks}

Return ONLY a raw JSON array with no markdown, no code fences, and no additional text. Each array element must be an object with exactly these keys:
- filePath (string): the exact file path from the archive (e.g. "src/utils/auth.ts")
- issueType (string): one of "bug", "security", "performance", or "maintainability"
- lineLocation (string): line number or range within that file, e.g. "42" or "12-15"
- description (string): clear explanation of the issue
- suggestedFix (string): actionable fix recommendation

If no issues are found across all files, return an empty array: []`;
}

function stripMarkdownJson(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    return fenceMatch[1].trim();
  }
  return trimmed;
}

function parseAuditIssues(raw: string): AuditIssue[] {
  const cleaned = stripMarkdownJson(raw);
  const parsed: unknown = JSON.parse(cleaned);

  if (!Array.isArray(parsed)) {
    throw new Error("AI response is not a JSON array.");
  }

  return parsed.map((item, index) => {
    if (typeof item !== "object" || item === null) {
      throw new Error(`Invalid issue object at index ${index}.`);
    }

    const issue = item as Record<string, unknown>;
    const requiredKeys = [
      "filePath",
      "issueType",
      "lineLocation",
      "description",
      "suggestedFix",
    ] as const;

    for (const key of requiredKeys) {
      if (typeof issue[key] !== "string" || issue[key].length === 0) {
        throw new Error(`Missing or invalid "${key}" at index ${index}.`);
      }
    }

    return {
      filePath: issue.filePath as string,
      issueType: issue.issueType as string,
      lineLocation: issue.lineLocation as string,
      description: issue.description as string,
      suggestedFix: issue.suggestedFix as string,
    };
  });
}

async function runGeminiAudit(
  ai: GoogleGenAI,
  prompt: string,
): Promise<AuditIssue[]> {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
    },
  });

  const responseText = response.text;
  if (!responseText) {
    throw new Error("Gemini returned an empty response.");
  }

  return parseAuditIssues(responseText);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed. Use POST." }, 405);
  }

  try {
    const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
    if (!geminiApiKey) {
      return jsonResponse(
        { error: "GEMINI_API_KEY is not configured on the server." },
        500,
      );
    }

    let body: AuditRequestBody;
    try {
      body = (await req.json()) as AuditRequestBody;
    } catch {
      return jsonResponse({ error: "Invalid JSON request body." }, 400);
    }

    const { fileUrl, fileName } = body;

    if (!fileUrl || typeof fileUrl !== "string") {
      return jsonResponse({ error: "fileUrl is required." }, 400);
    }

    if (!fileName || typeof fileName !== "string") {
      return jsonResponse({ error: "fileName is required." }, 400);
    }

    const fileResponse = await fetch(fileUrl);
    if (!fileResponse.ok) {
      return jsonResponse(
        {
          error: `Failed to fetch file from URL (${fileResponse.status} ${fileResponse.statusText}).`,
        },
        400,
      );
    }

    const fileBuffer = await fileResponse.arrayBuffer();
    if (fileBuffer.byteLength === 0) {
      return jsonResponse({ error: "File content is empty." }, 400);
    }

    const ai = new GoogleGenAI({ apiKey: geminiApiKey });

    let issues: AuditIssue[];

    if (isZipFile(fileName)) {
      const extractedFiles = await extractZipFiles(fileBuffer);

      if (extractedFiles.size === 0) {
        return jsonResponse(
          {
            error:
              "No auditable source files found in ZIP. Include code files (.ts, .js, .py, etc.) and avoid node_modules.",
          },
          400,
        );
      }

      issues = await runGeminiAudit(ai, buildZipAuditPrompt(extractedFiles));
    } else {
      const fileContent = new TextDecoder().decode(fileBuffer);
      if (!fileContent.trim()) {
        return jsonResponse({ error: "File content is empty." }, 400);
      }

      issues = await runGeminiAudit(
        ai,
        buildAuditPrompt(fileName, fileContent),
      );
    }

    return jsonResponse(issues);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "An unexpected error occurred.";
    console.error("audit-code error:", message);
    return jsonResponse({ error: message }, 500);
  }
});
