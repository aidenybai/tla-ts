import ts from "@typescript/typescript6";
import { TlaComparisonError, TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { getAnyFunction, type FunctionNode } from "../context";
import { createCallerProgram } from "../program";
import { compareOutcomes, getOutcome, type Comparison } from "./compare";
import { createInduction } from "./induction";
import { createInput, getConcrete, type Input, type Lengths, type ParameterInput } from "./inputs";
import { createInterpreter } from "./interpret";
import { createLoops, type LoopRecord } from "./loops";
import { createMachine, joinStates, type Assumption, type Gap, type Machine } from "./machine";
import { replay, type Replay, type ReplayedFunction } from "./replay";
import { findCounterexample } from "./sample";
import { createSolver, DEFAULT_WORK_LIMIT, type Solve } from "./solve";
import { isReassigned } from "./top-level";
import { createTerms, evaluateTerms, getSubterms, type Assignment, type Term } from "./terms";
import type { Value } from "./values";

export interface FunctionReference extends ReplayedFunction {
  label: string;
}

export type FunctionComparison =
  | { kind: "same"; assumptions: ReadonlySet<Assumption> }
  | { kind: "different"; given: string; replay: Replay };

const MOST_ELEMENTS = 3;

const ATTEMPTS = 2000;

interface Translation {
  terms: ReturnType<typeof createTerms>;
  machine: Machine;
  input: Input;
  comparison: Comparison;
  gaps: readonly Gap[];
  loops: readonly LoopRecord[];
}

export interface FunctionPair {
  checker: ts.TypeChecker;
  left: FunctionNode;
  right: FunctionNode;
  parameters: readonly ParameterInput[];
  subject: string;
  isExact: boolean;
}

const isSyntaxError = (code: number) => code < 1200 || code === 2300 || code === 2451;

const findFunction = (file: ts.SourceFile, name: string) => {
  for (const statement of file.statements) {
    const declarations = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations
      : [statement];
    for (const declaration of declarations) {
      if (!ts.isFunctionDeclaration(declaration) && !ts.isVariableDeclaration(declaration))
        continue;
      const declared = declaration.name;
      if (declared === undefined || !ts.isIdentifier(declared) || declared.text !== name) continue;
      const node = getAnyFunction(declaration);
      if (node?.body !== undefined) return { name: declared, node };
    }
  }
  return undefined;
};

const getPair = (left: FunctionReference, right: FunctionReference, subject: string) => {
  const isOneFile = left.path === right.path;
  const readFile = (path: string) => {
    const text = ts.sys.readFile(path);
    if (text === undefined) throw new TlaTypeScriptError(`Can't read ${path}`);
    return text;
  };
  const program = createCallerProgram(
    readFile(left.path),
    left.path,
    isOneFile ? [] : [right.path],
  );
  const checker = program.getTypeChecker();
  const [leftNode, rightNode] = [left, right].map((reference) => {
    readFile(reference.path);
    const file = getPresent(program.getSourceFile(reference.path));
    const [diagnostic] = [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file).filter((found) => isSyntaxError(found.code)),
    ];
    if (diagnostic !== undefined) {
      throw new TlaTypeScriptError(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        file,
        diagnostic.start,
      );
    }
    const found = findFunction(file, reference.name);
    if (found === undefined) {
      throw new TlaTypeScriptError(`${reference.path} has no top-level function ${reference.name}`);
    }
    const symbol = getPresent(checker.getSymbolAtLocation(found.name));
    const bodies = symbol.declarations?.filter(
      (declaration) => !ts.isFunctionDeclaration(declaration) || declaration.body !== undefined,
    );
    if (bodies?.length !== 1 || isReassigned(checker, symbol, file)) {
      throw new TlaComparisonError(
        `${subject}: it doesn't model ${reference.name}, which can change after its declaration`,
        found.name,
      );
    }
    return found.node;
  });
  if (leftNode.parameters.length !== rightNode.parameters.length) {
    throw new TlaComparisonError(
      `${subject}: ${left.label} takes ${leftNode.parameters.length} parameters and ${right.label} takes ${rightNode.parameters.length}`,
    );
  }
  const parameters = leftNode.parameters.map((node, index) => {
    const other = rightNode.parameters[index];
    const type = checker.getTypeAtLocation(node);
    const otherType = checker.getTypeAtLocation(other);
    const canOmit = [
      { parameter: node, declared: type },
      { parameter: other, declared: otherType },
    ].every(
      (option) =>
        option.parameter.initializer !== undefined ||
        checker.isTypeAssignableTo(checker.getUndefinedType(), option.declared),
    );
    const isNarrower = checker.isTypeAssignableTo(type, otherType);
    const isWider = checker.isTypeAssignableTo(otherType, type);
    const isNarrowed = isNarrower !== isWider;
    if (isNarrower) return { node, type, canOmit, isNarrowed };
    if (isWider) return { node: other, type: otherType, canOmit, isNarrowed };
    throw new TlaComparisonError(
      `${subject}: they take different types for ${node.name.getText()}`,
      other,
    );
  });
  return {
    checker,
    left: leftNode,
    right: rightNode,
    parameters,
    subject,
    isExact: program.getCompilerOptions().exactOptionalPropertyTypes === true,
  };
};

