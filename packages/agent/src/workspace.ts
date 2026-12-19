import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  parseDesignIR,
  PreferenceTrajectorySchema,
  SkillArtifactSchema,
  type AcceptanceGatedCheck,
  type CraftProgressRecord,
  type DesignIR,
  type PreferenceTrajectory,
  type SkillArtifact
} from "@palate/ir";
import { DesignGraph } from "@palate/graph";
import { hydrateLocalStoreSnapshot } from "@palate/store";

export interface ScopedAcceptanceCheck extends AcceptanceGatedCheck {
  scopeLevel: string;
  scopePlatform: string;
  scopeSurface: string | null;
}

export interface PalateWorkspaceData {
  repoRoot: string;
  storeDir: string;
  isLocalStore: boolean;
  sources: DesignIR[];
  skills: SkillArtifact[];
  trajectories: PreferenceTrajectory[];
  checks: ScopedAcceptanceCheck[];
  craftProgress: CraftProgressRecord[];
  graph: DesignGraph;
}

export interface LoadWorkspaceOptions {
  repoRoot?: string;
  storeDir?: string;
  includeFixtures?: boolean;
  includeLocalStore?: boolean;
}

export function resolveRepoRoot(startDir = process.cwd()): string {
  let cur = resolve(startDir);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(cur, "fixtures", "dissections"))) return cur;
    const parent = resolve(cur, "..");
    if (parent === cur) break;
    cur = parent;
  }
  return resolve(startDir);
}

/**
 * Loads public fixtures (14 measured references, 3 standards specs, synthetic trajectories)
 * and overlays any local `.palate/store/` ledger records without mutating public fixtures.
 */
export function loadPalateWorkspace(options: LoadWorkspaceOptions = {}): PalateWorkspaceData {
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : resolveRepoRoot();
  const storeDir = options.storeDir ? resolve(options.storeDir) : join(repoRoot, ".palate", "store");
  const includeFixtures = options.includeFixtures !== false;
  const includeLocalStore = options.includeLocalStore !== false;

  const sourceMap = new Map<string, DesignIR>();
  const skillMap = new Map<string, SkillArtifact>();
  const trajectoryMap = new Map<string, PreferenceTrajectory>();
  const checkMap = new Map<string, ScopedAcceptanceCheck>();
  let craftProgress: CraftProgressRecord[] = [];
  let isLocalStore = false;

  if (includeFixtures) {
    const dissectionsDir = join(repoRoot, "fixtures", "dissections");
    if (existsSync(dissectionsDir)) {
      for (const file of readdirSync(dissectionsDir).sort()) {
        if (!file.endsWith(".ir.json")) continue;
        const parsed = parseDesignIR(JSON.parse(readFileSync(join(dissectionsDir, file), "utf8")));
        sourceMap.set(parsed.source.id, parsed);
      }
    }

    const skillsDir = join(repoRoot, "fixtures", "skills");
    if (existsSync(skillsDir)) {
      for (const file of readdirSync(skillsDir).sort()) {
        if (!file.endsWith(".skill.json")) continue;
        const parsed = SkillArtifactSchema.parse(
          JSON.parse(readFileSync(join(skillsDir, file), "utf8"))
        );
        skillMap.set(parsed.sourceId, parsed);
      }
    }

    const trajDir = join(repoRoot, "fixtures", "trajectories");
    if (existsSync(trajDir)) {
      for (const file of readdirSync(trajDir).sort()) {
        if (!file.endsWith(".json")) continue;
        const list = JSON.parse(readFileSync(join(trajDir, file), "utf8")) as unknown[];
        if (Array.isArray(list)) {
          for (const item of list) {
            const traj = PreferenceTrajectorySchema.parse(item);
            trajectoryMap.set(traj.id, traj);
            for (const chk of traj.synthesizedChecks) {
              checkMap.set(chk.id, {
                ...chk,
                scopeLevel: traj.scope.level,
                scopePlatform: traj.scope.platform,
                scopeSurface: traj.scope.surface ?? null
              });
            }
          }
        }
      }
    }
  }

  if (includeLocalStore) {
    const local = hydrateLocalStoreSnapshot(storeDir);
    isLocalStore = local.isLocalStore;
    for (const ir of local.sources) {
      sourceMap.set(ir.source.id, ir);
    }
    for (const skill of local.skills) {
      skillMap.set(skill.sourceId, skill);
    }
    for (const traj of local.trajectories) {
      trajectoryMap.set(traj.id, traj);
    }
    for (const chk of local.checks) {
      checkMap.set(chk.id, chk);
    }
    craftProgress = local.craftProgress;
  }

  const sources = [...sourceMap.values()];
  const skills = [...skillMap.values()];
  const trajectories = [...trajectoryMap.values()];
  const checks = [...checkMap.values()];

  const graph = new DesignGraph();
  for (const ir of sources) graph.ingestIR(ir);
  for (const skill of skills) graph.ingestSkill(skill);
  for (const traj of trajectories) graph.ingestTrajectory(traj);

  return {
    repoRoot,
    storeDir,
    isLocalStore,
    sources,
    skills,
    trajectories,
    checks,
    craftProgress,
    graph
  };
}
