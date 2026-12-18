import type { VoiceDimension } from "@palate/ir";
import { matchesCasingRule, type CopySlotSample } from "@palate/solver";

export function computeVoiceStats(
  samples: readonly CopySlotSample[]
): NonNullable<VoiceDimension["measuredStats"]> {
  if (samples.length === 0) {
    return {
      sampleCount: 0,
      wordCount: 0,
      avgLabelWords: 0,
      uppercaseRatio: 0,
      titleCaseRatio: 0,
      sentenceCaseRatio: 0,
      lowercaseRatio: 0,
      exclamationCount: 0,
      emDashCount: 0
    };
  }

  let totalWords = 0;
  let upperCount = 0;
  let titleCount = 0;
  let sentenceCount = 0;
  let lowerCount = 0;
  let exclamationCount = 0;
  let emDashCount = 0;

  for (const s of samples) {
    const words = s.text.trim().split(/\s+/).filter(Boolean).length;
    totalWords += words;
    if (matchesCasingRule(s.text, "uppercase")) upperCount++;
    if (matchesCasingRule(s.text, "title_case")) titleCount++;
    if (matchesCasingRule(s.text, "sentence_case")) sentenceCount++;
    if (matchesCasingRule(s.text, "lowercase")) lowerCount++;
    if (s.text.includes("!")) exclamationCount++;
    if (s.text.includes("\u2014")) emDashCount++;
  }

  const n = samples.length;
  return {
    sampleCount: n,
    wordCount: totalWords,
    avgLabelWords: Number((totalWords / n).toFixed(2)),
    uppercaseRatio: Number((upperCount / n).toFixed(3)),
    titleCaseRatio: Number((titleCount / n).toFixed(3)),
    sentenceCaseRatio: Number((sentenceCount / n).toFixed(3)),
    lowercaseRatio: Number((lowerCount / n).toFixed(3)),
    exclamationCount,
    emDashCount
  };
}