const translate = (pair: FunctionPair, lengths: Lengths): Translation => {
  const terms = createTerms();
  const machine = createMachine(terms, pair.subject);
  if (pair.parameters.some((parameter) => parameter.isNarrowed)) machine.assumptions.add("narrow");
  const input = createInput(
    machine,
    pair.checker,
    pair.parameters,
    lengths,
    pair.subject,
    pair.isExact,
  );
  const stepSymbols = new Set(
    [...input.elements.values()].flatMap((element) => [element.position, ...element.symbols]),
  );
  const interpreter = createInterpreter(machine, createLoops(machine, stepSymbols), pair.checker);
  const start = machine.getState();
  const run = (node: FunctionNode) => {
    machine.setState(start);
    let returned = machine.UNDEFINED;
    const exits = machine.capture(() => {
      returned = interpreter.call(node, input.given);
    });
    const end = exits.reduce(
      (joined, left) => joinStates(terms, left.state.live, left.state, joined),
      machine.getState(),
    );
    return { outcome: getOutcome(machine, returned, exits), heap: end.heap };
  };
  const left = run(pair.left);
  const right = run(pair.right);
  machine.setState({ ...start, heap: new Map([...left.heap, ...right.heap]) });
  const comparison = compareOutcomes(machine, left.outcome, right.outcome);
  const records = machine.takeRecords();
  return {
    terms,
    machine,
    input,
    comparison,
    loops: records.loops,
    gaps: [...records.gaps, ...comparison.gaps],
  };
};

