import { check, formatValue, prove } from "../../tla-ts/src";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { getStudyConfig, getStudyModel, INPUTS, type MeasuredStudy } from "./model";

export const checkOriginal = async (study: MeasuredStudy) => {
  const source = getStudyModel(study);
  const original = await check({ source, config: getStudyConfig(study, "original") });
  const invariant = study.kind === "performance" ? "WithinBudget" : "ResultMatches";
  if (original.status !== "invariant-violation" || original.violation?.name !== invariant)
    throw new TlaConfigError(`${study.slug} did not violate ${invariant} on the original results`);
  const states = original.violation.trace.map((step, index) =>
    [
      `State ${index + 1}: <${step.action ?? "Initial predicate"}>`,
      ...Object.entries(step.state).map((entry) => `/\\ ${entry[0]} = ${formatValue(entry[1])}`),
    ].join("\n"),
  );
  const failure = original.violation.trace.at(-1)?.state;
  const first =
    study.kind === "performance"
      ? INPUTS.performance[0]
      : study.samples.findIndex((sample) => sample[0] !== sample[1]) + 1;
  if ((study.kind === "performance" ? failure?.size : failure?.input) !== first)
    throw new TlaConfigError(`Unexpected first failure for ${study.slug}`);
  return {
    first,
    source,
    trace: `Error: Invariant ${original.violation.name} is violated.\n\n${states.join("\n\n")}`,
  };
};

export const verifyStudy = async (study: MeasuredStudy): Promise<void> => {
  const original = await checkOriginal(study);
  const proposed = await check({
    source: original.source,
    config: getStudyConfig(study, "proposed"),
  });
  const states =
    study.kind === "performance"
      ? INPUTS.performance.reduce((count, size) => count + size + 1, 0)
      : study.samples.length + 1;
  if (proposed.status !== "success" || proposed.distinctStates !== states)
    throw new TlaConfigError(`${study.slug} failed to check every input`);

  const proof = await prove({ source: original.source, cache: false });
  const obligations = proof.obligations.filter((obligation) => obligation.status !== "trivial");
  if (
    proof.missingProofCount !== 0 ||
    proof.omittedProofCount !== 0 ||
    obligations.length !== 1 ||
    obligations[0].status !== "proved"
  )
    throw new TlaConfigError(
      `Could not prove ${study.kind === "performance" ? "LessWork" : "Correct"} for ${study.slug}`,
    );
};
