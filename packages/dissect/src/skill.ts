import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type {
  ClaimNode,
  CodeCheckId,
  License,
  OntologyLayerId,
  RuleNode,
  SkillArtifact,
  TypedCheckSpec
} from "@palate/ir";
import { redactText } from "./sanitize.js";

export interface DissectSkillOptions {
  id: string;
  name: string;
  spdx?: string;
  independenceGroup?: string;
}

export interface DissectedSkill {
  sourceId: string;
  name: string;
  license: License;
  redistributionAllowed: boolean;
  rules: RuleNode[];
  artifact: SkillArtifact;
}

const PERMISSIVE_SPDX = new Set(["MIT", "Apache-2.0", "BSD-3-Clause", "ISC", "CC0-1.0", "CC-BY-4.0"]);

export function classifyLicense(spdxRaw?: string): License {
  const spdx = (spdxRaw ?? "NONE").trim();
  if (PERMISSIVE_SPDX.has(spdx)) return { spdx, redistribution: "permissive" };
  if (/owner/i.test(spdx)) return { spdx, redistribution: "owner" };
  if (/proprietary|commercial|custom|nc|nd|restricted/i.test(spdx)) {
    return { spdx, redistribution: "restricted" };
  }
  return { spdx: spdx || "NONE", redistribution: "unlicensed" };
}

interface MatchedRule {
  dimension: RuleNode["dimension"];
  ontologyNodeId: string;
  layer: OntologyLayerId;
  ruleKind: string;
  check: TypedCheckSpec;
  polarity: RuleNode["polarity"];
  claimPolarity: ClaimNode["polarity"];
  codeCheckId?: CodeCheckId;
}

