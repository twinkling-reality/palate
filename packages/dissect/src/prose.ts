import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import {
  parseRenderedObservation,
  type ProseBlock,
  type ProseDocPayload,
  type RenderedObservation
} from "@palate/ir";
import { redactText } from "./sanitize.js";

const BANNED_FILLER_WORDS = [
  "please",
  "sorry",
  "maybe",
  "delighted",
  "seamless",
  "seamlessly",
  "leverage",
  "unlock"
] as const;

export interface ProseExtractOptions {
  isGitDiff?: boolean;
  surface?: string;
  productType?: string;
  platform?: string;
}

export interface ProseDissectResult {
  medium: "prose_doc";
  payload: ProseDocPayload;
  observation: RenderedObservation;
  metrics: {
    wordCount: number;
    sentenceCount: number;
    avgSentenceWords: number;
    emDashCount: number;
    exclamationCount: number;
    middleDotCount: number;
    semicolonCount: number;
    bannedFillerHits: string[];
    headingCount: number;
    paragraphCount: number;
  };
}

function stripMarkdownInline(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractAddedDiffLines(diffText: string): string {
  const added: string[] = [];
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")) continue;
    if (line.startsWith("diff --git") || line.startsWith("index ")) continue;
    if (line.startsWith("+")) {
      added.push(line.slice(1));
    }
  }
  return added.join("\n");
}

function sanitizePreserveEmDash(text: string): string {
  // Redact paths/emails/tokens while preserving U+2014 inside measured prose blocks
  // so deterministic `no_em_dash` checks accurately measure the source document.
  const sentinel = "__PALATE_EMDASH_TOKEN__";
  const withSentinel = text.replace(/\u2014/g, sentinel);
  return redactText(withSentinel).replace(new RegExp(sentinel, "g"), "\u2014");
}

function splitSentencesWordCounts(texts: readonly string[]): number[] {
  const counts: number[] = [];
  for (const text of texts) {
    const parts = text
      .split(/[.!?]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      const words = part.split(/\s+/).filter(Boolean).length;
      if (words > 0) counts.push(words);
    }
  }
  return counts;
}

/**
 * Extracts a validated `prose_doc` ObservationPayload and RenderedObservation
 * from Markdown, READMEs, plain text, or unified `git diff` hunks.
 */
export function parseProseText(rawText: string, options: ProseExtractOptions = {}): ProseDissectResult {
  const sourceText = options.isGitDiff ? extractAddedDiffLines(rawText) : rawText;
  const lines = sourceText.split(/\r?\n/);

  const blocks: ProseBlock[] = [];
  let inCodeFence = false;
  let paragraphBuf: string[] = [];
  let blockIdx = 1;

  const flushParagraph = () => {
    if (paragraphBuf.length === 0) return;
    const merged = sanitizePreserveEmDash(stripMarkdownInline(paragraphBuf.join(" ")));
    if (merged.length > 0) {
      blocks.push({
        id: `blk:p${blockIdx++}`,
        kind: "paragraph",
        text: merged
      });
    }
    paragraphBuf = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed) || /^~~~/.test(trimmed)) {
      flushParagraph();
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    if (trimmed.length === 0) {
      flushParagraph();
      continue;
    }
    // Skip markdown table divider rows or thematic rules
    if (/^[-|:\s]+$/.test(trimmed)) continue;

    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch?.[1]) {
      flushParagraph();
      const text = sanitizePreserveEmDash(stripMarkdownInline(headingMatch[1]));
      if (text) {
        blocks.push({ id: `blk:h${blockIdx++}`, kind: "heading", text });
      }
      continue;
    }

    const listMatch = trimmed.match(/^[-*+]\s+(.+)$/) ?? trimmed.match(/^\d+\.\s+(.+)$/);
    if (listMatch?.[1]) {
      flushParagraph();
      const text = sanitizePreserveEmDash(stripMarkdownInline(listMatch[1]));
      if (text) {
        blocks.push({ id: `blk:p${blockIdx++}`, kind: "paragraph", text });
      }
      continue;
    }

    if (trimmed.startsWith(">")) {
      flushParagraph();
      const text = sanitizePreserveEmDash(stripMarkdownInline(trimmed.replace(/^>+\s*/, "")));
      if (text) {
        blocks.push({ id: `blk:c${blockIdx++}`, kind: "caption", text });
      }
      continue;
    }

    paragraphBuf.push(trimmed);
  }
  flushParagraph();

  const fullText = blocks.map((b) => b.text).join(" ");
  const sentenceLengths = splitSentencesWordCounts(blocks.map((b) => b.text));
  const wordCount = fullText.split(/\s+/).filter(Boolean).length;
  const avgSentenceWords =
    sentenceLengths.length > 0
      ? Math.round((sentenceLengths.reduce((s, n) => s + n, 0) / sentenceLengths.length) * 100) / 100
      : 0;

  const emDashCount = (fullText.match(/\u2014/g) ?? []).length;
  const exclamationCount = (fullText.match(/!/g) ?? []).length;
  const middleDotCount = (fullText.match(/\u00b7/g) ?? []).length;
  const semicolonCount = (fullText.match(/;/g) ?? []).length;

  const bannedFillerHits: string[] = [];
  for (const filler of BANNED_FILLER_WORDS) {
    if (new RegExp(`\\b${filler}\\b`, "i").test(fullText)) {
      bannedFillerHits.push(filler);
    }
  }

  const headingCount = blocks.filter((b) => b.kind === "heading").length;
  const paragraphCount = blocks.filter((b) => b.kind === "paragraph").length;

  const registerCues: string[] = [];
  if (bannedFillerHits.length > 0) registerCues.push("marketing_hype");
  else registerCues.push("plain_english");
  if (avgSentenceWords > 0 && avgSentenceWords <= 16) registerCues.push("concise_cadence");
  else if (avgSentenceWords > 22) registerCues.push("verbose_cadence");
  if (headingCount > 0) registerCues.push("heading_structured");
  if (emDashCount === 0 && exclamationCount === 0) registerCues.push("restrained_punctuation");

  const payload: ProseDocPayload = {
    medium: "prose_doc",
    blocks,
    sentenceLengths,
    punctuationCounts: {
      emDash: emDashCount,
      exclamation: exclamationCount,
      middleDot: middleDotCount,
      semicolon: semicolonCount
    },
    registerCues
  };

  const now = new Date().toISOString();
  const hash = createHash("sha256").update(fullText || "empty").digest("hex").slice(0, 12);
  const context = {
    productType: options.productType ?? "technical_docs",
    platform: options.platform ?? "docs_prose",
    surface: options.surface ?? "document",
    formFactor: "laptop",
    occasion: "file_dissect",
    medium: "prose_doc" as const
  };

  const observation = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:prose:${hash}`,
    capturedAt: now,
    context,
    medium: "prose_doc",
    payload
  });

  return {
    medium: "prose_doc",
    payload,
    observation,
    metrics: {
      wordCount,
      sentenceCount: sentenceLengths.length,
      avgSentenceWords,
      emDashCount,
      exclamationCount,
      middleDotCount,
      semicolonCount,
      bannedFillerHits,
      headingCount,
      paragraphCount
    }
  };
}

export function dissectProseFile(filePath: string, options: ProseExtractOptions = {}): ProseDissectResult {
  const ext = extname(filePath).toLowerCase();
  const isGitDiff = options.isGitDiff ?? (ext === ".diff" || ext === ".patch");
  const raw = readFileSync(filePath, "utf8");
  const safeName = basename(filePath)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_");
  return parseProseText(raw, {
    ...options,
    isGitDiff,
    surface: options.surface ?? safeName
  });
}