const formatLiteral = (value: unknown): string => {
  if (Object.is(value, -0)) return "-0";
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(formatLiteral).join(", ")}]`;
  if (typeof value !== "object" || value === null) return String(value);
  const entries = Object.entries(value).map(
    (entry) =>
      `${/^[A-Za-z_$][\w$]*$/.test(entry[0]) ? entry[0] : JSON.stringify(entry[0])}: ${formatLiteral(entry[1])}`,
  );
  return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
};

const formatInput = (translation: Translation, assignment: Assignment) => {
  const evaluate = (term: Term) =>
    getPresent(evaluateTerms(getSubterms([term]), assignment).get(term));
  const getObject = (value: Value) => getConcrete(translation.machine, value, evaluate, new Map());
  return translation.input.given.map((value) => formatLiteral(getObject(value))).join(", ");
};

const prove = async (pair: FunctionPair, translation: Translation, solve: Solve) => {
  const terms = translation.terms;
  const comparison = translation.comparison;
  const roots = [
    comparison.same,
    ...comparison.steps.map((step) => step.claim),
    ...translation.loops.flatMap((loop) =>
      loop.variables.flatMap((variable) => [variable.initial, variable.next]),
    ),
  ];
  const induction = await createInduction(
    terms,
    translation.loops,
    translation.input,
    roots,
    solve,
  );
  for (const gap of translation.gaps) {
    const claim = terms.not(gap.guard);
    const isAvoided =
      gap.loopPath === undefined
        ? await induction.isProved(claim)
        : await induction.isStepProved(gap.loopPath, claim);
    if (!isAvoided) return new TlaComparisonError(`${pair.subject}: ${gap.reason}`, gap.node);
  }
  const failure = new TlaComparisonError(
    `${pair.subject}: it found no proof and no input where they differ`,
  );
  if (!(await induction.isProved(comparison.same))) return failure;
  for (const step of comparison.steps) {
    const claim = terms.not(terms.and(step.guard, terms.not(step.claim)));
    if (!(await induction.isStepProved(step.path, claim))) return failure;
  }
  return undefined;
};

const comparePair = async (
  left: FunctionReference,
  right: FunctionReference,
  pair: FunctionPair,
  solve: Solve,
): Promise<FunctionComparison> => {
  const names = pair.parameters.map((parameter) => parameter.node.name.getText());

  const confirm = async (translation: Translation, assignment: Assignment) => {
    const given = formatInput(translation, assignment);
    const replayed = await replay(left, right, `[${given}]`, names).catch((error: unknown) => {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      throw new TlaComparisonError(
        `${pair.subject}: they seem to differ for (${given}), but it can't run them: ${error.message}`,
      );
    });
    const isDifferent =
      replayed.left.text !== replayed.right.text ||
      replayed.left.identities !== replayed.right.identities;
    if (!isDifferent) {
      throw new TlaComparisonError(
        `${pair.subject}: it expects them to differ for (${given}), where both do the same`,
      );
    }
    return { kind: "different" as const, given, replay: replayed };
  };

  const getClaim = (translation: Translation) =>
    translation.terms.or(translation.comparison.same, ...translation.gaps.map((gap) => gap.guard));

  for (let most = 1; most <= MOST_ELEMENTS; most++) {
    const translation = translate(pair, { kind: "bounded", most });
    const found = findCounterexample(getClaim(translation), translation.input, ATTEMPTS);
    if (found !== undefined) return confirm(translation, found);
  }

  const proveWith = async (lengths: Lengths) => {
    try {
      const translation = translate(pair, lengths);
      return { translation, failure: await prove(pair, translation, solve) };
    } catch (error) {
      if (error instanceof TlaComparisonError) return { translation: undefined, failure: error };
      throw error;
    }
  };
  const unknown = await proveWith({ kind: "unknown" });
  if (unknown.translation !== undefined && unknown.failure === undefined) {
    return { kind: "same", assumptions: unknown.translation.machine.assumptions };
  }

  const hasArrays =
    unknown.translation === undefined || unknown.translation.input.elements.size > 0;
  let isBoundedProved = hasArrays;
  for (let most = 0; most <= (hasArrays ? MOST_ELEMENTS : 0); most++) {
    const translation = translate(pair, { kind: "bounded", most });
    const conditions = translation.input.conditions;
    const answer = await solve([...conditions, translation.terms.not(getClaim(translation))]);
    if (answer.kind === "possible") {
      const isReal = evaluateTerms(getSubterms([getClaim(translation)]), answer.assignment);
      if (isReal.get(getClaim(translation)) === false) {
        return confirm(translation, answer.assignment);
      }
    }
    isBoundedProved &&= answer.kind === "impossible";
    for (const gap of translation.gaps) {
      if (!isBoundedProved) break;
      const reached = await solve([...conditions, gap.guard]);
      isBoundedProved = reached.kind === "impossible";
    }
  }
  if (!isBoundedProved && unknown.failure !== undefined) throw unknown.failure;
  throw new TlaComparisonError(
    `tla-ts can't tell whether ${left.label} and ${right.label} are the same: they do the same for every array of up to ${MOST_ELEMENTS} elements, but it found no proof for longer ones`,
  );
};

export const compareFunctions = async (
  left: FunctionReference,
  right: FunctionReference,
  workLimit = DEFAULT_WORK_LIMIT,
): Promise<FunctionComparison> => {
  const pair = getPair(left, right, `tla-ts can't compare ${left.label} and ${right.label}`);
  const solver = createSolver(workLimit, pair.subject);
  try {
    return await comparePair(left, right, pair, solver.solve);
  } finally {
    solver.close();
  }
};
