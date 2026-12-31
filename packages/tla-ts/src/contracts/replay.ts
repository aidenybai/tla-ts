import type { CheckResult, Violation } from "../check";
import { check } from "../parallel";
import { compileProgram } from "../compile";
import { getPresent } from "../get-present";
import { getParentDirectory } from "../paths";
import { applyFunction, formatValue, type Value } from "../values";
import { isOpaqueType } from "./domains";
import type { ContractFormulas } from "./contract-formula";
import type { Contract, ContractModule } from "./program";
import { type BoundSource, createSpecification } from "./specification";

interface Counterexample {
  owner: string;
  text: string;
}

export interface Replay {
  names: readonly string[];
  skipped: readonly string[];
  states: number;
  counterexample?: Counterexample;
  problem?: string;
}

const getCallLimit = (contracts: readonly Contract[]) =>
  contracts.some((contract) => contract.subject.isWriting) ? 2 : 1;

const HARNESS_VARIABLES = ["contractCall", "contractDepth"];

const describeValue = (value: Value) => formatValue(value).replace(/\s+/g, " ");

const describeExit = (exit: Value) => {
  const isReturned = describeValue(applyFunction(exit, "ok")) === "TRUE";
  const value = describeValue(applyFunction(exit, isReturned ? "value" : "error"));
  return `${isReturned ? "returns" : "throws"} ${value.replace(/^"undefined"$/, "undefined")}`;
};

const describeCounterexample = (violation: Violation): Counterexample => {
  const calls = violation.trace.flatMap((step) => {
    if (step.state === undefined) return [];
    const call = step.state.contractCall;
    const getField = (name: string) => describeValue(applyFunction(call, name));
    const name = getField("name").slice(1, -1);
    return name === ""
      ? []
      : [
          {
            name,
            text: `${name}(${getField("args").slice(2, -2).trim()}) ${describeExit(applyFunction(call, "exit"))}`,
          },
        ];
  });
  const last = calls.at(-1);
  return last === undefined
    ? { owner: "init", text: "the module starts" }
    : { owner: last.name, text: calls.map((call) => call.text).join(", then ") };
};

const getObserved = (source: BoundSource) => {
  if (source.kind === "calls") return "contractCall'.calls";
  return source.kind === "argument"
    ? `contractCall'.args[${source.position}]`
    : `contractCall'.exit.${source.kind}`;
};

