import type { ProcessGateRecord, ProcessSessionLog } from "@palate/ir";

export interface ProcessStandardReport {
  sessionId: string;
  unitName: string;
  passed: boolean;
  passedCount: number;
  failedCount: number;
  unknownCount: number;
  gates: ProcessGateRecord[];
}

/**
 * Evaluates a design session against the 7-step design process standard plus
 * scope-of-change and reuse-first discipline. Unknown never counts as pass.
 */
export function evaluateProcessStandard(session: ProcessSessionLog): ProcessStandardReport {
  const gates: ProcessGateRecord[] = [];

  const hasConcept = Boolean(session.conceptRationale && session.conceptRationale.trim().length >= 12);
  gates.push({
    step: 1,
    id: "process:step1:concept",
    ontologyNodeId: "practice.process.concept",
    status: hasConcept ? "pass" : "fail",
    evidence: hasConcept
      ? session.conceptRationale
      : "Missing written concept rationale derived from meaning."
  });

  const validRefs = session.namedReferences.filter(
    (r) => r.name.trim().length > 0 && r.borrowed.trim().length > 0 && r.license.trim().length > 0
  );
  gates.push({
    step: 2,
    id: "process:step2:references",
    ontologyNodeId: "practice.references.inform_not_copy",
    status: validRefs.length > 0 ? "pass" : "fail",
    evidence:
      validRefs.length > 0
        ? `${validRefs.length} named reference(s) recorded with license.`
        : "No named reference with license recorded before design."
  });

  gates.push({
    step: 3,
    id: "process:step3:geometry",
    ontologyNodeId: "look.shape",
    status: session.explicitGeometryStated ? "pass" : "fail",
    evidence: session.explicitGeometryStated
      ? "Explicit proportion, construction, and spacing stated."
      : "Geometry left implicit or defaulted."
  });

  let step4Status: "pass" | "fail" | "unknown" = "unknown";
  let step4Evidence = "No rendered real-size context tests recorded (unknown).";
  if (session.testedContexts.length > 0) {
    if (session.testedContexts.some((c) => c.status === "fail")) {
      step4Status = "fail";
      step4Evidence = "One or more real-context tests failed without resolution.";
    } else if (session.testedContexts.some((c) => c.status === "unknown")) {
      step4Status = "unknown";
      step4Evidence = "One or more real-context tests remain unknown; unknown never passes.";
    } else {
      step4Status = "pass";
      step4Evidence = `${session.testedContexts.length} real-size context test(s) passed.`;
    }
  }
  gates.push({
    step: 4,
    id: "process:step4:render_and_look",
    ontologyNodeId: "practice.process.render_and_look",
    status: step4Status,
    evidence: step4Evidence
  });

  gates.push({
    step: 5,
    id: "process:step5:family_fit",
    ontologyNodeId: "practice.process.compare",
    status: session.familyFitChecked ? "pass" : "fail",
    evidence: session.familyFitChecked
      ? "Checked colour rules, construction, and detail level against existing family."
      : "Family fit against existing work was not verified."
  });

  const step6Ok = session.provenanceAnnotated && session.annotationsHiddenAtRest;
  gates.push({
    step: 6,
    id: "process:step6:provenance",
    ontologyNodeId: "provenance",
    status: step6Ok ? "pass" : "fail",
    evidence: step6Ok
      ? "Elements traced to references and rules; annotations hidden at rest."
      : !session.provenanceAnnotated
        ? "Working provenance annotations missing."
        : "Working annotations leaked onto shipped screen at rest."
  });

  const step7Ok = session.optionsPresented >= 2 && session.uncheckedMarkedUnknown;
  gates.push({
    step: 7,
    id: "process:step7:options",
    ontologyNodeId: "practice.review.forks",
    status: step7Ok ? "pass" : "fail",
    evidence: step7Ok
      ? `${session.optionsPresented} options presented with explicit trade-offs.`
      : "Requires at least 2 options with trade-offs and explicit unknown reporting."
  });

  if (session.scopeExceeded) {
    gates.push({
      step: 5,
      id: "process:scope_of_change",
      ontologyNodeId: "practice.process.scope_of_change",
      status: "fail",
      evidence: "Change exceeded requested design scope."
    });
  }
  if (!session.reusedExistingPrimitives) {
    gates.push({
      step: 5,
      id: "process:reuse_first",
      ontologyNodeId: "practice.process.reuse_first",
      status: "fail",
      evidence: "Invented one-off styling instead of reusing existing primitives."
    });
  }

  const passedCount = gates.filter((g) => g.status === "pass").length;
  const failedCount = gates.filter((g) => g.status === "fail").length;
  const unknownCount = gates.filter((g) => g.status === "unknown").length;

  return {
    sessionId: session.id,
    unitName: session.unitName,
    passed: failedCount === 0 && unknownCount === 0,
    passedCount,
    failedCount,
    unknownCount,
    gates
  };
}
