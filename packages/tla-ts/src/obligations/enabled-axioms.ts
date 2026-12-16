import { TlapmBugError } from "../errors";
import {
  adjoin,
  adjoinAll,
  AT_NOWHERE,
  getCitedDefinition,
  getErrorNote,
  getFact,
  mapAccumulate,
  type Expr,
  type Hyp,
  type Scope,
  type Warn,
} from "./expression";
import { getDefineHyp, getStepDefinition, setDefinition, setExpression } from "./generate";
import { getContextLevel, getLevelInfo } from "./levels";
import { getStepName, type Proof, type Step } from "./proof";

// tlapm shares level with the enclosing proof, which an assertion overwrites.
interface CheckState {
  context: Hyp[];
  level: { value: number };
  stepLevels: Map<string, number>;
}

const DUMMY_FACT = getFact(AT_NOWHERE, "Visible", "Always", undefined);

const getTarget = (context: Hyp[], index: number, expression: Expr) =>
  expression.kind === "Ix" ? context[index - expression.index] : undefined;

// Deviation from tlapm: Aliases can select ENABLEDaxioms regardless of their declaration name.
const isDirective = (context: Hyp[], index: number, expression: Expr) => {
  if (expression.kind === "With") return expression.method.name === "enabledaxioms";
  const cited = getCitedDefinition(context, index, expression);
  if (!cited) return false;
  const definition = cited.definition;
  if (definition.kind === "Operator")
    return (
      cited.visibility === "Visible" &&
      definition.body.kind === "With" &&
      definition.body.method.name === "enabledaxioms"
    );
  if (definition.kind !== "Bpragma") return false;
  const args = expression.kind === "Apply" ? expression.args : undefined;
  for (let group = 0; group < definition.methods.length; group++) {
    const settings = definition.methods[group];
    let argumentIndex = 0;
    let isEnabled = false;
    for (let position = 0; position < settings.length; position++) {
      const setting = settings[position];
      if (setting.hint === "prover") {
        const value = setting.value.kind === "Default" ? args?.[argumentIndex] : setting.value;
        isEnabled = value?.kind === "String" && value.value === "enabledaxioms";
      }
      if (setting.value.kind === "Default") argumentIndex++;
    }
    if (isEnabled && argumentIndex === (args?.length ?? 0)) return true;
  }
  return false;
};

