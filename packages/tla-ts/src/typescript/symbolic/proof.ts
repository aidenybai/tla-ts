import ts from "@typescript/typescript6";
import type { CompileOptions } from "../../compile";
import { TlaTypeScriptError, TlaUnknownValueError, TlaUnsettledCheckError } from "../../errors";
import { getPresent } from "../../get-present";
import { createNames } from "../names";
import { getModuleName, getUnmetMessage, type AssumingLaw, type ProofSpec } from "../proof";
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
  formatExampleModule,
  formatLawModule,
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
import {
  getValueSymbol,
  listExports,
  listMarkedExports,
  type ListedExport,
} from "../proof-translate";
import { getTags, isSearchLimit, TEMPORAL_TAGS } from "../spec/tags";
import { isTlaString } from "../spec/units";
import { createLanguageSystem } from "../../contracts/language-system";
import { getProgramSystem } from "../system";
import { getTruth } from "./arithmetic";
import { createGlobals } from "./builtins";
import { createFileChecker } from "./file-checker";
import { createHeap, hasSameShape, Thrown, type LostPart, type ObjectState } from "./heap";
import { isHoldingObjects } from "./held-objects";
import {
  isEachName,
  isNeverStopped,
  isOnlyPushedTo,
  listPushed,
  listPushedAnywhere,
} from "./growing-lists";
import { createInterpreter } from "./interpreter";
import { createFileParser, runModules } from "./modules";
import { LOWERED_TAG_PREFIX } from "../../contracts/lowered-tags";
import {
  isHoldingFunction,
  listClassMembers,
  type ClassMember,
  type OpenedParameter,
} from "./class-members";
import { createCastSearch, createClassReach } from "./class-reach";
import { createContracts, Refuted, Vacuous } from "./contracts";
import { findNumberDomain } from "./number-domains";
import { createOpenedValues } from "./opened-values";
import { readModuleValues } from "./module-values";
import { isMaybeShared, isMaybeWriting, isWritingObjects, readStateUse } from "./read-state";
import { createApartCheck, createFieldFinder } from "./static-fields";
import { ANY_NAME, listRewritten } from "./rewritten-names";
import { createReferences } from "./references";
import { createPackageSearch } from "./package-writes";
import type { PossibleWrites } from "./possible-writes";
import { createChangeSearch } from "./running-code";
import { requireKnownChanges } from "./skipped-code";
import { dropWeakEntries } from "./weak-entries";
import {
  countShapeMembers,
  createShapes,
  isConstantShape,
  isMaybeObjectShape,
  listScalars,
  Overflow,
  type Origin,
  type Scalar,
  type Shape,
  type Held,
} from "./shapes";
import { createSnapshots } from "./snapshots";
import {
  ANY_KEY,
  Choice,
  createDataProperty,
  Impossible,
  isPrimitive,
  isSame,
  isUnknown,
  JsObject,
  listParts,
  PrivateName,
  Symbolic,
  type Binding,
  type ChangedKeys,
  type JsValue,
  type Key,
  type Member,
  type MemberKey,
  type Stored,
} from "./values";
import { isSuspending } from "./written-only";

const MOST_DECISIONS = 200;

const MOST_PATHS = 2_000;

const MOST_ROUNDS = 20;

const MOST_NESTED = 20;

const MOST_PUSHES = 8;

class Restart {}

class RunAgain extends Restart {}

class Postponed extends RunAgain {}

interface Decision {
  test: Value;
  key: string;
  isTaken: boolean;
}

type PartCell =
  | { kind: "binding"; binding: Binding }
  | { kind: "property"; object: JsObject; key: MemberKey }
  | { kind: "contents"; object: JsObject };

type Cell = PartCell | { kind: "joint" };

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
  held: ListedExport;
  name: string;
  node: ts.Node;
  value: JsObject;
  parameters: (Parameter & { type: ts.Type })[];
  /** The parameters of a law or a contract, whose values open part by part. */
  opened: OpenedParameter[];
  isBoolean: boolean;
  /** Whether the proof drops what the function writes. */
  isDropping: boolean;
  isMaybeBoolean: boolean;
  /** Whether this is what a law or an invariant does to the state. */
  isLawStep?: boolean;
  /** The public member of an exported class that this runs. */
  member?: ClassMember;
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
  /** Whether the contract says nothing about the path. */
  isVacuous?: boolean;
  isAssumedAway?: boolean;
  /** Whether the path ends in a loop after something that the contract needs didn't hold. */
  isBroken?: boolean;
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
  if (left.kind === "joint") return right.kind === "joint";
  if (left.kind === "contents") return right.kind === "contents" && left.object === right.object;
  return right.kind === "property" && left.object === right.object && left.key === right.key;
};

