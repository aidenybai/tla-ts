import ts from "@typescript/typescript6";
import type { CompileOptions } from "../../compile";
import { TlaTypeScriptError, TlaUnsettledCheckError } from "../../errors";
import { getPresent } from "../../get-present";
import { createNames } from "../names";
import { getModuleName, type ProofSpec } from "../proof";
import {
  getDomain,
  isBooleanType,
  isMaybeBooleanType,
  isNumberType,
  isStringType,
} from "../proof-domains";
import { mentions } from "../proof-loops";
import {
  formatCall,
  formatProofModule,
  PROOF_NAMES,
  type Action,
  type Definition,
  type Operator,
  type Parameter,
  type Theorem,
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
import { getValueSymbol } from "../proof-translate";
import { getTags, isSearchLimit, TEMPORAL_TAGS } from "../spec/tags";
import { isTlaString } from "../spec/units";
import { createLanguageSystem } from "../../contracts/language-system";
import { getProgramSystem } from "../system";
import { getTruth } from "./arithmetic";
import { createGlobals } from "./builtins";
import { createHiddenState, Observed } from "./hidden-state";
import { createHeap, Thrown, type Changes, type ObjectState } from "./heap";
import { createInterpreter } from "./interpreter";
import { runModules } from "./modules";
import { LOWERED_TAG_PREFIX } from "../../contracts/lowered-tags";
import { createContracts, Refuted, Vacuous } from "./contracts";
import { createOpenedValues } from "./opened-values";
import { createReferences } from "./references";
import { dropWeakEntries } from "./weak-entries";
import {
  countShapeMembers,
  createShapes,
  isConstantShape,
  listScalars,
  Overflow,
  type Origin,
  type Scalar,
  type Shape,
  type Held,
} from "./shapes";
import { createSnapshots } from "./snapshots";
import {
  Choice,
  createDataProperty,
  isPrimitive,
  isSame,
  isSameProperty,
  JsObject,
  PrivateName,
  Symbolic,
  type Binding,
  type JsValue,
  type Member,
  type MemberKey,
  type Range,
  type Stored,
} from "./values";

const MOST_DECISIONS = 200;

const MOST_PATHS = 2_000;

const MOST_REPEATS = 100_000;

class PathOverflow extends Overflow {}

class Filled extends Error {}

const MOST_ROUNDS = 20;

const MOST_NESTED = 20;

class Restart {}

interface Decision {
  test: Value;
  key: string;
  range: Range | undefined;
  isTaken: boolean;
}

type PartCell =
  | { kind: "binding"; binding: Binding }
  | { kind: "property"; object: JsObject; key: MemberKey }
  | { kind: "contents"; object: JsObject };

interface JointCell {
  kind: "joint";
  parts: readonly PartCell[];
}

type Cell = PartCell | JointCell;

interface Place {
  cell: Cell;
  name: string;
  shape: Shape;
}

interface Opened {
  cell: Cell;
  value: Stored;
  choices: readonly Choice[];
}

type FunctionKind = "action" | "invariant" | "init" | "assume" | "law" | "contract";

interface ProgramFunction {
  kind: FunctionKind;
  /** What an assumption says, as the program writes it. */
  text: string;
  exportedName: string;
  name: string;
  node: ts.Node;
  value: JsObject;
  parameters: (Parameter & { type: ts.Type })[];
  /** The parameters of a law or a contract, whose values open part by part. */
  opened: { name: string; type: ts.Type }[];
  isBoolean: boolean;
  /** Whether the proof drops what the function writes. */
  isDropping: boolean;
  isMaybeBoolean: boolean;
}

interface Link {
  cell: PartCell;
  place: Place;
  scalar: Scalar;
}

interface News {
  place: Place;
  shape: Shape;
}

interface Change {
  cell: Cell;
  value: Stored;
}

interface Returned {
  /** Whether a contract assumes the path's inputs away. */
  isVacuous?: boolean;
  result: JsValue;
  changes: readonly Change[];
}

type Outcome = Returned | undefined;

interface Path {
  decisions: readonly Decision[];
  outcome: Outcome;
}

const getKeyName = (key: MemberKey) => (key instanceof PrivateName ? key.text : String(key));

const isSameCell = (left: Cell, right: Cell) => {
  if (left.kind === "binding") return right.kind === "binding" && left.binding === right.binding;
  if (left.kind === "joint") return left === right;
  if (left.kind === "contents") return right.kind === "contents" && left.object === right.object;
  return right.kind === "property" && left.object === right.object && left.key === right.key;
};

const joinCells = (
  groups: readonly (readonly PartCell[])[],
  cells: readonly PartCell[],
): PartCell[][] => {
  const isTouching = (group: readonly PartCell[]) =>
    group.some((held) => cells.some((cell) => isSameCell(held, cell)));
  const known = groups.filter(isTouching).flat();
  const added = cells.filter((cell) => !known.some((held) => isSameCell(held, cell)));
  return [
    ...groups.filter((group) => !isTouching(group)).map((group) => [...group]),
    [...known, ...added],
  ];
};

const getCellName = (cell: Cell) =>
  cell.kind === "binding"
    ? cell.binding.name
    : cell.kind === "joint"
      ? "state"
      : cell.kind === "property"
        ? getKeyName(cell.key).replace(/^#/, "")
        : cell.object.className.toLowerCase();

const getOrigin = (cell: Cell): Origin =>
  cell.kind === "binding"
    ? { owner: cell.binding, path: "" }
    : cell.kind === "joint"
      ? { owner: cell, path: "" }
      : { owner: cell.object, path: cell.kind === "property" ? getKeyName(cell.key) : CONTENTS };

const CONTENTS = "[]";

const getRoot = (path: string) => path.split(".")[0];

const hasSameShape = (object: JsObject, before: ObjectState) => {
  const entries = [...(object.entries ?? [])];
  return (
    object.prototype === before.prototype &&
    object.isExtensible === before.isExtensible &&
    object.properties.size === before.properties.size &&
    Object.is(object.time, before.time) &&
    [...(before.elements ?? [])].every((element, index) =>
      Object.is(element, object.typed?.elements[index]),
    ) &&
    [...before.properties].every((entry) => {
      const property = entry[1];
      const after = object.properties.get(entry[0]);
      return property.kind === "data" && after?.kind === "data"
        ? isSameProperty({ ...property, value: undefined }, { ...after, value: undefined })
        : isSameProperty(property, after);
    }) &&
    entries.length === (before.entries?.size ?? 0) &&
    [...(before.entries ?? [])].every(
      (known, index) => isSame(known[0], entries[index][0]) && isSame(known[1], entries[index][1]),
    )
  );
};

const countMembers = (places: readonly Place[]) =>
  places.reduce((count, place) => count + countShapeMembers(place.shape), 0);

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

const getInvariantText = (paths: readonly Path[]) =>
  formatValue(
    joinPaths(paths, (outcome) =>
      outcome === undefined ? FALSE : getBoolean(getTruth(outcome.result)),
    ),
    2,
  );

const getKnownRange = (decisions: readonly Decision[], bounds: Range): Range => {
  const known = { ...bounds };
  const excluded = new Set<bigint>();
  const raise = (low: bigint) => {
    if (known.low === undefined || low > known.low) known.low = low;
  };
  const lower = (high: bigint) => {
    if (known.high === undefined || high < known.high) known.high = high;
  };
  for (const decision of decisions) {
    const range = decision.range;
    if (range?.term !== bounds.term) continue;
    if (decision.isTaken) {
      if (range.low !== undefined) raise(range.low);
      if (range.high !== undefined) lower(range.high);
    } else if (range.low === undefined) {
      if (range.high !== undefined) raise(range.high + 1n);
    } else if (range.high === undefined) lower(range.low - 1n);
    else excluded.add(range.low);
  }
  while (known.low !== undefined && excluded.has(known.low)) known.low++;
  while (known.high !== undefined && excluded.has(known.high)) known.high--;
  return known;
};

const findKnown = (
  decisions: readonly Decision[],
  bounds: ReadonlyMap<string, Range>,
  test: Symbolic,
): boolean | undefined => {
  const same = decisions.find((decision) => decision.key === test.key);
  if (same !== undefined) return same.isTaken;
  const range = test.range;
  if (range === undefined) return undefined;
  const known = getKnownRange(decisions, bounds.get(range.term) ?? { term: range.term });
  if (
    (range.low !== undefined && known.high !== undefined && known.high < range.low) ||
    (range.high !== undefined && known.low !== undefined && known.low > range.high)
  ) {
    return false;
  }
  return (range.low === undefined || (known.low !== undefined && known.low >= range.low)) &&
    (range.high === undefined || (known.high !== undefined && known.high <= range.high))
    ? true
    : undefined;
};

const createExplorer = (entry: ts.SourceFile) => {
  const bounds = new Map<string, Range>();
  let decisions: Decision[] | undefined;
  let position = 0;
  let repeats = 0;

  const decide = (test: Symbolic) => {
    if (decisions === undefined) {
      throw new TlaTypeScriptError("tla-ts can't prove a test outside an exported function", entry);
    }
    const known = findKnown(decisions.slice(0, position), bounds, test);
    if (known !== undefined) {
      if (++repeats > MOST_REPEATS) {
        throw new PathOverflow(
          new TlaTypeScriptError(
            `tla-ts can't prove a function that repeats a choice more than ${MOST_REPEATS} times: give each loop an end`,
            entry,
          ),
        );
      }
      return known !== test.isNegated;
    }
    if (position === decisions.length) {
      if (position === MOST_DECISIONS) {
        throw new Overflow(
          new TlaTypeScriptError(
            `tla-ts can't prove a function that makes more than ${MOST_DECISIONS} choices: give each loop a bound that the state doesn't change`,
            entry,
          ),
        );
      }
      const value = test.value;
      decisions.push({
        test: test.isNegated ? getNot(value) : value,
        key: test.key,
        range: test.range,
        isTaken: true,
      });
    }
    return decisions[position++].isTaken !== test.isNegated;
  };

  const isKnownTrue = (test: JsValue) =>
    test === true ||
    (test instanceof Symbolic && findKnown(decisions ?? [], bounds, test) === !test.isNegated);

  const explore = (run: () => Outcome): Path[] => {
    const paths: Path[] = [];
    decisions = [];
    for (;;) {
      position = 0;
      repeats = 0;
      bounds.clear();
      const outcome = run();
      paths.push({ decisions: decisions.map((decision) => ({ ...decision })), outcome });
      if (paths.length > MOST_PATHS) {
        throw new PathOverflow(
          new TlaTypeScriptError(
            `tla-ts can't prove a function with more than ${MOST_PATHS} paths`,
            entry,
          ),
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

  const listTests = () => (decisions ?? []).slice(0, position).map((decision) => decision.test);

  const getPath = () =>
    (decisions ?? [])
      .slice(0, position)
      .map((decision) => `${decision.isTaken ? "" : "~"}${decision.key}`)
      .join(" & ");

  return { bounds, decide, explore, isKnownTrue, listTests, getPath };
};

type SkipReason = "temporal" | "class" | "unread" | "unsupported";

const SEARCHED_TAGS = [...TEMPORAL_TAGS.keys(), "always", "leadsTo", "refines"];

const isClassSymbol = (symbol: ts.Symbol) => (symbol.flags & ts.SymbolFlags.Class) !== 0;

const listTypeValues = (checker: ts.TypeChecker, type: ts.Type): JsValue[] | undefined => {
  if (type.isUnion()) {
    const values = type.types.map((member) => listTypeValues(checker, member));
    return values.every((value) => value !== undefined) ? values.flat() : undefined;
  }
  if (type.isStringLiteral() || type.isNumberLiteral()) return [type.value];
  if (type.flags & ts.TypeFlags.Undefined) return [undefined];
  if (type.flags & ts.TypeFlags.Null) return [null];
  return type.flags & ts.TypeFlags.BooleanLiteral
    ? [checker.typeToString(type) === "true"]
    : undefined;
};

const FREE_KINDS = ["init", "assume", "law", "contract"] as const;

const isFree = (kind: FunctionKind) => FREE_KINDS.some((free) => free === kind);

const listOpened = (checker: ts.TypeChecker, signature: ts.Signature, node: ts.Node) =>
  signature.getParameters().flatMap((parameter) => {
    const declaration = parameter.valueDeclaration;
    const type = checker.getTypeOfSymbolAtLocation(parameter, declaration ?? node);
    if (declaration === undefined || !ts.isParameter(declaration) || !declaration.dotDotDotToken) {
      return [{ name: parameter.name, type }];
    }
    if (!checker.isTupleType(type)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a contract of a function that takes any number of arguments",
        declaration,
      );
    }
    const names = getTupleNames(type);
    return type
      .getProperties()
      .filter((property) => /^\d+$/.test(property.name))
      .map((property) => ({
        name: names[Number(property.name)] ?? `argument${Number(property.name) + 1}`,
        type: checker.getTypeOfSymbol(property),
      }));
  });

const getTupleNames = (type: ts.Type) => {
  const target = "target" in type ? type.target : undefined;
  const labels =
    typeof target === "object" && target !== null && "labeledElementDeclarations" in target
      ? target.labeledElementDeclarations
      : undefined;
  return (Array.isArray(labels) ? labels : []).map((label: ts.ParameterDeclaration | undefined) =>
    label !== undefined && ts.isIdentifier(label.name) ? label.name.text : undefined,
  );
};

const readFunctions = (
  entry: ts.SourceFile,
  checker: ts.TypeChecker,
  exports: ReadonlyMap<string, Binding>,
  getFresh: (name: string) => string,
  getParameterDomain: (type: ts.Type, node: ts.Node) => string,
  skip: (name: string, reason: SkipReason) => void,
  isSkipped: (name: string) => boolean,
): ProgramFunction[] => {
  const module = checker.getSymbolAtLocation(entry);
  const symbols = (module === undefined ? [] : checker.getExportsOfModule(module)).filter(
    (symbol) => {
      const declaration = getValueSymbol(checker, symbol)?.declarations?.[0];
      return declaration === undefined || !isSearchLimit(declaration);
    },
  );
  const names = new Map(
    symbols.flatMap((symbol): [string, string][] =>
      exports.has(symbol.name) ? [[symbol.name, getFresh(symbol.name)]] : [],
    ),
  );
  const kinds = new Map(
    symbols.map((symbol) => {
      const declaration = getValueSymbol(checker, symbol)?.declarations?.[0];
      return [symbol, declaration === undefined ? new Map<string, string>() : getTags(declaration)];
    }),
  );
  const hasFree = [...kinds.values()].some((tags) => FREE_KINDS.some((kind) => tags.has(kind)));
  const isInvariantSymbol = (symbol: ts.Symbol) =>
    getPresent(kinds.get(symbol)).has("invariant") ||
    (!FREE_KINDS.some((kind) => getPresent(kinds.get(symbol)).has(kind)) &&
      checker
        .getTypeOfSymbolAtLocation(symbol, entry)
        .getCallSignatures()
        .some(
          (signature) =>
            signature.parameters.length === 0 && isBooleanType(signature.getReturnType()),
        ));
  const isStateless = hasFree && !symbols.some(isInvariantSymbol);
  const readFunction = (symbol: ts.Symbol): ProgramFunction[] => {
    const value = exports.get(symbol.name)?.value;
    const name = names.get(symbol.name);
    const tags = getPresent(kinds.get(symbol));
    if (name === undefined || isSkipped(symbol.name)) return [];
    if (SEARCHED_TAGS.some((tag) => tags.has(tag))) {
      skip(symbol.name, "temporal");
      return [];
    }
    if (hasFree && !(value instanceof JsObject)) return [];
    if (hasFree && value instanceof JsObject && value.isConstructor && isClassSymbol(symbol)) {
      skip(symbol.name, "class");
      return [];
    }
    const node = symbol.declarations?.[0] ?? entry;
    const signatures = checker.getTypeOfSymbolAtLocation(symbol, node).getCallSignatures();
    if (!(value instanceof JsObject) || value.call === undefined || signatures.length !== 1) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the exported value ${symbol.name}: export functions, and keep the state in a let`,
        node,
      );
    }
    const free = FREE_KINDS.find((kind) => tags.has(kind));
    if (free !== undefined) {
      return [
        {
          kind: free,
          text: free === "assume" ? String(JSON.parse(tags.get(free) ?? '""')) : "",
          exportedName: symbol.name,
          name,
          node,
          value,
          parameters: [],
          opened: listOpened(checker, signatures[0], node),
          isBoolean: true,
          isDropping: free !== "contract",
          isMaybeBoolean: false,
        },
      ];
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
        domain: getParameterDomain(type, declaration),
        type,
      };
    });
    const returnType = signatures[0].getReturnType();
    const awaited = checker.getAwaitedType(returnType);
    if (awaited !== undefined && awaited !== returnType && isBooleanType(awaited)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the check ${symbol.name}, which returns a promise: return a boolean`,
        node,
      );
    }
    const isInvariant = tags.has("invariant");
    return [
      {
        kind: isInvariant || isBooleanType(returnType) ? "invariant" : "action",
        text: "",
        exportedName: symbol.name,
        opened: [],
        name,
        node,
        value,
        parameters,
        isBoolean: isInvariant || isBooleanType(returnType),
        isDropping: isInvariant,
        isMaybeBoolean: parameters.length === 0 && isMaybeBooleanType(returnType),
      },
    ];
  };
  return symbols.flatMap((symbol) => {
    try {
      return readFunction(symbol);
    } catch (error) {
      const isGoal = FREE_KINDS.some((kind) => getPresent(kinds.get(symbol)).has(kind));
      if (!isStateless || isGoal || !(error instanceof TlaTypeScriptError)) throw error;
      skip(symbol.name, "unsupported");
      return [];
    }
  });
};

const isEveryMember = (type: ts.Type, isMember: (member: ts.Type) => boolean): boolean =>
  type.isUnion() ? type.types.every((member) => isEveryMember(member, isMember)) : isMember(type);

const getBoolean = (value: JsValue) =>
  value instanceof Symbolic ? value.value : value === true ? TRUE : FALSE;

/** Translates a program for a proof by running its code, and its packages' code, on values that stand for every state. */
export const compileSymbolicProofSpec = (options: CompileOptions): ProofSpec => {
  const fileName = (options.fileName ?? "spec.ts").replaceAll("\\", "/");
  const system = createLanguageSystem(getProgramSystem(options, fileName), "prove-import");
  const program = createProgram(options.source, fileName, getProgramLibrary(options), system);
  const entry = program.sourceFile;
  const isLanguageFile = entry.text.includes(`@${LOWERED_TAG_PREFIX}`);
  const checker = program.checker;
  const explorer = createExplorer(entry);
  const listed = new Map<object, Set<string>>();
  let names = createNames(PROOF_NAMES);
  let unknowns = new Map<string, Parameter>();
  let terms = new Map<string, Origin>();
  let records = new Map<string, Origin>();
  let infinite: string[] = [];
  let isStale = false;
  let joined: PartCell[] | undefined;
  let shared: PartCell[][] = [];
  let unshared: TlaTypeScriptError | undefined;
  let isSharing = false;
  let isHiding = false;
  let didTryHiding = false;
  let isGuess = false;
  let hasHiddenPlace = false;

  const addListed = (origin: Origin) => {
    const paths = listed.get(origin.owner) ?? new Set();
    listed.set(origin.owner, paths.add(origin.path));
    isStale = true;
  };

  const listDecided = () => {
    const decided = [...terms].filter((term) =>
      explorer.listTests().some((test) => mentions(test.text, term[0])),
    );
    for (const term of decided) addListed(term[1]);
    return decided.length > 0;
  };

  const isListed = (origin: Origin) => {
    const paths = listed.get(origin.owner);
    if (paths === undefined) return false;
    return joined === undefined
      ? paths.has(origin.path)
      : [...paths].some((path) => getRoot(path) === getRoot(origin.path));
  };
  const list = (origin: Origin): never => {
    addListed(origin);
    throw new Restart();
  };

  const listPlaces = (text: string) => {
    const found = [...terms].filter((term) => mentions(text, term[0]));
    if (found.length === 0 || infinite.some((term) => mentions(text, term))) return;
    for (const term of found) addListed(term[1]);
    throw new Restart();
  };

  const assumptions = new Set<string>();
  const pinned = new Set<string>();
  const undescribed = new Set<string>();
  const skipped = new Map<string, SkipReason>();
  let running = "";

  const describeRunning = (text: string) => (running === "" ? text : `${running}: ${text}`);

  const addAssumption = (text: string) => assumptions.add(describeRunning(text));

  const createParameter = (path: string, domain: string) => {
    const fact = `${path} \\in ${domain}`;
    const known = unknowns.get(fact) ?? {
      name: names.getFresh(path.replace(/\W+/g, "_")),
      domain,
    };
    unknowns.set(fact, known);
    return known.name;
  };

  const heap = createHeap(
    entry,
    explorer.decide,
    (fact, name) => {
      const known = unknowns.get(fact) ?? { name: names.getFresh(name), domain: "BOOLEAN" };
      unknowns.set(fact, known);
      return new Symbolic("boolean", simple(known.name));
    },
    listPlaces,
    (term) => {
      const origin = records.get(term);
      if (origin !== undefined) list(origin);
    },
    isLanguageFile
      ? (name, value) => pinned.add(`${name} is ${JSON.stringify(value)} as the program loads`)
      : undefined,
  );
  const realm = createGlobals(heap, system.getEnvironmentVariable("NODE_ENV"), (texts) =>
    interpreter.compileFunction(texts),
  );
  const interpreter = createInterpreter(heap, realm);
  heap.settleBuiltins();
  const values = createOpenedValues({
    heap,
    checker,
    findClass: interpreter.findClass,
    createParameter,
    callOpened: (callee, receiver, args) => contracts.callOpened(callee, receiver, args),
    addAssumption,
  });
  let requireCovered = () => {};
  const contracts = createContracts({
    heap,
    checker,
    values,
    addAssumption,
    addUndescribed: (text) => undescribed.add(describeRunning(text)),
    getPath: explorer.getPath,
    requireCovered: () => requireCovered(),
    restart: () => {
      throw new Restart();
    },
  });
  heap.runStateMethod = contracts.runStateMethod;
  const loaded = (() => {
    try {
      return realm.runJobs(() => runModules(entry, system, heap, realm, interpreter));
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      throw new TlaTypeScriptError(
        "tla-ts can't prove a program that throws as it loads",
        error.node,
      );
    }
  })();
  if (loaded.isWaiting()) {
    throw new TlaTypeScriptError("tla-ts can't prove a top-level await that never settles", entry);
  }
  heap.settle();
  const snapshots = createSnapshots(heap);
  const references = createReferences(heap, snapshots);

  const attempt = () => {
    isStale = false;
    assumptions.clear();
    undescribed.clear();
    names = createNames(PROOF_NAMES);
    unknowns = new Map();
    terms = new Map();
    records = new Map();
    infinite = [];
    heap.copied.clear();
    const shapes = createShapes(heap, snapshots, {
      isListed,
      list,
      addTerm: (term, origin) => terms.set(term, origin),
      addRecord: (term, origin) => records.set(term, origin),
    });

    const listMembers = (type: ts.Type) =>
      listTypeValues(checker, type)?.map((value) => snapshots.copyValue(value));

    const isMixed = (type: ts.Type) =>
      (!isBooleanType(type) && !isStringType(type) && !isNumberType(type)) ||
      listTypeValues(checker, type)?.some(
        (value) =>
          (typeof value === "string" && !isTlaString(value)) ||
          (typeof value === "number" && !Number.isInteger(value)),
      ) === true;

    const isPlainType = (type: ts.Type) =>
      !type.isUnion() && !checker.isArrayLikeType(type) && type.getProperties().length > 0;

    const hasMixedField = (type: ts.Type, depth = 0): boolean =>
      depth < MOST_NESTED &&
      isPlainType(type) &&
      type.getProperties().every((property) => !(property.flags & ts.SymbolFlags.Optional)) &&
      type.getProperties().some((property) => {
        const fieldType = checker.getTypeOfSymbol(property);
        return (
          (isMixed(fieldType) && listMembers(fieldType) !== undefined) ||
          hasMixedField(fieldType, depth + 1)
        );
      });

    const getParameterDomain = (type: ts.Type, node: ts.Node): string => {
      const members = isMixed(type) ? listMembers(type) : undefined;
      if (members !== undefined)
        return shapes.getDomain({ kind: "choice", members, isNumbered: false });
      if (!hasMixedField(type)) return getDomain(checker, type, node);
      return `[${type
        .getProperties()
        .map(
          (property) =>
            `${property.name}: ${getParameterDomain(checker.getTypeOfSymbol(property), node)}`,
        )
        .join(", ")}]`;
    };

    const functions = readFunctions(
      entry,
      checker,
      loaded.exports,
      names.getFresh,
      getParameterDomain,
      (name, reason) => skipped.set(name, reason),
      (name) => skipped.get(name) === "unread",
    );
    const places: Place[] = [];

    const findPlace = (cell: Cell) => places.find((place) => isSameCell(place.cell, cell));

    const isWhole = (object: JsObject) => isListed({ owner: object, path: CONTENTS });

    const joints = shared
      .reduce<PartCell[][]>(joinCells, joined === undefined ? [] : [joined])
      .map((group): JointCell => ({
        kind: "joint",
        parts: group.filter((cell) => cell.kind !== "property" || !isWhole(cell.object)),
      }))
      .filter((joint) => joint.parts.length > 0);

    const copyWhole = (object: JsObject): Member => {
      const value = heap.createObject(object.className, object.prototype);
      return { text: snapshots.copyContents(object, value), value };
    };

    const holdContents = (object: JsObject, before: Omit<ObjectState, "base" | "elements">) => {
      const first = heap.createObject(object.className, before.prototype);
      first.properties = before.properties;
      first.entries = before.entries;
      first.isExtensible = before.isExtensible;
      first.time = before.time;
      first.pattern = object.pattern;
      return first;
    };

    const isLazy = (cell: Cell) => cell.kind === "contents" && cell.object.typed === undefined;

    const readPart = (cell: PartCell) =>
      cell.kind === "contents" && isLazy(cell)
        ? holdContents(cell.object, cell.object)
        : heap.resolve(readCell(cell));

    const adoptContents = (held: JsValue, object: JsObject) => {
      if (!(held instanceof JsObject)) return;
      object.prototype = held.prototype;
      object.isExtensible = held.isExtensible;
      object.properties = held.properties;
      object.entries = held.entries;
      object.time = held.time;
      object.pattern = held.pattern;
    };

    const createJoint = (values: readonly JsValue[]) =>
      shapes.createKnownChoice(snapshots.copyValue(heap.createArray(values)));

    const readCell = (cell: Cell): Stored => {
      if (cell.kind === "binding") return cell.binding.value;
      if (cell.kind === "joint") {
        return createJoint(cell.parts.map(readPart));
      }
      if (cell.kind === "contents") return shapes.createKnownChoice(copyWhole(cell.object));
      const property = getPresent(cell.object.properties.get(cell.key));
      return property.kind === "data" ? property.value : undefined;
    };

    const writeCell = (cell: PartCell, value: Stored) => {
      if (cell.kind === "binding") {
        heap.setBinding(cell.binding, value);
        return;
      }
      heap.touch(cell.object);
      if (cell.kind === "contents") {
        const contents = heap.resolve(value);
        if (contents instanceof JsObject) snapshots.copyContents(contents, cell.object);
        return;
      }
      const property = getPresent(cell.object.properties.get(cell.key));
      cell.object.properties.set(cell.key, {
        ...createDataProperty(value),
        isWritable: property.kind === "data" && property.isWritable,
        isEnumerable: property.isEnumerable,
        isConfigurable: property.isConfigurable,
      });
    };

    const openParameter = (type: ts.Type, term: string, origin: Origin, node: ts.Node): Stored => {
      const members = isMixed(type) || isListed(origin) ? listMembers(type) : undefined;
      if (members !== undefined) {
        return shapes.createChoice({ kind: "choice", members, isNumbered: false }, term);
      }
      if (isPlainType(type) && isMixed(type)) {
        const object = heap.createPlain(
          type
            .getProperties()
            .map((property) => [
              property.name,
              openParameter(
                checker.getTypeOfSymbol(property),
                `${term}.${property.name}`,
                { owner: origin.owner, path: `${origin.path}.${property.name}` },
                node,
              ),
            ]),
        );
        object.term = term;
        return object;
      }
      if (listMembers(type) === undefined) infinite.push(term);
      else terms.set(term, origin);
      if (isBooleanType(type)) return new Symbolic("boolean", simple(term));
      if (isStringType(type)) return new Symbolic("string", simple(term));
      if (isEveryMember(type, (member) => (member.flags & ts.TypeFlags.NumberLike) !== 0)) {
        const numbers = listTypeValues(checker, type)?.map(Number);
        if (numbers !== undefined) {
          explorer.bounds.set(term, {
            term,
            low: BigInt(Math.min(...numbers)),
            high: BigInt(Math.max(...numbers)),
          });
        }
        return new Symbolic("number", simple(term));
      }
      throw new TlaTypeScriptError(
        `tla-ts can't prove a value of type ${checker.typeToString(type)} through a package's code`,
        node,
      );
    };

    for (const cell of joints) {
      const shape = shapes.getShape(readCell(cell), getOrigin(cell));
      places.push({
        cell,
        name: names.getFresh(getCellName(cell)),
        shape: shape.kind === "choice" ? { ...shape, isNumbered: true } : shape,
      });
    }

    const isPartOf = (joint: JointCell, cell: Cell) =>
      joint.parts.some((part) => isSameCell(part, cell));
    const isPart = (cell: Cell) => joints.some((joint) => isPartOf(joint, cell));

    const getPart = (joint: Stored, index: number) => {
      const values = heap.resolve(joint);
      return values instanceof JsObject ? heap.get(values, String(index)) : undefined;
    };

    const joinChanges = (
      changes: readonly Change[],
      opened: readonly Opened[],
      dropped: ReadonlyMap<JsObject, ObjectState>,
    ): Change[] => {
      if (joined !== undefined) {
        for (const change of changes) {
          if (
            change.value instanceof Choice &&
            change.cell.kind !== "joint" &&
            !isPart(change.cell)
          ) {
            joined.push(change.cell);
            throw new Restart();
          }
        }
      }
      const jointChanges = opened.flatMap((place): Change[] => {
        const cell = place.cell;
        if (cell.kind !== "joint") return [];
        const joint = place.value;
        const isTouched =
          changes.some((change) => isPartOf(cell, change.cell)) ||
          (isSharing &&
            opened.some(
              (inner) =>
                isPartOf(cell, inner.cell) &&
                inner.cell.kind !== "contents" &&
                (readCell(inner.cell) !== inner.value ||
                  inner.choices.some((choice) => choice.member)),
            ));
        if (!isTouched) return [];
        const value = createJoint(
          cell.parts.map((part, index) => {
            if (part.kind !== "contents") return readPart(part);
            if (isSharing && isLazy(part)) {
              return holdContents(part.object, dropped.get(part.object) ?? part.object);
            }
            const change = changes.find((inner) => isSameCell(inner.cell, part));
            return change === undefined ? getPart(joint, index) : heap.resolve(change.value);
          }),
        );
        return joint instanceof Choice && joint.member?.text === value.member?.text
          ? []
          : [{ cell, value }];
      });
      return [...changes.filter((change) => !isPart(change.cell)), ...jointChanges];
    };

    const listOwn = (cell: PartCell): object[] => {
      if (cell.kind === "contents") return [...snapshots.listContents(cell.object)];
      const own: Held = { whole: [], records: [] };
      shapes.listHeld(readCell(cell), getOrigin(cell), own);
      return [...own.whole, ...own.records];
    };

    const listSharing = (changed: Changes): PartCell[][] | undefined => {
      const cells = [
        ...[...changed.bindings.keys()].map((binding): PartCell => ({ kind: "binding", binding })),
        ...[...changed.objects.keys()].flatMap((object): PartCell[] =>
          isWhole(object)
            ? [{ kind: "contents", object }]
            : [...object.properties]
                .filter((property) => property[1].kind === "data")
                .map((property) => ({ kind: "property", object, key: property[0] })),
        ),
      ];
      const holders = new Map<object, PartCell>();
      const groups: PartCell[][] = [];
      for (const cell of cells) {
        for (const object of listOwn(cell)) {
          const holder = holders.get(object);
          if (holder === cell) return undefined;
          if (holder === undefined) holders.set(object, cell);
          else groups.push([holder, cell]);
        }
      }
      return groups;
    };

    const isDeclared = (binding: Binding) =>
      functions.some(
        (programFunction) => programFunction.value.findBinding?.(binding.name) === binding,
      );

    const hidden = createHiddenState({ heap, snapshots, isDeclared });

    const getDeclaredChanges = (opened: readonly Opened[]): Change[] => {
      const changes = [...heap.getChanges().bindings].flatMap((changed): Change[] => {
        if (!isDeclared(changed[0])) return [];
        const cell: Cell = { kind: "binding", binding: changed[0] };
        const known = opened.find((inner) => isSameCell(inner.cell, cell));
        const choices = (known?.choices ?? []).filter((choice) => choice.member !== undefined);
        if (
          isSame(changed[0].value, known === undefined ? changed[1] : known.value) &&
          choices.every((choice) => shapes.isKept(choice))
        ) {
          return [];
        }
        return [{ cell, value: shapes.settle(changed[0].value, getOrigin(cell)) }];
      });
      hidden.note([
        ...opened.map((inner) => inner.value),
        ...changes.map((change) => change.value),
      ]);
      return changes;
    };

    const getChanges = (opened: readonly Opened[], isAction: boolean): Change[] => {
      if (isHiding) return getDeclaredChanges(opened);
      for (const place of isSharing ? opened : []) {
        const joint = place.cell;
        if (joint.kind !== "joint") continue;
        const isTouched =
          (place.value instanceof Choice && place.value.member !== undefined) ||
          opened.some(
            (inner) =>
              inner.cell.kind !== "contents" &&
              isPartOf(joint, inner.cell) &&
              readCell(inner.cell) !== inner.value,
          );
        if (!isTouched) continue;
        for (const part of joint.parts) {
          if (part.kind === "contents" && isLazy(part)) heap.openDeferred(part.object);
          else heap.resolve(readCell(part));
        }
      }
      const changed = heap.getChanges();
      if (isAction) dropWeakEntries(heap, changed);

      const getChange = (cell: Cell, before: Stored, after: Stored): Change[] => {
        const known = opened.find((inner) => isSameCell(inner.cell, cell));
        const choices = (known?.choices ?? []).filter((choice) => choice.member !== undefined);
        if (
          isSame(after, known === undefined ? before : known.value) &&
          choices.every((choice) => shapes.isKept(choice))
        ) {
          return [];
        }
        const value = shapes.settle(after, getOrigin(cell));
        return known?.value instanceof Choice &&
          value instanceof Choice &&
          value.member?.text === known.value.member?.text
          ? []
          : [{ cell, value }];
      };

      const changes = [...changed.bindings].flatMap((change) =>
        getChange({ kind: "binding", binding: change[0] }, change[1], change[0].value),
      );
      const dropped = new Map<JsObject, ObjectState>();
      for (const [object, before] of changed.objects) {
        if (isWhole(object)) {
          const cell: Cell = { kind: "contents", object };
          const isDropped =
            isAction && object.typed === undefined && references.isDropped(object, changed);
          if (isDropped) dropped.set(object, before);
          const member = copyWhole(isDropped ? holdContents(object, before) : object);
          const known = opened.find((inner) => isSameCell(inner.cell, cell))?.value;
          if (known instanceof Choice && known.member?.text === member.text) continue;
          changes.push({ cell, value: shapes.createKnownChoice(member) });
          continue;
        }
        if (!hasSameShape(object, before)) list({ owner: object, path: CONTENTS });
        for (const [key, property] of before.properties) {
          const after = getPresent(object.properties.get(key));
          if (property.kind === "data" && after.kind === "data") {
            changes.push(
              ...getChange({ kind: "property", object, key }, property.value, after.value),
            );
          }
        }
      }
      const held: Held = { whole: [], records: [] };
      for (const binding of changed.bindings.keys()) {
        shapes.listHeld(binding.value, getOrigin({ kind: "binding", binding }), held);
      }
      for (const object of changed.objects.keys()) {
        if (isWhole(object)) {
          held.whole.push(...snapshots.listContents(object));
          continue;
        }
        const count = held.whole.length;
        for (const [key, property] of object.properties) {
          if (property.kind === "data") {
            shapes.listHeld(property.value, getOrigin({ kind: "property", object, key }), held);
          }
        }
        const own = held.whole.slice(count);
        if (new Set(own).size < own.length) list({ owner: object, path: CONTENTS });
      }
      for (const object of held.whole) {
        if (object instanceof JsObject && object.term !== undefined) heap.listRecord(object.term);
      }
      const whole = new Set(held.whole);
      if (whole.size < held.whole.length || held.records.some((record) => whole.has(record))) {
        const refusal = heap.refuse(
          "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
        );
        const groups = listSharing(changed);
        if (groups?.flat().every((cell) => cell.kind !== "contents" || isLazy(cell)) !== true) {
          throw refusal;
        }
        isSharing = true;
        if (
          groups.some(
            (group) => !joints.some((joint) => group.every((cell) => isPartOf(joint, cell))),
          )
        ) {
          unshared ??= refusal;
          shared = groups.reduce(joinCells, shared);
          throw new Restart();
        }
      }
      return joinChanges(changes, opened, dropped);
    };

    const openPlaces = (news?: News) => {
      const opened: Opened[] = [];
      for (const place of places) {
        const choices: Choice[] = [];
        const shape = place === news?.place ? news.shape : place.shape;
        const value = shapes.open(shape, place.name, getOrigin(place.cell), choices);
        opened.push({ cell: place.cell, value, choices });
        if (place.cell.kind !== "joint") {
          writeCell(place.cell, value);
          continue;
        }
        let joint: JsValue;
        for (const [index, cell] of place.cell.parts.entries()) {
          const part = new Choice(() => {
            if (!isSharing) return snapshots.copyValue(getPart(value, index));
            joint ??= snapshots.copyValue(heap.resolve(value)).value;
            const held = getPart(joint, index);
            return { text: snapshots.copyValue(held).text, value: held };
          });
          opened.push({ cell, value: part, choices: [part] });
          if (isSharing && cell.kind === "contents" && isLazy(cell)) {
            heap.defer(cell.object, () => {
              heap.touch(cell.object);
              adoptContents(heap.resolve(part), cell.object);
            });
          } else writeCell(cell, part);
        }
      }
      return opened;
    };

    requireCovered = () => {
      const changed = heap.getChanges();
      const cells: { cell: Cell; value: Stored }[] = [
        ...[...changed.bindings.keys()].map((binding) => ({
          cell: { kind: "binding" as const, binding },
          value: binding.value,
        })),
        ...[...changed.objects].flatMap((change) =>
          [...change[0].properties].map((property) => ({
            cell: { kind: "property" as const, object: change[0], key: property[0] },
            value: property[1].kind === "data" ? property[1].value : undefined,
          })),
        ),
      ];
      for (const item of cells) {
        const origin = getOrigin(item.cell);
        const place = findPlace(item.cell);
        const before =
          item.cell.kind === "binding"
            ? changed.bindings.get(item.cell.binding)
            : item.cell.kind === "property"
              ? getPresent(changed.objects.get(item.cell.object)).properties.get(item.cell.key)
              : undefined;
        const known =
          before !== undefined && typeof before === "object" && before !== null && "kind" in before
            ? before.kind === "data"
              ? before.value
              : undefined
            : before;
        if (place === undefined && isSame(known, item.value)) continue;
        if (
          place === undefined ||
          !shapes.isCovering(
            place.shape,
            shapes.join(place.shape, shapes.getShape(item.value, origin), origin),
          )
        ) {
          throw heap.refuse(
            `a call whose contract stands for it, while ${getCellName(item.cell)} holds a value that the contract isn't proved for`,
          );
        }
      }
    };

    const callFree = (programFunction: ProgramFunction) => {
      heap.replaceCall = contracts.replaceCall;
      interpreter.loopRules.find = contracts.getLoopRule;
      running = programFunction.name;
      contracts.reset();
      try {
        return heap.call(
          programFunction.value,
          undefined,
          programFunction.opened.map((parameter) =>
            heap.resolve(values.open(parameter.type, parameter.name)),
          ),
        );
      } finally {
        running = "";
        heap.replaceCall = undefined;
        interpreter.loopRules.find = undefined;
      }
    };

    const callFunction = (programFunction: ProgramFunction) =>
      realm.runJobs(() =>
        programFunction.isDropping || isFree(programFunction.kind)
          ? callFree(programFunction)
          : callAction(programFunction),
      );

    const callAction = (programFunction: ProgramFunction) =>
      heap.call(
        programFunction.value,
        undefined,
        programFunction.parameters.map((parameter, index) =>
          heap.resolve(
            openParameter(
              parameter.type,
              parameter.name,
              { owner: programFunction.value, path: `argument ${index}` },
              programFunction.node,
            ),
          ),
        ),
      );

    const noteLoaded = (programFunction: ProgramFunction) => {
      const changed = heap.getChanges();
      const cells: Cell[] = [
        ...[...changed.bindings.keys()].map((binding): Cell => ({ kind: "binding", binding })),
        ...[...changed.objects.keys()].map((object): Cell => ({ kind: "contents", object })),
      ];
      if (
        cells.some(
          (cell) =>
            findPlace(cell) === undefined &&
            !places.some(
              (place) =>
                "object" in place.cell && "object" in cell && place.cell.object === cell.object,
            ),
        )
      ) {
        assumptions.add(
          `${programFunction.name}: what the code keeps between calls, such as a cache, is as it loads`,
        );
      }
    };

    const run = (programFunction: ProgramFunction, news?: News) =>
      explorer.explore(() => {
        heap.node = programFunction.node;
        let opened: ReturnType<typeof openPlaces> | undefined;
        try {
          opened = openPlaces(news);
          if (isHiding) hidden.watch();
          const result = callFunction(programFunction);
          if (programFunction.isDropping) {
            const holds = !contracts.didBreak() && heap.test(getTruth(result));
            if (isHiding) hidden.note(opened.map((inner) => inner.value));
            else noteLoaded(programFunction);
            return { result: holds, changes: [] };
          }
          if (programFunction.isBoolean) {
            const holds =
              !(isFree(programFunction.kind) && contracts.didBreak()) &&
              heap.test(getTruth(result));
            return { result: holds, changes: getChanges(opened, false) };
          }
          return { result, changes: getChanges(opened, true) };
        } catch (error) {
          if (
            error instanceof Overflow ||
            (error instanceof Thrown && !programFunction.isBoolean)
          ) {
            for (const text of heap.carried) listPlaces(text);
          }
          if (error instanceof Thrown) {
            if (isLanguageFile && opened !== undefined && programFunction.kind === "action") {
              return { result: undefined, changes: getChanges(opened, true) };
            }
            if (isHiding && opened !== undefined) hidden.note(opened.map((inner) => inner.value));
            return undefined;
          }
          if (error instanceof Refuted) return { result: false, changes: [] };
          if (error instanceof Vacuous) return { result: true, changes: [], isVacuous: true };
          if (error instanceof TlaTypeScriptError && listDecided()) throw new Restart();
          throw error;
        } finally {
          heap.restore();
        }
      });

    const readScalar = (link: Link) =>
      link.scalar.keys.reduce<JsValue>(
        (value, key) => (value instanceof JsObject ? heap.get(value, key) : undefined),
        heap.resolve(readCell(link.place.cell)),
      );

    const isLinkHeld = (link: Link) => {
      const left = heap.resolve(readCell(link.cell));
      const right = readScalar(link);
      if (isSame(left, right)) return true;
      const isComparable = [left, right].every(
        (value) => value instanceof Symbolic || isPrimitive(value),
      );
      return isComparable && explorer.isKnownTrue(heap.equals(left, right));
    };

    const isLinkKept = (link: Link) =>
      isLinkHeld(link) &&
      functions.every((programFunction) => {
        if (programFunction.isBoolean) return true;
        let isKept = true;
        explorer.explore(() => {
          heap.node = programFunction.node;
          try {
            openPlaces();
            writeCell(link.cell, readScalar(link));
            callFunction(programFunction);
            if (!isLinkHeld(link)) isKept = false;
          } catch (error) {
            if (!(error instanceof Thrown)) throw error;
            isKept = false;
          } finally {
            heap.restore();
          }
          return undefined;
        });
        return isKept;
      });

    const findLinks = (runs: ReadonlyMap<ProgramFunction, readonly Path[]>) => {
      const read = [...runs].flatMap((innerRun) =>
        innerRun[0].isBoolean ? [getInvariantText(innerRun[1])] : [],
      );
      const isRead = (place: Place) => read.some((text) => mentions(text, place.name));
      const links = new Map<Place, string>();
      for (const place of places) {
        const cell = place.cell;
        if (cell.kind === "joint" || isRead(place)) continue;
        if (listScalars(place.shape, place.name).every((scalar) => scalar.keys.length > 0))
          continue;
        const scalar = places
          .filter(isRead)
          .flatMap((other) =>
            listScalars(other.shape, other.name).map((innerScalar) => ({
              cell,
              place: other,
              scalar: innerScalar,
            })),
          )
          .find(isLinkKept)?.scalar;
        if (scalar !== undefined) links.set(place, scalar.term);
      }
      return links;
    };

    const widenPlaces = (paths: readonly Path[]) => {
      const news: News[] = [];
      let isWider = false;
      for (const change of paths.flatMap((path) => path.outcome?.changes ?? [])) {
        const cell = change.cell;
        const origin = getOrigin(cell);
        const found = findPlace(cell);
        const place = found ?? {
          cell,
          name: names.getFresh(getCellName(cell)),
          shape: shapes.getShape(readCell(cell), origin),
        };
        if (found === undefined) {
          places.push(place);
          if (cell.kind !== "binding" || !isDeclared(cell.binding)) hasHiddenPlace = true;
        }
        const shape = shapes.join(place.shape, shapes.getShape(change.value, origin), origin);
        if (found !== undefined && shapes.isCovering(place.shape, shape)) continue;
        if (shape.kind === "choice") {
          const count = place.shape.kind === "choice" ? place.shape.members.length : 0;
          const members = shape.members.slice(count);
          if (members.length > 0) news.push({ place, shape: { ...shape, members } });
        }
        place.shape = shape;
        isWider = true;
      }
      return { news, isWider };
    };

    const followNews = (first: readonly News[]) => {
      const waiting = [...first];
      for (let news = waiting.pop(); news !== undefined; news = waiting.pop()) {
        for (const programFunction of functions) {
          if (programFunction.isBoolean) continue;
          waiting.push(...widenPlaces(run(programFunction, news)).news);
        }
      }
    };

    const isLenient =
      functions.some((programFunction) => isFree(programFunction.kind)) &&
      functions.every((programFunction) => programFunction.kind !== "invariant");

    const runOrSkip = (programFunction: ProgramFunction) => {
      try {
        return run(programFunction);
      } catch (error) {
        const isUnsupported =
          error instanceof TlaTypeScriptError ||
          (error instanceof Overflow && (joined !== undefined || listed.size === 0));
        if (!isLenient || isFree(programFunction.kind) || !isUnsupported) throw error;
        skipped.set(programFunction.exportedName, "unread");
        throw new Restart();
      }
    };

    const describeRun = (programFunction: ProgramFunction, paths: readonly Path[]) =>
      [
        joinPaths(paths, (outcome) =>
          outcome !== undefined &&
          (programFunction.isBoolean ||
            outcome.result === false ||
            (outcome.result instanceof Symbolic && outcome.result.type === "boolean"))
            ? getBoolean(getTruth(outcome.result))
            : TRUE,
        ),
        joinPaths(paths, (outcome) => (outcome === undefined ? TRUE : FALSE)),
        ...places.map((place) =>
          joinPaths(paths, (outcome) => {
            const change = outcome?.changes.find((inner) => findPlace(inner.cell) === place);
            return change === undefined
              ? simple(place.name)
              : shapes.getTerm(place.shape, change.value, place.name, getOrigin(place.cell));
          }),
        ),
      ]
        .map((value) => value.text)
        .join("\n");

    const runHiding = () => {
      for (let round = 0; round < MOST_ROUNDS; round++) {
        const frozenCount = heap.frozen.size;
        const runs = new Map<ProgramFunction, Path[]>();
        const isComplete = hidden.follow(
          functions,
          (programFunction) => {
            const paths = run(programFunction);
            if (widenPlaces(paths).isWider) return undefined;
            if (!runs.has(programFunction)) runs.set(programFunction, paths);
            return describeRun(programFunction, paths);
          },
          isGuess,
        );
        if (isComplete && heap.frozen.size === frozenCount) return runs;
      }
      throw new Observed();
    };

    const isFilling = (programFunction: ProgramFunction, paths: readonly Path[]) =>
      programFunction.isBoolean &&
      !isFree(programFunction.kind) &&
      paths.some((path) =>
        path.outcome?.changes.some(
          (change) => change.cell.kind !== "binding" || !isDeclared(change.cell.binding),
        ),
      );

    const runAll = () => {
      let round = 0;
      for (;;) {
        const frozenCount = heap.frozen.size;
        const copiedCount = heap.copied.size;
        const memberCount = countMembers(places);
        let isWider = false;
        const runs = new Map<ProgramFunction, Path[]>();
        for (const programFunction of functions) {
          const paths = runOrSkip(programFunction);
          runs.set(programFunction, paths);
          if (!didTryHiding && isFilling(programFunction, paths)) throw new Filled();
          const widened = widenPlaces(paths);
          if (widened.isWider) isWider = true;
          followNews(widened.news);
        }
        if (!isWider && heap.frozen.size === frozenCount && heap.copied.size === copiedCount) {
          return runs;
        }
        if (countMembers(places) === memberCount) round++;
        if (round === MOST_ROUNDS) {
          throw new TlaTypeScriptError(
            "tla-ts can't prove a state that nests deeper with each step",
            entry,
          );
        }
      }
    };
    const runs = isHiding ? runHiding() : runAll();
    const links = findLinks(runs);
    return isStale ? undefined : { runs, places, joints, links, shapes, findPlace, readCell };
  };

  const keepUnless = <Result>(run: () => Result) => {
    const known = {
      joined,
      shared,
      unshared,
      isSharing,
      names,
      unknowns,
      terms,
      records,
      infinite,
    };
    const knownListed = [...listed].map((paths) => [paths[0], new Set(paths[1])] as const);
    const knownFrozen = [...heap.frozen];
    const knownWritten = [...heap.written];
    const knownCopied = [...heap.copied];
    try {
      return run();
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      ({ joined, shared, unshared, isSharing, names, unknowns, terms, records, infinite } = known);
      listed.clear();
      for (const [owner, paths] of knownListed) listed.set(owner, paths);
      heap.frozen.clear();
      for (const object of knownFrozen) heap.frozen.add(object);
      heap.written.clear();
      for (const object of knownWritten) heap.written.add(object);
      heap.copied.clear();
      for (const object of knownCopied) heap.copied.add(object);
      return undefined;
    }
  };

  const solveHiding = () => {
    didTryHiding = true;
    isHiding = true;
    const found = keepUnless(() => {
      joined = undefined;
      shared = [];
      isSharing = false;
      listed.clear();
      for (;;) {
        try {
          const complete = attempt();
          if (complete !== undefined) return complete;
        } catch (error) {
          if (error instanceof Overflow) throw error.error;
          if (error instanceof Observed)
            throw heap.refuse("a cache that changes what a function does");
          if (!(error instanceof Restart)) throw error;
        }
      }
    });
    if (found === undefined) isHiding = false;
    else heap.written.clear();
    return found;
  };

  const solve = (): NonNullable<ReturnType<typeof attempt>> => {
    let overflow: TlaTypeScriptError | undefined;
    for (;;) {
      try {
        const complete = attempt();
        if (complete !== undefined) return complete;
      } catch (error) {
        isGuess = error instanceof PathOverflow && hasHiddenPlace && !didTryHiding;
        if (error instanceof Filled || isGuess) {
          const found = solveHiding();
          if (found !== undefined) return found;
          if (error instanceof Filled) continue;
        }
        if (error instanceof Overflow) {
          if (joined === undefined && listed.size > 0) joined = [];
          else {
            overflow ??= unshared ?? error.error;
            if (!(error instanceof PathOverflow && listDecided())) throw overflow;
          }
        } else if (!(error instanceof Restart)) {
          throw error instanceof TlaTypeScriptError ? (unshared ?? overflow ?? error) : error;
        }
      }
    }
  };

  const solveTogether = (cells: readonly PartCell[]) =>
    keepUnless(() => {
      joined = [...(joined ?? []), ...cells];
      return solve();
    });

  const solved = solve();
  const apart = solved.places.flatMap((place) =>
    place.cell.kind === "joint" || isConstantShape(place.shape) ? [] : [place.cell],
  );
  const proof =
    isHiding || joined === undefined || apart.length === 0
      ? solved
      : (solveTogether(apart) ?? solved);
  const places = proof.places;
  const shapes = proof.shapes;

  const variables = places.filter((place) => !isConstantShape(place.shape));
  if (variables.length === 0 && places.length > 0) {
    throw heap.refuse("a state that holds only times and random values, which the host picks");
  }
  const theoremFunctions = [...proof.runs.keys()].filter((programFunction) =>
    isFree(programFunction.kind),
  );
  if (variables.length === 0 && theoremFunctions.length === 0) {
    throw new TlaTypeScriptError(
      "tla-ts finds no state to prove: no exported function changes any",
      entry,
    );
  }
  for (const cell of [
    ...places.map((place) => place.cell),
    ...proof.joints.flatMap((joint) => joint.parts),
  ]) {
    if ("object" in cell && heap.copied.has(cell.object)) {
      throw heap.refuse(
        `a write to ${getCellName(cell)} of an object that an action also replaces: do one of them`,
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
  const theorems: Theorem[] = [];
  const checks: string[] = [];
  const addCheck = (name: string, count: number) =>
    checks.push(
      `${name} holds at the end of each of its ${count} paths, which leaves the prover nothing to show`,
    );
  const unproved: string[] = [];
  for (const [programFunction, paths] of proof.runs) {
    const isWriting = paths.some((path) =>
      path.outcome?.changes.some((change) =>
        variables.includes(getPresent(proof.findPlace(change.cell))),
      ),
    );
    const isThrowing = paths.some((path) => path.outcome === undefined);
    if (programFunction.isBoolean) {
      if (isWriting && !isFree(programFunction.kind)) {
        throw new TlaTypeScriptError(
          `tla-ts can't tell whether ${programFunction.name} is an action or an invariant: it returns a boolean, as an invariant does, and writes the state, as an action does. Return nothing from an action, and write no state in an invariant`,
          programFunction.node,
        );
      }
      const body = getInvariantText(paths);
      const invariant = createOperator(programFunction, body);
      const isStateful = variables.some((place) => mentions(body, place.name));
      if (isFree(programFunction.kind) && !(programFunction.kind === "law" && isStateful)) {
        const count = paths.filter((path) => path.outcome?.isVacuous !== true).length;
        if (count === 0) {
          throw new TlaTypeScriptError(
            `No input meets what ${programFunction.name} assumes, so a proof of it would say nothing`,
            programFunction.node,
          );
        }
        if (programFunction.kind === "assume") {
          if (body !== TRUE.text) {
            throw new TlaTypeScriptError(
              `TLA.assume says what isn't so as the program loads: ${programFunction.text}`,
              programFunction.node,
            );
          }
          assumptions.add(`${programFunction.text}, as the program loads`);
          continue;
        }
        if (body === TRUE.text) addCheck(programFunction.name, count);
        theorems.push({
          ...invariant,
          text: `${formatCall(invariant)} ==\n  ${body}`,
          scope: programFunction.kind === "init" ? "initial" : isStateful ? "typed" : "constant",
        });
        continue;
      }
      if (isLanguageFile && body === TRUE.text) addCheck(programFunction.name, paths.length);
      invariants.push(invariant);
      invariantDefinitions.push({
        name: invariant.name,
        text: `${formatCall(invariant)} ==\n  ${body}`,
      });
      continue;
    }
    if (!isWriting && programFunction.isMaybeBoolean) {
      const returned = joinPaths(paths, (outcome) =>
        outcome?.result === false ||
        (outcome?.result instanceof Symbolic && outcome.result.type === "boolean")
          ? getBoolean(outcome.result)
          : TRUE,
      );
      if (returned.text !== TRUE.text) {
        throw new TlaUnsettledCheckError(programFunction.name, programFunction.node);
      }
    }
    if (!isWriting && !isThrowing) continue;
    const isThrown = joinPaths(paths, (outcome) => (outcome === undefined ? TRUE : FALSE));
    const steps = variables.map((place) => {
      const next = joinPaths(paths, (outcome) => {
        const change = outcome?.changes.find((inner) => proof.findPlace(inner.cell) === place);
        return change === undefined
          ? simple(place.name)
          : shapes.getTerm(place.shape, change.value, place.name, getOrigin(place.cell));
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
  for (const [name, reason] of skipped) {
    if (reason === "temporal") unproved.push(name);
    else assumptions.add(`${name} changes nothing that the laws and the contracts read`);
  }
  return {
    name: getModuleName(fileName),
    assumptions: [...pinned, ...assumptions],
    checks,
    undescribed: [...undescribed],
    unproved,
    source: formatProofModule({
      name: getModuleName(fileName),
      variables: variables.map((place) => ({
        name: place.name,
        domain: proof.links.has(place)
          ? `{${proof.links.get(place)}}`
          : shapes.getDomain(place.shape),
        init: `${place.name} = ${formatEquated(shapes.getTerm(place.shape, proof.readCell(place.cell), "", getOrigin(place.cell)))}`,
      })),
      definitions: [],
      actions,
      invariantDefinitions,
      invariants,
      theorems,
      isEachInvariantProved: true,
    }),
  };
};
