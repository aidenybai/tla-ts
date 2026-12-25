import ts from "@typescript/typescript6";
import type { CompileOptions } from "../../compile";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { createNames } from "../names";
import { getModuleName, type ProofSpec } from "../proof";
import { getDomain, isBooleanType, isStringType } from "../proof-domains";
import { mentions } from "../proof-loops";
import {
  formatCall,
  formatProofModule,
  PROOF_NAMES,
  type Action,
  type Definition,
  type Operator,
  type Parameter,
} from "../proof-module";
import {
  CONDITIONAL,
  FALSE,
  formatEquated,
  formatValue,
  getChoice,
  getNot,
  simple,
  TRUE,
  type Value,
} from "../proof-values";
import { createProgram, getProgramLibrary } from "../program";
import { getProgramSystem } from "../system";
import { getTruth } from "./arithmetic";
import { createGlobals } from "./builtins";
import { createHeap, Thrown, type Binding, type ObjectState } from "./heap";
import { createInterpreter } from "./interpreter";
import { runModules } from "./modules";
import { createShapes, isConstantShape, type Shape } from "./shapes";
import {
  createDataProperty,
  isSame,
  isSameProperty,
  JsObject,
  Symbolic,
  type JsValue,
} from "./values";

const MOST_DECISIONS = 200;

const MOST_PATHS = 2_000;

const MOST_ROUNDS = 20;

interface Decision {
  test: Value;
  key: string;
  isTaken: boolean;
}

type Cell =
  | { kind: "binding"; binding: Binding }
  | { kind: "property"; object: JsObject; key: string };

interface Place {
  cell: Cell;
  name: string;
  shape: Shape;
}

interface ProgramFunction {
  name: string;
  node: ts.Node;
  value: JsObject;
  parameters: (Parameter & { type: ts.Type })[];
  isBoolean: boolean;
}

interface Change {
  cell: Cell;
  value: JsValue;
}

interface Returned {
  result: JsValue;
  changes: readonly Change[];
}

type Outcome = Returned | undefined;

interface Path {
  decisions: readonly Decision[];
  outcome: Outcome;
}

const joinPaths = (
  paths: readonly Path[],
  getLeaf: (outcome: Outcome) => Value,
  depth = 0,
): Value => {
  const decision = paths[0].decisions[depth];
  if (decision === undefined) return getLeaf(paths[0].outcome);
  return getChoice(
    decision.test,
    joinPaths(
      paths.filter((path) => path.decisions[depth].isTaken),
      getLeaf,
      depth + 1,
    ),
    joinPaths(
      paths.filter((path) => !path.decisions[depth].isTaken),
      getLeaf,
      depth + 1,
    ),
  );
};

