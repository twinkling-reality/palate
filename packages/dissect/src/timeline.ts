import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import {
  parseRenderedObservation,
  type RenderedObservation,
  type TimelineCutPayload,
  type TimelineShot
} from "@palate/ir";
import { redactText } from "./sanitize.js";

export interface TimelineExtractOptions {
  fps?: number;
  surface?: string;
  productType?: string;
  platform?: string;
}

export interface TimelineDissectResult {
  medium: "timeline_cut";
  format: "fcpxml" | "edl";
  payload: TimelineCutPayload;
  observation: RenderedObservation;
  metrics: {
    shotCount: number;
    totalDurationMs: number;
    maxHeldFrameMs: number;
    pacingVariance: number;
    jCutCount: number;
    fps: number;
  };
}

function r1(n: number): number {
  return Math.round(n * 10) / 10;
}

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function parseRationalSecondsToMs(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.trim().replace(/s$/i, "");
  if (cleaned.includes("/")) {
    const [numStr, denStr] = cleaned.split("/");
    const num = Number(numStr);
    const den = Number(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return (num / den) * 1000;
    }
    return 0;
  }
  const secs = Number(cleaned);
  return Number.isFinite(secs) ? secs * 1000 : 0;
}

function parseXmlAttrs(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of attrStr.matchAll(/([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g)) {
    attrs[m[1]!] = m[2]!;
  }
  return attrs;
}

function computeAspectRatio(width: number, height: number): string | undefined {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return undefined;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(width), Math.round(height));
  return `${Math.round(width / d)}:${Math.round(height / d)}`;
}

function computePacingVariance(shots: readonly TimelineShot[]): number {
  if (shots.length < 2) return 0;
  const durations = shots.map((s) => s.durationMs);
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
  if (mean <= 0) return 0;
  const variance = durations.reduce((acc, d) => acc + (d - mean) ** 2, 0) / durations.length;
  const stdDev = Math.sqrt(variance);
  return r3(stdDev / mean);
}

/**
 * Parses Final Cut Pro XML (`.fcpxml`) into a validated `timeline_cut` ObservationPayload.
 */
