import {
  buildRegimeKey,
  classifyObservationRegime,
  classifyTrajectoryRegime,
  compareTasteRegimes,
  formatRegimeLabel,
  inferTargetRegimeFromQuery,
  isTrajectoryUniversalInvariant,
  resolveDensityFamily,
  resolvePolarityFamily,
  resolveProductArchetype,
  type PreferenceTrajectory,
  type RegimeCompatibility,
  type TasteRegime,
  type TasteRegimeInput
} from "@palate/ir";

export {
  buildRegimeKey,
  classifyObservationRegime,
  classifyTrajectoryRegime,
  compareTasteRegimes,
  formatRegimeLabel,
  inferTargetRegimeFromQuery,
  isTrajectoryUniversalInvariant,
  resolveDensityFamily,
  resolvePolarityFamily,
  resolveProductArchetype,
  type RegimeCompatibility,
  type TasteRegime,
  type TasteRegimeInput
};

export type AxiomScopeTier = "quarantined" | "regime_scoped" | "global_invariant";

export interface DirectionalPreferenceSignal {
  axis: "density" | "polarity" | "elevation" | "corners";
  pole: string;
  oppositePole: string;
  clusterKey: string;
  title: string;
  statement: string;
  ontologyNodeId: string;
  polarity: "do" | "dont";
}

export interface RegimeForkRecord {
  axis: DirectionalPreferenceSignal["axis"];
  poles: Array<{
    pole: string;
    regimeKeys: string[];
    trajectoryIds: string[];
  }>;
  rationale: string;
}

const DIRECTIONAL_SPECS: readonly (DirectionalPreferenceSignal & {
  match: (traj: PreferenceTrajectory, text: string) => boolean;
})[] = [
  {
    axis: "density",
    pole: "dense",
    oppositePole: "airy",
    clusterKey: "regime_axis:density:dense",
    title: "Dense compact layout rhythm",
    statement: "Keep high-information workbench surfaces dense and compact with tight row rhythm.",
    ontologyNodeId: "layout.space",
    polarity: "do",
    match: (_traj, text) =>
      /\b(dense|compact|tight|high[- ]density)\b/i.test(text) &&
      !/\b(remove|avoid|never|less|not|too)\s+(dense|compact|tight)\b/i.test(text)
  },
  {
    axis: "density",
    pole: "airy",
    oppositePole: "dense",
    clusterKey: "regime_axis:density:airy",
    title: "Airy generous whitespace",
    statement: "Keep consumer and editorial surfaces airy with generous whitespace and breathing room.",
    ontologyNodeId: "layout.space",
    polarity: "do",
    match: (_traj, text) =>
      /\b(airy|spacious|generous whitespace|breathing room|open whitespace)\b/i.test(text) &&
      !/\b(remove|avoid|never|less|too)\s+(airy|spacious)\b/i.test(text)
  },
  {
    axis: "polarity",
    pole: "dark",
    oppositePole: "light",
    clusterKey: "regime_axis:polarity:dark",
    title: "Stark dark surface polarity",
    statement: "Use dark obsidian ground surfaces for focused dark-regime interfaces.",
    ontologyNodeId: "look.colour",
    polarity: "do",
    match: (_traj, text) =>
      /\b(stark dark|obsidian|dark workbench|dark mode|dark surface|dark ground)\b/i.test(text) &&
      !/\b(remove|avoid|never|switch away from)\s+dark\b/i.test(text)
  },
  {
    axis: "polarity",
    pole: "light",
    oppositePole: "dark",
    clusterKey: "regime_axis:polarity:light",
    title: "Warm light paper polarity",
    statement: "Use calm light paper ground surfaces for daytime editorial and consumer interfaces.",
    ontologyNodeId: "look.colour",
    polarity: "do",
    match: (_traj, text) =>
      /\b(warm light|paper ground|matte white|light theme|light paper)\b/i.test(text) &&
      !/\b(remove|avoid|never)\s+light\b/i.test(text)
  },
  {
    axis: "elevation",
    pole: "flat_hairline",
    oppositePole: "shadow_elevation",
    clusterKey: "code:no_shadows",
    title: "Zero drop shadows",
    statement: "Reject drop shadows and box-shadow elevation; separate flat matte surfaces with 1px hairlines.",
    ontologyNodeId: "look.depth",
    polarity: "dont",
    match: (traj, text) =>
      /(no|never|remove|drop|zero|without|avoid).{0,24}(drop )?shadow|boxshadow/i.test(text) ||
      traj.diff?.mediumDeltas?.shadowRemoved === true
  },
  {
    axis: "elevation",
    pole: "shadow_elevation",
    oppositePole: "flat_hairline",
    clusterKey: "regime_axis:elevation:shadow_elevation",
    title: "Layered shadow elevation",
    statement: "Use soft layered shadow elevation to lift floating cards in this regime.",
    ontologyNodeId: "look.depth",
    polarity: "do",
    match: (_traj, text) =>
      /\b(add|keep|use|prefer)\b.{0,20}\b(soft|ambient|layered)?\s*(drop )?shadow/i.test(text) &&
      !/(no|never|remove|zero|without|avoid).{0,24}shadow/i.test(text)
  },
  {
    axis: "corners",
    pole: "sharp",
    oppositePole: "rounded",
    clusterKey: "regime_axis:corners:sharp",
    title: "Sharp technical corners",
    statement: "Keep control and panel corners sharp (0px to 4px radius) for precision workbenches.",
    ontologyNodeId: "look.shape",
    polarity: "do",
    match: (_traj, text) =>
      /\b(sharp corners?|crisp 0px|2px corners?|zero radius|square corners?)\b/i.test(text)
  },
  {
    axis: "corners",
    pole: "rounded",
    oppositePole: "sharp",
    clusterKey: "regime_axis:corners:rounded",
    title: "Soft rounded corners",
    statement: "Use soft rounded corners and pill buttons for warm consumer touchpoints.",
    ontologyNodeId: "look.shape",
    polarity: "do",
    match: (_traj, text) =>
      /\b(soft rounded|generous radius|pill corners?|rounded consumer|16px radius)\b/i.test(text)
  }
];