const createExplorer = (entry: ts.SourceFile) => {
  let decisions: Decision[] | undefined;
  let position = 0;

  const decide = (test: Symbolic) => {
    if (decisions === undefined) {
      throw new TlaTypeScriptError("tla-ts can't prove a test outside an exported function", entry);
    }
    const known = decisions.slice(0, position).find((decision) => decision.key === test.key);
    if (known !== undefined) return known.isTaken !== test.isNegated;
    if (position === decisions.length) {
      if (position === MOST_DECISIONS) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a function that makes more than ${MOST_DECISIONS} choices: give each loop a bound that the state doesn't change`,
          entry,
        );
      }
      const value = test.value;
      decisions.push({
        test: test.isNegated ? getNot(value) : value,
        key: test.key,
        isTaken: true,
      });
    }
    return decisions[position++].isTaken !== test.isNegated;
  };

  const explore = (run: () => Outcome): Path[] => {
    const paths: Path[] = [];
    decisions = [];
    for (;;) {
      position = 0;
      const outcome = run();
      paths.push({ decisions: decisions.map((decision) => ({ ...decision })), outcome });
      if (paths.length > MOST_PATHS) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a function with more than ${MOST_PATHS} paths`,
          entry,
        );
      }
      while (decisions.at(-1)?.isTaken === false) decisions.pop();
      const last = decisions.at(-1);
      if (last === undefined) break;
      last.isTaken = false;
    }
    decisions = undefined;
    return paths;
  };

  return { decide, explore };
};

const readFunctions = (
  entry: ts.SourceFile,
  checker: ts.TypeChecker,
  exports: ReadonlyMap<string, Binding>,
  getFresh: (name: string) => string,
): ProgramFunction[] => {
  const module = checker.getSymbolAtLocation(entry);
  const symbols = module === undefined ? [] : checker.getExportsOfModule(module);
  const names = new Map(
    symbols.flatMap((symbol): [string, string][] =>
      exports.has(symbol.name) ? [[symbol.name, getFresh(symbol.name)]] : [],
    ),
  );
  return symbols.flatMap((symbol): ProgramFunction[] => {
    const value = exports.get(symbol.name)?.value;
    const name = names.get(symbol.name);
    if (name === undefined) return [];
    const node = symbol.declarations?.[0] ?? entry;
    const signatures = checker.getTypeOfSymbolAtLocation(symbol, node).getCallSignatures();
    if (!(value instanceof JsObject) || value.call === undefined || signatures.length !== 1) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the exported value ${symbol.name}: export functions, and keep the state in a let`,
        node,
      );
    }
    const parameters = signatures[0].getParameters().map((parameter) => {
      const declaration = parameter.valueDeclaration;
      if (
        declaration === undefined ||
        !ts.isParameter(declaration) ||
        declaration.initializer !== undefined ||
        declaration.questionToken !== undefined ||
        declaration.dotDotDotToken !== undefined
      ) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${symbol.name}, whose number of arguments varies`,
          declaration ?? node,
        );
      }
      const type = checker.getTypeOfSymbolAtLocation(parameter, declaration);
      return {
        name: getFresh(ts.isIdentifier(declaration.name) ? parameter.name : "argument"),
        domain: getDomain(checker, type, declaration),
        type,
      };
    });
    return [
      {
        name,
        node,
        value,
        parameters,
        isBoolean: isBooleanType(signatures[0].getReturnType()),
      },
    ];
  });
};

const isEveryMember = (type: ts.Type, isMember: (member: ts.Type) => boolean): boolean =>
  type.isUnion() ? type.types.every((member) => isEveryMember(member, isMember)) : isMember(type);

const getBoolean = (value: JsValue) =>
  value instanceof Symbolic ? value.value : value === true ? TRUE : FALSE;

/** Translates a program for a proof by running its code, and its packages' code, on values that stand for every state. */
export const compileSymbolicProofSpec = (options: CompileOptions): ProofSpec => {
  const fileName = (options.fileName ?? "spec.ts").replaceAll("\\", "/");
  const system = getProgramSystem(options, fileName);
  const program = createProgram(options.source, fileName, getProgramLibrary(options), system);
  const entry = program.sourceFile;
  const checker = program.checker;
  const explorer = createExplorer(entry);
  const names = createNames(PROOF_NAMES);
  const unknowns = new Map<string, Parameter>();
  const heap = createHeap(entry, explorer.decide, (fact, name) => {
    const known = unknowns.get(fact) ?? { name: names.getFresh(name), domain: "BOOLEAN" };
    unknowns.set(fact, known);
    return new Symbolic("boolean", simple(known.name));
  });
  const realm = createGlobals(heap, system.getEnvironmentVariable("NODE_ENV"));
  const interpreter = createInterpreter(heap, realm);
  const loaded = (() => {
    try {
      return runModules(entry, system, heap, interpreter);
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      throw new TlaTypeScriptError(
        "tla-ts can't prove a program that throws as it loads",
        error.node,
      );
    }
  })();
  heap.settle();
  const functions = readFunctions(entry, checker, loaded, names.getFresh);
  const shapes = createShapes(heap);
  const places: Place[] = [];

  const findPlace = (cell: Cell) =>
    places.find((place) =>
      cell.kind === "binding"
        ? place.cell.kind === "binding" && place.cell.binding === cell.binding
        : place.cell.kind === "property" &&
          place.cell.object === cell.object &&
          place.cell.key === cell.key,
    );

  const requireSameEntries = (object: JsObject, before: ObjectState) => {
    const entries = [...(object.entries ?? [])];
    if (
      object.prototype === before.prototype &&
      object.isExtensible === before.isExtensible &&
      object.properties.size === before.properties.size &&
      [...before.properties.keys()].every((key) => object.properties.has(key)) &&
      entries.length === (before.entries?.size ?? 0) &&
      [...(before.entries ?? [])].every(
        (known, index) =>
          isSame(known[0], entries[index][0]) && isSame(known[1], entries[index][1]),
      )
    ) {
      return;
    }
    const keys = [...object.properties.keys()].filter((key) => !before.properties.has(key));
    throw heap.refuse(
      `an action that ${keys.length > 0 ? `adds ${keys.map(String).join(", ")} to` : "changes the shape of"} one ${object.className} in place: replace it with a new one, or call a function that fills a cache once as the module loads`,
    );
  };

  const readCell = (cell: Cell): JsValue => {
    if (cell.kind === "binding") return cell.binding.value;
    const property = getPresent(cell.object.properties.get(cell.key));
    return property.kind === "data" ? property.value : undefined;
  };

  const writeCell = (cell: Cell, value: JsValue) => {
    if (cell.kind === "binding") heap.setBinding(cell.binding, value);
    else {
      const property = getPresent(cell.object.properties.get(cell.key));
      heap.touch(cell.object);
      cell.object.properties.set(cell.key, {
        ...createDataProperty(value),
        isWritable: property.kind === "data" && property.isWritable,
        isEnumerable: property.isEnumerable,
        isConfigurable: property.isConfigurable,
      });
    }
  };

  const openParameter = (type: ts.Type, term: string, node: ts.Node): JsValue => {
    if (isBooleanType(type)) return new Symbolic("boolean", simple(term));
    if (isStringType(type)) return new Symbolic("string", simple(term));
    if (isEveryMember(type, (member) => (member.flags & ts.TypeFlags.NumberLike) !== 0)) {
      return new Symbolic("number", simple(term));
    }
    if (type.isUnion() || checker.isArrayLikeType(type) || type.getProperties().length === 0) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a value of type ${checker.typeToString(type)} through a package's code`,
        node,
      );
    }
    const object = heap.createPlain(
      type
        .getProperties()
        .map((property) => [
          property.name,
          openParameter(checker.getTypeOfSymbol(property), `${term}.${property.name}`, node),
        ]),
    );
    object.term = term;
    return object;
  };

  const getChanges = (opened: ReadonlyMap<Place, JsValue>): Change[] => {
    const changed = heap.getChanges();
    const changes: Change[] = [];
    for (const [binding, before] of changed.bindings) {
      const cell: Cell = { kind: "binding", binding };
      const place = findPlace(cell);
      if (isSame(binding.value, place === undefined ? before : opened.get(place))) continue;
      changes.push({ cell, value: binding.value });
    }
    for (const [object, before] of changed.objects) {
      requireSameEntries(object, before);
      for (const [key, property] of before.properties) {
        const after = getPresent(object.properties.get(key));
        const cell: Cell = { kind: "property", object, key: String(key) };
        const place = findPlace(cell);
        if (
          place === undefined
            ? isSameProperty(property, after)
            : after.kind === "data" && isSame(after.value, opened.get(place))
        ) {
          continue;
        }
        if (
          typeof key === "symbol" ||
          property.kind === "accessor" ||
          after.kind === "accessor" ||
          !isSameProperty({ ...property, value: undefined }, { ...after, value: undefined })
        ) {
          throw heap.refuse(
            `an action that redefines the property ${String(key)}: call a function that fills a cache once as the module loads`,
          );
        }
        changes.push({ cell, value: after.value });
      }
    }
    return changes;
  };

  const run = (programFunction: ProgramFunction) =>
    explorer.explore(() => {
      const opened = new Map(places.map((place) => [place, shapes.open(place.shape, place.name)]));
      for (const [place, value] of opened) writeCell(place.cell, value);
      heap.node = programFunction.node;
      try {
        const args = programFunction.parameters.map((parameter) =>
          openParameter(parameter.type, parameter.name, programFunction.node),
        );
        const result = heap.call(programFunction.value, undefined, args);
        return { result, changes: getChanges(opened) };
      } catch (error) {
        if (error instanceof Thrown) return undefined;
        throw error;
      } finally {
        heap.restore();
      }
    });

  const widenPlaces = (paths: readonly Path[]) => {
    let isWider = false;
    for (const change of paths.flatMap((path) => path.outcome?.changes ?? [])) {
      const cell = change.cell;
      const found = findPlace(cell);
      const place = found ?? {
        cell,
        name: names.getFresh(cell.kind === "binding" ? cell.binding.name : cell.key),
        shape: shapes.getShape(readCell(cell)),
      };
      if (found === undefined) places.push(place);
      const shape = shapes.join(place.shape, shapes.getShape(change.value));
      if (found !== undefined && shapes.isCovering(place.shape, shape)) continue;
      place.shape = shape;
      isWider = true;
    }
    return isWider;
  };

  const runAll = (round: number): Map<ProgramFunction, Path[]> => {
    if (round === MOST_ROUNDS) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a state that nests deeper with each step",
        entry,
      );
    }
    const frozenCount = heap.frozen.size;
    let isWider = false;
    const runs = new Map<ProgramFunction, Path[]>();
    for (const programFunction of functions) {
      const paths = run(programFunction);
      runs.set(programFunction, paths);
      if (widenPlaces(paths)) isWider = true;
    }
    return isWider || heap.frozen.size > frozenCount ? runAll(round + 1) : runs;
  };

  const runs = runAll(0);
  const variables = places.filter((place) => !isConstantShape(place.shape));
  if (variables.length === 0) {
    throw new TlaTypeScriptError(
      "tla-ts finds no state to prove: no exported function changes any",
      entry,
    );
  }
  for (const place of places) {
    if (place.cell.kind === "property" && shapes.copied.has(place.cell.object)) {
      throw heap.refuse(
        `a write to ${place.name} of an object that an action also replaces: do one of them`,
      );
    }
  }
  if ([...heap.frozen].some((object) => heap.written.has(object))) {
    throw heap.refuse("a write into an object that a function also freezes: do one of them");
  }

  const createOperator = (programFunction: ProgramFunction, body: string): Operator => ({
    name: programFunction.name,
    parameters: [
      ...programFunction.parameters,
      ...[...unknowns.values()].filter((unknown) => mentions(body, unknown.name)),
    ],
  });

  const actions: Action[] = [];
  const invariantDefinitions: Definition[] = [];
  const invariants: Operator[] = [];
  for (const [programFunction, paths] of runs) {
    const isWriting = paths.some((path) => (path.outcome?.changes.length ?? 0) > 0);
    const isThrowing = paths.some((path) => path.outcome === undefined);
    if (programFunction.isBoolean) {
      if (isWriting) {
        throw new TlaTypeScriptError(
          `tla-ts can't tell whether ${programFunction.name} is an action or an invariant: it returns a boolean, as an invariant does, and writes the state, as an action does. Return nothing from an action, and write no state in an invariant`,
          programFunction.node,
        );
      }
      const holds = joinPaths(paths, (outcome) =>
        outcome === undefined ? FALSE : getBoolean(getTruth(outcome.result)),
      );
      const body = formatValue(holds, 2);
      const invariant = createOperator(programFunction, body);
      invariants.push(invariant);
      invariantDefinitions.push({
        name: invariant.name,
        text: `${formatCall(invariant)} ==\n  ${body}`,
      });
      continue;
    }
    if (!isWriting && !isThrowing) continue;
    const isThrown = joinPaths(paths, (outcome) => (outcome === undefined ? TRUE : FALSE));
    const steps = variables.map((place) => {
      const next = joinPaths(paths, (outcome) => {
        const change = outcome?.changes.find((inner) => findPlace(inner.cell) === place);
        return change === undefined
          ? simple(place.name)
          : shapes.getTerm(place.shape, change.value);
      });
      const prefix = `${place.name}' = `;
      return `/\\ ${prefix}${next.precedence === CONDITIONAL ? formatValue(next, prefix.length + (isThrowing ? 8 : 5)) : formatEquated(next)}`;
    });
    const body = isThrowing
      ? `\\/ ${formatValue(isThrown, 5)}\n  \\/ ${steps.join("\n     ")}`
      : steps.join("\n  ");
    const action = createOperator(programFunction, body);
    actions.push({ ...action, text: `${formatCall(action)} ==\n  ${body}` });
  }
  return {
    name: getModuleName(fileName),
    source: formatProofModule({
      name: getModuleName(fileName),
      variables: variables.map((place) => ({
        name: place.name,
        domain: shapes.getDomain(place.shape),
        init: `${place.name} = ${formatEquated(shapes.getTerm(place.shape, readCell(place.cell)))}`,
      })),
      definitions: [],
      actions,
      invariantDefinitions,
      invariants,
      isEachInvariantProved: true,
    }),
  };
};