export const replayContracts = async (
  contractModule: ContractModule,
  formulas: ContractFormulas,
): Promise<Replay> => {
  const checker = contractModule.checker;
  const subjectFile = contractModule.subjectFile;
  const init = contractModule.init;
  const contracts = [...contractModule.contracts.values()];
  const ghosts = new Set(
    contractModule.variables.flatMap((variable) =>
      variable.source === undefined ? [variable.field] : [],
    ),
  );
  const canReplay = (contract: Contract) =>
    formulas.isReplayable(contract.definition.lambda.body, ghosts) &&
    formulas.get(contract).callbacks.size <= 1 &&
    (!contract.subject.isWriting || formulas.get(contract).preconditions.length === 0);
  const replayed = contracts.filter(canReplay);
  const names = replayed.map((contract) => contract.subject.name);
  const skipped = contracts
    .map((contract) => contract.subject.name)
    .filter((name) => !names.includes(name));
  if (replayed.length === 0) return { names, skipped, states: 0 };
  const specify = (isComparingKinds: boolean) =>
    createSpecification(contractModule, formulas, { erasedGhosts: ghosts, isComparingKinds });
  const specification = specify(false);
  const variables = contractModule.variables.flatMap((variable) =>
    variable.source === undefined
      ? []
      : [{ name: variable.name, exported: variable.source.name.getText() }],
  );
  const baseName = subjectFile.fileName.slice(subjectFile.fileName.lastIndexOf("/") + 1);
  const wrappers = replayed.map((contract, contractIndex) => {
    const name = contract.subject.name;
    const node = contract.subject.node;
    const parameters = node.parameters.map((parameter, index) => {
      const signature = checker.getTypeAtLocation(parameter).getCallSignatures().at(0);
      const type = `Parameters<typeof subject.${name}>[${index}]`;
      return signature === undefined
        ? { name: `argument${index}`, declared: `argument${index}: ${type}`, isCallback: false }
        : {
            name: "callback",
            declared: `isReturning: boolean, answer: ${isOpaqueType(signature.getReturnType()) ? "number" : `ReturnType<${type}>`}`,
            isCallback: true,
          };
    });
    const callback = parameters.some((parameter) => parameter.isCallback)
      ? `
  const callback = (...args: readonly unknown[]) => {
    calls = [{ args, exit: isReturning ? { ok: true, value: answer } : { ok: false, error: answer } }];
    if (!isReturning) throw answer;
    return answer;
  };`
      : "";
    const args = parameters.filter((parameter) => !parameter.isCallback);
    return `export const call${contractIndex} = (${parameters.map((parameter) => parameter.declared).join(", ")}) => {${callback}
  run("${name}", [${args.map((parameter) => parameter.name).join(", ")}], () => subject.${name}(${parameters.map((parameter) => parameter.name).join(", ")}));
};`;
  });
  const callLimit = getCallLimit(replayed);
  const hasSecondCall = callLimit > 1;
  const mergeCalls = hasSecondCall
    ? `const forgetCall = () => {
  contractCall = {};
};
/** @tla$view after */
export const contractView = () => forgetCall();`
    : "";
  const harness = `import * as subject from "./${baseName}";
let contractDepth = 0;
let calls: readonly object[] = [];
let contractCall: object = { name: "", args: [], exit: {}, calls: [] };
const getErrorValue = (error: unknown) => (error instanceof Error ? error.constructor.name : error);
const run = (name: string, args: readonly unknown[], body: () => unknown) => {
  contractDepth += 1;
  let exit: object;
  try {
    const value = body();
    exit = { ok: true, value: value === undefined ? "undefined" : value };
  } catch (error) {
    exit = { ok: false, error: getErrorValue(error) };
  }
  contractCall = { name, args, exit, calls };
  calls = [];
};
${wrappers.join("\n")}
${mergeCalls}
/** @tla$constraint */
export const contractLimit = () => contractDepth < ${callLimit};
/** @tla$refines ./TlaTsContract.tla ContractSpec */
export const contract = () => ({ contractCall, contractDepth${variables.map((variable) => `, ${variable.name}: subject.${variable.exported}`).join("")} });
`;
  const steps = replayed.map((contract) => {
    const action = getPresent(specification.actions.find((found) => found.contract === contract));
    const args = action.bounds.map((bound) => getObserved(bound.source));
    return `contractCall'.name = "${contract.subject.name}" -> ${contract.definition.name}${args.length === 0 ? "" : `(${args.join(", ")})`}`;
  });
  const isInitChecked = init !== undefined && formulas.isReplayable(init.lambda.body, ghosts);
  const formatAbstract = (definitions: string) => `---- MODULE TlaTsContract ----
EXTENDS Integers, Sequences, FiniteSets
VARIABLES ${[...HARNESS_VARIABLES, ...variables.map((variable) => variable.name)].join(", ")}

${definitions}

ContractInit == ${isInitChecked ? init.name : "TRUE"}
ContractNext == CASE ${steps.join("\n  [] ")}
ContractSpec == ContractInit /\\ [][ContractNext]_contractDepth
====
`;
  const directory = getParentDirectory(subjectFile.fileName);
  const fileName = `${directory}/tla-ts-contract-harness.ts`;
  const checkDefinitions = async (definitions: string): Promise<CheckResult> => {
    const compiled = await compileProgram(
      {
        source: harness,
        fileName,
        files: new Map([
          ...contractModule.sourceFiles.map((file) => [file.fileName, file.text] as const),
          [`${directory}/TlaTsContract.tla`, formatAbstract(definitions)],
        ]),
      },
      { isLowerable: !hasSecondCall },
    );
    const checked = await check({ ...compiled, workers: 1 });
    if (checked.failure === undefined) return checked;
    const comparing = specify(true).definitions;
    return comparing === definitions ? checked : checkDefinitions(comparing);
  };
  const result = await checkDefinitions(specification.definitions);
  return {
    names,
    skipped,
    states: result.generatedStates,
    counterexample:
      result.violation === undefined ? undefined : describeCounterexample(result.violation),
    problem: result.failure?.message,
  };
};
