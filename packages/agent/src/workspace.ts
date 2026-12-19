import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  parseDesignIR,
  PreferenceTrajectorySchema,
  SkillArtifactSchema,
  type AcceptanceGatedCheck,
  type CraftProgressRecord,
  type DesignIR,
  type OriginLayer,
  type PreferenceTrajectory,
  type SkillArtifact,
  type TastePosteriorState
} from "@palate/ir";
import { DesignGraph } from "@palate/graph";
import {
  resolveLayeredStores,
  type LayeredRecordProvenance
} from "@palate/store";

export interface ScopedAcceptanceCheck extends AcceptanceGatedCheck {
  scopeLevel: string;
  scopePlatform: string;
  scopeSurface: string | null;
  originLayer?: OriginLayer;
}

export interface PalateWorkspaceData {
  repoRoot: string;
  storeDir: string;
  globalStoreDir: string | null;
  isLocalStore: boolean;
  hasGlobalStore: boolean;
  sources: DesignIR[];
  skills: SkillArtifact[];
  trajectories: PreferenceTrajectory[];
  checks: ScopedAcceptanceCheck[];
  craftProgress: CraftProgressRecord[];
  tastePosterior: TastePosteriorState | null;
  posteriorOrigin: "workspace" | "global" | null;
  sourceOrigins: Map<string, LayeredRecordProvenance>;
  skillOrigins: Map<string, LayeredRecordProvenance>;
  trajectoryOrigins: Map<string, LayeredRecordProvenance>;
  checkOrigins: Map<string, LayeredRecordProvenance>;
  graph: DesignGraph;
}

export interface LoadWorkspaceOptions {
  repoRoot?: string;
  storeDir?: string;
  globalStoreDir?: string;
  homeDir?: string;
  includeFixtures?: boolean;
  includeLocalStore?: boolean;
  includeGlobalStore?: boolean;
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
 * Loads Public Seed Fixtures -> Global Owner Store (`PALATE_GLOBAL_STORE_DIR` or `~/.palate/store`)
 * -> Workspace Overlay (`.palate/store`) with strict deterministic precedence:
 * `workspace surface > workspace project > global invariant > public seed`.
 */
export function loadPalateWorkspace(options: LoadWorkspaceOptions = {}): PalateWorkspaceData {
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : resolveRepoRoot();
  const storeDir = options.storeDir ? resolve(options.storeDir) : join(repoRoot, ".palate", "store");
  const includeFixtures = options.includeFixtures !== false;
  const includeLocalStore = options.includeLocalStore !== false;

  const seedSources: DesignIR[] = [];
  const seedSkills: SkillArtifact[] = [];
  const seedTrajectories: PreferenceTrajectory[] = [];
  const seedChecks: ScopedAcceptanceCheck[] = [];

  if (includeFixtures) {
    const dissectionsDir = join(repoRoot, "fixtures", "dissections");
    if (existsSync(dissectionsDir)) {
      for (const file of readdirSync(dissectionsDir).sort()) {
        if (!file.endsWith(".ir.json")) continue;
        const parsed = parseDesignIR(JSON.parse(readFileSync(join(dissectionsDir, file), "utf8")));
        seedSources.push(parsed);
      }
    }

    const skillsDir = join(repoRoot, "fixtures", "skills");
    if (existsSync(skillsDir)) {
      for (const file of readdirSync(skillsDir).sort()) {
        if (!file.endsWith(".skill.json")) continue;
        const parsed = SkillArtifactSchema.parse(
          JSON.parse(readFileSync(join(skillsDir, file), "utf8"))
        );
        seedSkills.push(parsed);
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
            seedTrajectories.push(traj);
            for (const chk of traj.synthesizedChecks) {
              seedChecks.push({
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

  const layered = resolveLayeredStores({
    workspaceStoreDir: storeDir,
    globalStoreDir: options.globalStoreDir,
    homeDir: options.homeDir,
    includeWorkspaceStore: includeLocalStore,
    includeGlobalStore: options.includeGlobalStore,
    seed: {
      sources: seedSources,
      skills: seedSkills,
      trajectories: seedTrajectories,
      checks: seedChecks
    }
  });

  const graph = new DesignGraph();
  for (const ir of layered.sources) graph.ingestIR(ir);
  for (const skill of layered.skills) graph.ingestSkill(skill);
  for (const traj of layered.trajectories) graph.ingestTrajectory(traj);

  return {
    repoRoot,
    storeDir,
    globalStoreDir: layered.globalStoreDir,
    isLocalStore: layered.isLocalStore,
    hasGlobalStore: layered.hasGlobalStore,
    sources: layered.sources,
    skills: layered.skills,
    trajectories: layered.trajectories,
    checks: layered.checks,
    craftProgress: layered.craftProgress,
    tastePosterior: layered.tastePosterior,
    posteriorOrigin: layered.posteriorOrigin,
    sourceOrigins: layered.provenance.sources,
    skillOrigins: layered.provenance.skills,
    trajectoryOrigins: layered.provenance.trajectories,
    checkOrigins: layered.provenance.checks,
    graph
  };
}
