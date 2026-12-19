import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type {
  AcceptanceGatedCheck,
  CraftProgressRecord,
  DesignIR,
  OriginLayer,
  PreferenceTrajectory,
  SkillArtifact,
  TastePosteriorState
} from "@palate/ir";
import { hydrateLocalStoreSnapshot, type LocalStoreSnapshot } from "./hydrate.js";

export type PrecedenceTier =
  | "workspace_surface"
  | "workspace_project"
  | "global_invariant"
  | "public_seed";

export interface LayeredRecordProvenance {
  originLayer: OriginLayer;
  precedenceTier: PrecedenceTier;
  precedenceRank: number;
}

export type ScopedCheckRecord = AcceptanceGatedCheck & {
  scopeLevel: string;
  scopePlatform: string;
  scopeSurface: string | null;
  originLayer?: OriginLayer;
};

export interface SeedLayerInput {
  sources?: readonly DesignIR[];
  skills?: readonly SkillArtifact[];
  trajectories?: readonly PreferenceTrajectory[];
  checks?: readonly ScopedCheckRecord[];
}

export interface ResolveGlobalStoreDirOptions {
  globalStoreDir?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

export interface ResolveLayeredStoresOptions {
  workspaceStoreDir?: string;
  globalStoreDir?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  includeWorkspaceStore?: boolean;
  includeGlobalStore?: boolean;
  seed?: SeedLayerInput;
}

export interface LayeredStoreResolution {
  workspaceStoreDir: string | null;
  globalStoreDir: string | null;
  hasWorkspaceStore: boolean;
  hasGlobalStore: boolean;
  isLocalStore: boolean;
  sources: DesignIR[];
  skills: SkillArtifact[];
  trajectories: PreferenceTrajectory[];
  checks: ScopedCheckRecord[];
  craftProgress: CraftProgressRecord[];
  tastePosterior: TastePosteriorState | null;
  posteriorOrigin: "workspace" | "global" | null;
  provenance: {
    sources: Map<string, LayeredRecordProvenance>;
    skills: Map<string, LayeredRecordProvenance>;
    trajectories: Map<string, LayeredRecordProvenance>;
    checks: Map<string, LayeredRecordProvenance>;
  };
}

export function precedenceRankForTier(tier: PrecedenceTier): number {
  switch (tier) {
    case "workspace_surface":
      return 4;
    case "workspace_project":
      return 3;
    case "global_invariant":
      return 2;
    case "public_seed":
      return 1;
  }
}

export function computeProvenanceForLayer(
  originLayer: OriginLayer,
  scopeLevel?: string
): LayeredRecordProvenance {
  let precedenceTier: PrecedenceTier;
  if (originLayer === "workspace") {
    precedenceTier = scopeLevel === "surface" ? "workspace_surface" : "workspace_project";
  } else if (originLayer === "global") {
    precedenceTier = "global_invariant";
  } else {
    precedenceTier = "public_seed";
  }
  return {
    originLayer,
    precedenceTier,
    precedenceRank: precedenceRankForTier(precedenceTier)
  };
}

/**
 * Resolves the Global Owner Store directory (`PALATE_GLOBAL_STORE_DIR` or `<homeDir>/.palate/store`).
 */
export function resolveGlobalStoreDir(options: ResolveGlobalStoreDirOptions = {}): string {
  if (options.globalStoreDir && options.globalStoreDir.trim().length > 0) {
    return resolve(options.globalStoreDir);
  }
  const env = options.env ?? process.env;
  const fromEnv = env.PALATE_GLOBAL_STORE_DIR;
  if (fromEnv && fromEnv.trim().length > 0) {
    return resolve(fromEnv);
  }
  const baseHome = options.homeDir ? resolve(options.homeDir) : homedir();
  return join(baseHome, ".palate", "store");
}

function shouldResolveDefaultGlobalStore(options: ResolveLayeredStoresOptions): boolean {
  if (options.includeGlobalStore === false) return false;
  if (options.globalStoreDir || options.homeDir) return true;
  const env = options.env ?? process.env;
  if (env.PALATE_GLOBAL_STORE_DIR !== undefined) {
    return env.PALATE_GLOBAL_STORE_DIR.trim().length > 0;
  }
  // Never accidentally read a real user's ~/.palate/store during automated unit tests
  if (env.VITEST && options.includeGlobalStore !== true) {
    return false;
  }
  return true;
}

/**
 * Merges Public Seed Fixtures -> Global Owner Store -> Workspace Overlay with strict
 * deterministic precedence: `workspace surface > workspace project > global invariant > public seed`.
 */
export function resolveLayeredStores(
  options: ResolveLayeredStoresOptions = {}
): LayeredStoreResolution {
  const includeWorkspace = options.includeWorkspaceStore !== false;
  const workspaceStoreDir =
    includeWorkspace && options.workspaceStoreDir ? resolve(options.workspaceStoreDir) : null;
  const globalStoreDir = shouldResolveDefaultGlobalStore(options)
    ? resolveGlobalStoreDir({
        globalStoreDir: options.globalStoreDir,
        homeDir: options.homeDir,
        env: options.env
      })
    : null;

  const sourceMap = new Map<string, DesignIR>();
  const skillMap = new Map<string, SkillArtifact>();
  const trajectoryMap = new Map<string, PreferenceTrajectory>();
  const checkMap = new Map<string, ScopedCheckRecord>();
  const craftMap = new Map<string, CraftProgressRecord>();

  const sourceProv = new Map<string, LayeredRecordProvenance>();
  const skillProv = new Map<string, LayeredRecordProvenance>();
  const trajectoryProv = new Map<string, LayeredRecordProvenance>();
  const checkProv = new Map<string, LayeredRecordProvenance>();

  const applyLayer = (
    originLayer: OriginLayer,
    data: {
      sources: readonly DesignIR[];
      skills: readonly SkillArtifact[];
      trajectories: readonly PreferenceTrajectory[];
      checks: readonly ScopedCheckRecord[];
      craftProgress?: readonly CraftProgressRecord[];
    }
  ) => {
    for (const ir of data.sources) {
      const prov = computeProvenanceForLayer(originLayer);
      const prev = sourceProv.get(ir.source.id);
      if (!prev || prov.precedenceRank >= prev.precedenceRank) {
        sourceMap.set(ir.source.id, ir);
        sourceProv.set(ir.source.id, prov);
      }
    }

    for (const skill of data.skills) {
      const prov = computeProvenanceForLayer(originLayer);
      const prev = skillProv.get(skill.sourceId);
      if (!prev || prov.precedenceRank >= prev.precedenceRank) {
        skillMap.set(skill.sourceId, skill);
        skillProv.set(skill.sourceId, prov);
      }
    }

    for (const traj of data.trajectories) {
      const prov = computeProvenanceForLayer(originLayer, traj.scope.level);
      const prev = trajectoryProv.get(traj.id);
      if (!prev || prov.precedenceRank >= prev.precedenceRank) {
        const tagged: PreferenceTrajectory = { ...traj, originLayer };
        trajectoryMap.set(traj.id, tagged);
        trajectoryProv.set(traj.id, prov);

        for (const chk of traj.synthesizedChecks) {
          const chkProv = computeProvenanceForLayer(originLayer, traj.scope.level);
          const prevChk = checkProv.get(chk.id);
          if (!prevChk || chkProv.precedenceRank >= prevChk.precedenceRank) {
            checkMap.set(chk.id, {
              ...chk,
              scopeLevel: traj.scope.level,
              scopePlatform: traj.scope.platform,
              scopeSurface: traj.scope.surface ?? null,
              originLayer
            });
            checkProv.set(chk.id, chkProv);
          }
        }
      }
    }

    for (const chk of data.checks) {
      const prov = computeProvenanceForLayer(originLayer, chk.scopeLevel);
      const prev = checkProv.get(chk.id);
      if (!prev || prov.precedenceRank >= prev.precedenceRank) {
        checkMap.set(chk.id, { ...chk, originLayer });
        checkProv.set(chk.id, prov);
      }
    }

    for (const rec of data.craftProgress ?? []) {
      craftMap.set(rec.conceptId, rec);
    }
  };

  // 1. Seed layer (lowest precedence)
  if (options.seed) {
    applyLayer("seed", {
      sources: options.seed.sources ?? [],
      skills: options.seed.skills ?? [],
      trajectories: options.seed.trajectories ?? [],
      checks: options.seed.checks ?? []
    });
  }

  // 2. Global owner store layer
  let globalSnap: LocalStoreSnapshot | null = null;
  if (globalStoreDir && globalStoreDir !== workspaceStoreDir) {
    globalSnap = hydrateLocalStoreSnapshot(globalStoreDir);
    if (globalSnap.isLocalStore) {
      applyLayer("global", globalSnap);
    }
  }

  // 3. Workspace overlay layer (highest precedence)
  let workspaceSnap: LocalStoreSnapshot | null = null;
  if (workspaceStoreDir) {
    workspaceSnap = hydrateLocalStoreSnapshot(workspaceStoreDir);
    if (workspaceSnap.isLocalStore) {
      applyLayer("workspace", workspaceSnap);
    }
  }

  // Sort trajectories deterministically by precedence rank desc, then recency desc, then id asc
  const trajectories = [...trajectoryMap.values()].sort((a, b) => {
    const rA = trajectoryProv.get(a.id)?.precedenceRank ?? 1;
    const rB = trajectoryProv.get(b.id)?.precedenceRank ?? 1;
    if (rB !== rA) return rB - rA;
    const rec = b.recordedAt.localeCompare(a.recordedAt);
    if (rec !== 0) return rec;
    return a.id.localeCompare(b.id);
  });

  const hasWorkspaceStore = Boolean(workspaceSnap?.isLocalStore);
  const hasGlobalStore = Boolean(globalSnap?.isLocalStore);

  const wsPost = workspaceSnap?.tastePosterior ?? null;
  const glPost = globalSnap?.tastePosterior ?? null;
  let tastePosterior: TastePosteriorState | null = null;
  let posteriorOrigin: "workspace" | "global" | null = null;
  if (wsPost && (wsPost.totalComparisons > 0 || !glPost || glPost.totalComparisons === 0)) {
    tastePosterior = wsPost;
    posteriorOrigin = "workspace";
  } else if (glPost) {
    tastePosterior = glPost;
    posteriorOrigin = "global";
  }

  return {
    workspaceStoreDir,
    globalStoreDir,
    hasWorkspaceStore,
    hasGlobalStore,
    isLocalStore: hasWorkspaceStore || hasGlobalStore,
    sources: [...sourceMap.values()],
    skills: [...skillMap.values()],
    trajectories,
    checks: [...checkMap.values()],
    craftProgress: [...craftMap.values()],
    tastePosterior,
    posteriorOrigin,
    provenance: {
      sources: sourceProv,
      skills: skillProv,
      trajectories: trajectoryProv,
      checks: checkProv
    }
  };
}
