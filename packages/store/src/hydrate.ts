import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseDesignIR,
  SkillArtifactSchema,
  type AcceptanceGatedCheck,
  type CraftProgressRecord,
  type DesignIR,
  type PreferenceTrajectory,
  type SkillArtifact,
  type TastePosteriorState
} from "@palate/ir";
import { PalateStore } from "./ledger.js";

export interface LocalStoreSnapshot {
  isLocalStore: boolean;
  sources: DesignIR[];
  skills: SkillArtifact[];
  trajectories: PreferenceTrajectory[];
  checks: Array<
    AcceptanceGatedCheck & {
      scopeLevel: string;
      scopePlatform: string;
      scopeSurface: string | null;
    }
  >;
  craftProgress: CraftProgressRecord[];
  tastePosterior: TastePosteriorState | null;
}

/**
 * Hydrates a local `.palate/store/` directory combining the SQLite WAL ledger (`palate.db`)
 * with any standalone local `*.ir.json` or `local-skills.json` files without ever failing
 * when the local store does not exist (public/CI mode).
 */
export function hydrateLocalStoreSnapshot(storeDir: string): LocalStoreSnapshot {
  if (!existsSync(storeDir)) {
    return {
      isLocalStore: false,
      sources: [],
      skills: [],
      trajectories: [],
      checks: [],
      craftProgress: [],
      tastePosterior: null
    };
  }

  const sourceMap = new Map<string, DesignIR>();
  const skillMap = new Map<string, SkillArtifact>();
  let trajectories: PreferenceTrajectory[] = [];
  let checks: LocalStoreSnapshot["checks"] = [];
  let craftProgress: CraftProgressRecord[] = [];
  let tastePosterior: TastePosteriorState | null = null;

  const dbPath = join(storeDir, "palate.db");
  if (existsSync(dbPath)) {
    const store = new PalateStore(storeDir);
    try {
      for (const ir of store.listSources({ includeSuperseded: true })) {
        sourceMap.set(ir.source.id, ir);
      }
      for (const skill of store.listSkills()) {
        skillMap.set(skill.sourceId, skill);
      }
      trajectories = store.listTrajectories({ includeSuperseded: true });
      checks = store.listChecks();
      craftProgress = store.listCraftProgress();
      tastePosterior = store.getTastePosterior();
    } finally {
      store.close();
    }
  }

  // Merge any drop-in local `.ir.json` dissections
  for (const file of readdirSync(storeDir)) {
    if (!file.endsWith(".ir.json")) continue;
    try {
      const parsed = parseDesignIR(JSON.parse(readFileSync(join(storeDir, file), "utf8")));
      if (!sourceMap.has(parsed.source.id)) {
        sourceMap.set(parsed.source.id, parsed);
      }
    } catch {
      // Skip malformed local JSON
    }
  }

  const skillsFile = join(storeDir, "local-skills.json");
  if (existsSync(skillsFile)) {
    try {
      const list = JSON.parse(readFileSync(skillsFile, "utf8")) as unknown[];
      if (Array.isArray(list)) {
        for (const item of list) {
          const parsed = SkillArtifactSchema.parse(item);
          if (!skillMap.has(parsed.sourceId)) {
            skillMap.set(parsed.sourceId, parsed);
          }
        }
      }
    } catch {
      // Skip malformed skills file
    }
  }

  return {
    isLocalStore: true,
    sources: [...sourceMap.values()],
    skills: [...skillMap.values()],
    trajectories,
    checks,
    craftProgress,
    tastePosterior
  };
}
