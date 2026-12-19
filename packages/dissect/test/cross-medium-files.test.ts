import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateRenderCheck } from "@palate/solver";
import {
  detectMediumFromFilePath,
  dissectAudioFile,
  dissectLocalFile,
  dissectProseFile,
  dissectTimelineFile,
  parseCmxEdl,
  parseFcpxml,
  parseFfmpegAudioMetrics,
  parseProseText
} from "../src/index.js";

const tempDirs: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "palate-xmed-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const SAMPLE_FCPXML = `<?xml version="1.0" encoding="UTF-8"?>
<fcpxml version="1.10">
  <resources>
    <format id="r1" name="FFVideoFormat1080p24" frameDuration="1/24s" width="1920" height="1080"/>
    <asset id="r2" name="Intro.mov" duration="240/24s"/>
    <asset id="r3" name="Demo.mov" duration="240/24s"/>
  </resources>
  <library>
    <event name="Cut">
      <project name="Product Film">
        <sequence format="r1" duration="156/24s">
          <spine>
            <asset-clip ref="r2" offset="0/24s" name="Opening shot" duration="60/24s" heldFrameMs="320">
              <asset-clip ref="r2" lane="-1" offset="-4/24s" name="VO intro" duration="60/24s"/>
            </asset-clip>
            <gap name="Beat hold" offset="60/24s" duration="12/24s"/>
            <asset-clip ref="r3" offset="72/24s" name="Interactive zoom" duration="48/24s"/>
            <transition name="Cross Dissolve" offset="120/24s" duration="12/24s"/>
            <asset-clip ref="r3" offset="120/24s" name="Closing lockup" duration="36/24s"/>
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>`;

const SAMPLE_EDL = `TITLE: PRODUCT TEASER
FCM: NON-DROP FRAME

001  A001     V     C        00:00:00:00 00:00:02:12 01:00:00:00 01:00:02:12
* FROM CLIP NAME: Cold Open Shot
002  A001     A     C        00:00:00:00 00:00:02:18 01:00:02:06 01:00:05:00
* FROM CLIP NAME: Dialogue Lead
003  A002     V     C        00:00:05:00 00:00:07:00 01:00:02:12 01:00:04:12
* FROM CLIP NAME: Canvas Interaction
004  BL       V     C        00:00:00:00 00:00:00:12 01:00:04:12 01:00:05:00
005  A003     V     D    012 00:00:10:00 00:00:12:00 01:00:05:00 01:00:07:00
* FROM CLIP NAME: Outro Lockup
`;

const CAPTURED_FFMPEG_STDERR = `
[Parsed_silencedetect_1 @ 0x600001] silence_start: 1.200
[Parsed_silencedetect_1 @ 0x600001] silence_end: 1.540 | silence_duration: 0.340
[Parsed_ebur128_0 @ 0x600002] Summary:

  Integrated loudness:
    I:         -16.1 LUFS
    Threshold: -26.4 LUFS

  Loudness range:
    LRA:        14.2 LU
    Threshold: -36.4 LUFS
    LRA low:   -26.2 LUFS
    LRA high:  -12.0 LUFS

  True peak:
    Peak:       -1.4 dBFS