const visitTheorem = (context: Hyp[], proof: Proof, onWarning: Warn, isChecking: boolean) => {
  let isUsed = false;

  const getLevels = (innerContext: Hyp[], step: Extract<Step, { kind: "Assert" | "Suffices" }>) => {
    if (!isChecking) return { hyps: 0, sequent: 0 };
    const hyps = getContextLevel(adjoinAll(undefined, innerContext), step.sequent.context);
    return {
      hyps: hyps.level,
      sequent: Math.max(hyps.level, getLevelInfo(hyps.scope, step.sequent.active).level),
    };
  };

  const checkLeaf = (state: CheckState, innerProof: Proof, isOnly: boolean): Proof => {
    const innerContext = state.context;
    if (!isChecking && isUsed) return innerProof;
    const isFound =
      innerProof.method?.name === "enabledaxioms" ||
      innerContext.some(
        (hyp, index) =>
          hyp.kind === "Fact" &&
          (!isChecking || hyp.visibility === "Visible") &&
          isDirective(innerContext, index, hyp.expression),
      );
    if (!isChecking) {
      isUsed = isFound;
      return innerProof;
    }
    if (isOnly && !isFound) return { ...innerProof, isEnabledAxiomsSound: true };
    let scope: Scope | undefined;
    let level = 0;
    for (let index = 0; index < innerContext.length; index++) {
      const hyp = innerContext[index];
      const previous = scope;
      scope = adjoin(scope, hyp);
      if (hyp.kind !== "Fact" || hyp.visibility !== "Visible" || hyp.expression.kind === "At")
        continue;
      const target = getTarget(innerContext, index, hyp.expression);
      if (!target) {
        level = Math.max(level, getLevelInfo(previous, hyp.expression).level);
        continue;
      }
      if (!isOnly && target.kind === "Fact" && target.visibility === "Visible")
        throw new TlapmBugError();
      if (
        target.kind === "Defn" &&
        target.definition.kind === "Operator" &&
        target.visibility === "Visible"
      )
        level = Math.max(level, state.stepLevels.get(target.definition.name) ?? 0);
    }
    if (!isOnly) state.level.value = Math.max(state.level.value, level);
    if (!isFound || level <= 1) return { ...innerProof, isEnabledAxiomsSound: true };
    onWarning(
      getErrorNote(
        innerProof.location,
        "ENABLEDaxioms depends on assumption of expression level > 1",
      ),
    );
    return { ...innerProof, isEnabledAxiomsSound: false };
  };

  const visitStep = (state: CheckState, step: Step): [CheckState, Step] => {
    if (!step.step) throw new TlapmBugError();
    const name = getStepName(step.step);
    const stepLevels = new Map(state.stepLevels);
    stepLevels.delete(name);
    const definition = getStepDefinition(step, AT_NOWHERE, "Always");
    switch (step.kind) {
      case "Forget": {
        const count = state.context.length;
        const innerContext = state.context.map((hyp, index): Hyp =>
          hyp.kind === "Fact" && hyp.visibility === "Visible" && step.count + index < count
            ? { ...hyp, visibility: "Hidden" }
            : hyp,
        );
        return [{ ...state, stepLevels, context: innerContext }, step];
      }
      case "Hide": {
        const hidden = step.usable.defs.reduce(
          (current, def) => setDefinition("Hidden", current, def),
          state.context,
        );
        const innerContext = step.usable.facts.reduceRight(
          (current, fact) => setExpression(onWarning, "Hidden", fact, current),
          hidden,
        );
        return [{ ...state, stepLevels, context: innerContext }, step];
      }
      case "Assert": {
        const levels = getLevels(state.context, step);
        const proofLevel = { value: 0 };
        const innerProof = visitProof(
          {
            context: [
              ...state.context,
              ...step.sequent.context,
              DUMMY_FACT,
              definition,
              DUMMY_FACT,
            ],
            level: proofLevel,
            stepLevels: new Map(stepLevels).set(name, levels.hyps),
          },
          step.proof,
        );
        state.level.value =
          proofLevel.value < 2 ? proofLevel.value : Math.min(levels.sequent, proofLevel.value);
        return [
          {
            context: [...state.context, definition, DUMMY_FACT],
            level: state.level,
            stepLevels: stepLevels.set(name, state.level.value),
          },
          { ...step, proof: innerProof },
        ];
      }
      case "Suffices": {
        const levels = getLevels(state.context, step);
        state.level.value = levels.sequent;
        const proofLevel = { value: 0 };
        const innerProof = visitProof(
          {
            context: [...state.context, definition, DUMMY_FACT],
            level: proofLevel,
            stepLevels: new Map(stepLevels).set(name, levels.sequent),
          },
          step.proof,
        );
        return [
          {
            context: [
              ...state.context,
              ...step.sequent.context,
              DUMMY_FACT,
              definition,
              DUMMY_FACT,
            ],
            level: proofLevel,
            stepLevels: stepLevels.set(name, levels.hyps),
          },
          { ...step, proof: innerProof },
        ];
      }
      case "Use": {
        const facts = step.usable.facts;
        if (step.usable.defs.length === 0 && facts.length === 1) {
          const fact = getFact(facts[0], "Visible", "Always", facts[0].location);
          return [{ ...state, stepLevels, context: [...state.context, fact] }, step];
        }
        const innerContext = [...state.context, ...facts.map(() => DUMMY_FACT)];
        return [{ ...state, stepLevels: stepLevels.set(name, 1), context: innerContext }, step];
      }
      case "Define": {
        const innerContext = [...state.context, ...step.definitions.map(getDefineHyp)];
        return [{ ...state, stepLevels: stepLevels.set(name, 1), context: innerContext }, step];
      }
      default:
        throw new TlapmBugError();
    }
  };

  const visitProof = (state: CheckState, innerProof: Proof): Proof => {
    switch (innerProof.kind) {
      case "Omitted":
      case "Error":
        return innerProof;
      case "Obvious":
        return checkLeaf(state, innerProof, false);
      case "By":
        return checkLeaf(state, innerProof, innerProof.isOnly);
      case "Steps": {
        const [inner, steps] = mapAccumulate(state, innerProof.steps, visitStep);
        const qed = { ...innerProof.qed, proof: visitProof(inner, innerProof.qed.proof) };
        return { ...innerProof, steps, qed };
      }
    }
  };

  const visited = visitProof({ context, level: { value: 0 }, stepLevels: new Map() }, proof);
  return { isUsed, proof: visited };
};

export const checkEnabledAxioms = (context: Hyp[], proof: Proof, onWarning: Warn) =>
  visitTheorem(context, proof, onWarning, false).isUsed
    ? visitTheorem(context, proof, onWarning, true).proof
    : proof;
