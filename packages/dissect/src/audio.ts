import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { promisify } from "node:util";
import {
  parseRenderedObservation,
  type AudioMixPayload,
  type RenderedObservation
} from "@palate/ir";

const execFileAsync = promisify(execFile);

export type ExecFileLike = (
  file: string,
  args: readonly string[]
) => Promise<{ stdout: string; stderr: string }>;

export interface AudioExtractOptions {
  surface?: string;
  productType?: string;
  platform?: string;
  timeoutMs?: number;
  execFileFn?: ExecFileLike;
}

export interface AudioDissectResult {
  medium: "audio_mix";
  payload: AudioMixPayload;
  observation: RenderedObservation;
  usedFallback: boolean;
  fallbackReason?: string;
  probeInfo?: {
    channels?: number;
    sampleRateHz?: number;
    durationSec?: number;
  };
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Deterministically parses `ffmpeg` `ebur128=peak=true` and `silencedetect` stderr
 * output into a validated `audio_mix` ObservationPayload.
 */
export function parseFfmpegAudioMetrics(
  stderr: string,
  probeJson?: {
    streams?: Array<{ codec_type?: string; channels?: number; sample_rate?: string }>;
    format?: { duration?: string };
  }
): AudioMixPayload {
  // Integrated loudness: `I:         -16.1 LUFS`
  const iMatches = [...stderr.matchAll(/\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/gi)];
  const lufsRaw = iMatches.length > 0 ? Number(iMatches[iMatches.length - 1]![1]) : -16;

  // True peak: `Peak:       -1.4 dBFS` or `TPK: -1.4 dBFS`
  const peakMatches = [...stderr.matchAll(/\b(?:Peak|TPK):\s*(-?\d+(?:\.\d+)?)\s*dB(?:FS|TP)?/gi)];
  const truePeakRaw = peakMatches.length > 0 ? Number(peakMatches[peakMatches.length - 1]![1]) : -1.2;

  // Loudness range: `LRA:        14.2 LU` (proxy for dynamic speech/music separation when stems are mixed)
  const lraMatch = stderr.match(/\bLRA:\s*(\d+(?:\.\d+)?)\s*LU/i);
  const lraHighMatch = stderr.match(/\bLRA high:\s*(-?\d+(?:\.\d+)?)\s*LUFS/i);
  const lraLowMatch = stderr.match(/\bLRA low:\s*(-?\d+(?:\.\d+)?)\s*LUFS/i);

  let speechToMusicDb = 12;
  if (lraMatch?.[1]) {
    speechToMusicDb = Number(lraMatch[1]);
  } else if (lraHighMatch?.[1] && lraLowMatch?.[1]) {
    speechToMusicDb = Math.abs(Number(lraHighMatch[1]) - Number(lraLowMatch[1]));
  }

  // Silence gaps: `silence_duration: 0.340`
  const silenceDurationsMs: number[] = [];
  for (const m of stderr.matchAll(/silence_duration:\s*(\d+(?:\.\d+)?)/gi)) {
    const secs = Number(m[1]);
    if (Number.isFinite(secs) && secs >= 0) {
      silenceDurationsMs.push(Math.round(secs * 1000));
    }
  }
  const silenceGapMs = silenceDurationsMs.length > 0 ? Math.max(...silenceDurationsMs) : 0;

  const lufs = r2(clamp(Number.isFinite(lufsRaw) ? lufsRaw : -16, -70, 0));
  const truePeakDb = r2(clamp(Number.isFinite(truePeakRaw) ? truePeakRaw : -1.2, -60, 6));
  const sep = r2(Math.max(0, Number.isFinite(speechToMusicDb) ? speechToMusicDb : 12));

  const stemBalance: Record<string, number> = {
    master: lufs,
    music_est: r2(-sep)
  };
  const audioStreams = (probeJson?.streams ?? []).filter((s) => s.codec_type === "audio");
  if (audioStreams.length > 1) {
    stemBalance.streams = audioStreams.length;
  }

  return {
    medium: "audio_mix",
    lufs,
    truePeakDb,
    speechToMusicDb: sep,
    silenceGapMs,
    stemBalance
  };
}

/**
 * Extracts real audio loudness (`ebur128`), true peak, silence gaps (`silencedetect`),
 * and speech/music dynamic separation via direct `execFile("ffmpeg", ...)` and
 * `execFile("ffprobe", ...)` calls (zero shell strings). Degrades cleanly to a structured
 * fallback payload if `ffmpeg` is unavailable on the host machine.
 */
export async function dissectAudioFile(
  filePath: string,
  options: AudioExtractOptions = {}
): Promise<AudioDissectResult> {
  const timeout = options.timeoutMs ?? 20_000;
  const runExec: ExecFileLike =
    options.execFileFn ??
    (async (file, args) => {
      const out = await execFileAsync(file, [...args], {
        timeout,
        maxBuffer: 4 * 1024 * 1024
      });
      return { stdout: String(out.stdout ?? ""), stderr: String(out.stderr ?? "") };
    });

  const safeName = basename(filePath)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_");
  const now = new Date().toISOString();

  let probeJson:
    | {
        streams?: Array<{ codec_type?: string; channels?: number; sample_rate?: string }>;
        format?: { duration?: string };
      }
    | undefined;
  let probeInfo: AudioDissectResult["probeInfo"];

  try {
    const probeOut = await runExec("ffprobe", [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath
    ]);
    if (probeOut.stdout.trim()) {
      probeJson = JSON.parse(probeOut.stdout);
      const firstAudio = probeJson?.streams?.find((s) => s.codec_type === "audio");
      probeInfo = {
        channels: firstAudio?.channels,
        sampleRateHz: firstAudio?.sample_rate ? Number(firstAudio.sample_rate) : undefined,
        durationSec: probeJson?.format?.duration ? Number(probeJson.format.duration) : undefined
      };
    }
  } catch {
    // ffprobe is optional; proceed to ffmpeg or fallback
  }

  let payload: AudioMixPayload;
  let usedFallback = false;
  let fallbackReason: string | undefined;

  try {
    const ffOut = await runExec("ffmpeg", [
      "-hide_banner",
      "-nostats",
      "-i",
      filePath,
      "-af",
      "ebur128=peak=true,silencedetect=noise=-45dB:d=0.25",
      "-f",
      "null",
      "-"
    ]);
    payload = parseFfmpegAudioMetrics(ffOut.stderr, probeJson);
  } catch (err) {
    usedFallback = true;
    fallbackReason = `ffmpeg unavailable (${err instanceof Error ? err.message : String(err)}); returned structured fallback.`;
    payload = {
      medium: "audio_mix",
      lufs: -16,
      truePeakDb: -1.0,
      speechToMusicDb: 12,
      silenceGapMs: 0,
      stemBalance: { master: -16 }
    };
  }

  const hash = createHash("sha256")
    .update(`${safeName}|${JSON.stringify(payload)}`)
    .digest("hex")
    .slice(0, 12);

  const observation = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:audio:${hash}`,
    capturedAt: now,
    context: {
      productType: options.productType ?? "narration_mix",
      platform: options.platform ?? "audio_daw",
      surface: options.surface ?? safeName,
      formFactor: "monitor",
      occasion: "file_dissect",
      medium: "audio_mix"
    },
    medium: "audio_mix",
    payload
  });

  return {
    medium: "audio_mix",
    payload,
    observation,
    usedFallback,
    fallbackReason,
    probeInfo
  };
}