export function parseFcpxml(xml: string, options: TimelineExtractOptions = {}): TimelineCutPayload {
  let fps = options.fps ?? 24;
  let aspectRatio: string | undefined;

  const formatMatch = xml.match(/<format\b([^>]*)\/?>/i);
  if (formatMatch?.[1]) {
    const attrs = parseXmlAttrs(formatMatch[1]);
    if (attrs.frameDuration) {
      const frameMs = parseRationalSecondsToMs(attrs.frameDuration);
      if (frameMs > 0) {
        fps = Math.round((1000 / frameMs) * 1000) / 1000;
      }
    }
    const w = Number(attrs.width);
    const h = Number(attrs.height);
    aspectRatio = computeAspectRatio(w, h);
  }

  const spineMatch = xml.match(/<spine\b[^>]*>([\s\S]*?)<\/spine>/i);
  const spineBody = spineMatch?.[1] ?? xml;

  const shots: TimelineShot[] = [];
  let pendingTransitionKind: string | null = null;

  // Match top-level spine items: <asset-clip ...>...</asset-clip>, self-closing <asset-clip .../>, <clip>, <video>, <gap>, <transition>
  const tokenRe =
    /<(asset-clip|clip|video|gap|transition)\b([^>]*)(?:\/>|>([\s\S]*?)<\/\1>)/gi;

  for (const m of spineBody.matchAll(tokenRe)) {
    const tag = m[1]!.toLowerCase();
    const attrs = parseXmlAttrs(m[2] ?? "");
    const inner = m[3] ?? "";

    // Ignore secondary connected lanes if matched directly
    if (attrs.lane && Number(attrs.lane) !== 0) continue;

    if (tag === "transition") {
      const nameLower = (attrs.name ?? "").toLowerCase();
      pendingTransitionKind = nameLower.includes("fade") ? "fade" : "dissolve";
      continue;
    }

    if (tag === "gap") {
      const gapMs = Math.max(0, r1(parseRationalSecondsToMs(attrs.duration)));
      if (shots.length > 0 && gapMs > 0) {
        const prev = shots[shots.length - 1]!;
        prev.heldFrameMs = r1(Math.max(prev.heldFrameMs, gapMs));
      }
      continue;
    }

    const durationMs = Math.max(1, r1(parseRationalSecondsToMs(attrs.duration)));
    let heldFrameMs = attrs.heldFrameMs ? Math.max(0, r1(Number(attrs.heldFrameMs))) : 0;

    // Detect freeze-frame timeMap (`speed="0"`) inside clip
    if (/speed\s*=\s*"0(\.0+)?"/i.test(inner)) {
      heldFrameMs = Math.max(heldFrameMs, durationMs);
    }

    // Detect connected audio clip lane offset for J-cut / L-cut timing
    let jCutOffsetMs = 0;
    const clipOffsetMs = parseRationalSecondsToMs(attrs.offset);
    const audioMatch = inner.match(/<(?:asset-clip|audio|clip)\b([^>]*\blane\s*=\s*"-[0-9]+"[^>]*)\/?>/i);
    if (audioMatch?.[1]) {
      const audioAttrs = parseXmlAttrs(audioMatch[1]);
      if (audioAttrs.offset) {
        const audioOffsetMs = parseRationalSecondsToMs(audioAttrs.offset);
        jCutOffsetMs = r1(audioOffsetMs < 0 ? audioOffsetMs : audioOffsetMs - clipOffsetMs);
      }
    }

    let transitionKind = pendingTransitionKind ?? "hard_cut";
    pendingTransitionKind = null;
    if (transitionKind === "hard_cut") {
      if (jCutOffsetMs < -20) transitionKind = "j_cut";
      else if (jCutOffsetMs > 20) transitionKind = "l_cut";
    }

    const idx = shots.length + 1;
    shots.push({
      id: `shot:${idx}`,
      label: redactText(attrs.name ?? `Shot ${idx}`),
      durationMs,
      heldFrameMs,
      transitionKind,
      jCutOffsetMs
    });
  }

  if (shots.length === 0) {
    shots.push({
      id: "shot:1",
      label: "Empty timeline",
      durationMs: 1000,
      heldFrameMs: 0,
      transitionKind: "hard_cut",
      jCutOffsetMs: 0
    });
  }

  return {
    medium: "timeline_cut",
    shots,
    pacingVariance: computePacingVariance(shots),
    fps,
    aspectRatio
  };
}