const getCellName = (cell: Cell) =>
  cell.kind === "binding"
    ? cell.binding.name
    : cell.kind === "joint"
      ? "state"
      : cell.kind === "property"
        ? getKeyName(cell.key).replace(/^#/, "")
        : cell.object.className.toLowerCase();

const findTorn = (
  places: readonly Place[],
  parts: readonly PartCell[],
  copied: ReadonlySet<JsObject>,
) => {
  for (const cell of [...places.map((place) => place.cell), ...parts]) {
    if ("object" in cell && copied.has(cell.object)) return cell;
  }
  return undefined;
};

const getOrigin = (cell: Cell): Origin =>
  cell.kind === "binding"
    ? { owner: cell.binding, path: "" }
    : cell.kind === "joint"
      ? { owner: cell, path: "" }
      : { owner: cell.object, path: cell.kind === "property" ? getKeyName(cell.key) : CONTENTS };

const CONTENTS = "[]";

const getRoot = (path: string) => path.split(".")[0];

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
        isTaken: true,
      });
    }
    return decisions[position++].isTaken !== test.isNegated;
  };

  const isKnownTrue = (test: JsValue) =>
    test === true ||
    (test instanceof Symbolic &&
      (decisions ?? []).some(
        (decision) => decision.key === test.key && decision.isTaken !== test.isNegated,
      ));

  const explore = (run: () => Outcome): Path[] => {
    const paths: Path[] = [];
    decisions = [];
    for (;;) {
      position = 0;
      const outcome = run();
      paths.push({ decisions: decisions.map((decision) => ({ ...decision })), outcome });
      if (paths.length > MOST_PATHS) {
        throw new Overflow(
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

  const getPath = () =>
    (decisions ?? [])
      .slice(0, position)
      .map((decision) => `${decision.isTaken ? "" : "~"}${decision.key}`)
      .join(" & ");

  const listAnswers = (start: number) => (decisions ?? []).slice(start, position);

  return { decide, explore, isKnownTrue, getPath, listAnswers, countAnswers: () => position };
};

type SkipReason = "temporal" | "unread";

const SEARCHED_TAGS = [...TEMPORAL_TAGS.keys(), "always", "leadsTo", "refines"];

const findClassSymbol = (checker: ts.TypeChecker, symbol: ts.Symbol) => {
  const found = getValueSymbol(checker, symbol);
  return found !== undefined && (found.flags & ts.SymbolFlags.Class) !== 0 ? found : undefined;
};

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
      const isOptional =
        declaration !== undefined &&
        ts.isParameter(declaration) &&
        checker.isOptionalParameter(declaration);
      return [{ name: parameter.name, type, isOptional }];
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
        isOptional: (property.flags & ts.SymbolFlags.Optional) !== 0,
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
  skipTemporal: (name: string) => void,
  skipUnread: (held: ListedExport, label: string, error: unknown) => never,
  isSkipped: (name: string) => boolean,
  listMembers: (symbol: ts.Symbol, value: JsObject) => ClassMember[],
): ProgramFunction[] => {
  const listed = listExports(entry, checker).filter((held) => {
    const declaration = getValueSymbol(checker, held.symbol)?.declarations?.[0];
    return declaration === undefined || !isSearchLimit(declaration);
  });
  const names = new Map(
    listed.flatMap((held): [string, string][] =>
      exports.has(held.path) ? [[held.path, getFresh(held.path.replaceAll(".", "_"))]] : [],
    ),
  );
  const kinds = new Map(
    listed.map((held) => {
      const declaration = getValueSymbol(checker, held.symbol)?.declarations?.[0];
      return [
        held.symbol,
        declaration === undefined ? new Map<string, string>() : getTags(declaration),
      ];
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
          (signature) => signature.parameters.length === 0 && isReturning(signature, isBooleanType),
        ));
  const isStateless = hasFree && !listed.some((held) => isInvariantSymbol(held.symbol));
  const readFunction = (held: ListedExport): ProgramFunction[] => {
    const symbol = held.symbol;
    const value = exports.get(held.path)?.value;
    const name = names.get(held.path);
    const tags = getPresent(kinds.get(symbol));
    if (name === undefined || isSkipped(held.path)) return [];
    if (SEARCHED_TAGS.some((tag) => tags.has(tag))) {
      skipTemporal(held.path);
      return [];
    }
    if (hasFree && !(value instanceof JsObject)) return [];
    const node = symbol.declarations?.[0] ?? entry;
    const classSymbol = findClassSymbol(checker, symbol);
    if (hasFree && value instanceof JsObject && value.isConstructor && classSymbol !== undefined) {
      return listMembers(classSymbol, value).map((member) => ({
        kind: "action",
        text: "",
        held,
        name: getFresh(`${name}_${member.name.replace(/\W+/g, "_")}`),
        node: member.node,
        value,
        parameters: [],
        opened: member.opened,
        isBoolean: false,
        isDropping: false,
        isMaybeBoolean: false,
        member,
      }));
    }
    const signatures = checker.getTypeOfSymbolAtLocation(symbol, node).getCallSignatures();
    if (!(value instanceof JsObject) || value.call === undefined || signatures.length !== 1) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the exported value ${held.path}: export functions, and keep the state in a let`,
        node,
      );
    }
    const free = FREE_KINDS.find((kind) => tags.has(kind));
    if (free !== undefined) {
      return [
        {
          kind: free,
          text: free === "assume" ? String(JSON.parse(tags.get(free) ?? '""')) : "",
          held,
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
          `tla-ts can't prove ${held.path}, whose number of arguments varies`,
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
    const isInvariant = tags.has("invariant");
    const isBoolean = isInvariant || isReturning(signatures[0], isBooleanType);
    return [
      {
        kind: isBoolean ? "invariant" : "action",
        text: "",
        held,
        opened: [],
        name,
        node,
        value,
        parameters,
        isBoolean,
        isDropping: isInvariant,
        isMaybeBoolean: parameters.length === 0 && isReturning(signatures[0], isMaybeBooleanType),
      },
    ];
  };
  return listed.flatMap((held) => {
    try {
      return readFunction(held);
    } catch (error) {
      const isGoal = FREE_KINDS.some((kind) => getPresent(kinds.get(held.symbol)).has(kind));
      const isClass = hasFree && findClassSymbol(checker, held.symbol) !== undefined;
      if (isGoal || (!isStateless && !isClass)) throw error;
      return skipUnread(held, held.path, error);
    }
  });
};

const isReturning = (signature: ts.Signature, isMember: (type: ts.Type) => boolean) => {
  const declaration = signature.declaration;
  const isPromise =
    declaration !== undefined &&
    !ts.isJSDocSignature(declaration) &&
    declaration.type === undefined &&
    isSuspending(declaration);
  return !isPromise && isMember(signature.getReturnType());
};

const listBooleanSignatures = (checker: ts.TypeChecker, symbol: ts.Symbol, entry: ts.SourceFile) =>
  checker
    .getTypeOfSymbolAtLocation(symbol, entry)
    .getCallSignatures()
    .filter((signature) => isReturning(signature, isBooleanType));

const getLabel = (programFunction: ProgramFunction) =>
  programFunction.member === undefined
    ? programFunction.held.path
    : `${programFunction.held.path}.${programFunction.member.name}`;

const isEveryMember = (type: ts.Type, isMember: (member: ts.Type) => boolean): boolean =>
  type.isUnion() ? type.types.every((member) => isEveryMember(member, isMember)) : isMember(type);

const getBoolean = (value: JsValue) =>
  value instanceof Symbolic ? value.value : value === true ? TRUE : FALSE;

const PASSES = [
  { part: "statement", isLeavingPackages: true },
  { part: "statement", isLeavingPackages: false },
  { part: "block", isLeavingPackages: false },
  { part: "export", isLeavingPackages: false },
] as const;

interface Skipping {
  /** How much the prover skips around code that it can't follow: a statement, a whole `try` or the exported function. */
  part: (typeof PASSES)[number]["part"];
  /** Why it skips code of an exported function, by the function's label. */
  causes: Map<string, unknown>;
  /** Whether a claim reads a private field that skipped code may write. */
  isPrivateLost: boolean;
  /** Whether an export that stops inside a package is left out at once, where no claim reads state: a run in parts takes long there and seldom helps. */
  isLeavingPackages: boolean;
  hasLeftPackage: boolean;
}

const translate = (options: CompileOptions, skipping: Skipping): ProofSpec => {
  const fileName = (options.fileName ?? "spec.ts").replaceAll("\\", "/");
  const system = createLanguageSystem(getProgramSystem(options, fileName), "prove-import");
  const program = createProgram(options.source, fileName, getProgramLibrary(options), system);
  const entry = program.sourceFile;
  const checker = createFileChecker(program.checker, new Set(program.sourceFiles));
  const isLanguageFile =
    entry.text.includes(`@${LOWERED_TAG_PREFIX}`) || listMarkedExports(entry, checker).length > 0;
  const explorer = createExplorer(entry);
  const listed = new Map<object, Set<string>>();
  let names = createNames(PROOF_NAMES);
  let unknowns = new Map<string, Parameter>();
  let terms = new Map<string, Origin>();
  let records = new Map<string, Origin>();
  let infinite: string[] = [];
  let isStale = false;
  let joined: PartCell[] | undefined;
  let growing: PartCell | undefined;

  const addListed = (origin: Origin) => {
    const paths = listed.get(origin.owner) ?? new Set();
    listed.set(origin.owner, paths.add(origin.path));
    isStale = true;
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

  const assumptions = new Set<string>();
  const pinned = new Set<string>();
  const undescribed = new Set<string>();
  const skipped = new Map<string, SkipReason>();
  const ruled = new Set<string>();
  const stepping = new Set<string>();
  const usingChannels = new Set<string>();
  const hostsOfCalls = new Map<string, JsObject[]>();
  const handedToCalls = new Map<string, (JsObject | Cell)[]>();
  const skippingCalls = new Set<string>();
  const restrictingCalls = new Set<string>();
  let running = "";
  let given: JsValue[] = [];

  const describeRunning = (text: string) => (running === "" ? text : `${running}: ${text}`);

  const addAssumption = (text: string) => assumptions.add(describeRunning(text));

  const answers = new Set<string>();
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
    (fact, name, questions) => {
      const known = unknowns.get(fact) ?? { name: names.getFresh(name), domain: "BOOLEAN" };
      unknowns.set(fact, known);
      answers.add(known.name);
      return new Symbolic("boolean", simple(known.name), undefined, false, questions);
    },
    (text) => {
      const found = [...terms].filter((term) => mentions(text, term[0]));
      if (found.length === 0 || infinite.some((term) => mentions(text, term))) return;
      for (const term of found) addListed(term[1]);
      throw new Restart();
    },
    (term) => {
      const origin = records.get(term);
      if (origin !== undefined) list(origin);
    },
    {
      count: explorer.countAnswers,
      getPath: explorer.getPath,
      listSince: (start) => {
        const facts = new Map([...unknowns].map((fact) => [fact[1].name, fact[0]]));
        return explorer.listAnswers(start).map((decision) => ({
          key: [
            decision.key,
            ...[...decision.key.matchAll(/\w+/g)].flatMap((name) => facts.get(name[0]) ?? []),
          ].join(" "),
          isTaken: decision.isTaken,
        }));
      },
    },
    () => {
      throw new RunAgain();
    },
    () => {
      throw new Postponed();
    },
    isLanguageFile
      ? (name, value) => pinned.add(`${name} is ${JSON.stringify(value)} as the program loads`)
      : undefined,
  );
  const realm = createGlobals(heap, system.getEnvironmentVariable("NODE_ENV"), (texts) =>
    interpreter.compileFunction(texts),
  );
  const files = program.sourceFiles.filter((file) => !file.isDeclarationFile);
  const parse = createFileParser();
  let findChanges: ReturnType<typeof createChangeSearch> | undefined;
  const changesOfParts = new Map<ts.Node, ChangedKeys>();
  const changesOfFiles = new Map<ts.Node, ChangedKeys>();
  const lostParts: LostPart[] = [];
  let hasReadPackages = false;
  const waitingPackages: ts.StringLiteralLike[] = [];
  const packageFiles: (PossibleWrites | undefined)[] = [];
  const unwritten = new Set<Key>();
  const packages = createPackageSearch(entry.fileName, system, parse);
  heap.listChanges = (part, search) => {
    const changes = search.isWhole ? changesOfFiles : changesOfParts;
    const known = search.isAssumed ? undefined : changes.get(part);
    if (known !== undefined) return known;
    findChanges ??= createChangeSearch(files, checker, (specifier) => {
      if (hasReadPackages) return packages.listWrites(specifier);
      waitingPackages.push(specifier);
      return [];
    });
    const found = findChanges(part, search);
    if (!search.isAssumed) changes.set(part, found);
    return found;
  };
  const loseBuiltins = (part: LostPart) => {
    lostParts.push(part);
    heap.loseBuiltins(part);
  };
  const isWriting = (file: PossibleWrites | undefined, key: Key) => {
    if (file === undefined) return true;
    return key === ANY_KEY ? file.isWritingAny() : typeof key === "string" && file.isWriting(key);
  };
  const isPermanent = (object: JsObject | undefined, key: Key) => {
    if (object?.host === undefined) return false;
    const descriptor = Object.getOwnPropertyDescriptor(object.host, key);
    return descriptor?.writable === false && descriptor.configurable === false;
  };
  heap.readPackages = (key, object) => {
    const isSettled = packageFiles.length === 0 || unwritten.has(key);
    if (waitingPackages.length === 0 && isSettled) return;
    if (isPermanent(object, key)) return;
    const found = waitingPackages.splice(0).flatMap(packages.listPossible);
    if (found.length > 0) unwritten.clear();
    packageFiles.push(...found);
    if (packageFiles.length === 0 || unwritten.has(key)) return;
    unwritten.add(key);
    if (!packageFiles.some((file) => isWriting(file, key))) return;
    hasReadPackages = true;
    packageFiles.length = 0;
    changesOfParts.clear();
    changesOfFiles.clear();
    for (const part of lostParts) heap.loseBuiltins(part);
    throw new Restart();
  };
  let rewritten: ReadonlySet<string> | undefined;
  heap.isRewritten = (name) => {
    rewritten ??= listRewritten(files);
    return rewritten.has(name) || rewritten.has(ANY_NAME);
  };
  const interpreter = createInterpreter(heap, realm, checker);
  heap.settleBuiltins();
  const values = createOpenedValues({
    heap,
    checker,
    findClass: interpreter.findClass,
    isReachable: createClassReach(checker, files, (declaration) => {
      const tags = getTags(declaration);
      return FREE_KINDS.some((kind) => tags.has(kind));
    }),
    isCasting: createCastSearch(checker, files),
    createParameter,
    callOpened: (callee, receiver, args) => contracts.callOpened(callee, receiver, args),
    constructOpened: (callee, args) => contracts.constructOpened(callee, args),
    addAssumption,
  });
  let requireCovered = () => {};
  const contracts = createContracts({
    heap,
    checker,
    values,
    addAssumption,
    addUndescribed: (text) => undescribed.add(describeRunning(text)),
    getPath: () => `${running} ${explorer.getPath()}`,
    requireCovered: () => requireCovered(),
    isHoldingObjects: () =>
      isHoldingObjects({
        files,
        checker,
        isChannel: (declaration) => {
          const value = moduleValues.get(declaration)?.binding.value;
          return value instanceof JsObject && heap.channels.has(value);
        },
      }),
    restart: () => {
      throw new RunAgain();
    },
  });
  heap.runStateMethod = contracts.runStateMethod;
  let isLawRunning = false;
  heap.isCallRunning = () => isLawRunning || contracts.isCallRunning();
  heap.reopenArguments = values.reopen;
  heap.notePrivateLost = () => {
    skipping.isPrivateLost = true;
  };
  heap.declareShared = values.declareShared;
  heap.isMaybeSame = values.isMaybeSame;
  heap.isMaybeOfClass = values.isMaybeOfClass;
  heap.isOutOfReach = values.isOutOfReach;
  heap.isOfOtherClass = values.isOfOtherClass;
  heap.isMaybeHost = values.isMaybeHost;
  heap.hasStartingLength = values.hasStartingLength;
  heap.requireListLength = values.requireListLength;
  heap.assumePlain = values.assumePlain;
  heap.isIndexed = values.isIndexed;
  heap.isRemoved = values.isRemoved;
  heap.noteRemoved = values.noteRemoved;
  heap.shareMember = values.shareMember;
  heap.createUnknownList = (path, first) => {
    const unknownList = heap.createArray([]);
    unknownList.base = values.createBase(undefined, `${path} ${unknownList.id}`, first);
    return unknownList;
  };
  heap.createUnknownText = (place) => {
    const text = simple(createParameter(place, "STRING"));
    const length = simple(createParameter(`${place}.length`, "Nat"));
    heap.unknownTextLengths.set(text.text, new Symbolic("number", length));
    return new Symbolic("string", text);
  };
  heap.createUnknownCount = (place, width) =>
    new Symbolic(
      "number",
      simple(createParameter(place, Number.isFinite(width) ? `0..${width}` : "Nat")),
    );
  const loaded = (() => {
    try {
      return runModules(entry, program.sourceFiles, system, heap, realm, interpreter, parse);
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      throw new TlaTypeScriptError(
        "tla-ts can't prove a program that throws as it loads",
        error.node,
      );
    }
  })();
  const moduleValues = readModuleValues(loaded.scopes);
  heap.settle();
  const snapshots = createSnapshots(heap);
  const references = createReferences(heap, snapshots);

  const isConstantFixed = () => !files.some(isWritingObjects);

  const claims = listExports(entry, checker).flatMap((held) => {
    const declaration = getValueSymbol(checker, held.symbol)?.declarations?.[0];
    const tags = declaration === undefined ? new Map<string, string>() : getTags(declaration);
    return declaration !== undefined &&
      ([...FREE_KINDS, "invariant"].some((kind) => tags.has(kind)) ||
        listBooleanSignatures(checker, held.symbol, entry).length > 0)
      ? [declaration]
      : [];
  });

  const listReads = (readers: readonly ts.Declaration[]) => {
    const isFixed = isConstantFixed();
    return readStateUse(checker, readers, files, moduleValues).states.filter(
      (state) => !state.isAssigned && !(isFixed && state.kind === "constant"),
    );
  };

  const createTornError = (cell: PartCell) =>
    heap.refuse(
      `a write to ${getCellName(cell)} of an object that an action also replaces: do one of them`,
    );

  const attempt = () => {
    isStale = false;
    const lostCount = heap.countLost();
    assumptions.clear();
    undescribed.clear();
    names = createNames(PROOF_NAMES);
    unknowns = new Map();
    terms = new Map();
    records = new Map();
    infinite = [];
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

    const skipUnread = (held: ListedExport, label: string, error: unknown): never => {
      const cause = error instanceof Overflow ? error.error : error;
      if (!(cause instanceof TlaTypeScriptError)) throw error;
      const reads = listReads(claims);
      const declaration = getValueSymbol(checker, held.symbol)?.declarations?.[0];
      const classSymbol = findClassSymbol(checker, held.symbol);
      if (
        reads.length > 0 &&
        (declaration === undefined ||
          (classSymbol !== undefined && isHoldingFunction(checker, classSymbol)) ||
          isMaybeWriting(
            reads,
            readStateUse(checker, [declaration], files, moduleValues),
            isConstantFixed(),
          ))
      ) {
        heap.lostState ??= new TlaUnknownValueError(
          `tla-ts can't prove that ${label} leaves ${reads[0].name} alone, which a law, a contract or an invariant reads: ${cause.message}`,
        );
      }
      loseBuiltins({
        node: declaration ?? ts.findAncestor(held.symbol.declarations?.[0], ts.isStatement),
        cause,
        isAssumed: true,
      });
      skipped.set(held.path, "unread");
      throw new Restart();
    };

    const read = readFunctions(
      entry,
      checker,
      loaded.exports,
      names.getFresh,
      getParameterDomain,
      (name) => skipped.set(name, "temporal"),
      skipUnread,
      (name) => skipped.get(name) === "unread",
      (symbol, value) => {
        const members = listClassMembers({
          checker,
          heap,
          symbol,
          value,
          listOpened: (signature, node) => listOpened(checker, signature, node),
        });
        const reads = listReads(claims);
        if (
          reads.length > 0 &&
          members.some((member) => member.isOnInstance) &&
          isMaybeShared(
            reads,
            readStateUse(checker, symbol.declarations ?? [], files, moduleValues),
          )
        ) {
          throw heap.refuse(
            `the class ${symbol.name}, whose instances may share an object with a module`,
          );
        }
        return members;
      },
    );
    const functions = read.flatMap((programFunction): ProgramFunction[] => {
      if (!programFunction.isBoolean || !stepping.has(getLabel(programFunction))) {
        return [programFunction];
      }
      const path = `${getLabel(programFunction)}, as a step,`;
      if (skipped.get(path) === "unread") return [programFunction];
      const step: ProgramFunction = {
        ...programFunction,
        kind: "action",
        held: { ...programFunction.held, path },
        name: names.getFresh(`${programFunction.name}_step`),
        isBoolean: false,
        isLawStep: true,
      };
      return [programFunction, step];
    });
    const places: Place[] = [];

    const findPlace = (cell: Cell) => places.find((place) => isSameCell(place.cell, cell));

    const isWhole = (object: JsObject) => isListed({ owner: object, path: CONTENTS });

    const parts = (joined ?? []).filter(
      (cell) => cell.kind !== "property" || !isWhole(cell.object),
    );

    const copyWhole = (object: JsObject): Member => {
      const value = heap.createObject(object.className, object.prototype);
      return { text: snapshots.copyContents(object, value), value };
    };

    const copyLoaded = (object: JsObject, before: ObjectState): Member => {
      const first = heap.createObject(object.className, before.prototype);
      first.properties = before.properties;
      first.entries = before.entries;
      first.isExtensible = before.isExtensible;
      first.time = before.time;
      first.pattern = object.pattern;
      first.primitive = object.primitive;
      return copyWhole(first);
    };

    const createJoint = (values: readonly JsValue[]) =>
      shapes.createKnownChoice(snapshots.copyValue(heap.createArray(values)));

    const readCell = (cell: Cell): Stored => {
      if (cell.kind === "binding") return cell.binding.value;
      if (cell.kind === "joint") {
        return createJoint(parts.map((part) => heap.resolve(readCell(part))));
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
        object.givenType = type;
        values.noteLength(object);
        return object;
      }
      if (listMembers(type) === undefined) infinite.push(term);
      else terms.set(term, origin);
      if (isBooleanType(type)) return new Symbolic("boolean", simple(term));
      if (isStringType(type)) return new Symbolic("string", simple(term));
      if (isEveryMember(type, (member) => (member.flags & ts.TypeFlags.NumberLike) !== 0)) {
        return new Symbolic("number", simple(term));
      }
      throw new TlaTypeScriptError(
        `tla-ts can't prove a value of type ${checker.typeToString(type)} through a package's code`,
        node,
      );
    };

    if (parts.length > 0) {
      const cell: Cell = { kind: "joint" };
      const shape = shapes.getShape(readCell(cell), getOrigin(cell));
      places.push({
        cell,
        name: names.getFresh(getCellName(cell)),
        shape: shape.kind === "choice" ? { ...shape, isNumbered: true } : shape,
      });
    }

    const getPart = (joint: Stored, index: number) => {
      const values = heap.resolve(joint);
      return values instanceof JsObject ? heap.get(values, String(index)) : undefined;
    };

    const joinChanges = (changes: readonly Change[], opened: readonly Opened[]): Change[] => {
      const isPart = (cell: Cell) => parts.some((part) => isSameCell(part, cell));
      for (const change of changes) {
        if (
          change.value instanceof Choice &&
          change.cell.kind !== "joint" &&
          !isPart(change.cell)
        ) {
          joined?.push(change.cell);
          throw new Restart();
        }
      }
      const others = changes.filter((change) => !isPart(change.cell));
      const joint = opened.find((inner) => inner.cell.kind === "joint");
      if (joint === undefined || others.length === changes.length) return others;
      const value = createJoint(
        parts.map((part, index) => {
          const change = changes.find((inner) => isSameCell(inner.cell, part));
          return change === undefined ? getPart(joint.value, index) : heap.resolve(change.value);
        }),
      );
      return [...others, { cell: joint.cell, value }];
    };

    const getChanges = (opened: readonly Opened[], flags: { isAction: boolean }): Change[] => {
      const lostBefore = heap.countLost();
      interpreter.loseMoved();
      if (heap.countLost() > lostBefore) throw new Restart();
      const changed = heap.getChanges();

      const getChange = (cell: Cell, before: Stored, after: Stored): Change[] => {
        const known = opened.find((inner) => isSameCell(inner.cell, cell));
        const choices = (known?.choices ?? []).filter((choice) => choice.member !== undefined);
        if (
          isSame(after, known === undefined ? before : known.value) &&
          choices.every((choice) => shapes.isKept(choice))
        ) {
          return [];
        }
        if (heap.results.isCovered(after)) return [];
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
      for (const [object, before] of changed.objects) {
        if (heap.results.isCovered(object)) continue;
        if (heap.hasLostFields(object) && (isWhole(object) || !hasSameShape(object, before))) {
          heap.loseObject(object);
          throw new Restart();
        }
        if (isWhole(object)) {
          const cell: Cell = { kind: "contents", object };
          const member =
            flags.isAction && object.typed === undefined && references.isDropped(object, changed)
              ? copyLoaded(object, before)
              : copyWhole(object);
          const known = opened.find((inner) => isSameCell(inner.cell, cell))?.value;
          if (known instanceof Choice && known.member?.text === member.text) continue;
          changes.push({ cell, value: shapes.createKnownChoice(member) });
          continue;
        }
        if (!hasSameShape(object, before)) list({ owner: object, path: CONTENTS });
        for (const [key, property] of before.properties) {
          if (heap.isLostField(object, key)) continue;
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
        for (const [key, property] of object.properties) {
          if (property.kind === "data" && !heap.isLostField(object, key)) {
            shapes.listHeld(property.value, getOrigin({ kind: "property", object, key }), held);
          }
        }
      }
      for (const object of held.whole) {
        if (object instanceof JsObject && object.term !== undefined) heap.listRecord(object.term);
      }
      const whole = new Set(held.whole);
      if (whole.size < held.whole.length || held.records.some((record) => whole.has(record))) {
        throw heap.refuse(
          "an action that leaves one object in two parts of the state, where a write to one changes both: give each its own copy",
        );
      }
      return joined === undefined ? changes : joinChanges(changes, opened);
    };

    const isChannelList = (cell: Cell) =>
      cell.kind === "contents" && heap.channelLists.has(cell.object);

    const listChangingItems = () => {
      const cells = places.flatMap((place) =>
        place.cell.kind === "joint" ? parts : isChannelList(place.cell) ? [] : [place.cell],
      );
      return {
        items: cells.flatMap((cell): (Binding | JsObject)[] =>
          cell.kind === "binding"
            ? [cell.binding]
            : cell.kind === "contents" || typeof cell.key !== "string"
              ? [cell.object]
              : [],
        ),
        fields: cells.flatMap((cell) =>
          cell.kind === "property" && typeof cell.key === "string"
            ? [{ object: cell.object, name: cell.key }]
            : [],
        ),
      };
    };

    const openPlaces = (news?: News, isWithoutChannels = false) => {
      const opened: Opened[] = [];
      for (const place of places) {
        if (isWithoutChannels && isChannelList(place.cell)) continue;
        const choices: Choice[] = [];
        const shape = place === news?.place ? news.shape : place.shape;
        const value = shapes.open(shape, place.name, getOrigin(place.cell), choices);
        opened.push({ cell: place.cell, value, choices });
        if (place.cell.kind !== "joint") {
          writeCell(place.cell, value);
          continue;
        }
        for (const [index, cell] of parts.entries()) {
          const part = new Choice(() => snapshots.copyValue(getPart(value, index)));
          opened.push({ cell, value: part, choices: [part] });
          writeCell(cell, part);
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
          [...change[0].properties].flatMap((property) =>
            heap.isLostField(change[0], property[0]) || heap.results.isCovered(change[0])
              ? []
              : [
                  {
                    cell: { kind: "property" as const, object: change[0], key: property[0] },
                    value: property[1].kind === "data" ? property[1].value : undefined,
                  },
                ],
          ),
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
        if (heap.results.isCovered(item.value)) continue;
        if (item.value instanceof Choice) heap.resolve(item.value);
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

    const runNamed = (programFunction: ProgramFunction, call: () => JsValue) => {
      running = programFunction.name;
      contracts.reset();
      try {
        return call();
      } finally {
        running = "";
      }
    };

    const runByLoopRules = (programFunction: ProgramFunction, call: () => JsValue) => {
      heap.replaceCall = contracts.replaceCall;
      interpreter.loopRules.find = contracts.getLoopRule;
      try {
        return runNamed(programFunction, call);
      } finally {
        heap.replaceCall = undefined;
        interpreter.loopRules.find = undefined;
      }
    };

    const openArguments = (parameters: ProgramFunction["opened"]) => {
      given = [];
      heap.argumentNames = new Set(parameters.map((parameter) => parameter.name));
      for (const parameter of parameters) {
        const isGiven =
          parameter.isOptional !== true ||
          heap.test(heap.getUnknown(`${parameter.name} is given`, "isGiven"));
        if (!isGiven) break;
        given.push(heap.resolve(values.open(parameter.type, parameter.name)));
      }
      return given;
    };

    const callExport = (programFunction: ProgramFunction) => {
      const member = programFunction.member;
      return member === undefined
        ? callAction(programFunction)
        : member.run(openArguments(member.opened));
    };

    const callFunction = (programFunction: ProgramFunction) => {
      if (programFunction.isDropping || isFree(programFunction.kind)) {
        return runByLoopRules(programFunction, () =>
          heap.call(programFunction.value, undefined, openArguments(programFunction.opened)),
        );
      }
      const call = () => callExport(programFunction);
      if (ruled.has(getLabel(programFunction))) return runByLoopRules(programFunction, call);
      return programFunction.member === undefined ? call() : runNamed(programFunction, call);
    };

    const isStepping = (programFunction: ProgramFunction) =>
      programFunction.isBoolean && stepping.has(getLabel(programFunction));

    const isClaimed = (programFunction: ProgramFunction) =>
      programFunction.kind === "contract" || isStepping(programFunction);

    const isCuttable = (programFunction: ProgramFunction) =>
      isLanguageFile &&
      programFunction.kind === "action" &&
      !programFunction.isDropping &&
      !ruled.has(getLabel(programFunction));

    const runFunction = (programFunction: ProgramFunction) => {
      heap.partMode = "refuse";
      isLawRunning = isStepping(programFunction);
      if (skipping.part === "export" || !isCuttable(programFunction)) {
        return callFunction(programFunction);
      }
      heap.partMode = skipping.causes.has(getLabel(programFunction)) ? skipping.part : "offer";
      try {
        return callFunction(programFunction);
      } finally {
        if (heap.partMode === skipping.part) requireKnownChanges(heap);
      }
    };

    const isDecided = (truth: Symbolic) =>
      !isUnknown(truth) && ![...answers].some((name) => mentions(truth.value.text, name));

    const callClaim = (programFunction: ProgramFunction) =>
      heap.runCall(() => {
        heap.isStartingSubject = false;
        heap.skippedCause = undefined;
        try {
          const result = runFunction(programFunction);
          if (!isClaimed(programFunction) || heap.skippedCause === undefined) return result;
          const truth = getTruth(result);
          if (truth instanceof Symbolic && isDecided(truth)) return truth;
          if (heap.test(truth)) return true;
        } catch (error) {
          if (error instanceof TlaTypeScriptError) {
            if (contracts.holdsWithoutOutcome()) return true;
          } else if (!(error instanceof Thrown || error instanceof Refuted)) throw error;
          if (!isClaimed(programFunction) || heap.skippedCause === undefined) throw error;
        }
        throw heap.skippedCause;
      });

    const callAction = (programFunction: ProgramFunction) => {
      given = programFunction.parameters.map((parameter, index) =>
        heap.resolve(
          openParameter(
            parameter.type,
            parameter.name,
            { owner: programFunction.value, path: `argument ${index}` },
            programFunction.node,
          ),
        ),
      );
      heap.isStartingSubject = isLenient;
      return heap.call(programFunction.value, undefined, given);
    };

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

    const getClaimChanges = (programFunction: ProgramFunction, opened: readonly Opened[]) => {
      if (!isFree(programFunction.kind)) return getChanges(opened, { isAction: false });
      if (heap.lostState !== undefined) return [];
      try {
        return getChanges(opened, { isAction: false });
      } catch (error) {
        if (!(error instanceof TlaTypeScriptError)) throw error;
        heap.lostState = error;
        heap.isLostByContract = true;
        loseBuiltins({ node: programFunction.node, cause: error, isAssumed: false });
        throw new Restart();
      }
    };

    const noteHanded = (result: JsValue) => {
      const changed = heap.getChanges();
      const kept = [
        ...[...changed.bindings.keys()].map((binding) => binding.value),
        ...[...changed.objects.keys()].flatMap(listParts),
      ];
      heap.handed.note([result], kept, given);
    };

    const run = (programFunction: ProgramFunction, news?: News) => {
      let cause: TlaTypeScriptError | undefined;
      const label = getLabel(programFunction);
      const isWithoutChannels =
        !usingChannels.has(label) && places.some((place) => isChannelList(place.cell));
      heap.useChannels = () => {
        if (usingChannels.has(label)) return;
        usingChannels.add(label);
        if (isWithoutChannels) throw new RunAgain();
      };
      heap.listHosts = () => hostsOfCalls.get(label) ?? [];
      heap.useHost = (host) => {
        const hosts = heap.listHosts();
        if (hosts.includes(host)) return;
        hostsOfCalls.set(label, [...hosts, host]);
        throw new RunAgain();
      };
      let starting: readonly Opened[] = [];
      const readStarting = (held: JsObject | Cell) =>
        held instanceof JsObject
          ? held
          : heap.resolve(starting.find((item) => isSameCell(item.cell, held))?.value);
      heap.listHanded = () =>
        (handedToCalls.get(label) ?? []).flatMap((held) => {
          const value = readStarting(held);
          return value instanceof JsObject ? [value] : [];
        });
      heap.useHanded = (object) => {
        if (heap.listHanded().includes(object)) return;
        const isHolding = (item: Opened) =>
          item.value instanceof Choice && item.value.member?.value === object;
        const held = object.isCopy ? starting.find(isHolding)?.cell : object;
        if (held === undefined) return;
        handedToCalls.set(label, [...(handedToCalls.get(label) ?? []), held]);
        throw new RunAgain();
      };
      const isClaim =
        programFunction.isDropping || isFree(programFunction.kind) || isStepping(programFunction);
      heap.noteGiven = (object, type) => {
        object.givenType = type;
        if (isClaim) values.openGiven(object, type);
      };
      heap.listState = listChangingItems;
      heap.isRestCounted = false;
      heap.isSkipping = skippingCalls.has(label);
      heap.isAnyPairAsked = restrictingCalls.has(label);
      heap.isPairSkipped = false;
      heap.noteRestricted = () => {
        heap.isAnyPairAsked = true;
        restrictingCalls.add(label);
        if (heap.isPairSkipped) throw new RunAgain();
      };
      let hasCallerRead = false;
      heap.noteCallerRead = () => {
        hasCallerRead = true;
      };
      heap.noteSkip = () => {
        heap.isSkipping = true;
        if (skippingCalls.has(label)) return;
        skippingCalls.add(label);
        if (hasCallerRead) throw new RunAgain();
      };
      heap.results.start(label, values.isOfType);
      const paths = explorer.explore(() => {
        heap.node = programFunction.node;
        let opened: ReturnType<typeof openPlaces> | undefined;
        try {
          opened = openPlaces(news, isWithoutChannels);
          starting = opened;
          const result = callClaim(programFunction);
          if (programFunction.isDropping) {
            const holds = !contracts.didBreak() && heap.test(getTruth(result));
            noteLoaded(programFunction);
            return { result: holds, changes: [] };
          }
          if (programFunction.isBoolean) {
            const holds =
              !(isFree(programFunction.kind) && contracts.didBreak()) &&
              heap.test(getTruth(result));
            const written = getClaimChanges(programFunction, opened);
            const isStep =
              written.length > 0 &&
              (contracts.isSubject(programFunction.value) ||
                written.every(
                  (change) => "object" in change.cell && heap.channelLists.has(change.cell.object),
                ));
            if (isStep && !isFree(programFunction.kind) && !isStepping(programFunction)) {
              stepping.add(getLabel(programFunction));
              throw new Restart();
            }
            return { result: holds, changes: written };
          }
          dropWeakEntries(heap, heap.getChanges(), [result, ...given]);
          if (programFunction.kind === "action") noteHanded(result);
          return { result, changes: getChanges(opened, { isAction: true }) };
        } catch (error) {
          if (error instanceof Thrown) {
            if (!isLanguageFile || opened === undefined || programFunction.kind !== "action") {
              return undefined;
            }
            dropWeakEntries(heap, heap.getChanges(), [error.value, ...given]);
            noteHanded(error.value);
            return { result: undefined, changes: getChanges(opened, { isAction: true }) };
          }
          if (error instanceof Refuted) return { result: false, changes: [] };
          if (error instanceof Impossible) return { result: true, changes: [], isVacuous: true };
          if (error instanceof Vacuous) {
            const isBroken = !error.isAssumedAway && contracts.didBreak();
            return {
              result: true,
              changes: [],
              isVacuous: !isBroken,
              isAssumedAway: error.isAssumedAway,
              isBroken,
            };
          }
          throw error;
        } finally {
          cause ??= heap.skippedCause;
          heap.restore();
        }
      });
      if (heap.isRestCounted && cause !== undefined) throw cause;
      if (heap.results.finish(paths.some((path) => path.outcome?.isVacuous !== true)))
        throw new RunAgain();
      return paths;
    };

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
            heap.useChannels = () => undefined;
            openPlaces();
            writeCell(link.cell, readScalar(link));
            heap.runCall(() => runFunction(programFunction));
            if (!isLinkHeld(link)) isKept = false;
          } catch (error) {
            const isEnding =
              error instanceof Vacuous || error instanceof Refuted || error instanceof Impossible;
            if (isEnding) return undefined;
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

    const isLenient =
      functions.some((programFunction) => isFree(programFunction.kind)) &&
      functions.every((programFunction) => programFunction.kind !== "invariant");

    const isEndless = (contents: JsObject, shape: Shape, programFunction: ProgramFunction) => {
      const value = programFunction.value;
      if (!isLenient || value.code === undefined) return false;
      if (shape.kind !== "choice" || shape.members.length < MOST_PUSHES) return false;
      const isContents = (name: string) => value.findBinding?.(name)?.value === contents;
      const isRunningNothing = (name: string) => {
        const held = value.findBinding?.(name)?.value;
        if (held === undefined || held === contents) return true;
        if (!(held instanceof JsObject)) return !(held instanceof Choice);
        return (
          held.call === undefined &&
          held.proxy === undefined &&
          held.prototype !== null &&
          heap.isIntrinsic(held.prototype) &&
          [...(held.entries ?? [])].flat().every(isPrimitive) &&
          [...held.properties.values()].every(
            (property) =>
              property.kind === "data" &&
              !(property.value instanceof Choice) &&
              isPrimitive(property.value),
          )
        );
      };
      const isFixed = (name: string) => {
        const binding = value.findBinding?.(name);
        return (
          isRunningNothing(name) &&
          !places.some(
            (place) =>
              (place.cell.kind === "binding" && place.cell.binding === binding) ||
              ("object" in place.cell && place.cell.object === binding?.value),
          )
        );
      };
      const stopping = isEachName(value.code, isRunningNothing) ? [value.code] : files;
      return (
        listPushed(value.code, isFixed).some(
          (name) => isContents(name) && stopping.every((part) => isNeverStopped(part, name)),
        ) ||
        (listPushedAnywhere(value.code).some(isContents) &&
          ![...heap.loaded].some(
            (holder) => holder instanceof JsObject && listParts(holder).includes(contents),
          ) &&
          files.every((file) => isOnlyPushedTo(file, isContents)))
      );
    };

    const joinShapes = (cell: Cell, left: Shape, right: Shape) => {
      try {
        return shapes.join(left, right, getOrigin(cell));
      } catch (error) {
        if (error instanceof Overflow && cell.kind !== "joint") growing = cell;
        throw error;
      }
    };

    const loseGrowing = (cell: PartCell, overflow: Overflow): never => {
      growing = undefined;
      joined = undefined;
      heap.loseCell(cell, overflow.error);
      throw new Restart();
    };

    let widenCount = 0;

    const widenPlaces = (paths: readonly Path[], programFunction: ProgramFunction) => {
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
        if (found === undefined) places.push(place);
        const shape = joinShapes(cell, place.shape, shapes.getShape(change.value, origin));
        if (found !== undefined && shapes.isCovering(place.shape, shape)) continue;
        if (cell.kind === "contents" && isEndless(cell.object, shape, programFunction)) {
          listed.clear();
          loseGrowing(cell, shapes.createOverflow());
        }
        if (shape.kind === "choice") {
          const count = place.shape.kind === "choice" ? place.shape.members.length : 0;
          const members = shape.members.slice(count);
          if (members.length > 0) news.push({ place, shape: { ...shape, members } });
        }
        place.shape = shape;
        isWider = true;
        widenCount++;
      }
      return { news, isWider };
    };

    const keepKnown = () => {
      const known = { names, unknowns, terms, records, infinite };
      const keptAssumptions = [...assumptions];
      const keptUndescribed = [...undescribed];
      const copyKnown = () => {
        names = known.names.copy();
        unknowns = new Map(known.unknowns);
        terms = new Map(known.terms);
        records = new Map(known.records);
        infinite = [...known.infinite];
      };
      copyKnown();
      return () => {
        copyKnown();
        assumptions.clear();
        for (const text of keptAssumptions) assumptions.add(text);
        undescribed.clear();
        for (const text of keptUndescribed) undescribed.add(text);
      };
    };

    const runOrSkip = (programFunction: ProgramFunction, news?: News) => {
      const forget = keepKnown();
      for (;;) {
        try {
          return runOnce(programFunction, news);
        } catch (error) {
          if (!(error instanceof RunAgain)) throw error;
          forget();
          if (error instanceof Postponed) return undefined;
        }
      }
    };

    const runOnce = (programFunction: ProgramFunction, news?: News) => {
      try {
        const paths = run(programFunction, news);
        return { paths, widened: widenPlaces(paths, programFunction) };
      } catch (error) {
        const isUnsupported =
          error instanceof TlaTypeScriptError ||
          (error instanceof Overflow && (joined !== undefined || listed.size === 0));
        const label = getLabel(programFunction);
        if (!isUnsupported || isFree(programFunction.kind)) throw error;
        if (error instanceof Overflow && isLenient && growing !== undefined) {
          loseGrowing(growing, error);
        }
        if (
          contracts.hasLoopRules() &&
          programFunction.kind === "action" &&
          !programFunction.isDropping &&
          !ruled.has(label)
        ) {
          ruled.add(label);
          throw new RunAgain();
        }
        const isUnusualLaw =
          error instanceof TlaTypeScriptError &&
          (error instanceof TlaUnknownValueError || contracts.isSubject(programFunction.value)) &&
          isLanguageFile &&
          programFunction.isBoolean &&
          !programFunction.isDropping &&
          !stepping.has(label);
        if (isUnusualLaw) {
          stepping.add(label);
          throw new Restart();
        }
        if (heap.partMode === "offered") {
          skipping.causes.set(label, error);
          const isInPackage =
            heap.offeredPart?.getSourceFile().fileName.includes("/node_modules/") === true;
          const isLeaving =
            skipping.isLeavingPackages && isInPackage && listReads(claims).length === 0;
          if (!isLeaving) throw new RunAgain();
          skipping.hasLeftPackage = true;
        }
        const cause = skipping.causes.get(label) ?? error;
        const isOwnExport =
          programFunction.member === undefined && programFunction.isLawStep !== true;
        if (isOwnExport && !isLenient) throw cause;
        if (contracts.isSubject(programFunction.value)) heap.isLostByContract = true;
        return skipUnread(programFunction.held, label, cause);
      }
    };

    const followNews = (first: readonly News[]) => {
      const waiting = [...first];
      for (let news = waiting.pop(); news !== undefined; news = waiting.pop()) {
        for (const programFunction of functions) {
          if (programFunction.isBoolean) continue;
          const result = runOrSkip(programFunction, news) ?? runOrSkip(programFunction, news);
          waiting.push(...(result?.widened.news ?? []));
        }
      }
    };

    const runAll = () => {
      heap.results.startRuns();
      let round = 0;
      const runs = new Map<ProgramFunction, Path[]>();
      const seen = new Map<ProgramFunction, number>();
      for (;;) {
        const frozenCount = heap.frozen.size;
        const memberCount = countMembers(places);
        let isWider = false;
        const waiting = [...functions];
        for (const programFunction of waiting) {
          const count = widenCount + heap.frozen.size;
          const isOutdated = heap.results.isStale(getLabel(programFunction));
          if (seen.get(programFunction) === count && !isOutdated) continue;
          const result = runOrSkip(programFunction);
          if (result === undefined) {
            waiting.push(programFunction);
            continue;
          }
          seen.set(programFunction, count);
          runs.set(programFunction, result.paths);
          if (result.widened.isWider) isWider = true;
          followNews(result.widened.news);
          if (isStale || heap.countLost() > lostCount) throw new Restart();
        }
        if (
          !isWider &&
          heap.frozen.size === frozenCount &&
          !functions.some((innerFunction) => heap.results.isStale(getLabel(innerFunction)))
        ) {
          return new Map(
            functions.flatMap((innerFunction) => {
              const paths = runs.get(innerFunction);
              return paths === undefined ? [] : [[innerFunction, paths] as const];
            }),
          );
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
    const runs = runAll();
    const torn = isLenient ? findTorn(places, parts, shapes.copied) : undefined;
    if (torn !== undefined) {
      const cause = createTornError(torn);
      heap.loseCell(torn, cause);
      for (const place of places) {
        const isHoldingCopy = place.shape.kind === "record" || isMaybeObjectShape(place.shape);
        if (place.cell.kind !== "joint" && isHoldingCopy) {
          heap.loseCell(place.cell, cause);
        }
      }
      if (heap.countLost() > lostCount) throw new Restart();
    }
    const links = findLinks(runs);
    return isStale || heap.countLost() > lostCount
      ? undefined
      : { runs, places, parts, links, shapes, findPlace, readCell };
  };

  const solve = () => {
    for (;;) {
      try {
        const complete = attempt();
        if (complete !== undefined) return complete;
      } catch (error) {
        if (error instanceof Overflow) {
          if (joined !== undefined || listed.size === 0) throw error.error;
          joined = [];
        } else if (!(error instanceof Restart)) throw error;
      }
    }
  };

  const solveTogether = (cells: readonly PartCell[]) => {
    const known = { joined, names, unknowns, terms, records, infinite };
    const knownListed = [...listed].map((paths) => [paths[0], new Set(paths[1])] as const);
    const knownFrozen = [...heap.frozen];
    const knownWritten = [...heap.written];
    joined = [...(joined ?? []), ...cells];
    try {
      return solve();
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      ({ joined, names, unknowns, terms, records, infinite } = known);
      listed.clear();
      for (const [owner, paths] of knownListed) listed.set(owner, paths);
      heap.frozen.clear();
      for (const object of knownFrozen) heap.frozen.add(object);
      heap.written.clear();
      for (const object of knownWritten) heap.written.add(object);
      return undefined;
    }
  };

  const solved = solve();
  const apart = solved.places.flatMap((place) =>
    place.cell.kind === "joint" || isConstantShape(place.shape) ? [] : [place.cell],
  );
  const proof =
    joined === undefined || apart.length === 0 ? solved : (solveTogether(apart) ?? solved);
  const places = proof.places;
  for (const [declaration, known] of moduleValues) {
    const place = proof.findPlace({ kind: "binding", binding: known.binding });
    if (place !== undefined && isMaybeObjectShape(place.shape)) {
      moduleValues.set(declaration, { binding: known.binding, value: { kind: "other" } });
    }
  }
  const shapes = proof.shapes;

  const variables = places.filter((place) => !isConstantShape(place.shape));
  if (variables.length === 0 && places.length > 0 && heap.lostState === undefined) {
    throw heap.refuse("a state that holds only times and random values, which the host picks");
  }
  const hasClaim = [...proof.runs.keys()].some(
    (programFunction) =>
      isFree(programFunction.kind) || (isLanguageFile && programFunction.isBoolean),
  );
  if (variables.length === 0 && !hasClaim) {
    throw new TlaTypeScriptError(
      "tla-ts finds no state to prove: no exported function changes any",
      entry,
    );
  }
  const torn = findTorn(places, proof.parts, shapes.copied);
  if (torn !== undefined) throw createTornError(torn);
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

  const unread = listExports(entry, checker).filter((held) => skipped.get(held.path) === "unread");
  const findChangedField = createFieldFinder(checker);
  const isApart = createApartCheck(files, checker);
  const readUse = (readers: readonly ts.Declaration[]) => {
    const use = readStateUse(checker, readers, files, moduleValues);
    return { ...use, fields: use.fields.filter((access) => !isApart(access)) };
  };
  const readExport = (held: ListedExport) =>
    readUse(getValueSymbol(checker, held.symbol)?.declarations ?? []);
  const findChangingField = (readers: readonly ts.Declaration[]) => {
    const claimed = unread.length === 0 ? undefined : readUse(readers);
    if (claimed?.fields.some((access) => access.isLive) !== true) return undefined;
    const modelled = listExports(entry, checker)
      .filter((held) => !unread.some((other) => other.path === held.path))
      .map(readExport);
    const whole = readUse(files);
    for (const held of unread) {
      const field = findChangedField(claimed, modelled, readExport(held), whole);
      if (field !== undefined) return { path: held.path, name: field.name.getText() };
    }
    return undefined;
  };
  const findChanging = (readers: readonly ts.Declaration[]) => {
    const reads = unread.length === 0 ? [] : listReads(readers);
    if (reads.length === 0) return undefined;
    const changing = unread.find((held) =>
      isMaybeWriting(reads, readExport(held), isConstantFixed()),
    );
    return changing && { path: changing.path, name: reads[0].name };
  };

  const isReadingSkipped = (programFunction: ProgramFunction) => {
    const readers = getValueSymbol(checker, programFunction.held.symbol)?.declarations ?? [];
    return (findChanging(readers) ?? findChangingField(readers)) !== undefined;
  };

  const changing = findChanging(claims) ?? findChangingField(claims);
  if (changing !== undefined && heap.lostState === undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't prove that ${changing.path} leaves ${changing.name} alone, which a law, a contract or an invariant reads`,
    );
  }

  const actions: Action[] = [];
  const invariantDefinitions: Definition[] = [];
  const invariants: Operator[] = [];
  const theorems: Theorem[] = [];
  const checks: string[] = [];
  const addCheck = (name: string, count: number) =>
    checks.push(
      `${name} holds at the end of each of its ${count} paths, which leaves the prover nothing to show`,
    );
  const assuming: AssumingLaw[] = [];
  const addAssuming = (programFunction: ProgramFunction, paths: readonly Path[]) => {
    const body = formatValue(
      joinPaths(paths, (outcome) => (outcome?.isVacuous === true ? TRUE : FALSE)),
      2,
    );
    if (body === TRUE.text) {
      throw new TlaTypeScriptError(getUnmetMessage(programFunction.name), programFunction.node);
    }
    if (!paths.some((path) => path.outcome?.isAssumedAway === true)) return;
    const operator = createOperator(programFunction, body);
    const claim = {
      name: operator.name,
      parameters: [
        ...variables
          .filter((place) => mentions(body, place.name))
          .map((place) => ({ name: place.name, domain: shapes.getDomain(place.shape) })),
        ...operator.parameters,
      ],
    };
    const theorem: Theorem = {
      ...claim,
      text: `${formatCall(claim)} ==\n  ${body}`,
      scope: "constant",
      method: 'SMTT("r1")',
    };
    assuming.push({
      name: programFunction.name,
      node: programFunction.node,
      source: formatLawModule("Unmet", [theorem]),
      example: formatExampleModule(theorem),
    });
  };
  const unproved: string[] = [];
  const written = new Map(variables.map((place): [Place, JsValue[]] => [place, []]));
  for (const [programFunction, paths] of proof.runs) {
    const isWriting = paths.some((path) =>
      path.outcome?.changes.some((change) =>
        variables.includes(getPresent(proof.findPlace(change.cell))),
      ),
    );
    const isThrowing = paths.some((path) => path.outcome === undefined);
    if (
      !isFree(programFunction.kind) &&
      paths.some((path) => path.outcome?.isAssumedAway === true)
    ) {
      throw new TlaTypeScriptError(
        `${programFunction.name} can't assume anything: put TLA.assume in a contract, in TLA.forall or in TLA.exists`,
        programFunction.node,
      );
    }
    if (programFunction.isBoolean) {
      if (isWriting && !isFree(programFunction.kind) && !stepping.has(getLabel(programFunction))) {
        throw new TlaTypeScriptError(
          `tla-ts can't tell whether ${programFunction.name} is an action or an invariant: it returns a boolean, as an invariant does, and writes the state, as an action does. Return nothing from an action, and write no state in an invariant`,
          programFunction.node,
        );
      }
      if (isFree(programFunction.kind)) addAssuming(programFunction, paths);
      const count = paths.filter((path) => path.outcome?.isVacuous !== true).length;
      const isBroken = paths.some((path) => path.outcome?.isBroken === true);
      const claims = [{ name: programFunction.name, body: getInvariantText(paths) }];
      if (isBroken) {
        claims.push({
          name: names.getFresh(`${programFunction.name}_loops`),
          body: formatValue(
            joinPaths(paths, (outcome) => (outcome?.isBroken === true ? FALSE : TRUE)),
            2,
          ),
        });
      }
      for (const claim of claims) {
        const invariant = { ...createOperator(programFunction, claim.body), name: claim.name };
        const text = `${formatCall(invariant)} ==\n  ${claim.body}`;
        const isStateful = variables.some((place) => mentions(claim.body, place.name));
        if (
          variables.length === 0 ||
          (isFree(programFunction.kind) && !(programFunction.kind === "law" && isStateful))
        ) {
          if (programFunction.kind === "assume" && !isStateful) {
            if (claim.body !== TRUE.text) {
              throw new TlaTypeScriptError(
                `TLA.assume says what isn't so as the program loads: ${programFunction.text}`,
                programFunction.node,
              );
            }
            assumptions.add(`${programFunction.text}, as the program loads`);
            continue;
          }
          if (claim.body === TRUE.text && !isBroken) addCheck(programFunction.name, count);
          theorems.push({
            ...invariant,
            text,
            scope:
              programFunction.kind === "init" || programFunction.kind === "assume"
                ? "initial"
                : isStateful
                  ? "typed"
                  : "constant",
          });
          continue;
        }
        if (isLanguageFile && claim.body === TRUE.text && !isBroken) {
          addCheck(programFunction.name, paths.length);
        }
        invariants.push(invariant);
        invariantDefinitions.push({ name: invariant.name, text });
      }
      continue;
    }
    if (!isWriting && programFunction.isMaybeBoolean) {
      const returned = joinPaths(paths, (outcome) =>
        outcome?.result === false ||
        (outcome?.result instanceof Symbolic && outcome.result.type === "boolean")
          ? getBoolean(outcome.result)
          : TRUE,
      );
      if (
        returned.text !== TRUE.text ||
        (paths.some((path) => path.outcome?.result === true) && isReadingSkipped(programFunction))
      ) {
        throw new TlaUnsettledCheckError(programFunction.name, programFunction.node);
      }
    }
    if (!isWriting && !isThrowing) continue;
    const isThrown = joinPaths(paths, (outcome) => (outcome === undefined ? TRUE : FALSE));
    const steps = variables.map((place) => {
      const next = joinPaths(paths, (outcome) => {
        const change = outcome?.changes.find((inner) => proof.findPlace(inner.cell) === place);
        if (change !== undefined) written.get(place)?.push(heap.resolve(change.value));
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
  const getVariableDomain = (place: Place) => {
    const link = proof.links.get(place);
    if (link !== undefined) return `{${link}}`;
    const isClaimed = theorems.some(
      (theorem) => theorem.scope === "typed" && mentions(theorem.text, place.name),
    );
    const isNumber = place.shape.kind === "primitive" && place.shape.type === "number";
    const found =
      isClaimed && isNumber
        ? findNumberDomain(
            place.name,
            heap.resolve(proof.readCell(place.cell)),
            written.get(place) ?? [],
          )
        : undefined;
    return found ?? shapes.getDomain(place.shape);
  };
  return {
    name: getModuleName(fileName),
    assumptions: [...pinned, ...assumptions],
    checks,
    undescribed: [...undescribed],
    unproved,
    assuming,
    source: formatProofModule({
      name: getModuleName(fileName),
      variables: variables.map((place) => ({
        name: place.name,
        domain: getVariableDomain(place),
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

/** Translates a program for a proof by running its code, and its packages' code, on values that stand for every state. */
export const compileSymbolicProofSpec = (options: CompileOptions): ProofSpec => {
  let refusal: TlaTypeScriptError | undefined;
  let hasLeftPackage = false;
  for (const pass of PASSES) {
    const part = pass.part;
    if (refusal !== undefined && part === "statement" && !hasLeftPackage) continue;
    const skipping: Skipping = {
      ...pass,
      causes: new Map(),
      isPrivateLost: false,
      hasLeftPackage: false,
    };
    try {
      return translate(options, skipping);
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      const isRepeating = part === "statement" ? skipping.causes.size > 0 : skipping.isPrivateLost;
      if (part !== "export") refusal = error;
      hasLeftPackage = skipping.hasLeftPackage;
      if (!isRepeating) break;
    }
  }
  throw getPresent(refusal);
};
