import ts from "@typescript/typescript6";
import { TlaInvariantError, TlaTraceError } from "../errors";
import { check } from "../parallel";
import { formatObserved, isPlainObject } from "../observed-values";
import { formatString } from "../printer";
import { isTypeReference } from "../typescript/context";
import { isSetType } from "../typescript/proof-domains";
import { isTlaString } from "../typescript/spec/units";
import { createContractFormulas } from "./contract-formula";
import { createLowering } from "./lower";
import { getValueDomain, isOpaqueType, isVoidType } from "./domains";
import type { Contract, ContractModule } from "./program";
import { type Action, type Bound, createSpecification } from "./specification";

export interface ContractTraceReport {
  /** The first step that the contracts don't allow, with the reason and what the step recorded. */
  mismatch: { step: number; message: string; values: readonly string[] } | undefined;
  /** The invariant that the state of a step breaks. */
  violation: { step: number; name: string } | undefined;
  /** The formulas that need a value the trace leaves out. */
  skipped: readonly string[];
  /** The fields of the state that no code holds and that the trace leaves out, with what the contracts say about them. */
  omitted: readonly string[];
}

interface Refusal {
  step: number;
  name: string;
}

interface RecordedStep {
  action: Action | undefined;
  args: readonly unknown[];
  exit: string;
  /** The set that the recorded result has to be in, where the step holds one and its type is known. */
  returnDomain: string | undefined;
  calls: string;
  state: Record<string, unknown>;
  values: readonly string[];
}

const CALL_FIELDS = ["action", "args", "calls", "returns", "throws", "state"];

const isBigInt = (type: ts.Type) => (type.flags & ts.TypeFlags.BigIntLike) !== 0;

