import type { CasingRule, VoiceDimension } from "@palate/ir";

export type CopySlotName = "control" | "heading" | "telemetry" | "body";

export interface CopySlotSample {
  slot: CopySlotName;
  text: string;
  id?: string;
}

export interface VoiceViolation {
  code:
    | "VOICE_EM_DASH_FORBIDDEN"
    | "VOICE_EXCLAMATION_FORBIDDEN"
    | "VOICE_MAX_WORDS"
    | "VOICE_CASING_MISMATCH"
    | "VOICE_BANNED_FILLER";
  slot: CopySlotName;
  text: string;
  message: string;
}

export interface VoiceVerificationResult {
  passed: boolean;
  checkedCount: number;
  violations: VoiceViolation[];
}

const MINOR_TITLE_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "of",
  "to",
  "in",
  "on",
  "for",
  "by",
  "with",
  "at",
  "from",
  "vs"
]);

const SI_UNIT_TOKENS = new Set([
  "m",
  "cm",
  "mm",
  "km",
  "s",
  "ms",
  "us",
  "ns",
  "px",
  "em",
  "rem",
  "ch",
  "vh",
  "vw",
  "svh",
  "k",
  "hz",
  "khz",
  "fps",
  "deg",
  "rad",
  "db",
  "bar",
  "atm",
  "lc"
]);

function countWords(text: string): number {
  const cleaned = text.replace(/[\[\]·/|]/g, " ").trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function matchesCasingRule(text: string, rule: CasingRule): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;

  if (rule === "bracketed_lower") {
    const inner = trimmed.replace(/^\[|\]$/g, "").trim();
    return /^\[.*\]$/.test(trimmed) && inner === inner.toLowerCase();
  }

  if (rule === "uppercase") return trimmed === trimmed.toUpperCase();
  if (rule === "lowercase") return trimmed === trimmed.toLowerCase();

  const segments = trimmed.split(/[·/|]+/).map((s) => s.trim()).filter(Boolean);

  if (rule === "title_case") {
    for (const seg of segments) {
      const words = seg.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
      for (let i = 0; i < words.length; i++) {
        const w = words[i]!.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "");
        if (!w) continue;
        if (w === w.toUpperCase() && w.length <= 5) continue;
        if (/^[0-9]/.test(words[i]!)) continue;
        if (SI_UNIT_TOKENS.has(w.toLowerCase())) continue;
        if (i > 0 && MINOR_TITLE_WORDS.has(w.toLowerCase())) continue;
        if (w[0] !== w[0]!.toUpperCase()) return false;
      }
    }
    return true;
  }

  if (rule === "sentence_case") {
    const firstAlpha = trimmed.match(/[A-Za-z]/);
    if (!firstAlpha) return true;
    const ch = firstAlpha[0]!;
    if (ch !== ch.toUpperCase()) return false;
    const letters = trimmed.replace(/[^A-Za-z]/g, "");
    if (letters.length > 5 && letters === letters.toUpperCase()) return false;
    return true;
  }

  return true;
}

export function verifyCopySlots(
  samples: CopySlotSample[],
  voice: VoiceDimension
): VoiceVerificationResult {
  const violations: VoiceViolation[] = [];

  for (const sample of samples) {
    const text = sample.text;

    if (!voice.punctuation.allowEmDash && text.includes("\u2014")) {
      violations.push({
        code: "VOICE_EM_DASH_FORBIDDEN",
        slot: sample.slot,
        text,
        message: "Em dash (U+2014) is forbidden by active voice grammar."
      });
    }

    if (!voice.punctuation.allowExclamation && text.includes("!")) {
      violations.push({
        code: "VOICE_EXCLAMATION_FORBIDDEN",
        slot: sample.slot,
        text,
        message: "Exclamation mark is forbidden by active voice grammar."
      });
    }

    const words = countWords(text);
    if (sample.slot === "control" && words > voice.lexicalBounds.maxControlWords) {
      violations.push({
        code: "VOICE_MAX_WORDS",
        slot: sample.slot,
        text,
        message: `Control label has ${words} words; max is ${voice.lexicalBounds.maxControlWords}.`
      });
    }
    if (sample.slot === "heading" && words > voice.lexicalBounds.maxHeadingWords) {
      violations.push({
        code: "VOICE_MAX_WORDS",
        slot: sample.slot,
        text,
        message: `Heading has ${words} words; max is ${voice.lexicalBounds.maxHeadingWords}.`
      });
    }

    const expectedCasing = voice.casingBySlot[sample.slot];
    if (!matchesCasingRule(text, expectedCasing)) {
      violations.push({
        code: "VOICE_CASING_MISMATCH",
        slot: sample.slot,
        text,
        message: `Slot '${sample.slot}' violates casing rule '${expectedCasing}'.`
      });
    }

    const lower = text.toLowerCase();
    for (const pattern of voice.lexicalBounds.bannedFillerPatterns) {
      if (pattern.trim() && lower.includes(pattern.toLowerCase())) {
        violations.push({
          code: "VOICE_BANNED_FILLER",
          slot: sample.slot,
          text,
          message: `Matched banned filler pattern '${pattern}'.`
        });
      }
    }
  }

  return {
    passed: violations.length === 0,
    checkedCount: samples.length,
    violations
  };
}
