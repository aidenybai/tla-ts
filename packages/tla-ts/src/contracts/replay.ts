import ts from "@typescript/typescript6";
import type { Violation } from "../check";
import { check } from "../parallel";
import { compile, type CompileOptions } from "../compile";
import { getPresent } from "../get-present";
import { getParentDirectory } from "../paths";
import { LOAD_TIME } from "../typescript/symbolic/heap";
import { applyFunction, formatValue, type Value } from "../values";
import { isOpaqueType } from "./domains";
import type { ContractFormulas } from "./contract-formula";
import { STANDARD_ERRORS } from "./lower";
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
  isClockStopped: boolean;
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

export type UseFiles = <Result>(
  files: ReadonlyMap<string, string>,
  use: (directory: string) => Promise<Result>,
) => Promise<Result>;

const HARNESS_NAME = "tla-ts-contract-harness.ts";

const ABSTRACT_NAME = "TlaTsContract.tla";

const CLOCK_NAME = "tla-ts-contract-clock.ts";

const STOPPED_CLOCK = `Date.now = () => ${LOAD_TIME};
Math.random = () => 0.5;
`;

const listErrorNames = (contractModule: ContractModule) => [
  ...STANDARD_ERRORS,
  ...contractModule.sourceFiles.flatMap((file) =>
    file.statements.flatMap((statement) =>
      ts.isClassDeclaration(statement) && statement.name !== undefined ? [statement.name.text] : [],
    ),
  ),
];

export const replayContracts = async (
  contractModule: ContractModule,
  formulas: ContractFormulas,
  useFiles: UseFiles | undefined,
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
  const isClockStopped = useFiles !== undefined;
  if (replayed.length === 0) return { names, skipped, states: 0, isClockStopped };
  const specification = createSpecification(contractModule, formulas, ghosts);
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
  const createHarness = (
    subjectPath: string,
  ) => `import * as subject from ${JSON.stringify(subjectPath)};
let contractDepth = 0;
let calls: readonly object[] = [];
let contractCall: object = { name: "", args: [], exit: {}, calls: [] };
const errorNames: readonly string[] = ${JSON.stringify(listErrorNames(contractModule))};
const getErrorName = (prototype: Error): string =>
  errorNames.includes(prototype.constructor.name)
    ? prototype.constructor.name
    : getErrorName(Object.getPrototypeOf(prototype));
const getErrorValue = (error: unknown) =>
  error instanceof Error ? getErrorName(Object.getPrototypeOf(error)) : error;
const run = (name: string, args: readonly unknown[], body: () => unknown) => {
  if (contractDepth === ${getCallLimit(replayed)}) return;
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
/** @refines ./${ABSTRACT_NAME} ContractSpec */
export const contract = () => ({ contractCall, contractDepth${variables.map((variable) => `, ${variable.name}: subject.${variable.exported}`).join("")} });
`;
  const steps = replayed.map((contract) => {
    const action = getPresent(specification.actions.find((found) => found.contract === contract));
    const args = action.bounds.map((bound) => getObserved(bound.source));
    return `contractCall'.name = "${contract.subject.name}" -> ${contract.definition.name}${args.length === 0 ? "" : `(${args.join(", ")})`}`;
  });
  const isInitChecked = init !== undefined && formulas.isReplayable(init.lambda.body, ghosts);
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
  const run = async (options: CompileOptions) => check({ ...(await compile(options)), workers: 1 });
  const packagedHarness = `import "./${CLOCK_NAME}";\n${createHarness(subjectFile.fileName)}`;
  const result =
    useFiles === undefined
      ? await run({
          source: createHarness(`./${baseName}`),
          fileName: `${directory}/${HARNESS_NAME}`,
          files: new Map([
            ...contractModule.sourceFiles.map((file) => [file.fileName, file.text] as const),
            [`${directory}/${ABSTRACT_NAME}`, abstract],
          ]),
        })
      : await useFiles(
          new Map([
            [HARNESS_NAME, packagedHarness],
            [CLOCK_NAME, STOPPED_CLOCK],
            [ABSTRACT_NAME, abstract],
          ]),
          (harnessDirectory) =>
            run({ source: packagedHarness, fileName: `${harnessDirectory}/${HARNESS_NAME}` }),
        );
  return {
    names,
    skipped,
    states: result.distinctStates,
    isClockStopped,
    counterexample:
      result.violation === undefined ? undefined : describeCounterexample(result.violation),
    problem: result.failure?.message,
  };
};