`;

describe("Track D: Real local cross-medium file extractors (prose_doc, timeline_cut, audio_mix)", () => {
  it("extracts prose_doc observations from Markdown READMEs and git diff hunks without leaking paths", () => {
    const dir = makeDir();
    const mdPath = join(dir, "README.md");
    writeFileSync(
      mdPath,
      [
        "# Release Notes",
        "",
        "We are delighted to seamlessly unlock a new release \u2014 please leverage this workflow across all projects today.",
        "",
        "```ts",
        "const ignoredCode = 'please seamless \u2014 ignored inside fence';",
        "```",
        "",
        "## Verification",
        "Checks run offline in headless Chrome. Active rules stay deterministic."
      ].join("\n"),
      "utf8"
    );

    const proseRes = dissectProseFile(mdPath);
    expect(proseRes.payload.medium).toBe("prose_doc");
    expect(proseRes.metrics.headingCount).toBe(2);
    expect(proseRes.metrics.emDashCount).toBe(1);
    expect(proseRes.metrics.bannedFillerHits).toEqual(
      expect.arrayContaining(["delighted", "seamlessly", "unlock", "please", "leverage"])
    );
    expect(JSON.stringify(proseRes.observation)).not.toContain(dir);

    // Works directly with proseDocAdapter checks
    expect(evaluateRenderCheck({ kind: "no_em_dash", params: {} }, proseRes.observation).pass).toBe(false);
    expect(evaluateRenderCheck({ kind: "no_banned_filler", params: {} }, proseRes.observation).pass).toBe(false);

    // Git diff extraction parses only added prose hunks
    const diffText = [
      "diff --git a/README.md b/README.md",
      "--- a/README.md",
      "+++ b/README.md",
      "@@ -1,2 +1,3 @@",
      "-We are delighted to seamlessly ship this \u2014 please enjoy.",
      "+Checks run locally offline.",
      "+Active predicates verify every build."
    ].join("\n");
    const diffParsed = parseProseText(diffText, { isGitDiff: true });
    expect(diffParsed.payload.punctuationCounts.emDash).toBe(0);
    expect(diffParsed.metrics.bannedFillerHits).toHaveLength(0);
    expect(diffParsed.payload.blocks.length).toBeGreaterThanOrEqual(1);
  });

  it("extracts timeline_cut observations from FCPXML (.fcpxml) and CMX 3600 EDL (.edl) files", () => {
    const dir = makeDir();
    const fcpxmlPath = join(dir, "cut.fcpxml");
    const edlPath = join(dir, "teaser.edl");
    writeFileSync(fcpxmlPath, SAMPLE_FCPXML, "utf8");
    writeFileSync(edlPath, SAMPLE_EDL, "utf8");

    const fcp = dissectTimelineFile(fcpxmlPath);
    expect(fcp.payload.medium).toBe("timeline_cut");
    expect(fcp.payload.fps).toBe(24);
    expect(fcp.payload.aspectRatio).toBe("16:9");
    expect(fcp.payload.shots.length).toBe(3);
    expect(fcp.payload.shots[0]!.durationMs).toBeCloseTo(2500, -1);
    expect(fcp.payload.shots[0]!.jCutOffsetMs).toBeLessThan(0);
    expect(fcp.payload.shots[0]!.transitionKind).toBe("j_cut");
    expect(fcp.payload.shots[2]!.transitionKind).toBe("dissolve");
    expect(fcp.payload.pacingVariance).toBeGreaterThanOrEqual(0);
    expect(
      evaluateRenderCheck({ kind: "max_held_frame_ms", params: { maxMs: 900 } }, fcp.observation).pass
    ).toBe(true);

    const edl = dissectTimelineFile(edlPath);
    expect(edl.payload.medium).toBe("timeline_cut");
    expect(edl.payload.shots.length).toBe(3);
    expect(edl.payload.shots[0]!.label).toContain("Cold Open Shot");
    expect(edl.payload.shots[0]!.durationMs).toBeCloseTo(2500, -1);
    expect(edl.payload.shots[1]!.jCutOffsetMs).toBeLessThan(0);
    expect(edl.payload.shots[2]!.transitionKind).toBe("dissolve");
    expect(edl.payload.shots[1]!.heldFrameMs).toBeGreaterThan(0); // from BL slug event 004

    // Direct parsers agree cleanly
    expect(parseFcpxml(SAMPLE_FCPXML).shots.length).toBe(3);
    expect(parseCmxEdl(SAMPLE_EDL).shots.length).toBe(3);
  });

  it("extracts audio_mix observations from captured ffmpeg stderr via execFile and falls back cleanly when ffmpeg is unavailable", async () => {
    const parsed = parseFfmpegAudioMetrics(CAPTURED_FFMPEG_STDERR);
    expect(parsed.lufs).toBeCloseTo(-16.1, 1);
    expect(parsed.truePeakDb).toBeCloseTo(-1.4, 1);
    expect(parsed.silenceGapMs).toBeCloseTo(340, 0);
    expect(parsed.speechToMusicDb).toBeGreaterThanOrEqual(12);

    const dir = makeDir();
    const wavPath = join(dir, "mix.wav");
    writeFileSync(wavPath, "RIFF-synthetic-stub", "utf8");

    const invokedBinaries: Array<{ file: string; args: readonly string[] }> = [];
    const resMocked = await dissectAudioFile(wavPath, {
      execFileFn: async (file, args) => {
        invokedBinaries.push({ file, args });
        if (file === "ffprobe") {
          return {
            stdout: JSON.stringify({
              streams: [{ codec_type: "audio", channels: 2, sample_rate: "48000" }],
              format: { duration: "30.0" }
            }),
            stderr: ""
          };
        }
        return { stdout: "", stderr: CAPTURED_FFMPEG_STDERR };
      }
    });

    expect(resMocked.usedFallback).toBe(false);
    expect(invokedBinaries.some((b) => b.file === "ffmpeg")).toBe(true);
    expect(resMocked.payload.lufs).toBeCloseTo(-16.1, 1);
    expect(resMocked.payload.truePeakDb).toBeCloseTo(-1.4, 1);
    expect(
      evaluateRenderCheck(
        { kind: "integrated_loudness_lufs", params: { targetLufs: -16, toleranceDb: 1.5 } },
        resMocked.observation
      ).pass
    ).toBe(true);
    expect(
      evaluateRenderCheck({ kind: "true_peak_ceiling_db", params: { maxDb: -1.0 } }, resMocked.observation).pass
    ).toBe(true);

    // Fallback when ffmpeg binary is unavailable (ENOENT)
    const resFallback = await dissectAudioFile(wavPath, {
      execFileFn: async () => {
        const err = new Error("spawn ffmpeg ENOENT") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      }
    });
    expect(resFallback.usedFallback).toBe(true);
    expect(resFallback.fallbackReason).toContain("ffmpeg");
    expect(resFallback.payload.medium).toBe("audio_mix");

    // Unified extension auto-detection
    expect(detectMediumFromFilePath("README.md")).toBe("prose_doc");
    expect(detectMediumFromFilePath("patch.diff")).toBe("prose_doc");
    expect(detectMediumFromFilePath("edit.fcpxml")).toBe("timeline_cut");
    expect(detectMediumFromFilePath("cut.edl")).toBe("timeline_cut");
    expect(detectMediumFromFilePath("master.wav")).toBe("audio_mix");

    const autoRes = await dissectLocalFile(join(dir, "mix.wav"), {
      execFileFn: async () => ({ stdout: "", stderr: CAPTURED_FFMPEG_STDERR })
    });
    expect(autoRes.medium).toBe("audio_mix");
  });
});