export function extractDirectionalSignals(traj: PreferenceTrajectory): DirectionalPreferenceSignal[] {
  const combined = `${traj.ownerWords} ${traj.afterSummary}`;
  const out: DirectionalPreferenceSignal[] = [];
  for (const spec of DIRECTIONAL_SPECS) {
    if (spec.match(traj, combined)) {
      const { match: _match, ...signal } = spec;
      out.push(signal);
    }
  }
  return out;
}

/**
 * Identifies stylistic preference axes where different Taste Regimes hold opposing
 * owner preferences so Palate forks them cleanly into separate `regime_scoped` axioms
 * rather than falsely superseding history or poisoning global invariants.
 */
export function detectRegimeForks(trajectories: readonly PreferenceTrajectory[]): RegimeForkRecord[] {
  const active = trajectories.filter((t) => t.standing === "active");
  const axisMap = new Map<
    DirectionalPreferenceSignal["axis"],
    Map<string, { regimeKeys: Set<string>; trajectoryIds: Set<string> }>
  >();

  for (const traj of active) {
    const regime = classifyTrajectoryRegime(traj);
    const signals = extractDirectionalSignals(traj);
    for (const sig of signals) {
      let poleMap = axisMap.get(sig.axis);
      if (!poleMap) {
        poleMap = new Map();
        axisMap.set(sig.axis, poleMap);
      }
      let entry = poleMap.get(sig.pole);
      if (!entry) {
        entry = { regimeKeys: new Set(), trajectoryIds: new Set() };
        poleMap.set(sig.pole, entry);
      }
      entry.regimeKeys.add(regime.key);
      entry.trajectoryIds.add(traj.id);
    }
  }

  const forks: RegimeForkRecord[] = [];
  for (const [axis, poleMap] of axisMap.entries()) {
    if (poleMap.size < 2) continue;
    const poles = [...poleMap.entries()]
      .map(([pole, data]) => ({
        pole,
        regimeKeys: [...data.regimeKeys].sort(),
        trajectoryIds: [...data.trajectoryIds].sort()
      }))
      .sort((a, b) => a.pole.localeCompare(b.pole));

    forks.push({
      axis,
      poles,
      rationale: `Regimes fork cleanly on '${axis}' (${poles.map((p) => `${p.pole} in ${p.regimeKeys.length} regime(s)`).join(" vs ")}) without poisoning global taste.`
    });
  }

  return forks;
}