export const validateContractTrace = async (
  contractModule: ContractModule,
  trace: readonly Record<string, unknown>[],
): Promise<ContractTraceReport> => {
  if (trace.length === 0) {
    throw new TlaTraceError("The trace holds no steps, so it says nothing about the contracts");
  }
  const checker = contractModule.checker;
  const formulas = createContractFormulas(contractModule, createLowering(contractModule));
  const isWrapped = Object.keys(trace[0]).every((key) => key === "state" || key === "action");
  const firstState = isWrapped ? trace[0].state : trace[0];
  if (!isPlainObject(firstState)) {
    throw new TlaTraceError("Step 0 of the trace isn't an object of variables, or { state }");
  }
  const variables = contractModule.variables.filter(
    (variable) => variable.source !== undefined || Object.hasOwn(firstState, variable.field),
  );
  const ghosts = new Set(
    contractModule.variables.flatMap((variable) =>
      variables.includes(variable) ? [] : [variable.field],
    ),
  );
  const specify = (isComparingKinds: boolean) =>
    createSpecification(contractModule, formulas, {
      erasedGhosts: ghosts,
      isTraced: true,
      isComparingKinds,
    });
  const specification = specify(false);

  const formatValue = (value: unknown, type: ts.Type | undefined, place: string): string => {
    const isOpaque = type === undefined || isOpaqueType(type);
    const isList = !isOpaque && (checker.isArrayLikeType(type) || isSetType(checker, type));
    const isObject = !isOpaque && !isList && (type.flags & ts.TypeFlags.Object) !== 0;
    const isEmptyObject = isPlainObject(value) && Object.keys(value).length === 0;
    const isAmbiguous =
      (value === "undefined" && (isOpaque || isVoidType(type))) ||
      (isEmptyObject && !isObject) ||
      (Array.isArray(value) && value.length === 0 && isObject) ||
      (typeof value === "number" && !isOpaque && isBigInt(type));
    if (isAmbiguous && isOpaque) {
      throw new TlaTraceError(
        `${place} holds ${formatObserved(value)}, which a contract can't tell from ${isEmptyObject ? "[]" : "undefined"}`,
      );
    }
    if (isAmbiguous) return formatString(formatObserved(value));
    if (value === undefined) return '"undefined"';
    if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
    if (typeof value === "number" && Number.isSafeInteger(value)) return `(${value})`;
    if (typeof value === "string") {
      if (type !== undefined && isBigInt(type) && /^-?\d+n$/.test(value)) {
        return `(${value.slice(0, -1)})`;
      }
      if (isTlaString(value)) return formatString(value);
    }
    if (Array.isArray(value)) {
      const elements =
        type !== undefined && isTypeReference(type) ? checker.getTypeArguments(type) : [];
      const isTuple = type !== undefined && checker.isTupleType(type);
      const parts = value
        .map((element, index) => formatValue(element, elements[isTuple ? index : 0], place))
        .join(", ");
      return type !== undefined && isSetType(checker, type) ? `{${parts}}` : `<<${parts}>>`;
    }
    if (isPlainObject(value)) {
      const parts = Object.entries(value).map((entry) => {
        const property = type?.getProperty(entry[0]);
        const held = property === undefined ? undefined : checker.getTypeOfSymbol(property);
        return `(${formatValue(entry[0], checker.getStringType(), place)} :> ${formatValue(entry[1], held, place)})`;
      });
      return parts.length === 0 ? "<<>>" : `(${parts.join(" @@ ")})`;
    }
    throw new TlaTraceError(
      `${place} holds ${formatObserved(value)}, and contracts are over integers, booleans, strings of ASCII, arrays and objects`,
    );
  };
  const formatExit = (
    recorded: Record<string, unknown>,
    type: ts.Type | undefined,
    place: string,
  ) => {
    if (Object.hasOwn(recorded, "throws")) {
      if (Object.hasOwn(recorded, "returns")) {
        throw new TlaTraceError(`${place} holds both returns and throws`);
      }
      return `[ok |-> FALSE, error |-> ${formatValue(recorded.throws, undefined, place)}]`;
    }
    return `[ok |-> TRUE, value |-> ${formatValue(recorded.returns, type, place)}]`;
  };
  const readState = (state: unknown, index: number) => {
    if (!isPlainObject(state)) {
      throw new TlaTraceError(`Step ${index} of the trace holds no state, an object of variables`);
    }
    const names = variables.map((variable) => variable.field);
    const unknown = Object.keys(state).find((name) => !names.includes(name));
    if (unknown !== undefined) {
      throw new TlaTraceError(
        `Step ${index} of the trace holds ${JSON.stringify(unknown)}, which isn't a variable of the contracts. Their variables are ${names.join(", ")}.`,
      );
    }
    const missing = names.find((name) => !Object.hasOwn(state, name));
    if (missing !== undefined) {
      throw new TlaTraceError(
        `Step ${index} of the trace leaves out ${missing}. A contract compares the whole state before a call with the one after it, so each step holds every variable: ${names.join(", ")}.`,
      );
    }
    return state;
  };
  const getValues = (state: Record<string, unknown>) =>
    Object.entries(state).map((entry) => `${entry[0]} = ${formatObserved(entry[1])}`);
  const findAction = (name: unknown, index: number) => {
    const found = specification.actions.find(
      (action) => action.contract.subject.name === name || action.contract.definition.name === name,
    );
    if (found !== undefined) return found;
    const names = specification.actions.map((action) => action.contract.subject.name).join(", ");
    throw new TlaTraceError(
      name === undefined
        ? `Step ${index} of the trace names no call. A step after the first is { action, args, state }, whose action is one of ${names}.`
        : `Step ${index} of the trace names the call ${JSON.stringify(name)}, which has no contract. The calls with one are ${names}.`,
    );
  };
  const checkReplayable = (contract: Contract, index: number) => {
    if (
      formulas.isReplayable(contract.definition.lambda.body, ghosts) &&
      formulas.get(contract).callbacks.size <= 1
    ) {
      return;
    }
    throw new TlaTraceError(
      ghosts.size === 0
        ? `tla-ts can't evaluate the contract of ${contract.subject.name}, which step ${index} of the trace calls`
        : `tla-ts can't evaluate the contract of ${contract.subject.name}, which step ${index} of the trace calls, without ${[...ghosts].join(", ")}. Add ${ghosts.size === 1 ? "it" : "them"} to each state of the trace.`,
    );
  };
  const readCall = (step: Record<string, unknown>, index: number): RecordedStep => {
    const place = `Step ${index} of the trace`;
    const action = findAction(step.action, index);
    const unknown = Object.keys(step).find((key) => !CALL_FIELDS.includes(key));
    if (unknown !== undefined) {
      throw new TlaTraceError(
        `${place} holds ${JSON.stringify(unknown)}. A step after the first is { action, args, state }, with returns, throws or calls where the call has them.`,
      );
    }
    const contract = action.contract;
    checkReplayable(contract, index);
    const name = contract.subject.name;
    const args = step.args ?? [];
    const parameters = contract.subject.node.parameters;
    if (!Array.isArray(args) || args.length !== parameters.length) {
      throw new TlaTraceError(
        `${place} calls ${name} with ${Array.isArray(args) ? args.length : "no list of"} arguments, and it takes ${parameters.length}. List them in args, with null for a function.`,
      );
    }
    const signature = checker.getSignatureFromDeclaration(contract.subject.node);
    const returned =
      signature === undefined ? undefined : checker.getReturnTypeOfSignature(signature);
    const isExitRead = action.bounds.some(
      (bound) => bound.source.kind === "ok" || bound.source.kind === "value",
    );
    const isExitRecorded = Object.hasOwn(step, "returns") || Object.hasOwn(step, "throws");
    const isVoid = returned !== undefined && isVoidType(returned);
    if (isExitRead && !isExitRecorded && !isVoid) {
      throw new TlaTraceError(
        `${place} doesn't say how ${name} ended, which its contract reads. Add returns with its result, or throws with the name of the error's class.`,
      );
    }
    const isCalling = action.bounds.some((bound) => bound.source.kind === "calls");
    if (isCalling && !Array.isArray(step.calls)) {
      throw new TlaTraceError(
        `${place} doesn't say how ${name} called its function. Add calls, a list of { args, returns } or { args, throws }.`,
      );
    }
    const calls: unknown[] = Array.isArray(step.calls) ? step.calls : [];
    return {
      action,
      args,
      exit: formatExit(step, returned, place),
      returnDomain:
        returned === undefined || !Object.hasOwn(step, "returns")
          ? undefined
          : getValueDomain(checker, returned, contract.subject.node),
      calls: `<<${calls
        .map((call) => {
          if (!isPlainObject(call)) {
            throw new TlaTraceError(`${place} holds a call that isn't { args, returns }`);
          }
          return `[args |-> ${formatValue(call.args ?? [], undefined, place)}, exit |-> ${formatExit(call, undefined, place)}]`;
        })
        .join(", ")}>>`,
      state: readState(step.state, index),
      values: [
        `${name}(${args.map(formatObserved).join(", ")})${Object.hasOwn(step, "throws") ? ` throws ${String(step.throws)}` : isExitRecorded ? ` returns ${formatObserved(step.returns)}` : ""}`,
        ...getValues(readState(step.state, index)),
      ],
    };
  };
  if (isWrapped && trace[0].action !== undefined) {
    throw new TlaTraceError(
      "Step 0 of the trace names a call, but no call reaches the first state",
    );
  }
  const steps = trace.map((step, index): RecordedStep =>
    index === 0
      ? {
          action: undefined,
          args: [],
          exit: "",
          returnDomain: undefined,
          calls: "",
          state: readState(firstState, 0),
          values: getValues(firstState),
        }
      : readCall(step, index),
  );

  const getBoundText = (bound: Bound, step: RecordedStep, index: number) => {
    const source = bound.source;
    if (source.kind === "calls") return step.calls;
    if (source.kind !== "argument") return `${step.exit}.${source.kind}`;
    const contract = step.action?.contract;
    const callbacks = contract === undefined ? undefined : formulas.get(contract).callbacks;
    const position = step.args.flatMap((_value, argument) =>
      callbacks?.has(argument) === true ? [] : [argument],
    )[source.position - 1];
    const parameter = contract?.subject.node.parameters[position];
    return formatValue(
      step.args[position],
      parameter === undefined ? undefined : checker.getTypeAtLocation(parameter),
      `Step ${index} of the trace`,
    );
  };
  const selectStep = (texts: readonly string[], step: string) =>
    `CASE ${texts.map((text, index) => `${step} = ${index} -> ${text}`).join(" [] ")}`;
  const boundTexts = steps.map((step, index) =>
    (step.action?.bounds ?? []).map((bound) => getBoundText(bound, step, index)),
  );
  const typeTexts = steps.map((step, index) => {
    const texts = (step.action?.bounds ?? []).flatMap((bound, position) =>
      bound.domain === undefined || bound.source.kind === "value"
        ? []
        : [`${boundTexts[index][position]} \\in ${bound.domain}`],
    );
    if (step.returnDomain !== undefined) {
      texts.push(`${step.exit}.value \\in ${step.returnDomain}`);
    }
    return texts.length === 0 ? "TRUE" : texts.join(" /\\ ");
  });
  const callTexts = steps.map((step, index) =>
    step.action === undefined
      ? "TRUE"
      : `${step.action.contract.definition.name}${boundTexts[index].length === 0 ? "" : `(${boundTexts[index].join(", ")})`}`,
  );
  const isEvaluable = (formula: (typeof contractModule.invariants)[number]) =>
    formulas.isReplayable(formula.lambda.body, ghosts);
  const init = contractModule.init;
  const invariants = contractModule.invariants.filter(isEvaluable);
  const skipped = [...(init === undefined ? [] : [init]), ...contractModule.invariants]
    .filter((formula) => !isEvaluable(formula))
    .map((formula) => formula.name);
  const names = variables.map((variable) => variable.name);
  const getAssigned = (step: string, mark: string) =>
    variables
      .map(
        (variable) =>
          `\n  /\\ ${variable.name}${mark} = (${selectStep(
            steps.map((recorded, index) =>
              formatValue(
                recorded.state[variable.field],
                variable.type,
                `The variable ${variable.field} in step ${index} of the trace`,
              ),
            ),
            step,
          )})`,
      )
      .join("");
  const formatSource = (definitions: string) => `---- MODULE TlaTsContractTrace ----
