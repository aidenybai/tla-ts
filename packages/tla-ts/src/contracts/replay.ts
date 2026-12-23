import type { Violation } from "../check";
import { check } from "../parallel";
import { compile } from "../compile";
import { getParentDirectory } from "../paths";
import { getAnd, simple, TRUE } from "../typescript/proof-values";
import { applyFunction, formatValue, type Value } from "../values";
import { isOpaqueType } from "./domains";
import { getRequirements } from "./execute";
import { getImplication, type Lowering } from "./lower";
import type { Contract, ContractModule } from "./program";
import { createSpecification, isReplayable } from "./specification";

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
            text: `${name}(${getField("args").slice(2, -2).trim()}) ${getField("completion") === '"throw"' ? "throws" : "returns"} ${getField("result").replace(/^"undefined"$/, "undefined")}`,
          },
        ];
  });
  const last = calls.at(-1);
  return last === undefined
    ? { owner: "init", text: "the module starts" }
    : { owner: last.name, text: calls.map((call) => call.text).join(", then ") };
};

export const replayContracts = async (
  contractModule: ContractModule,
  lowering: Lowering,
): Promise<Replay> => {
  const checker = contractModule.checker;
  const subjectFile = contractModule.subjectFile;
  const init = contractModule.init;
  const contracts = [...contractModule.contracts.values()];
  const canReplay = (contract: Contract) =>
    isReplayable(contractModule, lowering, contract.formula) &&
    (!contract.subject.isWriting || getRequirements(contract, lowering).length === 0);
  const replayed = contracts.filter(canReplay);
  const names = replayed.map((contract) => contract.subject.name);
  const skipped = contracts
    .map((contract) => contract.subject.name)
    .filter((name) => !names.includes(name));
  if (replayed.length === 0) return { names, skipped, states: 0 };
  const specification = createSpecification(contractModule, lowering, true);
  const variables = contractModule.variables.filter((variable) => !variable.isGhost);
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
            declared: `kind: "return" | "throw", answer: ${isOpaqueType(signature.getReturnType()) ? "number" : `ReturnType<${type}>`}`,
            isCallback: true,
          };
    });
    const callback = parameters.some((parameter) => parameter.isCallback)
      ? `
  const callback = (...args: readonly unknown[]) => {
    called = args;
    outcome = kind;
    reply = answer;
    if (kind === "throw") throw answer;
    return answer;
  };`
      : "";
    const args = parameters.filter((parameter) => !parameter.isCallback);
    return `export const call${contractIndex} = (${parameters.map((parameter) => parameter.declared).join(", ")}) => {${callback}
  run("${name}", [${args.map((parameter) => parameter.name).join(", ")}], () => subject.${name}(${parameters.map((parameter) => parameter.name).join(", ")}));
};`;
  });
  const harness = `import * as subject from "./${baseName}";
let contractDepth = 0;
let called: readonly unknown[] = [];
let outcome = "none";
let reply: unknown = 0;
let contractCall: object = { name: "", args: [], completion: "", result: "", called: [], outcome: "", reply: 0 };
const getErrorValue = (error: unknown) => (error instanceof Error ? error.constructor.name : error);
const run = (name: string, args: readonly unknown[], body: () => unknown) => {
  if (contractDepth === ${getCallLimit(replayed)}) return;
  contractDepth += 1;
  let completion = "return";
  let result: unknown;
  try {
    result = body();
  } catch (error) {
    completion = "throw";
    result = getErrorValue(error);
  }
  contractCall = { name, args, completion, result: result === undefined ? "undefined" : result, called, outcome, reply };
  called = [];
  outcome = "none";
  reply = 0;
};
${wrappers.join("\n")}
/** @refines ./TlaTsContract.tla ContractSpec */
export const contract = () => ({ contractCall, contractDepth${variables.map((variable) => `, ${variable.name}: subject.${variable.symbol.name}`).join("")} });
`;
  const steps = replayed.map((contract) => {
    const action = specification.actions.find((found) => found.contract === contract);
    let argumentCount = 0;
    const args = (action?.bounds ?? []).map((bound) => {
      if (["completion", "result", "called", "outcome", "reply"].includes(bound.name)) {
        return `contractCall'.${bound.name}`;
      }
      argumentCount += 1;
      return `contractCall'.args[${argumentCount}]`;
    });
    const isThrowing = args.includes("contractCall'.completion");
    const requirement = getRequirements(contract, lowering).reduce(
      (joined, node) =>
        getAnd(
          joined,
          lowering.lower(node, {
            kind: "formula",
            state: new Map(variables.map((variable) => [variable.symbol, simple(variable.name)])),
            locals: lowering.bindParameters(
              contract.formula.node.parameters,
              contract.formula.node.parameters.map((_parameter, index) => simple(args[index])),
            ),
            names: contractModule.createLocalNames(),
          }),
        ),
      TRUE,
    );
    const step = `${isThrowing ? "" : `contractCall'.completion = "return" /\\ `}${contract.formula.name}${args.length === 0 ? "" : `(${args.join(", ")})`}`;
    return `contractCall'.name = "${contract.subject.name}" -> ${getImplication(requirement, { text: `(${step})`, precedence: 0 }).text}`;
  });
  const isInitChecked = init !== undefined && isReplayable(contractModule, lowering, init);
  const abstract = `---- MODULE TlaTsContract ----
EXTENDS Integers, Sequences, FiniteSets
VARIABLES ${[...HARNESS_VARIABLES, ...variables.map((variable) => variable.name)].join(", ")}

${specification.definitions}

ContractInit == ${isInitChecked ? init.name : "TRUE"}
ContractNext == CASE ${steps.join("\n  [] ")}
ContractSpec == ContractInit /\\ [][ContractNext]_contractDepth
====
`;
  const directory = getParentDirectory(subjectFile.fileName);
  const fileName = `${directory}/tla-ts-contract-harness.ts`;
  const compiled = await compile({
    source: harness,
    fileName,
    files: new Map([
      ...contractModule.sourceFiles.map((file) => [file.fileName, file.text] as const),
      [`${directory}/TlaTsContract.tla`, abstract],
    ]),
  });
  const result = await check({ ...compiled, workers: 1 });
  return {
    names,
    skipped,
    states: result.distinctStates,
    counterexample:
      result.violation === undefined ? undefined : describeCounterexample(result.violation),
    problem: result.failure?.message,
  };
};