function parseTimecodeToMs(tc: string, fps: number): number {
  const parts = tc.split(/[:;]/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return 0;
  const [hh, mm, ss, ff] = parts as [number, number, number, number];
  const totalSeconds = hh * 3600 + mm * 60 + ss + ff / fps;
  return r1(totalSeconds * 1000);
}

interface EdlEvent {
  eventNum: string;
  reel: string;
  track: string;
  editKind: string;
  recInMs: number;
  recOutMs: number;
  label?: string;
}

/**
 * Parses CMX 3600 EDL (`.edl`) files into a validated `timeline_cut` ObservationPayload.
 */
export function parseCmxEdl(edlText: string, options: TimelineExtractOptions = {}): TimelineCutPayload {
  const fps = options.fps ?? (/DROP FRAME/i.test(edlText) && !/NON-DROP/i.test(edlText) ? 29.97 : 24);
  const events: EdlEvent[] = [];

  const eventRe =
    /^(\d{3,4})\s+(\S+)\s+(V|A|A\d+|AA|B)\s+(C|D|W\d*)\s+(?:\d+\s+)?(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})\s+(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})\s+(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})\s+(\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2})/i;

  for (const rawLine of edlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const m = line.match(eventRe);
    if (m) {
      events.push({
        eventNum: m[1]!,
        reel: m[2]!.toUpperCase(),
        track: m[3]!.toUpperCase(),
        editKind: m[4]!.toUpperCase(),
        recInMs: parseTimecodeToMs(m[7]!, fps),
        recOutMs: parseTimecodeToMs(m[8]!, fps)
      });
      continue;
    }

    const clipNameMatch = line.match(/^\*\s*FROM\s+CLIP\s+NAME\s*:\s*(.+)$/i);
    if (clipNameMatch?.[1] && events.length > 0) {
      events[events.length - 1]!.label = redactText(clipNameMatch[1].trim());
    }
  }

  const audioEvents = events.filter((e) => e.track.startsWith("A"));
  const videoEvents = events.filter((e) => e.track === "V" || e.track === "B");

  const shots: TimelineShot[] = [];
  for (const ev of videoEvents) {
    const durationMs = Math.max(1, r1(ev.recOutMs - ev.recInMs));
    // Black slug / hold events (`BL` / `BLK`) attach heldFrameMs to the preceding shot
    if ((ev.reel === "BL" || ev.reel === "BLK") && shots.length > 0) {
      const prev = shots[shots.length - 1]!;
      prev.heldFrameMs = r1(Math.max(prev.heldFrameMs, durationMs));
      continue;
    }

    // Match nearby audio event around this video cut's record-in to derive J-cut / L-cut offset
    let jCutOffsetMs = 0;
    let bestAbsDelta = 1500;
    for (const aud of audioEvents) {
      const delta = r1(aud.recInMs - ev.recInMs);
      if (Math.abs(delta) > 10 && Math.abs(delta) < bestAbsDelta) {
        bestAbsDelta = Math.abs(delta);
        jCutOffsetMs = delta;
      }
    }

    let transitionKind = "hard_cut";
    if (ev.editKind === "D") transitionKind = "dissolve";
    else if (ev.editKind.startsWith("W")) transitionKind = "wipe";
    else if (jCutOffsetMs < -20) transitionKind = "j_cut";
    else if (jCutOffsetMs > 20) transitionKind = "l_cut";

    shots.push({
      id: `shot:${ev.eventNum}`,
      label: ev.label ?? `${ev.reel} event ${ev.eventNum}`,
      durationMs,
      heldFrameMs: 0,
      transitionKind,
      jCutOffsetMs
    });
  }

  if (shots.length === 0) {
    shots.push({
      id: "shot:001",
      label: "Empty EDL",
      durationMs: 1000,
      heldFrameMs: 0,
      transitionKind: "hard_cut",
      jCutOffsetMs: 0
    });
  }

  return {
    medium: "timeline_cut",
    shots,
    pacingVariance: computePacingVariance(shots),
    fps
  };
}

export function dissectTimelineFile(
  filePath: string,
  options: TimelineExtractOptions = {}
): TimelineDissectResult {
  const ext = extname(filePath).toLowerCase();
  const raw = readFileSync(filePath, "utf8");
  const format: "fcpxml" | "edl" = ext === ".edl" ? "edl" : "fcpxml";
  const payload = format === "edl" ? parseCmxEdl(raw, options) : parseFcpxml(raw, options);

  const safeName = basename(filePath)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_");
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 12);
  const now = new Date().toISOString();

  const observation = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:timeline:${hash}`,
    capturedAt: now,
    context: {
      productType: options.productType ?? "product_demo_film",
      platform: options.platform ?? "video_timeline",
      surface: options.surface ?? safeName,
      formFactor: "monitor",
      occasion: "file_dissect",
      medium: "timeline_cut"
    },
    medium: "timeline_cut",
    payload
  });

  const totalDurationMs = r1(payload.shots.reduce((sum, s) => sum + s.durationMs, 0));
  const maxHeldFrameMs = r1(Math.max(0, ...payload.shots.map((s) => s.heldFrameMs)));
  const jCutCount = payload.shots.filter((s) => s.jCutOffsetMs < 0).length;

  return {
    medium: "timeline_cut",
    format,
    payload,
    observation,
    metrics: {
      shotCount: payload.shots.length,
      totalDurationMs,
      maxHeldFrameMs,
      pacingVariance: payload.pacingVariance,
      jCutCount,
      fps: payload.fps ?? 24
    }
  };
}