function matchSkillRuleLine(line: string): MatchedRule | null {
  const lower = line.toLowerCase();
  if (/em[- ]dash|u\+2014/.test(lower)) {
    return { dimension: "voice", ontologyNodeId: "words.voice", layer: "dimensions", ruleKind: "voice", check: { kind: "no_em_dash" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_em_dash" };
  }
  if (/exclamation/.test(lower)) {
    return { dimension: "voice", ontologyNodeId: "words.voice", layer: "dimensions", ruleKind: "voice", check: { kind: "no_exclamation" }, polarity: "forbid", claimPolarity: "dont" };
  }
  if (/(no|never|avoid).*shadow|drop shadow/.test(lower)) {
    return { dimension: "visual", ontologyNodeId: "look.depth", layer: "dimensions", ruleKind: "pattern", check: { kind: "code_pattern_ban", checkId: "no_shadows" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_shadows" };
  }
  if (/(no|never|avoid).*(backdrop[- ]?blur|frosted glass|glassmorphism)/.test(lower)) {
    return { dimension: "visual", ontologyNodeId: "look.depth", layer: "dimensions", ruleKind: "pattern", check: { kind: "code_pattern_ban", checkId: "no_backdrop_blur" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_backdrop_blur" };
  }
  if (/(no|never|avoid).*gradient/.test(lower)) {
    return { dimension: "visual", ontologyNodeId: "look.colour", layer: "dimensions", ruleKind: "pattern", check: { kind: "code_pattern_ban", checkId: "no_gradients" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_gradients" };
  }
  if (/(no|never|avoid).*(middle dot|middot)/.test(lower)) {
    return { dimension: "voice", ontologyNodeId: "words.voice", layer: "dimensions", ruleKind: "voice", check: { kind: "code_pattern_ban", checkId: "no_middle_dots" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_middle_dots" };
  }
  if (/(no|never|avoid).*(all[- ]caps|uppercase)/.test(lower)) {
    return { dimension: "voice", ontologyNodeId: "words.voice", layer: "dimensions", ruleKind: "voice", check: { kind: "code_pattern_ban", checkId: "no_all_caps" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_all_caps" };
  }
  if (/(no|never|avoid).*side stripe|colored.*bar/.test(lower)) {
    return { dimension: "visual", ontologyNodeId: "look.strokes", layer: "dimensions", ruleKind: "pattern", check: { kind: "code_pattern_ban", checkId: "no_side_stripes" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_side_stripes" };
  }
  if (/(no|never|avoid).*spring/.test(lower)) {
    return { dimension: "motion", ontologyNodeId: "motion.easing", layer: "dimensions", ruleKind: "pattern", check: { kind: "code_pattern_ban", checkId: "no_springs" }, polarity: "forbid", claimPolarity: "dont", codeCheckId: "no_springs" };
  }
  if (/reduced[- ]motion|prefers-reduced-motion/.test(lower)) {
    return { dimension: "motion", ontologyNodeId: "quality.accessibility.reduced_motion", layer: "quality", ruleKind: "consistency", check: { kind: "reduced_motion_honored" }, polarity: "require", claimPolarity: "do", codeCheckId: "honor_reduced_motion" };
  }
  if (/linear easing|linear transition|avoid linear/.test(lower)) {
    return { dimension: "motion", ontologyNodeId: "motion.easing", layer: "dimensions", ruleKind: "pattern", check: { kind: "motion_no_linear_state" }, polarity: "forbid", claimPolarity: "dont" };
  }
  if (/tabular[- ]nums|tabular figures/.test(lower)) {
    return { dimension: "typography", ontologyNodeId: "look.typesetting", layer: "dimensions", ruleKind: "consistency", check: { kind: "pairing_numeric_mono" }, polarity: "require", claimPolarity: "do", codeCheckId: "tabular_nums" };
  }
  if (/nested card|cards inside cards/.test(lower)) {
    return { dimension: "layout", ontologyNodeId: "layout.grouping", layer: "dimensions", ruleKind: "structure", check: { kind: "no_nested_cards" }, polarity: "forbid", claimPolarity: "dont" };
  }
  return null;
}

export function dissectSkillMarkdown(markdown: string, options: DissectSkillOptions): DissectedSkill {
  const spdxMatch = markdown.match(/^license\s*:\s*([^\n]+)/im);
  const license = classifyLicense(options.spdx ?? spdxMatch?.[1]);
  const group = options.independenceGroup ?? `grp:${options.id}`;
  const contentHash = createHash("sha256").update(markdown).digest("hex").slice(0, 16);

  const rules: RuleNode[] = [];
  const claims: ClaimNode[] = [];
  const seen = new Set<string>();

  for (const rawLine of markdown.split(/\r?\n/)) {
    const cleaned = redactText(rawLine.replace(/^\s*[-*#0-9.]+\s*/, "").trim());
    if (cleaned.length < 10 || cleaned.length > 220) continue;
    const match = matchSkillRuleLine(cleaned);
    if (!match) continue;
    const dedupeKey = `${match.claimPolarity}:${match.codeCheckId ?? match.check.kind}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const idx = claims.length + 1;
    const claimId = `claim:${options.id}:${idx}`;
    claims.push({
      id: claimId,
      sourceId: options.id,
      ontologyNodeId: match.ontologyNodeId,
      layer: match.layer,
      polarity: match.claimPolarity,
      ruleKind: match.ruleKind,
      statement: cleaned,
      codeCheckId: match.codeCheckId,
      scope: { platform: "all" },
      independenceGroup: group,
      standing: "taste"
    });
    rules.push({
      id: `rule:${options.id}:${idx}`,
      sourceId: options.id,
      standing: "taste",
      scope: { platform: "all" },
      dimension: match.dimension,
      ontologyNodeId: match.ontologyNodeId,
      layer: match.layer,
      ruleKind: match.ruleKind,
      polarity: match.polarity,
      statement: cleaned,
      check: match.check,
      evidenceType: "installed_skill",
      strength: 0.65
    });
  }

  return {
    sourceId: options.id,
    name: options.name,
    license,
    redistributionAllowed: license.redistribution === "permissive" || license.redistribution === "owner",
    rules,
    artifact: {
      sourceId: options.id,
      name: options.name,
      license,
      independenceGroup: group,
      contentHash,
      standing: "taste",
      claims
    }
  };
}

export function dissectSkillFile(filePath: string, options: DissectSkillOptions): DissectedSkill {
  const markdown = readFileSync(filePath, "utf8");
  return dissectSkillMarkdown(markdown, options);
}

export function dissectSkillDirectory(skillDir: string, options: DissectSkillOptions): DissectedSkill {
  const chunks: string[] = [];
  const mainSkill = join(skillDir, "SKILL.md");
  if (existsSync(mainSkill)) {
    chunks.push(readFileSync(mainSkill, "utf8"));
  }
  const refDir = join(skillDir, "reference");
  if (existsSync(refDir) && statSync(refDir).isDirectory()) {
    for (const file of readdirSync(refDir).sort()) {
      if (file.endsWith(".md")) {
        chunks.push(readFileSync(join(refDir, file), "utf8"));
      }
    }
  }
  return dissectSkillMarkdown(chunks.join("\n\n"), options);
}
