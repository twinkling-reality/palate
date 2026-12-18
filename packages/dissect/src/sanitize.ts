import { parseDesignIR, type DesignIR } from "@palate/ir";

const LOCAL_PATH_RE = /(\/Users\/[^\s"'`]+|\/home\/[^\s"'`]+|\/var\/folders\/[^\s"'`]+|[A-Za-z]:\\Users\\[^\s"'`]+)/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const DATA_MEDIA_URI_RE = /data:(image|video|audio|font)\/[a-z0-9.+-]+;base64,/i;

export function redactText(input: string): string {
  return input
    .replace(LOCAL_PATH_RE, "[redacted-path]")
    .replace(EMAIL_RE, "[redacted-email]")
    .replace(/\u2014/g, ", ");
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
