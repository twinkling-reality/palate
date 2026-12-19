import {
  PreferenceTrajectorySchema,
  type DesignIR,
  type PreferenceTrajectory,
  type SkillArtifact
} from "@palate/ir";
import genesisAiJson from "@fixtures/dissections/genesis-ai.ir.json";
import chaiDiscoveryJson from "@fixtures/dissections/chai-discovery.ir.json";
import supermemoryJson from "@fixtures/dissections/supermemory.ir.json";
import exaJson from "@fixtures/dissections/exa.ir.json";
import physicalIntelligenceJson from "@fixtures/dissections/physical-intelligence.ir.json";
import thinkingMachinesJson from "@fixtures/dissections/thinking-machines.ir.json";
import linearJson from "@fixtures/dissections/linear.ir.json";
import cursorJson from "@fixtures/dissections/cursor.ir.json";
import mercuryJson from "@fixtures/dissections/mercury.ir.json";
import granolaJson from "@fixtures/dissections/granola.ir.json";
import teenageEngineeringJson from "@fixtures/dissections/teenage-engineering.ir.json";
import vercelJson from "@fixtures/dissections/vercel.ir.json";
import aevionJson from "@fixtures/dissections/aevion.ir.json";
import anatomyJson from "@fixtures/dissections/anatomy.ir.json";
import wcagSkillJson from "@fixtures/skills/w3c-wcag-22.skill.json";
import swissTypeSkillJson from "@fixtures/skills/swiss-editorial-type.skill.json";
import surfaceRestraintSkillJson from "@fixtures/skills/surface-restraint.skill.json";
import sampleTrajectoriesJson from "@fixtures/trajectories/sample-trajectories.json";
import crossMediumTrajectoriesJson from "@fixtures/trajectories/cross-medium-trajectories.json";
import multiDomainTrajectoriesJson from "@fixtures/trajectories/multi-domain-trajectories.json";

export interface PublicFixtureBundle {
  irs: DesignIR[];
  skills: SkillArtifact[];
  trajectories: PreferenceTrajectory[];
}

export function getPublicFixtureBundle(): PublicFixtureBundle {
  const irs: DesignIR[] = [
    genesisAiJson as unknown as DesignIR,
    chaiDiscoveryJson as unknown as DesignIR,
    supermemoryJson as unknown as DesignIR,
    exaJson as unknown as DesignIR,
    physicalIntelligenceJson as unknown as DesignIR,
    thinkingMachinesJson as unknown as DesignIR,
    linearJson as unknown as DesignIR,
    cursorJson as unknown as DesignIR,
    mercuryJson as unknown as DesignIR,
    granolaJson as unknown as DesignIR,
    teenageEngineeringJson as unknown as DesignIR,
    vercelJson as unknown as DesignIR,
    aevionJson as unknown as DesignIR,
    anatomyJson as unknown as DesignIR
  ];

  const skills: SkillArtifact[] = [
    wcagSkillJson as unknown as SkillArtifact,
    swissTypeSkillJson as unknown as SkillArtifact,
    surfaceRestraintSkillJson as unknown as SkillArtifact
  ];

  const rawTrajs = [
    ...(sampleTrajectoriesJson as unknown[]),
    ...(crossMediumTrajectoriesJson as unknown[]),
    ...(multiDomainTrajectoriesJson as unknown[])
  ];
  const trajectories: PreferenceTrajectory[] = rawTrajs.map((item) =>
    PreferenceTrajectorySchema.parse(item)
  );

  return { irs, skills, trajectories };
}
