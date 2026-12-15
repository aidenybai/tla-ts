import { check, formatValue, prove } from "../../tla-ts/src";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { getWorkConfig, getWorkModel, INPUT_SIZES, type PerformanceStudy } from "./model";

export const checkOriginalWork = async (study: PerformanceStudy) => {
  const source = getWorkModel(study);
  const original = await check({ source, config: getWorkConfig(study, "original") });
  if (original.status !== "invariant-violation" || original.violation?.name !== "WithinBudget")
    throw new TlaConfigError(`${study.slug} did not violate WithinBudget on the original counts`);
  const states = original.violation.trace.map((step, index) =>
    [
      `State ${index + 1}: <${step.action ?? "Initial predicate"}>`,
      ...Object.entries(step.state).map((entry) => `/\\ ${entry[0]} = ${formatValue(entry[1])}`),
    ].join("\n"),
  );
  if (original.violation.trace.at(-1)?.state.size !== INPUT_SIZES[0])
    throw new TlaConfigError(`Unexpected first failure size for ${study.slug}`);
  return {
    source,
    trace: `Error: Invariant ${original.violation.name} is violated.\n\n${states.join("\n\n")}`,
  };
};

export const verifyWorkModel = async (study: PerformanceStudy): Promise<void> => {
  const original = await checkOriginalWork(study);
  const proposed = await check({
    source: original.source,
    config: getWorkConfig(study, "proposed"),
  });
  const states = INPUT_SIZES.reduce((count, size) => count + size + 1, 0);
  if (proposed.status !== "success" || proposed.distinctStates !== states)
    throw new TlaConfigError(`${study.slug} failed to check the counts at every input size`);

  const proof = await prove({ source: original.source });
  if (
    proof.missingProofCount !== 0 ||
    proof.omittedProofCount !== 0 ||
    proof.obligations.length !== 1 ||
    proof.obligations[0].status !== "proved"
  )
    throw new TlaConfigError(`Could not prove LessWork for ${study.slug}`);
};
