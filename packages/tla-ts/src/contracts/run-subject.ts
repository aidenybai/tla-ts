import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { getHelpers, PROOF_NAMES, type Definition } from "../typescript/proof-module";
import { atom, simple } from "../typescript/proof-values";
import { formatReading, isSameReading, type Reading } from "../typescript/symbolic/readings";
import { formatObservation, type FunctionRun, runProgram } from "../typescript/symbolic/proof";
import { createEscapeGuard } from "./escapes";
import type { ContractRun } from "./execute";
import { getKnownTuple, type Term } from "./lower";
import type { SpecProgram } from "./program";
import { getFunctionNode, type ModuleFunction, type Subject } from "./subject";

export interface SubjectRuns {
  subject: Subject;
  loaded: ReadonlyMap<string, Term>;
  isLoadFixed: boolean;
  helpers: readonly Definition[];
  runs: ReadonlyMap<ts.Symbol, readonly ContractRun[]>;
}

const getTerm = (reading: Reading): Term =>
  reading.kind === "scalar"
    ? reading.value
    : reading.kind === "list"
      ? getKnownTuple(reading.elements.map(getTerm))
      : reading.kind === "record"
        ? atom(formatReading(reading))
        : simple(reading.name);

const isPlainReading = (reading: Reading): boolean =>
  reading.kind === "scalar" ||
  (reading.kind === "list" && reading.elements.every(isPlainReading)) ||
  (reading.kind === "record" && [...reading.fields.values()].every(isPlainReading));

const getTerms = (
  readings: ReadonlyMap<string, Reading>,
  state: ReadonlyMap<string, ts.VariableDeclaration>,
) =>
  new Map(
    Array.from(state, (entry) => [
      entry[1].name.getText(),
      getTerm(getPresent(readings.get(entry[0]))),
    ]),
  );

export const runSubject = (program: SpecProgram, subjectFile: ts.SourceFile): SubjectRuns => {
  const checker = program.checker;
  const functions = new Map<string, Omit<ModuleFunction, "isWriting">>();
  const values = new Map<string, ts.VariableDeclaration>();
  const unfollowed = new Map<string, ts.Declaration>();
  for (const exported of checker.getExportsOfModule(
    getPresent(checker.getSymbolAtLocation(subjectFile)),
  )) {
    const symbol =
      (exported.flags & ts.SymbolFlags.Alias) === 0 ? exported : checker.getAliasedSymbol(exported);
    const declaration = symbol.valueDeclaration;
    if (declaration === undefined || declaration.getSourceFile().isDeclarationFile) continue;
    if (declaration.getSourceFile() !== subjectFile) {
      unfollowed.set(exported.name, declaration);
      continue;
    }
    const node = ts.isFunctionDeclaration(declaration)
      ? declaration
      : ts.isVariableDeclaration(declaration)
        ? getFunctionNode(declaration.initializer)
        : undefined;
    if (node !== undefined) {
      functions.set(exported.name, { symbol, name: symbol.name, node, isExported: true });
    } else if (
      ts.isVariableDeclaration(declaration) &&
      checker.getTypeAtLocation(declaration).getCallSignatures().length === 0
    ) {
      values.set(exported.name, declaration);
    } else unfollowed.set(exported.name, declaration);
  }
  const projectFiles = new Set(program.sourceFiles.map((file) => file.fileName));
  const definedNames = Array.from(
    program.main.definitions.values(),
    (definition) => definition.name,
  );
  const ran = runProgram(
    { source: subjectFile.text, fileName: subjectFile.fileName },
    {
      reservedNames: new Set([...definedNames, ...PROOF_NAMES]),
      exports: [...values.keys()],
      isProjectFile: (fileName) => projectFiles.has(fileName),
    },
  );
  const guard = createEscapeGuard(program);
  for (const declaration of unfollowed.values()) guard.checkExport(declaration);
  for (const [name, declaration] of values) {
    if (!isPlainReading(getPresent(ran.loaded.get(name)))) guard.checkExport(declaration);
  }
  for (const [name, moduleFunction] of functions) {
    if (getPresent(ran.functions.get(name)).some((run) => run.isFunctionGiven)) {
      guard.checkResult(moduleFunction.node);
    }
  }
  guard.checkProperties(
    new Set(Array.from(functions.values(), (moduleFunction) => moduleFunction.symbol)),
  );
  const state = new Map(
    [...values].filter(
      (entry) =>
        (ts.getCombinedNodeFlags(entry[1]) & ts.NodeFlags.Const) === 0 || ran.changed.has(entry[0]),
    ),
  );
  const isWriting = (run: FunctionRun) =>
    [...state.keys()].some(
      (name) => !isSameReading(getPresent(run.before.get(name)), getPresent(run.after.get(name))),
    );
  for (const [name, runs] of ran.functions) {
    if (functions.has(name) || !runs.some(isWriting)) continue;
    throw new TlaTypeScriptError(
      `Declare ${name} as a function in this file: it changes the state, and a contract describes a function that the module declares`,
      subjectFile,
    );
  }
  const helpers = getHelpers(
    [...ran.functions.values()]
      .flat()
      .flatMap((run) => [...run.assumptions, ...formatObservation(run)]),
  );
  const taken = helpers.find((helper) => definedNames.includes(helper.name));
  if (taken !== undefined) {
    throw new TlaTypeScriptError(
      `Rename ${taken.name}: the proof defines an operator of that name`,
      program.main.file,
    );
  }
  return {
    helpers,
    subject: {
      state: [...state.values()],
      isMutatingObjects: false,
      names: [...ran.names, ...helpers.map((helper) => helper.name)],
      functions: new Map(
        Array.from(functions, (entry) => [
          entry[1].symbol,
          {
            ...entry[1],
            isWriting: getPresent(ran.functions.get(entry[0])).some(isWriting),
          },
        ]),
      ),
    },
    loaded: getTerms(ran.loaded, state),
    isLoadFixed: ran.isLoadFixed,
    runs: new Map(
      Array.from(functions, (entry) => [
        entry[1].symbol,
        getPresent(ran.functions.get(entry[0])).map((run): ContractRun => ({
          assumptions: run.assumptions,
          args: run.args.map(getTerm),
          before: getTerms(run.before, state),
          after: getTerms(run.after, state),
          completion: { kind: run.isThrown ? "throw" : "return", value: getTerm(run.value) },
        })),
      ]),
    ),
  };
};
