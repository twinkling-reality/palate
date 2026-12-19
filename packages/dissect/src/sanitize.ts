import { parseDesignIR, type DesignIR } from "@palate/ir";

const LOCAL_PATH_RE = /(\/Users\/[^\s"'`]+|\/home\/[^\s"'`]+|\/var\/folders\/[^\s"'`]+|[A-Za-z]:\\Users\\[^\s"'`]+)/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SECRET_TOKEN_RE =
  /\b(sk-[A-Za-z0-9_-]{16,}|nvapi-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g;
const BEARER_SECRET_RE = /(Bearer\s+)[A-Za-z0-9._-]{16,}/gi;
const KV_SECRET_RE =
  /((?:api[_-]?key|secret|access[_-]?token|auth[_-]?token|password)\s*[:=]\s*["']?)[^\s"',;]{8,}(["']?)/gi;
const DATA_MEDIA_URI_RE = /data:(image|video|audio|font)\/[a-z0-9.+-]+;base64,/i;

export function redactText(input: string): string {
  return input
    .replace(LOCAL_PATH_RE, "[redacted-path]")
    .replace(EMAIL_RE, "[redacted-email]")
    .replace(SECRET_TOKEN_RE, "[redacted-secret]")
    .replace(BEARER_SECRET_RE, "$1[redacted-secret]")
    .replace(KV_SECRET_RE, "$1[redacted-secret]$2")
    .replace(/\u2014/g, ", ");
}

export function assertSafePublicContent(serialized: string, label = "Export"): void {
  if (LOCAL_PATH_RE.test(serialized)) {
    throw new Error(`${label} rejected: local filesystem path detected.`);
  }
  if (SECRET_TOKEN_RE.test(serialized) || BEARER_SECRET_RE.test(serialized) || KV_SECRET_RE.test(serialized)) {
    throw new Error(`${label} rejected: credential or secret token detected.`);
  }
  if (DATA_MEDIA_URI_RE.test(serialized)) {
    throw new Error(`${label} rejected: embedded media or font data URI detected.`);
  }
  if (serialized.includes("\u2014")) {
    throw new Error(`${label} rejected: em dash character (U+2014) detected.`);
  }
}

export function sanitizeIRForPublicExport(ir: DesignIR): DesignIR {
  const validated = parseDesignIR(ir);
  const serialized = JSON.stringify(validated);

  if (LOCAL_PATH_RE.test(serialized)) {
    throw new Error("Public export rejected: local filesystem path detected in DesignIR.");
  }
  if (DATA_MEDIA_URI_RE.test(serialized)) {
    throw new Error("Public export rejected: embedded media/font data URI detected in DesignIR.");
  }
  if (serialized.includes("\u2014")) {
    throw new Error("Public export rejected: em dash character (U+2014) detected in DesignIR.");
  }

  return validated;
}