EXTENDS Integers, Sequences, FiniteSets, TLC
VARIABLES ${["contractStep", ...names].join(", ")}

${definitions}

ContractTypes == ${names.length === 0 ? "" : `${contractModule.generated.typeOk} /\\ `}(${selectStep(typeTexts, "contractStep")})
ContractStart == contractStep = 0 => ${init === undefined || !isEvaluable(init) ? "TRUE" : init.name}
ContractCall == ${selectStep(callTexts, "contractStep'")}
ContractCalls == [][ContractCall]_contractStep
ContractInit ==
  /\\ contractStep = 0${getAssigned("contractStep", "")}
ContractNext ==
  /\\ contractStep < ${steps.length - 1}
  /\\ contractStep' = contractStep + 1${getAssigned("contractStep'", "'")}
====
`;
  const checkFormulas = async (
    config: string,
    definitions = specification.definitions,
  ): Promise<Refusal | undefined> => {
    const result = await check({
      source: formatSource(definitions),
      config: `INIT ContractInit\nNEXT ContractNext\nCHECK_DEADLOCK FALSE\n${config}`,
      workers: 1,
    });
    if (result.failure !== undefined) {
      const step = Math.max(result.failure.trace.length - 1, 0);
      if (result.failure.message.includes("ContractTypes")) return { step, name: "ContractTypes" };
      const comparing = specify(true).definitions;
      if (comparing !== definitions) return checkFormulas(config, comparing);
      throw new TlaTraceError(
        `tla-ts can't evaluate the contracts at step ${step} of the trace: ${result.failure.message}`,
      );
    }
    return result.violation === undefined
      ? undefined
      : { step: result.violation.trace.length - 1, name: result.violation.name };
  };
  const refused = await checkFormulas(
    "INVARIANTS ContractTypes ContractStart\nPROPERTY ContractCalls\n",
  );
  const broken =
    invariants.length === 0
      ? undefined
      : await checkFormulas(
          `INVARIANTS ${invariants.map((invariant) => invariant.name).join(" ")}\n`,
        );
  const isBrokenFirst =
    broken !== undefined && (refused === undefined || broken.step < refused.step);
  if (refused === undefined || isBrokenFirst)
    return { mismatch: undefined, violation: broken, skipped, omitted: [...ghosts] };
  const step = refused.step;
  const called = steps[step].action?.contract.subject.name;
  const messages = new Map([
    ["ContractTypes", `Step ${step} of the trace holds a value that its type doesn't have`],
    ["ContractStart", `${init?.name} doesn't allow step 0 of the trace`],
    [
      "ContractCalls",
      `The contract of ${called} doesn't allow the call from step ${step - 1} of the trace to step ${step}`,
    ],
  ]);
  const message = messages.get(refused.name);
  if (message === undefined) throw new TlaInvariantError(`No check is named ${refused.name}`);
  return {
    mismatch: { step, message, values: steps[step].values },
    violation: undefined,
    skipped,
    omitted: [...ghosts],
  };
};
