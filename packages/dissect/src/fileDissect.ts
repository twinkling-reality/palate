import { extname } from "node:path";
import type { MediumKind } from "@palate/ir";
import { dissectAudioFile, type AudioDissectResult, type AudioExtractOptions } from "./audio.js";
import { dissectProseFile, type ProseDissectResult, type ProseExtractOptions } from "./prose.js";
import {
  dissectTimelineFile,
  type TimelineDissectResult,
  type TimelineExtractOptions
} from "./timeline.js";

const PROSE_EXTS = new Set([".md", ".mdx", ".txt", ".diff", ".patch", ".rst"]);
const TIMELINE_EXTS = new Set([".fcpxml", ".edl"]);
const AUDIO_EXTS = new Set([".wav", ".mp3", ".m4a", ".flac", ".aac", ".ogg", ".aiff", ".opus"]);

export type LocalFileDissectResult = ProseDissectResult | TimelineDissectResult | AudioDissectResult;

export interface DissectLocalFileOptions
  extends ProseExtractOptions,
    TimelineExtractOptions,
    AudioExtractOptions {
  medium?: Extract<MediumKind, "prose_doc" | "timeline_cut" | "audio_mix">;
}

export function detectMediumFromFilePath(
  filePath: string
): Extract<MediumKind, "prose_doc" | "timeline_cut" | "audio_mix"> | null {
  const ext = extname(filePath).toLowerCase();
  if (PROSE_EXTS.has(ext)) return "prose_doc";
  if (TIMELINE_EXTS.has(ext)) return "timeline_cut";
  if (AUDIO_EXTS.has(ext)) return "audio_mix";
  return null;
}

/**
 * Dissects a local prose, timeline, or audio file into a validated cross-medium
 * `RenderedObservation`, auto-detecting the medium from the file extension.
 */
export async function dissectLocalFile(
  filePath: string,
  options: DissectLocalFileOptions = {}
): Promise<LocalFileDissectResult> {
  const medium = options.medium ?? detectMediumFromFilePath(filePath);
  if (!medium) {
    throw new Error(
      `Unsupported file extension '${extname(filePath)}'. Supported: .md, .txt, .diff, .patch, .fcpxml, .edl, .wav, .mp3, .m4a, .flac.`
    );
  }
  if (medium === "prose_doc") {
    return dissectProseFile(filePath, options);
  }
  if (medium === "timeline_cut") {
    return dissectTimelineFile(filePath, options);
  }
  return dissectAudioFile(filePath, options);
}
